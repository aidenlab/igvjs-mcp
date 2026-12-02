# igvjs-mcp

A Connector for Claude and ChatGPT that lets the model open and drive an [igv.js](https://github.com/igvteam/igv.js) genome browser shown beside the conversation. A person knows it as **igv-bot**.

**It works in Claude desktop, claude.ai on the web, and ChatGPT desktop in Codex mode.** A plain ChatGPT chat and ChatGPT on the web are not supported; see the findings in [`docs/v1-design.md`](docs/v1-design.md).

The vocabulary used here (Host, Connector, Viewer, Room, Join link, …) is defined in [`GLOSSARY.md`](GLOSSARY.md). The design is in [`docs/v1-design.md`](docs/v1-design.md) and [`docs/adr/`](docs/adr/). The tools the model is given, and how each is used, are listed in [`docs/tools.md`](docs/tools.md).

## How it works

- The **Viewer** is an ordinary web page that houses igv.js. It opens on hg38 in whole-genome view with the genome's default gene annotation track.
- The **server** is a Cloudflare Worker with two public faces: an MCP endpoint (`/mcp`, stateless Streamable HTTP) for the Host, and a WebSocket endpoint (`/ws`) for Viewers, backed by one Durable Object per **Room**.
- Each MCP session is bound to a Room whose short id is minted on `initialize`. A request that carries no such id but does carry ChatGPT's `x-openai-session` header gets a Room id derived from it by HMAC, under the `SESSION_HMAC_SECRET` secret.
- An MCP session is not a Conversation: Claude desktop moves one Conversation across two MCP sessions. So `open_viewer` names the Room id in its reply, and every tool takes an optional `room` that the model passes back; a call carrying it acts on that Room whichever MCP session it arrives through (ADR 0003). `open_viewer` without `room` mints a new Room, so every Conversation starts with the default Viewer; with `room` it returns that Room, and the Viewer restores the Session saved there.
- The `open_viewer` tool returns a **Join link**: the Viewer's URL carrying `?room=`. Opening it shows the Viewer, which joins that Room over WebSocket, shows the Room id in its status line, and reconnects by itself if the socket drops. A page that shows the Viewer inside it, such as geenee's Workspace, adds `embedded` to the Join link (`/?room=<Room id>&embedded`): the Viewer is then **Embedded** and never shows the Shareable URL, and its Controls are the Navigation bar alone.
- Hosts that render MCP Apps also show a **Join card** in the Conversation: one line of status and an "Open igv-bot" button that opens the Join link through the Host.

- The model moves the Viewer with **Commands**, each sent by a tool of its own: `go_to_locus`, `go_to_gene`, `zoom_in` and `zoom_out`. A tool call becomes one command pushed to every Viewer in the Room; the Viewer applies it to igv.js and acks, and the first ack becomes the reply. An acked reply carries the **Session summary**: genome, loci, tracks in display order (with each one's Track type, height and Track options), whether the crosshairs and centre line are showing, and whether the Controls are. With no Viewer in the Room the reply says to pass `room` or open one, and has no summary to carry; with no ack within 15 seconds it is "sent, unconfirmed", with the summary the Room last heard if it has one.
- A person also changes the Viewer by hand: panning and zooming in igv.js, a track's gear menu, dragging tracks into a new order, removing a track. The model is not notified; it learns of a hand change from the Session summary on its next tool reply, or by asking with `read_session_summary`, a Command that changes nothing. The Viewer also sends its Room the Session summary after every change, whoever made it, once igv.js has been quiet for a quarter of a second, so a drag is one message.
- The model turns a loose request ("CTCF ChIP-seq in K562") into tracks with `search_catalogues`, which searches the ENCODE and 4DN **Catalogues** on the server and sends the Viewer nothing. It searches for the genome in the Room's Session summary unless it is given one, and replies with the count of all matching rows and at most 20 of them in full, each with the name and URL to load it. The search is in `server/src/catalogues.ts`. Where the Worker has the `ENCODE_API_KEY` secret, ENCODE is asked of a clone of its portal first (`server/src/encodeClone.ts`, ADR 0007), whose rows carry direct S3 links; `load_tracks` sends ENCODE portal links as S3 links, and `query_encode` researches the clone with SQL.
- The model loads tracks with `load_tracks`, one or several in a call, each from a URL: a Catalogue row's, or any the person gives that their browser can fetch. A track that does not load is reported with igv.js's own error and the others are still loaded. `remove_track` removes one track, addressed by its name or by its position in the Session summary, counted from 1 at the top; a name or position that matches nothing is an error listing the tracks. Addressing is in `viewer/src/trackAddress.ts`.
- The model sets track height with `set_track_height`, for one track, several, or all: a number of pixels from 1 to 1000, or "taller" (×1.5) or "shorter" (×2/3), so that one undoes the other. Tracks are addressed as for `remove_track`, by `names` and `positions`, or with `all`. The sequence track keeps the height igv.js gives it. The Session summary gives heights in whole pixels. The arithmetic is in `viewer/src/trackHeight.ts`.
- The model changes a track's other Track options with the **track tools**, each named for what a person asks to change (ADR 0005): `rename_track`, `set_track_color`, `set_data_range`, `set_signal_style`, `set_display_mode`, `set_color_by`, `group_reads`, `show_track_parts`, `set_visibility_window` and `set_arcs`. Each but `rename_track` takes `names`, `positions` or `all`, applies only to the Track types that offer the option, and is all or nothing: the Viewer checks every value against every live track chosen before it changes any. The legal values are read from igv.js's own menus. When a Command was carried out other than as asked (a value already set, a track passed over by `all`), the reply begins with a one-line `Note:` (ADR 0006). The Session summary gives each track's Track type and, as `options`, the Track options set on it. Each tool's checks are in its own `viewer/src/track*.ts`; [`docs/tools.md`](docs/tools.md) gives every argument.
- The model shows or hides the crosshairs with `set_crosshairs` and the centre line with `set_centre_line`, each taking `show`. Both are in the Session summary and are restored with the Session. The whole-genome view has neither, so showing one there is an error, and going to the whole-genome view hides both, as it does in igv.js.
- The model shows or hides the **Controls** (igv.js's Navigation bar and, unless the Viewer is Embedded, the Shareable URL) with `set_controls`, taking `show`, as the person does with the "Show controls" / "Hide controls" button. They start hidden. Whether they are shown is in the Session summary as `controls`, and is kept in the Viewer settings beside the Session, not in it, so it is restored on a reload but never rides in the Shareable URL.

A Command's tool is one row of `server/src/commandTools.ts`, its command in `viewer/src/protocol.ts` and its applier in `viewer/src/commands.ts`.

## Requirements

- [Node.js](https://nodejs.org) and npm

## Getting started

```sh
npm install
cp server/.dev.vars.example server/.dev.vars   # local stand-ins for the Worker's secrets
npm run dev:server   # the local Worker, on http://localhost:8787
npm run dev:viewer   # the Viewer, on http://localhost:5173 (in a second terminal)
```

Local development is the local Worker plus the locally served Viewer; there is no stdio entry point.

An MCP client running on this machine can use `http://localhost:8787/mcp` directly, for example Claude Code:

```sh
claude mcp add --transport http igv-bot-dev http://localhost:8787/mcp
```

A custom connector in Claude (desktop or web) or ChatGPT cannot: those Hosts connect from their own servers and need a public `https://` URL. To try a local Worker in those Hosts, give it one with a tunnel and use the address it prints, with `/mcp` appended, as the connector URL:

```sh
cloudflared tunnel --url http://localhost:8787
```

Only the MCP endpoint needs the tunnel. The Join link still points at `http://localhost:5173`, which your own browser opens. The Viewer joins its Room through its own address, `localhost:5173/ws`, which the Vite dev server passes on to the Worker at `localhost:8787` (`viewer/vite.config.ts`). It does not call `localhost:8787` itself: Claude desktop's built-in browser blocks a page from opening a socket to another local address, and the Viewer would sit at "Connection lost. Reconnecting…".

Or call the tool by hand:

```sh
# initialize: the mcp-session-id response header is the Room id
curl -si http://localhost:8787/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'

# open_viewer: replies with the Join link, http://localhost:5173/?room=<Room id>
curl -s http://localhost:8787/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'mcp-session-id: <Room id>' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"open_viewer","arguments":{}}}'
```

Open the Join link in a browser: the Viewer shows hg38 and reports "Connected · Room <Room id>".

With the Viewer open, a command tool moves it and replies with the Session summary:

```sh
curl -s http://localhost:8787/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'mcp-session-id: <Room id>' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"go_to_gene","arguments":{"gene":"MYC"}}}'
```

## Tests

```sh
npm run typecheck
npm run test:run         # server (in workerd, with fake Viewers on the socket) and Viewer unit tests
npm run test:roundtrip   # the built Viewer in headless Chromium against the local Worker
```

The round trip is kept out of `test:run` because it is not hermetic: igv.js fetches hg38 and looks genes up over the network. It needs Playwright's Chromium (`npx playwright install chromium`, once) and ports 4173 and 8797 free; it does not use the development ports.

## Deploying

There are two deployments, dev and prod, at fixed addresses. Nothing deploys from CI.

| Deployment | Worker        | Worker address               | Viewer (Pages project) | Viewer address                       |
| ---------- | ------------- | ---------------------------- | ---------------------- | ------------------------------------ |
| dev        | `igv-mcp-dev` | `https://igv-mcp-dev.3dg.io` | `igv-viewer-dev`       | `https://igv-viewer-dev.pages.dev/` |
| prod       | `igv-mcp`     | `https://igv-mcp.3dg.io`     | `igv-viewer`           | `https://igv-viewer.pages.dev/`     |

Hosts use `/mcp` on the Worker, Viewers `/ws`. `GET /version` on the Worker shows what a deployment runs, the Worker's version and the Viewer page's, each `<tag or branch> (<short sha>)`:

```json
{
  "worker": "main (83f47ca)",
  "viewer": { "url": "https://igv-viewer-dev.pages.dev/version.json", "version": "main (9e1d2b7)" }
}
```

The Viewer page's version is its `version.json`, which the deploy writes into the built page and the Worker reads from the page each time. If it cannot be read, `viewer` carries an `error` in place of `version`. After deploying, both scripts check that `/version` reports what they deployed.

```sh
scripts/deploy-wizard.sh                   # dev, first time: login, the secret, the Pages project, then each Host
scripts/deploy-dev.sh                      # dev, afterwards: run the tests, deploy the Worker, build and upload the Viewer
scripts/deploy-prod.sh prod-YYYY-MM-DD[.N] # prod: release a pushed tag
```

The dev deployment is deployed from the working tree. The prod deployment is released only from a `prod-` tag pushed to origin: the script checks the tag out into a throwaway worktree, runs the tests there, deploys the Worker and the Viewer, and checks that the live Worker's `/version` reports `prod-… (<short sha>)` for both. Rolling back is releasing an earlier tag. The first release creates the Pages project and `SESSION_HMAC_SECRET`.

```sh
git tag -a prod-2026-11-05 -m "release" main && git push origin prod-2026-11-05
scripts/deploy-prod.sh prod-2026-11-05
```

The Viewers have no custom domain: Join links point at their `pages.dev` addresses.

Both need a Cloudflare account that owns the `3dg.io` zone. The connector URL to give Claude or ChatGPT is `https://igv-mcp.3dg.io/mcp`, or `https://igv-mcp-dev.3dg.io/mcp` for dev. Before a release, go through [`docs/release-checklist.md`](docs/release-checklist.md) in both Hosts.

## Scripts

Run from the repository root.

| Command              | What it does                                                        |
| -------------------- | ------------------------------------------------------------------- |
| `npm run dev:server` | Start the local Worker with `wrangler dev`                          |
| `npm run dev:viewer` | Start the Viewer's Vite dev server with hot module reload           |
| `npm run build`      | Type-check the Viewer and build it as a static site into `viewer/dist/` |
| `npm run typecheck`  | Type-check both packages                                            |
| `npm run test:run`   | Run every test once                                                 |
| `npm test`           | Run the tests in watch mode                                         |

Run one package's tests with `npx vitest run --project server` or `--project viewer`, and a single file by adding its path.

## Project layout

Two packages joined by npm workspaces.

```
server/                  The Cloudflare Worker
  wrangler.toml          Worker configuration: the Room binding, VIEWER_URL, VIEWER_ORIGINS, the dev deployment
  .dev.vars.example      Local stand-ins for the Worker's secrets; copy to .dev.vars
  src/index.ts           Entry point: routes /mcp and /ws
  src/tools.ts           Registers the MCP tools; open_viewer and search_catalogues are here
  src/commandTools.ts    The Command tools, one row each
  src/joinCard.ts        The Join card, the one MCP App
  src/room.ts            The Room Durable Object
  src/roomId.ts          Minting, deriving and recognising Room ids
  test/                  Tests, run inside the Workers runtime
viewer/                  The Viewer web page
  index.html             Page entry point
  .env                   VITE_SERVER_URL: the server the Viewer joins its Room on
  src/main.ts            Creates the igv.js browser and joins the Room
  src/roomConnection.ts  The reconnecting connection to the Room
  src/controls.ts        The Controls: the Shareable URL and its copy button, and hiding them with igv.js's Navigation bar
  src/protocol.ts        The Viewer–Room wire protocol, shared with the server
  src/styles/            Sass stylesheets; class names follow BEM
  test/                  Tests
scripts/
  deploy-dev.sh          Deploy the dev Worker and Viewer
  deploy-prod.sh         Release a prod- tag to the prod Worker and Viewer
  deploy-common.sh       What the two deploy scripts share
  deploy-wizard.sh       First-time deployment and the checks in each Host, step by step
```

### Configuration

- `server/wrangler.toml`, `VIEWER_URL`: where the Viewer is served. Join links are built from it.
- `server/wrangler.toml`, `VIEWER_ORIGINS`: the origins allowed to open `/ws`. Any other `Origin` is refused with 403.
- `server/.dev.vars` (git-ignored; copy `server/.dev.vars.example`), `SESSION_HMAC_SECRET`: the key that derives ChatGPT's Room ids. Deployed, it is a Worker secret. Without it requests carrying only `x-openai-session` fail; there is no fallback key.
- `server/wrangler.toml`, `ENCODE_API_URL`, and the secret `ENCODE_API_KEY` (in `server/.dev.vars` locally): the ENCODE clone and its key (ADR 0007). Without the key the clone is off: ENCODE is searched in its igv-data tables alone, links go to the Viewer as given and there is no `query_encode`.
- `viewer/.env`, `VITE_SERVER_URL`: the server the Viewer connects to. Locally it is the Viewer's own dev server, which passes `/ws` on to the Worker.
- `viewer/vite.config.ts`: the dev server's port and its `/ws` pass-through to the local Worker.

The checked-in values are for local development. The deployments' values are in `[env.dev]` and `[env.prod]` of `server/wrangler.toml` and in `scripts/deploy-dev.sh` and `scripts/deploy-prod.sh`.

## License

[MIT](LICENSE)
