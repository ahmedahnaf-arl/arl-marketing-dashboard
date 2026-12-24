import type { AgentId } from "./types";

/**
 * The selectable deliverables on the unified "Studio" page. A brief picks one or
 * more of these; each maps to the agent chain it needs. The pipeline then runs
 * the UNION of those chains — so "Blog + Caption" runs both, sharing SENTRY.
 *
 * This is what makes agent selection output-driven instead of track-locked: the
 * user says what they want, not which agents to run.
 */
export type OutputId =
  | "seo-blog"
  | "social-post"
  | "caption"
  | "creative-copy"
  | "keyword-research";

export interface OutputDef {
  id: OutputId;
  label: string;
  /** One-line description shown under the checkbox. */
  description: string;
  /** Which brief fields this output needs — drives which fields the form shows. */
  family: "seo" | "social";
  /** The agents this output requires, in no particular order. */
  agents: AgentId[];
}

/**
 * Global pipeline order. Every agent has a fixed rank so that any union of
 * chains runs in a single dependency-respecting sequence: research feeds the
 * ideator and copywriter, quarry feeds recon feeds scribe feeds polish, the
 * copywriter feeds the caption, everything feeds SENTRY, and packaging comes
 * last.
 */
export const AGENT_ORDER: AgentId[] = [
  "research",
  "quarry",
  "recon",
  "strategist",
  "ideator",
  "scribe",
  "copywriter",
  "polish",
  "caption",
  "qc",
  "herald",
  "approver",
];

const RANK: Record<AgentId, number> = Object.fromEntries(
  AGENT_ORDER.map((id, i) => [id, i]),
) as Record<AgentId, number>;

export const OUTPUTS: OutputDef[] = [
  {
    id: "seo-blog",
    label: "SEO blog article",
    description: "Keyword-researched, SERP-beating long-form post + on-page SEO.",
    family: "seo",
    agents: ["quarry", "recon", "scribe", "polish", "qc", "herald"],
  },
  {
    id: "social-post",
    label: "Social post (copy + caption)",
    description: "Full creative: on-image copy and the post caption, reviewed.",
    family: "social",
    agents: ["research", "ideator", "copywriter", "caption", "qc", "approver"],
  },
  {
    id: "caption",
    label: "Caption only",
    description: "Just the post caption — hook to CTA.",
    family: "social",
    agents: ["research", "ideator", "caption", "qc"],
  },
  {
    id: "creative-copy",
    label: "Creative copy only",
    description: "On-image / carousel / reel copy, no caption.",
    family: "social",
    agents: ["research", "ideator", "copywriter", "qc"],
  },
  {
    id: "keyword-research",
    label: "Keyword research report",
    description: "Keyword cluster + cannibalization + SERP outline, no article.",
    family: "seo",
    agents: ["quarry", "recon"],
  },
];

export const OUTPUT_BY_ID = Object.fromEntries(
  OUTPUTS.map((o) => [o.id, o]),
) as Record<OutputId, OutputDef>;

/** Sort any set of agents into the canonical pipeline order, deduped. */
export function sortAgents(ids: Iterable<AgentId>): AgentId[] {
  return [...new Set(ids)].sort((a, b) => RANK[a] - RANK[b]);
}

/** The deduped, ordered agent chain for a set of selected outputs. */
export function agentsForOutputs(outputs: OutputId[]): AgentId[] {
  const set = new Set<AgentId>();
  for (const id of outputs) {
    for (const a of OUTPUT_BY_ID[id]?.agents ?? []) set.add(a);
  }
  return sortAgents(set);
}

/** Whether any selected output needs the SEO-specific brief fields. */
export function outputsNeedFamily(
  outputs: OutputId[],
  family: "seo" | "social",
): boolean {
  return outputs.some((id) => OUTPUT_BY_ID[id]?.family === family);
}
