import { drawStrokes, hitStroke, MARKER_WIDTH, type InkColor, type InkStroke } from "../lib/ink";
import { PAGE_W, renderRegion, type LoadedDoc, type Rect, type RenderJob } from "../lib/pdf";
import type { FingerMode, Paper } from "../lib/settings";

export type Tool = "hand" | "pen" | "marker" | "eraser" | "select";

export interface EngineState {
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  selection: Rect | null;
  page: number;
  /** Prst posouvá i s aktivním perem, protože už byla použita tužka. */
  penSeen: boolean;
}

export interface EngineConfig {
  tool: Tool;
  color: InkColor;
  size: number;
  finger: FingerMode;
  pressure: boolean;
  paper: Paper;
  /** Tužka píše i při nástroji Posouvat (v záznamovém archu). */
  penWrites?: boolean;
}

interface Insets {
  top: number;
  bottom: number;
}

interface Slot {
  el: HTMLDivElement;
  canvas: HTMLCanvasElement | null;
  ppu: number;
  job: RenderJob | null;
  failed: boolean;
}

interface Edit {
  add: InkStroke[];
  remove: InkStroke[];
}

const MAX_ZOOM = 8;
const MIN_ZOOM = 0.5;
/** Na úzkém displeji se prázdné okraje papíru ve výchozím stavu schovají. */
const SIDE_MARGIN = 0.105;
/** Tablet na výšku: ubrat jen část okraje, ať je text větší a zbude místo na psaní. */
const PORTRAIT_MARGIN = 0.05;
const BASE_PIXELS = 4_500_000;
const PEN_SEEN_KEY = "uceni_pen_seen";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 10) / 10;

function pressureOf(e: PointerEvent, enabled: boolean) {
  return enabled && e.pointerType === "pen" && e.pressure > 0 ? Math.round(e.pressure * 100) / 100 : 0.5;
}

/**
 * Izolovaný prohlížeč testu. Zoom i posun jsou transformace vnitřního
 * kontejneru; stránka webu se nikdy nehýbe. Kresby se ukládají v souřadnicích
 * dokumentu a promítají se stejnou transformací, takže vždy sedí na textu.
 */
export class ViewerEngine {
  readonly selectionEl = document.createElement("div");
  /** Místo pod poslední stranou; drží velikost obrazovky i při přiblížení. */
  readonly footerEl = document.createElement("div");
  private marks: HTMLElement[] = [];
  private tags: HTMLElement[] = [];
  private fields: HTMLElement[] = [];

  private stage = document.createElement("div");
  private detail = document.createElement("div");
  private inkCanvas = document.createElement("canvas");
  private slots: Slot[] = [];
  private view = { x: 0, y: 0, s: 1 };
  private fit = 1;
  private size = { w: 0, h: 0 };
  private dpr = 1;
  private frame = 0;
  private settleTimer = 0;
  private detailJob: RenderJob | null = null;
  private detailKey = "";
  private moving = false;
  private destroyed = false;

  private pointers = new Map<number, { x: number; y: number; type: string }>();
  private mode: "idle" | "ink" | "erase" | "select" | "pan" | "pinch" = "idle";
  private activeId = -1;
  private live: InkStroke | null = null;
  private eraserAt: { x: number; y: number } | null = null;
  private erased = new Set<InkStroke>();
  private selStart: { x: number; y: number } | null = null;
  private selection: Rect | null = null;
  private pinch = { dist: 1, cx: 0, cy: 0 };
  private velocity = { x: 0, y: 0, t: 0 };
  private inertia = 0;
  private lastTap = { t: 0, x: 0, y: 0 };
  private downAt = { t: 0, x: 0, y: 0, moved: false };
  private spaceHeld = false;

  private undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  private penSeen = localStorage.getItem(PEN_SEEN_KEY) === "1";
  private lastState = "";
  private abort = new AbortController();
  private observer: ResizeObserver;

  constructor(
    private host: HTMLElement,
    private doc: LoadedDoc,
    private strokes: InkStroke[],
    private config: EngineConfig,
    private insets: Insets,
    private events: {
      onState: (s: EngineState) => void;
      onStrokes: (list: InkStroke[]) => void;
      onSelectionEnd: (rect: Rect) => void;
      /** Klepnutí na místo v dokumentu; true, když ho někdo použil. */
      onTap?: (at: { x: number; y: number }) => boolean;
    },
  ) {
    this.stage.className = "v-stage";
    this.stage.style.cssText = `width:${PAGE_W}px;height:${doc.height}px`;
    this.detail.className = "v-detail";
    this.inkCanvas.className = "v-ink";
    this.selectionEl.className = "v-selection";
    this.selectionEl.hidden = true;
    this.footerEl.className = "v-footer";
    this.footerEl.dataset.ui = "";

    for (const p of doc.pages) {
      const el = document.createElement("div");
      el.className = "v-page";
      el.style.cssText = `top:${p.y}px;width:${PAGE_W}px;height:${p.h}px`;
      this.stage.append(el);
      this.slots.push({ el, canvas: null, ppu: 0, job: null, failed: false });
    }
    this.stage.append(this.detail);
    host.append(this.stage, this.inkCanvas, this.footerEl, this.selectionEl);
    host.dataset.paper = config.paper;

    this.listen();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.observer.observe(this.footerEl);
    this.resize();
  }

  // ---------------------------------------------------------------- veřejné

  setConfig(next: EngineConfig) {
    const paperChanged = next.paper !== this.config.paper;
    if (next.tool !== this.config.tool) this.finishGesture(true);
    this.config = next;
    if (paperChanged) {
      this.host.dataset.paper = next.paper;
      for (const s of this.slots) this.dropSlot(s);
      this.clearDetail();
      this.settle();
    }
    this.requestDraw();
  }

  setInsets(insets: Insets) {
    if (insets.top === this.insets.top && insets.bottom === this.insets.bottom) return;
    this.insets = insets;
    this.applyView();
  }

  /** Posune test, aby byl výřez vidět mezi horní lištou a spodní kartou. */
  reveal(r: Rect) {
    this.stopInertia();
    const s = this.view.s;
    const top = r.y * s + this.view.y;
    const lo = this.insets.top + 8;
    const hi = this.size.h - this.insets.bottom - 8;
    if (top >= lo && top + r.h * s <= hi) return;
    this.view.y += Math.max(lo, lo + (hi - lo - r.h * s) / 2) - top;
    this.applyView();
  }

  replaceStrokes(list: InkStroke[]) {
    this.finishGesture(true);
    this.strokes = list;
    this.undoStack = [];
    this.redoStack = [];
    this.requestDraw();
  }

  /** Orámuje místa, ke kterým AI radila. */
  setMarks(list: Array<{ rect: Rect; state: string }>) {
    for (const el of this.marks) el.remove();
    this.marks = list.map(({ rect, state }) => {
      const el = document.createElement("div");
      el.className = "v-mark";
      el.dataset.state = state;
      el.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px`;
      return el;
    });
    this.stage.append(...this.marks);
  }

  /** Políčka archu: žluté podbarvení, křížky a přepis tiskacím. */
  setFields(list: Array<{ rect: Rect; kind: "active" | "cross" | "text"; text?: string }>) {
    for (const el of this.fields) el.remove();
    this.fields = list.map(({ rect, kind, text }) => {
      const el = document.createElement("div");
      el.className = `v-field is-${kind}`;
      el.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px`;
      if (text) el.textContent = text;
      return el;
    });
    this.stage.append(...this.fields);
  }

  /** Smaže tahy, třeba když se křížek mění klepnutím. */
  removeStrokes(list: InkStroke[]) {
    if (list.length === 0) return;
    this.pushEdit({ add: [], remove: list });
    this.commit(this.strokes.filter((s) => !list.includes(s)));
  }

  /** Tlačítka u úloh, která vedou do záznamového archu. */
  setTags(list: Array<{ id: string; y: number; text: string }>, onTag: (id: string) => void) {
    for (const el of this.tags) el.remove();
    this.tags = list.map(({ id, y, text }) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "v-tag";
      el.dataset.ui = "";
      el.style.top = `${y}px`;
      el.classList.toggle("is-filled", Boolean(text));
      el.setAttribute(
        "aria-label",
        text ? `Úloha ${id}, zapsáno ${text}` : `Zapsat úlohu ${id} do záznamového archu`,
      );
      const label = document.createElement("span");
      label.textContent = text || "Zapsat";
      el.append(label);
      el.addEventListener("click", () => onTag(id));
      return el;
    });
    this.stage.append(...this.tags);
  }

  /** Posune test tak, aby úloha začínala nahoře pod lištou. */
  goTo(y: number) {
    this.stopInertia();
    this.view.y = this.insets.top + 8 - y * this.view.s;
    this.applyView();
  }

  getStrokes() {
    return this.strokes;
  }

  undo() {
    const edit = this.undoStack.pop();
    if (!edit) return;
    this.redoStack.push(edit);
    this.commit(this.strokes.filter((s) => !edit.add.includes(s)).concat(edit.remove));
  }

  redo() {
    const edit = this.redoStack.pop();
    if (!edit) return;
    this.undoStack.push(edit);
    this.commit(this.strokes.filter((s) => !edit.remove.includes(s)).concat(edit.add));
  }

  clearInk() {
    if (this.strokes.length === 0) return;
    this.pushEdit({ add: [], remove: this.strokes });
    this.commit([]);
  }

  zoomBy(factor: number) {
    this.stopInertia();
    this.zoomAt(this.size.w / 2, this.size.h / 2, factor);
  }

  zoomReset() {
    this.stopInertia();
    this.zoomAt(this.size.w / 2, this.size.h / 2, this.fit / this.view.s);
  }

  clearSelection() {
    this.selection = null;
    this.requestDraw();
  }

  destroy() {
    this.destroyed = true;
    this.finishGesture(true);
    this.abort.abort();
    this.observer.disconnect();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.inertia);
    clearTimeout(this.settleTimer);
    this.detailJob?.cancel();
    for (const s of this.slots) this.dropSlot(s);
    this.clearDetail();
    this.inkCanvas.width = this.inkCanvas.height = 0;
    this.stage.remove();
    this.inkCanvas.remove();
    this.selectionEl.remove();
    this.footerEl.remove();
    void this.doc.pdf.loadingTask.destroy();
  }

  // ---------------------------------------------------------------- pohled

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    const first = this.size.w === 0;
    const zoom = this.view.s / this.fit;
    const center = first ? null : this.toWorld(this.size.w / 2, this.insets.top);

    this.size = { w, h };
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const margin = w < 700 ? SIDE_MARGIN : h > w ? PORTRAIT_MARGIN : 0;
    const visible = PAGE_W * (1 - 2 * margin);
    this.fit = Math.min(w, 1080) / visible;
    // Tlačítka u úloh patří k pravému kraji toho, co je bez přiblížení vidět.
    this.stage.style.setProperty("--edge", `${PAGE_W * margin}px`);

    this.inkCanvas.width = Math.round(w * this.dpr);
    this.inkCanvas.height = Math.round(h * this.dpr);

    if (first || !center) {
      this.view.s = this.fit;
      this.view.x = (w - PAGE_W * this.fit) / 2;
      this.view.y = this.insets.top;
    } else {
      this.view.s = this.fit * zoom;
      this.view.x = w / 2 - center.x * this.view.s;
      this.view.y = this.insets.top - center.y * this.view.s;
    }
    this.applyView();
  }

  private toWorld(sx: number, sy: number) {
    return { x: (sx - this.view.x) / this.view.s, y: (sy - this.view.y) / this.view.s };
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private zoomAt(sx: number, sy: number, factor: number) {
    const w = this.toWorld(sx, sy);
    const s = clamp(this.view.s * factor, this.fit * MIN_ZOOM, this.fit * MAX_ZOOM);
    this.view = { s, x: sx - w.x * s, y: sy - w.y * s };
    this.applyView();
  }

  /** Omezí posun, aby list nikdy neutekl z obrazovky. */
  private applyView() {
    const { w, h } = this.size;
    const pw = PAGE_W * this.view.s;
    const ph = this.doc.height * this.view.s;
    this.view.x = pw <= w ? (w - pw) / 2 : clamp(this.view.x, w - pw, 0);
    if (this.mode !== "pinch") this.centerAtFit();
    const { top } = this.insets;
    const minY = Math.min(top, h - this.insets.bottom - ph - this.footerEl.offsetHeight);
    this.view.y = clamp(this.view.y, minY, top);

    this.moving = true;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), 140);
    this.requestDraw();
  }

  /** Bez přiblížení drží list uprostřed. */
  private atFit() {
    return this.view.s <= this.fit * 1.02;
  }

  private centerAtFit() {
    if (this.atFit()) this.view.x = (this.size.w - PAGE_W * this.view.s) / 2;
  }

  private requestDraw() {
    if (this.frame || this.destroyed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw() {
    const { x, y, s } = this.view;
    this.stage.style.transform = `translate3d(${x}px,${y}px,0) scale(${s})`;

    const ctx = this.inkCanvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.inkCanvas.width, this.inkCanvas.height);
      const k = s * this.dpr;
      ctx.setTransform(k, 0, 0, k, x * this.dpr, y * this.dpr);
      const clip = this.visibleRect();
      const list = this.erased.size
        ? this.strokes.filter((st) => !this.erased.has(st))
        : this.strokes;
      drawStrokes(ctx, list, this.config.paper, clip);
      if (this.live) drawStrokes(ctx, [this.live], this.config.paper, clip, false);
    }

    this.footerEl.style.transform = `translate3d(0,${y + this.doc.height * s}px,0)`;
    this.positionSelection();
    this.pump();
    this.emitState();
  }

  private visibleRect(): Rect {
    const a = this.toWorld(0, 0);
    return { x: a.x, y: a.y, w: this.size.w / this.view.s, h: this.size.h / this.view.s };
  }

  private positionSelection() {
    const el = this.selectionEl;
    const r = this.selection;
    el.hidden = !r;
    if (!r) return;
    const s = this.view.s;
    const left = r.x * s + this.view.x;
    const top = r.y * s + this.view.y;
    const w = r.w * s;
    const h = r.h * s;
    el.style.transform = `translate3d(${left}px,${top}px,0)`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.classList.toggle("is-dragging", this.mode === "select");
    // Tlačítka drž vždy na obrazovce: pod výběrem, nad ním, nebo uvnitř.
    const half = 120;
    const ax = clamp(left + w / 2, half + 8, this.size.w - half - 8) - left;
    const bottomLimit = this.size.h - this.insets.bottom - 8;
    let ay = h + 12;
    if (top + ay + 48 > bottomLimit) {
      ay = top - 60 > this.insets.top ? -60 : bottomLimit - 56 - top;
    }
    el.style.setProperty("--ax", `${ax}px`);
    el.style.setProperty("--ay", `${ay}px`);
  }

  private emitState() {
    const mid = this.toWorld(0, this.size.h / 2).y;
    const page = this.doc.pages.findIndex((p) => mid < p.y + p.h);
    const state: EngineState = {
      zoom: Math.round((this.view.s / this.fit) * 100),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      selection: this.mode === "select" ? null : this.selection,
      page: (this.doc.pages.at(page)?.index ?? 0) + 1,
      penSeen: this.penSeen,
    };
    const key = JSON.stringify(state);
    if (key === this.lastState) return;
    this.lastState = key;
    this.events.onState(state);
  }

  // ---------------------------------------------------------------- stránky

  private dropSlot(s: Slot) {
    s.job?.cancel();
    s.job = null;
    if (s.canvas) {
      s.canvas.width = s.canvas.height = 0; // Safari uvolní paměť hned
      s.canvas.remove();
    }
    s.canvas = null;
    s.ppu = 0;
    s.failed = false;
  }

  private basePpu(h: number) {
    const cap = Math.sqrt(BASE_PIXELS / (PAGE_W * h));
    return Math.min(Math.max(this.fit, this.view.s) * this.dpr, cap);
  }

  /** Vykresluje vždy jednu stránku, nejbližší středu obrazovky první. */
  private pump() {
    if (this.destroyed || this.size.w === 0) return;
    const v = this.visibleRect();
    const mid = v.y + v.h / 2;
    let best = -1;
    let bestDist = Infinity;
    let busy = false;

    this.slots.forEach((slot, i) => {
      const p = this.doc.pages[i];
      const gap = Math.max(p.y - (v.y + v.h), v.y - (p.y + p.h), 0);
      if (gap > Math.max(v.h * 1.5, p.h * 1.5)) {
        if (slot.canvas || slot.job) this.dropSlot(slot);
        return;
      }
      if (slot.job) busy = true;
      if (slot.failed || slot.job || gap > Math.max(v.h, p.h * 0.6)) return;
      const want = this.basePpu(p.h);
      const stale = slot.canvas !== null && want > slot.ppu * 1.2 && !this.moving;
      if (slot.canvas && !stale) return;
      const dist = Math.abs(p.y + p.h / 2 - mid) + (slot.canvas ? 1e6 : 0);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });

    if (busy || best < 0) return;
    const slot = this.slots[best];
    const p = this.doc.pages[best];
    const ppu = this.basePpu(p.h);
    const job = renderRegion(this.doc, { x: 0, y: p.y, w: PAGE_W, h: p.h }, ppu, this.config.paper);
    slot.job = job;
    job.promise
      .then((canvas) => {
        if (slot.job !== job) return;
        slot.job = null;
        const old = slot.canvas;
        slot.canvas = canvas;
        slot.ppu = ppu;
        slot.el.append(canvas);
        if (old) {
          old.remove();
          old.width = old.height = 0;
        }
      })
      .catch(() => {
        if (slot.job !== job) return;
        slot.job = null;
        slot.failed = true;
      })
      .finally(() => this.requestDraw());
  }

  private settle() {
    if (this.destroyed) return;
    this.moving = false;
    if (this.mode === "idle") this.centerAtFit();
    for (const s of this.slots) s.failed = false;
    this.renderDetail();
    this.requestDraw();
  }

  private clearDetail() {
    this.detailJob?.cancel();
    this.detailJob = null;
    this.detailKey = "";
    const c = this.detail.firstElementChild as HTMLCanvasElement | null;
    if (c) {
      c.width = c.height = 0;
      c.remove();
    }
  }

  /** Po dojezdu zoomu překreslí viditelný výřez v plném rozlišení displeje. */
  private renderDetail() {
    const ppu = this.view.s * this.dpr;
    const base = this.basePpu(Math.max(...this.doc.pages.map((p) => p.h)));
    if (ppu <= base * 1.12) {
      this.clearDetail();
      return;
    }
    const v = this.visibleRect();
    const x = Math.max(0, v.x);
    const y = Math.max(0, v.y);
    const rect: Rect = {
      x,
      y,
      w: Math.min(PAGE_W, v.x + v.w) - x,
      h: Math.min(this.doc.height, v.y + v.h) - y,
    };
    if (rect.w <= 0 || rect.h <= 0) return;
    const key = [rect.x, rect.y, rect.w, ppu, this.config.paper].map(String).join("|");
    if (key === this.detailKey) return;
    this.detailJob?.cancel();
    this.detailKey = key;
    const job = renderRegion(this.doc, rect, ppu, this.config.paper);
    this.detailJob = job;
    job.promise
      .then((canvas) => {
        if (this.detailJob !== job) return;
        this.detailJob = null;
        const old = this.detail.firstElementChild as HTMLCanvasElement | null;
        canvas.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px`;
        this.detail.append(canvas);
        if (old) {
          old.remove();
          old.width = old.height = 0;
        }
      })
      .catch(() => {
        if (this.detailJob === job) this.detailJob = null;
      });
  }

  // ---------------------------------------------------------------- vstup

  private listen() {
    const { host } = this;
    const { signal } = this.abort;
    const hard = { signal, passive: false } as const;
    const isUi = (e: Event) => (e.target as Element | null)?.closest?.("[data-ui]") != null;

    host.addEventListener("pointerdown", (e) => !isUi(e) && this.onDown(e), { signal });
    host.addEventListener("pointermove", (e) => this.onMove(e), { signal });
    host.addEventListener("pointerup", (e) => this.onUp(e, false), { signal });
    host.addEventListener("pointercancel", (e) => this.onUp(e, true), { signal });
    host.addEventListener("lostpointercapture", (e) => this.onUp(e, true), { signal });

    // Safari na iPadu: bez tohohle Apple Pencil spouští výběr textu a lupu.
    const block = (e: Event) => {
      if (!isUi(e) && e.cancelable) e.preventDefault();
    };
    for (const type of ["touchstart", "touchmove", "touchend", "selectstart", "contextmenu", "dragstart"]) {
      host.addEventListener(type, block, hard);
    }

    host.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.stopInertia();
        const unit = e.deltaMode === 1 ? 16 : 1;
        if (e.ctrlKey || e.metaKey) {
          const p = this.local(e);
          this.zoomAt(p.x, p.y, Math.exp(clamp(-e.deltaY * unit, -60, 60) * 0.01));
        } else {
          this.view.x -= (e.shiftKey ? e.deltaY : e.deltaX) * unit;
          this.view.y -= (e.shiftKey ? 0 : e.deltaY) * unit;
          this.applyView();
        }
      },
      hard,
    );

    window.addEventListener("keydown", (e) => this.onKey(e), { signal });
    window.addEventListener("keyup", (e) => e.code === "Space" && (this.spaceHeld = false), { signal });
    window.addEventListener("blur", () => this.finishGesture(true), { signal });
  }

  private onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.closest?.("input, textarea, select, button, [role=dialog]")) return;
    const cmd = e.metaKey || e.ctrlKey;
    if (cmd && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if (cmd && (e.key === "+" || e.key === "=")) {
      e.preventDefault();
      this.zoomBy(1.25);
    } else if (cmd && e.key === "-") {
      e.preventDefault();
      this.zoomBy(0.8);
    } else if (cmd && e.key === "0") {
      e.preventDefault();
      this.zoomReset();
    } else if (cmd) {
      return;
    } else if (e.code === "Space") {
      e.preventDefault();
      this.spaceHeld = true;
    } else if (e.key === "Escape") {
      this.clearSelection();
    } else {
      const page = this.size.h * 0.85;
      const step = { ArrowDown: 80, ArrowUp: -80, PageDown: page, PageUp: -page }[e.key];
      if (step) {
        e.preventDefault();
        this.view.y -= step;
        this.applyView();
      }
    }
  }

  private fingerPans() {
    const { finger, tool } = this.config;
    if (tool === "select") return false; // výběr oblasti jde vždy i prstem
    return finger === "pen-only" || (finger === "auto" && this.penSeen);
  }

  private onDown(e: PointerEvent) {
    if (e.pointerType === "mouse" && e.button > 1) return;
    const p = this.local(e);

    if (e.pointerType === "pen") {
      if (!this.penSeen) {
        this.penSeen = true;
        localStorage.setItem(PEN_SEEN_KEY, "1");
      }
      // Dlaň nebo prst položený před tužkou nesmí psaní rušit.
      if (this.mode === "pan" || this.mode === "pinch") this.finishGesture(true);
      for (const [id, q] of this.pointers) if (q.type === "touch") this.pointers.delete(id);
    } else if (e.pointerType === "touch" && this.penIsDown()) {
      return; // odmítnutí dlaně
    }

    this.stopInertia();
    this.pointers.set(e.pointerId, { ...p, type: e.pointerType });
    try {
      this.host.setPointerCapture(e.pointerId);
    } catch {
      // ukazatel už mezitím skončil
    }

    const touches = [...this.pointers.values()].filter((q) => q.type === "touch");
    if (touches.length >= 2) {
      this.finishGesture(true);
      this.startPinch();
      return;
    }
    if (this.mode !== "idle") return;

    this.activeId = e.pointerId;
    this.downAt = { t: e.timeStamp, ...p, moved: false };
    this.velocity = { x: 0, y: 0, t: e.timeStamp };

    const tool =
      this.config.penWrites && this.config.tool === "hand" && e.pointerType === "pen"
        ? "pen"
        : this.config.tool;
    const pan =
      tool === "hand" ||
      e.button === 1 ||
      this.spaceHeld ||
      (e.pointerType === "touch" && this.fingerPans());

    if (pan) {
      this.mode = "pan";
      return;
    }
    const w = this.toWorld(p.x, p.y);
    if (tool === "select") {
      this.mode = "select";
      this.selStart = this.clampWorld(w);
      this.selection = null;
    } else if (tool === "eraser") {
      this.mode = "erase";
      this.eraserAt = null;
      this.eraseTo(w);
    } else {
      this.mode = "ink";
      this.live = {
        id: crypto.randomUUID(),
        tool,
        color: this.config.color,
        size: tool === "marker" ? this.config.size * MARKER_WIDTH : this.config.size,
        pts: [round(w.x), round(w.y), pressureOf(e, this.config.pressure)],
      };
    }
    this.requestDraw();
  }

  private penIsDown() {
    for (const q of this.pointers.values()) if (q.type === "pen") return true;
    return false;
  }

  private onMove(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const p = this.local(e);
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    prev.x = p.x;
    prev.y = p.y;

    if (this.mode === "pinch") {
      this.movePinch();
      return;
    }
    if (e.pointerId !== this.activeId) return;
    if (Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > 8) this.downAt.moved = true;

    if (this.mode === "pan") {
      // Bez přiblížení se list posouvá jen svisle, ať neujíždí do stran.
      if (!this.atFit()) this.view.x += dx;
      this.view.y += dy;
      const dt = Math.max(1, e.timeStamp - this.velocity.t);
      const k = Math.min(1, dt / 40);
      this.velocity = {
        x: !this.atFit() ? this.velocity.x * (1 - k) + (dx / dt) * k : 0,
        y: this.velocity.y * (1 - k) + (dy / dt) * k,
        t: e.timeStamp,
      };
      this.applyView();
      return;
    }
    if (this.mode === "select" && this.selStart) {
      const w = this.clampWorld(this.toWorld(p.x, p.y));
      const a = this.selStart;
      this.selection = {
        x: Math.min(a.x, w.x),
        y: Math.min(a.y, w.y),
        w: Math.abs(a.x - w.x),
        h: Math.abs(a.y - w.y),
      };
      this.requestDraw();
      return;
    }

    // Tužka posílá až 240 vzorků/s; prohlížeč je slučuje do jedné události.
    const coalesced = e.getCoalescedEvents?.() ?? [];
    for (const ev of coalesced.length ? coalesced : [e]) {
      const q = this.local(ev);
      const w = this.toWorld(q.x, q.y);
      if (this.mode === "erase") this.eraseTo(w);
      else if (this.live) {
        const pts = this.live.pts;
        const n = pts.length;
        if (Math.hypot(w.x - pts[n - 3], w.y - pts[n - 2]) * this.view.s < 0.6) continue;
        pts.push(round(w.x), round(w.y), pressureOf(ev, this.config.pressure));
      }
    }
    this.requestDraw();
  }

  private onUp(e: PointerEvent, cancelled: boolean) {
    if (!this.pointers.delete(e.pointerId)) return;

    if (this.mode === "pinch") {
      const rest = [...this.pointers.entries()].filter(([, q]) => q.type === "touch");
      if (rest.length >= 2) this.startPinch();
      else if (rest.length === 1) {
        // Po zvednutí jednoho prstu druhý plynule pokračuje v posunu.
        this.mode = "pan";
        this.activeId = rest[0][0];
        this.velocity = { x: 0, y: 0, t: e.timeStamp };
        this.downAt.moved = true;
      } else this.mode = "idle";
      return;
    }
    if (e.pointerId !== this.activeId) return;

    if (this.mode === "pan" && !cancelled) {
      if (!this.downAt.moved) this.onTap(e);
      else if (e.timeStamp - this.velocity.t < 60) this.startInertia();
    }
    this.finishGesture(cancelled);
  }

  private onTap(e: PointerEvent) {
    const p = this.local(e);
    if (this.events.onTap?.(this.toWorld(p.x, p.y))) return;
    const double =
      e.timeStamp - this.lastTap.t < 320 &&
      Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < 30;
    this.lastTap = double ? { t: 0, x: 0, y: 0 } : { t: e.timeStamp, ...p };
    if (!double) return;
    const zoomed = this.view.s > this.fit * 1.15;
    this.zoomAt(p.x, p.y, zoomed ? this.fit / this.view.s : 2.2);
  }

  /** Ukončí probíhající gesto; `cancel` zahodí nedokončený tah. */
  private finishGesture(cancel: boolean) {
    const mode = this.mode;
    this.mode = "idle";
    this.activeId = -1;

    if (mode === "ink" && this.live) {
      const stroke = this.live;
      this.live = null;
      const { x, y, moved } = this.downAt;
      // Ťuknutí perem do čtverečku je křížek, ne tečka.
      if (!cancel && !moved && this.events.onTap?.(this.toWorld(x, y))) cancel = true;
      if (!cancel) {
        this.pushEdit({ add: [stroke], remove: [] });
        this.commit([...this.strokes, stroke]);
      }
    } else if (mode === "erase") {
      const removed = [...this.erased];
      this.erased.clear();
      if (!cancel && removed.length) {
        this.pushEdit({ add: [], remove: removed });
        this.commit(this.strokes.filter((s) => !removed.includes(s)));
      }
    } else if (mode === "select") {
      const r = this.selection;
      this.selStart = null;
      const big = r && r.w * this.view.s > 24 && r.h * this.view.s > 16;
      if (cancel || !big) this.selection = null;
      else this.events.onSelectionEnd(r);
    }
    if (!this.destroyed) this.requestDraw();
  }

  private clampWorld(w: { x: number; y: number }) {
    return { x: clamp(w.x, 0, PAGE_W), y: clamp(w.y, 0, this.doc.height) };
  }

  /** Maže podél celé dráhy, aby rychlý tah gumou čáry nepřeskakoval. */
  private eraseTo(w: { x: number; y: number }) {
    const radius = 11 / this.view.s;
    const from = this.eraserAt ?? w;
    this.eraserAt = w;
    const steps = Math.max(1, Math.ceil(Math.hypot(w.x - from.x, w.y - from.y) / radius));
    for (let i = 1; i <= steps; i++) {
      const x = from.x + ((w.x - from.x) * i) / steps;
      const y = from.y + ((w.y - from.y) * i) / steps;
      for (const s of this.strokes) {
        if (!this.erased.has(s) && hitStroke(s, x, y, radius)) this.erased.add(s);
      }
    }
  }

  private pushEdit(edit: Edit) {
    this.undoStack.push(edit);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  private commit(next: InkStroke[]) {
    this.strokes = next;
    this.events.onStrokes(next);
    this.requestDraw();
  }

  private pinchPoints() {
    const [a, b] = [...this.pointers.values()].filter((q) => q.type === "touch");
    return {
      dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
    };
  }

  private startPinch() {
    this.mode = "pinch";
    this.activeId = -1;
    this.pinch = this.pinchPoints();
  }

  private movePinch() {
    const next = this.pinchPoints();
    this.view.x += next.cx - this.pinch.cx;
    this.view.y += next.cy - this.pinch.cy;
    this.zoomAt(next.cx, next.cy, next.dist / this.pinch.dist);
    this.pinch = next;
  }

  private stopInertia() {
    cancelAnimationFrame(this.inertia);
    this.inertia = 0;
  }

  private startInertia() {
    let { x: vx, y: vy } = this.velocity;
    if (Math.hypot(vx, vy) < 0.15) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(40, now - last);
      last = now;
      this.view.x += vx * dt;
      this.view.y += vy * dt;
      const decay = Math.exp(-dt / 325);
      vx *= decay;
      vy *= decay;
      this.applyView();
      this.inertia = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    this.inertia = requestAnimationFrame(step);
  }
}
