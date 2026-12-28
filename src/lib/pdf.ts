import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { TestDoc } from "./catalog";
import { idbGet, idbSet } from "./idb";
import { drawStrokes, type InkStroke } from "./ink";
import type { Paper } from "./settings";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Šířka stránky v souřadnicích dokumentu. Neměnit – jsou v ní uložené kresby. */
export const PAGE_W = 1000;

export interface PageBox {
  index: number;
  page: PDFPageProxy;
  y: number;
  h: number;
  /** Kolik jednotek dokumentu je jeden bod PDF. */
  unit: number;
}

export interface LoadedDoc {
  pdf: PDFDocumentProxy;
  pages: PageBox[];
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function isPdf(buf: ArrayBuffer): boolean {
  return new TextDecoder("latin1").decode(buf.slice(0, 1024)).includes("%PDF-");
}

async function fetchBytes(doc: TestDoc, signal: AbortSignal): Promise<ArrayBuffer> {
  try {
    const stored = await idbGet<ArrayBuffer>("pdf", doc.path);
    if (stored) return stored;
  } catch {
    // bez IndexedDB se stahuje pokaždé
  }
  const res = await fetch(import.meta.env.BASE_URL + doc.path, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (!isPdf(buf)) throw new Error("Soubor není PDF.");
  void idbSet("pdf", doc.path, buf).catch(() => {});
  return buf;
}

/** Uloží PDF vybrané ze zařízení na místo chybějícího testu. */
export async function importPdf(doc: TestDoc, file: File) {
  const buf = await file.arrayBuffer();
  if (!isPdf(buf)) throw new Error("Vybraný soubor není PDF.");
  await idbSet("pdf", doc.path, buf);
}

export async function loadDoc(doc: TestDoc, signal: AbortSignal): Promise<LoadedDoc> {
  const bytes = await fetchBytes(doc, signal);
  const assets = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes.slice(0)),
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
  });
  const pdf = await task.promise;
  const pages: PageBox[] = [];
  let y = 0;
  const all = await Promise.all(
    Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)),
  );
  for (const [index, page] of all.entries()) {
    const vp = page.getViewport({ scale: 1 });
    const unit = PAGE_W / vp.width;
    const h = vp.height * unit;
    pages.push({ index, page, y, h, unit });
    y += h;
  }
  if (signal.aborted) {
    void task.destroy();
    throw new DOMException("Aborted", "AbortError");
  }
  return { pdf, pages, height: y };
}

const WHITE = 0xffffffff;
const BLACK = 0xff000000;

/**
 * Převrátí světlost a zachová odstín i sytost (c' = c + 255 − max − min):
 * bílý papír je černý, černý text bílý, modrá zůstane modrá. Nic se neztrácí.
 */
function toDark(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const px = new Uint32Array(img.data.buffer);
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    if (v === WHITE) {
      px[i] = BLACK;
      continue;
    }
    const r = v & 255;
    const g = (v >> 8) & 255;
    const b = (v >> 16) & 255;
    const d = 255 - Math.max(r, g, b) - Math.min(r, g, b);
    // 0.95 ubere ostrou bílou, aby text na černé neoslňoval
    px[i] =
      (BLACK | (((b + d) * 0.95) << 16) | (((g + d) * 0.95) << 8) | ((r + d) * 0.95)) >>> 0;
  }
  ctx.putImageData(img, 0, 0);
}

export interface RenderJob {
  promise: Promise<HTMLCanvasElement>;
  cancel: () => void;
}

/** Vykreslí výřez dokumentu (může zasahovat přes více stránek) v daném rozlišení. */
export function renderRegion(
  doc: LoadedDoc,
  rect: Rect,
  pixelsPerUnit: number,
  paper: Paper,
): RenderJob {
  let cancelled = false;
  let current: { cancel: () => void } | null = null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.w * pixelsPerUnit));
  canvas.height = Math.max(1, Math.round(rect.h * pixelsPerUnit));

  const promise = (async () => {
    const ctx = canvas.getContext("2d", { willReadFrequently: paper === "dark" });
    if (!ctx) throw new Error("Prohlížeč nemá dost paměti pro vykreslení stránky.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const p of doc.pages) {
      if (p.y >= rect.y + rect.h || p.y + p.h <= rect.y) continue;
      if (cancelled) throw new Error("cancelled");
      const task = p.page.render({
        canvas: null,
        canvasContext: ctx,
        viewport: p.page.getViewport({
          scale: p.unit * pixelsPerUnit,
          offsetX: -rect.x * pixelsPerUnit,
          offsetY: (p.y - rect.y) * pixelsPerUnit,
        }),
        // Stránky se kreslí do společného plátna, pozadí je už hotové.
        background: "rgba(0,0,0,0)",
      });
      current = task;
      await task.promise;
    }
    if (cancelled) throw new Error("cancelled");
    if (paper === "dark") toDark(ctx, canvas.width, canvas.height);
    return canvas;
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      current?.cancel();
    },
  };
}

export interface Snippet {
  imageBase64: string;
  mimeType: string;
  regionText: string;
  pageText: string;
}

/** Výřez pro AI: vždy černá na bílé, včetně vlastního psaní, plus text z PDF. */
export async function captureRegion(
  doc: LoadedDoc,
  rect: Rect,
  strokes: InkStroke[],
): Promise<Snippet> {
  const ppu = Math.min(3, 1600 / Math.max(rect.w, rect.h));
  const canvas = await renderRegion(doc, rect, ppu, "white").promise;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ppu, 0, 0, ppu, -rect.x * ppu, -rect.y * ppu);
  drawStrokes(ctx, strokes, "white", rect);

  const inside: string[] = [];
  const around: string[] = [];
  for (const p of doc.pages) {
    if (p.y >= rect.y + rect.h || p.y + p.h <= rect.y) continue;
    const content = await p.page.getTextContent();
    const vp = p.page.getViewport({ scale: p.unit });
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const text = item.str + (item.hasEOL ? "\n" : " ");
      around.push(text);
      const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
      const wy = y + p.y;
      const right = x + item.width * p.unit;
      if (right > rect.x && x < rect.x + rect.w && wy > rect.y && wy < rect.y + rect.h + 8) {
        inside.push(text);
      }
    }
  }
  const tidy = (list: string[], max: number) =>
    list.join("").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, max);

  return {
    imageBase64: canvas.toDataURL("image/jpeg", 0.92).split(",")[1],
    mimeType: "image/jpeg",
    regionText: tidy(inside, 3000),
    pageText: tidy(around, 6000),
  };
}
