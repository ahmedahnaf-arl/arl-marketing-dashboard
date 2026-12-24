import type { AgentMeta } from "@/lib/agent-meta";

/**
 * Renders "SCOUT AGENT" with the codename dominant and the AGENT suffix set
 * back, so the name still carries at a glance. ORIGIN is a human step, so it
 * gets no suffix.
 */
export function Callsign({
  meta,
  size = 15,
  className = "",
  gradient = false,
  style,
}: {
  meta: Pick<AgentMeta, "codename" | "human">;
  size?: number;
  className?: string;
  gradient?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <span
      className={`callsign ${gradient ? "grad-text" : ""} ${className}`}
      style={{ fontSize: size, ...style }}
    >
      {meta.codename}
      {!meta.human && (
        <>
          {/* A real space, so the name still reads correctly when copied
              or announced by a screen reader. */}
          {" "}
          <span
            style={{
              fontSize: size * 0.72,
              opacity: 0.45,
              marginLeft: "0.1em",
              fontWeight: 500,
            }}
          >
            AGENT
          </span>
        </>
      )}
    </span>
  );
}
