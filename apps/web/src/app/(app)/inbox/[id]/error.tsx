"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function SourceError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="space-y-3 rounded-3xl bg-card p-6">
      <h1 className="text-lg font-semibold">Impossible d&apos;afficher cette source</h1>
      <p className="text-muted-foreground">Une erreur est survenue en la chargeant. Réessaie, ou reviens à l&apos;Inbox.</p>
      <div className="flex gap-2">
        <Button onClick={reset}>Réessayer</Button>
        <Button asChild variant="ghost"><Link href="/inbox">Retour à l&apos;Inbox</Link></Button>
      </div>
    </div>
  );
}
