import { useMemo, useRef, useState } from "react";
import { useWidth } from "./useWidth";
import { moneyCompact } from "../lib/format";

export interface Point {
  label: string;
  value: number;
}

interface Props {
  data: Point[];
  height?: number;
  /** Called with the hovered point (or null) so the parent can update its hero number. */
  onHover?: (p: Point | null) => void;
  color?: string;
  ariaLabel: string;
}

const PAD = { top: 12, right: 8, bottom: 26, left: 52 };

/** Single-series line + 10% wash, crosshair hover, recessive grid. */
export function AreaChart({ data, height = 260, onHover, color = "var(--series-1)", ariaLabel }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const width = useWidth(ref);
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => {
    const vals = data.map((d) => d.value);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    const span = max - min || 1;
    min -= span * 0.08;
    max += span * 0.08;
    const ticks = niceTicks(min, max, 4);
    min = Math.min(min, ticks[0]);
    max = Math.max(max, ticks[ticks.length - 1]);
    const w = width - PAD.left - PAD.right;
    const h = height - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (data.length === 1 ? w / 2 : (i / (data.length - 1)) * w);
    const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * h;
    const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join("");
    const area = `${line}L${x(data.length - 1)},${PAD.top + h}L${x(0)},${PAD.top + h}Z`;
    const xLabels = [0, Math.floor((data.length - 1) / 2), data.length - 1];
    return { x, y, line, area, ticks, xLabels, h };
  }, [data, width, height]);

  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = e.clientX - r.left - PAD.left;
    const w = r.width - PAD.left - PAD.right;
    const i = Math.max(0, Math.min(data.length - 1, Math.round((px / w) * (data.length - 1))));
    setHover(i);
    onHover?.(data[i]);
  };
  const leave = () => {
    setHover(null);
    onHover?.(null);
  };

  const gid = useMemo(() => `g${Math.random().toString(36).slice(2)}`, []);

  return (
    <svg
      ref={ref}
      className="chart"
      width="100%"
      height={height}
      role="img"
      aria-label={ariaLabel}
      onPointerMove={move}
      onPointerLeave={leave}
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {geo.ticks.map((t) => (
        <g key={t}>
          <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={geo.y(t)} y2={geo.y(t)} />
          <text className="tick" x={PAD.left - 10} y={geo.y(t)} textAnchor="end" dominantBaseline="middle">
            {moneyCompact(t)}
          </text>
        </g>
      ))}
      {geo.xLabels.map((i, k) => (
        <text
          key={i}
          className="tick"
          x={geo.x(i)}
          y={height - 6}
          textAnchor={k === 0 ? "start" : k === geo.xLabels.length - 1 ? "end" : "middle"}
        >
          {data[i]?.label}
        </text>
      ))}
      <path d={geo.area} fill={`url(#${gid})`} />
      <path d={geo.line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {hover !== null && (
        <g pointerEvents="none">
          <line className="crosshair" x1={geo.x(hover)} x2={geo.x(hover)} y1={PAD.top} y2={PAD.top + geo.h} />
          <circle cx={geo.x(hover)} cy={geo.y(data[hover].value)} r={5} fill={color} stroke="var(--surface-1)" strokeWidth={2} />
        </g>
      )}
      {hover === null && data.length > 0 && (
        <circle cx={geo.x(data.length - 1)} cy={geo.y(data[data.length - 1].value)} r={4.5} fill={color} stroke="var(--surface-1)" strokeWidth={2} />
      )}
    </svg>
  );
}

export function niceTicks(min: number, max: number, count: number) {
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
