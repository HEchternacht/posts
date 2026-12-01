// Text with inline math: "the $QK^T$ scores" renders $...$ with KaTeX. Used by every widget, cards and subtitles.
import React, { useLayoutEffect, useRef, useState } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { continueRender, delayRender } from "remotion";

const fontsReady = delayRender("KaTeX fonts");
Promise.all(["KaTeX_Main", "KaTeX_Math", "KaTeX_Size1", "KaTeX_Size2", "KaTeX_AMS"].map((f) => document.fonts.load(`20px ${f}`)))
  .finally(() => continueRender(fontsReady));

const cache = new Map<string, string>();
export const tex = (src: string, display = false) => {
  const k = `${display}|${src}`;
  if (!cache.has(k)) cache.set(k, katex.renderToString(src, { throwOnError: false, displayMode: display, output: "html" }));
  return cache.get(k)!;
};

export const Rich: React.FC<{ text: string; style?: React.CSSProperties }> = ({ text, style }) => {
  const parts = String(text ?? "").split(/(\$[^$]+\$)/);
  return (
    <span style={style}>
      {parts.map((p, i) =>
        p.length > 2 && p.startsWith("$") && p.endsWith("$")
          ? <span key={i} dangerouslySetInnerHTML={{ __html: tex(p.slice(1, -1)) }} />
          : <React.Fragment key={i}>{p}</React.Fragment>)}
    </span>
  );
};

/** Renders children at natural size, then scales them to fit the box (never above maxScale). */
export const Fit: React.FC<{ width: number; height: number; maxScale?: number; align?: "center" | "left"; children: React.ReactNode }> =
  ({ width, height, maxScale = 3, align = "center", children }) => {
    const ref = useRef<HTMLDivElement>(null);
    const [s, setS] = useState(1);
    useLayoutEffect(() => {
      const el = ref.current;
      if (!el) return;
      const measure = () => setS(Math.min(maxScale, width / (el.offsetWidth || 1), height / (el.offsetHeight || 1)));
      measure();
      const ro = new ResizeObserver(measure);      // fonts arriving later change the natural size
      ro.observe(el);
      const h = delayRender("fit: fonts");
      let done = false;
      const finish = () => { if (!done) { done = true; continueRender(h); } };
      document.fonts.ready.then(() => { measure(); finish(); });
      return () => { ro.disconnect(); finish(); };
    }, [width, height, maxScale, children]);
    return (
      <div style={{ width, height, display: "flex", alignItems: "center", justifyContent: align === "left" ? "flex-start" : "center", overflow: "visible" }}>
        <div ref={ref} style={{ transform: `scale(${s})`, transformOrigin: align === "left" ? "left center" : "center", whiteSpace: "nowrap", flex: "none" }}>
          {children}
        </div>
      </div>
    );
  };
