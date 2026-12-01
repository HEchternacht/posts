// custom widget example — copy, rename (file name = widget name), done. Usage in script.yaml:
//   show: { id: n1, example_count: 8700000, label: "espécies de fungos" }
import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";

export const props = ["label"];   // extra keys besides the main one (validated by `node posts.mjs check`)

// width/height = its box in px, props = { value: <main value>, ...extra keys }, theme = colors (theme.accent, theme.chalk)
export default function ExampleCount({ width, height, props, theme }: any) {
  const f = useCurrentFrame(), { fps } = useVideoConfig();
  const k = spring({ frame: f, fps, config: { damping: 200 } });
  const v = Math.round(Number(props.value ?? 0) * k).toLocaleString("pt-BR");
  return (
    <div style={{ width, height, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", transform: `scale(${0.8 + 0.2 * k})`, opacity: k }}>
      <div style={{ fontSize: height * 0.32, fontWeight: 900, color: theme.accent, fontFamily: "sans-serif" }}>{v}</div>
      <div style={{ fontSize: height * 0.14, color: "white", fontFamily: "sans-serif" }}>{props.label}</div>
    </div>
  );
}
