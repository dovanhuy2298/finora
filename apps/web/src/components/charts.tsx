'use client';
import { useRef, useState, type MouseEvent } from 'react';
import { short, vnd } from '@/lib/format';
import { cn } from '@/lib/utils';

export const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'];

type Tip = { x: number; y: number; title: string; lines: { color?: string; text: string }[] };

/** Floating tooltip positioned in CSS pixels inside a relative wrapper. */
function Tooltip({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const flip = tip.x > width * 0.65;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-[5] whitespace-nowrap rounded-[10px] border bg-card px-2.5 py-1.5 text-xs text-foreground shadow-lg"
      style={{ left: tip.x, top: tip.y, transform: `translate(${flip ? 'calc(-100% - 12px)' : '12px'}, -50%)` }}
    >
      <div className="mb-0.5 text-muted-foreground">{tip.title}</div>
      {tip.lines.map((l, i) => (
        <div key={i}>{l.color && <span style={{ color: l.color }}>■ </span>}{l.text}</div>
      ))}
    </div>
  );
}

/** "Nice" tick values between 0/min and max. */
function ticks(min: number, max: number, n = 4): number[] {
  if (max === min) return [min];
  const span = max - min, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(v);
  return out;
}

const PL = 54, PR = 10, PT = 10, PB = 22;

/** Line chart with Y axis, grid, X labels and a hover tooltip; a `null` value is a day without a value (line breaks, never drawn as 0). */
export function LineChart({ values, labels, h = 190, w = 1100 }: { values: (number | null)[]; labels?: string[]; h?: number; w?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return <div className="text-xs text-muted-foreground">{values.length === 0 ? 'Chưa có dữ liệu' : 'Chưa có giá để vẽ biểu đồ'}</div>;

  const rawMin = Math.min(...known), rawMax = Math.max(...known);
  const pad = (rawMax - rawMin || Math.abs(rawMax) * 0.05 || 1) * 0.1;
  const mn = rawMin - pad, mx = rawMax + pad;
  const ty = ticks(mn, mx);
  const iw = w - PL - PR, ih = h - PT - PB;
  const x = (i: number) => PL + (values.length === 1 ? iw / 2 : (i * iw) / (values.length - 1));
  const y = (v: number) => PT + ih - ((v - mn) / (mx - mn || 1)) * ih;
  const segments: [number, number][][] = [];
  values.forEach((v, i) => {
    if (v === null) { segments.push([]); return; }
    if (!segments.length) segments.push([]);
    segments[segments.length - 1].push([x(i), y(v)]);
  });

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * w;
    // nearest point that has a value
    let best = -1, bd = Infinity;
    values.forEach((v, i) => { if (v !== null && Math.abs(x(i) - vx) < bd) { bd = Math.abs(x(i) - vx); best = i; } });
    if (best < 0) return;
    setHover(best);
    setTip({
      x: (x(best) / w) * r.width, y: (y(values[best] as number) / (h + (labels ? 0 : 0))) * r.height,
      title: labels?.[best] ?? `#${best + 1}`, lines: [{ text: vnd(values[best] as number) }],
    });
  };
  const leave = () => { setHover(null); setTip(null); };
  const step = Math.ceil(values.length / 8);

  return (
    <div ref={box} className="relative">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Biểu đồ đường" onMouseMove={onMove} onMouseLeave={leave} className="block">
        {ty.map((t) => (
          <g key={t}>
            <line x1={PL} x2={w - PR} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
            <text x={PL - 8} y={y(t) + 4} fontSize="11" textAnchor="end" fill="var(--mute)">{short(t)}</text>
          </g>
        ))}
        <line x1={PL} x2={PL} y1={PT} y2={PT + ih} stroke="var(--line)" />
        {labels && values.map((_, i) => (i % step === 0 ? <text key={i} x={x(i)} y={h - 6} fontSize="11" textAnchor="middle" fill="var(--mute)">{labels[i]}</text> : null))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PT} y2={PT + ih} stroke="var(--mute)" strokeDasharray="3 3" />}
        {segments.filter((s) => s.length > 1).map((s, k) => <polyline key={k} fill="none" stroke="var(--acc)" strokeWidth="2" points={s.map((q) => q.join(',')).join(' ')} />)}
        {values.map((v, i) => (v === null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 2.5} fill="var(--acc)" />))}
      </svg>
      <Tooltip tip={tip} width={box.current?.clientWidth ?? 600} />
    </div>
  );
}

export function IncomeExpenseBars({ labels, income, expense, w = 640, h = 190 }: { labels: string[]; income: number[]; expense: number[]; w?: number; h?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const mxRaw = Math.max(1, ...income, ...expense);
  const ty = ticks(0, mxRaw * 1.05);
  const mx = ty[ty.length - 1] || mxRaw;
  const iw = w - PL - PR, ih = h - PT - PB;
  const slot = iw / labels.length, bw = Math.min(26, slot / 2 - 4);
  const y = (v: number) => PT + ih - (v / mx) * ih;

  const show = (i: number, e: MouseEvent<SVGGElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setHover(i);
    setTip({
      x: ((PL + i * slot + slot / 2) / w) * r.width, y: (y(Math.max(income[i], expense[i])) / h) * r.height,
      title: labels[i],
      lines: [
        { color: 'var(--pos)', text: `Thu ${vnd(income[i])}` },
        { color: 'var(--neg)', text: `Chi ${vnd(expense[i])}` },
        { text: `Chênh lệch ${vnd(income[i] - expense[i])}` },
      ],
    });
  };
  return (
    <div>
      <div ref={box} className="relative">
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Thu chi theo tháng" className="block" onMouseLeave={() => { setHover(null); setTip(null); }}>
          {ty.map((t) => (
            <g key={t}>
              <line x1={PL} x2={w - PR} y1={y(t)} y2={y(t)} stroke="var(--line)" />
              <text x={PL - 8} y={y(t) + 4} fontSize="11" textAnchor="end" fill="var(--mute)">{short(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => {
            const cx = PL + i * slot + slot / 2, ha = ih - (y(income[i]) - PT), hb = ih - (y(expense[i]) - PT);
            return (
              <g key={l} onMouseMove={(e) => show(i, e)} className="cursor-default">
                <rect x={PL + i * slot} y={PT} width={slot} height={ih} fill={hover === i ? 'var(--line)' : 'transparent'} opacity=".5" />
                <rect x={cx - bw - 1} y={y(income[i])} width={bw} height={Math.max(0, ha)} fill="var(--pos)" rx="2" />
                <rect x={cx + 1} y={y(expense[i])} width={bw} height={Math.max(0, hb)} fill="var(--neg)" rx="2" />
                <text x={cx} y={h - 6} fontSize="11" textAnchor="middle" fill="var(--mute)">{l}</text>
              </g>
            );
          })}
          <line x1={PL} x2={PL} y1={PT} y2={PT + ih} stroke="var(--line)" />
        </svg>
        <Tooltip tip={tip} width={box.current?.clientWidth ?? 600} />
      </div>
      <div className="text-xs text-muted-foreground"><span className="text-pos">■</span> Thu <span className="text-neg">■</span> Chi</div>
    </div>
  );
}

export function Donut({ items }: { items: { name: string; value: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const data = items.filter((i) => i.value > 0);
  const total = data.reduce((s, i) => s + i.value, 0);
  if (total === 0) return <div className="text-xs text-muted-foreground">Chưa có dữ liệu</div>;
  const size = 170, r = 66, c = size / 2, sw = 24;
  let a = -Math.PI / 2;
  const move = (i: number, e: MouseEvent) => {
    const b = box.current!.getBoundingClientRect();
    setHover(i);
    setTip({ x: e.clientX - b.left, y: e.clientY - b.top, title: data[i].name, lines: [{ color: PALETTE[i % 6], text: vnd(data[i].value) }, { text: `${((data[i].value / total) * 100).toFixed(1)}% của tổng ${short(total)}` }] });
  };
  const off = () => { setHover(null); setTip(null); };
  return (
    <div ref={box} className="relative my-auto flex items-center gap-5">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} className="flex-none" role="img" aria-label="Biểu đồ tròn">
        {data.length === 1 ? (
          <circle cx={c} cy={c} r={r} fill="none" stroke={PALETTE[0]} strokeWidth={sw} onMouseMove={(e) => move(0, e)} onMouseLeave={off} />
        ) : data.map((it, i) => {
          const f = (it.value / total) * 2 * Math.PI, x1 = c + r * Math.cos(a), y1 = c + r * Math.sin(a);
          a += f;
          return <path key={it.name} d={`M${x1} ${y1} A${r} ${r} 0 ${f > Math.PI ? 1 : 0} 1 ${c + r * Math.cos(a)} ${c + r * Math.sin(a)}`} fill="none" stroke={PALETTE[i % 6]} strokeWidth={hover === i ? sw + 5 : sw} onMouseMove={(e) => move(i, e)} onMouseLeave={off} />;
        })}
      </svg>
      <div className="min-w-0 overflow-y-auto pr-1.5" style={{ maxHeight: size }}>{data.map((it, i) => <div key={it.name} className={cn('text-[13px] leading-[1.8] text-muted-foreground', hover === i && 'font-semibold')}><span style={{ color: PALETTE[i % 6] }}>■</span> {it.name} {Math.round((it.value / total) * 100)}%</div>)}</div>
      <Tooltip tip={tip} width={box.current?.clientWidth ?? 600} />
    </div>
  );
}
