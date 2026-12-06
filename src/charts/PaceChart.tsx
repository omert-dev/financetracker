import { useMemo, useRef, useState } from "react";
import { money0, moneyCompact } from "../lib/format";
import { niceTicks } from "./AreaChart";
import { useWidth } from "./useWidth";

interface Props {
  /** Cumulative spend by day-of-month, index 0 = day 1. `current` stops at today. */
  current: number[];
  previous: number[];
  height?: number;
}

const PAD = { top: 10, right: 8, bottom: 24, left: 46 };

/** This month vs last month, cumulative — the "am I on pace" chart. */
export function PaceChart({ current, previous, height = 190 }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const width = useWidth(ref);
  const [hover, setHover] = useState<number | null>(null);
  const days = Math.max(previous.length, 30);

  const g = useMemo(() => {
    const max = Math.max(...current, ...previous, 1);
    const ticks = niceTicks(0, max, 3);
    const top = ticks[ticks.length - 1];
    const w = width - PAD.left - PAD.right;
    const h = height - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (i / (days - 1)) * w;
    const y = (v: number) => PAD.top + (1 - v / top) * h;
    const path = (arr: number[]) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    return { x, y, ticks, h, cur: path(current), prev: path(previous) };
  }, [current, previous, width, height, days]);

  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - PAD.left) / (r.width - PAD.left - PAD.right)) * (days - 1));
    setHover(Math.max(0, Math.min(days - 1, i)));
  };

  const tipX = hover !== null ? g.x(hover) : 0;

  return (
    <div className="chart-wrap">
      <svg ref={ref} className="chart" width="100%" height={height} onPointerMove={move} onPointerLeave={() => setHover(null)}
        role="img" aria-label="Cumulative spending this month compared with last month">
        {g.ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={g.y(t)} y2={g.y(t)} />
            <text className="tick" x={PAD.left - 10} y={g.y(t)} textAnchor="end" dominantBaseline="middle">{moneyCompact(t)}</text>
          </g>
        ))}
        {[1, 15, days].map((d, k) => (
          <text key={d} className="tick" x={g.x(d - 1)} y={height - 5} textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}>
            Day {d}
          </text>
        ))}
        <path d={g.prev} fill="none" stroke="var(--series-muted)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <path d={g.cur} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {current.length > 0 && hover === null && (
          <circle cx={g.x(current.length - 1)} cy={g.y(current[current.length - 1])} r={4.5} fill="var(--series-1)" stroke="var(--surface-1)" strokeWidth={2} />
        )}
        {hover !== null && (
          <g pointerEvents="none">
            <line className="crosshair" x1={tipX} x2={tipX} y1={PAD.top} y2={PAD.top + g.h} />
            {previous[hover] !== undefined && <circle cx={tipX} cy={g.y(previous[hover])} r={4} fill="var(--series-muted)" stroke="var(--surface-1)" strokeWidth={2} />}
            {current[hover] !== undefined && <circle cx={tipX} cy={g.y(current[hover])} r={4.5} fill="var(--series-1)" stroke="var(--surface-1)" strokeWidth={2} />}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: Math.min(Math.max(tipX, 80), width - 80) }}>
          <div className="tooltip-title">Day {hover + 1}</div>
          <div className="tooltip-row"><span className="key key-1" />This month<b>{current[hover] !== undefined ? money0(current[hover]) : "—"}</b></div>
          <div className="tooltip-row"><span className="key key-muted" />Last month<b>{previous[hover] !== undefined ? money0(previous[hover]) : "—"}</b></div>
        </div>
      )}
      <div className="legend">
        <span><span className="key key-1" />This month</span>
        <span><span className="key key-muted" />Last month</span>
      </div>
    </div>
  );
}
