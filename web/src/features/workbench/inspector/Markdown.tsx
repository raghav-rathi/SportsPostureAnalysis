/**
 * A small, safe markdown renderer for copilot answers: headings, paragraphs, bullet and numbered lists,
 * bold, italic, inline code and links. It builds React elements only and never injects HTML, so any markup
 * in the text shows as plain characters.
 */
import type { ReactNode } from "react";
import { cx } from "../../../ui";

const SAFE_HREF = /^(https?:\/\/|#\/)/i;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Tokens: `code`, **bold**, *italic* or _italic_, [label](href)
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${keyBase}-${i++}`;
    if (m[1]) out.push(<code key={k} className="rounded-[4px] bg-surface-4 px-1 font-mono text-[0.92em]">{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k} className="font-semibold text-ink-1">{inline(tok.slice(2, -2), k)}</strong>);
    else if (m[3] || m[4]) out.push(<em key={k}>{inline(tok.slice(1, -1), k)}</em>);
    else if (m[5]) {
      const label = tok.slice(1, tok.indexOf("]"));
      const href = tok.slice(tok.indexOf("(") + 1, -1);
      out.push(
        SAFE_HREF.test(href) ? (
          <a key={k} href={href} className="text-accent-line underline underline-offset-2" {...(href.startsWith("#") ? {} : { target: "_blank", rel: "noreferrer noopener" })}>
            {label}
          </a>
        ) : (
          label
        )
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushPara = () => {
    if (para.length) {
      const k = `p${blocks.length}`;
      blocks.push(
        <p key={k} className="text-base text-ink-2">
          {inline(para.join(" "), k)}
        </p>
      );
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      const k = `l${blocks.length}`;
      const items = list.items.map((it, i) => (
        <li key={i} className="pl-1">
          {inline(it, `${k}-${i}`)}
        </li>
      ));
      blocks.push(
        list.ordered ? (
          <ol key={k} className="list-decimal space-y-1 pl-5 text-base text-ink-2">
            {items}
          </ol>
        ) : (
          <ul key={k} className="list-disc space-y-1 pl-5 text-base text-ink-2">
            {items}
          </ul>
        )
      );
      list = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (heading) {
      flushPara();
      flushList();
      const k = `h${blocks.length}`;
      blocks.push(
        <p key={k} className="text-lg text-ink-1">
          {inline(heading[2], k)}
        </p>
      );
    } else if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      flushPara();
      flushList();
      blocks.push(<hr key={`r${blocks.length}`} className="border-line-1" />);
    } else {
      flushList();
      para.push(line.trim().replace(/^>\s?/, ""));
    }
  }
  flushPara();
  flushList();
  return <div className={cx("flex flex-col gap-2.5", className)}>{blocks}</div>;
}
