import type { AgentId, Effort, Provider, Track } from "./types";

/**
 * Display-only metadata for the seven roles. Kept separate from `agents.ts` so
 * client components can import it without pulling the long system prompts into
 * the browser bundle.
 */
export interface AgentMeta {
  id: AgentId | "brief";
  order: number;
  /** Short callsign shown as the headline on each pipeline node. */
  codename: string;
  /** One-line description of what the codename does, shown under it. */
  tagline: string;
  /** The formal role from the team chart. */
  name: string;
  nameBn: string;
  responsibility: string;
  outputLabel: string;
  /** The Brief Provider is a human filling in a form, not a model. */
  human?: boolean;
}

export const ROLE_META: AgentMeta[] = [
  {
    id: "brief",
    order: 1,
    codename: "ORIGIN",
    tagline: "Where the campaign starts",
    name: "Brief Provider",
    nameBn: "ব্রিফ প্রোভাইডার",
    responsibility:
      "Objective, audience, product, offer, platform ও deadline প্রদান করা",
    outputLabel: "Initial Brief",
    human: true,
  },
  {
    id: "research",
    order: 2,
    codename: "SCOUT",
    tagline: "Searches the field, maps the competition",
    name: "Brief & Research Analyst",
    nameBn: "ব্রিফ ও রিসার্চ অ্যানালিস্ট",
    responsibility:
      "Brief পরিষ্কার করা, missing information খুঁজে বের করা এবং competitor content বিশ্লেষণ করা",
    outputLabel: "Final Brief + Research Insights",
  },
  {
    id: "ideator",
    order: 3,
    codename: "SPARK",
    tagline: "Turns insight into angles",
    name: "Content Ideator",
    nameBn: "কনটেন্ট আইডিয়েটর",
    responsibility:
      "Research অনুযায়ী content angle, hook, format ও visual direction তৈরি করা",
    outputLabel: "Content Ideas",
  },
  {
    id: "copywriter",
    order: 5,
    codename: "FORGE",
    tagline: "Hammers the angle into copy",
    name: "Creative Copywriter",
    nameBn: "ক্রিয়েটিভ কপিরাইটার",
    responsibility: "Static, Carousel বা Reel-এর মূল creative copy লেখা",
    outputLabel: "Headline, Card Copy বা Script",
  },
  {
    id: "caption",
    order: 6,
    codename: "ECHO",
    tagline: "Gives the creative its voice",
    name: "Caption Writer",
    nameBn: "ক্যাপশন রাইটার",
    responsibility:
      "Hook → Problem → Narrative → Solution → CTA অনুযায়ী caption লেখা",
    outputLabel: "Final Caption",
  },
  {
    id: "qc",
    order: 7,
    codename: "SENTRY",
    tagline: "Guards the gate, breaks the work",
    name: "Content Quality Checker",
    nameBn: "কনটেন্ট কোয়ালিটি চেকার",
    responsibility:
      "Brief alignment, brand tone, grammar, clarity, factual accuracy ও CTA যাচাই করা",
    outputLabel: "Reviewed Content",
  },
  {
    id: "approver",
    order: 8,
    codename: "SEAL",
    tagline: "Signs it off, ships it out",
    name: "Content Approver",
    nameBn: "কনটেন্ট অ্যাপ্রুভার",
    responsibility:
      "সংশ্লিষ্ট stakeholder-এর কাছ থেকে final approval নিশ্চিত করা",
    outputLabel: "Approved Content",
  },
];

/** The SEO track — a full keyword-to-draft workflow on its own page. */
export const SEO_ROLE_META: AgentMeta[] = [
  {
    id: "brief",
    order: 1,
    codename: "ORIGIN",
    tagline: "Where the article starts",
    name: "Brief Provider",
    nameBn: "ব্রিফ প্রোভাইডার",
    responsibility: "Topic, seed keyword, audience ও product প্রদান করা",
    outputLabel: "Initial Brief",
    human: true,
  },
  {
    id: "quarry",
    order: 2,
    codename: "QUARRY",
    tagline: "Digs out the keywords worth winning",
    name: "Keyword Strategist",
    nameBn: "কীওয়ার্ড স্ট্র্যাটেজিস্ট",
    responsibility:
      "Keyword research, cannibalization audit ও clustering — এক cluster = এক blog",
    outputLabel: "Keyword Cluster + Cannibalization Check",
  },
  {
    id: "recon",
    order: 3,
    codename: "RECON",
    tagline: "Reads the top 5, then beats them",
    name: "SERP Analyst",
    nameBn: "সার্প অ্যানালিস্ট",
    responsibility:
      "Top-ranking page গুলোর heading ও gap বিশ্লেষণ করে শক্তিশালী outline বানানো",
    outputLabel: "SERP Analysis + Outline",
  },
  {
    id: "scribe",
    order: 4,
    codename: "SCRIBE",
    tagline: "Writes the long read, end to end",
    name: "Long-form Writer",
    nameBn: "লং-ফর্ম রাইটার",
    responsibility: "Outline অনুযায়ী পূর্ণ article, FAQ ও media placement লেখা",
    outputLabel: "Full Draft + FAQ",
  },
  {
    id: "polish",
    order: 5,
    codename: "POLISH",
    tagline: "Tunes every on-page signal",
    name: "On-page SEO Specialist",
    nameBn: "অন-পেজ এসইও স্পেশালিস্ট",
    responsibility:
      "Slug, meta tags, alt text, internal/external link ও schema ঠিক করা",
    outputLabel: "On-page SEO Package",
  },
  {
    id: "qc",
    order: 6,
    codename: "SENTRY",
    tagline: "Guards the gate, breaks the work",
    name: "Content Quality Checker",
    nameBn: "কনটেন্ট কোয়ালিটি চেকার",
    responsibility:
      "Fact-check, claim verification, brand tone ও pre-publish QA",
    outputLabel: "Reviewed Article",
  },
  {
    id: "herald",
    order: 7,
    codename: "HERALD",
    tagline: "Hands it to WordPress, ready to go",
    name: "Publishing Coordinator",
    nameBn: "পাবলিশিং কোঅর্ডিনেটর",
    responsibility:
      "WordPress draft package, thumbnail brief, indexing ও reverse internal linking plan",
    outputLabel: "Draft Package + Publish Plan",
  },
];

/** The Planner track — a paid-advertising campaign blueprint chain. */
export const PLANNER_ROLE_META: AgentMeta[] = [
  {
    id: "brief",
    order: 1,
    codename: "ORIGIN",
    tagline: "Where the plan starts",
    name: "Brief Provider",
    nameBn: "ব্রিফ প্রোভাইডার",
    responsibility:
      "Business, service lines, target market, channel, duration ও lead-magnet প্রদান করা",
    outputLabel: "Initial Brief",
    human: true,
  },
  {
    id: "architect",
    order: 2,
    codename: "ARCHITECT",
    tagline: "Splits the market, builds the account",
    name: "Campaign Architect",
    nameBn: "ক্যাম্পেইন আর্কিটেক্ট",
    responsibility:
      "Market-কে geo cluster-এ ভাগ, service থেকে ad group, সব quantity ঠিক করা",
    outputLabel: "Campaign Architecture + Executive Summary",
  },
  {
    id: "mapper",
    order: 3,
    codename: "MAPPER",
    tagline: "Counts every asset that must be made",
    name: "Asset & Production Planner",
    nameBn: "অ্যাসেট ও প্রোডাকশন প্ল্যানার",
    responsibility:
      "Creative requirement, reuse rule ও production total ঠিক করা",
    outputLabel: "Asset & Production Requirements",
  },
  {
    id: "briefer",
    order: 4,
    codename: "BRIEFER",
    tagline: "Briefs every ad group, end to end",
    name: "Creative & Lead-Magnet Briefer",
    nameBn: "ক্রিয়েটিভ ও লিড-ম্যাগনেট ব্রিফার",
    responsibility:
      "প্রতিটা ad group-এর landing page, CTA, creative ও lead-magnet brief",
    outputLabel: "Per-Ad-Group Execution Briefs",
  },
  {
    id: "roadmap",
    order: 5,
    codename: "ROADMAP",
    tagline: "Phases the launch, assigns the teams",
    name: "Rollout & Operations Planner",
    nameBn: "রোলআউট ও অপারেশন্স প্ল্যানার",
    responsibility:
      "Phased launch schedule, team responsibility ও final checklist",
    outputLabel: "Phased Rollout + Team Plan + Checklist",
  },
];

export const SEO_AGENT_IDS = SEO_ROLE_META.filter((r) => !r.human).map(
  (r) => r.id,
) as AgentId[];

/**
 * The Autopilot track — the fully-automated SEO chain. It reuses the SEO role
 * cards but drops SENTRY (no QC) and HERALD (publish + reverse-linking happen in
 * code, not via an agent). Keep this list in sync with AUTOPILOT_AGENT_IDS in
 * lib/autopilot.ts (kept separate so this client-safe module never imports the
 * server-only autopilot orchestrator).
 */
export const STRATEGIST_META: AgentMeta = {
  id: "strategist",
  order: 4,
  codename: "STRATEGIST",
  tagline: "Learns what wins, then plans the win",
  name: "Content Strategist",
  nameBn: "কনটেন্ট স্ট্র্যাটেজিস্ট",
  responsibility:
    "Competitor কৌশল + brand-এর past performance learnings মিলিয়ে strategy brief",
  outputLabel: "Strategy Brief",
};

const seoById = (id: string) => SEO_ROLE_META.find((r) => r.id === id)!;

export const AUTOPILOT_ROLE_META: AgentMeta[] = [
  SEO_ROLE_META[0], // ORIGIN
  seoById("quarry"),
  seoById("recon"),
  STRATEGIST_META,
  seoById("scribe"),
  seoById("polish"),
];

export const AUTOPILOT_AGENT_IDS = AUTOPILOT_ROLE_META.filter((r) => !r.human).map(
  (r) => r.id,
) as AgentId[];

export const PLANNER_AGENT_IDS = PLANNER_ROLE_META.filter((r) => !r.human).map(
  (r) => r.id,
) as AgentId[];

export const AGENT_META = ROLE_META.filter(
  (r): r is AgentMeta & { id: AgentId } => !r.human,
);

/** Tracks share the ORIGIN and SENTRY entries; later spreads win on conflict. */
export const META_BY_ID = Object.fromEntries(
  [
    ...ROLE_META,
    ...SEO_ROLE_META.filter((r) => r.id !== "brief"),
    ...PLANNER_ROLE_META.filter((r) => r.id !== "brief"),
    STRATEGIST_META,
  ].map((r) => [r.id, r]),
) as Record<string, AgentMeta>;

export const SOCIAL_AGENT_IDS: AgentId[] = [
  "research",
  "ideator",
  "copywriter",
  "caption",
  "qc",
  "approver",
];

/** The display metadata source for a fixed track. */
function roleSource(track: Track | undefined): AgentMeta[] {
  if (track === "seo") return SEO_ROLE_META;
  if (track === "autopilot") return AUTOPILOT_ROLE_META;
  if (track === "planner") return PLANNER_ROLE_META;
  return ROLE_META;
}

/** The agents that run for a brief, in pipeline order. */
export function agentIdsFor(track: Track | undefined): AgentId[] {
  if (track === "seo") return SEO_AGENT_IDS;
  if (track === "autopilot") return AUTOPILOT_AGENT_IDS;
  if (track === "planner") return PLANNER_AGENT_IDS;
  return SOCIAL_AGENT_IDS;
}

/** Same list as display metadata, with ORIGIN in front. */
export function rolesFor(track: Track | undefined): AgentMeta[] {
  const source = roleSource(track);
  const ids = agentIdsFor(track);
  return [source[0], ...ids.map((id) => metaFor(id, track))];
}

/** SENTRY has a different responsibility line per track. */
export function metaFor(id: AgentId, track: Track | undefined): AgentMeta {
  return roleSource(track).find((r) => r.id === id) ?? META_BY_ID[id];
}

/** Models offered in the per-agent dropdowns on the Settings page. */
export const MODEL_OPTIONS: Record<
  Provider,
  { id: string; label: string; note: string }[]
> = {
  anthropic: [
    {
      id: "claude-opus-4-8",
      label: "Claude Opus 4.8",
      note: "সবচেয়ে শক্তিশালী — research, ideation, copywriting",
    },
    {
      id: "claude-sonnet-5",
      label: "Claude Sonnet 5",
      note: "দ্রুত ও সাশ্রয়ী, মান প্রায় Opus-এর কাছাকাছি",
    },
    {
      id: "claude-haiku-4-5",
      label: "Claude Haiku 4.5",
      note: "সবচেয়ে দ্রুত ও সস্তা — সহজ ধাপের জন্য",
    },
  ],
  openai: [
    {
      id: "gpt-5.5",
      label: "GPT-5.5",
      note: "সবচেয়ে শক্তিশালী — research, ideation, QC",
    },
    { id: "gpt-5.4", label: "GPT-5.4", note: "শক্তিশালী ও তুলনামূলক দ্রুত" },
    { id: "gpt-5.4-mini", label: "GPT-5.4 mini", note: "দ্রুত ও সাশ্রয়ী" },
    { id: "gpt-5.1", label: "GPT-5.1", note: "স্থিতিশীল পূর্ববর্তী প্রজন্ম" },
    { id: "gpt-5", label: "GPT-5", note: "বেসলাইন GPT-5" },
    { id: "gpt-5-mini", label: "GPT-5 mini", note: "সস্তা ও দ্রুত" },
    {
      id: "gpt-4.1",
      label: "GPT-4.1",
      note: "non-reasoning legacy option",
    },
  ],
  deepseek: [
    {
      id: "deepseek-chat",
      label: "DeepSeek Chat (V3)",
      note: "দ্রুত ও খুব সস্তা — লেখা/QC-তে ভালো। Web search নেই।",
    },
    {
      id: "deepseek-reasoner",
      label: "DeepSeek Reasoner (R1)",
      note: "গভীর reasoning — cannibalization/analysis-এ ভালো। Web search নেই।",
    },
  ],
};

export const EFFORT_OPTIONS: Effort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** Why each agent's default model was picked — shown under its dropdown. */
export const AGENT_RECOMMENDATION: Record<AgentId, string> = {
  research:
    "Claude Opus 4.8 — native server-side web search আর deep multi-step reasoning, তাই সত্যিকারের competitor research এখানেই সবচেয়ে ভালো হয়। Web search শুধু Anthropic মডেলেই কাজ করে।",
  ideator:
    "Claude Opus 4.8 — research থেকে non-obvious angle বের করতে গভীর reasoning দরকার।",
  scribe:
    "Claude Opus 4.8 — ১৫০০+ শব্দের article-এ শুরু থেকে শেষ পর্যন্ত যুক্তি ও সুর ধরে রাখতে হয়, এখানে সবচেয়ে শক্তিশালী মডেলই ভালো।",
  quarry:
    "Claude Opus 4.8 + web search — keyword intent বোঝা আর cannibalization ধরা দুটোতেই আসল SERP দেখা লাগে। Ahrefs API যোগ হলে এটাই সেই data ব্যবহার করবে।",
  recon:
    "Claude Opus 4.8 + web search — top-ranking page গুলো সত্যিই পড়তে হয়, তাই live search বাধ্যতামূলক।",
  strategist:
    "GPT-5 / Claude Opus + web search — competitor-দের winning কৌশল বের করে brand-এর past performance learnings-এর সাথে মিলিয়ে strategy বানায়।",
  polish:
    "Claude Sonnet 5 — নিয়ম-ভিত্তিক কাজ (slug, meta length, alt text, link placement); দ্রুত মডেলেই নির্ভুল হয়।",
  herald:
    "Claude Sonnet 5 — নতুন কিছু লেখে না, packaging আর publish checklist তৈরি করে।",
  copywriter:
    "Claude Opus 4.8 — on-canvas copy-তে শব্দ কম, তাই প্রতিটা শব্দের ওজন বেশি; সবচেয়ে শক্তিশালী মডেল রাখা ভালো।",
  caption:
    "Claude Sonnet 5 — কাঠামো fixed (Hook→Problem→Narrative→Solution→CTA), দ্রুত মডেলেই মান ঠিক থাকে।",
  qc: "GPT-5 — আগের ধাপগুলো Claude লিখেছে, তাই আলাদা মডেল দিয়ে চেক করালে self-bias কমে আর ভুল বেশি ধরা পড়ে। OpenAI key না থাকলে Claude Opus 4.8-এ পাল্টে নিন।",
  approver:
    "Claude Sonnet 5 — নতুন কিছু তৈরি হয় না, শুধু packaging আর risk flagging; দ্রুত মডেলই যথেষ্ট।",
  architect:
    "OpenAI GPT-5 + web search — metro-র আসল sub-region/city ধরতে live search লাগে; DeepSeek-এ web নেই বলে city ভুল হতে পারে।",
  mapper:
    "OpenAI GPT-5 বা Claude — নিয়ম-ভিত্তিক aggregation, web search লাগে না; DeepSeek-ও চলে।",
  briefer:
    "OpenAI GPT-5 বা Claude Opus — অনেক ad group জুড়ে গভীরতা ধরে রাখতে শক্তিশালী মডেল ভালো।",
  roadmap:
    "DeepSeek বা যেকোনো মডেল — মূলত assembly ও scheduling; নতুন research লাগে না।",
};
