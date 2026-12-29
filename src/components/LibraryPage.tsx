import React, { useEffect, useMemo, useState } from "react";
import { LegalLinks } from "./Legal";
import { Notices } from "./CookieNote";
import { Dumbbell, Settings as Gear } from "lucide-react";
import { Link } from "react-router-dom";
import { SUBJECT_LABEL, TESTS, findTest, type CermatTest } from "../lib/catalog";
import { readJson, writeJson } from "../lib/store";
import { supabase } from "../lib/supabase";
import { TEST_MAX, sumPoints } from "../lib/check";
import { getLastTest, isDone, useDoneMap, useResults } from "../lib/testStore";
import type { SubjectFilter } from "../types";
import { DoneCheck } from "./Icons";
import { TestStrip } from "./TestStrip";

const FILTER_KEY = "uceni_filter";
const FILTERS: Array<{ value: SubjectFilter; label: string }> = [
  { value: "oboje", label: "Vše" },
  { value: "matematika", label: "Matematika" },
  { value: "cestina", label: "Čeština" },
];

/** Trénink potřebuje otázky v databázi; bez nich se v přehledu nenabízí. */
let trainerProbe: Promise<boolean> | null = null;
const hasTrainerData = () =>
  (trainerProbe ??= Promise.resolve(
    supabase
      .from("missions")
      .select("id")
      .limit(1)
      .then(({ data }) => Boolean(data?.length)),
  ).catch(() => false));

const Row: React.FC<{ test: CermatTest; done: boolean; withSubject?: boolean }> = ({
  test,
  done,
  withSubject,
}) => {
  const result = useResults()[test.id]?.value;
  return (
    <Link to={`/test/${test.id}`} className="row">
      <span className="row-main">
        <span className="row-title">{test.termLabel}</span>
        {withSubject && (
          <span className="row-sub">
            {SUBJECT_LABEL[test.subject]} {test.year}
          </span>
        )}
      </span>
      {result && (
        <span className="row-points">
          {sumPoints(result.items)} z {TEST_MAX} b.
        </span>
      )}
      {done && <DoneCheck size={22} />}
    </Link>
  );
};

export const LibraryPage: React.FC<{ onOpenSettings: () => void }> = ({ onOpenSettings }) => {
  const done = useDoneMap();
  const [filter, setFilter] = useState<SubjectFilter>(() => readJson(FILTER_KEY, "oboje"));
  const last = findTest(getLastTest() ?? undefined);

  const [trainer, setTrainer] = useState(false);
  useEffect(() => void hasTrainerData().then(setTrainer), []);

  const { sections, total, finished } = useMemo(() => {
    const list = TESTS.filter((t) => filter === "oboje" || t.subject === filter);
    const map = new Map<string, CermatTest[]>();
    for (const t of list) {
      const key = `${SUBJECT_LABEL[t.subject]} ${t.year}`;
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return {
      sections: [...map.entries()],
      total: list.length,
      finished: list.filter((t) => isDone(done, t.id)).length,
    };
  }, [filter, done]);

  return (
    <div className="library">
      <header className="library-top">
        <TestStrip />
        <button
          type="button"
          className="circle glass"
          onClick={onOpenSettings}
          aria-label="Nastavení"
        >
          <Gear size={21} />
        </button>
      </header>

      <main className="library-main">
        <h1>Testy</h1>
        <p className="library-count">
          Hotovo {finished} z {total}
        </p>

        <div className="segmented glass" role="group" aria-label="Předmět">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => {
                setFilter(f.value);
                writeJson(FILTER_KEY, f.value);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {last && (
          <section>
            <h2>Naposledy otevřený</h2>
            <div className="list glass-flat">
              <Row test={last} done={isDone(done, last.id)} withSubject />
            </div>
          </section>
        )}

        <div className="library-grid">
          {sections.map(([title, tests]) => (
            <section key={title}>
              <h2>{title}</h2>
              <div className="list glass-flat">
                {tests.map((t) => (
                  <Row key={t.id} test={t} done={isDone(done, t.id)} />
                ))}
              </div>
            </section>
          ))}
        </div>

        {trainer && (
          <section>
            <h2>Procvičování</h2>
            <div className="list glass-flat">
              <Link to="/trenink" className="row">
                <span className="row-main">
                  <span className="row-title">Trénink po jednotlivých úlohách</span>
                  <span className="row-sub">Otázky podle témat, chyby a statistiky</span>
                </span>
                <Dumbbell size={20} className="row-icon" />
              </Link>
            </div>
          </section>
        )}
        <LegalLinks />
      </main>
      <Notices />
    </div>
  );
};
