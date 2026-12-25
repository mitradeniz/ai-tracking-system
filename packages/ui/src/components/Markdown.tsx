import { Fragment, type ReactNode } from "react";
import { reportBlocks, withoutReports } from "@aitrack/core";

/**
 * A small Markdown renderer for what chats write: headings, paragraphs, lists, quotes, code,
 * tables, bold, italic, inline code and links. It builds React elements only (no HTML is ever
 * inserted), so a message cannot inject markup. Links open only for http(s).
 */
export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return <div className={`md ${className}`}>{blocks(text.replace(/\r\n?/g, "\n"))}</div>;
}

/** The words of a message without the marks for bold, code, headings, lists and quotes: for the one line that stands for it. */
export function plainLine(text: string): string {
  return text
    .replace(/^\s*(#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*([^*]+?)\*\*/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1");
}

/** What the manager says, after its label when there is one: on the same line when it begins with plain words. */
export function ManagerSays({ label, text, className = "" }: { label?: string; text: string; className?: string }) {
  return (
    <div className={`manager-says ${className}`}>
      {label && <b>{label}:</b>} <Markdown text={text} />
    </div>
  );
}

/** A chat's message without the aitrack-report it ends with, and that report's text when there is one. */
export function splitReport(text: string): { text: string; report: string | null } {
  const fenced = reportBlocks(text).filter((b) => !b.open);
  if (fenced.length > 0) {
    return { text: withoutReports(text).trim(), report: fenced.map((b) => b.body.trim()).join("\n") };
  }
  // An AI that forgot the fence: a JSON object with a task and a status.
  for (const o of jsonObjects(text).reverse()) {
    const v = o.value;
    if (typeof v.task === "string" && typeof v.status === "string") {
      let start = o.start;
      let end = o.end;
      // Take a ```json fence around it with it.
      const before = text.slice(0, start);
      const open = /```[a-z-]*\s*\n?\s*$/i.exec(before);
      const close = /^\s*```/.exec(text.slice(end));
      if (open && close) {
        start = open.index;
        end += close[0].length;
      }
      return { text: (text.slice(0, start) + text.slice(end)).trim(), report: text.slice(o.start, o.end) };
    }
  }
  return { text, report: null };
}

function jsonObjects(text: string): Array<{ start: number; end: number; value: Record<string, unknown> }> {
  const out: Array<{ start: number; end: number; value: Record<string, unknown> }> = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "{") continue;
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (c === "\\") j++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        end = j + 1;
        break;
      }
    }
    if (end < 0) break;
    try {
      const value = JSON.parse(text.slice(i, end)) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        out.push({ start: i, end, value: value as Record<string, unknown> });
        i = end - 1;
      }
    } catch {
      // Not JSON.
    }
  }
  return out;
}

/** Opens a block of code: what stands after the marks says the language and more, but closes nothing in the same line. */
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/** The code that a fence in line "at" opens, without the spaces that the fence itself stands behind, and the line after it. */
function fenced(lines: string[], at: number): { text: string; next: number } {
  const before = lines[at]!.search(/\S/);
  const mark = FENCE.exec(lines[at]!)![1]!;
  const body: string[] = [];
  let next = at + 1;
  while (next < lines.length && !lines[next]!.trim().startsWith(mark)) {
    const line = lines[next++]!;
    const spaces = line.search(/\S|$/);
    body.push(line.slice(Math.min(before, spaces)));
  }
  return { text: body.join("\n"), next: next + 1 };
}

const Code = ({ text }: { text: string }) => (
  <pre>
    <code>{text}</code>
  </pre>
);

function blocks(text: string): ReactNode[] {
  const lines = text.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const code = fenced(lines, i);
      i = code.next;
      out.push(<Code key={key++} text={code.text} />);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1]!.length + 2);
      const H = `h${level}` as "h3" | "h4" | "h5" | "h6";
      out.push(<H key={key++}>{inline(heading[2]!)}</H>);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={key++} />);
      i++;
      continue;
    }
    // Table: a header row, a separator row, then rows.
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      out.push(
        <div className="md-table" key={key++}>
          <table>
            <thead>
              <tr>
                {head.map((c, n) => (
                  <th key={n}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {head.map((_, m) => (
                    <td key={m}>{inline(r[m] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key++}>{blocks(body.join("\n"))}</blockquote>);
      continue;
    }
    if (LIST.test(line)) {
      const items: Item[] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]!);
        if (m) {
          items.push({ indent: m[1]!.replace(/\t/g, "  ").length, ...(/\d/.test(m[2]!) && { number: parseInt(m[2]!, 10) }), parts: [m[3]!] });
          i++;
        } else if (/^\s{2}/.test(lines[i]!) && FENCE.test(lines[i]!)) {
          // Code under the item above: a box of its own in it, so the list goes on with its numbers.
          const code = fenced(lines, i);
          i = code.next;
          items[items.length - 1]!.parts.push({ code: code.text });
        } else if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length > 0) {
          // A wrapped line of the item above.
          const { parts } = items[items.length - 1]!;
          const last = parts.at(-1);
          if (typeof last === "string") parts[parts.length - 1] = `${last}\n${lines[i]!.trim()}`;
          else parts.push(lines[i]!.trim());
          i++;
        } else break;
      }
      out.push(<Fragment key={key++}>{list(items)}</Fragment>);
      continue;
    }
    // A paragraph: lines until a blank line or another block. Line breaks are kept, as in a chat.
    // Its first line is always taken: whatever it looks like, no other block has taken it.
    const para: string[] = [lines[i++]!];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !LIST.test(lines[i]!) &&
      !HEADING.test(lines[i]!) &&
      !FENCE.test(lines[i]!) &&
      !/^\s*>/.test(lines[i]!) &&
      !(lines[i]!.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!))
    ) {
      para.push(lines[i++]!);
    }
    out.push(<p key={key++}>{withBreaks(para)}</p>);
  }
  return out;
}

function withBreaks(lines: string[]): ReactNode[] {
  return lines.map((l, n) => (
    <Fragment key={n}>
      {n > 0 && <br />}
      {inline(l.trim())}
    </Fragment>
  ));
}

interface Item {
  indent: number;
  /** As it was written, in a numbered list. */
  number?: number;
  /** Its words, and the code between them. */
  parts: Array<string | { code: string }>;
}

/** Nested lists by indentation. */
function list(items: Item[]): ReactNode {
  const base = items[0]?.indent ?? 0;
  const first = items[0]?.number;
  const nodes: ReactNode[] = [];
  let n = 0;
  while (n < items.length) {
    const item = items[n]!;
    const children: typeof items = [];
    n++;
    while (n < items.length && items[n]!.indent > base) children.push(items[n++]!);
    nodes.push(
      <li key={nodes.length}>
        {item.parts.map((p, k) => (typeof p === "string" ? <Fragment key={k}>{withBreaks(p.split("\n"))}</Fragment> : <Code key={k} text={p.code} />))}
        {children.length > 0 && list(children)}
      </li>,
    );
  }
  // With an empty line between its items each is a list of its own, and goes on with its number.
  return first !== undefined ? <ol start={first}>{nodes}</ol> : <ul>{nodes}</ul>;
}

const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([^*]+?)\*\*|__([^_]+?)__|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"`])|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])|(?<![\w])_(?!\s)([^_\n]+?)(?<!\s)_(?![\w])|~~([^~]+?)~~/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1]) out.push(<code key={key++}>{m[2]}</code>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<strong key={key++}>{inline(m[3] ?? m[4]!)}</strong>);
    else if (m[5] !== undefined)
      out.push(
        <a key={key++} href={m[6]} target="_blank" rel="noreferrer">
          {inline(m[5])}
        </a>,
      );
    else if (m[7] !== undefined)
      out.push(
        <a key={key++} href={m[7]} target="_blank" rel="noreferrer">
          {m[7]}
        </a>,
      );
    else if (m[8] !== undefined || m[9] !== undefined) out.push(<em key={key++}>{inline(m[8] ?? m[9]!)}</em>);
    else if (m[10] !== undefined) out.push(<del key={key++}>{inline(m[10])}</del>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
