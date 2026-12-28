import React, { useLayoutEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { SUBJECT_LABEL, TESTS, fullTitle, type CermatTest } from "../lib/catalog";
import { isDone, useDoneMap } from "../lib/testStore";
import { DoneCheck } from "./Icons";

const GROUPS = (() => {
  const map = new Map<string, { label: string; tests: CermatTest[] }>();
  for (const t of TESTS) {
    const key = `${t.subject}-${t.year}`;
    if (!map.has(key)) map.set(key, { label: `${SUBJECT_LABEL[t.subject]} ${t.year}`, tests: [] });
    map.get(key)!.tests.push(t);
  }
  return [...map.entries()];
})();

/** Horní lišta se všemi testy. Aktivní test se sám posune do zorného pole. */
export const TestStrip: React.FC<{ activeId?: string }> = ({ activeId }) => {
  const done = useDoneMap();
  const scroller = useRef<HTMLDivElement>(null);
  const settled = useRef(false);

  useLayoutEffect(() => {
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>("[aria-current=page]");
    if (!box || !el) return;
    const left = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
    box.scrollTo({ left, behavior: settled.current ? "smooth" : "auto" });
    settled.current = true;
  }, [activeId]);

  return (
    <nav className="strip glass" aria-label="Všechny testy">
      <div className="strip-scroll" ref={scroller}>
        {GROUPS.map(([key, g]) => (
          <div className="strip-group" key={key}>
            <span className="strip-label">{g.label}</span>
            {g.tests.map((t) => (
              <Link
                key={t.id}
                to={`/test/${t.id}`}
                replace={Boolean(activeId)}
                className="strip-item"
                aria-current={t.id === activeId ? "page" : undefined}
                title={fullTitle(t)}
                draggable={false}
              >
                {t.shortTerm}
                {isDone(done, t.id) && <DoneCheck size={14} />}
              </Link>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
};
