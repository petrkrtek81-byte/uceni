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
import { capturePage, captureRegion, docBase64, hasAnswers, importPdf, loadDoc, type LoadedDoc, type Rect } from "../lib/pdf";
import { TEST_MAX, checkTest, markState, sumPoints, type TestResult } from "../lib/check";
import { AiError } from "../lib/aiCore";
import { activeKey, settingsStore, useSettings } from "../lib/settings";
import { readJson, writeJson } from "../lib/store";
import {
  addHelped,
  getHelped,
  isDone,
  loadInk,
  namespaceStore,
  pullInk,
  pushInk,
  saveInkLocal,
  saveResult,
  setDone,
  setHelped,
  setLastTest,
  useDoneMap,
  useHelped,
  useResults,
  userStore,
} from "../lib/testStore";
import { ViewerEngine, type EngineConfig, type EngineState, type Tool } from "./engine";
import { ExplainSheet } from "./ExplainSheet";
import { ResultsSheet, type CheckState } from "./ResultsSheet";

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

const DoneButton: React.FC<{
  test: CermatTest;
  resultLabel: string;
  /** Chybí, dokud test není načtený, a u klíče. */
  onResults?: () => void;
}> = ({ test, resultLabel, onResults }) => {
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
          {onResults && (
            <button
              type="button"
              className="btn popover-check"
              onClick={() => {
                setAsking(false);
                onResults();
              }}
            >
              {resultLabel}
            </button>
          )}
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
  /** Kolik rad patří k psaní, které se právě smazalo celé. */
  const cleared = useRef(0);

  const [selectionEl, setSelectionEl] = useState<HTMLElement | null>(null);
  const [footerEl, setFooterEl] = useState<HTMLElement | null>(null);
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
    cleared.current = 0;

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
            // Nový pokus: první tah po smazání všeho zruší i staré rady. Krok zpět ne.
            if (cleared.current && list.length > 0) {
              if (list.length === 1) setHelped(docId, getHelped(docId).slice(cleared.current));
              cleared.current = 0;
            }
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
        setFooterEl(eng.footerEl);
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
      setFooterEl(null);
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
    const [snippet, answerKey] = await Promise.all([
      captureRegion(loaded.current, explain, engine.current.getStrokes()),
      // Bez klíče (třeba offline) poradí AI i tak, jen se může spíš splést.
      !isKey && test.klic
        ? docBase64(test.klic, AbortSignal.timeout(15_000)).catch(() => null)
        : null,
    ]);
    return { ...snippet, answerKey };
  }, [explain, isKey, test]);

  // ------------------------------------------------------ kontrola testu
  const stored = useResults()[test.id]?.value ?? null;
  /** Výsledek, který se nevešel do úložiště, drží aspoň otevřená obrazovka. */
  const [fresh, setFresh] = useState<TestResult | null>(null);
  const result = fresh ?? stored;
  const helped = useHelped()[test.id]?.value.rects;
  useEffect(() => {
    if (readyDoc !== docId || isKey) return;
    engine.current?.setMarks(
      (helped ?? []).map((rect) => ({ rect, state: markState(rect, result) })),
    );
  }, [readyDoc, docId, isKey, helped, result]);
  /** Každý výběr se zapíše jednou, i když rada přichází po kouskách. */
  const noted = useRef<Rect | null>(null);
  const noteHelp = () => {
    if (isKey || !explain || noted.current === explain) return;
    noted.current = explain;
    addHelped(test.id, explain);
  };
  const [resultsOpen, setResultsOpen] = useState(false);
  const [check, setCheck] = useState<CheckState>({ phase: "idle" });
  const checking = useRef<AbortController | null>(null);

  // Kontrola patří k otevřenému testu a účtu; s nimi končí.
  useEffect(
    () => () => {
      checking.current?.abort();
      checking.current = null;
      setCheck({ phase: "idle" });
      setFresh(null);
      setResultsOpen(false);
    },
    [docId, namespace],
  );

  const runCheck = async () => {
    const eng = engine.current;
    const pdf = loaded.current;
    if (!eng || !pdf || checking.current) return;
    if (!activeKey(settingsStore.get())) {
      setCheck({ phase: "error", message: "Pro kontrolu je potřeba API klíč pro AI.", needsKey: true });
      return;
    }
    const strokes = eng.getStrokes();
    if (!hasAnswers(pdf, strokes)) {
      setCheck({ phase: "blank" });
      return;
    }
    const ctl = new AbortController();
    checking.current = ctl;
    setCheck({ phase: "running", checked: 0 });
    try {
      const res = await checkTest({
        test,
        title: fullTitle(test),
        doc: pdf,
        strokes,
        helped: getHelped(test.id),
        signal: ctl.signal,
        onProgress: (n) => !ctl.signal.aborted && setCheck({ phase: "running", checked: n }),
      });
      if (ctl.signal.aborted) return;
      setFresh(saveResult(test.id, res) ? null : res);
      setCheck({ phase: "idle" });
      setResultsOpen(true);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setCheck({
        phase: "error",
        message: err instanceof Error ? err.message : "Kontrola se nepovedla.",
        needsKey: err instanceof AiError && err.needsKey,
      });
    } finally {
      if (checking.current === ctl) checking.current = null;
    }
  };
  const aiKey = activeKey(settings);
  // Po doplnění klíče v Nastavení nabídne kontrolu místo chyby.
  useEffect(() => {
    if (!aiKey) return;
    setCheck((c) =>
      c.phase === "error" && c.needsKey
        ? { phase: "error", message: "Klíč je uložený, kontrola může začít.", needsKey: false }
        : c,
    );
  }, [aiKey]);

  /** Otevře výsledky; když ještě nejsou, rovnou spustí kontrolu. */
  const openResults = () => {
    setResultsOpen(true);
    if (result) setCheck((c) => (c.phase === "running" ? c : { phase: "idle" }));
    else void runCheck();
  };
  const pageImage = useCallback(
    async (n: number) => (loaded.current ? capturePage(loaded.current, n) : null),
    [],
  );
  const resultLabel =
    check.phase === "running"
      ? "Kontroluji test…"
      : result
        ? `Výsledek: ${sumPoints(result.items)} z ${TEST_MAX} bodů`
        : "Zkontrolovat celý test";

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
          <DoneButton
            test={test}
            resultLabel={resultLabel}
            onResults={!isKey && status === "ready" ? openResults : undefined}
          />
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

      {footerEl &&
        !isKey &&
        createPortal(
          <button type="button" className="btn primary" onClick={openResults}>
            {resultLabel}
          </button>,
          footerEl,
        )}
      {resultsOpen && (
        <ResultsSheet
          title={fullTitle(test)}
          subject={test.subject}
          state={check}
          result={result}
          unsaved={Boolean(fresh)}
          pageImage={pageImage}
          onCheck={() => void runCheck()}
          onClose={() => setResultsOpen(false)}
          onOpenSettings={onOpenSettings}
        />
      )}

      {selectionEl &&
        state.selection &&
        state.selection !== explain &&
        createPortal(
          <div className="sel-actions" data-ui>
            <button type="button" className="btn primary" onClick={() => setExplain(state.selection)}>
              {isKey ? "Vysvětlit" : "Poradit"}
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
              {isKey
                ? "Tažením označ, co chceš vysvětlit"
                : "Tažením označ, s čím chceš poradit. Do bodů se to pak nepočítá."}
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
                onClick={() => {
                  if (!isKey && engine.current?.getStrokes().length)
                    cleared.current = getHelped(test.id).length;
                  engine.current?.clearInk();
                }}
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
            aria-label={isKey ? "Označit, co vysvětlit" : "Označit, s čím poradit"}
            title={isKey ? "Označit, co vysvětlit" : "Označit, s čím poradit"}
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
          onHelped={noteHelp}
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
