# CERMAT Trenažér (Matematika & Český jazyk)

Moderní interaktivní trenažér pro přípravu na jednotné přijímací zkoušky CERMAT (4leté obory) s kreslicí plochou na počítání a AI kontrolou postupu přes Gemini API.

## Struktura projektu

- `src/` – React + TypeScript + Vite + Tailwind CSS + KaTeX + `HashRouter`
- `supabase/migrations/001_initial_schema.sql` – tabulky `missions`, `questions`, `user_progress` a RLS politiky
- `supabase/functions/gemini-tutor/index.ts` – Supabase Edge Function pro akce `explain` a `check_canvas` (s automatickým přepínáním Gemini modelů při vyčerpání kvóty)
- `scripts/download_cermat.mjs` – hromadné stažení PDF z `prijimacky.cermat.gov.cz` do `Desktop/CERMAT_testy`
- `scripts/parse_cermat.py` & `scripts/parse_cermat.mjs` – převod PDF dvojic (zadání + klíč) do `cermat_questions.json`
- `scripts/import_to_supabase.mjs` – nahrání misí a otázek do Supabase
- `.github/workflows/deploy.yml` – automatický deploy na GitHub Pages

## Lokální spuštění

```bash
npm install
cp .env.example .env.local
# doplňte VITE_SUPABASE_URL a VITE_SUPABASE_ANON_KEY
npm run dev
```

## Nasazení na GitHub Pages

1. Nahrajte repozitář na GitHub (`https://github.com/petrkrtek81-byte/uceni.git`, větev `main`).
2. V repozitáři otevřete **Settings → Pages** a v sekci **Build and deployment → Source** vyberte **GitHub Actions**.
3. (Volitelně) v **Settings → Secrets and variables → Actions** nastavte `VITE_SUPABASE_URL` a `VITE_SUPABASE_ANON_KEY`.
4. Po každém `git push` na `main` se aplikace automaticky sestaví a nasadí.
