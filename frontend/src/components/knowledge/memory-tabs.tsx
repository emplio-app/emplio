"use client";

import { ChevronLeftIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";

// Everything behind "What Emplio knows": its notes as files, and the same as a map
export function MemoryTabs() {
  const pathname = usePathname();
  return (
    <nav className="flex items-center gap-1" aria-label="Notes and map">
      <Button size="icon" variant="ghost" className="max-md:hidden" aria-label="What Emplio knows" nativeButton={false} render={<Link href="/knowledge" />}>
        <ChevronLeftIcon />
      </Button>
      {[
        { href: "/knowledge?all", label: "Notes" },
        { href: "/brain", label: "Map" },
      ].map((t) => (
        <Button key={t.href} size="sm" variant={pathname.startsWith(t.href.split("?")[0]!) ? "secondary" : "ghost"} nativeButton={false} render={<Link href={t.href} />}>
          {t.label}
        </Button>
      ))}
    </nav>
  );
}
