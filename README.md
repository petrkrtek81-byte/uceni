# Testy CERMAT

Čtečka všech 84 oficiálních testů jednotné přijímací zkoušky pro čtyřleté obory (matematika a čeština, 2015–2026) i s klíči. Do testu jde psát tužkou nebo prstem, s označenou úlohou Gemini poradí (řešení neprozradí) a celý test na konci zkontroluje a oboduje. Bílý papír v černém rozhraní ve stylu Apple Notes / Liquid Glass, laděno pro iPad s Apple Pencil.

## Spuštění

```bash
npm install
npm run tests:fetch   # stáhne PDF z webu CERMATu do public/tests (60 MB)
npm run dev
```

PDF nejsou v repozitáři. Při nasazení je stáhne a uloží do cache workflow `.github/workflows/deploy.yml`.

## Architektura

| Část | Soubor |
| --- | --- |
| Katalog a řazení testů | `src/lib/catalog.ts`, data v `scripts/cermat_urls.json` |
| Vykreslení PDF, volitelný černý papír, výřez pro AI | `src/lib/pdf.ts` |
| Úvodní strana: dva sloupce pokynů pod sebou | `src/data/cover-columns.json`, počítá `scripts/cover-columns.py` |
| Zoom, posun, tužka, výběr oblasti | `src/viewer/engine.ts` |
| Tahy pera | `src/lib/ink.ts` |
| Obrazovka testu a karta s radou | `src/viewer/TestViewer.tsx`, `src/viewer/ExplainSheet.tsx` |
| Gemini (styly, model, streamování) | `src/lib/gemini.ts` |
| Kontrola celého testu, body, silná a slabá místa | `src/lib/check.ts`, `src/viewer/ResultsSheet.tsx` |
| Hotové rady k úlohám (bez AI) | `public/rady/`, `src/lib/hints.ts`, vyrábí `scripts/hints/build.py` |
| Odpočet při čekání na AI, místo pro reklamu | `src/viewer/Waiting.tsx`, `src/lib/eta.ts`, `src/components/AdSlot.tsx` |
| Hotovo, kresby, výsledky a synchronizace | `src/lib/testStore.ts` |
| Nastavení | `src/lib/settings.ts`, `src/components/SettingsSheet.tsx` |
| Liquid Glass (lom na hraně, odlesk podle ukazatele) | `src/lib/glass.ts`, `.glass` v `src/index.css`; předloha [ektogamat/apple-liquid-glass](https://github.com/ektogamat/apple-liquid-glass) (MIT) |
| Trénink po úlohách (původní aplikace) | `src/TrainerApp.tsx` |

- **Zoom** mění jen transformaci kontejneru uvnitř testu, stránka webu se nepřibližuje. Tahy se ukládají v souřadnicích dokumentu (šířka stránky = 1000), proto sedí při každém přiblížení.
- **Data** jsou vždy nejdřív v zařízení (Hotovo v localStorage, kresby a stažená PDF v IndexedDB). Po přihlášení se Hotovo a kresby synchronizují do Supabase, vyhrává novější změna.
- **Záznamový arch** (`src/viewer/PaperArch.tsx`, `src/lib/paperArch.ts`, `src/lib/arch.ts`, `src/lib/answers.ts`): oficiální arch CERMATu k danému testu, píše se do něj tužkou. Tlačítko u úlohy ho otevře rovnou na jejím políčku a nahoře ukáže výřez úlohy. Křížky se poznají podle polohy tahů nebo se zadají klepnutím. Napsané odpovědi přepíše na tiskací AI (`src/lib/copyInk.ts`), člověk přepis potvrdí nebo opraví; bez klíče k AI si je přepíše sám. Polohy políček hledá `scripts/hints/archy.py`. Když arch nejde načíst, nahradí ho jednoduchý na klávesnici (`ArchSheet.tsx`). Kontrola podle klíče běží v zařízení, bez AI. Odpovědi z klíčů jsou v `public/odpovedi`, vyrábí je `scripts/hints/build.py` (Python s numpy, Pillow a scipy, navíc poppler-utils) a klíče, které se nedají přečíst strojově, jsou opsané v `scripts/hints/klice-rucne.txt`. Rýsování a volné odpovědi si člověk posoudí sám podle výřezu z klíče. Odpovědi se synchronizují jako řádek `<test>--arch`, psaní jako `<test>--archpsani`.
- **Náhradní úloha** je úloha stejného druhu z jiného testu (`public/odpovedi/druhy.json`). Odpověď na ni se nikam neukládá.
- **Kontrola psaní s AI** pošle zvolené AI obrázky stran i s vlastním psaním a oficiální klíč. Body sčítá aplikace. Úlohy, ke kterým AI radila, se nepočítají a po kontrole jsou žluté (dobře) nebo červené (špatně). Výsledky a místa s radou se synchronizují přes tabulku `test_annotations` jako řádky `<test>--vysledek` a `<test>--rady`.
- **Rady bez AI:** po označení se podle polohy na stránce najde úloha a hned se ukáže připravená rada. Rady na míru jsou v `scripts/hints/matematika-*.txt`, ostatní úlohy mají radu podle typu otázky z `scripts/hints/pravidla.py`. Po úpravě spusť `python3 scripts/hints/build.py` (potřebuje `pdftotext`). AI se spouští až tlačítkem.
- **Celé postupy bez AI:** tlačítko „Ukaž celý postup“ u rady a „Ukázat celý postup“ ve výsledcích. Jsou ke každé úloze všech testů v `scripts/hints/postupy/<test>.txt`, jeden řádek na úlohu: `id|krok|krok`. Každý krok končí tečkou. `build.py` ohlásí, když postup chybí nebo v něm není výsledek z klíče (slovní odpovědi v češtině nekontroluje).
- **Reklama** se ukazuje jen při čekání na AI a je vypnutá, dokud je `public/reklama.json` prázdný seznam. Zapneš ji položkou `[{"text": "Text reklamy", "odkaz": "https://…", "obrazek": "reklama/obrazek.png"}]`; obrázek není povinný a musí ležet ve složce `public`.
- **AI:** výchozí je bezplatný OpenRouter, vedle něj Gemini (`src/lib/gemini.ts`); když jednomu dojde limit, zastoupí ho druhý. Pod „Ostatní“ jsou placené DeepSeek (`src/lib/compat.ts` spolu s OpenRouterem) a Claude (`src/lib/claude.ts`). OpenRouter a DeepSeek nečtou PDF, klíč správných řešení dostávají jako obrázky a text.
- **Soukromí:** stránky `#/soukromi` a `#/podminky` jsou v `src/components/Legal.tsx`. Při změně ukládání dat nebo AI je uprav.
- **Klíče pro AI** se zadávají v Nastavení. Bez přihlášení zůstávají jen v zařízení, po přihlášení se uloží k účtu jako řádek `ucet--gemini` v `test_annotations`, který přečte jen vlastník. Do repozitáře nepatří.
- **Přihlášení jménem:** účet bez e-mailu má v Supabase adresu `<jméno>@uceni.invalid`. Z aplikace jde vytvořit, jen když je v Supabase vypnuté potvrzování e-mailu (**Authentication → Sign In / Providers → Email → Confirm email**); jinak registrace chce e-mail.

## Nový test

Přidej do `scripts/cermat_urls.json` záznam pro zadání a klíč, stáhni ho přes `npm run tests:fetch`, napiš postupy do `scripts/hints/postupy/<test>.txt` a spusť `python3 scripts/hints/build.py`. V aplikaci se objeví a zařadí sám.

## Supabase

Aplikace funguje i bez databáze. Pro synchronizaci mezi zařízeními:

1. V Supabase otevři **SQL Editor → New query**.
2. Vlož obsah `supabase/migrations/005_test_progress_and_annotations.sql` a dej **Run**. Migrace je samostatná a jde pustit opakovaně.
3. V aplikaci **Nastavení → Účet → Vyzkoušet** musí hlásit připravené tabulky. Pak vytvoř účet.
4. V **Authentication → URL Configuration** nastav Site URL na adresu aplikace, jinak odkaz v potvrzovacím e-mailu povede na localhost.

Migrace 001–004 a složka `supabase/functions` jsou potřeba jen pro sekci Trénink. Ta se v přehledu ukáže, až budou v databázi otázky.
