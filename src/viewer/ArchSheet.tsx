import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { isChoice, isFilled, optionsOf, topOf, type AnswerKey, type ArchData, type KeyItem } from "../lib/arch";

interface Props {
  title: string;
  answers: AnswerKey;
  arch: ArchData;
  /** Úloha, ze které se sem přišlo; její políčko je žluté. */
  start: string | null;
  /** Náhradní úloha: arch má jen ji. */
  only?: string;
  /** Změnu vrací false, když se nevešla do úložiště. */
  onChange: (id: string, value: string) => boolean;
  onCheck: () => void;
  onBack: () => void;
}

/** Jednoduchý arch na psaní klávesnicí, když se ten oficiální nepodaří načíst. */
export const ArchSheet: React.FC<Props> = (p) => {
  const items = p.only ? p.answers.u.filter((i) => topOf(i.id) === p.only) : p.answers.u;
  const [active, setActive] = useState(() => {
    const here = items.filter((i) => i.id === p.start || topOf(i.id) === p.start);
    return (here.find((i) => !isFilled(p.arch, i.id)) ?? here[0])?.id ?? null;
  });
  const [saved, setSaved] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const filled = items.filter((i) => isFilled(p.arch, i.id)).length;

  const groups: Array<[string, KeyItem[]]> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last?.[0] === topOf(item.id)) last[1].push(item);
    else groups.push([topOf(item.id), [item]]);
  }

  // Arch se otevře rovnou u správného políčka, bez viditelného skákání.
  useLayoutEffect(() => {
    const row = root.current?.querySelector<HTMLElement>("[data-active]");
    row?.scrollIntoView({ block: "center" });
    // Do textu jde hned psát; klávesnice ani tužka nepotřebují další klepnutí.
    row?.querySelector("input")?.focus({ preventScroll: true });
    if (!row) root.current?.querySelector<HTMLElement>(".arch-back")?.focus();
    // Jen při otevření; další pohyb řídí člověk.
  }, []);

  const back = p.onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && back();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [back]);

  const write = (item: KeyItem, value: string) => {
    setSaved(p.onChange(item.id, value));
    if (!isChoice(item) || !value) return setActive(item.id);
    // Po křížku se žlutá posune na další prázdné políčko stejné úlohy.
    const next = items.find(
      (i) => topOf(i.id) === topOf(item.id) && i.id !== item.id && !isFilled(p.arch, i.id),
    );
    setActive(next?.id ?? item.id);
  };

  const field = (item: KeyItem) => {
    const value = p.arch.a[item.id] ?? "";
    if (isChoice(item)) {
      const options = optionsOf(item);
      return (
        <div className="arch-boxes" role="group" aria-label={`Úloha ${item.id}`}>
          {options.map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={value === v}
              onClick={() => write(item, value === v ? "" : v)}
            >
              <span>{label}</span>
              <i aria-hidden />
            </button>
          ))}
        </div>
      );
    }
    if (item.t === "rys") {
      return (
        <label className="arch-drawn">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => write(item, e.target.checked ? "narýsováno" : "")}
          />
          Mám narýsováno v testu
        </label>
      );
    }
    return (
      <input
        type="text"
        value={value}
        aria-label={`Odpověď k úloze ${item.id}`}
        placeholder={item.t === "slova" ? "slova odděl čárkou" : undefined}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        onFocus={() => setActive(item.id)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onChange={(e) => write(item, e.target.value)}
      />
    );
  };

  return (
    <div className="arch" ref={root} role="dialog" aria-modal="true" aria-label="Záznamový arch">
      <header className="arch-top">
        <button type="button" className="btn arch-back" onClick={p.onBack}>
          <ChevronLeft size={20} />
          Zpět <span className="wide">{p.start ? `k úloze ${p.start}` : "k testu"}</span>
        </button>
        <span className="arch-count">
          {filled} z {items.length}
        </span>
        <button type="button" className="btn primary arch-check" disabled={filled === 0} onClick={p.onCheck}>
          Zkontrolovat <span className="wide">{p.only ? "úlohu" : "test"}</span>
        </button>
      </header>
      {!saved && (
        <p className="arch-alert" role="alert">
          Odpověď se nedaří uložit. V zařízení nejspíš došlo místo.
        </p>
      )}
      <div className="arch-scroll">
        <div className={`arch-paper ${p.only ? "is-single" : ""}`}>
          <h2>{p.only ? `Náhradní úloha ${p.only}` : "Záznamový arch"}</h2>
          <p className="arch-title">{p.title}</p>
          <div className="arch-tasks">
            {groups.map(([top, parts]) => (
              <section key={top} aria-label={`Úloha ${top}`}>
                {parts.map((item) => (
                  <div
                    key={item.id}
                    className="arch-row"
                    data-active={active === item.id || undefined}
                    data-id={item.id}
                  >
                    <b>{item.id}</b>
                    {field(item)}
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
