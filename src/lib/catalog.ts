import raw from "../../scripts/cermat_urls.json";
import type { Subject } from "../types";

interface RawEntry {
  subject: string;
  year: number;
  term: string;
  kind: string;
  suggested_filename: string;
  url: string;
}

export interface TestDoc {
  /** Cesta k PDF uvnitř aplikace (public/tests/…). */
  path: string;
  /** Oficiální zdroj na webu CERMATu. */
  sourceUrl: string;
}

export interface CermatTest {
  id: string;
  subject: Subject;
  year: number;
  term: string;
  termLabel: string;
  shortTerm: string;
  zadani: TestDoc;
  klic: TestDoc | null;
  /** Oficiální záznamový arch. */
  arch: TestDoc | null;
}

/** Pořadí termínů v rámci jednoho roku: ostré testy první, cvičné poslední. */
const TERMS: Record<string, { order: number; label: string; short: string }> = {
  "1_radny": { order: 0, label: "1. řádný termín", short: "1. řádný" },
  "2_radny": { order: 1, label: "2. řádný termín", short: "2. řádný" },
  "1_nahradni": { order: 2, label: "1. náhradní termín", short: "1. náhradní" },
  "2_nahradni": { order: 3, label: "2. náhradní termín", short: "2. náhradní" },
  nanecisto: { order: 4, label: "Přijímačky nanečisto", short: "Nanečisto" },
  ilustracni: { order: 5, label: "Ilustrační test", short: "Ilustrační" },
};

export const SUBJECT_LABEL: Record<Subject, string> = {
  matematika: "Matematika",
  cestina: "Český jazyk",
};

const SUBJECT_ORDER: Record<Subject, number> = { matematika: 0, cestina: 1 };

function termInfo(term: string) {
  const label = term.replace(/_/g, " ");
  return TERMS[term] ?? { order: 99, label, short: label };
}

function buildCatalog(entries: RawEntry[]): CermatTest[] {
  const byId = new Map<string, Partial<CermatTest> & { id: string }>();
  for (const e of entries) {
    const subject: Subject = e.subject === "cestina" ? "cestina" : "matematika";
    const id = `${subject}-${e.year}-${e.term}`;
    const info = termInfo(e.term);
    const cur = byId.get(id) ?? {
      id,
      subject,
      year: e.year,
      term: e.term,
      termLabel: info.label,
      shortTerm: info.short,
      klic: null,
      arch: null,
    };
    const doc: TestDoc = { path: `tests/${subject}/${e.suggested_filename}`, sourceUrl: e.url };
    if (e.kind === "klic") cur.klic = doc;
    else if (e.kind === "arch") cur.arch = doc;
    else cur.zadani = doc;
    byId.set(id, cur);
  }
  return [...byId.values()]
    .filter((t): t is CermatTest => Boolean(t.zadani))
    .sort(
      (a, b) =>
        SUBJECT_ORDER[a.subject] - SUBJECT_ORDER[b.subject] ||
        b.year - a.year ||
        termInfo(a.term).order - termInfo(b.term).order ||
        a.id.localeCompare(b.id, "cs"),
    );
}

export const TESTS: CermatTest[] = buildCatalog(raw as RawEntry[]);

export function findTest(id: string | undefined): CermatTest | undefined {
  return TESTS.find((t) => t.id === id);
}

export function fullTitle(t: CermatTest): string {
  return `${SUBJECT_LABEL[t.subject]} ${t.year} – ${t.termLabel}`;
}
