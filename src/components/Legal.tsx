import React from "react";
import { ChevronLeft } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

const CONTACT = "fild0us682@gmail.com";

const Out: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

const Page: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  const navigate = useNavigate();
  const inApp = (window.history.state as { idx?: number } | null)?.idx;
  return (
    <main className="legal">
      <button type="button" className="btn" onClick={() => (inApp ? navigate(-1) : navigate("/"))}>
        <ChevronLeft size={20} />
        Zpět
      </button>
      <h1>{title}</h1>
      <p className="help">Platí od 29. prosince 2026.</p>
      {children}
    </main>
  );
};

/** Popisuje, co aplikace opravdu dělá; při změně ukládání nebo AI ji uprav. */
export const PrivacyPage: React.FC = () => (
  <Page title="Soukromí a cookies">
    <p>
      Žádné měření návštěvnosti, žádný prodej údajů. Ukládá se jen to, co aplikace potřebuje, aby
      fungovala.
    </p>

    <h2>Cookies a úložiště</h2>
    <p>
      Aplikace nepoužívá cookies. Do úložiště prohlížeče si ukládá psaní, odpovědi v záznamovém
      archu, hotové testy, výsledky, stažené testy, nastavení, klíče pro AI a přihlášení. Bez toho by nefungovala, proto se na
      souhlas neptá. Smazat to jde v Nastavení, v části Data v zařízení.
    </p>

    <h2>Když máš účet</h2>
    <p>
      Do databáze se uloží jméno nebo e-mail, heslo v nečitelné podobě, psaní v testech a v archu, odpovědi
      v záznamovém archu, hotové testy, výsledky a klíče pro AI. Slouží to jen k tomu, aby se data přenesla na další zařízení.
      K datům se dostane jen přihlášený majitel účtu a technicky i správce databáze. Databázi
      provozuje <Out href="https://supabase.com/privacy">Supabase</Out> na serverech v Irsku.
    </p>
    <p>Bez účtu zůstávají tahle data jen v zařízení.</p>

    <h2>Reklama</h2>
    <p>
      Při čekání na AI se může ukázat označená reklama. Je to jen text nebo obrázek s odkazem,
      všem stejný, bez cookies a sledování. Zadavatel se o tobě něco dozví, až když na odkaz klepneš a
      otevřeš jeho stránku.
    </p>

    <h2>Když použiješ AI</h2>
    <p>
      Hotové rady k úlohám jsou součástí aplikace a nic nikam neposílají.{" "}
      Teprve když si řekneš o rozbor chyby, kontrolu testu nebo máš v archu odpovědi psané tužkou,
      pošle se zvolené AI obrázek testu nebo políček archu i s tím, co je v nich napsané. Jde to přímo z prohlížeče s vloženým klíčem. Když jedné bezplatné AI
      dojde limit a je vložený klíč i k druhé, pošle se to druhé.
    </p>
    <ul>
      <li>
        <Out href="https://openrouter.ai/privacy">OpenRouter</Out>: bezplatné modely provozují další
        firmy, které si mohou obrázky uložit a učit na nich svou AI.
      </li>
      <li>
        <Out href="https://ai.google.dev/gemini-api/terms">Google Gemini</Out>: u bezplatného klíče může Google
        obrázky použít ke zlepšování služeb. Klíč si smí vytvořit jen dospělý.
      </li>
      <li>
        <Out href="https://www.deepseek.com">DeepSeek</Out>: data
        zpracovává v Číně.
      </li>
      <li>
        <Out href="https://www.anthropic.com/legal/privacy">Claude</Out>: provozuje Anthropic v USA.
      </li>
    </ul>
    <p>Do testu proto nepiš jméno, adresu ani jiné osobní údaje.</p>

    <h2>Kde aplikace běží</h2>
    <p>
      Stránky a testy posílá{" "}
      <Out href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement">GitHub</Out>.
      Stejně jako u každého webu přitom vidí IP adresu.
    </p>

    <h2>Jak dlouho a jak to smazat</h2>
    <p>
      Data zůstávají, dokud je nesmažeš. Data z účtu smažeš v Nastavení tlačítkem Smazat data
      z účtu. O zrušení celého účtu, výpis nebo opravu údajů napiš na e-mail níže.
    </p>

    <h2>Děti</h2>
    <p>Kdo má méně než 15 let, potřebuje k založení účtu souhlas rodiče.</p>

    <h2>Kontakt a práva</h2>
    <p>
      Aplikaci provozuje Filip Urban. Napiš na <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
    </p>
    <p>
      Údaje účtu se zpracovávají, aby účet mohl fungovat. Máš právo na přístup k nim, opravu, výmaz,
      omezení, přenos a námitku. Stížnost jde podat u{" "}
      <Out href="https://uoou.gov.cz">Úřadu pro ochranu osobních údajů</Out>.
    </p>
  </Page>
);

export const TermsPage: React.FC = () => (
  <Page title="Podmínky používání">
    <h2>Co to je</h2>
    <p>
      Bezplatná pomůcka na procvičování přijímacích zkoušek. Není to aplikace CERMATu a CERMAT za ni
      neodpovídá. Testy a klíče zveřejnil{" "}
      <Out href="https://prijimacky.cermat.gov.cz">CERMAT</Out> a práva k nim zůstávají jemu.
    </p>

    <h2>AI se může splést</h2>
    <p>
      Rady i body jsou jen orientační. Rozhoduje oficiální klíč, který je u každého testu, a
      u skutečné zkoušky její hodnocení.
    </p>

    <h2>Klíče pro AI</h2>
    <p>
      Klíč si zakládáš u jeho poskytovatele a platí pro něj jeho podmínky včetně věku. Co klíč
      utratí, platí jeho majitel. Nikomu ho neposílej.
    </p>

    <h2>Účet</h2>
    <p>Heslo si nech pro sebe a používej jen svůj účet.</p>

    <h2>Bez záruky</h2>
    <p>
      Aplikace je zdarma a může mít chyby nebo výpadky. Funkce se můžou změnit nebo skončit.
      Práva, která ti dává zákon, tím nejsou dotčená.
    </p>
    <p>
      Jak se zachází s daty, popisuje stránka <Link to="/soukromi">Soukromí a cookies</Link>.
    </p>
  </Page>
);

export const LegalLinks: React.FC = () => (
  <nav className="legal-links" aria-label="Právní informace">
    <Link to="/soukromi">Soukromí a cookies</Link>
    <Link to="/podminky">Podmínky</Link>
  </nav>
);
