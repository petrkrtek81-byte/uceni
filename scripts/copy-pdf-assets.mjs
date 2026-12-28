// Zkopíruje pomocné soubory pdf.js (znakové mapy, fonty, dekodéry) do public/pdfjs.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "public/pdfjs");
fs.rmSync(out, { recursive: true, force: true });
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  fs.cpSync(path.join(root, "node_modules/pdfjs-dist", dir), path.join(out, dir), {
    recursive: true,
  });
}
