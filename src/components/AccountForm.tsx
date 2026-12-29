import React, { useState } from "react";
import { Link } from "react-router-dom";
import { signIn, signUp } from "../lib/account";

const TEXT = {
  login: { submit: "Přihlásit", other: "Vytvořit účet" },
  register: { submit: "Zaregistrovat", other: "Už mám účet" },
};
export type AccountMode = keyof typeof TEXT;

/** Přihlášení i registrace; po úspěchu se o zbytek postará synchronizace. */
export const AccountForm: React.FC<{ initial?: AccountMode }> = ({ initial = "login" }) => {
  const [mode, setMode] = useState<AccountMode>(initial);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const submit = async () => {
    if (!name.trim() || password.length < 6) {
      setNote("Vyplň jméno nebo e-mail a heslo (aspoň 6 znaků).");
      return;
    }
    setBusy(true);
    setNote(null);
    setNote(await (mode === "login" ? signIn : signUp)(name, password));
    setBusy(false);
  };

  return (
    <form
      className="group pad"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="acc-mail">Jméno nebo e-mail</label>
      <input
        id="acc-mail"
        type="text"
        autoComplete="username"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <label htmlFor="acc-pass">Heslo</label>
      <input
        id="acc-pass"
        type="password"
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {note && <p role="status">{note}</p>}
      {mode === "register" && (
        <p className="help">
          Registrací přijímáš <Link to="/podminky">podmínky</Link>. Co se ukládá, popisuje stránka{" "}
          <Link to="/soukromi">Soukromí a cookies</Link>. Do 15 let je potřeba souhlas rodiče.
        </p>
      )}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={busy}>
          {TEXT[mode].submit}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            setNote(null);
          }}
        >
          {TEXT[mode].other}
        </button>
      </div>
    </form>
  );
};
