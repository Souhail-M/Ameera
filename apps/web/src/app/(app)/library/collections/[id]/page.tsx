import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { UUID } from "@/lib/chat";
import { db } from "@/lib/db";
import { CollectionEditor, type CollectionItem } from "./collection-editor";

export const dynamic = "force-dynamic";

export default async function CollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [list, items] = await Promise.all([
    db.query<{ name: string; raw_text: string | null }>("SELECT name, raw_text FROM collections WHERE id = $1", [id]),
    db.query<CollectionItem>(
      `SELECT ci.source_id, ci.section, ci.title, ci.note, coalesce(s.url, '') AS url, s.status
         FROM collection_items ci JOIN sources s ON s.id = ci.source_id
        WHERE ci.collection_id = $1 ORDER BY ci.ord`,
      [id],
    ),
  ]);
  const c = list.rows[0];
  if (!c) notFound();

  return (
    <div className="space-y-6">
      <Link href="/library#listes" className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ArrowLeft className="size-4" aria-hidden /> Library
      </Link>
      <CollectionEditor id={id} name={c.name} items={items.rows} />
      {c.raw_text && (
        <details className="rounded-2xl bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Texte d&apos;origine</summary>
          <p className="mt-3 max-h-96 overflow-y-auto break-words whitespace-pre-wrap">{c.raw_text}</p>
        </details>
      )}
    </div>
  );
}
