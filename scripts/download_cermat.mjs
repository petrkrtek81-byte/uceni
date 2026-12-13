import fs from "node:fs";
import path from "node:path";

const URLS_PATH = path.resolve(import.meta.dirname, "cermat_urls.json");
const BASE_DIR =
  process.env.CERMAT_DIR ||
  path.join(process.env.USERPROFILE || "", "Desktop", "CERMAT_testy");

async function downloadFile(url, destPath) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 1000) {
    return "skipped";
  }
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CERMAT-Trenazer/1.0",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return "downloaded";
}

async function main() {
  const items = JSON.parse(fs.readFileSync(URLS_PATH, "utf8"));
  const czechOnly = items.filter(
    (item) => !/_ua\b|_pl\b/i.test(item.term || "") && !/_ua_|_pl_/i.test(item.suggested_filename || ""),
  );

  const mathDir = path.join(BASE_DIR, "Matematika");
  const cjDir = path.join(BASE_DIR, "Cestina");
  fs.mkdirSync(mathDir, { recursive: true });
  fs.mkdirSync(cjDir, { recursive: true });

  console.log(`Stahuji ${czechOnly.length} PDF souborů do ${BASE_DIR}...`);

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  const CONCURRENCY = 5;
  let cursor = 0;

  async function worker() {
    while (cursor < czechOnly.length) {
      const idx = cursor++;
      const item = czechOnly[idx];
      const subDir = item.subject === "matematika" ? mathDir : cjDir;
      const dest = path.join(subDir, item.suggested_filename);
      try {
        const status = await downloadFile(item.url, dest);
        if (status === "downloaded") downloaded++;
        else skipped++;
      } catch (err) {
        failed++;
        console.error(`[FAIL] ${item.suggested_filename}: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  console.log(`Hotovo! Staženo: ${downloaded}, Přeskočeno: ${skipped}, Selhalo: ${failed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
