"use client";

export const SENSITIVITY_HINT = "Un projet privé ne parle qu'au modèle local.";

export function SensitivitySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
      Sensibilité
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 rounded-full border border-border bg-background px-3 text-sm text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <option value="public">public</option>
        <option value="private">privé</option>
        <option value="secret">secret</option>
      </select>
    </label>
  );
}
