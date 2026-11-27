import React, { useId, useState } from 'react';
import { BarChart3, Table as TableIcon } from 'lucide-react';
import { formatShortZAR, formatZAR } from '../utils/format';

interface BarPoint {
  label: string;
  value: number;
}

export function BarTrendChart({
  data,
  height = 190,
  barColor = '#B4532A',
  title = 'Revenue trend',
}: {
  data: BarPoint[];
  height?: number;
  barColor?: string;
  title?: string;
}) {
  const [viewTable, setViewTable] = useState(false);
  const patternId = useId();
  const max = Math.max(...data.map((d) => d.value), 1);
  const labelEvery = data.length > 14 ? 5 : data.length > 8 ? 2 : 1;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setViewTable((v) => !v)}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#231F1B] bg-stone-100 hover:bg-stone-200 rounded-lg border border-stone-200"
        >
          {viewTable ? (
            <>
              <BarChart3 className="w-4 h-4" aria-hidden="true" /> View as chart
            </>
          ) : (
            <>
              <TableIcon className="w-4 h-4" aria-hidden="true" /> View as table
            </>
          )}
        </button>
      </div>

      {viewTable ? (
        <div className="overflow-x-auto border border-stone-200 rounded-lg max-h-60 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Date</th>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-sm">
              {data.map((d, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2 text-stone-700">{d.label}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-[#231F1B]">
                    {formatZAR(d.value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="w-full">
          <svg
            viewBox={`0 0 640 ${height + 28}`}
            className="w-full h-auto overflow-visible"
            role="img"
            aria-label={title}
          >
            <defs>
              <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill={barColor} />
                <line x1="0" y1="0" x2="0" y2="6" stroke="#FFFFFF" strokeWidth="1" strokeOpacity="0.22" />
              </pattern>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
              const y = height - t * (height - 20);
              const val = Math.round(max * t);
              return (
                <g key={idx}>
                  <line x1="68" y1={y} x2="632" y2={y} stroke="#E7E2D9" strokeDasharray="3 3" />
                  <text x="62" y={y + 4} textAnchor="end" fontSize="12" fill="#57534E">
                    {formatShortZAR(val)}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const slotWidth = (632 - 74) / Math.max(data.length, 1);
              const barW = Math.max(6, slotWidth * 0.64);
              const x = 74 + i * slotWidth + (slotWidth - barW) / 2;
              const barH = Math.max(2, (d.value / max) * (height - 22));
              const y = height - barH;
              const showLabel = i % labelEvery === 0 || i === data.length - 1;
              return (
                <g key={i}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx="3"
                    fill={d.value > 0 ? `url(#${patternId})` : '#D6D0C4'}
                  >
                    <title>{`${d.label}: ${formatZAR(d.value)}`}</title>
                  </rect>
                  {showLabel && (
                    <text x={x + barW / 2} y={height + 18} textAnchor="middle" fontSize="12" fill="#57534E">
                      {d.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

interface DualBarPoint {
  label: string;
  income: number;
  expenses: number;
}

export function IncomeExpenseChart({ data }: { data: DualBarPoint[] }) {
  const [viewTable, setViewTable] = useState(false);
  const height = 210;
  const max = Math.max(...data.flatMap((d) => [d.income, d.expenses]), 1);
  const incPatId = useId();
  const expPatId = useId();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4 text-xs font-medium text-stone-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#A0431C] inline-block" aria-hidden="true" /> Income (Sales)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-sm bg-[#231F1B] border border-dashed border-white inline-block"
              aria-hidden="true"
            />
            Operating Expenses
          </span>
        </div>
        <button
          type="button"
          onClick={() => setViewTable((v) => !v)}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#231F1B] bg-stone-100 hover:bg-stone-200 rounded-lg border border-stone-200"
        >
          {viewTable ? (
            <>
              <BarChart3 className="w-4 h-4" aria-hidden="true" /> View as chart
            </>
          ) : (
            <>
              <TableIcon className="w-4 h-4" aria-hidden="true" /> View as table
            </>
          )}
        </button>
      </div>

      {viewTable ? (
        <div className="overflow-x-auto border border-stone-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200">
              <tr>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Period</th>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Income</th>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Expenses</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-sm">
              {data.map((d, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 text-stone-700">{d.label}</td>
                  <td className="px-3 py-2 text-right font-mono text-[#A0431C] font-semibold">
                    {formatZAR(d.income)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[#231F1B] font-semibold">
                    {formatZAR(d.expenses)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="w-full">
          <svg
            viewBox={`0 0 640 ${height + 30}`}
            className="w-full h-auto overflow-visible"
            role="img"
            aria-label="Income versus operating expenses chart"
          >
            <defs>
              <pattern id={incPatId} width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#A0431C" />
              </pattern>
              <pattern id={expPatId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="#231F1B" />
                <line x1="0" y1="0" x2="0" y2="6" stroke="#FFFFFF" strokeWidth="1.5" strokeOpacity="0.35" />
              </pattern>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
              const y = height - t * (height - 20);
              const val = Math.round(max * t);
              return (
                <g key={idx}>
                  <line x1="68" y1={y} x2="632" y2={y} stroke="#E7E2D9" strokeDasharray="3 3" />
                  <text x="62" y={y + 4} textAnchor="end" fontSize="12" fill="#57534E">
                    {formatShortZAR(val)}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const groupW = (632 - 78) / Math.max(data.length, 1);
              const barW = Math.min(28, groupW * 0.34);
              const cx = 78 + i * groupW + groupW / 2;
              const incH = Math.max(2, (d.income / max) * (height - 22));
              const expH = Math.max(2, (d.expenses / max) * (height - 22));
              return (
                <g key={i}>
                  <rect x={cx - barW - 2} y={height - incH} width={barW} height={incH} rx="3" fill={`url(#${incPatId})`}>
                    <title>{`${d.label} Income: ${formatZAR(d.income)}`}</title>
                  </rect>
                  <rect x={cx + 2} y={height - expH} width={barW} height={expH} rx="3" fill={`url(#${expPatId})`}>
                    <title>{`${d.label} Expenses: ${formatZAR(d.expenses)}`}</title>
                  </rect>
                  <text x={cx} y={height + 18} textAnchor="middle" fontSize="12" fill="#57534E">
                    {d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export function DonutBreakdownChart({ slices }: { slices: DonutSlice[] }) {
  const [viewTable, setViewTable] = useState(false);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulative = 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setViewTable((v) => !v)}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#231F1B] bg-stone-100 hover:bg-stone-200 rounded-lg border border-stone-200"
        >
          {viewTable ? (
            <>
              <BarChart3 className="w-4 h-4" aria-hidden="true" /> View as chart
            </>
          ) : (
            <>
              <TableIcon className="w-4 h-4" aria-hidden="true" /> View as table
            </>
          )}
        </button>
      </div>

      {viewTable ? (
        <div className="overflow-x-auto border border-stone-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200">
              <tr>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Category</th>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Share</th>
                <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-sm">
              {slices.map((s) => {
                const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
                return (
                  <tr key={s.label}>
                    <td className="px-3 py-2 font-medium text-stone-800">{s.label}</td>
                    <td className="px-3 py-2 text-right font-mono text-stone-600">{pct}%</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-[#231F1B]">
                      {formatZAR(s.value)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <svg
            width="160"
            height="160"
            viewBox="0 0 160 160"
            className="shrink-0"
            role="img"
            aria-label="Expense breakdown donut chart"
          >
            <circle cx="80" cy="80" r={radius} fill="none" stroke="#F4F1EA" strokeWidth="22" />
            {total > 0 &&
              slices.map((slice, i) => {
                const fraction = slice.value / total;
                const dash = fraction * circumference;
                const offset = -cumulative * circumference;
                cumulative += fraction;
                return (
                  <circle
                    key={i}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth="22"
                    strokeDasharray={`${dash} ${circumference}`}
                    strokeDashoffset={offset}
                    transform="rotate(-90 80 80)"
                  >
                    <title>{`${slice.label}: ${formatZAR(slice.value)}`}</title>
                  </circle>
                );
              })}
            <text x="80" y="76" textAnchor="middle" fontSize="12" fill="#57534E">
              Total
            </text>
            <text x="80" y="95" textAnchor="middle" fontSize="13" fontWeight="700" fill="#231F1B">
              {formatShortZAR(total)}
            </text>
          </svg>
          <div className="flex-1 w-full space-y-2.5">
            {slices.map((s) => {
              const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
              return (
                <div key={s.label} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: s.color }}
                      aria-hidden="true"
                    />
                    <span className="text-stone-700 font-medium truncate">{s.label}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono">
                    <span className="text-xs text-stone-600">{pct}%</span>
                    <span className="text-[#231F1B] font-semibold">{formatZAR(s.value, false)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
