/**
 * Liquid Glass – optika plovoucích prvků (.glass).
 *
 * Předlohou je github.com/ektogamat/apple-liquid-glass (MIT): lom světla na
 * zkosené hraně, rozklad barev a světlo, které sleduje ukazatel. Předloha to
 * počítá ve 3D scéně, která neumí lámat obsah stránky; tady stejnou práci
 * dělá SVG filtr přímo nad tím, co je pod sklem.
 *
 * Lom přes `backdrop-filter: url()` vykreslí jen prohlížeče s jádrem Chromium.
 * Jinde (Safari, tedy i každý prohlížeč na iPadu) zůstává rozmazání z CSS;
 * hrana a pohyblivý odlesk fungují všude.
 */

const SVG = "http://www.w3.org/2000/svg";
/** Větší panely se nelámou: nesou text a filtr by na nich stál zbytečný výkon. */
const MAX_HEIGHT = 200;
/** Posun obrazu na hraně v px pro červenou, zelenou a modrou (rozklad barev). */
const DISPERSION = [40, 36, 32];

function el(name: string, attrs: Record<string, string | number>, ...children: Element[]) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

/** Mapa posunu zaobleného skla: červená = vodorovně, zelená = svisle, 128 = beze změny. */
function lensMap(w: number, h: number, radius: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const r = Math.min(radius, w / 2, h / 2);
  const bevel = Math.min(20, w / 2, h / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2;
      const py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r);
      const qy = Math.abs(py) - (h / 2 - r);
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = r - corner - Math.min(Math.max(qx, qy), 0);
      // Směr kolmo k nejbližší hraně, ven ze skla.
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        nx = qx / (corner || 1);
        ny = qy / (corner || 1);
      } else if (qx > qy) nx = 1;
      else ny = 1;
      const t = Math.min(1, Math.max(0, 1 - depth / bevel));
      const bend = (1 - Math.sqrt(1 - t * t)) * 127;
      const i = (y * w + x) * 4;
      img.data[i] = 128 - Math.sign(px) * nx * bend;
      img.data[i + 1] = 128 - Math.sign(py) * ny * bend;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

function lensFilter(id: string, w: number, h: number, radius: number): Element {
  const channel = (i: number) =>
    [0, 1, 2]
      .map((row) => [0, 1, 2, 3, 4].map((c) => (row === i && c === i ? 1 : 0)).join(" "))
      .join(" ") + " 0 0 0 1 0";
  return el(
    "filter",
    {
      id,
      x: 0,
      y: 0,
      width: w,
      height: h,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    },
    el("feImage", {
      href: lensMap(w, h, radius),
      x: 0,
      y: 0,
      width: w,
      height: h,
      preserveAspectRatio: "none",
      result: "map",
    }),
    el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 3, edgeMode: "duplicate", result: "soft" }),
    ...DISPERSION.flatMap((scale, i) => [
      el("feDisplacementMap", {
        in: "soft",
        in2: "map",
        scale,
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: `bent${i}`,
      }),
      el("feColorMatrix", { in: `bent${i}`, type: "matrix", values: channel(i), result: `c${i}` }),
    ]),
    el("feBlend", { in: "c0", in2: "c1", mode: "screen", result: "c01" }),
    el("feBlend", { in: "c01", in2: "c2", mode: "screen" }),
  );
}

function initRefraction() {
  const defs = el("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" });
  document.body.append(defs);
  const filters = new Map<string, Element>();
  const used = new Map<HTMLElement, string>();
  let sweepTimer = 0;

  /** Filtry sdílejí prvky stejné velikosti; nepoužívané se uklidí. */
  const sweep = () => {
    for (const node of used.keys()) {
      if (node.isConnected) continue;
      resize.unobserve(node);
      used.delete(node);
    }
    const live = new Set(used.values());
    for (const [id, filter] of filters) {
      if (live.has(id)) continue;
      filter.remove();
      filters.delete(id);
    }
  };

  const apply = (node: HTMLElement) => {
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    if (!w || !h || h > MAX_HEIGHT) {
      delete node.dataset.lens;
      used.delete(node);
      return;
    }
    const radius = Math.round(
      Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0, w / 2, h / 2),
    );
    // Kruh má poloměr v procentech; ten computed style vrací jako „50%“.
    const isCircle = node.classList.contains("circle");
    const r = isCircle ? Math.round(w / 2) : radius;
    const id = `lens-${w}-${h}-${r}`;
    if (used.get(node) === id) return;
    if (!filters.has(id)) {
      const filter = lensFilter(id, w, h, r);
      defs.append(filter);
      filters.set(id, filter);
    }
    used.set(node, id);
    node.style.setProperty("--lens", `url(#${id})`);
    node.dataset.lens = "";
  };

  const resize = new ResizeObserver((entries) => {
    for (const e of entries) apply(e.target as HTMLElement);
    window.clearTimeout(sweepTimer);
    sweepTimer = window.setTimeout(sweep, 400);
  });
  const watch = (root: Element) => {
    if (root.matches(".glass")) resize.observe(root);
    root.querySelectorAll(".glass").forEach((n) => resize.observe(n));
  };
  watch(document.body);
  new MutationObserver((records) => {
    for (const rec of records) {
      rec.addedNodes.forEach((n) => n instanceof HTMLElement && watch(n));
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/** Odlesk na hraně se natočí k ukazateli. Při psaní do testu se nehýbe. */
function initLight() {
  let frame = 0;
  const aim = (e: PointerEvent) => {
    const onGlass = e.target instanceof Element && e.target.closest(".glass");
    const hovering = e.type === "pointermove" && e.pointerType === "mouse" && e.buttons === 0;
    if (frame || !(hovering || (e.type === "pointerdown" && onGlass))) return;
    const { clientX: x, clientY: y } = e;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const nodes = [...document.querySelectorAll<HTMLElement>(".glass")];
      const angles = nodes.map((n) => {
        const b = n.getBoundingClientRect();
        return Math.atan2(x - b.left - b.width / 2, b.top + b.height / 2 - y);
      });
      nodes.forEach((n, i) => {
        // Nejkratší cesta od minulého úhlu, ať se odlesk nepřetočí dokola.
        const prev = Number(n.dataset.light ?? -0.6);
        const turn = angles[i] - prev;
        const next = prev + Math.atan2(Math.sin(turn), Math.cos(turn));
        n.dataset.light = next.toFixed(3);
        n.style.setProperty("--light", `${next.toFixed(3)}rad`);
      });
    });
  };
  window.addEventListener("pointermove", aim, { passive: true });
  window.addEventListener("pointerdown", aim, { passive: true });
}

export function initGlass() {
  const prefers = (q: string) => window.matchMedia(`(prefers-reduced-${q}: reduce)`).matches;
  // Safari hodnotu url() přijme, ale nevykreslí, proto nestačí CSS.supports.
  const chromium = /Chrome\/\d/.test(navigator.userAgent);
  if (chromium && !prefers("transparency")) initRefraction();
  if (!prefers("motion")) initLight();
}
