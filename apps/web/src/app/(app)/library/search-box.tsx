"use client";

import { Lock, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusPill } from "@/components/motion";
import { Input } from "@/components/ui/input";

type Hit = {
  chunk_id: string;
  source_id: string;
  title: string;
  kind: string;
  status: string;
  sensitivity: string;
  text: string;
  score?: number;
  matched?: string[];
};

const MATCH: Record<string, string> = { vec: "sémantique", fts: "mots-clés", entity: "entité" };
const trim = (t: string) => (t.length > 240 ? `${t.slice(0, 240).trimEnd()}…` : t);

export function SearchBox() {
  const [q, setQ] = useState("");
  const [state, setState] = useState<{ loading: boolean; hits: Hit[] | null; error: string | null }>({ loading: false, hits: null, error: null });

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctl.signal });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { results?: Hit[] };
        setState({ loading: false, hits: Array.isArray(data.results) ? data.results : [], error: null });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        setState({ loading: false, hits: null, error: "La recherche est indisponible pour le moment." });
      }
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  const active = q.trim().length >= 2;
  const { loading, hits, error } = state;

  return (
    <section aria-label="Recherche" className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Chercher dans tes sources…"
          aria-label="Chercher dans tes sources"
          className="h-11 rounded-full bg-card pl-10 text-base"
        />
      </div>
      {active && (
        <div aria-live="polite" className="space-y-2">
          {loading && !hits && <p className="px-2 text-sm text-muted-foreground">Recherche…</p>}
          {error && <p className="rounded-2xl bg-card p-4 text-sm text-destructive">{error}</p>}
          {!error && hits && hits.length === 0 && !loading && <p className="px-2 text-sm text-muted-foreground">Aucun résultat pour « {q.trim()} ».</p>}
          {!error && hits && hits.length > 0 && (
            <ul className={loading ? "space-y-2 opacity-60 transition-opacity" : "space-y-2 transition-opacity"}>
              {hits.map((h) => (
                <li key={h.chunk_id} className="space-y-1.5 rounded-2xl bg-card p-4">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <Link href={`/inbox/${h.source_id}`} className="rounded-sm font-medium underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                      {h.title}
                    </Link>
                    <span className="inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">{h.kind}</span>
                    <StatusPill status={h.status} />
                    {(h.matched ?? []).map((m) => (
                      <span key={m} className="inline-flex h-5 items-center rounded-full bg-brand-soft px-2 text-[11px] text-accent-foreground">{MATCH[m] ?? m}</span>
                    ))}
                  </div>
                  {h.sensitivity === "secret" || !h.text ? (
                    <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground italic">
                      <Lock className="size-3.5" aria-hidden /> Source secrète : contenu masqué.
                    </p>
                  ) : (
                    <p className="text-sm text-pretty text-muted-foreground">{trim(h.text)}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
