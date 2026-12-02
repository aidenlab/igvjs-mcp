/**
 * The ENCODE clone: a private copy of the ENCODE portal's metadata behind a
 * REST API, which gives each file's direct public S3 link (ADR 0007). The
 * Worker asks it server to server, under a key.
 */

import { graphTypeOf } from './catalogues.ts'

/** One File row of a clone search. Any field may be missing, and a field may hold one value or several. */
export type CloneFile = Record<string, string | number | Array<string | number> | undefined>

/** The clone did not answer usably: no reply in time, a network error, a refusal of the key, or a failure of its own. */
export interface CloneUnavailable {
  ok: false
  unavailable: true
}

export type CloneSearchResult = { ok: true; files: CloneFile[]; total: number } | CloneUnavailable
/** `files` holds each ref the clone has an S3 link for, by the ref as it was sent. */
/** What the clone knows of a file it was asked for: its direct S3 link and, from a clone that gives it, its output type. */
export interface ResolvedFile {
  s3Url: string
  outputType?: string
}
export type CloneResolveResult = { ok: true; files: Map<string, ResolvedFile> } | CloneUnavailable
/** `detail` is the clone's own account of a query it refused, such as ClickHouse's message for a bad one. */
export type CloneSqlResult = { ok: true; result: unknown } | { ok: false; unavailable?: false; detail: string } | CloneUnavailable
export type CloneSchemaResult = { ok: true; schema: unknown } | CloneUnavailable

export interface EncodeClone {
  /** `GET /search/`: repeated parameters, the values of one ORed and different ones ANDed. */
  search: (params: Array<[name: string, value: string]>) => Promise<CloneSearchResult>
  /** `GET /resolve-s3/`: the S3 link of each ref, which is a file accession, an encodeproject.org file URL or an href. */
  resolveS3: (refs: string[]) => Promise<CloneResolveResult>
  /** `POST /sql/`: one read-only ClickHouse SELECT. */
  sql: (query: string, params?: Record<string, unknown>) => Promise<CloneSqlResult>
  /** `GET /sql/schema`: the views, their columns and example queries. */
  sqlSchema: () => Promise<CloneSchemaResult>
}

/** How long the clone is given to answer a search or a query. */
const TIMEOUT_MS = 8_000

/**
 * How long it is given for a lookup by key, a file's link or the schema: these
 * answer in half a second, 2 s at the slowest measured (2026-12-01), and a
 * track waits on the first before it loads.
 */
const LOOKUP_TIMEOUT_MS = 4_000

/** How many refs one `/resolve-s3/` request takes. */
const MAX_REFS = 25

const UNAVAILABLE: CloneUnavailable = { ok: false, unavailable: true }

/** A link the Viewer can be handed. */
function isLink(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('https://')
}

/**
 * The clone at `baseUrl`, asked under `key`. `fetcher` is the fetch it is
 * asked with; the default is looked up at each call, so a test's stub of the
 * global is the one used.
 */
export function encodeClone(baseUrl: string, key: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): EncodeClone {
  /** One request. No answer at all is `undefined`; a redirect is not followed, since the key must go nowhere else. */
  async function ask(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response | undefined> {
    try {
      return await fetcher(new URL(path, baseUrl).toString(), {
        ...init,
        headers: { Accept: 'application/json', 'X-API-Key': key, ...init.headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      console.warn(`[encode clone] ${path.split('?')[0]} did not answer:`, error)
      return undefined
    }
  }

  /** The body of a 200, or `undefined` for anything else, said in the log. */
  async function jsonOf(response: Response | undefined, path: string): Promise<Record<string, unknown> | undefined> {
    if (!response) return undefined
    if (response.status !== 200) {
      console.warn(`[encode clone] ${path} answered ${response.status}`)
      return undefined
    }
    try {
      const body: unknown = await response.json()
      return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined
    } catch {
      console.warn(`[encode clone] ${path} answered what is not JSON`)
      return undefined
    }
  }

  return {
    async search(params) {
      const body = await jsonOf(await ask(`/search/?${new URLSearchParams(params)}`), '/search/')
      if (!body || !Array.isArray(body['@graph'])) return UNAVAILABLE
      const files = body['@graph'] as CloneFile[]
      return { ok: true, files, total: typeof body.total === 'number' ? body.total : files.length }
    },

    async resolveS3(refs) {
      const files = new Map<string, ResolvedFile>()
      const distinct = [...new Set(refs)]
      for (let start = 0; start < distinct.length; start += MAX_REFS) {
        const batch = distinct.slice(start, start + MAX_REFS)
        const response = await ask(`/resolve-s3/?${new URLSearchParams(batch.map((ref) => ['ref', ref]))}`, {}, LOOKUP_TIMEOUT_MS)
        // A lone ref the clone cannot resolve is answered with an error status; the clone itself is there.
        if (response && [400, 404, 409].includes(response.status)) continue
        const body = await jsonOf(response, '/resolve-s3/')
        if (!body) return UNAVAILABLE
        // One ref is answered for itself, several as a list in the order sent.
        const results: unknown[] = Array.isArray(body.results) ? body.results : [{ ...body, ref: batch[0] }]
        for (const result of results) {
          const { ref, s3_url, output_type } = (result ?? {}) as { ref?: unknown; s3_url?: unknown; output_type?: unknown }
          if (typeof ref === 'string' && isLink(s3_url)) files.set(ref, { s3Url: s3_url, ...(typeof output_type === 'string' ? { outputType: output_type } : {}) })
        }
      }
      return { ok: true, files }
    },

    async sql(query, params) {
      const response = await ask('/sql/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, ...(params ? { params } : {}) }),
      })
      // A query the clone refuses is the model's to read and mend; a refused key or a failing clone is not.
      if (response && response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 403) {
        let detail: unknown
        try {
          detail = (await response.json<{ detail?: unknown }>()).detail
        } catch {
          // No detail is given below.
        }
        return { ok: false, detail: typeof detail === 'string' ? detail : JSON.stringify(detail ?? `the clone answered ${response.status}`) }
      }
      const result = await jsonOf(response, '/sql/')
      return result ? { ok: true, result } : UNAVAILABLE
    },

    async sqlSchema() {
      const schema = await jsonOf(await ask('/sql/schema', {}, LOOKUP_TIMEOUT_MS), '/sql/schema')
      return schema ? { ok: true, schema } : UNAVAILABLE
    },
  }
}

/** The hosts of the ENCODE portal, whose `/files/` links are only redirects to S3. */
const ENCODE_HOSTS = ['www.encodeproject.org', 'encodeproject.org']

function isEncodeFileLink(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    return ENCODE_HOSTS.includes(hostname) && pathname.startsWith('/files/')
  } catch {
    return false
  }
}

/** ENCODE's public bucket, whose links the clone gives: a file there is named by its accession. */
const ENCODE_BUCKET_HOST = 'encode-public.s3.amazonaws.com'

/**
 * What to ask the clone of a track's file by: the link itself for a portal
 * link, the accession for a bigWig already in ENCODE's bucket, which is asked
 * only for its output type. `undefined` for any other URL.
 */
function refOf(url: string): string | undefined {
  if (isEncodeFileLink(url)) return url
  try {
    const { hostname, pathname } = new URL(url)
    return hostname === ENCODE_BUCKET_HOST ? /\/(ENCFF[A-Z0-9]{6})\.bigWig$/.exec(pathname)?.[1] : undefined
  } catch {
    return undefined
  }
}

/**
 * `tracks` as the Viewer is to load them, asked of the clone in one request:
 * each ENCODE portal link replaced by the file's direct S3 link, and each
 * ENCODE file whose output type calls for a graph type given it, unless the
 * track came with one. A file the clone does not know, and every track when
 * the clone is unavailable, is left as it was.
 */
export async function withS3Links<Track extends { url: string; graphType?: string }>(tracks: Track[], clone: EncodeClone): Promise<Track[]> {
  const refs = tracks.map(({ url }) => refOf(url))
  const asked = refs.filter((ref) => ref !== undefined)
  if (asked.length === 0) return tracks
  const resolved = await clone.resolveS3(asked)
  if (!resolved.ok) return tracks
  return tracks.map((track, index) => {
    const file = resolved.files.get(refs[index] ?? '')
    if (!file) return track
    const graphType = track.graphType ?? graphTypeOf(file.outputType)
    // A link already in the bucket is kept as given: the clone was asked about the file, not for another link.
    return { ...track, url: isEncodeFileLink(track.url) ? file.s3Url : track.url, ...(graphType ? { graphType } : {}) }
  })
}
