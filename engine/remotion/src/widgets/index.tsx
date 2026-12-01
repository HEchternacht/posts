// Widgets: everything that can appear on a board or card. Each gets its pixel box + props.
// Frame 0 (useCurrentFrame) = the moment the item is revealed. `since` = frames since the last `change`,
// `prev` = props before that change (for tweening). Text props accept inline $math$.
import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { F, monoFont, sansFont } from "../theme";
import { fileUrl } from "../files";
import { MediaFill } from "../Media";
import { Atoms } from "./Atoms";
import { Fit, Rich, tex } from "../Rich";
import type { Theme } from "../types";
// catalog / project widgets (widget.tsx, export default the component) are added by the per-project entry that
// engine/render/remotion.mjs generates (addWidgets) — no edit here, and two projects never share a registry.

export type WidgetProps = { width: number; height: number; props: Record<string, any>; prev: Record<string, any> | null; since: number; theme: Theme };

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const useIn = (delay = 0, frames = 18) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, durationInFrames: frames, config: { damping: 200 } });
};
/** non-hook spring, safe inside loops */
const inAt = (frame: number, fps: number, delay = 0, frames = 18) =>
  spring({ frame: frame - delay, fps, durationInFrames: frames, config: { damping: 200 } });
const tween = (since: number, frames = 18) => interpolate(since, [0, frames], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
// numbers follow the video's language (setLocale from Post: timeline.language)
const LOCALES: Record<string, string> = { pt: "pt-BR", en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE" };
let LOCALE = "pt-BR";
export const setLocale = (lang?: string) => { LOCALE = LOCALES[String(lang ?? "pt").slice(0, 2)] ?? "pt-BR"; };
const fmt = (v: number, decimals = 0) =>
  v.toLocaleString(LOCALE, { minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    useGrouping: !(decimals === 0 && v >= 1000 && v < 2200) });   // a year (1998, 2019) never reads "2.019"
const autoDecimals = (vals: number[]) => (vals.every((v) => Number.isInteger(v)) ? 0 : vals.some((v) => Math.abs(v) < 10) ? 2 : 1);
const asSet = (v: any): number[] => (v == null ? [] : Array.isArray(v) ? v.map(Number) : [Number(v)]);
const mix = (a: string, b: string, t: number) => `color-mix(in srgb, ${b} ${Math.round(Math.max(0, Math.min(1, t)) * 100)}%, ${a})`;

// shrinks to fit the widget width (a long title never runs off the board)
const Title: React.FC<{ text?: string; size: number; theme: Theme; width?: number }> = ({ text, size, theme, width }) =>
  text ? (
    <div style={{ fontFamily: F.board, fontWeight: F.weight, color: theme.chalk,
      fontSize: width ? Math.min(size, width / Math.max(text.replace(/\$[^$]*\$/g, "xxx").length * 0.55 * F.wide, 1)) : size, lineHeight: 1.1, opacity: useIn(0, 10), whiteSpace: "nowrap" }}>
      <Rich text={text} />
    </div>
  ) : null;

// ---------------------------------------------------------------- text
const Text: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const text = String(props.text ?? "");
  const len = text.replace(/\$[^$]*\$/g, "xxx").length;
  const k = { s: 0.65, m: 1, l: 1.35 }[String(props.size ?? "m")] ?? 1;
  const oneLine = Math.min(height * 0.7, width / Math.max(len * 0.52 * F.wide, 1));
  const wrapped = Math.min(height * 0.42, Math.sqrt((width * height) / Math.max(len * 0.62 * F.wide, 1)));
  const multi = oneLine < height * 0.28 && len > 18;
  const fit = multi ? wrapped : oneLine;
  const fs = Math.min(fit * k, fit * 0.97);   // size s shrinks; m/l never grow past what fits the box
  const p = interpolate(frame, [0, Math.min(40, 8 + len)], [0, 100], clamp);
  return (
    <div style={{ width, height, display: "flex", alignItems: "center", justifyContent: props.align === "center" ? "center" : "flex-start",
      textAlign: props.align === "center" ? "center" : "left", fontFamily: F.board, fontWeight: F.weight, fontSize: fs, lineHeight: 1.15,
      color: props.color ?? theme.accent2, clipPath: multi ? undefined : `inset(0 ${100 - p}% 0 0)`, opacity: multi ? p / 100 : 1,
      whiteSpace: multi ? "normal" : "nowrap" }}>
      {multi ? <Rich text={text} /> : <Fit width={width} height={height} maxScale={1} align={props.align === "center" ? "center" : "left"}><Rich text={text} /></Fit>}
    </div>
  );
};

// ---------------------------------------------------------------- bullets
const Bullets: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const items: string[] = props.items ?? [];
  const fs = Math.min((height / (items.length * 1.35 + (props.title ? 1.6 : 0.2))), width * 0.075);
  return (
    <div style={{ width, height, fontFamily: F.board, fontWeight: F.weight, color: theme.chalk }}>
      <Title text={props.title} size={fs * 1.2} theme={theme} width={width} />
      {items.map((t, i) => {
        const p = interpolate(frame, [6 + i * 10, 16 + i * 10], [0, 1], clamp);
        return (
          <div key={i} style={{ fontSize: fs, opacity: p, transform: `translateX(${(1 - p) * 20}px)`, marginTop: fs * 0.2, lineHeight: 1.15 }}>
            <span style={{ color: theme.accent }}>• </span><Rich text={t} />
          </div>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------- bar / line
const Bar: React.FC<WidgetProps> = ({ width, height, props, prev, since, theme }) => {
  const values: number[] = props.values ?? [];
  const old: number[] = prev?.values ?? values;
  const tw = tween(since);
  const vals = values.map((v, i) => (old[i] ?? 0) + (v - (old[i] ?? 0)) * tw);
  const labels: string[] = props.labels ?? [];
  const max = Math.max(...vals, 1e-9);
  const titleH = props.title ? height * 0.16 : 0;
  const labelH = height * 0.12;
  const chartH = height - titleH - labelH;
  const slot = width / Math.max(values.length, 1);
  const bw = slot * 0.6;
  const fs = Math.min(labelH * 0.75, slot * 0.32);
  const hi = asSet(props.highlight);
  const d = autoDecimals(values);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div style={{ width, height }}>
      <Title text={props.title} size={titleH * 0.8} theme={theme} width={width} />
      <svg width={width} height={chartH + labelH} style={{ overflow: "visible" }}>
        <line x1={0} y1={chartH} x2={width} y2={chartH} stroke={theme.chalk} strokeWidth={3} opacity={0.8} />
        {vals.map((v, i) => {
          const p = inAt(frame, fps, 6 + i * 5);
          const h = (Math.max(v, 0) / max) * chartH * 0.8 * p;
          const x = i * slot + (slot - bw) / 2;
          const color = hi.includes(i) ? theme.accent : theme.chalk;
          return (
            <g key={i}>
              <rect x={x} y={chartH - h} width={bw} height={h} fill={color} fillOpacity={0.35} stroke={color} strokeWidth={3} />
              <text x={x + bw / 2} y={chartH - h - fs * 0.35} textAnchor="middle" fontFamily={F.board} fontWeight={F.weight} fontSize={fs} fill={color} opacity={p}>
                {fmt(v * p, props.decimals ?? d)}{props.unit ?? ""}
              </text>
              <text x={x + bw / 2} y={chartH + labelH * 0.8} textAnchor="middle" fontFamily={F.board} fontWeight={F.weight} fontSize={fs} fill={theme.chalk}>
                {labels[i]}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

const Line: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const values: number[] = props.values ?? [];
  const labels: string[] = props.labels ?? [];
  const titleH = props.title ? height * 0.18 : 0;
  const labelH = height * 0.14;
  const chartH = height - titleH - labelH;
  const fs = labelH * 0.7;
  const dec = props.decimals ?? autoDecimals(values);
  const vText = (i: number) => `${fmt(values[i], dec)}${props.unit ?? ""}`;
  const tw = (t: string) => t.length * fs * 0.58 * F.wide;           // estimated text width
  const vw = Math.max(...values.map((_, i) => tw(vText(i))), 1);
  const lw = Math.max(...labels.map((l) => tw(String(l ?? ""))), 1);
  const pad = Math.max(width * 0.07, Math.max(vw, lw) / 2 + 6);      // end labels never cross the edge
  const gap = (width - 2 * pad) / Math.max(values.length - 1, 1);
  // crowded: value labels only on first / last / highlighted points; x labels thinned to every k-th
  const showV = (i: number) => vw < gap * 0.92 || i === 0 || i === values.length - 1 || asSet(props.highlight).includes(i);
  const kL = Math.max(1, Math.ceil((lw + fs * 0.4) / Math.max(gap, 1)));
  const showL = (i: number) => i % kL === 0 || i === values.length - 1;
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => [
    pad + (i / Math.max(values.length - 1, 1)) * (width - 2 * pad),
    chartH * 0.92 - ((v - min) / Math.max(max - min, 1e-9)) * chartH * 0.75,
  ]);
  const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const len = segs.reduce((a, b) => a + b, 0) || 1;
  const p = interpolate(frame, [4, 40], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const hi = asSet(props.highlight);
  let acc = 0;
  return (
    <div style={{ width, height }}>
      <Title text={props.title} size={titleH * 0.8} theme={theme} width={width} />
      <svg width={width} height={chartH + labelH} style={{ overflow: "visible" }}>
        <line x1={0} y1={chartH} x2={width} y2={chartH} stroke={theme.chalk} strokeWidth={3} opacity={0.8} />
        <polyline points={pts.map((q) => q.join(",")).join(" ")} fill="none" stroke={theme.accent} strokeWidth={5}
          strokeLinecap="round" strokeLinejoin="round" strokeDasharray={len} strokeDashoffset={len * (1 - p)} />
        {pts.map((q, i) => {
          const at = i === 0 ? 0 : (acc += segs[i - 1]) / len;
          return (
            <g key={i} opacity={p >= at - 1e-6 ? 1 : 0}>
              <circle cx={q[0]} cy={q[1]} r={hi.includes(i) ? 12 : 7} fill={hi.includes(i) ? theme.accent2 : theme.accent} />
              {showV(i) ? <text x={q[0]} y={q[1] - 16} textAnchor="middle" fontFamily={F.board} fontWeight={F.weight} fontSize={fs} fill={theme.chalk}>
                {vText(i)}
              </text> : null}
              {showL(i) ? <text x={q[0]} y={chartH + labelH * 0.8} textAnchor="middle" fontFamily={F.board} fontWeight={F.weight} fontSize={fs} fill={theme.chalk}>
                {labels[i]}
              </text> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// ---------------------------------------------------------------- stat
const Stat: React.FC<WidgetProps> = ({ width, height, props, prev, since, theme }) => {
  const frame = useCurrentFrame();
  const target = Number(props.value ?? 0);
  const from = prev ? Number(prev.value ?? 0) : 0;
  const t = prev ? tween(since, 24) : interpolate(frame, [0, 30], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const v = from + (target - from) * t;
  const s = useIn(0, 12);
  return (
    <div style={{ width, height, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", fontFamily: F.board, fontWeight: F.weight }}>
      {props.label ? <div style={{ fontSize: Math.min(height * 0.18, width / Math.max(String(props.label).length * 0.55 * F.wide, 1)), color: theme.chalk, opacity: s, textAlign: "center", lineHeight: 1.1 }}><Rich text={props.label} /></div> : null}
      <div style={{ fontSize: Math.min(height * 0.5, width * 0.3), color: theme.accent, transform: `scale(${0.6 + 0.4 * s})`, lineHeight: 1 }}>
        {props.prefix ?? ""}{fmt(v, props.decimals ?? (Number.isInteger(target) ? 0 : 1))}{props.suffix ?? ""}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- tokens (word chips)
const Tokens: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const toks: string[] = props.tokens ?? [];
  const hi = asSet(props.highlight), dim = asSet(props.dim);
  const titleH = props.title ? height * 0.3 : 0;
  const h = height - titleH;
  const chars = toks.reduce((a, t) => a + t.length + 2.2, 0);
  // rows needed so chips fit: try 1..4 rows
  let fs = 0;
  for (let rows = 1; rows <= 4; rows++) {
    const f = Math.min((h / rows) * 0.5, (width * rows) / Math.max(chars * 0.62 * F.wide, 1));
    fs = Math.max(fs, f);
  }
  const colors: string[] = props.colors ?? [];
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div style={{ width, height }}>
      <Title text={props.title} size={titleH * 0.75} theme={theme} width={width} />
      <div style={{ height: h, display: "flex", flexWrap: "wrap", alignContent: "center", justifyContent: "center", gap: fs * 0.3 }}>
        {toks.map((t, i) => {
          const p = inAt(frame, fps, i * 4, 12);
          const on = hi.includes(i);
          const c = colors[i] ?? (on ? theme.accent : theme.chalk);
          return (
            <div key={i} style={{ fontFamily: F.board, fontWeight: F.weight, fontSize: fs, color: on ? theme.board : c, lineHeight: 1.1,
              padding: `${fs * 0.08}px ${fs * 0.32}px`, border: `3px solid ${c}`, borderRadius: fs * 0.25,
              background: on ? c : "transparent", opacity: p * (dim.includes(i) ? 0.3 : 1), transform: `scale(${0.7 + 0.3 * p})` }}>
              <Rich text={t} />
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- matrix / heatmap
const Matrix: React.FC<WidgetProps> = ({ width, height, props, prev, since, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const vals: any[][] = props.values ?? [];
  const R = vals.length, C = Math.max(...vals.map((r) => r.length), 1);
  const oldVals: any[][] = prev?.values && prev.values.length === R ? prev.values : vals;
  const tw = tween(since, 20);
  const num = (r: number, c: number) => {
    const v = vals[r]?.[c], o = oldVals[r]?.[c];
    return typeof v === "number" && typeof o === "number" ? o + (v - o) * tw : v;
  };
  const nums = vals.flat().filter((v) => typeof v === "number") as number[];
  const lo = Math.min(...nums, 0), hiV = Math.max(...nums, 1e-9);
  const decimals = props.decimals ?? autoDecimals(nums);
  const rows: string[] | undefined = props.rows, cols: string[] | undefined = props.cols;
  const label: string | undefined = props.label;
  const titleH = props.title ? height * 0.13 : 0;
  const labelW = label ? Math.min(width * 0.16, height * 0.25) : 0;
  const chars = (xs?: string[]) => Math.max(1, ...(xs ?? []).map((t) => String(t).replace(/\$[^$]*\$/g, "xx").length));
  let cell = Math.min((width - labelW) / C, (height - titleH) / R), rowW = 0, colH = 0;
  for (let k = 0; k < 3; k++) {      // labels depend on the cell size and the cell on the labels: settle in 3 steps
    const lf = cell * 0.36;
    rowW = rows ? Math.min(width * 0.32, (chars(rows) * 0.55 + 0.8) * lf) : 0;
    colH = cols ? lf * 1.6 : 0;
    cell = Math.min((width - labelW - rowW) / C, (height - titleH - colH) / R);
  }
  const gridW = cell * C, gridH = cell * R;
  const fs = cell * 0.34 * (decimals > 1 ? 0.85 : 1);
  const hr = asSet(props.highlight_row), hc = asSet(props.highlight_col);
  const hcell: number[] | null = Array.isArray(props.highlight_cell) ? props.highlight_cell.map(Number) : null;
  const anyHi = hr.length || hc.length || hcell;
  const dim = props.dim ?? true;
  const causal = props.mask === "causal" || props.mask === true;
  const offX = labelW + rowW + (width - labelW - rowW - gridW) / 2;
  return (
    <div style={{ width, height, position: "relative", fontFamily: F.board, fontWeight: F.weight, color: theme.chalk }}>
      <Title text={props.title} size={titleH * 0.8} theme={theme} width={width} />
      {label ? (
        <div style={{ position: "absolute", left: offX - rowW - labelW, top: titleH + colH, width: labelW, height: gridH, display: "flex",
          alignItems: "center", justifyContent: "center", fontSize: Math.min(labelW * 0.6, gridH * 0.4), color: theme.accent }}>
          <Rich text={label} />
        </div>
      ) : null}
      {cols?.map((c, j) => (
        <div key={j} style={{ position: "absolute", left: offX + j * cell, top: titleH, width: cell, height: colH, textAlign: "center",
          fontSize: Math.min(colH * 0.7, (cell * 0.95) / (chars([c]) * 0.55)), opacity: inAt(frame, fps, j * 2, 10), whiteSpace: "nowrap" }}><Rich text={c} /></div>
      ))}
      {rows?.map((r, i) => (
        <div key={i} style={{ position: "absolute", left: offX - rowW, top: titleH + colH + i * cell, width: rowW * 0.92, height: cell,
          display: "flex", alignItems: "center", justifyContent: "flex-end", fontSize: Math.min(cell * 0.36, (rowW * 0.85) / (chars([r]) * 0.55)), opacity: inAt(frame, fps, i * 2, 10),
          whiteSpace: "nowrap" }}><Rich text={r} /></div>
      ))}
      {Array.from({ length: R }, (_, i) => Array.from({ length: C }, (_, j) => {
        const p = interpolate(frame, [4 + (i * C + j) * Math.min(2, 30 / (R * C)), 14 + (i * C + j) * Math.min(2, 30 / (R * C))], [0, 1], clamp);
        const masked = causal && j > i;
        const v = num(i, j);
        const isNum = typeof v === "number";
        const t = isNum ? (v - lo) / Math.max(hiV - lo, 1e-9) : 0;
        const on = hr.includes(i) || hc.includes(j) || (hcell && hcell[0] === i && hcell[1] === j);
        const bg = masked ? "rgba(0,0,0,0.25)" : props.heatmap && isNum ? mix(theme.board, theme.accent, 0.12 + 0.88 * t) : "transparent";
        const fg = props.heatmap && isNum && t > 0.55 && !masked ? theme.board : theme.chalk;
        return (
          <div key={`${i}-${j}`} style={{ position: "absolute", left: offX + j * cell, top: titleH + colH + i * cell, width: cell, height: cell,
            boxSizing: "border-box", border: `2px solid ${mix(theme.chalk, theme.board, 0.55)}`, background: bg, display: "flex",
            alignItems: "center", justifyContent: "center", fontSize: fs, color: masked ? mix(theme.chalk, theme.board, 0.5) : fg,
            opacity: p * (anyHi && dim && !on ? 0.35 : 1) }}>
            {masked ? "−∞" : isNum ? fmt(v, decimals) : <Rich text={String(v ?? "")} />}
          </div>
        );
      }))}
      {(hr.length || hc.length || hcell) ? (
        <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
          {hr.map((i) => <rect key={`r${i}`} x={offX} y={titleH + colH + i * cell} width={gridW} height={cell} fill="none" stroke={theme.accent2} strokeWidth={5} rx={6} />)}
          {hc.map((j) => <rect key={`c${j}`} x={offX + j * cell} y={titleH + colH} width={cell} height={gridH} fill="none" stroke={theme.accent2} strokeWidth={5} rx={6} />)}
          {hcell ? <rect x={offX + hcell[1] * cell} y={titleH + colH + hcell[0] * cell} width={cell} height={cell} fill="none" stroke={theme.accent2} strokeWidth={6} rx={6} /> : null}
        </svg>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------- formula (LaTeX)
const Formula: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [0, 26], [0, 100], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const k = { s: 0.6, m: 0.85, l: 1 }[String(props.size ?? "m")] ?? 0.85;
  return (
    <div style={{ width, height, clipPath: `inset(-20% ${100 - p}% -20% -5%)`, color: props.color ?? theme.chalk }}>
      <Fit width={width * k} height={height * k} maxScale={4}>
        <span style={{ fontSize: 40 }} dangerouslySetInnerHTML={{ __html: tex(String(props.formula ?? ""), true) }} />
      </Fit>
    </div>
  );
};

// ---------------------------------------------------------------- flow (boxes + arrows)
const Flow: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const steps: string[] = props.steps ?? [];
  const n = Math.max(steps.length, 1);
  const titleH = props.title ? height * 0.16 : 0;
  const h = height - titleH;
  const dir = props.direction ?? (width / h > 1.3 ? "row" : "column");
  const row = dir === "row";
  const gapK = 0.45;                    // arrow gap relative to a box
  const box = row ? width / (n + (n - 1) * gapK) : h / (n + (n - 1) * gapK);
  const bw = row ? box : width * 0.8, bh = row ? Math.min(h * 0.8, box * 1.1) : box;
  const longest = Math.max(1, ...steps.map((t) => String(t).replace(/\$[^$]*\$/g, "xxx").length));
  const fs = Math.min(bh * 0.36, (bw * 0.88) / (longest * 0.55 * F.wide));
  const hi = asSet(props.highlight);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div style={{ width, height }}>
      <Title text={props.title} size={titleH * 0.8} theme={theme} width={width} />
      <div style={{ position: "relative", width, height: h }}>
        {steps.map((s, i) => {
          const p = inAt(frame, fps, i * 9, 12);
          const pos = i * box * (1 + gapK);
          const x = row ? pos : (width - bw) / 2, y = row ? (h - bh) / 2 : pos;
          const on = hi.includes(i);
          const a = inAt(frame, fps, i * 9 + 6, 10);
          return (
            <React.Fragment key={i}>
              <div style={{ position: "absolute", left: x, top: y, width: bw, height: bh, boxSizing: "border-box",
                border: `3px solid ${on ? theme.accent : theme.chalk}`, borderRadius: fs * 0.4, background: on ? `${theme.accent}33` : "transparent",
                display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", fontFamily: F.board, fontWeight: F.weight, fontSize: fs,
                color: on ? theme.accent : theme.chalk, opacity: p, transform: `scale(${0.8 + 0.2 * p})`, padding: fs * 0.2, lineHeight: 1.1 }}>
                <Rich text={s} />
              </div>
              {i < n - 1 ? (
                <svg style={{ position: "absolute", left: row ? x + bw : 0, top: row ? 0 : y + bh, overflow: "visible" }}
                  width={row ? box * gapK : width} height={row ? h : box * gapK}>
                  {row ? (
                    <path d={`M ${box * gapK * 0.12} ${h / 2} L ${box * gapK * (0.12 + 0.76 * a)} ${h / 2} m -10 -9 l 10 9 l -10 9`}
                      stroke={theme.chalk} strokeWidth={4} fill="none" opacity={a} strokeLinecap="round" />
                  ) : (
                    <path d={`M ${width / 2} ${box * gapK * 0.12} L ${width / 2} ${box * gapK * (0.12 + 0.76 * a)} m -9 -10 l 9 10 l 9 -10`}
                      stroke={theme.chalk} strokeWidth={4} fill="none" opacity={a} strokeLinecap="round" />
                  )}
                </svg>
              ) : null}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- code
const Code: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const lines = String(props.code ?? "").split("\n");
  const titleH = props.title ? height * 0.14 : 0;
  const hi = asSet(props.highlight);
  return (
    <div style={{ width, height }}>
      <Title text={props.title} size={titleH * 0.8} theme={theme} width={width} />
      <div style={{ width, height: height - titleH, background: "rgba(0,0,0,0.28)", borderRadius: 12, boxSizing: "border-box", padding: 12 }}>
        {/* monospace: size computed exactly (0.6 em per char), no measuring -> never clipped, never tiny by mistake */}
        <div style={{ height: height - titleH - 24, display: "flex", alignItems: "center", overflow: "hidden" }}>
          <pre style={{ margin: 0, fontFamily: monoFont, lineHeight: 1.35, color: theme.chalk,
            fontSize: Math.min(56, (width - 24) / (Math.max(...lines.map((l) => l.length), 8) * 0.6 + 1.2), (height - titleH - 24) / (lines.length * 1.35 + 0.2)) }}>
            {lines.map((l, i) => {
              const p = interpolate(frame, [i * 4, i * 4 + 8], [0, 1], clamp);
              return (
                <div key={i} style={{ opacity: p, background: hi.includes(i + 1) ? `${theme.accent}40` : "transparent", padding: "0 0.3em", borderRadius: 4 }}>
                  {l || " "}
                </div>
              );
            })}
          </pre>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- image
// real image / video clip (research.yaml ids). Frame 0 = when it is shown.
const Picture: React.FC<WidgetProps> = ({ width, height, props, theme }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const s = useIn(0, 14);
  const capH = props.caption ? height * 0.12 : 0;
  const boxH = height - capH;
  // contain by default: the box shrinks to the picture's shape (no black bars), centred in its place
  const a = props.aspect || width / boxH;
  const cover = props.fit === "cover";
  const w = cover ? width : Math.min(width, boxH * a), h = cover ? boxH : Math.min(boxH, width / a);
  const m = { src: props.src, kind: (props.len ? "video" : "image") as "image" | "video", from: (props.from ?? 0) * fps, len: (props.len ?? 0) * fps,
    volume: props.volume ?? 0, loop: !!props.loop, fit: "cover" as const, zoom: (props.zoom ?? "none") as any };
  return (
    <div style={{ width, height, opacity: s, transform: `scale(${0.92 + 0.08 * s})`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
      <div style={{ position: "relative", boxShadow: "0 10px 30px rgba(0,0,0,0.45)", borderRadius: Math.min(w, h) * 0.03, border: `${Math.max(2, Math.min(w, h) * 0.012)}px solid rgba(255,255,255,0.9)` }}>
        <MediaFill m={m} width={w} height={h} total={durationInFrames} radius={Math.min(w, h) * 0.025} />
        {props.credit ? (
          <div style={{ position: "absolute", right: 6, bottom: 6, maxWidth: w - 12, padding: "2px 8px", borderRadius: 6, background: "rgba(0,0,0,0.6)",
            color: "rgba(255,255,255,0.85)", fontFamily: sansFont, fontWeight: 600, fontSize: Math.max(12, Math.min(w, h) * 0.05),
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{props.credit}</div>
        ) : null}
      </div>
      {props.caption ? <div style={{ height: capH, textAlign: "center", fontFamily: F.board, fontWeight: F.weight, fontSize: capH * 0.7, color: theme.chalk, marginTop: capH * 0.1 }}><Rich text={props.caption} /></div> : null}
    </div>
  );
};

export const widgets: Record<string, React.FC<WidgetProps>> = {
  text: Text, bullets: Bullets, bar: Bar, line: Line, stat: Stat, tokens: Tokens, matrix: Matrix,
  formula: Formula, flow: Flow, code: Code, image: Picture, video: Picture, atoms: Atoms,
};
export const addWidgets = (m: Record<string, React.FC<WidgetProps>>) => { for (const [k, v] of Object.entries(m)) widgets[k] ??= v; };
