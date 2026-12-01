// Sheet.tsx — contact sheet: one frozen frame of the post per beat, labelled. For fast review (humans and AIs).
import React from "react";
import { AbsoluteFill, Freeze, type CalculateMetadataFunction } from "remotion";
import { Dims, PostBody } from "./Post";
import { Rich } from "./Rich";
import type { SheetProps } from "./types";

const LABEL = 64;
const tileSize = (w: number, h: number) => (h > w ? [270, 480] : h === w ? [360, 360] : [480, 270]);
const colsFor = (w: number, h: number) => (h > w ? 6 : h === w ? 5 : 4);

export const Sheet: React.FC<SheetProps> = ({ timeline, tiles }) => {
  const { width: W, height: H } = timeline;
  const [tw, th] = tileSize(W, H);
  const cols = colsFor(W, H);
  return (
    <AbsoluteFill style={{ background: "#111", display: "flex", flexDirection: "row", flexWrap: "wrap", alignContent: "flex-start" }}>
      {tiles.map((t, i) => (
        <div key={i} style={{ width: tw, height: th + LABEL, position: "relative", overflow: "hidden", outline: "1px solid #333" }}>
          <div style={{ width: W, height: H, transform: `scale(${tw / W})`, transformOrigin: "0 0", position: "absolute", overflow: "hidden" }}>
            <Freeze frame={t.frame}>
              <Dims.Provider value={{ width: W, height: H }}><PostBody tl={timeline} sound={false} /></Dims.Provider>
            </Freeze>
          </div>
          <div style={{ position: "absolute", top: th, left: 0, width: tw, height: LABEL, padding: "4px 8px", boxSizing: "border-box",
            fontFamily: "sans-serif", fontSize: 13, color: "#ddd", lineHeight: 1.25, overflow: "hidden" }}>
            <b style={{ color: "#f6d55c" }}>{t.label}</b><br /><Rich text={t.say} />
          </div>
        </div>
      ))}
      {Array.from({ length: (cols - (tiles.length % cols)) % cols }, (_, i) => <div key={`pad${i}`} style={{ width: tw, height: th + LABEL }} />)}
    </AbsoluteFill>
  );
};

export const sheetMetadata: CalculateMetadataFunction<SheetProps> = ({ props }) => {
  const { width: W, height: H } = props.timeline;
  const [tw, th] = tileSize(W, H);
  const cols = colsFor(W, H);
  return { width: tw * cols, height: (th + LABEL) * Math.max(1, Math.ceil(props.tiles.length / cols)), durationInFrames: Math.max(1, props.timeline.frames), fps: props.timeline.fps };
};
