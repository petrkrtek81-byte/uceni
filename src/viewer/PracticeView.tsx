import React, { useCallback, useEffect, useRef, useState } from "react";
import { DoneCheck } from "../components/Icons";
import { RichText } from "../components/MathText";
import {
  checkPractice,
  makePractice,
  type CheckedItem,
  type Practice,
  type Verdict,
} from "../lib/check";
import type { Subject } from "../types";
import { SketchView } from "./SketchView";

/** Nová úloha na stejný princip: zadání, odpověď, kontrola a vysvětlení. */
export const PracticeView: React.FC<{
  item: CheckedItem;
  subject: Subject;
  /** Strana testu s původní úlohou, bez vlastního psaní. */
  pageImage: (page: number) => Promise<string | null>;
}> = ({ item, subject, pageImage }) => {
  const [task, setTask] = useState<Practice | null>(null);
  const [answer, setAnswer] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<string[]>([]);
  const controller = useRef<AbortController | null>(null);

  const attempt = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    controller.current?.abort();
    const ctl = new AbortController();
    controller.current = ctl;
    setError(null);
    try {
      await work(ctl.signal);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Nepovedlo se to. Zkus to znovu.");
    }
  }, []);

  const next = useCallback(() => {
    setTask(null);
    setAnswer("");
    setVerdict(null);
    setChecking(false);
    void attempt(async (signal) => {
      const image = await pageImage(item.page);
      const made = await makePractice(item, subject, image, previous.current, signal);
      if (signal.aborted) return;
      previous.current = [...previous.current, made.zadani].slice(-4);
      setTask(made);
    });
  }, [attempt, item, subject, pageImage]);

  useEffect(() => {
    next();
    return () => controller.current?.abort();
  }, [next]);

  const submit = (value: string) => {
    if (!task || !value.trim() || checking) return;
    setAnswer(value);
    setChecking(true);
    void attempt(async (signal) => {
      const v = await checkPractice(task, value.trim(), signal);
      if (!signal.aborted) setVerdict(v);
    }).finally(() => setChecking(false));
  };

  if (!task) {
    return error ? (
      <div className="check-note">
        <p role="alert">{error}</p>
        <button type="button" className="btn primary" onClick={next}>
          Zkusit znovu
        </button>
      </div>
    ) : (
      <div className="check-note" role="status">
        <span className="spinner" />
        <p>Vymýšlím podobnou úlohu…</p>
      </div>
    );
  }

  return (
    <div className="practice">
      <RichText text={task.zadani} />
      {task.nacrt && <SketchView sketch={task.nacrt} />}

      {task.moznosti.length > 0 ? (
        <div className="options" role="group" aria-label="Možnosti">
          {task.moznosti.map((o) => (
            <button
              key={o}
              type="button"
              className="option"
              disabled={Boolean(verdict)}
              data-state={
                verdict && o === task.spravna ? "right" : verdict && o === answer ? "wrong" : undefined
              }
              onClick={() => submit(o)}
            >
              <RichText text={o} />
            </button>
          ))}
        </div>
      ) : (
        !verdict && (
          <form
            className="answer"
            onSubmit={(e) => {
              e.preventDefault();
              submit(answer);
            }}
          >
            <label htmlFor="practice-answer">Tvoje odpověď</label>
            <input
              id="practice-answer"
              value={answer}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setAnswer(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={!answer.trim() || checking}>
              {checking ? "Kontroluji…" : "Zkontrolovat"}
            </button>
          </form>
        )
      )}
      {error && <p role="alert">{error}</p>}

      {verdict && (
        <div className="verdict" aria-live="polite">
          <h3 className={verdict.ok ? "ok" : "bad"}>
            {verdict.ok && <DoneCheck size={22} />}
            {verdict.ok ? "Správně" : "Tohle není ono"}
          </h3>
          {!verdict.ok && task.moznosti.length === 0 && <RichText text={`Tvoje odpověď: ${answer}`} />}
          {verdict.text && <RichText text={verdict.text} />}
          {!verdict.ok && <RichText text={`**Správně je:** ${task.spravna}`} />}
          <h4>Jak na to</h4>
          <RichText text={task.postup} />
          <button type="button" className="btn primary" onClick={next}>
            Další podobná úloha
          </button>
        </div>
      )}
    </div>
  );
};
