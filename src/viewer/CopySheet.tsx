import React, { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { AiError } from "../lib/aiCore";
import { copyInk } from "../lib/copyInk";
import { noteTime } from "../lib/eta";
import { cropInk, type Handwriting } from "../lib/paperArch";
import type { LoadedDoc } from "../lib/pdf";
import { PROVIDERS } from "../lib/providers";
import { hasAi, useSettings } from "../lib/settings";
import type { Subject } from "../types";
import { Waiting } from "./Waiting";

const Crop: React.FC<{ doc: LoadedDoc; writing: Handwriting }> = ({ doc, writing }) => {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stale = false;
    cropInk(doc, writing.field, writing.own).then(
      (c) => !stale && host.current?.replaceChildren(c),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [doc, writing]);
  return <div className="copy-ink" ref={host} role="img" aria-label="Tvoje psaní" />;
};

/** Přepis rukopisu na tiskací. Každý řádek jde porovnat s psaním a opravit. */
export const CopySheet: React.FC<{
  subject: Subject;
  doc: LoadedDoc;
  list: Handwriting[];
  /** Dřívější přepis, když se k psaní něco přidalo. */
  known: Record<string, string>;
  onDone: (texts: Record<string, string>) => void;
  onClose: () => void;
  onNeedKey: () => void;
}> = ({ subject, doc, list, known, onDone, onClose, onNeedKey }) => {
  const settings = useSettings();
  const ready = hasAi(settings);
  const dialog = useRef<HTMLDialogElement>(null);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(list.map((h) => [h.item.id, known[h.item.id] ?? ""])),
  );
  /** Co člověk napsal sám, to přepis od AI nepřepíše. */
  const mine = useRef(new Set<string>());
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<{ message: string; needsKey: boolean } | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => dialog.current?.showModal(), []);

  const start = useCallback(async () => {
    controller.current?.abort();
    const ctl = new AbortController();
    controller.current = ctl;
    const started = Date.now();
    setStartedAt(started);
    setError(null);
    try {
      const got = await copyInk(subject, doc, list, ctl.signal);
      if (ctl.signal.aborted) return;
      noteTime("prepis", started);
      setCopied(true);
      setTexts((now) =>
        Object.fromEntries(
          Object.entries(now).map(([id, t]) => [id, mine.current.has(id) ? t : (got[id] ?? t)]),
        ),
      );
    } catch (err) {
      if (ctl.signal.aborted) return;
      setError({
        message: err instanceof Error ? err.message : "Přepis se nepovedl.",
        needsKey: err instanceof AiError && err.needsKey,
      });
    } finally {
      if (!ctl.signal.aborted) setStartedAt(null);
    }
  }, [subject, doc, list]);

  useEffect(() => {
    if (ready) void start();
    return () => controller.current?.abort();
  }, [ready, start]);

  const missing = list.filter((h) => !texts[h.item.id].trim()).length;
  return (
    <dialog
      ref={dialog}
      className="settings glass"
      aria-labelledby="copy-title"
      onClose={onClose}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="settings-inner">
        <header className="sheet-head">
          <h2 id="copy-title">Přepsalo se to dobře?</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={() => dialog.current?.close()}
            aria-label="Zavřít přepis"
          >
            <X size={20} />
          </button>
        </header>
        <div className="settings-body copy-body">
          {startedAt !== null ? (
            <Waiting key={startedAt} kind="prepis" startedAt={startedAt}>
              Přepisuju tvoje psaní na tiskací…
            </Waiting>
          ) : error ? (
            <div className="copy-note" role="alert">
              <p>{error.message}</p>
              <button
                type="button"
                className="btn"
                onClick={() => (error.needsKey ? onNeedKey() : void start())}
              >
                {error.needsKey ? "Otevřít Nastavení" : "Zkusit znovu"}
              </button>
            </div>
          ) : copied ? (
            <p className="help">Porovnej přepis se svým psaním. Co nesedí, oprav.</p>
          ) : (
            <div className="copy-note">
              <p>Opiš svoje psaní do políček. Nebo ho za tebe přepíše AI.</p>
              <button type="button" className="btn" onClick={onNeedKey}>
                Zapnout přepis od AI
              </button>
            </div>
          )}
          {list.map((h) => (
            <label className="group pad copy-row" key={h.item.id}>
              <b>Úloha {h.item.id}</b>
              <Crop doc={doc} writing={h} />
              <input
                type="text"
                value={texts[h.item.id]}
                aria-label={`Přepis úlohy ${h.item.id}`}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="done"
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onChange={(e) => {
                  mine.current.add(h.item.id);
                  setTexts({ ...texts, [h.item.id]: e.target.value });
                }}
              />
            </label>
          ))}
          {ready && startedAt === null && (
            <p className="help">Psaní přepsala AI a obrázky políček se posílají {PROVIDERS[settings.provider].sentTo}.</p>
          )}
          <button
            type="button"
            className="btn primary copy-done"
            disabled={startedAt !== null}
            onClick={() => onDone(texts)}
          >
            {missing === 0 ? "Sedí, zkontrolovat" : missing === list.length ? "Zkontrolovat bez přepisu" : `Zkontrolovat, ${missing} bez přepisu`}
          </button>
        </div>
      </div>
    </dialog>
  );
};
