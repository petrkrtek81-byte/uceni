import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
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
import type { TestDoc } from "../lib/catalog";
import type { KeyItem } from "../lib/arch";
import type { Solution } from "../lib/hints";
import { Steps } from "./Steps";
import { KeyCrop } from "./KeyCrop";
import { Waiting } from "./Waiting";

export type CheckState =
  | { phase: "idle" }
  | { phase: "running"; checked: number; startedAt: number }
  | { phase: "error"; message: string; needsKey: boolean }
  | { phase: "blank" }
  /** V archu ještě nic není; nabídne arch, nebo kontrolu psaní s AI. */
  | { phase: "choose" };

/** Co jde dělat s jednou zkontrolovanou úlohou. */
export interface TaskActions {
  hints: (id: string) => string[];
  steps: (id: string) => Solution[];
  keyDoc: TestDoc | null;
  keyPlace: (id: string) => KeyItem["k"];
  /** Vlastní psaní z archu, aby šlo porovnat s klíčem. */
  ownInk: (id: string) => Promise<HTMLCanvasElement | null>;
  /** Člověk si odpověď posoudil sám; null posouzení zruší. */
  onClaim: (id: string, points: number | null) => void;
  isClaimed: (id: string) => boolean;
  /** Chybí, když je tohle už náhradní úloha. */
  onSimilar?: (id: string) => void;
  onShowMistake: (item: CheckedItem) => void;
}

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

const Claim: React.FC<{ item: CheckedItem; actions: TaskActions }> = ({ item, actions }) => {
  const claimed = actions.isClaimed(item.id);
  if (claimed) {
    return (
      <button type="button" className="btn" onClick={() => actions.onClaim(item.id, null)}>
        Změnit posouzení
      </button>
    );
  }
  if (item.status !== "unclear") {
    return (
      <button type="button" className="btn" onClick={() => actions.onClaim(item.id, item.max)}>
        Je to totéž, uznat
      </button>
    );
  }
  if (item.max === 1) {
    return (
      <>
        <button type="button" className="btn" onClick={() => actions.onClaim(item.id, 1)}>
          Mám to dobře
        </button>
        <button type="button" className="btn" onClick={() => actions.onClaim(item.id, 0)}>
          Mám to špatně
        </button>
      </>
    );
  }
  return (
    <div className="claim-points" role="group" aria-label="Kolik bodů si dáš podle klíče">
      <span>Body:</span>
      {Array.from({ length: item.max + 1 }, (_, n) => (
        <button key={n} type="button" className="btn" onClick={() => actions.onClaim(item.id, n)}>
          {n}
        </button>
      ))}
    </div>
  );
};

const OwnInk: React.FC<{ id: string; load: TaskActions["ownInk"] }> = ({ id, load }) => {
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const get = useRef(load);
  useEffect(() => {
    let stale = false;
    void get.current(id).then((canvas) => {
      if (stale || !canvas) return;
      host.current?.replaceChildren(canvas);
      setShown(true);
    });
    return () => {
      stale = true;
    };
  }, [id]);
  return (
    <figure hidden={!shown}>
      <figcaption className="help">Tvoje psaní v archu</figcaption>
      <div className="key-crop" ref={host} role="img" aria-label="Tvoje psaní v archu" />
    </figure>
  );
};

export const ItemCard: React.FC<{ item: CheckedItem; actions: TaskActions }> = ({ item, actions }) => {
  const [showKey, setShowKey] = useState(false);
  const hints = item.status === "correct" ? [] : actions.hints(item.id);
  const steps = item.status === "correct" ? [] : actions.steps(item.id);
  const place = actions.keyPlace(item.id);
  // Rýsování a nejisté odpovědi se bez klíče posoudit nedají, ten se ukáže hned.
  const keyOpen = showKey || (item.status === "unclear" && item.self);
  return (
    <article className="group pad item-card">
      <header>
        <h4>Úloha {item.id}</h4>
        <span className={item.helped ? (item.status === "correct" ? "good" : "bad") : undefined}>
          {item.helped && isJudged(item)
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
      {keyOpen && item.self && <OwnInk id={item.id} load={actions.ownInk} />}
      {keyOpen && place && actions.keyDoc && <KeyCrop doc={actions.keyDoc} place={place} />}
      {keyOpen && !place && !item.correct && (
        <p className="help">Řešení najdeš v testu nahoře pod tlačítkem Klíč.</p>
      )}
      {item.self && (item.status !== "correct" || actions.isClaimed(item.id)) && (
        <div className="item-actions">
          {item.drawn && item.status === "unclear" && (
            <p className="help">Stačí náčrt od ruky, na milimetry nehleď. Jde o to, jestli je všechno na správném místě.</p>
          )}
          <Claim item={item} actions={actions} />
        </div>
      )}
      {hints.length > 0 && (
        <details className="how">
          <summary>Vysvětlit, jak na to</summary>
          {hints.map((h) => (
            <p key={h}>{h}</p>
          ))}
        </details>
      )}
      {steps.length > 0 && (
        <details className="how">
          <summary>Ukázat celý postup</summary>
          <Steps list={steps} />
        </details>
      )}
      {item.status !== "correct" && (
        <div className="item-actions">
          {actions.onSimilar && (
            <button type="button" className="btn" onClick={() => actions.onSimilar?.(item.id)}>
              Zkusit náhradní
            </button>
          )}
          <button type="button" className="btn" onClick={() => actions.onShowMistake(item)}>
            Ukázat s AI, kde je chyba
          </button>
          {!keyOpen && place && actions.keyDoc && (
            <button type="button" className="btn" onClick={() => setShowKey(true)}>
              Ukázat klíč
            </button>
          )}
        </div>
      )}
    </article>
  );
};

/** Výsledek jedné náhradní úlohy. */
export const PracticeSheet: React.FC<{
  top: string;
  items: CheckedItem[];
  actions: TaskActions;
  onAnother: () => void;
  onBack: () => void;
  onClose: () => void;
}> = ({ top, items, actions, onAnother, onBack, onClose }) => {
  const right = items.every((it) => it.status === "correct");
  return (
    <SheetFrame title={`Náhradní úloha ${top}`} onClose={onClose}>
      <div className="report">
        <p className="practice-verdict">
          {right && <DoneCheck size={24} />}
          {right ? "Správně, už to umíš." : "Ještě to nesedí celé."}
        </p>
        <section>
          {items.map((it) => (
            <ItemCard key={it.id} item={it} actions={actions} />
          ))}
        </section>
        <div className="item-actions">
          <button type="button" className="btn primary" onClick={onBack}>
            Zpět na výsledky
          </button>
          <button type="button" className="btn" onClick={onAnother}>
            Zkusit další
          </button>
        </div>
      </div>
    </SheetFrame>
  );
};

const SheetFrame: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({
  title,
  onClose,
  children,
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="settings glass"
      aria-labelledby="results-title"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <div className="settings-inner">
        <header className="sheet-head">
          <h2 id="results-title">{title}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={() => dialog.current?.close()}
            aria-label="Zavřít vyhodnocení"
          >
            <X size={20} />
          </button>
        </header>
        <div className="settings-body">{children}</div>
      </div>
    </dialog>
  );
};

interface Props {
  title: string;
  state: CheckState;
  result: TestResult | null;
  /** Výsledek se nevešel do úložiště a po zavření aplikace zmizí. */
  unsaved: boolean;
  actions: TaskActions;
  /** Kontrola psaní v testu, posílá se AI. */
  onCheck: () => void;
  /** Kontrola archu podle klíče, bez AI. Chybí, dokud je arch prázdný. */
  onCheckArch?: () => void;
  onOpenArch: () => void;
  onClose: () => void;
  onNeedKey: () => void;
}

export const ResultsSheet: React.FC<Props> = (p) => {
  const content = () => {
    if (p.state.phase === "choose") {
      return (
        <div className="check-note">
          <p>
            Zapiš odpovědi do záznamového archu. Zkontrolují se hned podle oficiálního klíče, bez AI.
          </p>
          <button type="button" className="btn primary" onClick={p.onOpenArch}>
            Otevřít záznamový arch
          </button>
          <button type="button" className="btn" onClick={p.onCheck}>
            Zkontrolovat psaní v testu s AI
          </button>
        </div>
      );
    }
    if (p.state.phase === "running") {
      return (
        <div className="check-note">
          <Waiting kind="kontrola" startedAt={p.state.startedAt}>
            {p.state.checked > 0
              ? `Zkontrolováno úloh: ${p.state.checked}`
              : "Čtu test a porovnávám ho s klíčem…"}
          </Waiting>
          <p className="help">Okno klidně zavři, kontrola běží dál.</p>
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
            onClick={p.state.needsKey ? p.onNeedKey : p.onCheck}
          >
            {p.state.needsKey ? "Vložit klíč" : "Spustit kontrolu"}
          </button>
        </div>
      );
    }
    return p.result && <Report {...p} result={p.result} />;
  };

  return (
    <SheetFrame title="Vyhodnocení testu" onClose={p.onClose}>
      {content()}
    </SheetFrame>
  );
};

const Report: React.FC<Props & { result: TestResult }> = ({
  title,
  result,
  unsaved,
  actions,
  onCheck,
  onCheckArch,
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
      {result.summary ? (
        <RichText text={result.summary} />
      ) : (
        result.arch && <p>Zkontrolováno podle oficiálního klíče, bez AI.</p>
      )}
      {(helped.length > 0 ||
        empty.length > 0 ||
        unclear.length > 0 ||
        estimated ||
        sumMax(items) !== TEST_MAX) && (
        <ul className="score-notes">
          {helped.length > 0 && (
            <li>
              S radou: {ids(helped)} (za {points(helped)}, nepočítají se)
            </li>
          )}
          {empty.length > 0 && (
            <li>
              Nevyplněné: {ids(empty)} (za {points(empty)})
            </li>
          )}
          {unclear.length > 0 && (
            <li>
              {result.arch ? "Čeká na tvoje posouzení" : "Nešlo posoudit"}: {ids(unclear)} (za{" "}
              {points(unclear)}, nejsou započtené)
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

      {unclear.length > 0 && (
        <section>
          <h3>{result.arch ? "Porovnej s klíčem" : "Nešlo posoudit"}</h3>
          {unclear.map((it) => (
            <ItemCard key={it.id} item={it} actions={actions} />
          ))}
        </section>
      )}
      <Topics title="Co ti jde" list={strong} tone="ok" />
      <Topics title="Co procvičit" list={weak} tone="bad" />

      {mistakes.length > 0 && (
        <section>
          <h3>Kde se ztratily body</h3>
          {mistakes.map((it) => (
            <ItemCard key={it.id} item={it} actions={actions} />
          ))}
        </section>
      )}
      {helped.length > 0 && (
        <section>
          <h3>S radou</h3>
          {helped.map((it) => (
            <ItemCard key={it.id} item={it} actions={actions} />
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

      <div className="item-actions again">
        <button type="button" className="btn" onClick={result.arch ? onCheckArch : onCheck}>
          Zkontrolovat znovu
        </button>
        {result.arch ? (
          <button type="button" className="btn" onClick={onCheck}>
            Zkontrolovat psaní v testu s AI
          </button>
        ) : (
          onCheckArch && (
            <button type="button" className="btn" onClick={onCheckArch}>
              Zkontrolovat záznamový arch
            </button>
          )
        )}
      </div>
      <p className="help">
        {result.arch
          ? "Porovnává se výsledek. U úloh, kde CERMAT chce i postup, se body za postup nedají poznat, zkontroluj si ho podle klíče."
          : "Kontroluje AI zvolená v Nastavení podle oficiálního klíče CERMATu a může se splést, hlavně u nečitelného písma. Strany testu i s psaním se jí při kontrole posílají."}
      </p>
    </div>
  );
};
