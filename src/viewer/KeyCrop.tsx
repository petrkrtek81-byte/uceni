import React, { useEffect, useRef, useState } from "react";
import type { TestDoc } from "../lib/catalog";
import type { KeyItem } from "../lib/arch";
import { loadDoc, renderRegion } from "../lib/pdf";

/** Výřez z oficiálního klíče, aby šlo odpověď porovnat na vlastní oči. */
export const KeyCrop: React.FC<{ doc: TestDoc; place: NonNullable<KeyItem["k"]> }> = ({
  doc,
  place,
}) => {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const at = place.join();

  useEffect(() => {
    const ctl = new AbortController();
    void (async () => {
      const [page, x0, y0, x1, y1] = at.split(",").map(Number);
      const loaded = await loadDoc(doc, ctl.signal);
      try {
        const box = loaded.pages.find((b) => b.index === page);
        if (!box) throw new Error("Strana v klíči chybí.");
        const rect = {
          x: box.x + (x0 - box.srcX) * box.unit,
          y: box.y + (y0 - box.srcY) * box.unit,
          w: (x1 - x0) * box.unit,
          h: (y1 - y0) * box.unit,
        };
        const canvas = await renderRegion(loaded, rect, 1.6, "white").promise;
        if (!ctl.signal.aborted) host.current?.replaceChildren(canvas);
      } finally {
        void loaded.pdf.loadingTask.destroy();
      }
    })().catch(() => !ctl.signal.aborted && setFailed(true));
    return () => ctl.abort();
  }, [doc, at]);

  if (failed) return <p className="help">Klíč se nepodařilo načíst. Zkontroluj internet.</p>;
  return <div className="key-crop" ref={host} role="img" aria-label="Řešení v oficiálním klíči" />;
};
