# The server pushes commands to the Viewer through a Room

The Viewer is a web page, not part of the MCP exchange (ADR 0001), so the server needs its own channel to it. That channel is a Room: one Durable Object, identified by a short server-minted Room id. `open_viewer` mints the Room and the model carries its id on every later call (ADR 0003). A Viewer opened from the Join link connects to its Room by WebSocket. A tool call becomes a command pushed to the Viewers in the Room; the Viewer applies it and answers with an ack: ok, or igv.js's own error, either way with the resulting Session summary, and, for a command that asks the Viewer for something, with its answer: the Shareable URL (#12). The tool waits about 15 seconds for the ack. With no Viewer in the Room, the tool replies that one must be opened first.

The Viewer also sends the Session summary and the Session to its Room after every change, whoever made it, so the Room always holds the latest of both.

This follows `juicebox-mcp`, which first tied a Room to an MCP session: the session id was minted as a Room id on `initialize`, and for ChatGPT, which does not echo that id back, it was derived by HMAC from the `x-openai-session` header. An MCP session is not a Conversation, though: Claude desktop moves one Conversation across two MCP sessions. ADR 0003 therefore has the model carry the Room id, and, since #6, has `open_viewer` mint a new Room for each Conversation instead of returning the MCP session's.

**Revised 2026-12-11 (#26).** The binding of MCP session to Room is retired. Since #6 no Join link named the MCP session's Room, so no Viewer ever joined it, and it cost a secret on every deployment and a failure whenever that secret was missing. No request header picks a Room now: a Room is minted by `open_viewer` and carried by the model, and nothing else. `initialize` still answers with an `mcp-session-id`, opaque and never read back, since whether every Host connects without one has not been tested.

## Considered Options

- **Queue commands for the Viewer to collect through Viewer-only MCP tools.** The first version of this ADR, needed only because an inline MCP App cannot be pushed to. Rejected along with inline embedding.

## Consequences

- The server is stateful: per Room it holds the sockets, the latest Session summary and the last saved Session, all expired after inactivity. The Session itself still lives in the Viewer; the Room's copy is a mirror, never the source of truth. The one thing the server writes there itself is where a Viewer starts: `open_viewer` given a genome or locus saves them as the Session of the new Room it mints (#7). It is read once, by the first Viewer to join, and from then on overwritten by that Viewer's own Session.
- A Viewer that joins a Room which already has a saved Session restores it, when it has just been opened; one that reconnects keeps its own. Reopening the Join link therefore brings back the last view, with no "one live Viewer" rule to enforce.
- A Room's stored data is deleted 24 hours after the last message from a Viewer, unless a Viewer is still connected, and the Room then answers a join with "expired". `open_viewer` given the id of such a Room makes it a new one: the model of a Conversation left for more than a day still passes the old Room id.
- The model is not notified when a person changes something by hand. It sees the current Session summary in the reply to its next tool call, or by asking for it.
- More than one Viewer may join a Room. All receive commands; tools that need an answer ask the first live one. Keeping several Viewers in step with each other's hand changes is not attempted in v1.
