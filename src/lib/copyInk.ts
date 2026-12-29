import type { Subject } from "../types";
import type { Part } from "./aiCore";
import { generate, parseJsonReply } from "./gemini";
import { cropInk, type Handwriting } from "./paperArch";
import { CHECK_INK, type LoadedDoc } from "./pdf";

const SCHEMA = {
  type: "OBJECT",
  properties: {
    policka: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { id: { type: "STRING" }, text: { type: "STRING" } },
        propertyOrdering: ["id", "text"],
        required: ["id", "text"],
      },
    },
  },
  required: ["policka"],
};

const SYSTEM = `Přepisuješ rukopis žáka ze záznamového archu na tiskací text. Rukopis je PURPUROVOU barvou, černý tisk je jen předtištěný text archu.
- Přepiš přesně to, co je napsané, i když je to špatně. Nic neopravuj, nepočítej, nedoplňuj a nehádej. Pravopisné chyby nech.
- Dávej pozor na podobné znaky: 1 a 7, 4 a 9, 5 a S, 0 a O, desetinná čárka, minus, i/y, háčky a čárky.
- Matematiku piš obyčejnými znaky bez LaTeXu: zlomek „3/4“, mocnina „x²“, krát „·“, odmocnina „√“, desetinná čárka.
- Když je v políčku celý postup, přepiš jen konečný výsledek (poslední řádek, podtržený nebo orámovaný výsledek).
- U políčka „podmět: / přísudek:“ napiš „podmět: …; přísudek: …“. Víc slov pod sebou odděl čárkou a mezerou.
- Přeškrtnuté vynech. Co nejde přečíst, vrať jako prázdný text.
- Vrať každé políčko právě jednou, s jeho číslem.`;

/** Pošle AI obrázky napsaných políček a vrátí jejich přepis podle čísla úlohy. */
export async function copyInk(
  subject: Subject,
  doc: LoadedDoc,
  list: Handwriting[],
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const parts: Part[] = [
    { text: `Předmět: ${subject === "matematika" ? "matematika" : "český jazyk"}. Následují políčka.` },
  ];
  // Pár obrázků s víc políčky projde i u AI, které berou jen málo příloh.
  for (let i = 0; i < list.length; i += 6) {
    const crops: Array<[string, HTMLCanvasElement]> = [];
    for (const h of list.slice(i, i + 6)) {
      crops.push([h.item.id, await cropInk(doc, h.field, h.own, CHECK_INK)]);
      signal.throwIfAborted();
    }
    const sheet = document.createElement("canvas");
    const head = 44;
    sheet.width = Math.max(500, ...crops.map(([, c]) => c.width));
    sheet.height = crops.reduce((n, [, c]) => n + c.height + head + 16, 0);
    const ctx = sheet.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.font = "bold 26px sans-serif";
    let y = 0;
    for (const [id, c] of crops) {
      ctx.fillStyle = "#e4ecff";
      ctx.fillRect(0, y, sheet.width, head);
      ctx.fillStyle = "#0050ff";
      ctx.fillText(`Políčko ${id}`, 12, y + 31);
      ctx.drawImage(c, 0, y + head + 8);
      y += c.height + head + 16;
      c.width = c.height = 0; // Safari uvolní paměť hned
    }
    const data = sheet.toDataURL("image/jpeg", 0.9).split(",")[1];
    sheet.width = sheet.height = 0;
    parts.push({ inline_data: { mime_type: "image/jpeg", data } });
  }
  parts.push({ text: `Přepiš políčka: ${list.map((h) => h.item.id).join(", ")}.` });

  const reply = await generate([{ role: "user", parts }], () => {}, signal, {
    system: SYSTEM,
    schema: SCHEMA,
    maxTokens: 8000,
    quick: true,
  });
  const raw = parseJsonReply<{ policka: Array<{ id: string; text: string }> }>(reply.text, SCHEMA);
  return Object.fromEntries(
    raw.policka.map((p) => [p.id.replace(/^políčko\s*/i, "").replace(/\.$/, "").trim(), p.text.trim()]),
  );
}
