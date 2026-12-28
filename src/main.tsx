import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initGlass } from "./lib/glass";
import "./index.css";

initGlass();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
