#!/usr/bin/env python3
"""
Parses paired CERMAT PDFs (zadani + klic) from Desktop/CERMAT_testy/{Matematika,Cestina}
using Gemini API with automatic model fallback on quota/rate-limit errors,
saving results incrementally to Desktop/CERMAT_testy/cermat_questions.json.
"""

import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

MODEL_CHAIN = [
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-pro-latest",
]

PROMPT_TEMPLATE = """Jsi expert na české přijímací zkoušky CERMAT (4leté obory středních škol).
Dostáváš dvě PDF přílohy ze stejného testu:
1. Testové zadání ({zadani_name})
2. Klíč správných odpovědí ({klic_name})

Úkol: Převeď VŠECHNY úlohy z tohoto testu do čistého JSON pole objektů podle zadaného schématu.
Pravidla:
- `subject`: musí být přesně "{subject}".
- `topic_tag`: konkrétní české podtéma (např. "Obsahy a obvody složených obrazců", "Lineární rovnice", "Procenta", "Slovní úlohy", "Pravopis", "Větná skladba", "Porozumění textu", "Tvarosloví").
- `source_year`: "{source_year}".
- `question_number`: pořadové číslo úlohy (celé číslo, např. 1, 2, 3...). Pokud má úloha podúlohy (např. 4.1, 4.2 nebo A/B/C/D v ANO-NE bloku), rozděl podúlohy na samostatné položky se stejným nebo postupným číslem tak, aby každá měla jednoznačnou správnou odpověď.
- `question_text`: přesné, úplné zadání úlohy (včetně případného výchozího textu u češtiny, aby šla úloha řešit samostatně). Všechny matematické výrazy, zlomky, mocniny a rovnice zapiš v LaTeXu pro KaTeX (`$...$` nebo `$$...$$`).
- `diagram_svg`: pokud úloha obsahuje geometrický nákres, graf nebo schéma nutné k řešení, vytvoř čistý, čitelný inline `<svg viewBox="0 0 360 240" ...>...</svg>` nákres podle PDF s popisky bodů, délek a úhlů. Jinak `null`.
- `answer_type`:
  - `"input"` pro otevřené úlohy (číselný nebo krátký textový výsledek)
  - `"abcd"` pro úlohy s výběrem možností (A, B, C, D / příp. E, F)
  - `"ano_ne"` pro úlohy typu ANO / NE (posuzování tvrzení)
- `options`: pro `"abcd"` pole řetězců (např. `["A) 12", "B) 15", "C) 18", "D) 24"]`), pro `"ano_ne"` `["ANO", "NE"]`, pro `"input"` `null`.
- `correct_answer`: přesná správná odpověď podle klíče (u `"abcd"` např. `"B"`, u `"ano_ne"` `"ANO"` nebo `"NE"`, u `"input"` hlavní tvar výsledku).
- `accepted_variants`: pole přijatelných variant zápisu správné odpovědi (např. `["40", "40 cm2", "40 cm²", "40,0"]` nebo `["B", "b"]`).
- `explanation`: stručný, ale srozumitelný postup řešení krok za krokem v češtině (matematiku piš v `$...$`).

Vrať pouze validní JSON pole objektů."""


def should_fallback(status_code: int, body: str) -> bool:
    if status_code in (404, 429, 500, 503):
        return True
    lower = body.lower()
    return any(
        token in lower
        for token in ("quota", "resource_exhausted", "rate limit", "overloaded", "not found")
    )


def format_source_year(filename: str) -> str:
    stem = Path(filename).stem
    year_match = re.search(r"(20\d{2})", stem)
    year = year_match.group(1) if year_match else "Neznámý ročník"
    lower = stem.lower()
    if "ilustrac" in lower:
        term = "ilustrační test"
    elif "nahrad" in lower:
        m = re.search(r"nahrad\w*[_-]?(\d)", lower)
        term = f"{m.group(1)}. náhradní termín" if m else "náhradní termín"
    elif re.search(r"20\d{2}[_-](\d)", lower):
        m = re.search(r"20\d{2}[_-](\d)", lower)
        term = f"{m.group(1)}. termín"
    else:
        term = "řádný termín"
    return f"CERMAT {year} – {term}"


def call_gemini(api_key: str, zadani_path: Path, klic_path: Path, subject: str, model_idx: int) -> tuple[list[dict], int]:
    zadani_b64 = base64.b64encode(zadani_path.read_bytes()).decode("ascii")
    klic_b64 = base64.b64encode(klic_path.read_bytes()).decode("ascii")
    source_year = format_source_year(zadani_path.name)

    prompt = PROMPT_TEMPLATE.format(
        zadani_name=zadani_path.name,
        klic_name=klic_path.name,
        subject=subject,
        source_year=source_year,
    )

    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": "application/pdf", "data": zadani_b64}},
                    {"inline_data": {"mime_type": "application/pdf", "data": klic_b64}},
                ],
            }
        ],
        "generationConfig": {
            "responseMimeType": "application/json",
            "temperature": 0.15,
        },
    }
    raw_body = json.dumps(payload).encode("utf-8")

    idx = model_idx
    while idx < len(MODEL_CHAIN):
        model = MODEL_CHAIN[idx]
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=raw_body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                resp_json = json.loads(resp.read().decode("utf-8"))
                text = "".join(
                    p.get("text", "")
                    for p in resp_json.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                ).strip()
                parsed = json.loads(text)
                if not isinstance(parsed, list):
                    raise ValueError("Gemini did not return a JSON array")
                return parsed, idx
        except urllib.error.HTTPError as e:
            err_text = e.read().decode("utf-8", errors="replace")
            print(f"  [!] Model {model} HTTP {e.code}: {err_text[:200]}")
            if should_fallback(e.code, err_text):
                idx += 1
                time.sleep(2)
                continue
            raise
        except Exception as e:
            print(f"  [!] Chyba při zpracování s {model}: {e}")
            idx += 1
            time.sleep(2)

    raise RuntimeError("Všechny modely Gemini selhaly nebo vyčerpaly kvótu.")


def find_pairs(folder: Path, subject: str) -> list[tuple[Path, Path, str]]:
    if not folder.exists():
        return []
    files = sorted(folder.glob("*.pdf"))
    by_prefix: dict[str, dict[str, Path]] = {}
    for f in files:
        name = f.name
        if name.endswith("_zadani.pdf"):
            key = name[: -len("_zadani.pdf")]
            by_prefix.setdefault(key, {})["zadani"] = f
        elif name.endswith("_klic.pdf"):
            key = name[: -len("_klic.pdf")]
            by_prefix.setdefault(key, {})["klic"] = f

    pairs = []
    for key, pair in sorted(by_prefix.items()):
        if "zadani" in pair and "klic" in pair:
            pairs.append((pair["zadani"], pair["klic"], subject))
        else:
            print(f"  [!] Neúplná dvojice v {folder.name}: {key}")
    return pairs


def main() -> None:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("Chybí proměnná prostředí GEMINI_API_KEY.", file=sys.stderr)
        sys.exit(1)

    desktop = Path.home() / "Desktop"
    base_dir = Path(os.environ.get("CERMAT_DIR", desktop / "CERMAT_testy"))
    output_file = base_dir / "cermat_questions.json"

    existing: list[dict] = []
    done_pairs: set[str] = set()
    if output_file.exists():
        existing = json.loads(output_file.read_text(encoding="utf-8"))
        for q in existing:
            if q.get("_pair_id"):
                done_pairs.add(q["_pair_id"])

    pairs = find_pairs(base_dir / "Matematika", "matematika") + find_pairs(
        base_dir / "Cestina", "cestina"
    )
    print(f"Nalezeno {len(pairs)} dvojic PDF (již zpracováno: {len(done_pairs)}).")

    model_idx = 0
    for zadani, klic, subject in pairs:
        pair_id = f"{subject}:{zadani.name}"
        if pair_id in done_pairs:
            print(f"[SKIP] {pair_id}")
            continue

        print(f"[PARSE] {pair_id} (model: {MODEL_CHAIN[model_idx]})")
        questions, model_idx = call_gemini(api_key, zadani, klic, subject, model_idx)
        for q in questions:
            q["_pair_id"] = pair_id
        existing.extend(questions)
        output_file.write_text(json.dumps(existing, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  -> Uloženo +{len(questions)} úloh (celkem {len(existing)}).")
        time.sleep(1.5)


if __name__ == "__main__":
    main()
