/**
 * Wire protocol between a Viewer and its Room on the server. Imported by the
 * server through the `igvjs-mcp-viewer/protocol` subpath so both ends share one
 * spelling. No runtime dependencies, no DOM.
 */

export const MessageType = {
  JOIN: 'join', // Viewer → Room: {}
  JOINED: 'joined', // Room → Viewer: {room}, and {session} and {viewerSettings} when the Room has them saved
  EXPIRED: 'expired', // Room → Viewer: {}, in answer to a join of a Room whose stored data was deleted; the Room then closes the socket
  COMMAND: 'command', // Room → Viewer: {id, command}
  ACK: 'ack', // Viewer → Room: {id, ok: true, summary}, with {shareableUrl} when the command asked for it and {note} when it was carried out other than as asked, or {id, ok: false, error, summary}
  SESSION: 'session', // Viewer → Room: {session, summary}, whenever the Room's copies may be out of date
  VIEWER_SETTINGS: 'viewer_settings', // Viewer → Room: {viewerSettings}, whenever the Room's copy may be out of date
} as const

export interface JoinMessage {
  type: typeof MessageType.JOIN
}

/** A Session as it travels to the Room and back: igv.js's own JSON, which the Room keeps without reading. */
export type SavedSession = object

/**
 * What the Viewer shows around the genome browser that is no part of the
 * Session (ADR 0004). Kept beside the Session, never in it, and always with
 * an explicit value.
 */
export interface ViewerSettings {
  /** Whether the Controls are shown. */
  controls: boolean
}

/** The Viewer settings of a Room that has none saved: new, opened on a genome or locus, or from before they were kept. */
export const NO_VIEWER_SETTINGS: ViewerSettings = { controls: false }

export interface JoinedMessage {
  type: typeof MessageType.JOINED
  room: string
  /** The Session last saved in the Room, for the Viewer to restore. Absent when nothing is saved. */
  session?: SavedSession
  /** The Viewer settings last saved in the Room, for the Viewer to restore. Absent when nothing is saved. */
  viewerSettings?: ViewerSettings
}

export interface ExpiredMessage {
  type: typeof MessageType.EXPIRED
}

/** What a tool call asks the Viewer to do. One member per command type; each has an applier in the Viewer. */
export type Command =
  | { type: 'go_to_locus'; locus: string }
  | { type: 'go_to_gene'; gene: string }
  | { type: 'zoom_in' }
  | { type: 'zoom_out' }
  | { type: 'change_genome'; genome: string }
  | { type: 'load_tracks'; tracks: TrackToLoad[] }
  | ({ type: 'remove_track' } & TrackAddress)
  | ({ type: 'set_track_height'; height: TrackHeight } & TrackSelection)
  | ({ type: 'rename_track'; newName: string } & TrackAddress)
  | ({ type: 'set_track_color'; color?: string; altColor?: string } & TrackSelection)
  | ({ type: 'set_data_range'; min?: number; max?: number; autoscale?: boolean; logScale?: boolean } & TrackSelection)
  | ({ type: 'set_signal_style'; graphType?: string; windowFunction?: string; flipAxis?: boolean; colorScale?: ColorScaleAsk } & TrackSelection)
  | ({ type: 'set_display_mode'; mode: string } & TrackSelection)
  | ({ type: 'set_color_by'; by: string; tag?: string } & TrackSelection)
  | ({ type: 'group_reads'; by: string; tag?: string } & TrackSelection)
  | ({ type: 'show_track_parts' } & PartsAsk & TrackSelection)
  | ({ type: 'set_visibility_window'; window: number } & TrackSelection)
  | ({ type: 'set_arcs' } & ArcsAsk & TrackSelection)
  | { type: 'set_crosshairs'; show: boolean }
  | { type: 'set_centre_line'; show: boolean }
  | { type: 'set_controls'; show: boolean }
  | { type: 'read_session_summary' }
  | { type: 'get_shareable_url' }

/** The graph types igv.js's wig track menu offers (`graphTypeItems`). */
export const GRAPH_TYPES = ['bar', 'line', 'points', 'heatmap', 'dynseq'] as const

/** The window functions igv.js's wig sources offer (`windowFunctions`). A track offers those its source does. */
export const WINDOW_FUNCTIONS = ['mean', 'min', 'max', 'none'] as const

/**
 * The display modes igv.js's track menus offer, on one Track type or another: annotation and
 * variant offer collapsed, squished and expanded; alignment expanded, squished and full; seg
 * squished, expanded and, for seg proper, fill. Lower case, as igv.js's alignment menu spells them.
 */
export const DISPLAY_MODES = ['collapsed', 'squished', 'expanded', 'full', 'fill'] as const

/**
 * What igv.js's "Color by" menus color a track by, on one Track type or another, each as igv.js
 * keys it: an alignment track's none, strand, the four of paired reads and tag; a variant track's
 * none and an INFO field; an SNP track's function and class. Base modifications are left out of v1.
 */
export const COLOR_BY = ['none', 'strand', 'firstOfPairStrand', 'pairOrientation', 'tlen', 'unexpectedPair', 'tag', 'info', 'function', 'class'] as const

/** What igv.js's alignment "Group by" menu groups reads by, each as igv.js keys it. Grouping by a base or insertion at a position is left out. */
export const GROUP_BY = ['none', 'strand', 'firstOfPairStrand', 'pairOrientation', 'mateChr', 'chimeric', 'supplementary', 'readOrder', 'tag'] as const

/**
 * The parts of a track igv.js's menus show and hide, each as igv.js names the option: an alignment
 * track's coverage and alignments ("Show Coverage", "Show Alignments") and how its reads are drawn
 * ("View as pairs", "Show mismatches", "Show soft clips", "Show insertions"); a variant track's
 * genotypes ("Show Genotypes").
 */
export const READS_PARTS = ['viewAsPairs', 'showMismatches', 'showSoftClips', 'showInsertions'] as const
export const ALIGNMENT_PARTS = ['showCoverage', 'showAlignments', ...READS_PARTS] as const
export const VARIANT_PARTS = ['showGenotypes'] as const
export const TRACK_PARTS = [...ALIGNMENT_PARTS, ...VARIANT_PARTS] as const

/** What a show_track_parts call asks for: each part given, shown (true) or hidden (false). */
export type PartsAsk = { [part in (typeof TRACK_PARTS)[number]]?: boolean }

/** The arc types igv.js's interact track menu offers (its "Arc Type" items), as igv.js keys them. */
export const ARC_TYPES = ['nested', 'proportional', 'inView', 'partialInView'] as const

/** The ways igv.js draws an interact track's arcs ("Toggle arc direction"): in lower case, as igv.js reads them from a config. */
export const ARC_ORIENTATIONS = ['up', 'down'] as const

/** The options set_arcs sets, each as igv.js names it. */
export const ARC_OPTIONS = ['arcType', 'arcOrientation', 'thickness', 'alpha', 'useScore'] as const

/** What a set_arcs call asks for: any of how an interact track draws its arcs, each as igv.js names the option. */
export interface ArcsAsk {
  arcType?: string
  arcOrientation?: string
  /** The width of each arc, in pixels. */
  thickness?: number
  /** How opaque igv.js fills or shades the arcs, from 0 to 1. */
  alpha?: number
  /** Whether each arc is shaded by its feature's score. */
  useScore?: boolean
}

/** The two kinds of color scale igv.js's "Set color scale" edits. */
export const COLOR_SCALE_TYPES = ['gradient', 'diverging'] as const

/** What a set_signal_style call asks of a heatmap's color scale: any part of it, the rest kept as the track has it. */
export interface ColorScaleAsk {
  type?: string
  min?: number
  mid?: number
  max?: number
  minColor?: string
  midColor?: string
  maxColor?: string
}

/** A track to load: any URL the browser can fetch. */
export interface TrackToLoad {
  url: string
  /** Absent for igv.js's default, the file's name. */
  name?: string
  /** How a wig (signal) track is drawn from the start, one of GRAPH_TYPES. Absent for igv.js's default, bar. */
  graphType?: string
}

/** Which track of the Session summary is meant: one of the two. */
export interface TrackAddress {
  name?: string
  /** Counted from 1 at the top of the Session summary's tracks. */
  position?: number
}

/** Which tracks of the Session summary are meant: some by name or position, or all of them. */
export interface TrackSelection {
  names?: string[]
  /** Each counted from 1 at the top of the Session summary's tracks. */
  positions?: number[]
  all?: boolean
}

/** The height to give a track: a number of pixels, or half as high again, or two thirds as high. */
export type TrackHeight = number | 'taller' | 'shorter'

export type CommandType = Command['type']

/** One track of the Session summary. */
export interface TrackSummary {
  name: string
  type: string
  /** Absent for tracks that have no file, such as the reference sequence. */
  url?: string
  /** In whole pixels: "shorter" can leave a track a part of one. */
  height: number
  /**
   * The Track options a track tool controls that the track's saved state records, each as
   * igv.js saves it. Absent when there are none, so replies stay short.
   */
  options?: TrackOptions
}

/** Track options by igv.js's own name for each, such as `color` or `displayMode`. */
export type TrackOptions = Record<string, unknown>

/** The compact account of the Session and the Viewer settings the model is given with every tool reply. */
export interface SessionSummary {
  genome: string
  loci: string[]
  /** In display order, top to bottom. */
  tracks: TrackSummary[]
  crosshairs: boolean
  centreLine: boolean
  /** Whether the Controls are showing: from the Viewer settings, not the Session. */
  controls: boolean
}

/** What a command is answered with beyond the Session summary, when there is more to say. */
export interface CommandAnswer {
  /** The Shareable URL of the Session as it stands: the answer to `get_shareable_url`. */
  shareableUrl?: string
  /**
   * One short statement of fact, given only when the command was carried out
   * other than as asked, such as "taller" stopping at a height limit (ADR 0006).
   * The model passes it to the person in a sentence of its own.
   */
  note?: string
}

/** How a command went in the Viewer: applied, or igv.js's own error. Either way with the Session summary afterwards. */
export type CommandOutcome = ({ ok: true; summary: SessionSummary } & CommandAnswer) | { ok: false; error: string; summary: SessionSummary }

export interface CommandMessage {
  type: typeof MessageType.COMMAND
  /** The request id; the Viewer's ack carries it back. */
  id: string
  command: Command
}

export type AckMessage = { type: typeof MessageType.ACK; id: string } & CommandOutcome

/** The Session as it stands, with its summary. */
export interface SessionReport {
  session: SavedSession
  summary: SessionSummary
}

/**
 * Saves the Session and its summary in the Room: sent on joining and after
 * every change, whoever made it. A command's ack carries the summary alone.
 */
export type SessionMessage = { type: typeof MessageType.SESSION } & SessionReport

/** Saves the Viewer settings in the Room: sent after every change, whoever made it, and again on joining if the Room may not have them. */
export interface ViewerSettingsMessage {
  type: typeof MessageType.VIEWER_SETTINGS
  viewerSettings: ViewerSettings
}

export type ViewerMessage = JoinMessage | AckMessage | SessionMessage | ViewerSettingsMessage
export type RoomMessage = JoinedMessage | ExpiredMessage | CommandMessage
