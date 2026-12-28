import { getStroke } from "perfect-freehand";
import type { Paper } from "./settings";

export type InkTool = "pen" | "marker";
export type InkColor = "ink" | "yellow" | "blue" | "red" | "green";

/** Tah v souřadnicích dokumentu (šířka stránky = PAGE_W), nezávislý na zoomu. */
export interface InkStroke {
  id: string;
  tool: InkTool;
  color: InkColor;
  size: number;
  /** Ploché trojice x, y, tlak – úsporné pro uložení. */
  pts: number[];
}

/** Barvy se přizpůsobí papíru: bílý inkoust na černé je na bílé černý. */
export const INK_COLORS: Record<InkColor, { label: string; dark: string; white: string }> = {
  ink: { label: "Základní", dark: "#ffffff", white: "#111114" },
  yellow: { label: "Žlutá", dark: "#ffd60a", white: "#c99700" },
  blue: { label: "Modrá", dark: "#4da3ff", white: "#0a60d6" },
  red: { label: "Červená", dark: "#ff5c53", white: "#d92d20" },
  green: { label: "Zelená", dark: "#32d74b", white: "#16803a" },
};

export const PEN_SIZES = [2, 3.5, 6];
export const MARKER_WIDTH = 7;

interface Shape {
  path: Path2D;
  box: [number, number, number, number];
}
const cache = new WeakMap<InkStroke, Shape>();

function buildShape(s: InkStroke): Shape {
  const input: number[][] = [];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 3) {
    const [x, y, p] = [s.pts[i], s.pts[i + 1], s.pts[i + 2]];
    input.push([x, y, p]);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const outline = getStroke(input, {
    size: s.size,
    thinning: s.tool === "pen" ? 0.55 : 0,
    smoothing: 0.5,
    streamline: 0.25,
    simulatePressure: false,
    last: true,
  });
  const path = new Path2D();
  if (outline.length > 0) {
    path.moveTo(outline[0][0], outline[0][1]);
    for (let i = 0; i < outline.length; i++) {
      const [ax, ay] = outline[i];
      const [bx, by] = outline[(i + 1) % outline.length];
      path.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    path.closePath();
  }
  const m = s.size;
  return { path, box: [x0 - m, y0 - m, x1 + m, y1 + m] };
}

function shapeOf(s: InkStroke): Shape {
  let shape = cache.get(s);
  if (!shape) cache.set(s, (shape = buildShape(s)));
  return shape;
}

/** ctx musí mít transformaci dokument → plátno. `clip` je viditelný výřez dokumentu. */
export function drawStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  paper: Paper,
  clip: { x: number; y: number; w: number; h: number },
  cached = true,
  /** Jedna barva pro všechno psaní (kontrola pak rukopis odliší od tisku). */
  color?: string,
) {
  for (const layer of ["marker", "pen"] as const) {
    ctx.globalAlpha = layer === "marker" ? 0.36 : 1;
    for (const s of strokes) {
      if (s.tool !== layer) continue;
      const { path, box } = cached ? shapeOf(s) : buildShape(s);
      if (box[0] > clip.x + clip.w || box[2] < clip.x) continue;
      if (box[1] > clip.y + clip.h || box[3] < clip.y) continue;
      ctx.fillStyle = color ?? (INK_COLORS[s.color] ?? INK_COLORS.ink)[paper];
      ctx.fill(path);
    }
  }
  ctx.globalAlpha = 1;
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

export function hitStroke(s: InkStroke, x: number, y: number, radius: number): boolean {
  const [x0, y0, x1, y1] = shapeOf(s).box;
  if (x < x0 - radius || x > x1 + radius || y < y0 - radius || y > y1 + radius) return false;
  const reach = radius + s.size / 2;
  const p = s.pts;
  if (p.length === 3) return Math.hypot(x - p[0], y - p[1]) <= reach;
  for (let i = 3; i < p.length; i += 3) {
    if (segmentDistance(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= reach) return true;
  }
  return false;
}
