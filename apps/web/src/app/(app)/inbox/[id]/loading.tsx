export default function Loading() {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <span className="sr-only">Chargement de la source…</span>
      <div className="h-4 w-16 animate-pulse rounded-full bg-secondary" />
      <div className="h-8 w-2/3 animate-pulse rounded-xl bg-secondary" />
      <div className="h-24 animate-pulse rounded-3xl bg-card" />
      <div className="h-40 animate-pulse rounded-3xl bg-card" />
    </div>
  );
}
