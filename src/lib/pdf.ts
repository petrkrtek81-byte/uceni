import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import COVER_COLUMNS from "../data/cover-columns.json";
import type { TestDoc } from "./catalog";
import { idbGet, idbSet } from "./idb";
import { drawStrokes, type InkStroke } from "./ink";
import type { Paper } from "./settings";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Šířka stránky v souřadnicích dokumentu. Neměnit – jsou v ní uložené kresby. */
export const PAGE_W = 1000;

/**
 * Díl dokumentu. Většinou celá stránka; úvodní strana s pokyny ve dvou
 * sloupcích se skládá ze čtyř dílů pod sebou (hlavička, sloupce, patička).
 */
export interface PageBox {
  index: number;
  page: PDFPageProxy;
  /** Poloha v dokumentu. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Levý horní roh výřezu na stránce v bodech PDF. */
  srcX: number;
  srcY: number;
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

interface CoverColumns {
  top: number;
  bottom: number;
  /** Levý a pravý sloupec: x0, y0, x1, y1 v bodech PDF. */
  columns: number[][];
}
/** Sloupec na úvodní straně je úzký, proto se oproti stránce zvětší. */
const COLUMN_SCALE = 1.45;
const COLUMN_GAP = 26;

/** Rozloží stránku na díly pod sebou. `y` je začátek stránky v dokumentu. */
function layoutPage(page: PDFPageProxy, index: number, y: number, cover?: CoverColumns): PageBox[] {
  const { width, height } = page.getViewport({ scale: 1 });
  const unit = PAGE_W / width;
  const band = (from: number, to: number, at: number): PageBox => ({
    index,
    page,
    x: 0,
    y: at,
    w: PAGE_W,
    h: (to - from) * unit,
    srcX: 0,
    srcY: from,
    unit,
  });
  if (!cover) return [band(0, height, y)];

  const parts = [band(0, cover.top, y)];
  let at = y + parts[0].h + COLUMN_GAP;
  const big = unit * COLUMN_SCALE;
  const widest = Math.max(...cover.columns.map(([x0, , x1]) => x1 - x0)) * big;
  for (const [x0, y0, x1, y1] of cover.columns) {
    parts.push({
      index,
      page,
      x: (PAGE_W - widest) / 2,
      y: at,
      w: (x1 - x0) * big,
      h: (y1 - y0) * big,
      srcX: x0,
      srcY: y0,
      unit: big,
    });
    at += (y1 - y0) * big + COLUMN_GAP;
  }
  parts.push(band(cover.bottom, height, at));
  return parts;
}

/** Transformace celé stránky PDF tak, aby díl padl na své místo ve výřezu `rect`. */
function viewportOf(p: PageBox, rect: Rect, ppu: number) {
  return p.page.getViewport({
    scale: p.unit * ppu,
    offsetX: (p.x - p.srcX * p.unit - rect.x) * ppu,
    offsetY: (p.y - p.srcY * p.unit - rect.y) * ppu,
  });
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

function openPdf(data: Uint8Array) {
  const assets = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;
  return pdfjs.getDocument({
    data,
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
  });
}

export async function loadDoc(doc: TestDoc, signal: AbortSignal): Promise<LoadedDoc> {
  const bytes = await fetchBytes(doc, signal);
  const task = openPdf(new Uint8Array(bytes.slice(0)));
  const pdf = await task.promise;
  const pages: PageBox[] = [];
  let y = 0;
  const all = await Promise.all(
    Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)),
  );
  const cover = (COVER_COLUMNS as Record<string, CoverColumns>)[doc.path];
  for (const [index, page] of all.entries()) {
    const parts = layoutPage(page, index, y, index === 0 ? cover : undefined);
    pages.push(...parts);
    const last = parts[parts.length - 1];
    y = last.y + last.h;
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
      // Ořez na díl, aby se nepřikreslil zbytek stránky.
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        (p.x - rect.x) * pixelsPerUnit,
        (p.y - rect.y) * pixelsPerUnit,
        p.w * pixelsPerUnit,
        p.h * pixelsPerUnit,
      );
      ctx.clip();
      const task = p.page.render({
        canvas: null,
        canvasContext: ctx,
        viewport: viewportOf(p, rect, pixelsPerUnit),
        // Stránky se kreslí do společného plátna, pozadí je už hotové.
        background: "rgba(0,0,0,0)",
      });
      current = task;
      await task.promise;
      ctx.restore();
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
  /** Je ve výběru vlastní psaní? */
  hasInk: boolean;
}

/** Je v téhle části něco napsané? */
export const hasInkIn = (rect: Rect, strokes: InkStroke[]) =>
  strokes.some((s) =>
    s.pts.some(
      (x, i) =>
        i % 3 === 0 &&
        x >= rect.x &&
        x <= rect.x + rect.w &&
        s.pts[i + 1] >= rect.y &&
        s.pts[i + 1] <= rect.y + rect.h,
    ),
  );

/** Výřez pro AI: vždy černá na bílé, vlastní psaní purpurově, plus text z PDF. */
export async function captureRegion(
  doc: LoadedDoc,
  rect: Rect,
  strokes: InkStroke[],
): Promise<Snippet> {
  const ppu = Math.min(3, 1600 / Math.max(rect.w, rect.h));
  const canvas = await renderRegion(doc, rect, ppu, "white").promise;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ppu, 0, 0, ppu, -rect.x * ppu, -rect.y * ppu);
  drawStrokes(ctx, strokes, "white", rect, true, CHECK_INK);
  const hasInk = hasInkIn(rect, strokes);

  const inside: string[] = [];
  const around: string[] = [];
  for (const p of doc.pages) {
    if (p.y >= rect.y + rect.h || p.y + p.h <= rect.y) continue;
    const content = await p.page.getTextContent();
    const vp = viewportOf(p, { x: 0, y: 0, w: 0, h: 0 }, 1);
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const text = item.str + (item.hasEOL ? "\n" : " ");
      const [x, wy] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
      if (x < p.x - 2 || x > p.x + p.w || wy < p.y || wy > p.y + p.h) continue;
      around.push(text);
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
    hasInk,
  };
}

/** Barva psaní na obrázcích pro AI; v testech se nikde netiskne. */
export const CHECK_INK = "#d4008f";
const CHECK_FRAME = "#0050ff";

/** Celá strana testu jako obrázek pro AI, volitelně i s vlastním psaním. */
export async function capturePage(
  doc: LoadedDoc,
  pageNumber: number,
  strokes: InkStroke[] = [],
  /** Místa, ke kterým AI radila; dostanou modrý rámeček s číslem. */
  helped: Rect[] = [],
): Promise<string | null> {
  const parts = doc.pages.filter((p) => p.index === pageNumber - 1);
  if (parts.length === 0) return null;
  const last = parts[parts.length - 1];
  const rect: Rect = { x: 0, y: parts[0].y, w: PAGE_W, h: last.y + last.h - parts[0].y };
  const ppu = 1.15;
  const canvas = await renderRegion(doc, rect, ppu, "white").promise;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ppu, 0, 0, ppu, 0, -rect.y * ppu);
  drawStrokes(ctx, strokes, "white", rect, true, CHECK_INK);
  ctx.strokeStyle = ctx.fillStyle = CHECK_FRAME;
  ctx.lineWidth = 3;
  ctx.font = "bold 20px sans-serif";
  helped.forEach((r, i) => {
    if (r.y >= rect.y + rect.h || r.y + r.h <= rect.y) return;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.fillText(`RADA ${i + 1}`, Math.min(r.x, PAGE_W - 90), Math.max(r.y, rect.y + 28) - 7);
  });
  const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
  canvas.width = canvas.height = 0; // Safari uvolní paměť hned
  return data;
}

/** Je něco napsané mimo úvodní stranu s pokyny? */
export function hasAnswers(doc: LoadedDoc, strokes: InkStroke[]): boolean {
  const first = doc.pages.find((p) => p.index > 0);
  return strokes.some((s) => s.pts[1] >= (first?.y ?? 0));
}

/** Strany PDF jako obrázky a text, pro AI, která PDF nečte. */
export async function pdfPages(base64: string): Promise<Array<{ image: string; text: string }>> {
  const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const task = openPdf(data);
  try {
    const pdf = await task.promise;
    const out: Array<{ image: string; text: string }> = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1300 / Math.max(size.width, size.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const image = canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
      canvas.width = canvas.height = 0; // Safari uvolní paměť hned
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : ""))
        .join("")
        .replace(/[ \t]+/g, " ");
      out.push({ image, text });
    }
    return out;
  } finally {
    void task.destroy();
  }
}

export async function docBase64(doc: TestDoc, signal: AbortSignal): Promise<string> {
  const bytes = new Uint8Array(await fetchBytes(doc, signal));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
