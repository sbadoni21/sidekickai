import React from "react";
import { SyntaxHighlighter, dracula } from "../../lib/syntaxHighlighter";

/**
 * Renders an LLM answer the same way everywhere (first answer, "Add more details",
 * refinements): any number of fenced code blocks with highlighting + copy, and a light
 * Markdown subset for the prose (headings, bullet/numbered lists, **bold**, `code`).
 *
 * Previously only the first answer split out ONE code block; follow-up answers were dumped
 * as raw pre-wrapped text, so "**", "##" and ``` showed up literally.
 */

type Segment = { kind: "text"; text: string } | { kind: "code"; lang: string; code: string };

const splitSegments = (input: string): Segment[] => {
  const segments: Segment[] = [];
  const fence = /```([\w#+.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g; // unclosed fence (still streaming) runs to the end
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(input)) !== null) {
    if (match.index > last) segments.push({ kind: "text", text: input.slice(last, match.index) });
    segments.push({ kind: "code", lang: match[1] || "", code: match[2].replace(/\n+$/, "") });
    last = fence.lastIndex;
    if (match[0].length === 0) break;
  }
  if (last < input.length) segments.push({ kind: "text", text: input.slice(last) });
  return segments;
};

const renderInline = (text: string, keyPrefix: string): React.ReactNode[] => {
  // **bold** and `code`; everything else is literal text (no HTML injection).
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={key} className="rich-answer-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
};

const renderProse = (text: string, keyPrefix: string): React.ReactNode[] => {
  const blocks: React.ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let list: { ordered: boolean; items: string[] } | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const key = `${keyPrefix}-p${blocks.length}`;
    blocks.push(
      <p key={key} className="rich-answer-paragraph">
        {renderInline(paragraph.join(" "), key)}
      </p>
    );
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const key = `${keyPrefix}-l${blocks.length}`;
    const items = list.items.map((item, i) => <li key={`${key}-${i}`}>{renderInline(item, `${key}-${i}`)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={key} className="rich-answer-list is-ordered">
          {items}
        </ol>
      ) : (
        <ul key={key} className="rich-answer-list">
          {items}
        </ul>
      )
    );
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushList();
      const key = `${keyPrefix}-h${blocks.length}`;
      blocks.push(
        <div key={key} className="rich-answer-heading">
          {renderInline(heading[1].replace(/\*\*/g, ""), key)}
        </div>
      );
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(trimmed);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push((bullet || numbered)![1]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(rawLine)) {
      // indented continuation of the previous list item
      list.items[list.items.length - 1] += ` ${trimmed}`;
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return blocks;
};

interface RichAnswerProps {
  text: string;
  /** Maps a fence language (or "" when the fence has none) to a highlighter language. */
  resolveLanguage: (fenceLanguage: string) => string;
  /** Label shown on code blocks when the fence has no language. */
  fallbackLabel?: string;
  onCopy?: (code: string) => void;
  size?: "md" | "sm";
}

export const RichAnswer: React.FC<RichAnswerProps> = ({ text, resolveLanguage, fallbackLabel, onCopy, size = "md" }) => {
  const segments = splitSegments(text.trim());
  return (
    <div className={`rich-answer meeting-answer-rendered ${size === "sm" ? "is-compact" : ""}`}>
      {segments.map((segment, index) =>
        segment.kind === "code" ? (
          <div key={`code-${index}`} className="meeting-answer-code-shell">
            <div className="meeting-answer-code-toolbar">
              <span className="meeting-answer-code-label">{segment.lang || fallbackLabel || "Code"}</span>
              {onCopy && (
                <button type="button" onClick={() => onCopy(segment.code)} className="meeting-answer-copy-button">
                  Copy
                </button>
              )}
            </div>
            <SyntaxHighlighter
              language={resolveLanguage(segment.lang)}
              style={dracula}
              customStyle={{ margin: 0, padding: "0.85rem", fontSize: "0.75rem", lineHeight: "1.55" }}
              showLineNumbers
              wrapLongLines
            >
              {segment.code}
            </SyntaxHighlighter>
          </div>
        ) : (
          <div key={`text-${index}`} className="meeting-answer-response rich-answer-prose">
            {renderProse(segment.text, `t${index}`)}
          </div>
        )
      )}
    </div>
  );
};
