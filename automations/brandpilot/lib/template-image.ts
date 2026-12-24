import type { TemplateSettings } from "./types";

/**
 * Renders a blog title onto a brand's featured-image template (server-side, via
 * sharp compositing an SVG text layer over the template). This is the
 * template-based image path — one featured image per post, no AI generation.
 *
 * NOTE: SVG text rendering needs fonts installed in the runtime image; the
 * Dockerfile installs DejaVu (Latin) and best-effort Noto Bengali.
 */

export interface RenderedImage {
  bytes: Buffer;
  contentType: string;
  ext: string;
}

const escapeXml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** Greedy word wrap using an approximate character width for the font size. */
function wrapText(text: string, boxWidth: number, fontSize: number): string[] {
  const approxCharWidth = fontSize * 0.54;
  const maxChars = Math.max(6, Math.floor(boxWidth / approxCharWidth));
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [text];
}

export async function renderTitleOnTemplate(
  template: TemplateSettings,
  title: string,
): Promise<RenderedImage> {
  const sharp = (await import("sharp")).default;

  const base64 = template.imageDataUrl.includes(",")
    ? template.imageDataUrl.slice(template.imageDataUrl.indexOf(",") + 1)
    : template.imageDataUrl;
  const input = Buffer.from(base64, "base64");

  const meta = await sharp(input).metadata();
  const W = meta.width ?? 1200;
  const H = meta.height ?? 630;

  const boxY = ((template.boxYPct ?? 58) / 100) * H;
  const boxW = ((template.boxWidthPct ?? 62) / 100) * W;
  const color = template.color ?? "#ffffff";
  const align = template.align ?? "center";
  // For centered text, center the box on the image horizontally so a narrower
  // width stays centered (never full-bleed). Left/right honour the X offset.
  const boxX =
    align === "center" ? (W - boxW) / 2 : ((template.boxXPct ?? 8) / 100) * W;
  const weight = template.fontWeight ?? "bold";
  const text = (template.uppercase ? title.toUpperCase() : title).trim();

  let fontSize = Math.max(14, ((template.fontSizePct ?? 8) / 100) * H);
  const available = H - boxY - 0.03 * H;
  let lines = wrapText(text, boxW, fontSize);
  // Shrink to fit the vertical space if the title wraps to too many lines.
  while (lines.length * fontSize * 1.2 > available && fontSize > 14) {
    fontSize *= 0.92;
    lines = wrapText(text, boxW, fontSize);
  }

  const lineHeight = fontSize * 1.2;
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  const tx = align === "center" ? boxX + boxW / 2 : align === "right" ? boxX + boxW : boxX;
  const tspans = lines
    .map(
      (l, i) =>
        `<tspan x="${tx.toFixed(1)}" dy="${i === 0 ? 0 : lineHeight.toFixed(1)}">${escapeXml(l)}</tspan>`,
    )
    .join("");

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <text x="${tx.toFixed(1)}" y="${(boxY + fontSize).toFixed(1)}"
        font-family="DejaVu Sans, Noto Sans, Noto Sans Bengali, Arial, sans-serif"
        font-size="${fontSize.toFixed(1)}" font-weight="${weight}" fill="${color}"
        text-anchor="${anchor}"
        stroke="rgba(0,0,0,0.5)" stroke-width="${Math.max(1, fontSize * 0.03).toFixed(2)}"
        style="paint-order:stroke fill">${tspans}</text>
</svg>`;

  const bytes = await sharp(input)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .webp({ quality: 90 })
    .toBuffer();

  return { bytes, contentType: "image/webp", ext: "webp" };
}
