"use client";

import { Check, RotateCw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { setCategoryEntityStatus } from "@/app/(app)/library/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type CategoryChipItem = {
  id: string;
  name: string;
  slug?: string;
  status: string;
  /** Overrides the entity the action targets (e.g. a category proposal inherited from a merged entity). */
  entityId?: string;
};

const STATUS_LABEL: Record<string, string> = {
  proposed: "proposée",
  accepted: "acceptée",
  rejected: "rejetée",
};

const STATUS_CLASS: Record<string, string> = {
  proposed: "border-amber-300/70 bg-amber-50 text-amber-950",
  accepted: "border-brand/15 bg-brand-soft text-accent-foreground",
  rejected: "border-border bg-secondary text-muted-foreground",
};

export function CategoryChips({
  entityId,
  items,
  readOnly = false,
  onChanged,
  className,
}: {
  entityId: string;
  items: CategoryChipItem[];
  readOnly?: boolean;
  onChanged?: () => void;
  className?: string;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const change = async (item: CategoryChipItem, status: "accepted" | "rejected") => {
    if (pendingId) return;
    const key = `${item.entityId ?? entityId}:${item.id}`;
    setPendingId(key);
    try {
      const res = await setCategoryEntityStatus(item.entityId ?? entityId, item.id, status);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(
        status === "accepted"
          ? `Catégorie « ${item.name} » acceptée.`
          : `Catégorie « ${item.name} » rejetée.`,
      );
      onChanged?.();
      router.refresh();
    } catch {
      toast.error("Impossible de mettre à jour la catégorie.");
    } finally {
      setPendingId(null);
    }
  };

  return (
    <ul
      className={cn("flex flex-wrap items-center gap-2", className)}
      aria-label="Catégories"
      data-category-chips
      // In review, `A` accepts the source. Keep it from firing while focus is inside these chips.
      onKeyDown={(e) => {
        if (e.key.toLowerCase() === "a") e.stopPropagation();
      }}
    >
      {items.map((item) => {
        const key = `${item.entityId ?? entityId}:${item.id}`;
        const busy = pendingId === key;
        const locked = pendingId !== null;
        const label = STATUS_LABEL[item.status] ?? item.status;
        return (
          <li
            key={key}
            className={cn(
              "inline-flex min-h-8 items-center gap-1.5 rounded-full border py-1 pl-3 text-xs font-medium transition-colors",
              STATUS_CLASS[item.status] ?? "border-border bg-secondary text-secondary-foreground",
              item.status === "rejected" ? "pr-3" : "pr-1",
            )}
            title={item.slug ? `${item.name} · ${item.slug}` : item.name}
          >
            <span className={cn(item.status === "rejected" && "line-through")}>{item.name}</span>
            <span className="text-[11px] font-normal opacity-75">{label}</span>
            {!readOnly && item.status === "proposed" && (
              <>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="text-brand hover:bg-brand-soft"
                  aria-label={`Accepter la catégorie ${item.name}`}
                  disabled={locked}
                  onClick={() => change(item, "accepted")}
                >
                  {busy ? <RotateCw className="animate-spin" aria-hidden /> : <Check aria-hidden />}
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="text-muted-foreground hover:bg-secondary hover:text-foreground"
                  aria-label={`Rejeter la catégorie ${item.name}`}
                  disabled={locked}
                  onClick={() => change(item, "rejected")}
                >
                  <X aria-hidden />
                </Button>
              </>
            )}
            {!readOnly && item.status === "accepted" && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground hover:bg-secondary hover:text-destructive"
                aria-label={`Rejeter la catégorie ${item.name}`}
                disabled={locked}
                onClick={() => change(item, "rejected")}
              >
                {busy ? <RotateCw className="animate-spin" aria-hidden /> : <X aria-hidden />}
              </Button>
            )}
            {!readOnly && item.status === "rejected" && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="mb-0.5 text-brand hover:bg-brand-soft"
                aria-label={`Accepter la catégorie ${item.name}`}
                disabled={locked}
                onClick={() => change(item, "accepted")}
              >
                {busy ? <RotateCw className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
