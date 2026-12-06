import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { categories } from "../data/categories";
import type { CategoryId } from "../data/types";

const GROUPS: { label: string; ids: CategoryId[] }[] = [
  { label: "Spending", ids: ["groceries", "dining", "shopping", "transport", "subscriptions", "entertainment", "health", "travel", "utilities", "rent"] },
  { label: "Not spending", ids: ["income", "transfer", "other"] },
];
const HINT: Partial<Record<CategoryId, string>> = {
  transfer: "Card payments, moving money between your accounts",
  income: "Paychecks, refunds, interest",
  other: "Counts as spending, unbudgeted",
};

/**
 * Searchable category menu anchored to a button. Type to filter, ↑↓ to move, Enter to pick, Esc to close.
 */
export function CategoryPicker({ anchor, value, onPick, onClose }: { anchor: HTMLElement; value: CategoryId; onPick: (c: CategoryId) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState({ top: 0, left: 0, up: false });
  const box = useRef<HTMLDivElement>(null);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return GROUPS.map((g) => ({
      ...g,
      items: g.ids.map((id) => categories.find((c) => c.id === id)!).filter((c) => !needle || c.name.toLowerCase().includes(needle)),
    })).filter((g) => g.items.length);
  }, [q]);
  const flat = list.flatMap((g) => g.items);

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = 420;
    const up = r.bottom + h > window.innerHeight && r.top > h;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left: Math.min(Math.max(8, r.right - 280), window.innerWidth - 288), up });
  }, [anchor]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [anchor, onClose]);

  useEffect(() => setActive(0), [q]);

  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(flat.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && flat[active]) { onPick(flat[active].id); onClose(); }
    else if (e.key === "Escape") { onClose(); anchor.focus(); }
  };

  let i = -1;
  return createPortal(
    <div ref={box} className="picker" role="dialog" aria-label="Choose a category"
      style={{ left: pos.left, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
      onClick={(e) => e.stopPropagation()}>
      <input autoFocus className="picker-search" placeholder="Search categories" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} aria-label="Search categories" />
      <div className="picker-list" role="listbox">
        {list.length === 0 && <div className="muted small picker-empty">No category called “{q}”.</div>}
        {list.map((g) => (
          <div key={g.label}>
            <div className="picker-group">{g.label}</div>
            {g.items.map((c) => {
              i++;
              const idx = i;
              return (
                <button key={c.id} role="option" aria-selected={c.id === value}
                  className={`${idx === active ? "active" : ""} ${c.id === value ? "on" : ""}`}
                  onMouseEnter={() => setActive(idx)} onClick={() => { onPick(c.id); onClose(); }}>
                  <span className="picker-emoji">{c.emoji}</span>
                  <span className="picker-name">{c.name}{HINT[c.id] && <span className="muted small">{HINT[c.id]}</span>}</span>
                  {c.id === value && <span className="picker-check" aria-hidden>✓</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** A category chip that opens the picker. */
export function CategoryChip({ value, onPick, big }: { value: CategoryId; onPick: (c: CategoryId) => void; big?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const c = categories.find((x) => x.id === value)!;
  return (
    <>
      <button ref={ref} type="button" className={`chip chip-btn ${big ? "big" : ""} ${value === "other" ? "warn" : ""}`} aria-haspopup="dialog" aria-expanded={open}
        title="Change category" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} onKeyDown={(e) => e.stopPropagation()}>
        <span>{c.emoji}</span> {c.name} <span className="caret" aria-hidden>▾</span>
      </button>
      {open && ref.current && <CategoryPicker anchor={ref.current} value={value} onPick={onPick} onClose={() => setOpen(false)} />}
    </>
  );
}
