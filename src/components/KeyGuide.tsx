import React from "react";
import { ChevronDown, ExternalLink } from "lucide-react";

const KEY_PAGE = "https://aistudio.google.com/apikey";

/** Návod, jak si udělat bezplatný Gemini klíč. Bez klíče je rovnou rozbalený. */
export const KeyGuide: React.FC<{ open: boolean }> = ({ open }) => (
  <details className="guide" open={open}>
    <summary>
      Jak získat klíč zdarma
      <ChevronDown size={18} aria-hidden />
    </summary>
    <ol>
      <li>
        Otevři stránku Google AI Studio a přihlas se svým Google účtem.
        <a className="btn" href={KEY_PAGE} target="_blank" rel="noreferrer">
          Otevřít Google AI Studio
          <ExternalLink size={16} aria-hidden />
        </a>
      </li>
      <li>Při první návštěvě potvrď podmínky.</li>
      <li>
        Pokud už v seznamu nějaký klíč je, použij ho. Jinak klepni na{" "}
        <b>Create API key</b> (Vytvořit klíč API) a potvrď to.
      </li>
      <li>
        Klepni u klíče na <b>Copy</b> (Kopírovat).
      </li>
      <li>
        Vrať se sem, podrž prst v poli nahoře, dej <b>Vložit</b> a pak <b>Ověřit a uložit</b>.
      </li>
    </ol>
    <p>
      Platební kartu nezadávej, bez ní je klíč zdarma. Má jen denní limit, další den funguje znovu.
    </p>
    <p>Klíč je jako heslo, nikomu ho neposílej. Google ho podle podmínek dává jen lidem od 18 let.</p>
  </details>
);
