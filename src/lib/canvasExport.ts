import type { Stroke } from "../types";

export function drawStrokeOnCtx(ctx: CanvasRenderingContext2D, stroke: Stroke): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = stroke.size;

  if (stroke.isEraser) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "rgba(0,0,0,1)";
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = stroke.color;
  }

  ctx.beginPath();
  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    ctx.arc(p.x, p.y, stroke.size / 2, 0, Math.PI * 2);
    ctx.fillStyle = stroke.isEraser ? "rgba(0,0,0,1)" : stroke.color;
    ctx.fill();
  } else {
    ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (let i = 1; i < stroke.points.length - 1; i++) {
      const midX = (stroke.points[i].x + stroke.points[i + 1].x) / 2;
      const midY = (stroke.points[i].y + stroke.points[i + 1].y) / 2;
      ctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, midX, midY);
    }
    const last = stroke.points[stroke.points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

function renderStrokesToWhiteCanvas(strokes: Stroke[], maxDim = 1800): HTMLCanvasElement | null {
  if (strokes.length === 0) return null;

  let maxX = 480;
  let maxY = 360;
  for (const s of strokes) {
    for (const p of s.points) {
      if (p.x + 32 > maxX) maxX = Math.ceil(p.x + 32);
      if (p.y + 32 > maxY) maxY = Math.ceil(p.y + 32);
    }
  }

  const rawW = Math.min(1800, maxX);
  const rawH = Math.min(1400, maxY);
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));

  const inkCanvas = document.createElement("canvas");
  inkCanvas.width = Math.max(1, Math.round(rawW * scale));
  inkCanvas.height = Math.max(1, Math.round(rawH * scale));
  const inkCtx = inkCanvas.getContext("2d");
  if (!inkCtx) return null;

  inkCtx.scale(scale, scale);
  for (const s of strokes) {
    drawStrokeOnCtx(inkCtx, s);
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = inkCanvas.width;
  outCanvas.height = inkCanvas.height;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  outCtx.fillStyle = "#ffffff";
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.drawImage(inkCanvas, 0, 0);
  return outCanvas;
}

export function renderStrokesToPngBase64(strokes: Stroke[]): string | null {
  const canvas = renderStrokesToWhiteCanvas(strokes, 1600);
  return canvas ? canvas.toDataURL("image/png") : null;
}

export function renderStrokesToCompressedDataUrl(strokes: Stroke[]): string | null {
  const canvas = renderStrokesToWhiteCanvas(strokes, 840);
  if (!canvas) return null;
  const webp = canvas.toDataURL("image/webp", 0.78);
  if (webp.startsWith("data:image/webp")) return webp;
  return canvas.toDataURL("image/png");
}

export async function renderStrokesToPngBlob(strokes: Stroke[]): Promise<Blob | null> {
  const canvas = renderStrokesToWhiteCanvas(strokes, 1000);
  if (!canvas) return null;
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}
