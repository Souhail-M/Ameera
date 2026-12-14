"use client";

import { motion } from "motion/react";
import { useActionState } from "react";
import { KineticField, Orb, springs } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { login } from "./actions";

export default function LoginPage() {
  const [error, action, pending] = useActionState(login, null);
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden p-6">
      <div className="absolute inset-0 opacity-60">
        <KineticField count={22} />
      </div>
      <motion.form
        action={action}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0, x: error ? [0, -8, 8, -4, 4, 0] : 0 }}
        transition={springs.soft}
        key={error ?? "form"}
        className="relative w-full max-w-sm space-y-6 rounded-3xl bg-card p-8"
      >
        <div className="flex items-center gap-3">
          <Orb size={36} thinking={pending} />
          <div>
            <h1 className="text-lg font-semibold tracking-[0.08em]">AMEERA</h1>
            <p className="text-sm text-muted-foreground">Ta base de connaissance</p>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Mot de passe</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus className="h-11 rounded-xl" aria-invalid={error ? true : undefined} />
          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="text-sm text-destructive" role="alert">
              {error}
            </motion.p>
          )}
        </div>
        <Button type="submit" disabled={pending} className="h-11 w-full">
          {pending ? "Vérification…" : "Entrer"}
        </Button>
      </motion.form>
    </main>
  );
}
