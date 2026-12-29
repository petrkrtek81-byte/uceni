import React, { Suspense, lazy, useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { LibraryPage } from "./components/LibraryPage";
import { PrivacyPage, TermsPage } from "./components/Legal";
import { SettingsSheet } from "./components/SettingsSheet";
import { Welcome } from "./components/Welcome";
import { entryStore, initSync } from "./lib/testStore";

const TestViewer = lazy(() =>
  import("./viewer/TestViewer").then((m) => ({ default: m.TestViewer })),
);
const TrainerApp = lazy(() => import("./TrainerApp"));

/** Zoom patří jen dovnitř testu: zablokuje přiblížení celé stránky. */
function blockPageZoom() {
  const stop = (e: Event) => e.preventDefault();
  const multiTouch = (e: TouchEvent) => {
    if (e.touches.length > 1 && e.cancelable) e.preventDefault();
  };
  const ctrlWheel = (e: WheelEvent) => {
    if (e.ctrlKey) e.preventDefault();
  };
  const opts = { passive: false } as const;
  document.addEventListener("gesturestart", stop, opts);
  document.addEventListener("gesturechange", stop, opts);
  document.addEventListener("touchmove", multiTouch, opts);
  document.addEventListener("wheel", ctrlWheel, opts);
  return () => {
    document.removeEventListener("gesturestart", stop);
    document.removeEventListener("gesturechange", stop);
    document.removeEventListener("touchmove", multiTouch);
    document.removeEventListener("wheel", ctrlWheel);
  };
}

const Loading = () => (
  <div className="message" role="status">
    <span className="spinner" />
  </div>
);

const Main: React.FC = () => {
  const [settings, setSettings] = useState<"closed" | "open" | "key">("closed");
  const openSettings = () => setSettings("open");
  /** Rovnou k návodu na klíč; po uložení klíče se Nastavení samo zavře. */
  const askForKey = () => setSettings("key");
  const entered = entryStore.use();

  // Po odhlášení se Nastavení zavře, ať po dalším vstupu nevyskočí.
  useEffect(() => {
    if (!entered) setSettings("closed");
  }, [entered]);

  if (!entered) return <Welcome />;
  return (
    <>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<LibraryPage onOpenSettings={openSettings} />} />
          <Route path="/test/:testId" element={<TestViewer onOpenSettings={openSettings} onNeedKey={askForKey} />} />
          <Route path="/trenink/*" element={<TrainerApp onOpenSettings={openSettings} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {settings !== "closed" && (
        <SettingsSheet forKey={settings === "key"} onClose={() => setSettings("closed")} />
      )}
    </>
  );
};

export const App: React.FC = () => {
  useEffect(blockPageZoom, []);
  useEffect(initSync, []);
  return (
    <HashRouter>
      <Routes>
        {/* Dostupné i bez vstupu do aplikace. */}
        <Route path="/soukromi" element={<PrivacyPage />} />
        <Route path="/podminky" element={<TermsPage />} />
        <Route path="*" element={<Main />} />
      </Routes>
    </HashRouter>
  );
};

export default App;
