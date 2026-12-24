"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, label }: { href: string; label: string }) {
  const pathname = usePathname();
  const active = href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <Link
      href={href}
      className="relative py-4 text-[12.5px] transition-colors"
      style={{ color: active ? "var(--color-t1)" : "var(--color-t2)" }}
    >
      {label}
      <span
        className="absolute inset-x-0 bottom-0 h-px transition-opacity"
        style={{
          background: "var(--color-brass)",
          opacity: active ? 1 : 0,
        }}
      />
    </Link>
  );
}
