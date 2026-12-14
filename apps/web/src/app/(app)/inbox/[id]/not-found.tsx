import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-3 rounded-3xl bg-card p-6">
      <h1 className="text-lg font-semibold">Source introuvable</h1>
      <Link href="/inbox" className="text-brand underline underline-offset-4">Retour à l&apos;Inbox</Link>
    </div>
  );
}
