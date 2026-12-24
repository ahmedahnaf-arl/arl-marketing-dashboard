/**
 * Markdown → Gutenberg block markup.
 *
 * The agents write markdown, but the WordPress REST API stores post content
 * verbatim: hand it `## Heading` and the editor shows a literal `## Heading`.
 * Plain HTML would render, but the block editor swallows it into one big
 * Classic block that is miserable to edit. So we emit real block markup — each
 * heading, paragraph, list and table becomes its own editable block.
 *
 * This is deliberately scoped to what the SCRIBE/POLISH/HERALD prompts actually
 * produce (headings, paragraphs, bullets, tables, links, bold, and the FAQ
 * JSON-LD). It is not a general-purpose markdown implementation.
 */

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * Inline spans. Code spans are split out rather than swapped for a placeholder,
 * so there is no sentinel that ordinary body text could be mistaken for; each
 * segment between them is escaped and formatted on its own.
 */
function inline(text: string): string {
  return text
    .split(/(`[^`]+`)/g)
    .map((part) =>
      part.length > 1 && part.startsWith("`") && part.endsWith("`")
        ? `<code>${escapeHtml(part.slice(1, -1))}</code>`
        : formatSpans(escapeHtml(part)),
    )
    .join("");
}

function formatSpans(escaped: string): string {
  // Links before emphasis, so a URL containing underscores survives.
  const linked = escaped.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g,
    (_m, label: string, href: string) => {
      const external = /^https?:\/\//i.test(href) && !href.includes("ibos.io");
      const rel = external ? ' target="_blank" rel="noreferrer noopener"' : "";
      return `<a href="${href}"${rel}>${label}</a>`;
    },
  );

  return linked
    .replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>");
}

/**
 * Which flavour of output the current render is producing. WordPress wants
 * Gutenberg block markup; a headless CMS wants clean HTML. The parsing is
 * identical, only serialisation differs, so a module-level flag lets every
 * builder switch without threading a parameter through all of them. Safe
 * because a render is fully synchronous and never re-enters.
 */
type RenderMode = "wordpress" | "html";
let renderMode: RenderMode = "wordpress";

const block = (name: string, html: string, attrs?: object) => {
  if (renderMode === "html") return html;
  const json = attrs && Object.keys(attrs).length ? ` ${JSON.stringify(attrs)}` : "";
  return `<!-- wp:${name}${json} -->\n${html}\n<!-- /wp:${name} -->`;
};

/** A markdown table needs a `|---|` separator on its second line. */
const isTableSeparator = (line: string) =>
  /^\s*\|?[\s:-]*-[\s|:-]*\|?\s*$/.test(line) && line.includes("-");

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

function tableBlock(rows: string[][]): string {
  const [header, ...body] = rows;
  const cells = (row: string[], tag: "th" | "td") =>
    row.map((c) => `<${tag}>${inline(c)}</${tag}>`).join("");
  const thead = `<thead><tr>${cells(header, "th")}</tr></thead>`;
  const tbody = body.length
    ? `<tbody>${body.map((r) => `<tr>${cells(r, "td")}</tr>`).join("")}</tbody>`
    : "";
  return block(
    "table",
    `<figure class="wp-block-table"><table>${thead}${tbody}</table></figure>`,
  );
}

function listBlock(items: string[], ordered: boolean): string {
  const inner = items
    .map((item) => block("list-item", `<li>${inline(item)}</li>`))
    .join("\n");
  const tag = ordered ? "ol" : "ul";
  return block(
    "list",
    `<${tag}>\n${inner}\n</${tag}>`,
    ordered ? { ordered: true } : undefined,
  );
}

const MEDIA_MARKER = /^\[(IMAGE|VIDEO):\s*(.+?)\]$/i;
/** `[IMAGE:#2]` points at a slot the human filled in on the ORIGIN brief. */
const SLOT_REFERENCE = /^#(\d+)$/;

/** What a resolved slot turned into, once the upload step has run. */
export interface ResolvedMedia {
  type: "image" | "video";
  description: string;
  /** Media library URL for an image; the watch URL for a video. */
  url: string;
  /** Media library attachment id. Images only. */
  id?: number;
}

const YOUTUBE_ID =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i;

function imageBlock(media: ResolvedMedia): string {
  const alt = escapeHtml(media.description);
  // The wp-image-<id> class is meaningless off WordPress, so plain HTML omits it.
  const cls =
    renderMode === "wordpress" && media.id ? ` class="wp-image-${media.id}"` : "";
  const img = `<img src="${escapeHtml(media.url)}" alt="${alt}"${cls}/>`;
  const caption = media.description
    ? `<figcaption class="wp-element-caption">${inline(media.description)}</figcaption>`
    : "";
  return block(
    "image",
    `<figure class="wp-block-image size-large">${img}${caption}</figure>`,
    media.id ? { id: media.id, sizeSlug: "large" } : { sizeSlug: "large" },
  );
}

function videoBlock(media: ResolvedMedia): string {
  const id = YOUTUBE_ID.exec(media.url)?.[1];
  // Anything that is not recognisably YouTube stays a plain link rather than a
  // broken embed.
  if (!id) {
    return block(
      "paragraph",
      `<p><a href="${escapeHtml(media.url)}" target="_blank" rel="noreferrer noopener">${inline(
        media.description || media.url,
      )}</a></p>`,
    );
  }
  // WordPress auto-embeds a bare YouTube URL; a headless site will not, so plain
  // HTML gets a real iframe instead.
  if (renderMode === "html") {
    return `<figure class="wp-block-embed is-type-video is-provider-youtube"><div class="wp-block-embed__wrapper"><iframe width="560" height="315" src="https://www.youtube.com/embed/${encodeURIComponent(
      id,
    )}" title="${escapeHtml(
      media.description || "YouTube video",
    )}" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy"></iframe></div></figure>`;
  }
  return block(
    "embed",
    `<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube wp-embed-aspect-16-9 wp-has-aspect-ratio"><div class="wp-block-embed__wrapper">\n${escapeHtml(
      media.url,
    )}\n</div></figure>`,
    {
      url: media.url,
      type: "video",
      providerNameSlug: "youtube",
      responsive: true,
      className: "wp-embed-aspect-16-9 wp-has-aspect-ratio",
    },
  );
}

/**
 * A marker with no media behind it — either the agent described a picture the
 * brief never supplied, or a slot failed to upload. It stays loudly visible in
 * the editor rather than being dropped, so an unfinished post cannot quietly
 * reach publish.
 */
function mediaPlaceholder(kind: string, brief: string): string {
  return block(
    "paragraph",
    `<p class="brandpilot-media-placeholder"><strong>${kind.toUpperCase()} NEEDED —</strong> ${inline(
      brief,
    )}</p>`,
    { className: "brandpilot-media-placeholder" },
  );
}

function renderMarker(
  kind: string,
  reference: string,
  media: Map<number, ResolvedMedia>,
): string {
  const slot = SLOT_REFERENCE.exec(reference.trim())?.[1];
  const resolved = slot ? media.get(Number(slot)) : undefined;

  if (!resolved) {
    // Keep the slot number in the placeholder: it is how the human finds which
    // asset went missing.
    return mediaPlaceholder(kind, slot ? `supplied slot #${slot}` : reference);
  }
  return resolved.type === "video" ? videoBlock(resolved) : imageBlock(resolved);
}

/** WordPress Gutenberg block markup. */
export function markdownToBlocks(
  markdown: string,
  media: Map<number, ResolvedMedia> = new Map(),
): string {
  renderMode = "wordpress";
  return render(markdown, media);
}

/** Clean semantic HTML for a headless CMS or any non-WordPress target. */
export function markdownToHtml(
  markdown: string,
  media: Map<number, ResolvedMedia> = new Map(),
): string {
  renderMode = "html";
  return render(markdown, media);
}

function render(
  markdown: string,
  media: Map<number, ResolvedMedia> = new Map(),
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const text = paragraph.join(" ").trim();
    if (text) blocks.push(block("paragraph", `<p>${inline(text)}</p>`));
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    // Fenced blocks. HERALD wraps the FAQ JSON-LD in a fence; that has to end
    // up as live schema, not as a code sample printed on the page.
    if (/^```/.test(trimmed)) {
      flushParagraph();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        body.push(lines[i]);
        i++;
      }
      const content = body.join("\n").trim();
      blocks.push(
        /^<script[\s>]/i.test(content)
          ? block("html", content)
          : block(
              "code",
              `<pre class="wp-block-code"><code>${escapeHtml(content)}</code></pre>`,
            ),
      );
      continue;
    }

    const marker = MEDIA_MARKER.exec(trimmed);
    if (marker) {
      flushParagraph();
      blocks.push(renderMarker(marker[1], marker[2], media));
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      blocks.push(
        block(
          "heading",
          `<h${level}>${inline(heading[2])}</h${level}>`,
          // The editor assumes h2 and omits the attribute for it.
          level === 2 ? undefined : { level },
        ),
      );
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      blocks.push(
        block("separator", '<hr class="wp-block-separator has-alpha-channel-opacity"/>'),
      );
      continue;
    }

    // Tables: only when the next line is a separator, so a stray pipe in prose
    // is not mistaken for one.
    if (trimmed.startsWith("|") && isTableSeparator(lines[i + 1] ?? "")) {
      flushParagraph();
      const rows = [splitRow(trimmed)];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      i--;
      blocks.push(tableBlock(rows));
      continue;
    }

    const ordered = /^\d+[.)]\s+/.test(trimmed);
    if (ordered || /^[-*+]\s+/.test(trimmed)) {
      flushParagraph();
      const itemOf = (t: string) =>
        (ordered ? /^\d+[.)]\s+(.*)$/.exec(t) : /^[-*+]\s+(.*)$/.exec(t))?.[1];
      const items: string[] = [];
      while (i < lines.length) {
        const item = itemOf(lines[i].trim());
        if (item === undefined) break;
        items.push(item);
        i++;
      }
      i--;
      blocks.push(listBlock(items, ordered));
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^>\s?(.*)$/.exec(lines[i].trim());
        if (!m) break;
        items.push(m[1]);
        i++;
      }
      i--;
      blocks.push(
        block(
          "quote",
          `<blockquote class="wp-block-quote"><p>${inline(items.join(" "))}</p></blockquote>`,
        ),
      );
      continue;
    }

    // Raw HTML the agent emitted directly — pass it through untouched.
    if (/^<[a-z!/]/i.test(trimmed)) {
      flushParagraph();
      const body: string[] = [trimmed];
      const tag = /^<\s*([a-z0-9]+)/i.exec(trimmed)?.[1]?.toLowerCase();
      if (tag) {
        const closing = new RegExp(`</\\s*${tag}\\s*>`, "i");
        while (i < lines.length && !closing.test(lines[i])) {
          i++;
          if (i < lines.length) body.push(lines[i]);
        }
      }
      blocks.push(block("html", body.join("\n").trim()));
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  return blocks.join("\n\n");
}
