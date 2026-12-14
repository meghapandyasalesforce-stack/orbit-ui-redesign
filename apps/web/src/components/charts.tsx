'use client';

/**
 * Small inline SVG charts.
 *
 * No charting library: everything here is a handful of rectangles and a path,
 * and a dependency that ships its own canvas renderer to draw eight bars is a
 * poor trade. Colours come from the CSS variables, so both themes work without
 * a second palette.
 */

export function StatTile({
  label,
  value,
  hint,
  tone,
  onClick,
}: {
  label: string;
  value: number | string;
  hint?: string;
  tone?: 'default' | 'warn' | 'bad' | 'good';
  onClick?: () => void;
}) {
  const color =
    tone === 'bad' ? 'var(--red)' : tone === 'warn' ? 'var(--amber)' : tone === 'good' ? 'var(--green)' : 'var(--ink)';

  return (
    /*
     * The number leads, the label sits under it.
     *
     * With the label first, one that wraps to two lines — "ASSIGNED TO ME" —
     * pushed its own number down while its neighbours' stayed put, so a row of
     * tiles lost its baseline and the grid looked broken. Below the number,
     * wrapping costs nothing: the figures still line up across the row.
     */
    <div
      className="card flex flex-col px-3.5 py-3"
      style={onClick ? { cursor: 'pointer' } : undefined}
      onClick={onClick}
    >
      <p className="figure text-[26px] font-semibold leading-none" style={{ color }}>
        {value}
      </p>
      <p className="label mt-2">{label}</p>
      {hint ? <p className="mt-auto pt-1.5 text-[11px] text-ink-3">{hint}</p> : null}
    </div>
  );
}

export function BarSeries({
  data,
  height = 120,
  series,
  formatDateLabel,
  showValueAxis = false,
}: {
  data: Record<string, number | string>[];
  height?: number;
  showValueAxis?: boolean;
  formatDateLabel?: (value: string) => string;
  series: { key: string; label: string; color: string }[];
}) {
  const peak = Math.max(
    1,
    ...data.flatMap((row) => series.map((s) => Number(row[s.key] ?? 0))),
  );
  const roughStep = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = Math.max(1, ([1, 2, 5, 10].find((factor) => factor * magnitude >= roughStep) ?? 10) * magnitude);
  const max = showValueAxis ? Math.ceil(peak / step) * step : peak;
  const grid = showValueAxis
    ? Array.from({ length: Math.round(max / step) + 1 }, (_, index) => index * step / max)
    : [0.25, 0.5, 0.75];
  const barGroupWidth = 100 / Math.max(1, data.length);
  const labelIndices = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
  const dateLabels = formatDateLabel
    ? labelIndices.flatMap((index) => {
        const date = data[index]?.date;
        return typeof date === 'string' ? [{ index, label: formatDateLabel(date) }] : [];
      })
    : [];

  return (
    <div>
      <div className="flex items-stretch gap-2">
        {showValueAxis ? (
          <div aria-hidden="true" className="flex w-7 shrink-0 flex-col-reverse justify-between text-right text-[11px] text-ink-3">
            {grid.map((fraction) => <span key={fraction}>{Math.round(fraction * max * 10) / 10}</span>)}
          </div>
        ) : null}
        <svg className="min-w-0 flex-1" width="100%" height={height} role="img" aria-label="Bar chart" preserveAspectRatio="none">
          {grid.map((fraction) => (
            <line
              key={fraction}
              x1="0"
              x2="100%"
              y1={height - height * fraction}
              y2={height - height * fraction}
              stroke="var(--line)"
              strokeDasharray="3 3"
            />
          ))}
          {data.map((row, index) => (
            <g key={index}>
              {series.map((s, seriesIndex) => {
                const value = Number(row[s.key] ?? 0);
                const barHeight = (value / max) * (showValueAxis ? height : height - 8);
                const width = barGroupWidth / series.length;
                return (
                  <rect
                    key={s.key}
                    x={`${index * barGroupWidth + seriesIndex * width + width * 0.12}%`}
                    y={height - barHeight}
                    width={`${width * 0.76}%`}
                    height={Math.max(value > 0 ? 2 : 0, barHeight)}
                    fill={s.color}
                    rx="1.5"
                  >
                    <title>{`${row.date ?? index} · ${s.label}: ${value}`}</title>
                  </rect>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
      {dateLabels.length > 0 ? (
        <div className={`figure flex justify-between border-t pt-2 text-[11px] text-ink-3 ${showValueAxis ? "ml-9" : ""}`}>
          {dateLabels.map(({ index, label }) => <span key={index}>{label}</span>)}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-3">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5 text-[11px] text-ink-2">
            <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function LineChart({
  points,
  height = 150,
  lines,
}: {
  points: Record<string, number | string | null>[];
  height?: number;
  lines: { key: string; label: string; color: string; dashed?: boolean }[];
}) {
  const values = points.flatMap((point) =>
    lines.map((line) => (point[line.key] === null ? 0 : Number(point[line.key] ?? 0))),
  );
  const max = Math.max(1, ...values);
  const stepX = 100 / Math.max(1, points.length - 1);

  const pathFor = (key: string) =>
    points
      .map((point, index) => (point[key] === null ? null : { index, value: Number(point[key]) }))
      .filter((entry): entry is { index: number; value: number } => entry !== null)
      .map(
        (entry, position) =>
          `${position === 0 ? 'M' : 'L'} ${entry.index * stepX} ${height - (entry.value / max) * (height - 10)}`,
      )
      .join(' ');

  return (
    <div>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 100 ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Line chart"
      >
        {[0.25, 0.5, 0.75, 1].map((fraction) => (
          <line
            key={fraction}
            x1="0"
            x2="100"
            y1={height * fraction}
            y2={height * fraction}
            stroke="var(--line)"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {lines.map((line) => (
          <path
            key={line.key}
            d={pathFor(line.key)}
            fill="none"
            stroke={line.color}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeDasharray={line.dashed ? '5 4' : undefined}
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-3">
        {lines.map((line) => (
          <span key={line.key} className="flex items-center gap-1.5 text-[11px] text-ink-2">
            <span
              className="inline-block h-0.5 w-4 rounded"
              style={{
                background: line.dashed
                  ? `repeating-linear-gradient(90deg, ${line.color} 0 4px, transparent 4px 7px)`
                  : line.color,
              }}
            />
            {line.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal proportion bar — clearer than a pie at these sizes. */
export function ProportionBar({
  segments,
  total,
}: {
  segments: { label: string; value: number; color: string }[];
  total?: number;
}) {
  const sum = total ?? segments.reduce((acc, segment) => acc + segment.value, 0);
  if (sum === 0) return <p className="text-[12px] text-ink-3">Nothing yet</p>;

  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
        {segments
          .filter((segment) => segment.value > 0)
          .map((segment) => (
            <div
              key={segment.label}
              style={{ width: `${(segment.value / sum) * 100}%`, background: segment.color }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))}
      </div>
      <div className="mt-2.5 flex flex-col gap-1">
        {segments.map((segment) => (
          <div key={segment.label} className="flex items-center gap-2 text-[12px]">
            <span className="h-2 w-2 rounded-sm" style={{ background: segment.color }} />
            <span className="flex-1 truncate text-ink-2">{segment.label}</span>
            <span className="figure text-ink">{segment.value}</span>
            <span className="figure w-10 text-right text-ink-3">
              {Math.round((segment.value / sum) * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export const DASHBOARD_RANGES = [
  ['today', 'Today'],
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['90d', '90 days'],
] as const;

export function RangePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (range: string) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-md border">
      {DASHBOARD_RANGES.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          /* whitespace-nowrap: "30 days" wrapped inside its own button and
             made the group two lines tall, which then pushed the filter row
             out of alignment with the select beside it. */
          className="whitespace-nowrap border-r px-2.5 py-1 text-[12px] last:border-r-0"
          style={
            value === key
              ? { background: 'var(--accent-soft)', color: 'var(--accent)', fontWeight: 500 }
              : { color: 'var(--ink-2)' }
          }
        >
          {label}
        </button>
      ))}
    </div>
  );
}
