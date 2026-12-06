import { useEffect, useRef, useState, type ReactNode } from "react";
import { money } from "../lib/format";

export function Card({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Eases from the previous value to the new one, like Copilot's ticking balances. */
export function AnimatedMoney({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const current = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const a = current.current;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 600);
      const v = a + (value - a) * (1 - Math.pow(1 - p, 3));
      current.current = v;
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className={className}>{money(shown)}</span>;
}

export function Delta({ value, text, goodWhenUp = true }: { value: number; text: string; goodWhenUp?: boolean }) {
  const good = value === 0 ? null : value > 0 === goodWhenUp;
  return (
    <span className={`delta ${good === null ? "" : good ? "up" : "down"}`}>
      <span aria-hidden>{value > 0 ? "▲" : value < 0 ? "▼" : "•"}</span> {text}
    </span>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: T[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o} role="tab" aria-selected={o === value} className={o === value ? "on" : ""} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

const AVATAR_HUES = [220, 18, 165, 40, 330, 130, 255, 0];

/** Merchant/institution avatar: initials on a soft tinted circle (logos come later from the data provider). */
export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  const h = AVATAR_HUES[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_HUES.length];
  const initials = name.replace(/[^A-Za-z ]/g, "").split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <span className="avatar" style={{ width: size, height: size, ["--h" as string]: h, fontSize: size * 0.36 }} aria-hidden>
      {initials || "•"}
    </span>
  );
}

export function Meter({ spent, budget }: { spent: number; budget: number }) {
  const ratio = spent / budget;
  const state = ratio > 1 ? "over" : ratio > 0.85 ? "near" : "ok";
  return (
    <div className={`meter ${state}`} role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={spent}>
      <div style={{ width: `${Math.min(100, ratio * 100)}%` }} />
    </div>
  );
}

export function LiveDot({ tick }: { tick: number }) {
  return <span key={tick} className="live-dot" aria-label="Live" />;
}
