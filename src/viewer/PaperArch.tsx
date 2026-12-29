import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, Eraser, Hand, Minus, Pencil, Plus, Redo2, Undo2 } from "lucide-react";
import {
  isChoice,
  isStarted,
  isWritten,
  topOf,
  type AnswerKey,
  type ArchData,
  type KeyItem,
} from "../lib/arch";
import type { TestDoc } from "../lib/catalog";
import { taskRect, type TaskHint } from "../lib/hints";
import { drawStrokes, type InkStroke } from "../lib/ink";
import {
  boxAt,
  boxesOf,
  fieldsOf,
  pendingCopies,
  readInk,
  strokesOf,
  type Fields,
  type Handwriting,
} from "../lib/paperArch";
import { loadDoc, renderRegion, type LoadedDoc, type Rect } from "../lib/pdf";
import { useSettings } from "../lib/settings";
import { loadInk, pullInk, pushInk, saveInkLocal } from "../lib/testStore";
import type { Subject } from "../types";
import { CopySheet } from "./CopySheet";
import { ViewerEngine, type EngineConfig, type EngineState, type Tool } from "./engine";

interface Props {
  subject: Subject;
  doc: TestDoc;
  /** Kam se ukládá psaní; u náhradní úlohy nikam. */
  inkId: string | null;
  answers: AnswerKey;
  arch: ArchData;
  start: string | null;
  only?: string;
  /** Otevřený test i s psaním, pro náhled úlohy. */
  test: { doc: LoadedDoc; strokes: InkStroke[]; hints: TaskHint[] } | null;
  onChange: (next: ArchData) => boolean;
  onCheck: () => void;
  onBack: () => void;
  onNeedKey: () => void;
  /** Arch se nepodařilo načíst; nahradí ho jednoduchý na klávesnici. */
  onFail: () => void;
}

const TOOLS: Array<{ tool: Tool; label: string; Icon: typeof Pencil }> = [
  { tool: "hand", label: "Posouvat", Icon: Hand },
  { tool: "pen", label: "Pero", Icon: Pencil },
  { tool: "eraser", label: "Guma", Icon: Eraser },
];

/** Kousek testu s úlohou i s tím, co je u ní napsané. */
const TaskPeek: React.FC<{ test: NonNullable<Props["test"]>; id: string }> = ({ test, id }) => {
  const host = useRef<HTMLDivElement>(null);
  const rect = useMemo(
    () =>
      taskRect(test.hints, test.doc, id, false) ?? taskRect(test.hints, test.doc, topOf(id), false),
    [test, id],
  );
  useEffect(() => {
    if (!rect) return;
    const ppu = 1.7;
    const job = renderRegion(test.doc, rect, ppu, "white");
    let stale = false;
    job.promise.then(
      (canvas) => {
        if (stale) return;
        const ctx = canvas.getContext("2d")!;
        ctx.setTransform(ppu, 0, 0, ppu, -rect.x * ppu, -rect.y * ppu);
        drawStrokes(ctx, test.strokes, "white", rect);
        host.current?.replaceChildren(canvas);
        host.current?.scrollTo({ top: 0 });
      },
      () => {},
    );
    return () => {
      stale = true;
      job.cancel();
    };
  }, [test, rect]);
  if (!rect) return null;
  return <div className="peek" ref={host} role="img" aria-label={`Úloha ${id} z testu s tvým psaním`} />;
};

/** Oficiální záznamový arch, do kterého se píše tužkou nebo klepe prstem. */
export const PaperArch: React.FC<Props> = (p) => {
  const settings = useSettings();
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ViewerEngine | null>(null);
  const [paper, setPaper] = useState<LoadedDoc | null>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [saved, setSaved] = useState(true);
  const [peek, setPeek] = useState(true);
  const [copying, setCopying] = useState<Handwriting[] | null>(null);
  // Tužka píše i při posouvání, prsty se nástroj mění jen bez ní.
  const [tool, setTool] = useState<Tool>("hand");

  const items = useMemo(
    () => (p.only ? p.answers.u.filter((i) => topOf(i.id) === p.only) : p.answers.u),
    [p.answers, p.only],
  );
  const [active, setActive] = useState<string | null>(() => {
    const here = items.filter((i) => i.id === p.start || topOf(i.id) === p.start);
    return (here.find((i) => !isStarted(p.arch, i.id)) ?? here[0])?.id ?? null;
  });
  const current = items.find((i) => i.id === active) ?? null;

  const live = useRef(p);
  live.current = p;
  /** Poslední odpovědi; víc změn může přijít dřív, než se obrazovka překreslí. */
  const data = useRef(p.arch);
  data.current = p.arch;
  const update = (next: ArchData) => {
    data.current = next;
    setSaved(live.current.onChange(next));
  };

  const fields = useMemo(
    (): Fields => (paper ? fieldsOf(items, paper) : new Map()),
    [items, paper],
  );
  const world = useRef(fields);
  world.current = fields;

  const config: EngineConfig = useMemo(
    () => ({
      tool,
      color: "blue",
      size: 3,
      finger: settings.finger,
      pressure: settings.pressure,
      paper: "white",
      penWrites: true,
    }),
    [tool, settings.finger, settings.pressure],
  );
  const latest = useRef(config);
  latest.current = config;
  useEffect(() => engine.current?.setConfig(config), [config]);

  /** Po křížku se žlutá posune na další prázdné políčko stejné úlohy. */
  const step = (item: KeyItem, arch: ArchData) => {
    const rest = items.filter(
      (i) => topOf(i.id) === topOf(item.id) && isChoice(i) && !isStarted(arch, i.id),
    );
    setActive((isChoice(item) && arch.a[item.id] && rest[0]?.id) || item.id);
  };

  const tap = (at: { x: number; y: number }): boolean => {
    for (const { item, rect: field } of world.current.values()) {
      if (!isChoice(item)) {
        const inside =
          at.x >= field.x && at.x <= field.x + field.w && at.y >= field.y && at.y <= field.y + field.h;
        if (inside) {
          setActive(item.id);
          return false;
        }
        continue;
      }
      const value = boxAt(item, field, at.x, at.y);
      if (!value) continue;
      const was = data.current.a[item.id];
      const eng = engine.current;
      // Křížek klepnutím nahradí ten nakreslený tužkou.
      eng?.removeStrokes(strokesOf(item.id, world.current, eng.getStrokes()));
      const s = { ...data.current.s };
      delete s[item.id];
      delete s[topOf(item.id)];
      const a = { ...data.current.a };
      if (was === value) delete a[item.id];
      else a[item.id] = value;
      const next = { ...data.current, a, s };
      update(next);
      step(item, next);
      return true;
    }
    return false;
  };
  const onTap = useRef(tap);
  onTap.current = tap;

  const inkChanged = (strokes: InkStroke[]) => {
    const { arch, touched } = readInk(world.current, strokes, data.current);
    if (!touched) return;
    update(arch);
    step(touched, arch);
  };
  const onInk = useRef(inkChanged);
  onInk.current = inkChanged;

  const { doc, inkId } = p;
  useEffect(() => {
    const ctl = new AbortController();
    let unsaved: InkStroke[] | null = null;
    let touched = false;
    let saveTimer = 0;
    let pushTimer = 0;
    const flush = async () => {
      clearTimeout(saveTimer);
      if (!unsaved || !inkId) return;
      const list = unsaved;
      unsaved = null;
      setSaved(await saveInkLocal(inkId, list));
    };
    const flushAll = () => {
      clearTimeout(pushTimer);
      void flush().then(() => {
        if (touched && inkId) void pushInk(inkId);
      });
    };
    const onHide = () => document.visibilityState === "hidden" && flushAll();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushAll);

    void (async () => {
      try {
        const [loaded, strokes] = await Promise.all([
          loadDoc(doc, ctl.signal),
          inkId ? loadInk(inkId) : [],
        ]);
        if (ctl.signal.aborted || !host.current) {
          void loaded.pdf.loadingTask.destroy();
          return;
        }
        engine.current = new ViewerEngine(
          host.current,
          loaded,
          strokes,
          latest.current,
          { top: 8, bottom: 84 },
          {
            onState: setState,
            onStrokes: (list) => {
              touched = true;
              unsaved = list;
              onInk.current(list);
              clearTimeout(saveTimer);
              clearTimeout(pushTimer);
              saveTimer = window.setTimeout(() => void flush(), 300);
              pushTimer = window.setTimeout(flushAll, 2500);
            },
            onSelectionEnd: () => {},
            onTap: (at) => onTap.current(at),
          },
        );
        setPaper(loaded);
        if (!inkId) return;
        const remote = await pullInk(inkId);
        if (remote && !touched && !ctl.signal.aborted) engine.current?.replaceStrokes(remote);
      } catch {
        if (!ctl.signal.aborted && !engine.current) live.current.onFail();
      }
    })();
    return () => {
      ctl.abort();
      flushAll();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushAll);
      engine.current?.destroy();
      engine.current = null;
      setPaper(null);
    };
  }, [doc, inkId]);

  // Žluté políčko, křížky zadané klepnutím a odpovědi tiskacím.
  const { arch } = p;
  useEffect(() => {
    const eng = engine.current;
    if (!paper || !eng) return;
    const list: Parameters<ViewerEngine["setFields"]>[0] = [];
    for (const { item, rect: field } of fields.values()) {
      if (item.id === active) list.push({ rect: field, kind: "active" });
      const value = arch.a[item.id];
      if (!value || item.t === "rys") continue;
      if (isChoice(item)) {
        const box = !arch.w?.[item.id] && boxesOf(item, field).find((b) => b.value === value);
        if (box) list.push({ rect: box.rect, kind: "cross" });
      } else list.push({ rect: field, kind: "text", text: value });
    }
    eng.setFields(list);
  }, [paper, fields, active, arch]);

  // Arch se sám posune na žluté políčko.
  useEffect(() => {
    const field = active && fields.get(active)?.rect;
    if (field) engine.current?.reveal(grow(field));
  }, [active, fields]);

  const back = p.onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !copying && back();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [back, copying]);

  const type = (value: string) => {
    if (!current) return;
    const now = data.current;
    const s = { ...now.s };
    delete s[current.id];
    delete s[topOf(current.id)];
    const i = { ...now.i };
    // Vlastní text platí i místo psaní, které už v políčku je.
    if (now.w?.[current.id] && value.trim()) i[current.id] = now.w[current.id];
    else delete i[current.id];
    update({ ...now, a: { ...now.a, [current.id]: value }, s, i });
  };

  const check = () => {
    const eng = engine.current;
    const list = eng ? pendingCopies(fields, eng.getStrokes(), data.current) : [];
    if (list.length) setCopying(list);
    else p.onCheck();
  };
  const confirm = useCallback((texts: Record<string, string>) => {
    const now = data.current;
    const a = { ...now.a };
    const i = { ...now.i };
    for (const [id, text] of Object.entries(texts)) {
      a[id] = text.trim();
      if (a[id]) i[id] = now.w?.[id] ?? "";
      else delete i[id];
    }
    update({ ...now, a, i });
    setCopying(null);
    // Kontrola čte uložený arch, ten je po `onChange` už nový.
    setTimeout(() => live.current.onCheck());
  }, []);

  const filled = items.filter((i) => isStarted(arch, i.id)).length;
  const shown = current && (isChoice(current) ? topOf(current.id) : current.id);
  return (
    <div className="arch" role="dialog" aria-modal="true" aria-label="Záznamový arch">
      <header className="arch-top">
        <button type="button" className="btn arch-back" onClick={p.onBack}>
          <ChevronLeft size={20} />
          Zpět <span className="wide">{p.start ? `k úloze ${p.start}` : "k testu"}</span>
        </button>
        <span className="arch-count">
          {filled} z {items.length}
        </span>
        <button
          type="button"
          className="btn primary arch-check"
          disabled={filled === 0 || !paper}
          onClick={check}
        >
          Zkontrolovat <span className="wide">{p.only ? "úlohu" : "test"}</span>
        </button>
      </header>
      {!saved && (
        <p className="arch-alert" role="alert">
          Odpověď se nedaří uložit. V zařízení nejspíš došlo místo.
        </p>
      )}
      {current && shown && p.test && (
        <section className="peek-wrap" aria-label="Úloha z testu">
          <button
            type="button"
            className="peek-toggle"
            aria-expanded={peek}
            onClick={() => setPeek((v) => !v)}
          >
            Úloha {shown} v testu
            <ChevronDown size={18} />
          </button>
          {peek && <TaskPeek test={p.test} id={shown} />}
        </section>
      )}
      {current && isWritten(current) && (
        <label className="arch-type">
          <b>{current.id}</b>
          <input
            type="text"
            value={arch.a[current.id] ?? ""}
            placeholder={current.t === "slova" ? "Tiskacím, slova odděl čárkou" : "Tiskacím, nebo piš tužkou do archu"}
            aria-label={`Odpověď k úloze ${current.id}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onChange={(e) => type(e.target.value)}
          />
        </label>
      )}
      {current?.t === "rys" && (
        <p className="arch-tip">Stačí náčrt od ruky, nemusí sedět na milimetry.</p>
      )}
      <div className="arch-host">
        <div className="v-host" ref={host} data-tool={tool} />
        {!paper && (
          <p className="arch-loading" role="status">
            Načítám arch…
          </p>
        )}
        {paper && (
          <>
            <div className="toolbar glass" role="toolbar" aria-label="Nástroje archu">
              {TOOLS.map(({ tool: t, label, Icon }) => (
                <button
                  key={t}
                  type="button"
                  className="tool"
                  aria-label={label}
                  title={label}
                  aria-pressed={tool === t}
                  onClick={() => setTool(t)}
                >
                  <Icon size={22} />
                </button>
              ))}
              <span className="sep" />
              <button
                type="button"
                className="tool"
                aria-label="Vrátit zpět"
                disabled={!state?.canUndo}
                onClick={() => engine.current?.undo()}
              >
                <Undo2 size={21} />
              </button>
              <button
                type="button"
                className="tool"
                aria-label="Znovu"
                disabled={!state?.canRedo}
                onClick={() => engine.current?.redo()}
              >
                <Redo2 size={21} />
              </button>
            </div>
            <div className="arch-zoom glass" role="group" aria-label="Přiblížení archu">
              <button type="button" className="tool" aria-label="Oddálit" onClick={() => engine.current?.zoomBy(1 / 1.3)}>
                <Minus size={18} />
              </button>
              <button type="button" className="tool" aria-label="Přiblížit" onClick={() => engine.current?.zoomBy(1.3)}>
                <Plus size={18} />
              </button>
            </div>
          </>
        )}
      </div>
      {copying && paper && (
        <CopySheet
          subject={p.subject}
          doc={paper}
          list={copying}
          known={arch.a}
          onDone={confirm}
          onClose={() => setCopying(null)}
          onNeedKey={p.onNeedKey}
        />
      )}
    </div>
  );
};

/** Kolem políčka je vidět i číslo úlohy a písmena nad křížky. */
const grow = (r: Rect): Rect => ({ x: r.x, y: r.y - 60, w: r.w, h: r.h + 90 });
