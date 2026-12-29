import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, Eye, EyeOff, X } from "lucide-react";
import { accountName, deleteAccountData, saveAccountKeys } from "../lib/account";
import { checkClaudeKey } from "../lib/claude";
import { checkCompatKey } from "../lib/compat";
import { PROVIDERS } from "../lib/providers";
import { STYLE_LABEL, listModels } from "../lib/gemini";
import {
  DEFAULT_MODEL,
  activeKey,
  updateSettings,
  useSettings,
  type ExplainStyle,
  type FingerMode,
  type Paper,
  type Provider,
} from "../lib/settings";
import {
  DEFAULT_SUPABASE_URL,
  supabase,
  testSupabase,
  validateSupabaseConfig,
  type ConnectionStatus,
} from "../lib/supabase";
import { AccountForm } from "./AccountForm";
import { LegalLinks } from "./Legal";
import { KeyGuide } from "./KeyGuide";
import { resetLocal, syncStore, userStore, type SyncState } from "../lib/testStore";

const CONNECTION_TEXT: Record<ConnectionStatus, string> = {
  ok: "Připojeno, tabulky jsou připravené.",
  missing_tables: "Databáze odpovídá, ale chybí v ní tabulky. Spusť SQL migraci.",
  bad_key: "Databáze klíč odmítla.",
  unreachable: "Databáze neodpovídá. Zkontroluj adresu projektu, nebo jestli není pozastavený.",
};

const SYNC_TEXT: Record<SyncState, string> = {
  local: "Čeká na synchronizaci",
  syncing: "Synchronizuji…",
  synced: "Vše uložené v účtu",
  error: "Synchronizace teď nejde, data jsou uložená v zařízení",
};

const Secret: React.FC<{
  id: string;
  value: string;
  placeholder: string;
  onChange: (v: string) => void;
}> = ({ id, value, placeholder, onChange }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="field-secret">
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value.trim())}
      />
      <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={show ? "Skrýt klíč" : "Zobrazit klíč"}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
};

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; title: string; hint?: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="set-row">
          <span className="row-main">
            <span>{o.title}</span>
            {o.hint && <span className="row-sub">{o.hint}</span>}
          </span>
          <input type="radio" name={label} checked={value === o.value} onChange={() => onChange(o.value)} />
        </label>
      ))}
    </fieldset>
  );
}

const Toggle: React.FC<{
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ title, hint, checked, onChange }) => (
  <label className="set-row">
    <span className="row-main">
      <span>{title}</span>
      {hint && <span className="row-sub">{hint}</span>}
    </span>
    <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

/** Bezplatné AI jsou vidět hned, placené jsou schované pod tlačítkem Ostatní. */
const ProviderChoice: React.FC<{ onChange: (v: Provider) => void }> = ({ onChange }) => {
  const { provider, keys } = useSettings();
  const [more, setMore] = useState(false);
  // Volba se může načíst z účtu i s otevřeným Nastavením.
  const all = more || provider === "deepseek" || provider === "claude";
  const shown: Provider[] = ["openrouter", "gemini", ...(all ? (["deepseek", "claude"] as const) : [])];
  return (
    <>
      <Choice<Provider>
        label="Která AI rozebírá a kontroluje"
        value={provider}
        onChange={onChange}
        options={shown.map((value) => ({
          value,
          title: PROVIDERS[value].name,
          hint: PROVIDERS[value].hint + (keys[value] ? " · klíč je vložený" : ""),
        }))}
      />
      {!all && (
        <button type="button" className="set-row more" onClick={() => setMore(true)}>
          Ostatní
          <ChevronDown size={18} aria-hidden />
        </button>
      )}
    </>
  );
};

const Account: React.FC = () => {
  const user = userStore.use();
  const sync = syncStore.use();

  if (user) {
    return (
      <div className="group">
        <div className="set-row">
          <span className="row-main">
            <span>{accountName(user)}</span>
            <span className="row-sub" role="status">
              {SYNC_TEXT[sync]}
            </span>
          </span>
          <button type="button" className="btn" onClick={() => void supabase.auth.signOut({ scope: "local" })}>
            Odhlásit
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <p className="help">
        Bez účtu se vše ukládá v tomhle zařízení. S účtem se hotové testy, psaní i klíč pro AI přenesou i jinam.
      </p>
      <AccountForm />
    </>
  );
};

const Database: React.FC = () => {
  const settings = useSettings();
  const [url, setUrl] = useState(settings.supabaseUrl);
  const [key, setKey] = useState(settings.supabaseKey);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = url !== settings.supabaseUrl || key !== settings.supabaseKey;

  const check = async () => {
    const problem = validateSupabaseConfig(url, key);
    if (problem) return setNote(problem);
    setBusy(true);
    setNote("Zkouším připojení…");
    setNote(CONNECTION_TEXT[await testSupabase(url, key)]);
    setBusy(false);
  };

  const save = () => {
    const problem = validateSupabaseConfig(url, key);
    if (problem) return setNote(problem);
    updateSettings({ supabaseUrl: url.replace(/\/+$/, ""), supabaseKey: key });
    // Klient Supabase vzniká při startu aplikace
    window.location.reload();
  };

  return (
    <div className="group pad">
      <label htmlFor="sb-url">Adresa projektu Supabase</label>
      <input
        id="sb-url"
        type="url"
        inputMode="url"
        autoCapitalize="off"
        spellCheck={false}
        value={url}
        placeholder={DEFAULT_SUPABASE_URL}
        onChange={(e) => setUrl(e.target.value.trim())}
      />
      <label htmlFor="sb-key">Veřejný klíč (publishable / anon)</label>
      <Secret id="sb-key" value={key} placeholder="Výchozí klíč aplikace" onChange={setKey} />
      {note && <p role="status">{note}</p>}
      <div className="btn-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
          Vyzkoušet
        </button>
        <button type="button" className="btn primary" disabled={!changed} onClick={save}>
          Uložit a načíst znovu
        </button>
      </div>
    </div>
  );
};

type Reset = "done" | "results" | "ink" | "pdf" | "all" | "account";
const RESETS: Array<{ what: Reset; title: string; ask: string }> = [
  { what: "done", title: "Smazat označení Hotovo", ask: "Zmizí všechny zelené fajfky v tomhle zařízení." },
  { what: "results", title: "Smazat výsledky kontrol", ask: "Zmizí body a vyhodnocení všech testů v tomhle zařízení." },
  { what: "ink", title: "Smazat všechno psaní", ask: "Zmizí psaní i záznamové archy všech testů v tomhle zařízení." },
  { what: "pdf", title: "Smazat stažené testy", ask: "Testy se při otevření stáhnou znovu." },
  { what: "all", title: "Smazat všechna data", ask: "Zmizí všechno včetně klíčů, nastavení a přihlášení v tomhle zařízení." },
  { what: "account", title: "Smazat data z účtu", ask: "Z účtu i z tohohle zařízení zmizí psaní, výsledky, hotové testy i klíče. Vrátit to nepůjde." },
];

const Data: React.FC = () => {
  const user = userStore.use();
  const [asking, setAsking] = useState<Reset | null>(null);
  const [failed, setFailed] = useState(false);

  const run = async (what: Reset) => {
    try {
      if (what === "account" && user) await deleteAccountData(user);
      if ((what === "all" || what === "account") && user) await supabase.auth.signOut({ scope: "local" });
      await resetLocal(what === "account" ? "all" : what);
      window.location.reload();
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="group">
      {RESETS.filter((r) => user || r.what !== "account").map((r) =>
        asking === r.what ? (
          <div className="set-row wrap" key={r.what}>
            <span className="row-main">
              <span>{r.ask}</span>
              {user && r.what !== "pdf" && r.what !== "account" && (
                <span className="row-sub">Co už je uložené v účtu, se po přihlášení vrátí.</span>
              )}
              {failed && <span role="alert">Smazání se nepovedlo.</span>}
            </span>
            <span className="btn-row">
              <button type="button" className="btn" onClick={() => setAsking(null)}>
                Zpět
              </button>
              <button type="button" className="btn danger" onClick={() => void run(r.what)}>
                Smazat
              </button>
            </span>
          </div>
        ) : (
          <button type="button" className="set-row danger-text" key={r.what} onClick={() => setAsking(r.what)}>
            {r.title}
          </button>
        ),
      )}
    </div>
  );
};

export const SettingsSheet: React.FC<{
  /** Otevřené kvůli chybějícímu klíči: ukáže návod a po uložení se zavře. */
  forKey: boolean;
  onClose: () => void;
}> = ({ forKey, onClose }) => {
  const s = useSettings();
  const user = userStore.use();
  const dialog = useRef<HTMLDialogElement>(null);
  const keyForm = useRef<HTMLFormElement>(null);
  const saved = activeKey(s);
  const ai = PROVIDERS[s.provider];
  const [key, setKey] = useState(saved);
  const [models, setModels] = useState<string[]>([]);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    if (forKey) keyForm.current?.scrollIntoView();
  }, [forKey]);

  // Klíč z účtu se může načíst nebo po odhlášení zmizet i s otevřeným Nastavením.
  useEffect(() => setKey(saved), [saved, s.provider]);

  const chooseProvider = (provider: Provider) => {
    setAiNote(null);
    updateSettings({ provider });
    if (user && s.keyFromAccount) void saveAccountKeys(user, { provider });
  };

  const saveKey = async () => {
    const { provider } = s;
    const keys = { [provider]: key };
    const where = user ? "v účtu" : "v tomhle zařízení";
    setChecking(true);
    try {
      let note = "Klíč je smazaný.";
      let works = Boolean(key);
      if (key) {
        setAiNote("Ověřuji klíč…");
        note = `Klíč funguje a je uložený ${where}.`;
        if (provider === "gemini") setModels(await listModels(key));
        else if (provider === "claude") await checkClaudeKey(key);
        else if (!(await checkCompatKey(provider, key))) {
          works = false;
          note = `Klíč je uložený ${where}, ale chybí na něm kredit. Dobij ho na stránce ${ai.name}.`;
        }
      }
      if (user ? await saveAccountKeys(user, { provider, keys }) : updateSettings({ keys: { ...s.keys, ...keys } })) {
        setAiNote(note);
        if (forKey && works) dialog.current?.close();
      } else setAiNote("Klíč se nepodařilo uložit. Zkus to znovu s internetem.");
    } catch (err) {
      setAiNote(err instanceof Error ? err.message : "Klíč se nepodařilo ověřit.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="settings glass"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <div className="settings-inner">
        <header className="sheet-head">
          <h2 id="settings-title">Nastavení</h2>
          <button type="button" className="icon-btn" onClick={() => dialog.current?.close()} aria-label="Zavřít nastavení">
            <X size={20} />
          </button>
        </header>
        <div className="settings-body">
          <h3>Rozbor chyb a kontrola od AI</h3>
          <div className="group">
            <ProviderChoice onChange={chooseProvider} />
          </div>
          <p className="help">
            Nejlepší je vložit klíč k OpenRouteru i Gemini. Když jednomu dojde limit, použije se druhý.
          </p>
          <form
            ref={keyForm}
            className="group pad"
            onSubmit={(e) => {
              e.preventDefault();
              void saveKey();
            }}
          >
            {forKey && (
              <p>
                Rozbor chyby dělá AI a ta potřebuje klíč. Níž je návod, jak ho získat. Obyčejné rady
                k úlohám fungují i bez něj.
              </p>
            )}
            <label htmlFor="ai-key">{ai.name} API klíč</label>
            <Secret id="ai-key" value={key} placeholder={ai.placeholder} onChange={setKey} />
            <p className="help">{user
                ? "Ukládá se do tvého účtu a po přihlášení funguje i jinde. "
                : "Zůstává jen v tomhle zařízení. Když se přihlásíš, může být uložený v účtu. "}
              Označené části a kontrolované testy se posílají {ai.sentTo}.</p>
            {aiNote && <p role="status">{aiNote}</p>}
            <div className="btn-row">
              <button type="submit" className="btn primary" disabled={checking || (!key && !saved)}>
                Ověřit a uložit
              </button>
            </div>
            <KeyGuide key={s.provider} provider={s.provider} open={!saved} />
            {s.provider === "gemini" && (<>
            <label htmlFor="ai-model">Model</label>
            <select id="ai-model" value={s.geminiModel} onChange={(e) => updateSettings({ geminiModel: e.target.value })}>
              {[...new Set([DEFAULT_MODEL, s.geminiModel, ...models])].map((m) => (
                <option key={m} value={m}>
                  {m === DEFAULT_MODEL ? "Automaticky (nejnovější Flash)" : m}
                </option>
              ))}
            </select>
            </>)}
          </form>
          <div className="group">
            <Choice<ExplainStyle>
              label="Jak radit"
              value={s.explainStyle}
              onChange={(explainStyle) => updateSettings({ explainStyle })}
              options={(Object.keys(STYLE_LABEL) as ExplainStyle[]).map((value) => ({ value, ...STYLE_LABEL[value] }))}
            />
          </div>
          <div className="group">
            <Toggle
              title="Poradit hned po označení"
              hint="Bez potvrzení tlačítkem, AI se spustí až na tvoje klepnutí"
              checked={s.autoExplain}
              onChange={(autoExplain) => updateSettings({ autoExplain })}
            />
          </div>

          <h3>Psaní a zobrazení</h3>
          <div className="group">
            <Choice<FingerMode>
              label="Prst na testu"
              value={s.finger}
              onChange={(finger) => updateSettings({ finger })}
              options={[
                { value: "auto", title: "Automaticky", hint: "Jakmile použiješ Apple Pencil, prst jen posouvá" },
                { value: "pen-only", title: "Prst jen posouvá", hint: "Píše se pouze tužkou nebo myší" },
                { value: "draw", title: "Prst i píše", hint: "Posouvá se dvěma prsty" },
              ]}
            />
          </div>
          <div className="group">
            <Toggle
              title="Tloušťka podle přítlaku"
              checked={s.pressure}
              onChange={(pressure) => updateSettings({ pressure })}
            />
          </div>
          <div className="group">
            <Choice<Paper>
              label="Papír"
              value={s.paper}
              onChange={(paper) => updateSettings({ paper })}
              options={[
                { value: "white", title: "Bílý", hint: "Přesně jako vytištěný test" },
                { value: "dark", title: "Černý", hint: "Na večer, otočená světlost" },
              ]}
            />
          </div>

          <h3>Účet</h3>
          <Account />
          <Database />

          <h3>Data v zařízení</h3>
          <Data />
          <LegalLinks />
        </div>
      </div>
    </dialog>
  );
};
