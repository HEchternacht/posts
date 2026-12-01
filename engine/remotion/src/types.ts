// The contract between the CLI compiler (video/cli/timeline.mjs) and Remotion. Authors never write this.
export type Rect = { x: number; y: number; w: number; h: number };

export type Theme = {
  wall: string; board: string; boardFrame: string; chalk: string;
  accent: string; accent2: string; accent3: string; backdrop: string; font?: "chalk" | "clean";
};

export type ItemState = { frame: number; props: Record<string, any> };
export type TItem = {
  id: string; widget: string;
  rect: [number, number, number, number];   // on its surface (board / card), fractions
  from: number; to: number | null;          // scene frames
  states: ItemState[];
};
export type CamKey = { frame: number; target: string; dur: number };
export type Beat = { from: number; to: number; act: number; say: string; who?: string | null };

export type TScene = {
  id: string; kind: "title" | "board" | "slide" | "presenter" | "set" | "media";
  media?: { src: string; kind: "image" | "video"; from: number; len: number; volume: number; loop: boolean; fit: "cover" | "contain"; zoom: "in" | "out" | "none"; credit: string | null };
  from: number; frames: number; heading: string; subtitle: string; cut?: boolean; fx?: { frame: number; kind: string; at: string | number[]; color?: string | null }[];
  board: Rect | null;
  card: { rect: Rect; title: string; from: number; bullets: { text: string; from: number }[] } | null;
  plate: { dir: string; frames: number } | null;
  geo: { teacher: Rect; face: Rect } | null;
  actor?: "left" | "right" | null;   // spot: media scene + the presenter's transparent plate in this lower corner
  items: TItem[]; camera: CamKey[]; beats: Beat[];
};

export type Word = { text: string; from: number; to: number };
export type Timeline = {
  title: string; fps: number; width: number; height: number; format: string; frames: number; language?: string;
  assetBase?: string;   // set by the CLI at render time (local file server for build/)
  theme: Partial<Theme>;
  scenes: TScene[];
  audio: { src: string; from: number; dur?: number }[];
  sfx: { src: string; from: number; volume?: number }[];
  mix?: { duckRamp: number; fadeIn: number; fadeOut: number };
  sfxDuck?: number;
  music: { src: string; volume: number; duck?: number; from?: number } | null;
  subtitles: { style: "karaoke" | "plain" | "none"; cues: { from: number; to: number; words: Word[]; tone?: "light" | "dark"; who?: string | null; color?: string | null }[] };
};

export type PostProps = { timeline: Timeline };
export type SheetProps = { timeline: Timeline; tiles: { frame: number; label: string; say: string }[] };
