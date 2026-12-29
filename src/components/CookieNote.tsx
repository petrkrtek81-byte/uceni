import React, { useState } from "react";
import { Link } from "react-router-dom";
import { readJson, writeJson } from "../lib/store";
import { IpadTip } from "./IpadTip";

const KEY = "uceni_cookie_note";

/** Aplikace nic nesleduje, proto jen oznamuje. Doporučení iPadu počká, až se zavře. */
export const Notices: React.FC = () => {
  const [open, setOpen] = useState(() => !readJson(KEY, false));
  if (!open) return <IpadTip />;
  return (
    <aside className="ipad-tip glass" aria-label="Cookies">
      <p>
        <b>Žádné sledovací cookies</b>
        <span>
          Ukládá se jen to, co aplikace potřebuje. <Link to="/soukromi">Více</Link>
        </span>
      </p>
      <button
        type="button"
        className="btn primary"
        onClick={() => {
          writeJson(KEY, true);
          setOpen(false);
        }}
      >
        Rozumím
      </button>
    </aside>
  );
};
