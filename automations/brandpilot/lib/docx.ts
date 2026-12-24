import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  PageBreak,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { META_BY_ID } from "./agent-meta";
import { approvalLine, outputOf, resolveDeliverable, section } from "./deliverable";
import type { Run, RunStep } from "./types";

/**
 * Ships with Windows and covers the Bengali block; Word falls back gracefully
 * elsewhere. Applied as the complex-script font so Latin text stays on Calibri.
 */
const BANGLA_FONT = "Nirmala UI";

/* ── Markdown → docx ─────────────────────────────────────────────── */

function markdownToParagraphs(markdown: string, shiftHeadings = 0): Paragraph[] {
  const out: Paragraph[] = [];
  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) {
      out.push(new Paragraph({ text: "" }));
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length + shiftHeadings;
      out.push(
        new Paragraph({
          text: heading[2],
          heading:
            level <= 2
              ? HeadingLevel.HEADING_2
              : level === 3
                ? HeadingLevel.HEADING_3
                : HeadingLevel.HEADING_4,
          spacing: { before: 240, after: 110 },
        }),
      );
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(
        new Paragraph({ children: inlineRuns(bullet[1]), bullet: { level: 0 } }),
      );
      continue;
    }
    out.push(new Paragraph({ children: inlineRuns(line) }));
  }
  return out;
}

function inlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  for (const part of text.split(/(\*\*[^*]+\*\*)/g)) {
    if (!part) continue;
    if (part.startsWith("**") && part.endsWith("**")) {
      runs.push(new TextRun({ text: part.slice(2, -2), bold: true }));
    } else {
      runs.push(new TextRun({ text: part }));
    }
  }
  return runs.length ? runs : [new TextRun({ text })];
}

/* ── Building blocks ─────────────────────────────────────────────── */

function partHeading(text: string): Paragraph {
  return new Paragraph({
    text,
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 400, after: 200 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: "C9A227", space: 6 },
    },
  });
}

function label(text: string): Paragraph {
  return new Paragraph({
    children: [
      new TextRun({ text: text.toUpperCase(), bold: true, size: 17, color: "7A7F8A" }),
    ],
    spacing: { before: 200, after: 60 },
  });
}

function kv(k: string, v: string): Paragraph {
  return new Paragraph({
    children: [
      new TextRun({ text: `${k}: `, bold: true }),
      new TextRun({ text: v }),
    ],
    spacing: { after: 40 },
  });
}

/* ── Document ────────────────────────────────────────────────────── */

export async function buildRunDocx(run: Run): Promise<Buffer> {
  const deliverable = resolveDeliverable(run);
  const approval = approvalLine(run);
  const children: Paragraph[] = [];

  /* Cover */
  children.push(
    new Paragraph({
      children: [
        new TextRun({ text: "BRANDPILOT AI", bold: true, size: 18, color: "B7873A" }),
      ],
      spacing: { after: 80 },
    }),
    new Paragraph({
      text: run.brief.title || "Untitled campaign",
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.LEFT,
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: [
            run.brand.brandName || "No brand set",
            run.brief.platform,
            run.brief.format,
            run.brief.contentLanguage,
            new Date(run.createdAt).toLocaleString(),
          ]
            .filter(Boolean)
            .join("  ·  "),
          italics: true,
          size: 19,
          color: "6B7079",
        }),
      ],
      spacing: { after: 260 },
    }),
  );

  /* Status banner */
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: approval.blocked ? "⚠  NOT READY TO PUBLISH" : "✓  READY TO PUBLISH",
          bold: true,
          color: approval.blocked ? "C0392B" : "1E7A4C",
        }),
      ],
      spacing: { after: 60 },
    }),
    new Paragraph({
      children: [new TextRun({ text: approval.text, size: 20 })],
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: "This document has three parts: 1) the final deliverable, 2) what to check before publishing, 3) the research and drafts behind it.",
          italics: true,
          size: 18,
          color: "6B7079",
        }),
      ],
    }),
  );

  /* PART 1 — the thing they publish */
  children.push(
    partHeading("Part 1 — Final deliverable"),
    new Paragraph({
      children: [
        new TextRun({
          text: `This is what you publish. Produced by ${deliverable.source.replace(/\.$/, "")}.`,
          italics: true,
          size: 18,
          color: "6B7079",
        }),
      ],
      spacing: { after: 160 },
    }),
    ...markdownToParagraphs(deliverable.body, 1),
  );

  /* PART 2 — the human decisions */
  const checklist = section(
    outputOf(run, "approver"),
    "STAKEHOLDER SIGN-OFF CHECKLIST",
    "approver",
  );
  const risks = section(outputOf(run, "approver"), "OPEN RISKS", "approver");
  const issues = section(outputOf(run, "qc"), "ISSUES FOUND", "qc");
  const packagedRaw = section(outputOf(run, "approver"), "FINAL PACKAGE", "approver");
  const redoList =
    packagedRaw && /not packaged/i.test(packagedRaw) ? packagedRaw : null;

  children.push(partHeading("Part 2 — Before you publish"));
  children.push(kv("Human sign-off", run.approvedByHuman ? "Approved" : "Pending"));

  if (redoList) {
    children.push(label("Why the Approver blocked this — what must be redone"));
    children.push(...markdownToParagraphs(redoList, 2));
  }

  // SEO runs end at HERALD, so their publishing steps live there instead.
  const postPublish = section(outputOf(run, "herald"), "POST-PUBLISH CHECKLIST", "herald");
  const indexing = section(outputOf(run, "herald"), "INDEXING PLAN", "herald");
  const reverseLinks = section(
    outputOf(run, "herald"),
    "REVERSE INTERNAL LINKING PLAN",
    "herald",
  );
  const featuredImage = section(
    outputOf(run, "herald"),
    "FEATURED IMAGE BRIEF",
    "herald",
  );

  if (checklist) {
    children.push(label("Stakeholder sign-off checklist"));
    children.push(...markdownToParagraphs(checklist, 2));
  }
  if (postPublish) {
    children.push(label("Post-publish checklist"));
    children.push(...markdownToParagraphs(postPublish, 2));
  }
  if (featuredImage) {
    children.push(label("Featured image brief"));
    children.push(...markdownToParagraphs(featuredImage, 2));
  }
  if (indexing) {
    children.push(label("Indexing plan"));
    children.push(...markdownToParagraphs(indexing, 2));
  }
  if (reverseLinks) {
    children.push(label("Reverse internal linking — proposals to approve"));
    children.push(...markdownToParagraphs(reverseLinks, 2));
  }
  if (risks) {
    children.push(label("Open risks"));
    children.push(...markdownToParagraphs(risks, 2));
  }
  if (issues) {
    children.push(label("Issues QC found and fixed"));
    children.push(...markdownToParagraphs(issues, 2));
  }
  if (!checklist && !risks && !issues && !redoList && !postPublish) {
    children.push(
      new Paragraph({ text: "No outstanding items were recorded." }),
    );
  }

  /* PART 3 — the appendix */
  children.push(
    new Paragraph({ children: [new PageBreak()] }),
    partHeading("Part 3 — Working papers"),
    new Paragraph({
      children: [
        new TextRun({
          text: "Reference only — the brief, the research and every agent's full output. Nothing here needs to be published.",
          italics: true,
          size: 18,
          color: "6B7079",
        }),
      ],
      spacing: { after: 200 },
    }),
  );

  children.push(
    new Paragraph({
      text: `ORIGIN — ${META_BY_ID.brief.name}`,
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 100 },
    }),
  );
  const briefRows: [string, string][] = [
    ["Content language", run.brief.contentLanguage],
    ["Objective", run.brief.objective],
    ["Audience", run.brief.audience],
    ["Target location / market", run.brief.geoLocation ?? ""],
    ["Product", run.brief.product],
    ["Offer", run.brief.offer],
    ["Platform", run.brief.platform],
    ["Format", run.brief.format],
    ["Deadline", run.brief.deadline],
    ["Extra context", run.brief.extraContext],
  ];
  for (const [k, v] of briefRows) {
    if (v?.trim()) children.push(kv(k, v));
  }

  for (const step of run.steps) {
    const meta = META_BY_ID[step.agentId];
    if (!meta) continue;
    children.push(
      new Paragraph({
        text: `${meta.codename} AGENT — ${meta.name}`,
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 320, after: 60 },
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `${meta.outputLabel} · ${step.provider ?? "—"} · ${step.model ?? "—"} · ${step.status}`,
            italics: true,
            size: 17,
            color: "6B7079",
          }),
        ],
        spacing: { after: 140 },
      }),
      ...markdownToParagraphs(step.output || "_(no output)_", 1),
    );
  }

  /* Sources */
  const sources = collectSources(run.steps);
  if (sources.length) {
    children.push(partHeading("Sources"));
    sources.forEach((c, i) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${String(i + 1).padStart(2, "0")}  ` , bold: true }),
            new TextRun({ text: `${c.title} — ${c.url}` }),
          ],
          spacing: { after: 40 },
        }),
      );
    });
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            // Bengali is a complex script, so Word picks the `cs` font for it.
            font: { ascii: "Calibri", hAnsi: "Calibri", cs: BANGLA_FONT },
          },
        },
      },
    },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

function collectSources(steps: RunStep[]) {
  const seen = new Map<string, { title: string; url: string }>();
  for (const step of steps) {
    for (const c of step.citations ?? []) {
      if (!seen.has(c.url)) seen.set(c.url, c);
    }
  }
  return [...seen.values()];
}
