import katex from "katex";
import React from "react";

interface MathTextProps {
  text: string;
  className?: string;
}

interface Token {
  type: "text" | "inline" | "display";
  content: string;
}

function tokenizeMath(input: string): Token[] {
  const tokens: Token[] = [];
  const regex = /\$\$([\s\S]+?)\$\$|\$([^\n$]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", content: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ type: "display", content: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: "inline", content: match[2] });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", content: input.slice(lastIndex) });
  }
  return tokens;
}

export const MathText: React.FC<MathTextProps> = ({ text, className = "" }) => {
  const tokens = React.useMemo(() => tokenizeMath(text || ""), [text]);

  return (
    <span className={`whitespace-pre-wrap leading-relaxed ${className}`}>
      {tokens.map((token, idx) => {
        if (token.type === "text") {
          return <React.Fragment key={idx}>{token.content}</React.Fragment>;
        }
        try {
          const html = katex.renderToString(token.content, {
            displayMode: token.type === "display",
            throwOnError: false,
            strict: false,
          });
          return token.type === "display" ? (
            <span
              key={idx}
              className="my-2 block overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <span
              key={idx}
              className="inline-block align-middle"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return <code key={idx}>{token.content}</code>;
        }
      })}
    </span>
  );
};
