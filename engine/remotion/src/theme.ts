import { loadFont as loadChalk } from "@remotion/google-fonts/PatrickHand";
import { loadFont as loadSans } from "@remotion/google-fonts/Montserrat";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";
import type { Theme, Timeline } from "./types";

export const { fontFamily: chalkFont } = loadChalk();
export const { fontFamily: sansFont } = loadSans("normal", { weights: ["600", "800"], subsets: ["latin", "latin-ext"] });
export const { fontFamily: monoFont } = loadMono("normal", { weights: ["500"], subsets: ["latin"] });

export const defaultTheme: Theme = {
  wall: "#cbb89a",
  board: "#2f4a3c",
  boardFrame: "#6b4423",
  chalk: "#f3efe4",
  accent: "#f6d55c",
  accent2: "#f28b82",
  accent3: "#8ecae6",
  backdrop: "#24333b",
};

export const themeOf = (tl: Timeline): Theme => ({ ...defaultTheme, ...(tl.theme ?? {}) });

/** board/card/overlay look, set once per render from the theme: chalk (hand-written + chalk grain) | clean (modern sans) */
export const F = { board: chalkFont, filter: "url(#chalk)", weight: 400 as number, wide: 1 };   // wide = glyph width vs Patrick Hand
export const applyLook = (theme: Theme) => {
  const clean = theme.font === "clean";
  F.board = clean ? sansFont : chalkFont;
  F.filter = clean ? "none" : "url(#chalk)";
  F.weight = clean ? 600 : 400;
  F.wide = clean ? 1.3 : 1;
};
