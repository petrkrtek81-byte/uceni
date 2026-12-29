import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, X } from "lucide-react";
import { accountName, loginEmail, saveAccountKey } from "../lib/account";
import { STYLE_LABEL, listModels } from "../lib/gemini";
import {
  DEFAULT_MODEL,
  updateSettings,
  useSettings,
  type ExplainStyle,
  type FingerMode,
  type Paper,
} from "../lib/settings";
import {
  DEFAULT_SUPABASE_URL,
  supabase,
  testSupabase,
  validateSupabaseConfig,
  type ConnectionStatus,
} from "../lib/supabase";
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

const Account: React.FC = () => {
  const user = userStore.use();
  const sync = syncStore.use();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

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

  const submit = async (register: boolean) => {
    if (!email.trim() || password.length < 6) {
      setNote("Vyplň jméno nebo e-mail a heslo (aspoň 6 znaků).");
      return;
    }
    if (register && !email.includes("@")) {
      setNote("Pro nový účet je potřeba e-mail.");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const creds = { email: loginEmail(email), password };
      const { data, error } = register
        ? await supabase.auth.signUp(creds)
        : await supabase.auth.signInWithPassword(creds);
      if (error) {
        if (/invalid login/i.test(error.message)) setNote("Jméno nebo heslo nesedí.");
        else if (/already registered/i.test(error.message)) setNote("Tenhle účet už existuje, přihlas se.");
        else if (/not confirmed/i.test(error.message)) setNote("Nejdřív potvrď odkaz v e-mailu.");
        else if (!error.status) setNote(CONNECTION_TEXT.unreachable);
        else setNote(`Nepovedlo se to: ${error.message}`);
      } else if (!data.session) {
        setNote("Účet je vytvořený. Potvrď ho odkazem, který přišel e-mailem.");
      }
    } catch {
      setNote(CONNECTION_TEXT.unreachable);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="group pad"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <p className="help">
        Bez účtu se vše ukládá v tomhle zařízení. S účtem se hotové testy, psaní i Gemini klíč přenesou i jinam.
      </p>
      <label htmlFor="acc-mail">Jméno nebo e-mail</label>
      <input id="acc-mail" type="text" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
      <label htmlFor="acc-pass">Heslo</label>
      <input id="acc-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {note && <p role="status">{note}</p>}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={busy}>
          Přihlásit
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void submit(true)}>
          Vytvořit účet
        </button>
      </div>
    </form>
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

type Reset = "done" | "results" | "ink" | "pdf" | "all";
const RESETS: Array<{ what: Reset; title: string; ask: string }> = [
  { what: "done", title: "Smazat označení Hotovo", ask: "Zmizí všechny zelené fajfky v tomhle zařízení." },
  { what: "results", title: "Smazat výsledky kontrol", ask: "Zmizí body a vyhodnocení všech testů v tomhle zařízení." },
  { what: "ink", title: "Smazat všechno psaní", ask: "Zmizí psaní ve všech testech v tomhle zařízení." },
  { what: "pdf", title: "Smazat stažené testy", ask: "Testy se při otevření stáhnou znovu." },
  { what: "all", title: "Smazat všechna data", ask: "Zmizí všechno včetně klíčů, nastavení a přihlášení v tomhle zařízení." },
];

const Data: React.FC = () => {
  const user = userStore.use();
  const [asking, setAsking] = useState<Reset | null>(null);
  const [failed, setFailed] = useState(false);

  const run = async (what: Reset) => {
    try {
      if (what === "all" && user) await supabase.auth.signOut({ scope: "local" });
      await resetLocal(what);
      window.location.reload();
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="group">
      {RESETS.map((r) =>
        asking === r.what ? (
          <div className="set-row wrap" key={r.what}>
            <span className="row-main">
              <span>{r.ask}</span>
              {user && r.what !== "pdf" && (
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

export const SettingsSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const s = useSettings();
  const user = userStore.use();
  const dialog = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState(s.geminiKey);
  const [models, setModels] = useState<string[]>([]);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Klíč z účtu se může načíst nebo po odhlášení zmizet i s otevřeným Nastavením.
  useEffect(() => setKey(s.geminiKey), [s.geminiKey]);

  const saveKey = async () => {
    if (!key) {
      if (user && !(await saveAccountKey(user, ""))) {
        setAiNote("Klíč v účtu se nepodařilo smazat. Zkus to znovu s internetem.");
        return;
      }
      updateSettings({ geminiKey: "", keyFromAccount: false, deviceKey: "" });
      setAiNote("Klíč je smazaný.");
      return;
    }
    setChecking(true);
    setAiNote("Ověřuji klíč…");
    try {
      setModels(await listModels(key));
      if (user && (await saveAccountKey(user, key))) {
        setAiNote("Klíč funguje a je uložený v účtu.");
        return;
      }
      setAiNote(
        updateSettings({ geminiKey: key, keyFromAccount: false })
          ? "Klíč funguje a je uložený v tomhle zařízení."
          : "Klíč funguje, ale prohlížeč ho nedovolil uložit.",
      );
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
          <h3>Rady od AI</h3>
          <form
            className="group pad"
            onSubmit={(e) => {
              e.preventDefault();
              void saveKey();
            }}
          >
            <label htmlFor="ai-key">Gemini API klíč</label>
            <Secret id="ai-key" value={key} placeholder="Vlož klíč z Google AI Studia" onChange={setKey} />
            <p className="help">{user
                ? "Ukládá se do tvého účtu a po přihlášení funguje i jinde. "
                : "Zůstává jen v tomhle zařízení. Když se přihlásíš, může být uložený v účtu. "}
              Označená část testu se posílá do služby Google Gemini.</p>
            {aiNote && <p role="status">{aiNote}</p>}
            <div className="btn-row">
              <button type="submit" className="btn primary" disabled={checking || (!key && !s.geminiKey)}>
                Ověřit a uložit
              </button>
            </div>
            <label htmlFor="ai-model">Model</label>
            <select id="ai-model" value={s.geminiModel} onChange={(e) => updateSettings({ geminiModel: e.target.value })}>
              {[...new Set([DEFAULT_MODEL, s.geminiModel, ...models])].map((m) => (
                <option key={m} value={m}>
                  {m === DEFAULT_MODEL ? "Automaticky (nejnovější Flash)" : m}
                </option>
              ))}
            </select>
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
              hint="Bez potvrzení tlačítkem"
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
        </div>
      </div>
    </dialog>
  );
};
