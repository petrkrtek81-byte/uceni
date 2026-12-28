import React from "react";
import type { Sketch } from "../lib/check";

const W = 320;
const H = 210;
const PAD = 34;

type P = { x: number; y: number };

/** Jednoduchý náčrt z bodů, čar, úhlů a kružnic. Vždy se vejde do rámečku. */
export const SketchView: React.FC<{ sketch: Sketch }> = ({ sketch }) => {
  const raw = sketch.body.filter((b) => Number.isFinite(b.x) && Number.isFinite(b.y));
  if (raw.length !== sketch.body.length || raw.length === 0) return null;
  const has = (i: number) => i >= 0 && i < raw.length;
  const cary = sketch.cary.filter((c) => has(c.z) && has(c.do) && c.z !== c.do);
  const uhly = sketch.uhly.filter((u) => has(u.vrchol) && has(u.od) && has(u.do));
  const kruznice = sketch.kruznice.filter((k) => has(k.stred) && k.polomer > 0);
  if (cary.length + kruznice.length === 0) return null;

  const xs = raw.map((p) => p.x);
  const ys = raw.map((p) => p.y);
  for (const k of kruznice) {
    xs.push(raw[k.stred].x - k.polomer, raw[k.stred].x + k.polomer);
    ys.push(raw[k.stred].y - k.polomer, raw[k.stred].y + k.polomer);
  }
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const s = Math.min((W - 2 * PAD) / (x1 - x0 || 1), (H - 2 * PAD) / (y1 - y0 || 1));
  const ox = (W - (x1 - x0) * s) / 2;
  const oy = (H - (y1 - y0) * s) / 2;
  const pts: P[] = raw.map((p) => ({ x: ox + (p.x - x0) * s, y: oy + (p.y - y0) * s }));
  const mid: P = {
    x: pts.reduce((n, p) => n + p.x, 0) / pts.length,
    y: pts.reduce((n, p) => n + p.y, 0) / pts.length,
  };

  /** Posune popis od středu obrazce, ať neleží na čáře. */
  const away = (p: P, d: number): P => {
    const dx = p.x - mid.x;
    const dy = p.y - mid.y;
    const len = Math.hypot(dx, dy);
    return len < 1 ? { x: p.x, y: p.y - d } : { x: p.x + (dx / len) * d, y: p.y + (dy / len) * d };
  };
  const names = raw.flatMap((p, i) => (p.popis ? [away(pts[i], 13)] : []));
  const besideLine = (a: P, b: P, text: string): P => {
    // Uprostřed čáry může stát popis bodu (pata výšky); pak se popisek posune.
    const spots = [0.5, 0.25, 0.75].map((t) => beside(a, b, text, t));
    const free = (p: P) =>
      names.every((n) => Math.abs(n.x - p.x) > text.length * 3.6 + 8 || Math.abs(n.y - p.y) > 14);
    return spots.find(free) ?? spots[0];
  };
  const beside = (a: P, b: P, text: string, t: number): P => {
    const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    if (n.x * (m.x - mid.x) + n.y * (m.y - mid.y) < 0) n = { x: -n.x, y: -n.y };
    const d = 11 + Math.abs(n.x) * text.length * 3.2;
    return { x: m.x + n.x * d, y: m.y + n.y * d };
  };
  const label = (key: string, p: P, text: string, cls = "") =>
    text && (
      <text key={key} x={p.x} y={p.y} className={cls} textAnchor="middle" dominantBaseline="central">
        {text}
      </text>
    );

  return (
    <svg className="sketch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Náčrt k úloze">
      {kruznice.map((k, i) => (
        <circle key={`k${i}`} cx={pts[k.stred].x} cy={pts[k.stred].y} r={k.polomer * s} />
      ))}
      {cary.map((c, i) => (
        <line
          key={`c${i}`}
          x1={pts[c.z].x}
          y1={pts[c.z].y}
          x2={pts[c.do].x}
          y2={pts[c.do].y}
          strokeDasharray={c.carkovane ? "5 5" : undefined}
        />
      ))}
      {uhly.map((u, i) => {
        const v = pts[u.vrchol];
        const a = Math.atan2(pts[u.od].y - v.y, pts[u.od].x - v.x);
        const b = Math.atan2(pts[u.do].y - v.y, pts[u.do].x - v.x);
        const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
        const r = 20;
        const at = (t: number, d: number): P => ({ x: v.x + Math.cos(t) * d, y: v.y + Math.sin(t) * d });
        const [p, q] = [at(a, r), at(b, r)];
        return (
          <React.Fragment key={`u${i}`}>
            <path className="angle" d={`M${p.x} ${p.y}A${r} ${r} 0 0 ${turn > 0 ? 1 : 0} ${q.x} ${q.y}`} />
            {label(`ut${i}`, at(a + turn / 2, r + 9 + u.popis.length * 2.2), u.popis, "angle-label")}
          </React.Fragment>
        );
      })}
      {cary.map((c, i) => label(`ct${i}`, besideLine(pts[c.z], pts[c.do], c.popis), c.popis))}
      {kruznice.map((k, i) =>
        label(`kt${i}`, { x: pts[k.stred].x, y: pts[k.stred].y - k.polomer * s - 11 }, k.popis),
      )}
      {raw.map((p, i) => label(`p${i}`, away(pts[i], 13), p.popis, "point"))}
    </svg>
  );
};
