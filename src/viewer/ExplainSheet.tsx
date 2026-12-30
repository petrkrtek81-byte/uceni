import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, RotateCcw, X } from "lucide-react";
import { RichText } from "../components/MathText";
import {
  buildExplainTurn,
  buildLevelTurn,
  explainSystem,
  generate,
  visibleReply,
  type ExplainLevel,
} from "../lib/gemini";
import { AiError, type ChatTurn } from "../lib/aiCore";
import { noteTime } from "../lib/eta";
import type { FoundHint } from "../lib/hints";
import type { Snippet } from "../lib/pdf";
import { hasAi, useSettings } from "../lib/settings";
import { Steps } from "./Steps";
import { Waiting } from "./Waiting";

interface Props {
  /** Hotové rady k označeným úlohám; u klíče a neznámého místa nejsou. */
  found: FoundHint[];
  /** V označené části je něco napsané, je tedy co rozebírat. */
  hasInk: boolean;
  /** Zkontrolovaná odpověď ze záznamového archu, u které se hledá chyba. */
  archAnswer?: string;
  /** Připraví výřez až při otevření karty. */
  capture: () => Promise<Snippet & { answerKey: string | null; archImage: string | null }>;
  testTitle: string;
  isKey: boolean;
  /** Přišla rada k zadání; úloha se pak nepočítá do bodů. */
  onHelped: () => void;
  onClose: () => void;
  /** Chybí klíč pro AI. */
  onNeedKey: () => void;
}

export const ExplainSheet: React.FC<Props> = ({
  found,
  hasInk,
  archAnswer,
  capture,
  testTitle,
  isKey,
  onHelped,
  onClose,
  onNeedKey,
}) => {
  const settings = useSettings();
  const { explainStyle } = settings;
  const aiReady = hasAi(settings);
  /** Rozbor od AI se spouští až na klepnutí; klíč správných řešení vysvětluje AI hned. */
  const [wantAi, setWantAi] = useState(isKey || archAnswer !== undefined);
  const showAi = wantAi && aiReady;
  const [startedAt, setStartedAt] = useState(0);
  const [picked, setPicked] = useState(0);
  const [opened, setOpened] = useState(1);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; needsKey: boolean } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  /** Celá dosavadní konverzace; poslední tah je vždy otázka, na kterou se čeká. */
  const turns = useRef<ChatTurn[]>([]);
  const answer = useRef("");
  const controller = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const helped = useRef(onHelped);
  helped.current = onHelped;

  const run = useCallback(
    async (prepare: () => Promise<void> | void) => {
      controller.current?.abort();
      const ctl = new AbortController();
      controller.current = ctl;
      const started = Date.now();
      setStartedAt(started);
      setBusy(true);
      setError(null);
      setText("");
      body.current?.scrollTo({ top: 0 });
      try {
        await prepare();
        if (ctl.signal.aborted) return;
        const res = await generate(
          turns.current,
          (t) => {
            if (ctl.signal.aborted) return;
            const shown = visibleReply(t);
            setText(shown);
            if (shown) helped.current();
          },
          ctl.signal,
          { system: explainSystem(isKey) },
        );
        if (ctl.signal.aborted) return;
        noteTime("rada", started);
        answer.current = res.text;
        const shown = visibleReply(res.text);
        if (!shown) throw new Error("Odpověď přišla neúplná. Zkus to znovu.");
        setText(shown);
      } catch (err) {
        if (ctl.signal.aborted) return;
        setError({
          message: err instanceof Error ? err.message : "Vysvětlení se nepovedlo načíst.",
          needsKey: err instanceof AiError && err.needsKey,
        });
      } finally {
        if (!ctl.signal.aborted) setBusy(false);
      }
    },
    [isKey],
  );

  const start = useCallback(
    () =>
      run(async () => {
        answer.current = "";
        const snip = await capture();
        setPreview(`data:${snip.mimeType};base64,${snip.imageBase64}`);
        turns.current = [buildExplainTurn({ ...snip, testTitle, isKey, archAnswer, style: explainStyle })];
      }),
    [run, capture, testTitle, isKey, archAnswer, explainStyle],
  );

  // Doplněný klíč i změna stylu v Nastavení spustí AI znovu.
  useEffect(() => {
    if (showAi) void start();
    return () => controller.current?.abort();
  }, [start, showAi]);

  // Nově načtené rady nebo jiná úloha začínají první radou.
  useEffect(() => {
    setPicked(0);
    setOpened(1);
    body.current?.scrollTo({ top: 0 });
    if (found.length > 0) helped.current();
  }, [found]);

  const [solved, setSolved] = useState(false);
  useEffect(() => setSolved(false), [found, picked]);

  const askAi = () => {
    setWantAi(true);
    if (!aiReady) onNeedKey();
  };

  const follow = (level: ExplainLevel) =>
    run(() => {
      turns.current = [
        ...turns.current,
        { role: "model", parts: [{ text: answer.current }] },
        buildLevelTurn(level, isKey),
      ];
    });

  // Zopakuje poslední otázku; když se nepovedl ani výřez, začne od začátku.
  const retry = () => (turns.current.length ? run(() => {}) : start());

  const ready = !busy && !error && Boolean(text);
  const hint = found[picked];
  const title = isKey ? "Vysvětlení" : showAi ? "Rozbor od AI" : hint ? `Rada k úloze ${hint.id}` : "Rada";
  const askLabel = isKey ? "Vysvětlit s AI" : hasInk || archAnswer !== undefined ? "Rozebrat, co mám špatně" : "Poradit víc s AI";

  return (
    <section className="sheet glass" aria-label={title} data-ui>
      <header className="sheet-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Zavřít">
          <X size={20} />
        </button>
      </header>

      {!showAi && found.length > 1 && (
        <div className="hint-tabs" role="group" aria-label="Která úloha">
          {found.map((f, i) => (
            <button
              key={f.id + i}
              type="button"
              aria-pressed={i === picked}
              onClick={() => {
                setPicked(i);
                setOpened(1);
              }}
            >
              {f.id}
            </button>
          ))}
        </div>
      )}

      <div className="sheet-body" ref={body} aria-live="polite" aria-busy={showAi && busy}>
        {!showAi ? (
          hint ? (
            <>
              <div className="hint-list">
                {hint.hints.slice(0, opened).map((h) => (
                  <p key={h}>{h}</p>
                ))}
              </div>
              {solved && <Steps list={hint.steps} />}
              <p className="help">Úloha s radou se nepočítá do bodů.</p>
            </>
          ) : (
            <p>
              {isKey
                ? "Klíč vysvětluje AI a ta potřebuje API klíč. V Nastavení je návod, jak ho získat."
                : "Tady žádnou úlohu nevidím. Označ ji i s jejím číslem, nebo si nech poradit od AI."}
            </p>
          )
        ) : error ? (
          <p>{error.message}</p>
        ) : text ? (
          <>
            <RichText text={text} />
            {!isKey && !busy && <p className="help">Úloha s radou se nepočítá do bodů.</p>}
          </>
        ) : (
          <div className="thinking">
            <Waiting key={startedAt} kind="rada" startedAt={startedAt}>
              Čtu označenou část…
            </Waiting>
            {preview && <img src={preview} alt="Označená část testu" />}
          </div>
        )}
      </div>

      <footer className="sheet-foot">
        {!showAi ? (
          <>
            {hint && opened < hint.hints.length && (
              <button type="button" className="btn" onClick={() => setOpened(opened + 1)}>
                Další rada
              </button>
            )}
            {hint && hint.steps.length > 0 && opened >= hint.hints.length && !solved && (
              <button type="button" className="btn" onClick={() => setSolved(true)}>
                Ukaž celý postup
              </button>
            )}
            <button type="button" className="btn primary" onClick={askAi}>
              {askLabel}
            </button>
          </>
        ) : (
          <>
            {found.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setWantAi(false)}
                aria-label="Zpět na radu"
                title="Zpět na radu"
              >
                <ChevronLeft size={22} />
              </button>
            )}
            {error ? (
              <button
                type="button"
                className="btn primary"
                onClick={error.needsKey ? onNeedKey : retry}
              >
                {error.needsKey ? "Opravit klíč" : "Zkusit znovu"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={!ready}
                  onClick={() => follow("simpler")}
                >
                  Ještě jednodušeji
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!ready}
                  onClick={() => follow("deeper")}
                >
                  {isKey ? "Podrobněji" : "Víc napovědět"}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={!ready}
                  onClick={retry}
                  aria-label="Zkusit jinak"
                  title="Zkusit jinak"
                >
                  <RotateCcw size={18} />
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </section>
  );
};
