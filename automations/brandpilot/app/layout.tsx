import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Noto_Sans_Bengali } from "next/font/google";
import { getConfigCached } from "@/lib/store";
import { getCurrentUser } from "@/lib/auth";
import { NavLink } from "@/components/NavLink";
import { LogoutButton } from "@/components/LogoutButton";
import { KbChatWidget } from "@/components/KbChatWidget";
import "./globals.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

// Plex has no Bengali coverage; the browser falls through to this per glyph.
const bengali = Noto_Sans_Bengali({
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600"],
  variable: "--font-bengali",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BrandPilot AI",
  description:
    "Seven-role agentic marketing content pipeline powered by Claude and GPT",
};

const NAV = [
  { href: "/studio", label: "Studio" },
  { href: "/", label: "Social" },
  { href: "/seo", label: "SEO Blog" },
  { href: "/autopilot", label: "Autopilot" },
  { href: "/knowledge", label: "Knowledge" },
  { href: "/content-graph", label: "Link Health" },
  { href: "/decay", label: "Decay" },
  { href: "/planner", label: "Planner" },
  { href: "/history", label: "History" },
  { href: "/logs", label: "Logs" },
  { href: "/settings", label: "Settings" },
];

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Middleware guarantees a session on every route except /login, so a null
  // user here means the login page — which renders without the app chrome.
  const user = await getCurrentUser();
  const config = user ? await getConfigCached(user.id) : null;
  const providers = config
    ? [
        { name: "Claude", live: Boolean(config.anthropicApiKey) },
        { name: "GPT", live: Boolean(config.openaiApiKey) },
      ]
    : [];

  return (
    // Browser extensions (password managers, colour pickers, Grammarly…) inject
    // attributes onto <html>/<body> before React hydrates. Suppressing here only
    // silences attribute mismatches on these two elements, not their children.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${plexSans.variable} ${plexMono.variable} ${bengali.variable}`}
    >
      <body className="min-h-screen" suppressHydrationWarning>
        <div className="ambient" aria-hidden="true" />
        {user && (
          <header className="sticky top-0 z-30 border-b border-black/[0.06] bg-[rgba(255,255,255,0.72)] backdrop-blur-xl backdrop-saturate-150">
            <div className="mx-auto flex h-14 max-w-[1480px] items-center gap-10 px-8">
              <a href="/" className="flex items-baseline gap-2">
                <span className="translate-y-[2px]">
                  <SignalMark />
                </span>
                <span className="callsign grad-text text-[13px]">BRANDPILOT</span>
                <span className="callsign text-[11px] text-[var(--color-brass)] opacity-70">
                  AI
                </span>
              </a>

              <nav className="flex items-center gap-6">
                {NAV.map((item) => (
                  <NavLink key={item.href} href={item.href} label={item.label} />
                ))}
              </nav>

              <div className="ml-auto flex items-center gap-4">
                {providers.map((p) => (
                  <span key={p.name} className="flex items-center gap-1.5">
                    <span
                      className="h-1 w-1 rounded-full"
                      style={{
                        background: p.live
                          ? "var(--color-jade)"
                          : "var(--color-line2)",
                      }}
                    />
                    <span className="eyebrow" style={{ letterSpacing: "0.1em" }}>
                      {p.name}
                    </span>
                  </span>
                ))}
                <span className="h-4 w-px bg-black/10" />
                <LogoutButton username={user.username} />
              </div>
            </div>
          </header>
        )}

        <main className="mx-auto max-w-[1480px] px-8 py-8">{children}</main>
        {user && <KbChatWidget />}
      </body>
    </html>
  );
}

/** Three rising bars — the signal chain the pipeline is named after. */
function SignalMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1" y="9" width="3" height="6" fill="var(--color-t3)" />
      <rect x="6.5" y="5" width="3" height="10" fill="var(--color-t2)" />
      <rect x="12" y="1" width="3" height="14" fill="var(--color-brass)" />
    </svg>
  );
}
