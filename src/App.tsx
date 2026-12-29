import React, { Suspense, lazy, useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { LibraryPage } from "./components/LibraryPage";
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

export const App: React.FC = () => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = () => setSettingsOpen(true);
  const entered = entryStore.use();

  useEffect(blockPageZoom, []);
  useEffect(initSync, []);
  // Po odhlášení se Nastavení zavře, ať po dalším vstupu nevyskočí.
  useEffect(() => {
    if (!entered) setSettingsOpen(false);
  }, [entered]);

  if (!entered) return <Welcome />;
  return (
    <HashRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<LibraryPage onOpenSettings={openSettings} />} />
          <Route path="/test/:testId" element={<TestViewer onOpenSettings={openSettings} />} />
          <Route path="/trenink/*" element={<TrainerApp onOpenSettings={openSettings} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
    </HashRouter>
  );
};

export default App;
