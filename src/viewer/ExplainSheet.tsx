import React, { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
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
import type { Snippet } from "../lib/pdf";
import { hasAi, useSettings } from "../lib/settings";

interface Props {
  /** Připraví výřez až při otevření karty. */
  capture: () => Promise<Snippet & { answerKey: string | null }>;
  testTitle: string;
  isKey: boolean;
  /** Přišla rada k zadání; úloha se pak nepočítá do bodů. */
  onHelped: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const ExplainSheet: React.FC<Props> = ({
  capture,
  testTitle,
  isKey,
  onHelped,
  onClose,
  onOpenSettings,
}) => {
  const settings = useSettings();
  const { explainStyle } = settings;
  const aiReady = hasAi(settings);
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
        turns.current = [buildExplainTurn({ ...snip, testTitle, isKey, style: explainStyle })];
      }),
    [run, capture, testTitle, isKey, explainStyle],
  );

  // Nový výřez, doplněný klíč i změna stylu v Nastavení spustí vysvětlení znovu.
  useEffect(() => {
    if (aiReady) void start();
    return () => controller.current?.abort();
  }, [start, aiReady]);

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

  const missingKey = !aiReady;
  const ready = !busy && !error && Boolean(text);

  return (
    <section className="sheet glass" aria-label={isKey ? "Vysvětlení" : "Rada"} data-ui>
      <header className="sheet-head">
        <h2>{isKey ? "Vysvětlení" : "Rada"}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Zavřít">
          <X size={20} />
        </button>
      </header>

      <div className="sheet-body" ref={body} aria-live="polite" aria-busy={busy}>
        {missingKey ? (
          <p>
            Pro radu od AI je potřeba API klíč. V Nastavení se přihlas k účtu, který ho má
            uložený, nebo vlož vlastní. Je tam i návod, jak ho získat zdarma.
          </p>
        ) : error ? (
          <p>{error.message}</p>
        ) : text ? (
          <>
            <RichText text={text} />
            {!isKey && !busy && <p className="help">Úloha s radou se nepočítá do bodů.</p>}
          </>
        ) : (
          <div className="thinking">
            {preview && <img src={preview} alt="Označená část testu" />}
            <span>Čtu označenou část…</span>
          </div>
        )}
      </div>

      <footer className="sheet-foot">
        {missingKey || error?.needsKey ? (
          <button type="button" className="btn primary" onClick={onOpenSettings}>
            Otevřít Nastavení
          </button>
        ) : error ? (
          <button type="button" className="btn primary" onClick={retry}>
            Zkusit znovu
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
      </footer>
    </section>
  );
};
