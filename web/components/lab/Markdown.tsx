"use client";

// Tiny, dependency-free Markdown renderer for QuantLab reports.
// Parses to a block AST and renders plain React elements (React escapes all text) —
// no dangerouslySetInnerHTML anywhere. Supports: ATX headings, paragraphs (soft/hard
// breaks), **bold**, *italic*/_italic_, `code`, ~~strike~~, [links](http…), nested
// ordered/unordered lists, GFM tables (with alignment), blockquotes, fenced code, hr.

import { Fragment, useMemo, type ReactNode } from "react";

type Align = "left" | "right" | "center" | null;
type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "code"; lang: string; text: string }
  | { t: "quote"; children: Block[] }
  | { t: "list"; ordered: boolean; start: number; loose: boolean; items: Block[][] }
  | { t: "table"; head: string[]; align: Align[]; rows: string[][] }
  | { t: "hr" };

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
const HR_RE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const QUOTE_RE = /^ {0,3}> ?(.*)$/;
const LIST_RE = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const SEP_RE = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;

/** hard line-break sentinel inside paragraph text (U+2028) */
const BR = String.fromCharCode(0x2028);

const isBlank = (l: string) => l.trim() === "";
const indentOf = (l: string) => (l.match(/^ */) as RegExpMatchArray)[0].length;

function isTableStart(lines: string[], i: number): boolean {
  const a = lines[i], b = lines[i + 1];
  return b !== undefined && a.includes("|") && b.includes("|") && SEP_RE.test(b);
}

function startsBlock(lines: string[], i: number): boolean {
  const l = lines[i];
  return (
    FENCE_RE.test(l) || HEADING_RE.test(l) || HR_RE.test(l) || QUOTE_RE.test(l) ||
    LIST_RE.test(l) || isTableStart(lines, i)
  );
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "", inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) { cells.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseAlign(sep: string): Align[] {
  return splitRow(sep).map((c) => {
    const l = c.startsWith(":"), r = c.endsWith(":");
    return l && r ? "center" : r ? "right" : l ? "left" : null;
  });
}

/** join paragraph lines; hard breaks (two trailing spaces or trailing backslash) become the BR sentinel */
function joinPara(lines: string[]): string {
  return lines
    .map((l, i) => {
      const last = i === lines.length - 1;
      const hard = !last && (/ {2,}$/.test(l) || /\\$/.test(l));
      const body = l.replace(/\\$/, "").trim();
      return body + (last ? "" : hard ? BR : " ");
    })
    .join("");
}

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    // fenced code
    const fm = line.match(FENCE_RE);
    if (fm) {
      const fence = fm[1];
      const ind = indentOf(line);
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`).test(lines[i])) {
        body.push(lines[i].replace(new RegExp(`^ {0,${ind}}`), ""));
        i++;
      }
      i++; // closing fence (or EOF)
      out.push({ t: "code", lang: fm[2] ?? "", text: body.join("\n") });
      continue;
    }

    // heading
    const hm = line.match(HEADING_RE);
    if (hm) {
      out.push({ t: "h", level: hm[1].length, text: (hm[2] ?? "").replace(/\s+#+\s*$/, "") });
      i++;
      continue;
    }

    // horizontal rule (checked before lists: "* * *" / "---")
    if (HR_RE.test(line)) { out.push({ t: "hr" }); i++; continue; }

    // table
    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align = parseAlign(lines[i + 1]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|") &&
        !FENCE_RE.test(lines[i]) && !HEADING_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])) {
        const r = splitRow(lines[i]);
        while (r.length < head.length) r.push("");
        rows.push(r.slice(0, head.length));
        i++;
      }
      out.push({ t: "table", head, align, rows });
      continue;
    }

    // blockquote (with lazy continuation)
    if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const qm = lines[i].match(QUOTE_RE);
        if (qm) { inner.push(qm[1]); i++; continue; }
        if (!isBlank(lines[i]) && inner.length && !isBlank(inner[inner.length - 1]) && !startsBlock(lines, i)) {
          inner.push(lines[i]); i++; continue;
        }
        break;
      }
      out.push({ t: "quote", children: parseBlocks(inner) });
      continue;
    }

    // list
    const lm = line.match(LIST_RE);
    if (lm) {
      const baseIndent = lm[1].length;
      const ordered = /\d/.test(lm[2]);
      const start = ordered ? parseInt(lm[2], 10) : 1;
      const items: Block[][] = [];
      let loose = false;
      while (i < lines.length) {
        const m = lines[i].match(LIST_RE);
        if (!m || m[1].length < baseIndent || /\d/.test(m[2]) !== ordered || HR_RE.test(lines[i])) break;
        const contentCol = m[1].length + m[2].length + (m[3].length > 4 || m[3].length === 0 ? 1 : m[3].length);
        const itemLines: string[] = [m[4]];
        i++;
        while (i < lines.length) {
          const l = lines[i];
          if (isBlank(l)) {
            // look ahead: does the item continue after the blank line(s)?
            let j = i;
            while (j < lines.length && isBlank(lines[j])) j++;
            if (j < lines.length && indentOf(lines[j]) >= contentCol) {
              for (; i < j; i++) itemLines.push("");
              continue;
            }
            break;
          }
          const ind = indentOf(l);
          if (ind >= contentCol) { itemLines.push(l.slice(contentCol)); i++; continue; }
          if (LIST_RE.test(l) && !HR_RE.test(l)) break; // sibling / outer item
          const prev = itemLines[itemLines.length - 1];
          if (prev !== undefined && !isBlank(prev) && !startsBlock(lines, i)) {
            itemLines.push(l.trim()); i++; continue; // lazy continuation
          }
          break;
        }
        items.push(parseBlocks(itemLines));
        // blank line(s) between items → loose list
        let j = i;
        while (j < lines.length && isBlank(lines[j])) j++;
        const nm = j < lines.length ? lines[j].match(LIST_RE) : null;
        if (nm && nm[1].length >= baseIndent && nm[1].length < contentCol && /\d/.test(nm[2]) === ordered && !HR_RE.test(lines[j])) {
          if (j > i) loose = true;
          i = j;
          continue;
        }
        break;
      }
      out.push({ t: "list", ordered, start, loose, items });
      continue;
    }

    // paragraph
    const para: string[] = [line];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines, i)) { para.push(lines[i]); i++; }
    out.push({ t: "p", text: joinPara(para) });
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  return parseBlocks(lines);
}

// ---------------------------------------------------------------- inline

const INLINE_RE = new RegExp(
  [
    "(`+)([\\s\\S]*?[^`])\\1(?!`)", // 1,2 code span
    "\\*\\*(?=\\S)([\\s\\S]*?\\S)\\*\\*", // 3 bold **
    "(?<!\\w)__(?=\\S)([\\s\\S]*?\\S)__(?!\\w)", // 4 bold __
    "~~(?=\\S)([\\s\\S]*?\\S)~~", // 5 strike
    "\\[([^\\]]+)\\]\\(\\s*<?([^)\\s>]+)>?(?:\\s+\"[^\"]*\")?\\s*\\)", // 6,7 link
    "(?<![\\w*])\\*(?=[^\\s*])([^*]*?[^\\s*])\\*(?!\\*)", // 8 italic *
    "(?<!\\w)_(?=[^\\s_])([^_]*?[^\\s_])_(?!\\w)", // 9 italic _
    "\\\\([\\\\`*_{}\\[\\]()#+\\-.!|>~])", // 10 escape
    "(https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?'\"])", // 11 bare url
  ].join("|"),
  "g"
);

const SAFE_HREF = /^(https?:|mailto:|\/|#)/i;

function renderInline(src: string, kp = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = new RegExp(INLINE_RE.source, "g");
  let last = 0, k = 0;
  const pushText = (s: string) => {
    if (!s) return;
    const parts = s.split(BR);
    parts.forEach((p, idx) => {
      if (idx > 0) out.push(<br key={`${kp}-br${k++}`} />);
      if (p) out.push(p);
    });
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    pushText(src.slice(last, m.index));
    const key = `${kp}-${k++}`;
    if (m[2] !== undefined) {
      out.push(
        <code key={key} className="px-1 bg-[var(--panel-2)] border border-[#1e1e1e] text-[#e6c07b] text-[10.5px]">
          {m[2].replace(/^ (.*) $/, "$1")}
        </code>
      );
    } else if (m[3] !== undefined || m[4] !== undefined) {
      out.push(<strong key={key} className="font-bold text-[#f5f5f5]">{renderInline(m[3] ?? m[4], key)}</strong>);
    } else if (m[5] !== undefined) {
      out.push(<del key={key} className="dim">{renderInline(m[5], key)}</del>);
    } else if (m[6] !== undefined) {
      const href = m[7];
      out.push(
        SAFE_HREF.test(href) ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="amber underline">
            {renderInline(m[6], key)}
          </a>
        ) : (
          <span key={key}>{renderInline(m[6], key)}</span>
        )
      );
    } else if (m[8] !== undefined || m[9] !== undefined) {
      out.push(<em key={key} className="italic">{renderInline(m[8] ?? m[9], key)}</em>);
    } else if (m[10] !== undefined) {
      out.push(m[10]);
    } else if (m[11] !== undefined) {
      out.push(
        <a key={key} href={m[11]} target="_blank" rel="noopener noreferrer" className="amber underline break-all">
          {m[11]}
        </a>
      );
    }
    last = m.index + m[0].length;
  }
  pushText(src.slice(last));
  return out;
}

// ---------------------------------------------------------------- blocks

/** numeric-looking cell → right aligned + nowrap (e.g. "+10.477", "1,51 / 2,25", "**+3.889**", "−168", "45%") */
const NUMERIC_CELL = /^[*_]*[+\-−–~≈]?\s?(US\$|\$|€)?\s?[\d.,]+\s?(%|R|x|×|bp|pp|pts?)?(\s*\/\s*[+\-−–]?[\d.,]+\s?(%|R)?)*[*_]*$/;

function renderBlocks(blocks: Block[], kp: string, tight = false): ReactNode[] {
  return blocks.map((b, bi) => {
    const key = `${kp}.${bi}`;
    switch (b.t) {
      case "h": {
        const cls =
          b.level === 1 ? "text-[14px] font-bold amber mt-1 mb-2 pb-1 border-b border-[var(--border)]"
          : b.level === 2 ? "text-[12.5px] font-bold amber mt-4 mb-1.5"
          : b.level === 3 ? "text-[11.5px] font-bold text-[#f0f0f0] mt-3 mb-1"
          : "text-[11px] font-bold dim mt-2 mb-1";
        const content = renderInline(b.text, key);
        if (b.level === 1) return <h1 key={key} className={cls}>{content}</h1>;
        if (b.level === 2) return <h2 key={key} className={cls}>{content}</h2>;
        if (b.level === 3) return <h3 key={key} className={cls}>{content}</h3>;
        return <h4 key={key} className={cls}>{content}</h4>;
      }
      case "p":
        return tight
          ? <div key={key}>{renderInline(b.text, key)}</div>
          : <p key={key} className="my-1.5">{renderInline(b.text, key)}</p>;
      case "code":
        return (
          <pre key={key} className="my-2 p-2 bg-[var(--panel-2)] border border-[var(--border)] overflow-x-auto text-[10.5px] leading-[1.45] text-[#cfcfcf]">
            <code>{b.text}</code>
          </pre>
        );
      case "quote":
        return (
          <blockquote key={key} className="my-2 pl-2.5 pr-1 py-0.5 border-l-2 border-[var(--amber-dim)] bg-[#0f0d0a]">
            {renderBlocks(b.children, key)}
          </blockquote>
        );
      case "hr":
        return <hr key={key} className="my-3 border-0 border-t border-[var(--border)]" />;
      case "list": {
        const items = b.items.map((it, ii) => (
          <li key={`${key}-${ii}`} className={b.loose ? "my-1" : "my-0.5"}>
            {renderBlocks(it, `${key}-${ii}`, !b.loose)}
          </li>
        ));
        const cls = `pl-5 my-1.5 marker:text-[var(--text-dim)] ${b.ordered ? "list-decimal" : "list-disc"}`;
        return b.ordered
          ? <ol key={key} start={b.start} className={cls}>{items}</ol>
          : <ul key={key} className={cls}>{items}</ul>;
      }
      case "table": {
        const alignOf = (ci: number, cell: string): string => {
          const a = b.align[ci];
          if (a === "right") return "text-right whitespace-nowrap";
          if (a === "center") return "text-center";
          if (a === "left") return "text-left";
          return NUMERIC_CELL.test(cell.trim()) ? "text-right whitespace-nowrap tabular-nums" : "text-left";
        };
        return (
          <div key={key} className="my-2 overflow-x-auto">
            <table className="border-collapse text-[11px] leading-[1.35]">
              <thead>
                <tr>
                  {b.head.map((h, ci) => (
                    <th
                      key={ci}
                      className={`px-1.5 py-1 bg-[var(--panel-2)] border-b border-[var(--border)] font-normal text-[10.5px] text-[var(--text-dim)] align-bottom ${
                        b.align[ci] === "right" ? "text-right" : b.align[ci] === "center" ? "text-center" : "text-left"
                      }`}
                    >
                      {renderInline(h, `${key}-h${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri} className="hover:bg-[#161616]">
                    {r.map((c, ci) => (
                      <td key={ci} className={`px-1.5 py-0.5 border-b border-[#1a1a1a] align-top ${alignOf(ci, c)}`}>
                        {renderInline(c, `${key}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
    }
  });
}

export default function Markdown({ source, className = "" }: { source: string; className?: string }) {
  const nodes = useMemo(() => renderBlocks(parseMarkdown(source ?? ""), "md"), [source]);
  return <div className={`text-[11.5px] leading-[1.55] text-[var(--text)] break-words ${className}`}>{nodes.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</div>;
}
