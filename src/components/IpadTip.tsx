import React, { useState } from "react";
import { TabletSmartphone, X } from "lucide-react";
import { readJson, writeJson } from "../lib/store";

const KEY = "uceni_ipad_tip";

/** iPad se v Safari hlásí jako Mac; prozradí ho dotyková obrazovka. */
const isIpad = () =>
  /iPad/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Mimo iPad doporučí iPad. Po zavření se v zařízení už neukáže. */
export const IpadTip: React.FC = () => {
  const [open, setOpen] = useState(() => !isIpad() && !readJson(KEY, false));
  if (!open) return null;
  return (
    <aside className="ipad-tip glass" aria-label="Doporučení">
      <TabletSmartphone size={26} aria-hidden />
      <p>
        <b>Doporučujeme používat na iPadu</b>
        <span>Nejlíp se píše s Apple Pencil.</span>
      </p>
      <button
        type="button"
        className="icon-btn"
        aria-label="Zavřít doporučení"
        onClick={() => {
          writeJson(KEY, true);
          setOpen(false);
        }}
      >
        <X size={20} />
      </button>
    </aside>
  );
};
