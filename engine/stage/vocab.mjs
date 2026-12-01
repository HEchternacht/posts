// vocab.mjs — the vocabulary of a script: scene types, beat keys, widgets, places.
// Single source of truth for validation (script.mjs). The agents' copy is agents/reference/keys.md.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ids, resolve } from "../catalog/catalog.mjs";

export const SCENE_TYPES = ["title", "board", "slide", "presenter", "set", "media"];
export const SCENE_KEYS = ["id", "subtitle", "enter", "exit", "beats", "seed", "stage", "who", "cast", "lighting", "heading", "fit", "from", "to", "volume", "loop", "zoom", "props", "traffic", "end", "clock", "screen", "actor", "custom"];
export const BEAT_KEYS = ["say", "caption", "wait", "when", "show", "point", "tap", "hide", "change", "camera", "do", "bullet", "sfx", "who", "walk", "move", "explode", "fx", "clock", "hold", "drop"];
export const GESTURES = ["wave", "nod", "shake", "shrug"];
// set (3D story) scenes: shots. "close ana" = close-up of ana; "close" alone = whoever speaks
export const SHOTS = ["wide", "two", "medium", "close", "over", "push", "pullback", "insert"];
export const SIDES = ["left", "right", "none"];
export const CAMERA_WORDS = ["wide", "board", "teacher", "push", "card"];
export const FORMATS = { portrait: [1080, 1920], landscape: [1920, 1080], square: [1080, 1080] };
export const TOP_KEYS = ["title", "format", "fps", "voice", "pace", "subtitles", "music", "theme", "pronounce", "scenes", "language", "gap"];

// widget: main key -> how the main value maps into props. `props` = optional extra keys.
export const BUILTIN_WIDGETS = {
  text:    { props: ["color", "size", "align"] },
  bullets: { props: ["title"] },
  bar:     { props: ["title", "labels", "values", "highlight", "unit"] },
  line:    { props: ["title", "labels", "values", "highlight", "unit"] },
  stat:    { props: ["label", "prefix", "suffix", "decimals"] },
  tokens:  { props: ["title", "highlight", "dim", "colors"] },
  matrix:  { props: ["title", "label", "rows", "cols", "heatmap", "decimals", "highlight_row", "highlight_col", "highlight_cell", "mask", "dim"] },
  heatmap: { props: ["title", "label", "rows", "cols", "decimals", "highlight_row", "highlight_col", "highlight_cell", "mask", "dim"] },
  formula: { props: ["color", "size"] },
  flow:    { props: ["title", "direction", "highlight"] },
  code:    { props: ["title", "highlight", "language"] },
  image:   { props: ["caption", "fit", "zoom"] },
  video:   { props: ["caption", "fit", "from", "to", "volume", "loop"] },
  atoms:   { props: ["title", "count", "seed", "labels", "speed"] },
  arrow:   { props: ["label", "color"] },
};
/** built-in widgets + the catalog / project widgets visible to the current project (catalog.mjs setProject):
 *  {name: {props: [..], file?}}. A widget's props: item.yaml props:, else `export const props = [..]` in widget.tsx. */
export function widgets() {
  const out = { ...BUILTIN_WIDGETS };
  for (const id of ids("widget")) {
    if (out[id]) continue;
    const r = resolve("widget", id);
    let props = null;
    try { const y = YAML.parse(fs.readFileSync(path.join(r.dir, "item.yaml"), "utf8")); if (Array.isArray(y?.props)) props = y.props.map(String); } catch {}
    if (!props) { const m = fs.readFileSync(r.file, "utf8").match(/export\s+const\s+props\s*=\s*\[([^\]]*)\]/); props = m ? [...m[1].matchAll(/["'](\w+)["']/g)].map((x) => x[1]) : []; }
    out[id] = { props, file: r.file, source: r.source };
  }
  return out;
}
export const ITEM_KEYS = ["id", "place", "point"];

// places on a board / card, [x, y, w, h] as fractions, top-left origin
export const PLACES = {
  full:           [0.04, 0.05, 0.92, 0.90],
  top:            [0.04, 0.04, 0.92, 0.44],
  bottom:         [0.04, 0.52, 0.92, 0.44],
  left:           [0.03, 0.05, 0.455, 0.90],
  right:          [0.515, 0.05, 0.455, 0.90],
  "top-left":     [0.03, 0.04, 0.455, 0.44],
  "top-right":    [0.515, 0.04, 0.455, 0.44],
  "bottom-left":  [0.03, 0.52, 0.455, 0.44],
  "bottom-right": [0.515, 0.52, 0.455, 0.44],
  center:         [0.15, 0.15, 0.70, 0.70],
  "top-band":     [0.04, 0.03, 0.92, 0.24],
  "middle-band":  [0.04, 0.36, 0.92, 0.28],
  "bottom-band":  [0.04, 0.73, 0.92, 0.24],
};
// order tried when an item has no `place`
export const AUTO_PLACES = ["top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right", "center", "full"];

export function suggest(word, options) {
  const lev = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  const best = options.filter((o) => o != null).map((o) => [o, lev(String(word).toLowerCase(), String(o))]).sort((a, b) => a[1] - b[1])[0];
  return best && best[1] <= Math.max(2, String(word).length / 3) ? ` — did you mean "${best[0]}"?` : "";
}
