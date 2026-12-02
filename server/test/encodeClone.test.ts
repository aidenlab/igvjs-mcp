/**
 * The ENCODE clone on the MCP face (ADR 0007): a Worker that has its key asks
 * it first in search_catalogues, sends load_tracks its S3 links and offers
 * query_encode. A Worker without the key, as every other test's is, does none
 * of that.
 */
import { env } from 'cloudflare:test'
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { MessageType, type CommandMessage, type SessionSummary } from 'igvjs-mcp-viewer/protocol'
import worker from '../src/index.ts'
import toolsFixture from './fixtures/tools.json'
import { hg38Catalogues } from './catalogueTables.ts'
import { GENOME_LIST, GENOME_LIST_URL } from './genomeList.ts'
import { callTool, rpc, type ToolResult } from './mcp.ts'
import { openViewer, join, closeViewers } from './viewers.ts'

const CLONE = 'https://encode-api.3dg.io' // ENCODE_API_URL in wrangler.toml
const KEY = 'test-encode-api-key'
const S3 = 'https://encode-public.s3.amazonaws.com/2020/01/01'
const PORTAL = 'https://www.encodeproject.org'

/** What the clone answers to each request, set by each test. */
let clone: (url: URL, init: RequestInit | undefined) => Response | Promise<Response>
/** The requests the clone was sent. */
let asked: Array<{ url: URL; init: RequestInit | undefined }>

const down = () => new Response('{"detail":"down"}', { status: 503 })

// The genome list and the hg38 tables are answered as in search.test.ts; the clone by `clone`; any other fetch fails.
beforeAll(() => {
  const answers: Record<string, () => Response> = { [GENOME_LIST_URL]: () => Response.json(GENOME_LIST), ...hg38Catalogues() }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.startsWith(`${CLONE}/`)) {
      asked.push({ url: new URL(url), init })
      return clone(new URL(url), init)
    }
    if (!(url in answers)) throw new Error(`unexpected fetch of ${url}`)
    return answers[url]()
  })
})
beforeEach(() => {
  asked = []
  clone = down
})
afterEach(closeViewers)

/** A JSON-RPC request to a Worker deployed with the clone's key. */
let rpcId = 0
function keyedRpc(method: string, params: object) {
  const request = new Request<unknown, IncomingRequestCfProperties>('https://igv-bot.test/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
  return worker.fetch(request, { ...env, ENCODE_API_KEY: KEY } as Env)
}

async function keyedCall(name: string, args: object = {}) {
  const res = await keyedRpc('tools/call', { name, arguments: args })
  return (await res.json<{ result: ToolResult }>()).result
}

function cloneFile(accession: string, fields: Record<string, unknown> = {}) {
  return {
    '@id': `/files/${accession}/`,
    accession,
    file_format: 'bigWig',
    output_type: 'fold change over control',
    assembly: 'GRCh38',
    assay_title: 'TF ChIP-seq',
    biosample_term_name: 'K562',
    target_label: 'CTCF',
    lab: '/labs/bradley-bernstein/',
    lab_title: 'Bradley Bernstein, Broad',
    dataset: '/experiments/ENCSR000AKO/',
    dataset_accession: 'ENCSR000AKO',
    biological_replicates: [1, 2],
    technical_replicates: ['1_1', '2_1'],
    href: `/files/${accession}/@@download/${accession}.bigWig`,
    s3_url: `${S3}/${accession}.bigWig`,
    ...fields,
  }
}

function found(files: object[], total = files.length) {
  return () => Response.json({ '@graph': files, total, limit: 20, from: 0, snapshot: '2026-11-06', generation: 'a-uuid' })
}

const TRACKS = 'Tracks:\n'

function tracksIn(result: ToolResult): Array<Record<string, string>> {
  const text = result.content[0].text!
  return JSON.parse(text.slice(text.indexOf(TRACKS) + TRACKS.length))
}

/** What search.test.ts expects of the tables for the same search: the reply of a Worker with no clone. */
const FROM_THE_TABLES = {
  counted: /^3 tracks match in the Catalogues for hg38 \(ENCODE 3, 4DN 0\)\.\n\nTracks:\n/,
  rows: [
    { name: 'Homo sapiens K562 CTCF', url: `${PORTAL}/files/ENCFF001AAA/@@download/ENCFF001AAA.bigWig` },
    { name: 'Homo sapiens K562 CTCF', url: `${PORTAL}/files/ENCFF002AAA/@@download/ENCFF002AAA.bigWig` },
    { name: 'Homo sapiens K562 CTCF', url: `${PORTAL}/files/ENCFF008AAA/@@download/ENCFF008AAA.bigBed` },
  ],
}

function expectTheTablesAnswer(result: ToolResult) {
  expect(result.isError).toBeFalsy()
  expect(result.content[0].text).toMatch(FROM_THE_TABLES.counted)
  expect(tracksIn(result).map(({ name, url }) => ({ name, url }))).toEqual(FROM_THE_TABLES.rows)
}

describe('search_catalogues on a Worker with the ENCODE clone', () => {
  it("replies with the clone's ENCODE rows, each with its S3 link as url, in the reply the tables give", async () => {
    clone = found([cloneFile('ENCFF111AAA'), cloneFile('ENCFF222AAA', { output_type: 'signal p-value', biological_replicates: [1] })])

    const result = await keyedCall('search_catalogues', { genome: 'hg38', text: 'CTCF' })

    expect(result.isError).toBeFalsy()
    expect(result.content[0].text).toMatch(/^2 tracks match in the Catalogues for hg38 \(ENCODE 2, 4DN 0\)\.\n\nTracks:\n/)
    expect(tracksIn(result)).toEqual([
      {
        catalogue: 'ENCODE',
        name: 'K562 CTCF',
        url: `${S3}/ENCFF111AAA.bigWig`,
        accession: 'ENCFF111AAA',
        biosample: 'K562',
        assay: 'TF ChIP-seq',
        target: 'CTCF',
        outputType: 'fold change over control',
        format: 'bigWig',
        lab: 'Bradley Bernstein, Broad',
        experiment: 'ENCSR000AKO',
        bioRep: '1,2',
        techRep: '1_1,2_1',
      },
      expect.objectContaining({ url: `${S3}/ENCFF222AAA.bigWig`, outputType: 'signal p-value', bioRep: '1' }),
    ])
  })

  it('asks the clone for track files of the genome under its ENCODE name, with the filters as its fields and "ChIP-seq" as both its ChIP-seq assays', async () => {
    clone = found([cloneFile('ENCFF111AAA')])

    await keyedCall('search_catalogues', {
      genome: 'hg38',
      text: 'Bernstein',
      biosample: 'K562',
      assay: 'ChIP-seq',
      target: 'CTCF',
      outputType: 'fold change over control',
    })

    expect(asked).toHaveLength(1)
    const [{ url, init }] = asked
    expect(url.pathname).toBe('/search/')
    const sent = (name: string) => url.searchParams.getAll(name)
    expect(sent('type')).toEqual(['File'])
    expect(sent('assembly')).toEqual(['GRCh38'])
    expect(sent('file_format')).toEqual(['bigWig', 'bigBed', 'bedpe', 'vcf']) // no tsv, no hic
    expect(sent('biosample_term_name')).toEqual(['K562'])
    expect(sent('assay_title')).toEqual(['TF ChIP-seq', 'Histone ChIP-seq'])
    expect(sent('target_label')).toEqual(['CTCF'])
    expect(sent('output_type')).toEqual(['fold change over control'])
    expect(sent('searchTerm')).toEqual(['Bernstein'])
    expect(sent('limit')).toEqual(['20'])
    expect(sent('field')).toEqual(expect.arrayContaining(['accession', 'href', 's3_url']))
    expect(init).toMatchObject({ headers: { Accept: 'application/json', 'X-API-Key': KEY }, redirect: 'manual' })
  })

  it('sends an assay other than "ChIP-seq" as given, and leaves out what the search leaves out', async () => {
    clone = found([cloneFile('ENCFF111AAA', { assay_title: 'DNase-seq', target_label: undefined, lab_title: undefined })])

    const result = await keyedCall('search_catalogues', { genome: 'hg38', assay: 'DNase-seq' })

    const { searchParams } = asked[0].url
    expect(searchParams.getAll('assay_title')).toEqual(['DNase-seq'])
    for (const left of ['biosample_term_name', 'target_label', 'output_type', 'searchTerm']) expect(searchParams.has(left)).toBe(false)
    expect(tracksIn(result)[0].name).toBe('K562 DNase-seq') // an assay that is not ChIP-seq is part of the name
    expect(tracksIn(result)[0].lab).toBe('bradley-bernstein') // a snapshot with no lab titles names the lab by its path
  })

  it("counts ENCODE by the clone's total, and still searches 4DN in its table", async () => {
    clone = found([cloneFile('ENCFF111AAA'), cloneFile('ENCFF222AAA')], 1234)

    const result = await keyedCall('search_catalogues', { genome: 'hg38', biosample: 'K562' })

    expect(result.content[0].text).toMatch(
      /^1235 tracks match in the Catalogues for hg38 \(ENCODE 1234, 4DN 1\)\. The first 3 are below: narrow the search to see others\.\n\nTracks:\n/,
    )
    expect(tracksIn(result).map(({ catalogue, accession }) => ({ catalogue, accession }))).toEqual([
      { catalogue: 'ENCODE', accession: 'ENCFF111AAA' },
      { catalogue: 'ENCODE', accession: 'ENCFF222AAA' },
      { catalogue: '4DN', accession: '4DNFI002AAA' },
    ])
  })

  it("gives a file the clone has no S3 link for the portal's link, as the tables do", async () => {
    clone = found([cloneFile('ENCFF111AAA', { s3_url: undefined })])

    const result = await keyedCall('search_catalogues', { genome: 'hg38', text: 'CTCF' })

    expect(tracksIn(result)[0].url).toBe(`${PORTAL}/files/ENCFF111AAA/@@download/ENCFF111AAA.bigWig`)
  })

  it.each<[string, () => Response | Promise<Response>]>([
    ['answers 503', down],
    ['refuses the key', () => new Response('{"detail":"Forbidden"}', { status: 403 })],
    ['does not answer in time', () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))],
    ['finds no ENCODE file', found([])],
  ])('when the clone %s, replies from the ENCODE tables as a Worker without the clone does', async (_, answer) => {
    clone = answer

    const result = await keyedCall('search_catalogues', { genome: 'hg38', text: 'CTCF K562' })

    expect(asked).toHaveLength(1)
    expectTheTablesAnswer(result)
  })
})

describe('search_catalogues on a Worker without the key', () => {
  it('replies from the ENCODE tables and never asks the clone', async () => {
    const result = await callTool('search_catalogues', undefined, { genome: 'hg38', text: 'CTCF K562' })

    expectTheTablesAnswer(result)
    expect(asked).toEqual([])
  })
})

const SUMMARY: SessionSummary = { genome: 'hg38', loci: ['all'], tracks: [], crosshairs: false, centreLine: false, controls: false }

/** Calls load_tracks with `tracks` on a Room with a Viewer, and gives the tracks of the command the Viewer was sent. */
async function tracksSent(room: string, tracks: Array<{ url: string; name?: string; graphType?: string }>, call: typeof keyedCall = keyedCall) {
  const viewer = await openViewer(room)
  await join(viewer)
  const reply = call('load_tracks', { room, tracks })
  const message = (await viewer.next()) as CommandMessage
  expect(message.type).toBe(MessageType.COMMAND)
  viewer.send({ type: MessageType.ACK, id: message.id, ok: true, summary: SUMMARY })
  const result = await reply
  expect(result.isError).toBeFalsy()
  expect(result.content[0].text).toMatch(/^Done\.\n\nSession summary:\n/) // no note: the reply is as it was
  return (message.command as { tracks: Array<{ url: string; name?: string; graphType?: string }> }).tracks
}

const PORTAL_LINK = `${PORTAL}/files/ENCFF001AAA/@@download/ENCFF001AAA.bigWig`
const BARE_HOST_LINK = 'https://encodeproject.org/files/ENCFF002AAA/@@download/ENCFF002AAA.bigWig'
const UNRESOLVED_LINK = `${PORTAL}/files/ENCFF003AAA/@@download/ENCFF003AAA.bigWig`
const OTHER_LINKS = ['https://example.org/ctcf.bigWig', `${PORTAL}/experiments/ENCSR000AKO/`]

describe('load_tracks on a Worker with the ENCODE clone', () => {
  it('sends the Viewer the S3 link of each ENCODE file link, resolved in one request, and every other URL as given', async () => {
    clone = (url) =>
      Response.json({
        results: url.searchParams.getAll('ref').map((ref) =>
          ref === UNRESOLVED_LINK
            ? { ref, error: 'no S3 link in this snapshot' }
            : { ref, accession: ref.slice(-18, -7), s3_url: `${S3}/${ref.slice(-18)}` },
        ),
      })

    const sent = await tracksSent('ENC0DE0001', [
      { url: PORTAL_LINK, name: 'K562 CTCF' },
      { url: OTHER_LINKS[0], name: 'mine' },
      { url: BARE_HOST_LINK },
      { url: UNRESOLVED_LINK },
      { url: OTHER_LINKS[1] },
    ])

    expect(sent).toEqual([
      { url: `${S3}/ENCFF001AAA.bigWig`, name: 'K562 CTCF' },
      { url: OTHER_LINKS[0], name: 'mine' },
      { url: `${S3}/ENCFF002AAA.bigWig` },
      { url: UNRESOLVED_LINK },
      { url: OTHER_LINKS[1] },
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0].url.pathname).toBe('/resolve-s3/')
    expect(asked[0].url.searchParams.getAll('ref')).toEqual([PORTAL_LINK, BARE_HOST_LINK, UNRESOLVED_LINK])
    expect(asked[0].init).toMatchObject({ headers: { 'X-API-Key': KEY } })
  })

  it('resolves a lone ENCODE link, which the clone answers for itself', async () => {
    clone = () => Response.json({ accession: 'ENCFF001AAA', s3_url: `${S3}/ENCFF001AAA.bigWig` })

    expect(await tracksSent('ENC0DE0002', [{ url: PORTAL_LINK }])).toEqual([{ url: `${S3}/ENCFF001AAA.bigWig` }])
  })

  it.each<[string, () => Response | Promise<Response>]>([
    ['has no S3 link for a lone link', () => Response.json({ detail: 'no S3 link' }, { status: 404 })],
    ['answers 503', down],
    ['does not answer in time', () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))],
  ])('when the clone %s, sends the link as given', async (_, answer) => {
    clone = answer

    expect(await tracksSent('ENC0DE0003', [{ url: PORTAL_LINK, name: 'K562 CTCF' }])).toEqual([{ url: PORTAL_LINK, name: 'K562 CTCF' }])
    expect(asked).toHaveLength(1)
  })

  it('does not ask the clone when no track is an ENCODE file link', async () => {
    expect(await tracksSent('ENC0DE0004', [{ url: OTHER_LINKS[0] }, { url: OTHER_LINKS[1] }])).toEqual([{ url: OTHER_LINKS[0] }, { url: OTHER_LINKS[1] }])
    expect(asked).toEqual([])
  })
})

describe('load_tracks of sequence contribution scores on a Worker with the ENCODE clone', () => {
  const COUNTS = 'counts sequence contribution scores'
  const answering = (outputTypes: Record<string, string>) => (url: URL) =>
    Response.json({
      results: url.searchParams.getAll('ref').map((ref) => {
        const accession = /ENCFF[A-Z0-9]{6}/.exec(ref)![0]
        return { ref, accession, s3_url: `${S3}/${accession}.bigWig`, output_type: outputTypes[accession] ?? 'fold change over control' }
      }),
    })

  it('loads them as dynseq, asked of the clone by accession for a link already in the bucket, and leaves other files and a given graph type alone', async () => {
    clone = answering({ ENCFF001AAA: COUNTS, ENCFF004AAA: 'profile sequence contribution scores', ENCFF005AAA: COUNTS })

    const sent = await tracksSent('ENC0DE0006', [
      { url: PORTAL_LINK },
      { url: `${S3}/ENCFF004AAA.bigWig`, name: 'profile' },
      { url: `${S3}/ENCFF005AAA.bigWig`, graphType: 'line' },
      { url: `${S3}/ENCFF006AAA.bigWig` },
      { url: `${S3}/ENCFF007AAA.bigBed` },
    ])

    expect(sent).toEqual([
      { url: `${S3}/ENCFF001AAA.bigWig`, graphType: 'dynseq' },
      { url: `${S3}/ENCFF004AAA.bigWig`, name: 'profile', graphType: 'dynseq' },
      { url: `${S3}/ENCFF005AAA.bigWig`, graphType: 'line' },
      { url: `${S3}/ENCFF006AAA.bigWig` },
      { url: `${S3}/ENCFF007AAA.bigBed` },
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0].url.searchParams.getAll('ref')).toEqual([PORTAL_LINK, 'ENCFF004AAA', 'ENCFF005AAA', 'ENCFF006AAA'])
  })

  it('sends a bucket link as given when the clone does not answer', async () => {
    clone = down

    expect(await tracksSent('ENC0DE0007', [{ url: `${S3}/ENCFF004AAA.bigWig` }])).toEqual([{ url: `${S3}/ENCFF004AAA.bigWig` }])
  })

  it('search_catalogues gives such a row graphType dynseq, and no other row one', async () => {
    clone = found([cloneFile('ENCFF004AAA', { output_type: COUNTS, assay_title: 'ATAC-seq', target_label: undefined }), cloneFile('ENCFF001AAA')])

    const rows = tracksIn(await keyedCall('search_catalogues', { genome: 'hg38', query: 'K562' }))

    const ofEncode = rows.filter(({ catalogue }) => catalogue === 'ENCODE')
    expect(rows.filter(({ graphType }) => graphType)).toHaveLength(1)
    expect(ofEncode.map(({ accession, graphType }) => ({ accession, graphType }))).toEqual([
      { accession: 'ENCFF004AAA', graphType: 'dynseq' },
      { accession: 'ENCFF001AAA', graphType: undefined },
    ])
  })
})

describe('load_tracks on a Worker without the key', () => {
  it('sends an ENCODE link as given and never asks the clone', async () => {
    const withoutKey = (name: string, args: object = {}) => callTool(name, undefined, args)

    expect(await tracksSent('ENC0DE0005', [{ url: PORTAL_LINK }], withoutKey)).toEqual([{ url: PORTAL_LINK }])
    expect(asked).toEqual([])
  })
})

describe('query_encode', () => {
  const ANSWER = { columns: [{ name: 'n', type: 'UInt64' }], rows: [{ n: 42 }], row_count: 1 }
  const SCHEMA = { snapshot: '2026-11-06', views: [{ name: 'ENCODE_API.files', columns: [{ name: 's3_url', type: 'String' }] }] }

  it('given a query, sends it to the clone with its params and replies with the result as JSON, needing no Room', async () => {
    clone = () => Response.json(ANSWER)
    const query = 'SELECT count() AS n FROM ENCODE_API.files WHERE biosample_term_name = {cell:String} LIMIT 1'

    const result = await keyedCall('query_encode', { query, params: { cell: 'K562' } })

    expect(result.isError).toBeFalsy()
    expect(JSON.parse(result.content[0].text!)).toEqual(ANSWER)
    expect(asked).toHaveLength(1)
    const [{ url, init }] = asked
    expect(url.pathname).toBe('/sql/')
    expect(init).toMatchObject({ method: 'POST', headers: { 'X-API-Key': KEY, 'Content-Type': 'application/json' } })
    expect(JSON.parse(init!.body as string)).toEqual({ query, params: { cell: 'K562' } })
  })

  it.each([{}, { query: '' }, { query: '  ' }])('given %j, replies with the schema', async (args) => {
    clone = (url) => (url.pathname === '/sql/schema' ? Response.json(SCHEMA) : down())

    const result = await keyedCall('query_encode', args)

    expect(result.isError).toBeFalsy()
    expect(JSON.parse(result.content[0].text!)).toEqual(SCHEMA)
    expect(asked[0].init?.method).toBeUndefined()
  })

  it("given a query the clone refuses, replies with an error carrying the clone's own detail", async () => {
    clone = () => Response.json({ detail: "Unknown identifier 'biosampel' in scope SELECT biosampel" }, { status: 400 })

    const result = await keyedCall('query_encode', { query: 'SELECT biosampel FROM ENCODE_API.files LIMIT 1' })

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toBe("Error: Unknown identifier 'biosampel' in scope SELECT biosampel")
  })

  it.each(['a query', 'the schema'])('asked for %s when the clone is down, replies with an error that says so', async (what) => {
    const result = await keyedCall('query_encode', what === 'a query' ? { query: 'SELECT 1 LIMIT 1' } : {})

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toBe('Error: the ENCODE query service could not be reached. Try again.')
  })

  it('takes the room the model passes on every call, and ignores it', async () => {
    clone = () => Response.json(ANSWER)

    expect((await keyedCall('query_encode', { query: 'SELECT 1 AS n LIMIT 1', room: 'ENC0DE0006' })).isError).toBeFalsy()
  })

  it('is listed only by a Worker with the key, which lists every other tool as the Worker without it does', async () => {
    type Listed = { result: { tools: Array<Record<string, unknown>> } }
    const pinned = ({ name, title, description, inputSchema }: Record<string, unknown>) => ({ name, title, description, inputSchema })
    const withoutKey = (await (await rpc('tools/list', {})).json<Listed>()).result.tools
    const withKey = (await (await keyedRpc('tools/list', {})).json<Listed>()).result.tools.map(pinned)

    expect(withoutKey.map(({ name }) => name)).not.toContain('query_encode')
    expect(withKey.slice(0, -1)).toEqual(toolsFixture)
    expect(withKey.at(-1)).toMatchObject({ name: 'query_encode', title: 'Query ENCODE with SQL' })
    expect(withKey.at(-1)!.description).toContain('pass it to load_tracks')
    expect(withKey.at(-1)!.description).not.toMatch(/clone|snapshot|blocked|redirect/i)
    expect(Object.keys((withKey.at(-1)!.inputSchema as { properties: object }).properties)).toEqual(['query', 'params', 'room'])
  })
})
