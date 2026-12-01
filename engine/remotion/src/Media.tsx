// Media.tsx — a real image or video clip filling a box (media scenes fill the frame; image/video widgets a place).
// Video plays from `from` for `len` frames, then holds its last frame (or loops). Images get an optional slow zoom.
import React from "react";
import { Freeze, Img, Loop, OffthreadVideo, Sequence, interpolate, useCurrentFrame } from "remotion";
import { fileUrl } from "./files";

export type MediaSpec = {
  src: string; kind: "image" | "video"; from: number; len: number;   // frames
  volume?: number; loop?: boolean; fit?: "cover" | "contain"; zoom?: "in" | "out" | "none";
};

const Clip: React.FC<{ m: MediaSpec; style: React.CSSProperties; muted?: boolean }> = ({ m, style, muted }) => {
  const src = fileUrl(m.src);
  const vol = muted ? 0 : m.volume ?? 0;
  if (m.kind === "image") return <Img src={src} style={style} />;
  const len = Math.max(1, Math.round(m.len));
  const video = (mute: boolean) => <OffthreadVideo src={src} startFrom={Math.round(m.from)} endAt={Math.round(m.from) + len} muted={mute || vol === 0} volume={vol} style={style} />;
  if (m.loop) return <Loop durationInFrames={len} layout="none">{video(false)}</Loop>;
  return (
    <>
      <Sequence durationInFrames={len} layout="none">{video(false)}</Sequence>
      <Sequence from={len} layout="none"><Freeze frame={len - 1}>{video(true)}</Freeze></Sequence>
    </>
  );
};

/** fills width x height. total = how long it is on screen (frames), for the zoom move */
export const MediaFill: React.FC<{ m: MediaSpec; width: number; height: number; total: number; radius?: number }> = ({ m, width, height, total, radius = 0 }) => {
  const frame = useCurrentFrame();
  const z = m.zoom === "in" ? interpolate(frame, [0, Math.max(total, 1)], [1, 1.12]) : m.zoom === "out" ? interpolate(frame, [0, Math.max(total, 1)], [1.12, 1]) : 1;
  const fit = m.fit ?? "cover";
  const base: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", transform: `scale(${z})` };
  return (
    <div style={{ position: "relative", width, height, overflow: "hidden", borderRadius: radius, background: "#0b0b0b" }}>
      {fit === "contain" && m.kind === "image" ? (   // blurred copy behind a letterboxed picture
        <Clip m={m} muted style={{ ...base, objectFit: "cover", filter: "blur(28px) brightness(0.55)", transform: "scale(1.15)" }} />
      ) : null}
      <Clip m={m} style={{ ...base, objectFit: fit }} />
    </div>
  );
};
