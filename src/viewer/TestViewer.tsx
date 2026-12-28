import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  Eraser,
  Hand,
  Highlighter,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Settings as Gear,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { DoneCheck } from "../components/Icons";
import { TestStrip } from "../components/TestStrip";
import { findTest, fullTitle, type CermatTest } from "../lib/catalog";
import { INK_COLORS, PEN_SIZES, type InkColor, type InkStroke } from "../lib/ink";
import { captureRegion, importPdf, loadDoc, type LoadedDoc, type Rect } from "../lib/pdf";
import { useSettings } from "../lib/settings";
import { readJson, writeJson } from "../lib/store";
import {
  isDone,
  loadInk,
  namespaceStore,
  pullInk,
  pushInk,
  saveInkLocal,
  setDone,
  setLastTest,
  useDoneMap,
  userStore,
} from "../lib/testStore";
import { ViewerEngine, type EngineConfig, type EngineState, type Tool } from "./engine";
import { ExplainSheet } from "./ExplainSheet";

const PEN_KEY = "uceni_pen_v1";
const INITIAL: EngineState = {
  zoom: 100,
  canUndo: false,
  canRedo: false,
  selection: null,
  page: 1,
  penSeen: false,
};

const TOOLS: Array<{ tool: Tool; label: string; Icon: typeof Pencil }> = [
  { tool: "hand", label: "Posouvat", Icon: Hand },
  { tool: "pen", label: "Pero", Icon: Pencil },
  { tool: "marker", label: "Zvýrazňovač", Icon: Highlighter },
  { tool: "eraser", label: "Guma", Icon: Eraser },
];

const DoneButton: React.FC<{ test: CermatTest }> = ({ test }) => {
  const done = isDone(useDoneMap(), test.id);
  const [asking, setAsking] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!asking) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node))
        setAsking(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close);
    };
  }, [asking]);

  return (
    <div className="done-wrap" ref={root}>
      <button
        type="button"
        className={`done-btn glass ${done ? "is-done" : ""}`}
        aria-expanded={asking}
        onClick={() => setAsking((v) => !v)}
      >
        {done && <DoneCheck size={18} />}
        {done ? "Hotovo" : "Dokončit"}
      </button>
      {asking && (
        <div className="popover glass" role="dialog" aria-label="Stav testu">
          <p>{done ? "Zrušit označení Hotovo?" : "Máš celý test hotový?"}</p>
          <div className="popover-actions">
            <button type="button" className="btn" onClick={() => setAsking(false)}>
              Zpět
            </button>
            <button
              type="button"
              className={`btn ${done ? "danger" : "success"}`}
              autoFocus
              onClick={() => {
                setDone(test.id, !done);
                setAsking(false);
              }}
            >
              {done ? "Zrušit" : "Hotovo"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const TestViewer: React.FC<{ onOpenSettings: () => void }> = ({ onOpenSettings }) => {
  const { testId } = useParams();
  const [params, setParams] = useSearchParams();
  const test = findTest(testId);
  const isKey = params.get("list") === "klic" && Boolean(test?.klic);

  if (!test) {
    return (
      <div className="message">
        <p>Tenhle test v seznamu není.</p>
        <Link className="btn" to="/">
          Zpět na testy
        </Link>
      </div>
    );
  }
  return (
    <Viewer
      test={test}
      isKey={isKey}
      onToggleKey={(k) => setParams(k ? { list: "klic" } : {}, { replace: true })}
      onOpenSettings={onOpenSettings}
    />
  );
};

const Viewer: React.FC<{
  test: CermatTest;
  isKey: boolean;
  onToggleKey: (key: boolean) => void;
  onOpenSettings: () => void;
}> = ({ test, isKey, onToggleKey, onOpenSettings }) => {
  const navigate = useNavigate();
  const settings = useSettings();
  const namespace = namespaceStore.use();
  const user = userStore.use();

  const host = useRef<HTMLDivElement>(null);
  const topBar = useRef<HTMLDivElement>(null);
  const engine = useRef<ViewerEngine | null>(null);
  const loaded = useRef<LoadedDoc | null>(null);
  /** Kresba se změnila od načtení – pomalejší stažení z účtu ji nesmí přepsat. */
  const touched = useRef(false);

  const [selectionEl, setSelectionEl] = useState<HTMLElement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  /** Dokument, který je opravdu v prohlížeči (při přepnutí se liší od docId). */
  const [readyDoc, setReadyDoc] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [state, setState] = useState<EngineState>(INITIAL);
  const [explain, setExplain] = useState<Rect | null>(null);
  const [showPalette, setShowPalette] = useState(false);

  const [tool, setTool] = useState<Tool>("hand");
  const [pen, setPen] = useState<{ color: InkColor; marker: InkColor; size: number }>(() =>
    readJson(PEN_KEY, { color: "ink", marker: "yellow", size: PEN_SIZES[1] }),
  );

  const doc = isKey && test.klic ? test.klic : test.zadani;
  const docId = isKey ? `${test.id}--klic` : test.id;

  const config: EngineConfig = useMemo(
    () => ({
      tool,
      color: tool === "marker" ? pen.marker : pen.color,
      size: pen.size,
      finger: settings.finger,
      pressure: settings.pressure,
      paper: settings.paper,
    }),
    [tool, pen, settings.finger, settings.pressure, settings.paper],
  );
  const latest = useRef({ config, autoExplain: settings.autoExplain });
  latest.current = { config, autoExplain: settings.autoExplain };

  const insets = useCallback(
    () => ({
      top: (topBar.current?.offsetHeight ?? 100) + 8,
      bottom: (document.querySelector<HTMLElement>(".sheet")?.offsetHeight ?? 72) + 24,
    }),
    [],
  );

  useEffect(() => setLastTest(test.id), [test.id]);
  useEffect(() => {
    writeJson(PEN_KEY, pen);
  }, [pen]);
  useEffect(() => engine.current?.setConfig(config), [config]);

  useEffect(() => {
    const ctl = new AbortController();
    let saveTimer = 0;
    let pushTimer = 0;
    let unsaved: InkStroke[] | null = null;

    setStatus("loading");
    setState(INITIAL);
    setExplain(null);
    touched.current = false;

    const flush = async () => {
      clearTimeout(saveTimer);
      if (!unsaved) return;
      const list = unsaved;
      unsaved = null;
      setSaveFailed(!(await saveInkLocal(docId, list)));
    };
    const flushAll = () => {
      clearTimeout(pushTimer);
      void flush().then(() => {
        if (touched.current) void pushInk(docId);
      });
    };
    const onHide = () => document.visibilityState === "hidden" && flushAll();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushAll);

    void (async () => {
      try {
        const [pdf, strokes] = await Promise.all([loadDoc(doc, ctl.signal), loadInk(docId)]);
        if (ctl.signal.aborted || !host.current) {
          void pdf.pdf.loadingTask.destroy();
          return;
        }
        loaded.current = pdf;
        const eng = new ViewerEngine(host.current, pdf, strokes, latest.current.config, insets(), {
          onState: setState,
          onStrokes: (list) => {
            touched.current = true;
            unsaved = list;
            setShowPalette(false);
            clearTimeout(saveTimer);
            clearTimeout(pushTimer);
            saveTimer = window.setTimeout(() => void flush(), 300);
            pushTimer = window.setTimeout(flushAll, 2500);
          },
          onSelectionEnd: (rect) => {
            if (latest.current.autoExplain) setExplain(rect);
          },
        });
        engine.current = eng;
        setSelectionEl(eng.selectionEl);
        setStatus("ready");
        setReadyDoc(docId);
      } catch {
        if (!ctl.signal.aborted) setStatus("error");
      }
    })();

    return () => {
      ctl.abort();
      flushAll();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushAll);
      engine.current?.destroy();
      engine.current = null;
      loaded.current = null;
      setSelectionEl(null);
      setReadyDoc(null);
    };
    // `namespace`: po přihlášení se načtou kresby daného účtu
  }, [doc, docId, attempt, namespace, insets]);

  useEffect(() => {
    if (readyDoc !== docId || !user) return;
    let stale = false;
    void pullInk(docId).then((remote) => {
      if (remote && !stale && !touched.current) engine.current?.replaceStrokes(remote);
    });
    return () => {
      stale = true;
    };
  }, [readyDoc, user, docId]);

  useLayoutEffect(() => {
    if (!topBar.current) return;
    const ro = new ResizeObserver(() => engine.current?.setInsets(insets()));
    ro.observe(topBar.current);
    return () => ro.disconnect();
  }, [insets]);

  // Karta s vysvětlením zakryje spodek: posuň test tak, ať je označená část vidět.
  useLayoutEffect(() => {
    const eng = engine.current;
    if (!eng) return;
    eng.setInsets(insets());
    if (explain) eng.reveal(explain);
  }, [explain, insets]);

  const pickTool = (next: Tool) => {
    const ink = next === "pen" || next === "marker";
    setShowPalette(ink && (next === tool ? !showPalette : showPalette));
    setTool(next);
    if (next !== "select" && !explain) engine.current?.clearSelection();
  };

  const closeExplain = () => {
    setExplain(null);
    engine.current?.clearSelection();
  };

  const capture = useCallback(async () => {
    if (!explain || !loaded.current || !engine.current) throw new Error("Test ještě není načtený.");
    return captureRegion(loaded.current, explain, engine.current.getStrokes());
  }, [explain]);

  const inkTool = tool === "pen" || tool === "marker";
  const activeColor = tool === "marker" ? pen.marker : pen.color;

  return (
    <div className="viewer">
      <div
        className="v-host"
        ref={host}
        data-tool={tool}
        role="application"
        aria-label={`${fullTitle(test)}${isKey ? ", klíč" : ""}`}
      />

      <div className="v-top" ref={topBar}>
        <div className="v-bar">
          <button type="button" className="circle glass" onClick={() => navigate("/")} aria-label="Zpět na testy">
            <ChevronLeft size={24} />
          </button>
          {test.klic && (
            <div className="segmented glass" role="group" aria-label="Co zobrazit">
              <button type="button" aria-pressed={!isKey} onClick={() => onToggleKey(false)}>
                Zadání
              </button>
              <button type="button" aria-pressed={isKey} onClick={() => onToggleKey(true)}>
                Klíč
              </button>
            </div>
          )}
          <div className="v-title">{fullTitle(test)}</div>
          <DoneButton test={test} />
          <button type="button" className="circle glass" onClick={onOpenSettings} aria-label="Nastavení">
            <Gear size={21} />
          </button>
        </div>
        <TestStrip activeId={test.id} />
      </div>

      {status === "loading" && (
        <div className="message" role="status">
          <span className="spinner" />
          <p>Otevírám test…</p>
        </div>
      )}
      {status === "error" && <MissingPdf doc={doc} onRetry={() => setAttempt((n) => n + 1)} />}

      {selectionEl &&
        state.selection &&
        state.selection !== explain &&
        createPortal(
          <div className="sel-actions" data-ui>
            <button type="button" className="btn primary" onClick={() => setExplain(state.selection)}>
              Vysvětlit
            </button>
            <button
              type="button"
              className="icon-btn solid"
              onClick={() => engine.current?.clearSelection()}
              aria-label="Zrušit výběr"
            >
              <X size={18} />
            </button>
          </div>,
          selectionEl,
        )}

      {status === "ready" && !explain && (
        <>
          {tool === "select" && !state.selection && (
            <div className="hint glass" role="status">
              Tažením označ, co chceš vysvětlit
            </div>
          )}
          {saveFailed && (
            <div className="hint glass" role="alert">
              Psaní se nedaří uložit. V zařízení nejspíš došlo místo.
            </div>
          )}

          {showPalette && inkTool && (
            <div className="palette glass">
              {(Object.keys(INK_COLORS) as InkColor[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  className="swatch"
                  aria-label={INK_COLORS[c].label}
                  aria-pressed={activeColor === c}
                  style={{ "--c": INK_COLORS[c][settings.paper] } as React.CSSProperties}
                  onClick={() => setPen({ ...pen, [tool === "marker" ? "marker" : "color"]: c })}
                />
              ))}
              <span className="sep" />
              {PEN_SIZES.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  className="nib"
                  aria-label={["Tenká stopa", "Střední stopa", "Silná stopa"][i]}
                  aria-pressed={pen.size === s}
                  onClick={() => setPen({ ...pen, size: s })}
                >
                  <i style={{ width: 5 + i * 5, height: 5 + i * 5 }} />
                </button>
              ))}
              <span className="sep" />
              <button
                type="button"
                className="tool"
                aria-label="Smazat všechno psaní v tomto testu"
                title="Smazat všechno psaní (jde vrátit zpět)"
                onClick={() => engine.current?.clearInk()}
              >
                <Trash2 size={20} />
              </button>
            </div>
          )}

          <div className="toolbar glass" role="toolbar" aria-label="Nástroje">
            {TOOLS.map(({ tool: t, label, Icon }) => (
              <button
                key={t}
                type="button"
                className="tool"
                aria-label={label}
                title={label}
                aria-pressed={tool === t}
                onClick={() => pickTool(t)}
              >
                <Icon size={22} />
              </button>
            ))}
            <span className="sep" />
            <button
              type="button"
              className="tool"
              aria-label="Vrátit zpět"
              title="Vrátit zpět"
              disabled={!state.canUndo}
              onClick={() => engine.current?.undo()}
            >
              <Undo2 size={21} />
            </button>
            <button
              type="button"
              className="tool"
              aria-label="Znovu"
              title="Znovu"
              disabled={!state.canRedo}
              onClick={() => engine.current?.redo()}
            >
              <Redo2 size={21} />
            </button>
          </div>

          <div className="zoom glass" role="group" aria-label="Přiblížení testu">
            <button type="button" aria-label="Přiblížit" onClick={() => engine.current?.zoomBy(1.3)}>
              <Plus size={18} />
            </button>
            <button
              type="button"
              className="zoom-value"
              aria-label={`Přiblížení ${state.zoom} %, zpět na 100 %`}
              onClick={() => engine.current?.zoomReset()}
            >
              {state.zoom} %
            </button>
            <button type="button" aria-label="Oddálit" onClick={() => engine.current?.zoomBy(1 / 1.3)}>
              <Minus size={18} />
            </button>
          </div>

          <button
            type="button"
            className="circle big glass explain-btn"
            aria-label="Označit část testu k vysvětlení"
            title="Označit část k vysvětlení"
            aria-pressed={tool === "select"}
            onClick={() => pickTool(tool === "select" ? "hand" : "select")}
          >
            <SquareDashedMousePointer size={25} />
          </button>
        </>
      )}

      {explain && (
        <ExplainSheet
          capture={capture}
          testTitle={fullTitle(test)}
          isKey={isKey}
          onClose={closeExplain}
          onOpenSettings={onOpenSettings}
        />
      )}
    </div>
  );
};

const MissingPdf: React.FC<{
  doc: CermatTest["zadani"];
  onRetry: () => void;
}> = ({ doc, onRetry }) => {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="message">
      <h2>Test se nepodařilo otevřít</h2>
      <p>
        Zkontroluj internet a zkus to znovu. Můžeš si ho také stáhnout z webu CERMATu a vložit sem,
        zůstane uložený v zařízení.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="message-actions">
        <button type="button" className="btn primary" onClick={onRetry}>
          Zkusit znovu
        </button>
        <a className="btn" href={doc.sourceUrl} target="_blank" rel="noreferrer">
          Stáhnout z CERMATu
        </a>
        <label className="btn">
          Vložit PDF
          <input
            type="file"
            accept="application/pdf"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                await importPdf(doc, file);
                onRetry();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Soubor nejde použít.");
              }
            }}
          />
        </label>
      </div>
    </div>
  );
};
