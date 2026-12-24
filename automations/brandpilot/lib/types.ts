import type { OutputId } from "./outputs";

export type Provider = "anthropic" | "openai" | "deepseek";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * Which pipeline a run belongs to. "social" and "seo" are the two fixed-roster
 * pages; "custom" is the unified Studio page, where the agent set comes from the
 * brief's selected outputs; "planner" is the paid-advertising campaign planner,
 * a separate multi-step chain that outputs an execution blueprint; "autopilot"
 * is the fully-automated SEO track — keyword in, published WordPress post out,
 * no human approval, runnable on a schedule with the page closed.
 */
export type Track = "social" | "seo" | "custom" | "planner" | "autopilot";

export type AgentId =
  // Social track
  | "research"
  | "ideator"
  | "copywriter"
  | "caption"
  | "approver"
  // SEO track
  | "quarry"
  | "recon"
  | "strategist"
  | "scribe"
  | "polish"
  | "herald"
  // Planner track (paid-ads campaign blueprint)
  | "architect"
  | "mapper"
  | "briefer"
  | "roadmap"
  // Shared
  | "qc";

/** Configuration for a single agent, editable from the dashboard. */
export interface AgentConfig {
  provider: Provider;
  model: string;
  effort: Effort;
  /** Only meaningful for Anthropic models — enables the server-side web search tool. */
  webSearch: boolean;
  /** Extra instructions appended to the agent's system prompt. */
  extraInstructions: string;
}

/** Brand guidelines every agent receives as shared context. */
export interface BrandGuidelines {
  brandName: string;
  productInfo: string;
  toneOfVoice: string;
  dos: string;
  donts: string;
  audienceNotes: string;
}

/** A saved, selectable brand. Runs snapshot the profile they used. */
export interface BrandProfile extends BrandGuidelines {
  id: string;
  /** Label shown in the profile picker. */
  name: string;
  /** Used by the SEO track for the content audit and internal linking. */
  websiteUrl: string;
  /**
   * Operator-provided competitor sites/pages (one per line or comma-separated).
   * When set, the research agents analyze THESE specific URLs instead of spending
   * searches discovering competitors — focused, and cheaper on tokens.
   */
  competitors?: string;
  /**
   * Legacy single Markdown brief. Superseded by `documents`; still read as a
   * fallback so older configs keep working. `websiteUrl` is auto-detected from it.
   */
  rawMarkdown?: string;
  /**
   * Brand knowledge files (Markdown, text, PDF, or Word). Their extracted text is
   * injected verbatim as the brand context for every agent (overriding the
   * structured fields), so one brand can carry several product docs at once.
   */
  documents?: BrandDocument[];
  /**
   * A featured-image template for this brand. When set, Autopilot renders the
   * blog title onto this template as the single featured image (no Magnific, no
   * body images) instead of generating one.
   */
  template?: TemplateSettings;
}

/** One uploaded brand knowledge file, stored as its extracted plain text. */
export interface BrandDocument {
  id: string;
  name: string;
  /** Extracted plain text (present on run snapshots; omitted in config metadata). */
  text?: string;
  /** Original type: "md" | "txt" | "pdf" | "docx" | "doc". */
  kind: string;
  chars: number;
}

/** A brand's featured-image template + where the blog title is drawn on it. */
export interface TemplateSettings {
  /** The template image as a data URL (data:image/…;base64,…). */
  imageDataUrl: string;
  /** Title text box, as percentages of the template's width/height (0–100). */
  boxXPct?: number;
  boxYPct?: number;
  boxWidthPct?: number;
  fontSizePct?: number; // font size as % of template height
  color?: string; // hex, e.g. "#ffffff"
  align?: "left" | "center" | "right";
  fontWeight?: "normal" | "bold";
  /** Uppercase the title. */
  uppercase?: boolean;
}

/**
 * One WordPress connection. Least privilege by design: an Application Password
 * for a dedicated non-admin user, stored server-side only, used for DRAFTS.
 * `siteUrl` is the public home URL (https://example.com), never the admin URL.
 */
export interface WordPressSite {
  id: string;
  label: string;
  siteUrl: string;
  username: string;
  applicationPassword: string;
  /** GA4 property id for this site's performance monitoring (e.g. "properties/123" or "123"). */
  ga4PropertyId?: string;
  /** Search Console property for this site (URL-prefix "https://site.com/" or "sc-domain:site.com"). */
  gscSiteUrl?: string;
}

/**
 * A non-WordPress publish target: a headless CMS (Strapi, Sanity-style REST) or
 * a custom endpoint on a Next.js / Laravel / PHP site. The field mapping says
 * which JSON keys the target expects, so one adapter serves many schemas.
 */
export interface HeadlessSite {
  id: string;
  label: string;
  /** The collection endpoint we POST to, e.g. https://cms.example.com/api/articles. */
  apiUrl: string;
  /** Bearer token; stored server-side, redacted toward the browser. When set it
   * is sent as `Authorization: Bearer <token>`. Leave empty and use `headers`
   * when the endpoint authenticates another way (cookie, x-api-key, etc.). */
  token: string;
  /**
   * Custom request headers sent on every call (connection test + create). These
   * win over the defaults, so they can supply cookie auth (`Cookie`), an API key
   * (`x-api-key`), or even replace `Authorization`. Values are secrets: stored
   * server-side and redacted toward the browser.
   */
  headers?: { key: string; value: string }[];
  /** Strapi nests fields under `data`; flat endpoints do not. */
  wrapInData: boolean;
  /**
   * How to keep the post unpublished until a human approves it:
   * - publishedAtNull: send `publishedAt: null` (Strapi)
   * - statusDraft: send `status: "draft"`
   * - publishedBool: send `published: false` (a boolean flag like Travilo uses)
   * - none: the endpoint handles draft state itself
   */
  draftStrategy: "publishedAtNull" | "statusDraft" | "publishedBool" | "none";
  /**
   * Which target field name each part of the article maps to (empty = do not
   * send that part). The left side is BrandPilot's source; the value is the
   * exact JSON key your API expects, so one mapping serves any Next.js schema
   * (e.g. content→"content" for Trackforce, content→"body" for Travilo).
   */
  fields: {
    title: string;
    content: string;
    slug?: string;
    excerpt?: string;
    metaTitle?: string;
    metaDescription?: string;
    focusKeyword?: string;
    subtitle?: string;
    category?: string;
    tag?: string;
    author?: string;
    date?: string;
    image?: string;
    ogImage?: string;
    heroAlt?: string;
    ogTitle?: string;
    ogDescription?: string;
    canonicalUrl?: string;
  };
  /** Fills the `author` field (BrandPilot has no author of its own). */
  authorName?: string;
  /** Fills image fields for headless targets (no image is uploaded for them). */
  defaultImageUrl?: string;
  /** Base URL for the `canonicalUrl` field; the slug is appended. */
  canonicalBase?: string;
  /** Constant fields sent verbatim on every post (e.g. robots, a fixed tag). */
  staticFields?: { key: string; value: string }[];
}

/** The autopilot steps whose model can be tuned from the UI (incl. the
 * post-publish ANALYST, which is not a pipeline agent but still uses a model). */
export type AutopilotAgentId =
  | "quarry"
  | "recon"
  | "strategist"
  | "scribe"
  | "polish"
  | "analyst";

/** Autopilot-only controls, edited from the Autopilot tab. */
export interface AutopilotSettings {
  /** Default article length when a run/schedule does not set one. */
  defaultWordCount?: number;
  /**
   * Hours a finished blog waits in review before auto-publishing. 0 = publish
   * immediately (no review hold). Applies to scheduled and manual runs.
   */
  reviewWindowHours?: number;
  /** Days after publish to check each blog's performance (default [10, 30, 60]). */
  monitorCheckpointsDays?: number[];
  /**
   * Optional per-step model overrides. When unset, autopilot auto-selects
   * (DeepSeek for writing, an OpenAI/Anthropic web-search model for research)
   * based on which keys exist.
   */
  agents?: Partial<Record<AutopilotAgentId, { provider: Provider; model: string }>>;
}

export interface AppConfig {
  anthropicApiKey: string;
  openaiApiKey: string;
  deepseekApiKey: string;
  ahrefsApiKey: string;
  /** OpenSEO MCP key (oseo_…). A credit-based fallback/complement to Ahrefs. */
  openseoApiKey: string;
  /** Magnific (Freepik) API key — Mystic image generation + upscaler. */
  magnificApiKey: string;
  wordpressSites: WordPressSite[];
  headlessSites: HeadlessSite[];
  brandProfiles: BrandProfile[];
  agents: Record<AgentId, AgentConfig>;
  /** Autopilot-specific tuning (word count, per-step model overrides). */
  autopilot?: AutopilotSettings;
  /**
   * When true, ALL WordPress auto-publishing is held — the scheduler skips the
   * publish loop and publishPrepared refuses to create posts, leaving runs
   * queued. A persisted, user-controllable kill switch (complements the
   * WP_PUBLISH_DISABLED env switch); set while re-setting up schedules.
   */
  publishingPaused?: boolean;
  /** Google OAuth client for connecting Analytics + Search Console (dashboard-set). */
  googleClientId: string;
  googleClientSecret: string;
  /** The connected Google account (refresh token) used for GA4 + GSC reads. */
  google?: GoogleConnection;
  /**
   * Google OAuth client for sending the daily email report through Gmail. When
   * the id is blank, the Analytics client above is reused.
   */
  gmailClientId?: string;
  gmailClientSecret?: string;
  /** The connected Gmail account the daily report is sent from. */
  gmail?: GmailConnection;
  /** Daily "yesterday's published blogs" email report. */
  emailDigest?: EmailDigestSettings;
  /** Git repo (GitLab) that holds the knowledge base (alternative to zip upload). */
  knowledgeGit?: KnowledgeGitSource;
  /** A GitHub knowledge source, pullable alongside the GitLab one. */
  knowledgeGitHub?: KnowledgeGitSource;
  /**
   * Browser-only: the last few characters of each stored secret, so Settings can
   * show which key is on file. Added by redactConfig, never persisted.
   */
  secretHints?: Record<string, string>;
}

export interface GoogleConnection {
  refreshToken: string;
  email?: string;
  connectedAt?: string;
}

export interface GmailConnection extends GoogleConnection {
  /** The app's public URL when Gmail was connected — used for links in emails. */
  appUrl?: string;
}

/** A git repo (GitLab, incl. self-hosted) that holds the knowledge base, pulled
 * on demand / on a schedule. */
export interface KnowledgeGitSource {
  /** e.g. https://gitlab.ibos.io/group/repo (optionally .../-/tree/branch/subdir). */
  repoUrl: string;
  branch?: string;
  /** Only ingest .md under this subfolder of the repo (optional). */
  subdir?: string;
  /** Personal/project access token for private repos; encrypted at rest, redacted to the browser. */
  token?: string;
  /** Re-pull daily via the scheduler tick (only when the repo changed). */
  autoSync?: boolean;
  connectedAt?: string;
  lastSyncedAt?: string;
  /** Latest commit SHA ingested — used to skip re-pull when nothing changed. */
  lastSha?: string;
  /** Background pull status (the pull runs async so the request can't time out). */
  syncStatus?: "syncing" | "ok" | "error";
  syncError?: string;
}

export interface EmailDigestSettings {
  enabled?: boolean;
  /** Who receives the report; defaults to the connected Gmail address. */
  recipients?: string[];
  /** Local send time "HH:MM" (default "09:00"). */
  timeOfDay?: string;
  /** IANA timezone for the send time and the report's day (default Asia/Dhaka). */
  timezone?: string;
}

/** One ingested markdown knowledge unit (frontmatter + body). */
export interface KnowledgeUnit {
  id: string;
  ownerId: string;
  path: string;
  folder?: string;
  product?: string;
  domain?: string;
  confidence?: string;
  confidentiality?: string;
  title?: string;
  body?: string;
  wordCount: number;
  embedding?: number[];
}

/** Per-product counts for the Knowledge Base tab. */
export interface KnowledgeProductStat {
  product: string;
  units: number;
  words: number;
}

/** Search intent for a blog. */
export type BlogIntent =
  | "informational"
  | "commercial"
  | "navigational"
  | "transactional";

/** One blog on a content plan (calendar item). */
export interface ContentPlanItem {
  id: string;
  planId: string;
  product: string;
  /** ISO date (YYYY-MM-DD) the blog is scheduled for. */
  scheduledDate: string;
  position: number;
  blogType: string;
  intent?: BlogIntent;
  title: string;
  keyword?: string;
  angle?: string;
  rationale?: string;
  /**
   * planned = proposed, awaiting approval; approved = eligible for the batch
   * writer (explicitly approved or auto-approved at the deadline); written =
   * blog generated; denied = rejected/denied, never write this topic.
   */
  status: "planned" | "approved" | "written" | "denied";
  runId?: string;
  /** Auto-publish state for a written blog scheduled on its calendar date. */
  publishStatus?: "scheduled" | "published" | "failed";
  /** Live URL of the published post (from the run), so the table can link to it. */
  publishedLink?: string;
  /** Label of the site the post was published to (e.g. "AKIJ iBOS"). */
  publishedSite?: string;
  /** GEO/AEO citation-readiness score (0-100) of the written blog, if scored. */
  geoScore?: number;
  /** "HH:MM" local time the blog should publish on its scheduledDate. */
  scheduledTime?: string;
  /** When the topic was approved (explicit or auto). */
  approvedAt?: string;
  /** When the topic/blog was rejected. */
  rejectedAt?: string;
}

/** A KB-grounded content plan: a de-duplicated calendar of unique blogs. */
export interface ContentPlan {
  id: string;
  ownerId?: string;
  product: string;
  title: string;
  createdAt: string;
  startDate: string;
  cadencePerWeek: number;
  items: ContentPlanItem[];
}

/** A competitor stored per product — web-discovered, KB-extracted, or manual. */
export interface ProductCompetitor {
  id: string;
  product: string;
  name: string;
  url?: string;
  source: "manual" | "discovered" | "kb";
  note?: string;
}

/** Per-product monthly content-plan schedule (the `plan_schedules` table's data). */
export interface PlanSchedule {
  id: string;
  ownerId?: string;
  product: string;
  enabled: boolean;
  /** Day of month (1–28) the monthly plan run fires. */
  dayOfMonth: number;
  /** "HH:MM" local time the monthly run fires. */
  timeOfDay: string;
  /** IANA timezone, e.g. "Asia/Dhaka". */
  timezone: string;
  /** auto = agent suggests the blog count; manual = use manualCount. */
  countMode: "auto" | "manual";
  manualCount?: number;
  cadencePerWeek: number;
  wordpressSiteId?: string;
  /** Headless (Next.js / custom API) target; set this OR wordpressSiteId. */
  headlessSiteId?: string;
  contentLanguage?: ContentLanguage;
  webResearch?: boolean;
  /** "HH:MM" local time each written blog auto-publishes on its calendar date. */
  publishTime?: string;
  /**
   * Autopilot redesign fields. When dailyCadence is on, the monthly run plans one
   * topic per calendar day of the target month (count = days in month, cadence 7),
   * ignoring countMode/manualCount/cadencePerWeek.
   */
  dailyCadence?: boolean;
  /**
   * Plan for the month AFTER the run fires (so a run on, say, the 28th prepares
   * next month and day-1 publishing is ready). Default true in the new model.
   */
  planForNextMonth?: boolean;
  /** Day of the publish-month after which remaining 'planned' items auto-approve. Default 3. */
  approvalDeadlineDay?: number;
  /** Rolling written-ahead buffer target in days. Default 10. */
  bufferDays?: number;
  /** Refill the buffer when the written-but-unpublished runway drops to this many days. Default 2. */
  minBufferDays?: number;
  /** Brand profile (featured-image template) applied to blogs written for this plan. */
  brandProfileId?: string;
  /** Word count target for written blogs. */
  wordCount?: number;
  /** Publish month (YYYY-MM) the approval reminder was last sent for (send-once marker). */
  lastReminderMonth?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  lastPlanId?: string;
  lastError?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** A knowledge-base chat source (one retrieved KB unit shown under an answer). */
export interface KbChatSource {
  id: string;
  title: string;
  product?: string;
  path: string;
}

/** One message in a KB chat thread. */
export interface KbChatMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
  sources?: KbChatSource[];
  createdAt?: string;
}

/** A KB chat conversation (history lives per thread). */
export interface KbChatThread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/** Script/language the customer-facing deliverables must be written in. */
export type ContentLanguage = "English" | "Bangla" | "Banglish";

/** The Initial Brief — filled in by a human (the "Brief Provider" role). */
export interface Brief {
  track: Track;
  title: string;
  contentLanguage: ContentLanguage;
  brandProfileId: string;
  objective: string;
  audience: string;
  product: string;
  offer: string;
  platform: string;
  format: string;
  deadline: string;
  extraContext: string;
  /**
   * The target market for this content — a country and/or city the human types
   * (e.g. "Dhaka, Bangladesh", "United States"). Given to every agent so
   * research, examples, currency, and phrasing localise to that place.
   */
  geoLocation?: string;
  /** SEO track only. */
  seedKeyword?: string;
  targetUrl?: string;
  /** Target length for the article, in words. */
  wordCount?: number;
  /** Two-letter country for Ahrefs volume/difficulty lookups. */
  ahrefsCountry?: string;
  /** Which connected WordPress site the draft goes to. */
  wordpressSiteId?: string;
  /** Which connected headless/custom site the draft goes to, if not WordPress. */
  headlessSiteId?: string;
  /**
   * Autopilot track only. When true the pipeline runs end to end with no human
   * gate: it generates images, then publishes straight to WordPress (status
   * "publish") and adds reverse internal links from related existing posts.
   */
  autoPublish?: boolean;
  /** Autopilot: generate blog images with Magnific. */
  generateImages?: boolean;
  /** Autopilot: add reverse internal links from existing posts after publish. */
  autoReverseLink?: boolean;
  /** Autopilot: target WordPress category id (fixed). Ignored if categoryAuto. */
  categoryId?: number;
  /** Autopilot: let the AI pick the best existing category (falls back to categoryId). */
  categoryAuto?: boolean;
  /** The schedule that produced this run, if any. */
  scheduleId?: string;
  /** Knowledge tab: the content_plan_items row this run was written for, if any. */
  planItemId?: string;
  /**
   * Content Decay refresh: the WordPress post id this run should UPDATE in place
   * (same URL) instead of creating a new post. When set, the run skips the
   * duplicate check (it is intentionally the same topic) and publishes by
   * updating that post. The target site is this brief's wordpressSiteId.
   */
  refreshPostId?: number;
  /** Knowledge tab: whether the writer used live web research (so a rewrite can honour it). */
  webResearch?: boolean;
  /** Autopilot: company KB product to ground the article in (from the Knowledge base). */
  knowledgeProduct?: string;
  /** Images and videos the human supplies up front. SEO track only. */
  mediaAssets?: MediaAsset[];
  /**
   * Unified "custom" track only. The deliverables the human selected, and the
   * resolved agent set to run (derived from the outputs, then optionally
   * fine-tuned). When `agentIds` is set the pipeline runs exactly those, in
   * canonical order, instead of the fixed track roster.
   */
  outputs?: OutputId[];
  agentIds?: AgentId[];
  /**
   * Planner track only. The service lines to advertise (one per line), the
   * advertising channel, how many days the rollout spans, and the lead-magnet
   * format. The market comes from `geoLocation`; the agent segments it itself.
   */
  services?: string;
  /** One or more advertising channels the plan targets. */
  channel?: string[];
  campaignDurationDays?: number;
  /** One or more lead-magnet formats to produce. */
  leadMagnet?: string[];
}

/**
 * A picture or video the human hands to the pipeline in the ORIGIN brief.
 * SCRIBE decides where each one belongs and refers to it by `slot`, which is
 * what survives the agent rewriting everything else about the marker.
 */
export interface MediaAsset {
  /** 1-based, stable for the life of the brief; what `[IMAGE:#2]` points at. */
  slot: number;
  type: "image" | "video";
  url: string;
  /** What it shows. Becomes the alt text, and tells SCRIBE where it fits. */
  description: string;
}

export type StepStatus = "pending" | "running" | "done" | "error";

export interface RunStep {
  agentId: AgentId;
  status: StepStatus;
  output: string;
  error?: string;
  provider?: Provider;
  model?: string;
  /** Sources cited by the web search tool, if any. */
  citations?: { title: string; url: string }[];
  usage?: { inputTokens: number; outputTokens: number };
  startedAt?: string;
  finishedAt?: string;
  /** True once a human edited this step's output on the dashboard before the
   * next agent ran, so the UI can show an "edited" badge. */
  edited?: boolean;
  /** Human feedback to address on the next re-run of this step (appended to the
   * agent's system prompt for that run). */
  feedback?: string;
  /** True when the provider auto-failed-over to an alternate on this step. */
  failedOver?: boolean;
}

export type RunStatus = "draft" | "running" | "completed" | "failed";

/**
 * A lightweight run row for list views (History, Recent runs, the runs API).
 * Computed in SQL from the run's jsonb so list pages never transfer the full
 * run blob (every agent's output) — that was the main dashboard slowness.
 */
export interface RunSummary {
  id: string;
  createdAt: string;
  status: RunStatus;
  track: Track;
  title: string;
  objective: string;
  platform: string;
  format: string;
  contentLanguage?: string;
  approvedByHuman: boolean;
  doneSteps: number;
  totalSteps: number;
  publishedLink?: string;
}

/**
 * GEO / AEO citation-readiness heuristic for a finished article (see
 * lib/geo-score.ts). `overall` is a 0-100 blend of three answer-engine scores
 * (AI Overview 40%, Perplexity 35%, ChatGPT 25%). It is an editorial readiness
 * signal, not a probability that any engine will cite the page.
 */
export interface GeoScore {
  overall: number;
  engines: { aiOverview: number; perplexity: number; chatgpt: number };
  signals: {
    inlineCitations: number;
    uniqueSources: number;
    sourcedStats: number;
    unsourcedStats: number;
    h1Count: number;
    h2Count: number;
    cleanHierarchy: boolean;
    answerFirst: boolean;
    entityDefinitions: number;
    selfContainedSections: number;
    tables: number;
    listItems: number;
    hasFaq: boolean;
    images: number;
    hasTitle: boolean;
    hasMetaDescription: boolean;
  };
  /** Up to 3 highest-impact, plain-English improvements. */
  recommendations: string[];
  computedAt: string;
}

export interface Run {
  id: string;
  /** The user who created this run. Runs are private to their owner. */
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
  status: RunStatus;
  brief: Brief;
  /** Snapshot of the brand profile used for this run. */
  brand: BrandProfile;
  steps: RunStep[];
  /** Cached Ahrefs context block, computed once per run. In step-by-step mode
   * each agent runs in its own request, so caching here keeps us from spending
   * Ahrefs units (and adding latency) on every step. */
  dataBlock?: string;
  /** Human sign-off, set from the run detail page. */
  approvedByHuman: boolean;
  approvedAt?: string;
  /** Set once a draft has been pushed, so it cannot be created twice. */
  wordpressDraft?: {
    id: number;
    status: string;
    editUrl: string;
    rankMathApplied: boolean;
    featuredImageSet?: boolean;
    siteId: string;
    siteLabel: string;
    createdAt: string;
    /** How many supplied slots made it into the post. */
    mediaUploaded?: number;
    /** Per-slot upload failures, so a missing picture is never silent. */
    mediaErrors?: string[];
  };
  /** Set once pushed to a headless/custom target, so it cannot be created twice. */
  headlessDraft?: {
    id?: string | number;
    status: string;
    siteId: string;
    siteLabel: string;
    createdAt: string;
  };
  /**
   * Autopilot review state. After the blog + image are ready it waits as
   * "pending" until publishAfter, then auto-publishes; a human can Publish now,
   * Cancel, or give feedback (re-run) in the meantime. "published"/"cancelled"
   * are terminal. Absent for runs made before the review flow, or when the
   * review window is 0 (immediate publish).
   */
  reviewStatus?: "pending" | "publishing" | "published" | "cancelled" | "failed";
  /** ISO time the pending run auto-publishes at. */
  publishAfter?: string;
  /** How many times publishPrepared has attempted to publish this run. A hard
   * safety rail: past a small cap the run is failed rather than retried forever. */
  publishAttempts?: number;
  /** The rendered, ready-to-publish payload, held during the review window. */
  pendingPublish?: {
    siteId: string;
    siteLabel: string;
    title: string;
    content: string;
    slug?: string;
    metaTitle?: string;
    metaDescription?: string;
    focusKeyword?: string;
    featuredMediaId?: number;
    categoryIds?: number[];
    tagIds?: number[];
  };
  /** Autopilot: the live post published straight to WordPress (status publish). */
  published?: PublishedPost;
  /** GEO/AEO citation-readiness heuristic, computed when the article is finalized. */
  geoScore?: GeoScore;
  /** Autopilot: images generated with Magnific for this run. */
  generatedImages?: GeneratedImage[];
  /** Autopilot: reverse internal links added to existing posts after publish. */
  reverseLinks?: ReverseLink[];
  /** Autopilot: human-readable log of every automated step and its outcome. */
  autopilotLog?: AutopilotLogEntry[];
  /** Autopilot: post-publish performance monitoring (GA4 + GSC) + learnings. */
  monitoring?: RunMonitoring;
  /** Autopilot: auto-retry state for a failed run (e.g. API balance ran out).
   * `at` absent once the max attempts are used up. */
  retry?: { at?: string; count: number; lastError?: string };
}

export interface RunMonitoring {
  /** Days after publish to run a performance check. */
  checkpointsDays: number[];
  /** Next scheduled check (ISO); absent when all checkpoints are done. */
  nextCheckAt?: string;
  /** Completed checks, newest last. */
  checks: PerformanceCheck[];
  done?: boolean;
}

export interface PerformanceCheck {
  at: string;
  dayOffset: number;
  gsc?: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    topQueries?: { query: string; clicks: number; impressions: number; position: number }[];
  };
  ga4?: {
    sessions: number;
    engagedSessions: number;
    engagementRate: number;
    avgEngagementTime: number;
    conversions: number;
  };
  verdict?: "good" | "average" | "poor";
  analysis?: string;
  errors?: string[];
}

/** A distilled lesson from a published post's performance, applied to future posts. */
export interface BrandLearning {
  id: string;
  ownerId: string;
  brandProfileId: string;
  text: string;
  kind: "do" | "avoid";
  source?: string;
  createdAt: string;
}

/** A live WordPress post published by autopilot (not a draft). */
export interface PublishedPost {
  id: number;
  /** Public URL of the post. */
  link: string;
  editUrl: string;
  status: string;
  rankMathApplied: boolean;
  featuredImageSet?: boolean;
  siteId: string;
  siteLabel: string;
  createdAt: string;
}

/** One image Magnific produced for a run, tracked end to end for the audit log. */
export interface GeneratedImage {
  role: "featured" | "body";
  /** The Magnific prompt used. */
  prompt: string;
  /** Alt text / caption — what the image shows. */
  description: string;
  /** SEO-friendly file name (lowercase, hyphenated, .webp). */
  filename: string;
  /** Slot the body marker was rewritten to, e.g. 1 → [IMAGE:#1]. */
  slot?: number;
  magnificUrl?: string;
  upscaledUrl?: string;
  wpMediaId?: number;
  wpSourceUrl?: string;
  error?: string;
}

/** A reverse internal link added to an existing post pointing at the new one. */
export interface ReverseLink {
  sourceId: number;
  sourceUrl: string;
  sourceTitle: string;
  anchor: string;
  /** WordPress revision id captured before the edit, so it can be rolled back. */
  revisionId?: number;
  applied: boolean;
  error?: string;
}

export interface AutopilotLogEntry {
  at: string;
  step: string;
  status: "ok" | "warn" | "error";
  message: string;
}

/* ── Content graph (Phase 2) ─────────────────────────────────────── */

export interface GraphOutboundLink {
  url: string;
  anchor: string;
}

/** One node in a site's content graph: a published post or page. */
export interface GraphPage {
  id: string;
  ownerId: string;
  siteId: string;
  wpId: number;
  type: "post" | "page";
  url: string;
  title: string;
  excerpt: string;
  /** Internal links this page points at (normalized same-site URLs). */
  outbound: GraphOutboundLink[];
  /** Embedding vector (text-embedding-3-small); absent if no OpenAI key. */
  embedding?: number[];
  contentHash?: string;
  updatedAt: string;
}

/** Internal-link health snapshot, cached per site for the dashboard. */
export interface GraphHealth {
  pageCount: number;
  postCount: number;
  hasEmbeddings: boolean;
  orphans: { url: string; title: string; type: string }[];
  weakMoneyPages: { url: string; title: string; inbound: number }[];
  brokenInternalLinks: {
    source: string;
    sourceTitle: string;
    url: string;
    anchor: string;
  }[];
  overOptimizedAnchors: { anchor: string; url: string; count: number }[];
  avgInboundPerPost: number;
  computedAt: string;
}

export interface GraphMeta {
  ownerId: string;
  siteId: string;
  lastSyncedAt?: string;
  pageCount: number;
  status?: string;
  health?: GraphHealth;
}

/** How often a schedule fires. */
export type ScheduleFrequency = "daily" | "weekly" | "interval";

/**
 * A saved autopilot schedule. Each fire produces ONE published blog for the
 * next keyword in the rotation, so cost stays bounded and the keyword list is
 * worked through over time rather than all at once.
 */
export interface Schedule {
  id: string;
  ownerId: string;
  name: string;
  enabled: boolean;
  /** Seed keywords, worked through one per fire (rotated by nextKeywordIndex). */
  keywords: string[];
  brandProfileId: string;
  wordpressSiteId: string;
  /** Headless (Next.js / custom API) target; set this OR wordpressSiteId. */
  headlessSiteId?: string;
  /** Company KB product to ground articles in (from the Knowledge base). */
  knowledgeProduct?: string;
  contentLanguage: ContentLanguage;
  geoLocation?: string;
  /** Two-letter country for Ahrefs/OpenSEO volume lookups. */
  ahrefsCountry?: string;
  wordCount?: number;
  generateImages: boolean;
  autoReverseLink: boolean;
  /** Target WordPress category id (fixed). Ignored when categoryAuto is true. */
  categoryId?: number;
  /** Let the AI pick the best existing category (falls back to categoryId). */
  categoryAuto?: boolean;
  frequency: ScheduleFrequency;
  /** "HH:MM" (24h) in `timezone`, for daily/weekly. */
  timeOfDay?: string;
  /** 0 (Sun) – 6 (Sat), for weekly. */
  daysOfWeek?: number[];
  /** Minutes between fires, for the interval frequency. */
  intervalMinutes?: number;
  /** IANA timezone, e.g. "Asia/Dhaka". */
  timezone: string;
  /** Which keyword runs next; advances after every fire. */
  nextKeywordIndex: number;
  lastRunAt?: string;
  /** Computed next fire time (ISO), used by the tick endpoint. */
  nextRunAt?: string;
  lastRunId?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}
