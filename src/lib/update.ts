const TRIED_KEY = "uceni_update_tried";

/** Adresa hlavního skriptu; po každém nasazení má jiný otisk v názvu. */
const entryOf = (doc: Document) =>
  doc.querySelector('script[type="module"][src*="assets/"]')?.getAttribute("src") ?? null;

/**
 * Safari i aplikace na ploše umí držet starou stránku. Při startu a při návratu
 * do přehledu se proto zeptá serveru a novou verzi načte. Otevřený test při
 * návratu neruší.
 */
export function initUpdates() {
  const current = entryOf(document);
  if (!current) return; // vývojový server

  const check = async () => {
    try {
      const page = location.pathname + location.search;
      const res = await fetch(page, { cache: "reload" });
      if (!res.ok) return;
      const latest = entryOf(new DOMParser().parseFromString(await res.text(), "text/html"));
      if (!latest || latest === current || sessionStorage.getItem(TRIED_KEY) === latest) return;
      sessionStorage.setItem(TRIED_KEY, latest); // nejvýš jeden pokus na verzi
      location.reload();
    } catch {
      // bez internetu běží dál to, co je v zařízení
    }
  };
  void check();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !location.hash.startsWith("#/test/")) void check();
  });
}
