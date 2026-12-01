import type { CloneFile, EncodeClone } from './encodeClone.ts'

/** The Catalogues the model searches: the tables of tracks igv-webapp offers from each provider. */
export type CatalogueName = 'ENCODE' | '4DN'

/** The filters of a search: each reads one kind of column, whatever a Catalogue's table calls it. */
const FILTERS = ['biosample', 'assay', 'target', 'outputType'] as const
type Filter = (typeof FILTERS)[number]

/** What a search asks for. Every part given must match; a part left out matches every row. */
export type CatalogueQuery = {
  /** Free text: every word must be somewhere in the row. */
  text?: string
} & { [filter in Filter]?: string }

/** One row of a Catalogue as the model is given it: a track igv.js can load from `url`, with the row's other columns. */
export interface CatalogueRow {
  catalogue: CatalogueName
  /** What to call the track. */
  name: string
  url: string
  accession: string
  [column: string]: string
}

/** The output types whose values are per-base scores, read best as igv.js's dynseq: the bases of the sequence at the height of the values. */
const DYNSEQ_OUTPUT_TYPES = ['counts sequence contribution scores', 'profile sequence contribution scores']

/** How igv.js best draws a signal file of this output type from the start; `undefined` for its default. */
export function graphTypeOf(outputType: string | undefined): 'dynseq' | undefined {
  return outputType !== undefined && DYNSEQ_OUTPUT_TYPES.includes(outputType.trim().toLowerCase()) ? 'dynseq' : undefined
}

/** `row` with the graph type its output type calls for, which the model passes on to load_tracks. */
function withGraphType(row: CatalogueRow): CatalogueRow {
  const graphType = graphTypeOf(row.outputType)
  if (graphType) row.graphType = graphType
  return row
}

/**
 * One table of a Catalogue. Its rows are kept as the lines of the file and
 * split into columns only when a search reads them: the ENCODE tables for one
 * genome hold some 190,000 rows, and a Worker has 128 MB.
 */
export interface CatalogueTable {
  catalogue: CatalogueName
  /** Column index by header name. */
  columns: Map<string, number>
  lines: string[]
}

/**
 * Reads a table as igv-data has it: tab-separated, a header row first. The
 * rows igv.js cannot show as a track are left out here, so no search ever
 * finds one.
 */
export function readCatalogueTable(catalogue: CatalogueName, text: string): CatalogueTable {
  const [header = '', ...lines] = text.split('\n')
  const columns = new Map(header.split('\t').map((name, index) => [name.trim(), index]))
  const { notATrack } = LAYOUTS[catalogue]
  const column = columns.get(notATrack.column) ?? -1
  const isTrack = (line: string) => line.split('\t')[column]?.trim().toLowerCase() !== notATrack.value
  return { catalogue, columns, lines: lines.filter((line) => line.trim() !== '' && isTrack(line)) }
}

/** Text as it is matched: lower case, without punctuation. */
function fold(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]+/g, '')
}

function words(text: string | undefined): string[] {
  return fold(text ?? '')
    .split(/\s+/)
    .filter(Boolean)
}

/** The small words of a spoken request, which name no data: "CTCF ChIP-seq in K562" is searched as "CTCF ChIP-seq K562". */
const SMALL_WORDS = new Set(['a', 'an', 'and', 'for', 'from', 'in', 'of', 'on', 'the', 'with'])

/** Where ENCODE's files are: its tables give each file's address relative to this. */
const ENCODE_ORIGIN = 'https://www.encodeproject.org'

/** How one Catalogue's table is read: which column each field of a row comes from, and how a row gets its address and name. */
interface Layout {
  /** Field of a `CatalogueRow` → the column it is read from. The fields a search filters on are named alike in every Catalogue. */
  fields: Record<string, string>
  /** The columns each filter reads. */
  filters: Record<Filter, string[]>
  /** The columns free text does not read: a file's address and colours say nothing of what the file is. */
  unsearched: string[]
  /** The rows igv.js cannot show as a track: those with this value, in lower case, in this column. */
  notATrack: { column: string; value: string }
  url: (fields: Record<string, string>, cell: (column: string) => string) => string
  name: (fields: Record<string, string>, cell: (column: string) => string) => string
}

const LAYOUTS: Record<CatalogueName, Layout> = {
  ENCODE: {
    fields: {
      biosample: 'Biosample',
      assay: 'AssayType',
      target: 'Target',
      outputType: 'OutputType',
      format: 'Format',
      lab: 'Lab',
      accession: 'Accession',
      experiment: 'Experiment',
      bioRep: 'BioRep',
      techRep: 'TechRep',
    },
    filters: { biosample: ['Biosample'], assay: ['AssayType'], target: ['Target'], outputType: ['OutputType'] },
    unsearched: ['ID', 'HREF'],
    // Quantifications of genes and transcripts: tables of numbers.
    notATrack: { column: 'Format', value: 'tsv' },
    url: (_, cell) => ENCODE_ORIGIN + cell('HREF'),
    // The name igv-webapp gives an ENCODE track.
    name: ({ biosample, assay, target }) => [biosample, target, assay.toLowerCase() === 'chip-seq' ? '' : assay].filter(Boolean).join(' '),
  },
  '4DN': {
    fields: {
      biosample: 'Biosource',
      assay: 'Assay',
      outputType: 'Type',
      project: 'Project',
      replicate: 'Replicate',
      dataset: 'Dataset',
      description: 'Description',
      lab: 'Lab',
      publications: 'Publications',
      accession: 'Accession',
      experiment: 'Experiment',
      color: 'color',
      altColor: 'altColor',
    },
    // Assay holds the restriction enzyme; that the assay is Hi-C is said in Dataset. The table names no targets.
    filters: { biosample: ['Biosource'], assay: ['Assay', 'Dataset'], target: [], outputType: ['Type'] },
    unsearched: ['url', 'color', 'altColor'],
    // Hi-C contact matrices, which igv.js does not draw.
    notATrack: { column: 'Type', value: 'contact matrix' },
    url: (_, cell) => cell('url'),
    name: ({ outputType, biosample }, cell) => cell('name') || `${outputType} for ${biosample}`,
  },
}

/** A line of a table as the row the model is given. A column the table leaves empty is left out. */
function rowOf(table: CatalogueTable, line: string): CatalogueRow {
  const cells = line.split('\t')
  const cell = (column: string) => (cells[table.columns.get(column) ?? -1] ?? '').trim()
  const layout = LAYOUTS[table.catalogue]
  const fields: Record<string, string> = {}
  for (const [field, column] of Object.entries(layout.fields)) fields[field] = cell(column)
  const row: CatalogueRow = { catalogue: table.catalogue, name: layout.name(fields, cell), url: layout.url(fields, cell), accession: fields.accession }
  for (const [field, value] of Object.entries(fields)) if (value) row[field] = value
  return withGraphType(row)
}

/** How many rows a search gives in full. A model can load from these, and narrows the search when the count shows there are more. */
const MAX_ROWS = 20

/** What a search found: how many rows match, in all and in each Catalogue, and the first of them. */
export interface CatalogueMatches {
  total: number
  totals: Record<CatalogueName, number>
  /** At most `MAX_ROWS`: the rows that carry every word whole, then those that carry one inside a longer word, each in the order of the tables. */
  rows: CatalogueRow[]
}

/**
 * Searches `tables` for the rows that match every part of `query`. A word
 * matches wherever it appears, inside a longer word too, with case and
 * punctuation ignored on both sides: "h3k27ac" finds "H3K27ac" and "H3-K27ac".
 * The rows that carry every word whole are given first, so that "CTCF" is not
 * answered with twenty rows of CTCFL.
 */
export function searchCatalogues(tables: CatalogueTable[], query: CatalogueQuery): CatalogueMatches {
  const textWords = words(query.text).filter((word) => !SMALL_WORDS.has(word))
  const filters = FILTERS.map((filter) => ({ filter, wanted: words(query[filter]) })).filter(({ wanted }) => wanted.length > 0)
  // Every word that must be in some column is in the line: most lines are passed over without being split.
  const everyWord = [...textWords, ...filters.flatMap(({ wanted }) => wanted)]
  const totals: Record<CatalogueName, number> = { ENCODE: 0, '4DN': 0 }
  const whole: CatalogueRow[] = []
  const partial: CatalogueRow[] = []
  for (const table of tables) {
    const filterColumns = filters.map(({ filter, wanted }) => ({
      wanted,
      columns: LAYOUTS[table.catalogue].filters[filter].map((column) => table.columns.get(column) ?? -1),
    }))
    const unsearched = LAYOUTS[table.catalogue].unsearched.map((column) => table.columns.get(column) ?? -1)
    for (const line of table.lines) {
      let searched = ''
      if (everyWord.length > 0) {
        const folded = fold(line)
        if (!everyWord.every((word) => folded.includes(word))) continue
        // Folding leaves the tabs between columns where they were.
        const cells = folded.split('\t')
        const inColumns = filterColumns.every(({ wanted, columns }) => {
          const text = columns.map((column) => cells[column] ?? '').join(' ')
          return wanted.every((word) => text.includes(word))
        })
        if (!inColumns) continue
        for (const column of unsearched) cells[column] = ''
        searched = ` ${cells.join(' ').replace(/\s+/g, ' ')} `
        if (!textWords.every((word) => searched.includes(word))) continue
      }
      totals[table.catalogue]++
      if (whole.length >= MAX_ROWS) continue
      if (everyWord.every((word) => searched.includes(` ${word} `))) whole.push(rowOf(table, line))
      else if (partial.length < MAX_ROWS) partial.push(rowOf(table, line))
    }
  }
  return { total: totals.ENCODE + totals['4DN'], totals, rows: [...whole, ...partial].slice(0, MAX_ROWS) }
}

/** Where igv-data keeps the tables igv-webapp reads. */
const TABLES_URL = 'https://raw.githubusercontent.com/igvteam/igv-data/refs/heads/main/data'

/** The genomes ENCODE and 4DN name differently from the igv.org genome list, by their id on that list. Any other genome goes by its id. */
const ENCODE_GENOMES: Record<string, string> = { hg38: 'GRCh38', hg38_1kg: 'GRCh38', mm39: 'GRCm39' }
const FOUR_DN_GENOMES: Record<string, string> = { hg38: 'GRCh38', hg38_1kg: 'GRCh38', mm10: 'GRCm38', danRer11: 'GRCz11' }

/** The formats of the files the ENCODE tables offer as tracks. Tables of numbers (tsv) and contact matrices (hic) are not among them, as they are not in a search of the tables. */
const ENCODE_TRACK_FORMATS = ['bigWig', 'bigBed', 'bedpe', 'vcf']

/** The fields of a File the clone is asked for: those a `CatalogueRow` is made of. */
const CLONE_FIELDS = [
  'accession',
  'biosample_term_name',
  'assay_title',
  'target_label',
  'output_type',
  'file_format',
  'lab',
  'lab_title',
  'dataset_accession',
  'biological_replicates',
  'technical_replicates',
  'href',
  's3_url',
]

/** The clone's two assays that the ENCODE tables, and so the model, call "ChIP-seq". */
const CLONE_CHIP_SEQ = ['TF ChIP-seq', 'Histone ChIP-seq']

/** A File of the clone as the row the model is given, with the fields of a row of the ENCODE tables. `undefined` for a file with no address. */
function rowOfCloneFile(file: CloneFile): CatalogueRow | undefined {
  const text = (field: string) => [file[field] ?? ''].flat().join(',').trim()
  // The direct S3 link; a file the snapshot has none for goes by the portal's link, as a row of the tables does.
  const url = text('s3_url') || (text('href') && ENCODE_ORIGIN + text('href'))
  if (!url) return undefined
  const fields: Record<string, string> = {
    biosample: text('biosample_term_name'),
    assay: text('assay_title'),
    target: text('target_label'),
    outputType: text('output_type'),
    format: text('file_format'),
    // The lab's title; a snapshot published before titles were has only its path, "/labs/bradley-bernstein/".
    lab: text('lab_title') || text('lab').replace(/^\/labs\/|\/$/g, ''),
    accession: text('accession'),
    experiment: text('dataset_accession'),
    bioRep: text('biological_replicates'),
    techRep: text('technical_replicates'),
  }
  const { biosample, assay, target } = fields
  // Named as a row of the tables is: a ChIP-seq track by its biosample and target alone.
  const name = [biosample, target, /chip-seq$/i.test(assay) ? '' : assay].filter(Boolean).join(' ')
  const row: CatalogueRow = { catalogue: 'ENCODE', name, url, accession: fields.accession }
  for (const [field, value] of Object.entries(fields)) if (value) row[field] = value
  return withGraphType(row)
}

/**
 * Searches the ENCODE clone for the track files of `genome` that match
 * `query`, as `searchCatalogues` searches the ENCODE tables (ADR 0007).
 * `undefined` when the clone is unavailable or finds nothing: the tables are
 * then searched as before.
 *
 * The clone matches a filter against a field's whole value, ignoring case and
 * punctuation, where the tables are matched word by word. The one value known
 * to differ is the assay "ChIP-seq", the tables' term and the one the tool's
 * description gives the model: the clone has "TF ChIP-seq" and "Histone
 * ChIP-seq", so it is asked for both, the values of one parameter being ORed.
 * Any other assay is sent as given, and one the clone does not call by that
 * name finds nothing there and is answered from the tables. Free text is sent
 * whole as `searchTerm`: the clone requires each of its words, in any order.
 */
export async function searchEncodeClone(clone: EncodeClone, genome: string, query: CatalogueQuery): Promise<{ total: number; rows: CatalogueRow[] } | undefined> {
  const given = (value: string | undefined) => (value === undefined || value.trim() === '' ? [] : [value.trim()])
  const assays = given(query.assay).flatMap((assay) => (fold(assay) === 'chipseq' ? CLONE_CHIP_SEQ : [assay]))
  const params: Array<[string, string]> = [
    ['type', 'File'],
    ['assembly', ENCODE_GENOMES[genome] ?? genome],
    ...ENCODE_TRACK_FORMATS.map((format): [string, string] => ['file_format', format]),
    ...given(query.biosample).map((value): [string, string] => ['biosample_term_name', value]),
    ...assays.map((value): [string, string] => ['assay_title', value]),
    ...given(query.target).map((value): [string, string] => ['target_label', value]),
    ...given(query.outputType).map((value): [string, string] => ['output_type', value]),
    ...given(query.text).map((value): [string, string] => ['searchTerm', value]),
    ...CLONE_FIELDS.map((field): [string, string] => ['field', field]),
    ['limit', String(MAX_ROWS)],
  ]
  const found = await clone.search(params)
  if (!found.ok) return undefined
  const rows = found.files.map(rowOfCloneFile).filter((row) => row !== undefined)
  if (rows.length === 0) return undefined
  return { total: Math.max(found.total, rows.length), rows: rows.slice(0, MAX_ROWS) }
}

/** `matches`, found in the tables of the other Catalogues, with ENCODE's rows from the clone ahead of them, as ENCODE's tables come first. */
export function withEncodeMatches(matches: CatalogueMatches, encode: { total: number; rows: CatalogueRow[] }): CatalogueMatches {
  return {
    total: matches.total + encode.total,
    totals: { ...matches.totals, ENCODE: encode.total },
    rows: [...encode.rows, ...matches.rows].slice(0, MAX_ROWS),
  }
}

/**
 * The tables searched for `genome`, in the order their rows are given: ENCODE's
 * signals before its peaks and other files, then 4DN. ENCODE's Hi-C table,
 * `<genome>.hic.txt`, is not among them: igv.js does not draw contact matrices.
 */
function tableAddresses(genome: string): Array<{ catalogue: CatalogueName; url: string }> {
  const encode = ENCODE_GENOMES[genome] ?? genome
  const fourDn = FOUR_DN_GENOMES[genome] ?? genome
  return [
    { catalogue: 'ENCODE', url: `${TABLES_URL}/encode/${encode}.signals.chip.txt` },
    { catalogue: 'ENCODE', url: `${TABLES_URL}/encode/${encode}.signals.other.txt` },
    { catalogue: 'ENCODE', url: `${TABLES_URL}/encode/${encode}.other.txt` },
    { catalogue: '4DN', url: `${TABLES_URL}/4dn/4dn_${fourDn}_tracks.txt` },
  ]
}

/** A genome id that can be part of a table's address. The id may come from a Viewer, which can show a genome that is not on the igv.org list. */
const GENOME_ID = /^[\w.-]+$/

/** How long a table is given to arrive. The largest is over 20 MB. */
const FETCH_TIMEOUT_MS = 20_000

/** How long fetched tables are used before they are fetched again. */
const TABLES_TTL_MS = 60 * 60 * 1000

/** A table igv-data does not have is an empty one: not every Catalogue has every kind of table for every genome. */
async function fetchTable({ catalogue, url }: { catalogue: CatalogueName; url: string }): Promise<CatalogueTable> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (response.status === 404) return readCatalogueTable(catalogue, '')
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return readCatalogueTable(catalogue, await response.text())
}

/**
 * Gives the Catalogue tables of a genome, fetched from igv-data and kept for
 * an hour. Only the genome last fetched is kept: one genome's tables are tens
 * of megabytes. Tables that cannot all be read are an error, and the next call
 * fetches again.
 */
export function catalogueSource(): (genome: string) => Promise<CatalogueTable[]> {
  let kept: { genome: string; tables: CatalogueTable[]; fetchedAt: number } | undefined
  return async (genome) => {
    if (kept && kept.genome === genome && Date.now() - kept.fetchedAt < TABLES_TTL_MS) return kept.tables
    // No Catalogue has tables for a genome with such an id, and it is not put in an address to find out.
    if (!GENOME_ID.test(genome)) return []
    // The tables from before are let go first, so that two genomes' are not held at once.
    kept = undefined
    // What is kept is the tables and not the promise of them: a Worker's request cannot wait on a fetch another request began.
    const tables = await Promise.all(tableAddresses(genome).map(fetchTable))
    kept = { genome, tables, fetchedAt: Date.now() }
    return tables
  }
}
