import katex from "katex";
import React from "react";

const MATH = /\$\$([\s\S]+?)\$\$|\$([^\n$]+?)\$/g;

function renderMath(tex: string, display: boolean, key: React.Key) {
  // Česká desetinná čárka bez mezery: 1,5 → 1{,}5
  const source = tex.replace(/(\d),(?=\d)/g, "$1{,}");
  const html = katex.renderToString(source, {
    displayMode: display,
    throwOnError: false,
    strict: false,
  });
  return (
    <span
      key={key}
      className={display ? "math-block" : "math-inline"}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export const MathText: React.FC<{ text: string; className?: string }> = ({
  text,
  className = "",
}) => {
  const nodes = React.useMemo(() => {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of (text || "").matchAll(MATH)) {
      if (m.index > last) out.push(text.slice(last, m.index));
      out.push(renderMath(m[1] ?? m[2], m[1] !== undefined, m.index));
      last = m.index + m[0].length;
    }
    out.push((text || "").slice(last));
    return out;
  }, [text]);
  return <span className={`whitespace-pre-wrap leading-relaxed ${className}`}>{nodes}</span>;
};

/** Řádek s **tučným** textem a matematikou uvnitř i vně zvýraznění. */
function inline(text: string): React.ReactNode[] {
  // Matematiku nejdřív schovej, ať se hvězdičky uvnitř vzorců nepletou s tučným.
  const math: string[] = [];
  const safe = text.replace(MATH, (m) => `\u0001${math.push(m) - 1}\u0001`);
  const restore = (s: string) => s.replace(/\u0001(\d+)\u0001/g, (_, i) => math[Number(i)]);
  return safe.split(/\*\*(.+?)\*\*/g).map((part, i) => {
    if (!part) return null;
    const node = <MathText key={i} text={restore(part)} />;
    return i % 2 ? <strong key={i}>{node}</strong> : node;
  });
}

/** Jednoduchý Markdown pro odpovědi AI: odstavce, odrážky, číslované kroky. */
export const RichText: React.FC<{ text: string }> = React.memo(({ text }) => {
  const blocks = React.useMemo(() => {
    // Víceřádkové $$…$$ slož do jednoho řádku
    const flat = text.replace(/\$\$([\s\S]+?)\$\$/g, (m) => m.replace(/\s*\n\s*/g, " "));
    return flat.split("\n").map((raw, i) => {
      const line = raw.trim().replace(/^#{1,6}\s+/, "");
      if (!line) return null;
      const num = /^(\d+)[.)]\s+(.*)$/.exec(line);
      if (num) {
        return (
          <div key={i} className="rt-item">
            <span className="rt-num">{num[1]}</span>
            <div>{inline(num[2])}</div>
          </div>
        );
      }
      const bullet = /^[-*•]\s+(.*)$/.exec(line);
      if (bullet) {
        return (
          <div key={i} className="rt-item">
            <span className="rt-dot" />
            <div>{inline(bullet[1])}</div>
          </div>
        );
      }
      return <p key={i}>{inline(line)}</p>;
    });
  }, [text]);
  return <div className="rich-text">{blocks}</div>;
});
