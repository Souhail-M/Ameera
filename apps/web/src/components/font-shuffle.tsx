"use client";

import {
  Bodoni_Moda, Bricolage_Grotesque, Cormorant_Garamond, EB_Garamond, Gloock, Italiana, Parisienne, Pinyon_Script, Syne,
} from "next/font/google";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

// next/font requires each loader call assigned to a module-scope const.
const bodoni = Bodoni_Moda({ subsets: ["latin"], weight: "700" });
const pinyon = Pinyon_Script({ subsets: ["latin"], weight: "400" });
const garamondItalic = EB_Garamond({ subsets: ["latin"], weight: "500", style: "italic" });
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], weight: "700" });
const gloock = Gloock({ subsets: ["latin"], weight: "400" });
const parisienne = Parisienne({ subsets: ["latin"], weight: "400" });
const cormorant = Cormorant_Garamond({ subsets: ["latin"], weight: "600" });
const syne = Syne({ subsets: ["latin"], weight: "700" });
const italiana = Italiana({ subsets: ["latin"], weight: "400" });

type Face = { className: string; scale?: number; titleCase?: boolean; tracking?: string };

// Ordered so neighbours contrast: sober sans → didone → calligraphy → italic serif → grotesk → …
const FACES: Face[] = [
  { className: "font-sans font-semibold", tracking: "-0.04em" },
  { className: bodoni.className, tracking: "-0.02em" },
  { className: pinyon.className, scale: 1.12, titleCase: true },
  { className: garamondItalic.className, scale: 1.05, tracking: "-0.01em" },
  { className: bricolage.className, tracking: "-0.04em" },
  { className: gloock.className, tracking: "-0.02em" },
  { className: parisienne.className, scale: 1.08, titleCase: true },
  { className: cormorant.className, scale: 1.08 },
  { className: syne.className, scale: 0.9, tracking: "-0.02em" },
  { className: italiana.className, scale: 1.02, tracking: "0.02em" },
];

const HOLD_MS = 3800; // time each face stays on screen
const STAGGER = 0.07; // seconds between letters when the face changes
const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * The AMEERA wordmark: one face at a time for the whole word, letters hand over to the next face
 * in a soft left-to-right wave, and each letter floats on its own slow sine.
 */
export function FontShuffle({ text, className }: { text: string; className?: string }) {
  const still = useReducedMotion();
  const [n, setN] = useState(0);

  useEffect(() => {
    if (still) return;
    const t = setInterval(() => setN((x) => (x + 1) % FACES.length), HOLD_MS);
    return () => clearInterval(t);
  }, [still]);

  const face = FACES[n];
  const letters = text.split("").map((c, i) => (face.titleCase && i > 0 ? c.toLowerCase() : c));

  return (
    <h1 aria-label={text} className={className}>
      {letters.map((ch, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="relative inline-grid place-items-center"
          animate={still ? undefined : { y: [0, -7, 0] }}
          transition={{ duration: 5.5 + (i % 3) * 0.7, repeat: Infinity, ease: "easeInOut", delay: i * 0.35 }}
        >
          <motion.span layout="size" transition={{ duration: 0.9, ease: EASE, delay: i * STAGGER }} className="relative inline-grid place-items-center">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={n}
                className={face.className}
                style={{ fontSize: `${face.scale ?? 1}em`, letterSpacing: face.tracking }}
                initial={{ opacity: 0, y: "0.18em", filter: "blur(10px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.9, ease: EASE, delay: i * STAGGER } }}
                exit={{ opacity: 0, y: "-0.14em", filter: "blur(8px)", transition: { duration: 0.45, ease: "easeIn", delay: i * STAGGER } }}
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </motion.span>
        </motion.span>
      ))}
    </h1>
  );
}
