"use client";

import { ClipboardCheck, Inbox, Library, LogOut, MessageCircle, Settings, Sparkles } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/login/actions";
import { Orb, springs } from "@/components/motion";
import { cn } from "@/lib/utils";

const SPACES = [
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/library", label: "Library", icon: Library },
  { href: "/chat", label: "Chat", icon: MessageCircle },
  { href: "/skills", label: "Skills", icon: Sparkles },
  { href: "/audits", label: "Audits", icon: ClipboardCheck },
  { href: "/settings", label: "Réglages", icon: Settings },
];

export function Nav({ reviewCount }: { reviewCount: number }) {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-20 bg-background">
      <nav className="mx-auto flex h-14 max-w-5xl items-center gap-1 px-4" aria-label="Espaces">
        <Link href="/inbox" className="mr-3 flex items-center gap-2 font-semibold tracking-tight">
          <Orb size={24} /> <span className="hidden text-[15px] tracking-[0.08em] sm:inline">AMEERA</span>
        </Link>
        {SPACES.map(({ href, label, icon: Icon }) => {
          const active = path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              aria-label={label}
              className={cn(
                "relative flex h-9 items-center gap-2 rounded-full px-3 text-sm transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && (
                <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-card" transition={springs.bouncy} />
              )}
              <Icon className="relative size-4" />
              <span className="relative hidden md:inline">{label}</span>
              {href === "/inbox" && reviewCount > 0 && (
                <motion.span
                  key={reviewCount}
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={springs.bouncy}
                  className="tabular relative grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold text-primary-foreground"
                  aria-label={`${reviewCount} à revoir`}
                >
                  {reviewCount}
                </motion.span>
              )}
            </Link>
          );
        })}
        <form action={logout} className="ml-auto">
          <button className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground" aria-label="Se déconnecter">
            <LogOut className="size-4" />
          </button>
        </form>
      </nav>
    </header>
  );
}
