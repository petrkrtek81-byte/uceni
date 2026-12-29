import React, { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { entryStore } from "../lib/testStore";
import { LegalLinks } from "./Legal";
import { Notices } from "./CookieNote";
import { AccountForm, type AccountMode } from "./AccountForm";

/** První obrazovka na zařízení a po odhlášení: účet, nebo bez něj. */
export const Welcome: React.FC = () => {
  const [mode, setMode] = useState<AccountMode | null>(null);
  return (
    <main className="welcome">
      <div className="welcome-card glass">
        {mode ? (
          <>
            <button type="button" className="btn back" onClick={() => setMode(null)}>
              <ChevronLeft size={20} />
              Zpět
            </button>
            <h1>{mode === "login" ? "Přihlášení" : "Registrace"}</h1>
            <AccountForm initial={mode} key={mode} />
          </>
        ) : (
          <>
            <img src="./icon-180.png" alt="" width={84} height={84} />
            <h1>Testy CERMAT</h1>
            <p>S účtem se psaní, výsledky i klíč pro AI přenesou na každé zařízení.</p>
            <button type="button" className="btn primary" onClick={() => setMode("login")}>
              Přihlásit se
            </button>
            <button type="button" className="btn" onClick={() => setMode("register")}>
              Zaregistrovat se
            </button>
            <button type="button" className="btn plain" onClick={() => entryStore.enterAsGuest()}>
              Pokračovat bez přihlášení
            </button>
          </>
        )}
      </div>
      <Notices />
      <LegalLinks />
    </main>
  );
};
