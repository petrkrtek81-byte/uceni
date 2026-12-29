import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, X } from "lucide-react";
import { DoneCheck } from "../components/Icons";
import { RichText } from "../components/MathText";
import {
  TEST_MAX,
  isJudged,
  sumMax,
  sumPoints,
  topicScores,
  type CheckedItem,
  type TestResult,
  type TopicScore,
} from "../lib/check";
import type { Subject } from "../types";
import { PracticeView } from "./PracticeView";

export type CheckState =
  | { phase: "idle" }
  | { phase: "running"; checked: number }
  | { phase: "error"; message: string; needsKey: boolean }
  | { phase: "blank" };

export const bodu = (n: number) => (n === 1 ? "bod" : n >= 2 && n <= 4 ? "body" : "bodů");

const Topics: React.FC<{ title: string; list: TopicScore[]; tone: "ok" | "bad" }> = ({
  title,
  list,
  tone,
}) =>
  list.length > 0 && (
    <section>
      <h3>{title}</h3>
      <ul className="group topics">
        {list.map((t) => (
          <li key={t.topic}>
            <span>{t.topic}</span>
            <span className="topic-points">
              {t.points} z {t.max}
            </span>
            <i className={tone} style={{ "--part": t.points / t.max } as React.CSSProperties} />
          </li>
        ))}
      </ul>
    </section>
  );

const ItemCard: React.FC<{ item: CheckedItem; onPractice: () => void }> = ({
  item,
  onPractice,
}) => (
  <article className="group pad item-card">
    <header>
      <h4>Úloha {item.id}</h4>
      <span className={item.helped ? (item.status === "correct" ? "good" : "bad") : undefined}>
        {item.helped
          ? item.status === "correct"
            ? "dobře"
            : "špatně"
          : item.status === "unclear"
            ? `neposouzeno, max. ${item.max} ${bodu(item.max)}`
            : `${item.estimate ? "asi " : ""}${item.points} z ${item.max} ${item.max === 1 ? "bodu" : "bodů"}`}
      </span>
    </header>
    {item.answer && <RichText text={`**Tvoje odpověď:** ${item.answer}`} />}
    {item.correct && item.status !== "correct" && (
      <RichText text={`**Správně:** ${item.correct}`} />
    )}
    {item.why && <RichText text={item.why} />}
    <button type="button" className="btn" onClick={onPractice}>
      Vyzkoušet podobnou úlohu
    </button>
  </article>
);

interface Props {
  title: string;
  subject: Subject;
  state: CheckState;
  result: TestResult | null;
  /** Výsledek se nevešel do úložiště a po zavření aplikace zmizí. */
  unsaved: boolean;
  pageImage: (page: number) => Promise<string | null>;
  onCheck: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const ResultsSheet: React.FC<Props> = (p) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const [practice, setPractice] = useState<CheckedItem | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // Návrat z procvičování skončí u stejné úlohy, odkud se odešlo.
  useEffect(() => {
    body.current?.scrollTo({ top: practice ? 0 : scrolled.current });
  }, [practice]);

  const openPractice = (item: CheckedItem) => {
    scrolled.current = body.current?.scrollTop ?? 0;
    setPractice(item);
  };

  const content = () => {
    if (p.state.phase === "running") {
      return (
        <div className="check-note" role="status">
          <span className="spinner" />
          <p>
            {p.state.checked > 0
              ? `Zkontrolováno úloh: ${p.state.checked}`
              : "Čtu test a porovnávám ho s klíčem…"}
          </p>
          <p className="help">Může to trvat i pár minut. Okno klidně zavři, kontrola běží dál.</p>
        </div>
      );
    }
    if (p.state.phase === "blank") {
      return (
        <div className="check-note">
          <p>
            V testu zatím není nic napsané. Napiš odpovědi tužkou přímo k úlohám a pak ho
            zkontroluj.
          </p>
        </div>
      );
    }
    if (p.state.phase === "error") {
      return (
        <div className="check-note">
          <p role="alert">{p.state.message}</p>
          <button
            type="button"
            className="btn primary"
            onClick={p.state.needsKey ? p.onOpenSettings : p.onCheck}
          >
            {p.state.needsKey ? "Otevřít Nastavení" : "Spustit kontrolu"}
          </button>
        </div>
      );
    }
    return p.result && <Report {...p} result={p.result} onPractice={openPractice} />;
  };

  return (
    <dialog
      ref={dialog}
      className="settings glass"
      aria-labelledby="results-title"
      onClose={p.onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <div className="settings-inner">
        <header className="sheet-head">
          {practice ? (
            <button type="button" className="btn back" onClick={() => setPractice(null)}>
              <ChevronLeft size={20} />
              Výsledky
            </button>
          ) : null}
          <h2 id="results-title">{practice ? "Podobná úloha" : "Vyhodnocení testu"}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={() => dialog.current?.close()}
            aria-label="Zavřít vyhodnocení"
          >
            <X size={20} />
          </button>
        </header>
        <div className="settings-body" ref={body}>
          {practice ? (
            <PracticeView item={practice} subject={p.subject} pageImage={p.pageImage} />
          ) : (
            content()
          )}
        </div>
      </div>
    </dialog>
  );
};

const Report: React.FC<Props & { result: TestResult; onPractice: (it: CheckedItem) => void }> = ({
  title,
  result,
  unsaved,
  onCheck,
  onPractice,
}) => {
  const { items } = result;
  const of = (...s: Array<CheckedItem["status"]>) =>
    items.filter((it) => s.includes(it.status) && !(it.helped && isJudged(it)));
  const helped = items.filter((it) => it.helped && isJudged(it));
  const mistakes = of("wrong", "partial");
  const unclear = of("unclear");
  const empty = of("empty");
  const correct = of("correct");
  const { strong, weak } = topicScores(items);
  const estimated = items.some((it) => it.estimate);

  const ids = (list: CheckedItem[]) => list.map((it) => it.id).join(", ");
  const points = (list: CheckedItem[]) => `${sumMax(list)} ${bodu(sumMax(list))}`;

  return (
    <div className="report">
      <div className="score">
        <strong>{sumPoints(items)}</strong>
        <span>z {TEST_MAX} bodů</span>
      </div>
      <p className="score-sub">
        {title}, {new Date(result.checkedAt).toLocaleDateString("cs-CZ")}
      </p>
      <RichText text={result.summary} />
      {(helped.length > 0 ||
        empty.length > 0 ||
        unclear.length > 0 ||
        estimated ||
        sumMax(items) !== TEST_MAX) && (
        <ul className="score-notes">
          {helped.length > 0 && (
            <li>
              S radou od AI: {ids(helped)} (za {points(helped)}, nepočítají se)
            </li>
          )}
          {empty.length > 0 && (
            <li>
              Nevyplněné: {ids(empty)} (za {points(empty)})
            </li>
          )}
          {unclear.length > 0 && (
            <li>
              Nešlo posoudit: {ids(unclear)} (za {points(unclear)}, nejsou započtené)
            </li>
          )}
          {estimated && <li>Body s „asi“ jsou odhad, hlavně u rýsování a postupů.</li>}
          {sumMax(items) !== TEST_MAX && (
            <li>Kontrola nenašla přesně všechny úlohy, ber celkový součet orientačně.</li>
          )}
        </ul>
      )}
      {unsaved && (
        <p role="alert">Výsledek se nepodařilo uložit. V zařízení nejspíš došlo místo.</p>
      )}

      <Topics title="Co ti jde" list={strong} tone="ok" />
      <Topics title="Co procvičit" list={weak} tone="bad" />

      {mistakes.length > 0 && (
        <section>
          <h3>Kde se ztratily body</h3>
          {mistakes.map((it) => (
            <ItemCard key={it.id} item={it} onPractice={() => onPractice(it)} />
          ))}
        </section>
      )}
      {helped.length > 0 && (
        <section>
          <h3>S radou od AI</h3>
          {helped.map((it) => (
            <ItemCard key={it.id} item={it} onPractice={() => onPractice(it)} />
          ))}
        </section>
      )}
      {unclear.length > 0 && (
        <section>
          <h3>Nešlo posoudit</h3>
          {unclear.map((it) => (
            <ItemCard key={it.id} item={it} onPractice={() => onPractice(it)} />
          ))}
        </section>
      )}
      {correct.length > 0 && (
        <section>
          <h3>Správně</h3>
          <p className="group pad all-right">
            <DoneCheck size={20} />
            <span>{ids(correct)}</span>
          </p>
        </section>
      )}

      <button type="button" className="btn again" onClick={onCheck}>
        Zkontrolovat znovu
      </button>
      <p className="help">
        Kontroluje AI zvolená v Nastavení podle oficiálního klíče CERMATu a může se splést, hlavně
        u nečitelného písma. Strany testu i s psaním se jí při kontrole posílají.
      </p>
    </div>
  );
};
