import React from "react";

/**
 * Minimal Markdown renderer — headings, bullets, ordered lists, pipe tables,
 * bold/italic/code inline. Enough for the structured output the agents produce,
 * without pulling in a parser dependency.
 */
/**
 * Memoised on `text`: during a run this renders output that grows by the
 * token, so re-parsing on every unrelated re-render is the difference between a
 * smooth stream and an out-of-memory tab.
 */
export const Markdown = React.memo(function Markdown({ text }: { text: string }) {
  const blocks = React.useMemo(() => parseBlocks(text), [text]);
  return (
    <div className="flex max-w-[76ch] flex-col gap-2.5 text-[13.5px] leading-[1.65] text-[var(--color-t2)]">
      {blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  );
});

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "para"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "hr" };

function parseBlocks(input: string): Block[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const splitRow = (l: string) =>
    l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        kind: "heading",
        level: heading[1].length,
        text: heading[2],
      });
      i++;
      continue;
    }
    if (isTableRow(line) && isTableRow(lines[i + 1] ?? "")) {
      const header = splitRow(line);
      i += 2; // skip the |---|---| separator
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      // Agents often interleave prose between numbered items, which splits one
      // logical list into several blocks — carry the real number across so the
      // rendered list doesn't restart at 1 each time.
      const start = Number(/^\s*(\d+)/.exec(line)?.[1] ?? 1);
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ol", items, start });
      continue;
    }
    // Take the current line unconditionally, so this branch always advances.
    // A line that looks like a table row but has no `|---|` under it matches no
    // branch above and is rejected by the loop below — which left `i` where it
    // was and pushed an empty paragraph on every pass, forever. Streaming hits
    // this on every table, in the moment the header has arrived and the
    // separator has not.
    const para: string[] = [lines[i]];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6})\s/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !isTableRow(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ kind: "para", text: para.join("\n") });
  }
  return blocks;
}

function Block({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading": {
      if (block.level <= 2) {
        return (
          <p className="eyebrow mt-6 first:mt-0" style={{ color: "var(--color-brass)" }}>
            {block.text}
          </p>
        );
      }
      if (block.level === 3) {
        return (
          <p className="mt-4 text-[14px] font-medium tracking-[-0.01em] text-[var(--color-t1)]">
            {inline(block.text)}
          </p>
        );
      }
      return (
        <p className="mt-2 text-[12.5px] font-medium text-[var(--color-t1)]">
          {inline(block.text)}
        </p>
      );
    }
    case "hr":
      return <hr className="my-2 border-[var(--color-line)]" />;
    case "ul":
      return (
        <ul className="flex list-disc flex-col gap-1.5 pl-[18px] marker:text-[var(--color-line2)]">
          {block.items.map((it, i) => (
            <li key={i}>{inline(it)}</li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol
          start={block.start}
          className="tnum flex list-decimal flex-col gap-1.5 pl-[22px] marker:text-[var(--color-t3)]"
        >
          {block.items.map((it, i) => (
            <li key={i}>{inline(it)}</li>
          ))}
        </ol>
      );
    case "table":
      return (
        <div className="scroll-thin -mx-1 overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr>
                {block.header.map((h, i) => (
                  <th
                    key={i}
                    className="eyebrow border-b border-[var(--color-line2)] px-3 py-2 text-left"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td
                      key={c}
                      className="border-b border-[var(--color-line)] px-3 py-2.5 align-top"
                    >
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <p className="whitespace-pre-wrap">{inline(block.text)}</p>;
  }
}

/** Handles **bold**, *italic*, `code` and bare URLs. */
function inline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|https?:\/\/\S+)/g);
  return parts.filter(Boolean).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-medium text-[var(--color-t1)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className="rounded-[3px] border border-[var(--color-line)] bg-[var(--color-s2)] px-1.5 py-0.5 font-[family-name:var(--font-mono)] text-[11.5px] text-[var(--color-brass)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={i} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="break-all text-[var(--color-brass)] underline decoration-[var(--color-brass-dim)] underline-offset-[3px] transition-colors hover:decoration-[var(--color-brass)]"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}
