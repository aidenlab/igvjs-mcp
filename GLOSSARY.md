# igvjs-mcp

Lets a person explore genomic data with igv.js beside a Claude or ChatGPT conversation, mixing loose spoken requests to the model with precise hands-on manipulation in the genome browser itself.

## Language

**Host**:
The application a person talks to the model in and that displays the Viewer: Claude desktop, claude.ai on the web, or ChatGPT desktop in Codex mode.
_Avoid_: Client, chat app

**Conversation**:
One chat between a person and the model inside a Host.
_Avoid_: Session, chat session, thread

**Connector**:
This project as a person adds it to a Host, giving the model the ability to open and drive a Viewer.
_Avoid_: Plugin, integration

**Side panel**:
The Host's own browser pane beside the Conversation, where the Viewer is shown. Where a Host has none, a browser tab takes its place.
_Avoid_: Sidebar, artifact panel, canvas

**Viewer**:
The web page, opened in the Side panel, that houses the igv.js genome browser and, unless it is Embedded, the Shareable URL. A person knows it as igv-bot.
_Avoid_: Widget, app, embed

**Embedded**:
Said of a Viewer shown inside another page, such as geenee's Workspace, that supplies what surrounds it. An Embedded Viewer offers no Shareable URL on screen.
_Avoid_: Framed, in geenee, hosted (a Host is something else)

**Navigation bar**:
igv.js's own bar across the top of the genome browser, holding its locus box, chromosome list, zoom and toggle buttons.
_Avoid_: Navbar, toolbar, header

**Controls**:
The Navigation bar, and the Shareable URL where the Viewer offers one, hidden and shown together, by a person with one button in the Viewer or by the model. They are hidden when the Viewer first opens.
_Avoid_: Control panel, side panel, sidebar, toolbar

**Session**:
The complete description of what the genome browser is showing: genome, loci and tracks, as igv.js defines it. It is the single source of truth and is owned by the Viewer.
_Avoid_: State, config; and "session" for the connection between the Host and the server (an MCP session) or for the Conversation

**Track type**:
The kind of track igv.js draws, such as wig, annotation, alignment, variant or interact, which decides how the track looks and which Track options it offers. Always given as igv.js's own name, with its aliases folded into it, so genes and feature both read annotation.
_Avoid_: Format (how a file is read), class, kind

**Track option**:
One of the choices igv.js offers for how a single track is drawn, such as its display mode, graph type, data range or color. Track options are part of the Session.
_Avoid_: Track setting (Viewer settings are something else), property, attribute

**Viewer settings**:
What the Viewer shows around the genome browser that is no part of the Session, such as whether the Controls are shown. Owned by the Viewer and kept beside the Session, never in it, so the Session stays exactly as igv.js defines it.
_Avoid_: State, Viewer state, preferences

**Session summary**:
The compact account of the Session and the Viewer settings that the model is given with every tool reply, reflecting every change, whoever made it.
_Avoid_: State, context

**Room**:
The live channel on the server that joins the Connector to its Viewer, identified by a Room id. It carries commands to the Viewer and keeps the latest Session summary, Session and Viewer settings, until it expires after a day with no Viewer and no message.
_Avoid_: Session, channel

**Command**:
One instruction from a tool call to the Viewer, such as "go to this gene", pushed through the Room and answered with an ack.
_Avoid_: Action, message, request

**Join link**:
The Viewer's URL carrying `?room=`; opening it shows the Viewer connected to that Room.
_Avoid_: Viewer URL, connection URL, shareable URL

**Join card**:
The small card a Host shows in the Conversation when igv-bot is opened, carrying one line of status and an "Open" button for the Join link. It never holds the genome browser.
_Avoid_: Widget, app, view

**Shareable URL**:
A link that opens the current Session in igv-webapp for someone else, with no Room involved.
_Avoid_: Join link, share link

**Catalogue**:
The tracks available from a data provider such as ENCODE or 4DN, which the model searches to turn a loose request into specific tracks. It is read from the provider's published table; ENCODE's is read first from a clone of the ENCODE portal's metadata, where the server has one (ADR 0007).
_Avoid_: Registry, data source, datasource
