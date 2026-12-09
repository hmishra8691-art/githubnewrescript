/**
 * THE VIDEO STAGE OF A LIVE SESSION — what goes where, without a browser (2026-12-10).
 *
 * A live session showed every person in a small fixed grid, the same for everyone, with the moderator's spotlight
 * as the only way a tile grew. Each viewer now arranges their own stage (LiveStage.tsx): a gallery of equal tiles
 * or a speaker view with one large tile and the rest in a strip; who is large is the person they pinned, else the
 * moderator's spotlight, else whoever is speaking; a tile can be minimised to its name. None of it is sent anywhere
 * — it is that viewer's view, kept for the tab.
 */
export interface StageTile {
  /** unique per tile (a person's camera and their shared screen are two tiles) */
  id: string;
  memberId: string;
  kind: "camera" | "screen";
  self?: boolean;
  role?: string;
}
export type StageMode = "gallery" | "speaker";
export interface StagePrefs { mode: StageMode; pinned: string | null; minimized: string[]; hideSelf: boolean; followSpeaker: boolean }
export const DEFAULT_STAGE_PREFS: StagePrefs = { mode: "gallery", pinned: null, minimized: [], hideSelf: false, followSpeaker: true };

export interface StageLayout {
  mode: StageMode;
  /** the large tile (speaker view), or null (gallery, or nobody to show) */
  main: string | null;
  /** why that tile is the large one — shown to the viewer */
  mainBecause: "pinned" | "screen" | "spotlight" | "speaking" | "first" | null;
  /** every visible tile in display order, the main one first in speaker view */
  order: string[];
  minimized: string[];
  /** gallery columns for this many tiles at this width */
  columns: number;
}

/** columns of an equal grid: as square as the count allows, fewer on a narrow screen */
export function galleryColumns(count: number, width: number): number {
  if (count <= 1) return 1;
  const wide = count <= 2 ? 2 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const fit = width < 520 ? (count <= 2 ? 1 : 2) : width < 900 ? Math.min(wide, 2 + (count > 6 ? 1 : 0)) : wide;
  return Math.max(1, Math.min(wide, fit));
}

/**
 * Arrange the stage for one viewer. `speaking` is the member heard loudest just now (or null); `spotlight` the
 * member the moderator put forward. A pinned tile that has left is forgotten. A shared screen takes the main place
 * unless the viewer pinned something else: it is what the room is looking at.
 */
export function stageLayout(tiles: readonly StageTile[], prefs: StagePrefs, o: { spotlight?: string | null; speaking?: string | null; width?: number } = {}): StageLayout {
  const shown = tiles.filter((t) => !(prefs.hideSelf && t.self && t.kind === "camera"));
  const ids = new Set(shown.map((t) => t.id));
  const minimized = prefs.minimized.filter((id) => ids.has(id));
  const open = shown.filter((t) => !minimized.includes(t.id));
  const width = o.width ?? 1024;
  let main: string | null = null, because: StageLayout["mainBecause"] = null;
  const screen = open.find((t) => t.kind === "screen");
  const cameraOf = (memberId: string | null | undefined) => (memberId ? open.find((t) => t.memberId === memberId && t.kind === "camera" && !t.self) ?? open.find((t) => t.memberId === memberId && t.kind === "camera") : undefined);
  if (prefs.pinned && open.some((t) => t.id === prefs.pinned)) { main = prefs.pinned; because = "pinned"; }
  else if (screen) { main = screen.id; because = "screen"; }
  else if (cameraOf(o.spotlight)) { main = cameraOf(o.spotlight)!.id; because = "spotlight"; }
  else if (prefs.followSpeaker && cameraOf(o.speaking) && !cameraOf(o.speaking)!.self) { main = cameraOf(o.speaking)!.id; because = "speaking"; }
  else { const first = open.find((t) => !t.self) ?? open[0]; if (first) { main = first.id; because = "first"; } }
  /* a pin, a shared screen or the moderator's spotlight makes one tile large even in the gallery; speaking does not move a gallery */
  const forced = because === "pinned" || because === "screen" || because === "spotlight";
  const mode: StageMode = prefs.mode === "speaker" || forced ? "speaker" : "gallery";
  if (mode === "gallery") return { mode, main: null, mainBecause: null, order: open.map((t) => t.id), minimized, columns: galleryColumns(open.length, width) };
  const rest = open.filter((t) => t.id !== main);
  return { mode, main, mainBecause: because, order: [...(main ? [main] : []), ...rest.map((t) => t.id)], minimized, columns: 1 };
}

/**
 * Who is speaking, from each member's sound level (0–1) sampled a few times a second. The loudest above a floor;
 * the current speaker is kept through a short pause (`holdMs`) so the stage does not flicker between words, and
 * needs to be clearly beaten to be replaced while still talking.
 */
export function nextSpeaker(levels: Readonly<Record<string, number>>, cur: { id: string | null; at: number }, now: number, o: { floor?: number; holdMs?: number } = {}): { id: string | null; at: number } {
  const floor = o.floor ?? 0.08, hold = o.holdMs ?? 1500;
  let best: string | null = null, top = floor;
  for (const [id, v] of Object.entries(levels)) if (v > top) { best = id; top = v; }
  if (best === null) return cur.id && now - cur.at < hold ? cur : { id: null, at: cur.at };
  if (cur.id && cur.id !== best && (levels[cur.id] ?? 0) > floor && top < (levels[cur.id] ?? 0) * 1.4) return { id: cur.id, at: now };
  return { id: best, at: now };
}

/** read a viewer's saved arrangement; anything unexpected is the default */
export function readStagePrefs(raw: unknown): StagePrefs {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    mode: o.mode === "speaker" ? "speaker" : "gallery",
    pinned: typeof o.pinned === "string" && o.pinned.length < 200 ? o.pinned : null,
    minimized: Array.isArray(o.minimized) ? o.minimized.filter((x): x is string => typeof x === "string").slice(0, 60) : [],
    hideSelf: o.hideSelf === true,
    followSpeaker: o.followSpeaker !== false,
  };
}
