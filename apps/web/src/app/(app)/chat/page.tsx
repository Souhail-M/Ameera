"use client";

import { ArrowUp, Lock } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { FontShuffle } from "@/components/font-shuffle";
import { KineticField, Magnetic, springs } from "@/components/motion";

const SUGGESTIONS = [
  "Quel OCR tourne le mieux sur ARM sans GPU ?",
  "Résume ce que je sais sur EmbeddingGemma 2",
  "Compare qwen3:4b et qwen3.5:4b pour l'extraction JSON",
  "Quelles sources parlent de pgvector ?",
];

const GREETING = "Bonjour. Que veux-tu savoir ?";

export default function ChatPage() {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);

  const send = () => {
    if (!value.trim()) return;
    toast("Le chat avec citations arrive en S6 — capture tes sources dans Inbox en attendant.");
  };

  return (
    <div className="relative flex min-h-[calc(100dvh-10rem)] flex-col items-center justify-center gap-10">
      <div className="relative flex flex-col items-center gap-3">
        {/* Knowledge drifting above the name: its own bounded box, balls never leave it, so no fade mask. */}
        <div className="absolute bottom-[calc(100%+0.75rem)] left-1/2 h-28 w-[min(52rem,100vw)] -translate-x-1/2 opacity-50 sm:h-44">
          <KineticField count={10} />
        </div>
        <FontShuffle text="AMEERA" className="flex h-[1.15em] select-none items-center justify-center text-[4.5rem] leading-none text-foreground sm:text-[6rem]" />
        <motion.p
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: 0.2 }}
          className="text-center text-lg text-muted-foreground"
        >
          {GREETING}
        </motion.p>
      </div>

      <motion.form
        onSubmit={(e) => { e.preventDefault(); send(); }}
        animate={{ boxShadow: focused ? "0 0 0 2px var(--brand-soft)" : "0 0 0 0px var(--brand-soft)" }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-2xl rounded-3xl bg-card p-3"
      >
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          rows={Math.min(8, Math.max(2, value.split("\n").length))}
          placeholder="Pose une question à ta base…"
          aria-label="Question"
          className="w-full resize-none bg-transparent px-2 pt-1 text-base outline-none placeholder:text-muted-foreground focus-visible:outline-none"
        />
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Les sources privées restent sur le modèle local
          </span>
          <Magnetic strength={0.3}>
            <motion.button
              type="submit"
              aria-label="Envoyer"
              disabled={!value.trim()}
              whileTap={{ scale: 0.85 }}
              animate={{ backgroundColor: value.trim() ? "var(--brand)" : "var(--muted)" }}
              transition={springs.bouncy}
              className="grid size-9 place-items-center rounded-full text-primary-foreground disabled:text-muted-foreground"
            >
              <ArrowUp className="size-4" />
            </motion.button>
          </Magnetic>
        </div>
      </motion.form>

      <AnimatePresence>
        {!value && (
          <motion.div className="flex w-full max-w-2xl flex-wrap justify-center gap-2" exit={{ opacity: 0, y: 8 }}>
            {SUGGESTIONS.map((s, i) => (
              <motion.button
                key={s}
                type="button"
                onClick={() => setValue(s)}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], delay: 0.35 + i * 0.06 }}
                whileTap={{ scale: 0.97 }}
                className="rounded-full bg-secondary px-3.5 py-2 text-sm text-secondary-foreground transition-colors hover:bg-card"
              >
                {s}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
