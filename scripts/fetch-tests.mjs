// Stáhne oficiální PDF testů (zadání, klíče i záznamové archy) podle cermat_urls.json do public/tests.
// Už stažené soubory přeskočí. Přidání testu = nový záznam v cermat_urls.json.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const items = JSON.parse(fs.readFileSync(path.join(root, "scripts/cermat_urls.json"), "utf8"));
const outDir = path.join(root, "public/tests");
const isPdf = (buf) => buf.subarray(0, 1024).includes("%PDF-");

async function download(item) {
  const dest = path.join(outDir, item.subject, item.suggested_filename);
  if (fs.existsSync(dest) && isPdf(fs.readFileSync(dest))) return "skipped";
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    try {
      const res = await fetch(item.url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!isPdf(buf)) throw new Error("odpověď není PDF");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      return "downloaded";
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

const queue = [...items];
const count = { downloaded: 0, skipped: 0 };
const failed = [];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        count[await download(item)]++;
      } catch (err) {
        failed.push(item);
        console.error(`CHYBA ${item.subject}/${item.suggested_filename}: ${err.message}`);
      }
    }
  }),
);

console.log(`Staženo ${count.downloaded}, přeskočeno ${count.skipped}, selhalo ${failed.length}.`);
// Jeden mrtvý odkaz nasazení nezastaví, hromadný výpadek ano.
if (failed.length > items.length * 0.05) process.exit(1);
