import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initGlass } from "./lib/glass";
import { initUpdates } from "./lib/update";
import "./index.css";

initGlass();
initUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
