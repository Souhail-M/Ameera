"use client";

// AMEERA motion kit. Springs for things the hand moves (pills, toggles, lists); one living mark (Orb);
// nothing bounces by reflex. Every piece respects prefers-reduced-motion (plan §10).
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const springs = {
  snappy: { type: "spring", stiffness: 520, damping: 38 },
  bouncy: { type: "spring", stiffness: 380, damping: 26 }, // a hint of overshoot, no wobble
  soft: { type: "spring", stiffness: 140, damping: 22 },
} as const;

/** AMEERA's living mark: breathes at rest, pulses faster while thinking. */
export function Orb({ size = 28, thinking = false, className }: { size?: number; thinking?: boolean; className?: string }) {
  const still = useReducedMotion();
  const dur = thinking ? 1.1 : 3.2;
  return (
    <span className={cn("relative inline-grid place-items-center", className)} style={{ width: size, height: size }} aria-hidden>
      {[0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute inset-0 rounded-full bg-brand/15"
          animate={still ? undefined : { scale: [1, 1.55 + i * 0.25], opacity: [0.55, 0] }}
          transition={{ duration: dur, repeat: Infinity, delay: i * (dur / 2), ease: "easeOut" }}
        />
      ))}
      <motion.span
        className="relative rounded-full bg-brand"
        style={{ width: size * 0.62, height: size * 0.62 }}
        animate={still ? undefined : { scale: thinking ? [1, 0.86, 1] : [1, 1.06, 1] }}
        transition={{ duration: dur, repeat: Infinity, ease: "easeInOut" }}
      />
    </span>
  );
}

const STATUS: Record<string, { label: string; dot: string; live?: boolean }> = {
  captured: { label: "capturée", dot: "bg-zinc-400", live: true },
  processing: { label: "en cours", dot: "bg-amber-500", live: true },
  needs_review: { label: "à revoir", dot: "bg-sky-500" },
  accepted: { label: "acceptée", dot: "bg-brand" },
  rejected: { label: "rejetée", dot: "bg-zinc-300" },
  failed: { label: "échec", dot: "bg-red-600" },
  superseded: { label: "doublon", dot: "bg-stone-400" },
};

/** Status pill whose dot breathes while work is in flight and pops when the status changes. */
export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, dot: "bg-zinc-400" };
  const still = useReducedMotion();
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
      <span className="relative grid size-2 place-items-center">
        {s.live && !still && (
          <motion.span
            className={cn("absolute size-2 rounded-full", s.dot)}
            animate={{ scale: [1, 2.4], opacity: [0.6, 0] }}
            transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
          />
        )}
        <span className={cn("relative size-2 rounded-full", s.dot)} />
      </span>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={status}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -8, opacity: 0 }}
          transition={springs.snappy}
        >
          {s.label}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** List that is visible on load (no choreography to sit through); items added later slide in and
 *  existing ones spring to their new positions. */
export function Stagger({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.ul className={className} initial={false} animate="show" variants={{ show: { transition: { staggerChildren: 0.045 } } }}>
      {children}
    </motion.ul>
  );
}

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.li
      layout
      className={className}
      variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }}
      transition={springs.soft}
    >
      {children}
    </motion.li>
  );
}

/** Pulls its child gently toward the cursor (non-essential delight). */
export function Magnetic({ children, strength = 0.25, className }: { children: ReactNode; strength?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const x = useSpring(useMotionValue(0), springs.bouncy);
  const y = useSpring(useMotionValue(0), springs.bouncy);
  const still = useReducedMotion();
  return (
    <motion.span
      ref={ref}
      className={cn("inline-block", className)}
      style={{ x, y }}
      onPointerMove={(e) => {
        if (still || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        x.set((e.clientX - r.left - r.width / 2) * strength);
        y.set((e.clientY - r.top - r.height / 2) * strength);
      }}
      onPointerLeave={() => (x.set(0), y.set(0))}
    >
      {children}
    </motion.span>
  );
}

/** Empty state: the icon floats slowly, the copy teaches what will appear here. */
export function EmptyState({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children?: ReactNode }) {
  const still = useReducedMotion();
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center">
      <motion.div
        className="grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand"
        animate={still ? undefined : { y: [0, -6, 0] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      >
        {icon}
      </motion.div>
      <motion.h3 initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={springs.soft} className="text-lg font-semibold tracking-tight">
        {title}
      </motion.h3>
      {hint && <p className="max-w-md text-pretty text-muted-foreground">{hint}</p>}
      {children}
    </div>
  );
}

type Ball = { x: number; y: number; vx: number; vy: number; r: number; hue: string; glow: number; label: string };
const LABELS = ["url", "pdf", "img", "txt", "repo", "claim", "entité", "skill"];
const HUES = ["#166534", "#a3a39c", "#d4d4cd", "#b7d4bf", "#e2e2dc", "#55554f"];

/**
 * Kinetic field: knowledge bubbles drifting and colliding (elastic, mass ∝ r²). The cursor pushes them,
 * a click sends a shockwave, collisions flash a ring. Purely decorative: aria-hidden, pointer-transparent
 * to the page except its own box. ponytail: O(n²) collision pass, fine up to ~60 balls.
 */
export function KineticField({ count = 16, className }: { count?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0;
    const mouse = { x: -1e4, y: -1e4 };
    const balls: Ball[] = [];

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    for (let i = 0; i < count; i++) {
      const r = 10 + Math.random() * 22;
      balls.push({
        x: r + Math.random() * Math.max(1, w - 2 * r), y: r + Math.random() * Math.max(1, h - 2 * r),
        vx: (Math.random() - 0.5) * 1.2, vy: (Math.random() - 0.5) * 1.2,
        r, hue: HUES[i % HUES.length], glow: 0, label: LABELS[i % LABELS.length],
      });
    }

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const b of balls) {
        if (b.glow > 0.02) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r + 6 * b.glow, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(22,101,52,${0.35 * b.glow})`;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = b.hue;
        ctx.globalAlpha = 0.85;
        ctx.fill();
        ctx.globalAlpha = 1;
        if (b.r > 18) {
          ctx.fillStyle = b.hue === "#166534" || b.hue === "#55554f" ? "#fafaf8" : "#3d3d39";
          ctx.font = "500 10px var(--font-sans), system-ui";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(b.label, b.x, b.y);
        }
      }
    };

    const step = () => {
      for (const b of balls) {
        const dx = b.x - mouse.x, dy = b.y - mouse.y, d2 = dx * dx + dy * dy;
        if (d2 < 110 * 110 && d2 > 1) {
          const d = Math.sqrt(d2), f = (110 - d) / 110;
          b.vx += (dx / d) * f * 0.6; b.vy += (dy / d) * f * 0.6;
        }
        b.vx *= 0.995; b.vy *= 0.995;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp < 0.15) { b.vx += (Math.random() - 0.5) * 0.08; b.vy += (Math.random() - 0.5) * 0.08; }
        if (sp > 6) { b.vx *= 6 / sp; b.vy *= 6 / sp; }
        b.x += b.vx; b.y += b.vy;
        if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.9; }
        if (b.x > w - b.r) { b.x = w - b.r; b.vx = -Math.abs(b.vx) * 0.9; }
        if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.9; }
        if (b.y > h - b.r) { b.y = h - b.r; b.vy = -Math.abs(b.vy) * 0.9; }
        b.glow *= 0.94;
      }
      for (let i = 0; i < balls.length; i++) {
        for (let j = i + 1; j < balls.length; j++) {
          const a = balls[i], c = balls[j];
          const dx = c.x - a.x, dy = c.y - a.y, dist = Math.hypot(dx, dy), min = a.r + c.r;
          if (dist >= min || dist === 0) continue;
          const nx = dx / dist, ny = dy / dist;
          const overlap = (min - dist) / 2;
          a.x -= nx * overlap; a.y -= ny * overlap; c.x += nx * overlap; c.y += ny * overlap;
          const rel = (a.vx - c.vx) * nx + (a.vy - c.vy) * ny;
          if (rel <= 0) continue;
          const ma = a.r * a.r, mc = c.r * c.r, imp = (2 * rel) / (ma + mc);
          a.vx -= imp * mc * nx; a.vy -= imp * mc * ny;
          c.vx += imp * ma * nx; c.vy += imp * ma * ny;
          a.glow = c.glow = Math.min(1, rel / 2);
        }
      }
      draw();
      raf = requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
    };
    const onLeave = () => { mouse.x = mouse.y = -1e4; };
    const onDown = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
      for (const b of balls) {
        const dx = b.x - px, dy = b.y - py, d = Math.max(20, Math.hypot(dx, dy));
        b.vx += (dx / d) * (900 / d); b.vy += (dy / d) * (900 / d); b.glow = 1;
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    if (still) draw(); else raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
    };
  }, [count, still]);

  return <canvas ref={ref} aria-hidden className={cn("block size-full touch-none", className)} />;
}
