import { Nav } from "@/components/nav";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM sources WHERE status = 'needs_review'");
  return (
    <>
      <Nav reviewCount={rows[0].n} />
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </>
  );
}
