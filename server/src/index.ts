/**
 * Cloudflare Worker entry point for igv-bot.
 *
 * Routes:
 *   GET  /ws?room= - WebSocket upgrade → the Room's Durable Object (Viewers); Origin must be a Viewer origin
 *   POST /mcp      - MCP protocol (stateless Streamable HTTP, JSON responses)
 *   GET  /mcp      - 405 (no SSE stream)
 *   OPTIONS /mcp   - CORS preflight
 *   GET  /version  - the Worker's version and the Viewer page's (version.ts): JSON, or a page (versionPage.ts) when the request asks for HTML
 *   GET  /*        - 404 (the Viewer is hosted on its own origin, not by this Worker)
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { catalogueSource } from './catalogues.ts'
import { encodeClone } from './encodeClone.ts'
import { genomeListSource } from './genomes.ts'
import { deriveRoomId, isRoomId, mintRoomId } from './roomId.ts'
import { registerTools, SERVER_INSTRUCTIONS } from './tools.ts'
import { versionReport } from './version.ts'
import { versionPage } from './versionPage.ts'

// Re-exported so Cloudflare can find the Durable Object class.
export { Room } from './room.ts'

// One list, and one genome's Catalogue tables, for the life of the isolate, shared by every request it serves.
const listGenomes = genomeListSource()
const listCatalogueTables = catalogueSource()

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, mcp-session-id, mcp-protocol-version',
  'Access-Control-Expose-Headers': 'mcp-session-id',
}

function withCors(response: Response): Response {
  const patched = new Response(response.body, response)
  for (const [key, value] of Object.entries(CORS_HEADERS)) patched.headers.set(key, value)
  return patched
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const origin = request.headers.get('Origin')
      if (!origin || !env.VIEWER_ORIGINS.includes(origin)) {
        console.warn(`[ws] refused Origin: ${origin}`)
        return new Response('Origin not allowed', { status: 403 })
      }
      const room = url.searchParams.get('room')
      if (!isRoomId(room)) return new Response('Missing or malformed room', { status: 400 })
      return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request)
    }

    if (url.pathname === '/mcp') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
      if (request.method !== 'POST') {
        return new Response('Method not allowed. Use Streamable HTTP (POST).', {
          status: 405,
          headers: { ...CORS_HEADERS, Allow: 'POST, OPTIONS' },
        })
      }
      return withCors(await handleMcpRequest(request, env))
    }

    if (url.pathname === '/version' && request.method === 'GET') {
      const report = await versionReport(env.VERSION, env.VIEWER_URL)
      // A browser opening the address asks for HTML and gets a page; scripts (scripts/deploy-common.sh, curl) get the JSON.
      if (request.headers.get('Accept')?.includes('text/html')) {
        return new Response(versionPage(url.origin, report), {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        })
      }
      return Response.json(report)
    }

    return new Response('Not Found', { status: 404 })
  },
} satisfies ExportedHandler<Env>

interface JsonRpcMessage {
  id?: string | number | null
  method?: string
}

/**
 * Workers are stateless, so every request gets a fresh McpServer and transport.
 * The MCP session id is a Room id: minted on `initialize`, echoed back by the
 * Host on later requests, and read from the header here. ChatGPT does not echo
 * it but sends `x-openai-session` on every request; its Room id is derived from
 * that by HMAC under the SESSION_HMAC_SECRET secret (ADR 0002). A tool call
 * that carries a `room` argument acts on that Room instead (ADR 0003).
 */
async function handleMcpRequest(request: Request, env: Env): Promise<Response> {
  let body: JsonRpcMessage | JsonRpcMessage[]
  try {
    body = await request.json()
  } catch {
    return Response.json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, { status: 400 })
  }

  try {
    const sessionId = request.headers.get('mcp-session-id')
    const openaiSession = request.headers.get('x-openai-session')
    const methods = [body].flat().map((message) => message.method ?? 'response')
    console.log(
      `[mcp] ${methods.join(',')} | mcp-session-id: ${sessionId ? 'present' : 'none'} | x-openai-session: ${openaiSession ? 'present' : 'none'}`,
    )

    let roomId = isRoomId(sessionId) ? sessionId : null
    if (!roomId && openaiSession) {
      // No secret, no Room: there is no fallback key.
      if (!env.SESSION_HMAC_SECRET) {
        console.error('[mcp] SESSION_HMAC_SECRET is not set; refusing x-openai-session request')
        return Response.json(
          {
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Server misconfigured: SESSION_HMAC_SECRET is not set' },
            id: Array.isArray(body) ? null : (body.id ?? null),
          },
          { status: 500 },
        )
      }
      roomId = await deriveRoomId(openaiSession, env.SESSION_HMAC_SECRET)
    }

    const mcpServer = new McpServer({ name: 'igv-bot', version: env.VERSION }, { instructions: SERVER_INSTRUCTIONS })
    registerTools(mcpServer, {
      roomId,
      viewerUrl: env.VIEWER_URL,
      sendCommand: (commandRoomId, command) => env.ROOM.get(env.ROOM.idFromName(commandRoomId)).command(command),
      renewRoom: (renewedRoomId) => env.ROOM.get(env.ROOM.idFromName(renewedRoomId)).renew(),
      startRoomOn: (startedRoomId, session) => env.ROOM.get(env.ROOM.idFromName(startedRoomId)).startOn(session),
      readSummary: (readRoomId) => env.ROOM.get(env.ROOM.idFromName(readRoomId)).lastSummary(),
      listGenomes,
      listCatalogueTables,
      // No key, no clone: ENCODE is searched in its tables and links go to the Viewer as given.
      encodeClone: env.ENCODE_API_URL && env.ENCODE_API_KEY ? encodeClone(env.ENCODE_API_URL, env.ENCODE_API_KEY) : null,
    })
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    await mcpServer.connect(transport)

    const response = await transport.handleRequest(request, { parsedBody: body })

    if (!methods.includes('initialize') || !response.ok) return response
    const patched = new Response(response.body, response)
    patched.headers.set('mcp-session-id', roomId ?? mintRoomId())
    return patched
  } catch (error) {
    console.error('Error handling MCP request:', error)
    return Response.json(
      { jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null },
      { status: 500 },
    )
  }
}
