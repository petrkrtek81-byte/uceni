import React from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import type { Provider } from "../lib/settings";

const PageLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a className="btn" href={href} target="_blank" rel="noreferrer">
    {children}
    <ExternalLink size={16} aria-hidden />
  </a>
);

const PASTE = (
  <li>
    Vrať se sem, podrž prst v poli nahoře, dej <b>Vložit</b> a pak <b>Ověřit a uložit</b>.
  </li>
);

const Gemini = () => (
  <>
    <ol>
      <li>
        Otevři stránku Google AI Studio a přihlas se svým Google účtem.
        <PageLink href="https://aistudio.google.com/apikey">Otevřít Google AI Studio</PageLink>
      </li>
      <li>Při první návštěvě potvrď podmínky.</li>
      <li>
        Pokud už v seznamu nějaký klíč je, použij ho. Jinak klepni na <b>Create API key</b>{" "}
        (Vytvořit klíč API) a potvrď to.
      </li>
      <li>
        Klepni u klíče na <b>Copy</b> (Kopírovat).
      </li>
      {PASTE}
    </ol>
    <p>
      Platební kartu nezadávej, bez ní je klíč zdarma. Má jen denní limit, další den funguje znovu.
    </p>
    <p>Klíč je jako heslo, nikomu ho neposílej. Google ho podle podmínek dává jen lidem od 18 let.</p>
  </>
);

const DeepSeek = () => (
  <>
    <ol>
      <li>
        Otevři stránku DeepSeek a přihlas se nebo si založ účet.
        <PageLink href="https://platform.deepseek.com/api_keys">Otevřít DeepSeek</PageLink>
      </li>
      <li>
        V části <b>Top up</b> dobij malou částku. Bez kreditu klíč neodpovídá.
      </li>
      <li>
        V části <b>API keys</b> vytvoř nový klíč a hned ho zkopíruj, později už se nemusí ukázat celý.
      </li>
      {PASTE}
    </ol>
    <p>Klíč je jako heslo, nikomu ho neposílej. Kdo ho má, utrácí tvůj kredit.</p>
  </>
);

const OpenRouter = () => (
  <>
    <ol>
      <li>
        Otevři stránku OpenRouter a přihlas se nebo si založ účet.
        <PageLink href="https://openrouter.ai/settings/keys">Otevřít OpenRouter</PageLink>
      </li>
      <li>
        Klepni na <b>Create</b>, klíč si nějak pojmenuj a hned ho zkopíruj, celý se ukáže jen jednou.
      </li>
      {PASTE}
    </ol>
    <p>
      Kartu nezadávej, aplikace používá jen bezplatné modely. Bývají slabší než Gemini a víc se
      pletou. Jejich provozovatelé si mohou poslané obrázky ukládat.
    </p>
    <p>Klíč je jako heslo, nikomu ho neposílej.</p>
  </>
);

const Claude = () => (
  <>
    <ol>
      <li>
        Otevři stránku Claude Platform a přihlas se nebo si založ účet. Předplatné aplikace Claude
        tu neplatí.
        <PageLink href="https://platform.claude.com/settings/keys">Otevřít Claude Platform</PageLink>
      </li>
      <li>
        V části <b>Billing</b> dobij kredit.
      </li>
      <li>
        V části <b>API keys</b> vytvoř nový klíč a hned ho zkopíruj, celý se ukáže jen jednou.
      </li>
      {PASTE}
    </ol>
    <p>Klíč je jako heslo, nikomu ho neposílej. Kdo ho má, utrácí tvůj kredit.</p>
  </>
);

const GUIDES: Record<Provider, React.FC> = {
  gemini: Gemini,
  openrouter: OpenRouter,
  deepseek: DeepSeek,
  claude: Claude,
};

/** Návod, jak si udělat klíč pro zvolenou AI. Bez klíče je rovnou rozbalený. */
export const KeyGuide: React.FC<{ provider: Provider; open: boolean }> = ({ provider, open }) => {
  const Steps = GUIDES[provider];
  const free = provider === "gemini" || provider === "openrouter";
  return (
    <details className="guide" open={open}>
      <summary>
        {free ? "Jak získat klíč zdarma" : "Jak získat klíč"}
        <ChevronDown size={18} aria-hidden />
      </summary>
      <Steps />
    </details>
  );
};
