WIDGETS — a widget is a React (Remotion) component in projects/<project>/custom/widgets/<name>/widget.tsx.
- <name>: lowercase letters, digits, _ . It registers itself; use it in script.yaml: show: { id: x, <name>: <value>, <prop>: .. }
- The file: a default export component + export const props = ["label", "unit"] (the extra keys it accepts; check refuses others).
- Optional item.yaml next to it: { description, tags, props } (the catalog line other agents see).
- Imports: react, remotion (useCurrentFrame, useVideoConfig, spring, interpolate, Img, staticFile …). No other packages.

minimal widget:
  import React from "react";
  import { useCurrentFrame, useVideoConfig, spring, interpolate } from "remotion";
  export const props = ["label"];
  export default function Count({ width, height, props, theme }) {
    const f = useCurrentFrame(), { fps } = useVideoConfig();
    const t = spring({ frame: f, fps, config: { damping: 18 } });
    const v = Math.round(interpolate(t, [0, 1], [0, Number(props.value) || 0]));
    return <div style={{ width, height, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      color: theme.chalk, fontFamily: "Montserrat, sans-serif" }}>
      <div style={{ fontSize: height * 0.4, fontWeight: 800, color: theme.accent }}>{v}</div>
      <div style={{ fontSize: height * 0.1 }}>{props.label}</div>
    </div>;
  }

- width / height: the item's box (from place:). The whole frame: useVideoConfig().width / height.
- prev / since: after a change:, prev = the old props and since = frames since the change (animate from prev to props).
- Pictures inside a widget: a prop whose value is a research media id arrives as props.<key>_src (a url for <Img src>).
