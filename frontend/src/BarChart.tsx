import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type Bar = {
  key: string;
  label: string; // under the bar
  name: string; // first column of the table
  done?: number | null; // solid
  ahead?: number | null; // light: still to come. Stacked on `done`.
  target?: number | null; // a tick across the bar: what was planned
  range?: [number, number] | null; // outlined box: the coach's range, not drafted yet
  race?: boolean;
  cap?: string; // printed above the bar; use sparingly
  readout: ReactNode; // shown under the chart when this bar is picked
  cells: string[]; // the table view
};

const H = 188;
const TOP = 22;
const BOTTOM = 24;
const LEFT = 26;

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceStep(max: number): number {
  return [5, 10, 20, 25, 50, 100].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
}

// Flat on the baseline, 4px rounded at the data end.
function column(x: number, y: number, w: number, h: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x} ${y + h}V${y + r}q0 ${-r} ${r} ${-r}H${x + w - r}q${r} 0 ${r} ${r}V${y + h}Z`;
}

/** Columns with one always picked, so its details show without hovering. Pointer, tap or
 * arrow keys move the pick; the same numbers are in the table below. */
export default function BarChart({
  bars, initial, unit, label, columns,
}: { bars: Bar[]; initial: string; unit: string; label: string; columns: string[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [picked, setPicked] = useState(initial);
  const at = Math.max(0, bars.findIndex((b) => b.key === picked));
  const top = Math.max(
    1, ...bars.map((b) => Math.max((b.done ?? 0) + (b.ahead ?? 0), b.target ?? 0, b.range?.[1] ?? 0)),
  );
  const step = niceStep(top);
  const max = Math.ceil(top / step) * step;
  const y = (v: number) => H - BOTTOM - (v / max) * (H - TOP - BOTTOM);
  const slot = (width - LEFT) / Math.max(1, bars.length);
  const bw = Math.min(24, slot * 0.62);
  // A label ("28 Dec") needs about 48px: a long build on a phone labels every few weeks.
  const every = Math.max(1, Math.ceil(48 / Math.max(1, slot)));

  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: bars.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setPicked(bars[Math.min(bars.length - 1, Math.max(0, to))].key);
  };

  return (
    <div className="chart">
      <div ref={ref} className="plot" tabIndex={0} role="group" onKeyDown={onKey}
        aria-label={`${label}. Use the left and right arrow keys to read each bar.`}>
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true">
            {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => (
              <g key={v}>
                <line className={v ? "grid" : "base"} x1={LEFT} x2={width} y1={y(v)} y2={y(v)} />
                <text className="tick" x={LEFT - 6} y={y(v) + 4} textAnchor="end">{v}</text>
              </g>
            ))}
            {bars.map((b, i) => {
              const cx = LEFT + slot * (i + 0.5);
              const x = cx - bw / 2;
              const done = b.done ?? 0;
              const ahead = b.ahead ?? 0;
              const high = Math.max(done + ahead, b.target ?? 0, b.range?.[1] ?? 0);
              // Two touching segments get a 2px gap of surface between them.
              const gap = done > 0 && ahead > 0 ? 2 : 0;
              const aheadH = y(done) - y(done + ahead) - gap;
              return (
                <g key={b.key}>
                  {i === at && <rect className="pick" x={cx - slot / 2 + 1} y={TOP - 18} width={slot - 2} height={H - TOP - BOTTOM + 18} rx={4} />}
                  {b.range && (
                    <rect className="range" x={x + 0.75} width={bw - 1.5} y={y(b.range[1])}
                      height={y(b.range[0]) - y(b.range[1])} rx={3} />
                  )}
                  {aheadH > 0 && (
                    <path className={b.race ? "race" : "ahead"} d={column(x, y(done + ahead), bw, aheadH, true)} />
                  )}
                  {done > 0 && <path className="done" d={column(x, y(done), bw, y(0) - y(done), ahead === 0)} />}
                  {b.target != null && <line className="target" x1={x - 3} x2={x + bw + 3} y1={y(b.target)} y2={y(b.target)} />}
                  {b.cap && <text className="cap" x={cx} y={y(high) - 6} textAnchor="middle">{b.cap}</text>}
                  {((bars.length - 1 - i) % every === 0) && (
                    <text className={i === at ? "tick on" : "tick"} x={cx} y={H - 6}
                      textAnchor={i === bars.length - 1 && slot < 44 ? "end" : "middle"}
                      dx={i === bars.length - 1 && slot < 44 ? slot / 2 : 0}>{b.label}</text>
                  )}
                  <rect className="hit" x={cx - slot / 2} y={0} width={slot} height={H}
                    onPointerEnter={() => setPicked(b.key)} onClick={() => setPicked(b.key)} />
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <div className="readout" aria-live="polite">{bars[at]?.readout}</div>
      <details className="as-table">
        <summary>Show as a table</summary>
        <div className="scroll-x">
          <table>
            <thead><tr>{columns.map((c, i) => <th key={c} scope="col">{c}{i ? ` (${unit})` : ""}</th>)}</tr></thead>
            <tbody>
              {bars.map((b) => (
                <tr key={b.key}><th scope="row">{b.name}</th>{b.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
