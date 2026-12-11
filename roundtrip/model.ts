/**
 * The model's side of the round trip: tools called on the local Worker's /mcp,
 * and the Viewer the model's Join link opens, in a headless browser.
 */
import { expect } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright'
import type { SessionSummary } from 'igvjs-mcp-viewer/protocol'
import { SERVER_URL, VIEWER_URL } from './addresses.ts'

interface ToolResult {
  content: Array<{ type: string; text: string }>
  structuredContent?: { room?: string }
  isError?: boolean
}

let rpcId = 0
async function rpc(method: string, params: object) {
  const res = await fetch(`${SERVER_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
  return (await res.json()) as { result: ToolResult }
}

function replyOf({ result }: { result: ToolResult }) {
  return { text: result.content[0].text, isError: result.isError === true, structuredContent: result.structuredContent }
}

/** A model's first open_viewer, with no room: igv-bot opens in a new Room, on `args`' genome and locus if given. */
export async function openNew(args: { genome?: string; locus?: string } = {}) {
  return replyOf(await rpc('tools/call', { name: 'open_viewer', arguments: args }))
}

/** A new Room, minted by open_viewer as a model's first call gets one, and its id. */
export async function newRoom(): Promise<string> {
  return (await openNew()).structuredContent!.room!
}

/** A tool reply as it comes: its text, whether it is an error, and its structured content. The Room is named by the room argument, as a model names it. */
export async function toolReply(room: string, name: string, args: object = {}) {
  return replyOf(await rpc('tools/call', { name, arguments: { ...args, room } }))
}

/** A tool reply, with the Session summary it carries read out of its text. */
export async function callTool(room: string, name: string, args: object = {}) {
  const { text, isError } = await toolReply(room, name, args)
  const marker = 'Session summary:\n'
  expect(text).toContain(marker)
  const summary = JSON.parse(text.slice(text.indexOf(marker) + marker.length)) as SessionSummary
  return { text, isError, summary }
}

/** The start and end, in base pairs, of a locus such as "chr8:127,735,434-127,742,951". */
export function span(locus: string): [number, number] {
  const [start, end] = locus.split(':')[1].split('-').map((n) => Number(n.replaceAll(',', '')))
  return [start, end]
}

/** Shows the Controls by hand, as a person does to reach igv.js's Navigation bar: they start hidden. */
export async function showControls(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Show controls' }).click()
}

/** Opens the Join link of `room` in a headless browser and waits for the Viewer to join. */
export async function openViewer(room: string): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch()
  // ENCODE answers 403 to a browser that says it is headless, so this one does not say so.
  const userAgent = (await (await browser.newPage()).evaluate(() => navigator.userAgent)).replace('HeadlessChrome', 'Chrome')
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, userAgent })
  await page.goto(`${VIEWER_URL}/?room=${room}`)
  await page.locator('.viewer__status--joined').waitFor()
  return { browser, page }
}
