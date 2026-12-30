import { useState } from 'react';
import type { DashboardSummary } from '../../shared/types.ts';
import { formatShortDate } from '../lib/format.ts';

const INSIGHT_BACKDROP = '/src/assets/images/delivery_insight_backdrop_1798612064605.jpg';

export function DeliveryPipelineChart({
  sections,
}: {
  sections: DashboardSummary['sectionBreakdown'];
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(1, ...sections.map((s) => s.total));
  const activeIdx = hoveredIdx ?? (sections.length > 0 ? sections.length - 1 : null);

  if (sections.length === 0) {
    return (
      <div className="card-surface p-6 flex flex-col justify-center items-center h-full min-h-[280px] text-center">
        <p className="text-sm font-medium text-[#0B0D10] dark:text-white">No delivery batches yet</p>
        <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-1">
          Upload a spreadsheet or add videos to populate section progress.
        </p>
      </div>
    );
  }

  return (
    <div className="card-surface p-4 sm:p-6 flex flex-col justify-between h-full">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4 mb-5 sm:mb-6">
        <div>
          <h3 className="font-display text-base font-semibold text-[#0B0D10] dark:text-white">
            Deliveries by Batch
          </h3>
          <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-0.5">
            Total deliverables normalized across spreadsheet sections
          </p>
        </div>
        {activeIdx !== null && sections[activeIdx] && (
          <div className="sm:text-right shrink-0">
            <span className="font-mono text-xs tabular-nums text-[#5C6470] dark:text-[#9CA3AF]">
              {sections[activeIdx].delivered} delivered / {sections[activeIdx].completed} completed
            </span>
          </div>
        )}
      </div>

      <div className="overflow-x-auto no-scrollbar -mx-2 px-2">
        <div
          className="grid gap-3 items-end min-w-[340px]"
          style={{ gridTemplateColumns: `repeat(${Math.min(sections.length, 6)}, minmax(108px, 1fr))` }}
        >
          {sections.slice(0, 6).map((sec, idx) => {
            const heightPct = Math.max(18, Math.round((sec.total / maxVal) * 100));
            const isHighlighted = activeIdx === idx;
            return (
              <button
                key={sec.section}
                type="button"
                onClick={() => setHoveredIdx(idx)}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onFocus={() => setHoveredIdx(idx)}
                className={`group flex flex-col justify-end text-left rounded-xl p-2 transition-colors cursor-pointer ${
                  isHighlighted
                  ? 'bg-gradient-to-b from-[#EFF6FF]/80 to-transparent dark:from-[#1E293B]/60'
                  : 'hover:bg-[#F9FAFB] dark:hover:bg-[#191D26]'
              }`}
            >
              <div className="mb-3">
                <p
                  className={`text-[11px] font-medium truncate transition-colors ${
                    isHighlighted
                      ? 'text-[#0B0D10] dark:text-white'
                      : 'text-[#6B7280] dark:text-[#9CA3AF]'
                  }`}
                  title={sec.section}
                >
                  {sec.section}
                </p>
                <p
                  className={`font-display text-2xl font-bold tabular-nums mt-0.5 transition-colors ${
                    isHighlighted
                      ? 'text-[#0B0D10] dark:text-white'
                      : 'text-[#9CA3AF] dark:text-[#6B7280]'
                  }`}
                >
                  {sec.total}
                </p>
              </div>
              <div className="h-[156px] w-full flex flex-col justify-end">
                <div className="w-8 h-1 rounded-full bg-[#60A5FA]/80 mx-auto mb-1.5" />
                <div
                  className={`w-full rounded-t-lg transition-all duration-300 ${
                    isHighlighted
                      ? 'bg-gradient-to-b from-[#2563EB] to-[#1D4ED8] shadow-[0_8px_20px_rgba(37,99,235,0.25)]'
                      : 'hatch-blue opacity-85 group-hover:opacity-100'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <div className="mt-2 pt-2 border-t border-[#ECEEF1] dark:border-[#232833] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5C6470] dark:text-[#9CA3AF]">
                <span>{sec.changes} CR</span>
                <span>{Math.round(((sec.delivered + sec.completed) / Math.max(1, sec.total)) * 100)}%</span>
              </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function DeliveryBreakdownCard({ summary }: { summary: DashboardSummary }) {
  const total = Math.max(1, summary.totalVideos);
  const rows = [
    {
      label: 'Delivered Videos',
      count: summary.delivered,
      pct: Math.round((summary.delivered / total) * 100),
      barClass: 'hatch-emerald',
    },
    {
      label: 'Completed Assets',
      count: summary.completed,
      pct: Math.round((summary.completed / total) * 100),
      barClass: 'hatch-blue',
    },
    {
      label: 'In Progress / Review',
      count: summary.inReview + summary.inProgress + summary.draft,
      pct: Math.round(((summary.inReview + summary.inProgress + summary.draft) / total) * 100),
      barClass: 'hatch-rose',
    },
  ];

  const readyPct = Math.round(((summary.delivered + summary.completed) / total) * 100);

  return (
    <div className="card-surface p-6 flex flex-col justify-between h-full">
      <div>
        <h3 className="font-display text-base font-semibold text-[#0B0D10] dark:text-white">
          Total Deliverables
        </h3>
        <div className="flex items-baseline gap-3 mt-3">
          <span className="font-display text-5xl font-bold tracking-tight tabular-nums text-[#0B0D10] dark:text-white">
            {summary.totalVideos}
          </span>
          <span className="text-xs font-medium text-[#15803D] dark:text-[#4ADE80] tabular-nums">
            {readyPct}% ready
          </span>
        </div>
      </div>

      <div className="space-y-5 mt-8">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#5C6470] dark:text-[#9CA3AF] font-medium">{row.label}</span>
              <span className="font-mono font-semibold tabular-nums text-[#0B0D10] dark:text-white">
                {row.count}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#F3F4F6] dark:bg-[#1E222D] overflow-hidden">
              <div
                className={`h-full rounded-full ${row.barClass} transition-all duration-300`}
                style={{ width: `${row.count > 0 ? Math.max(8, row.pct) : 0}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DotMetricCard({
  title,
  value,
  subLabel,
  subValue,
  accent,
  buckets,
}: {
  title: string;
  value: string | number;
  subLabel: string;
  subValue: string;
  accent: 'emerald' | 'blue';
  buckets: number[];
}) {
  const maxB = Math.max(1, ...buckets);
  const dotActive = accent === 'emerald' ? 'bg-[#16A34A]' : 'bg-[#2563EB]';
  const dotSoft =
    accent === 'emerald'
      ? 'bg-[#86EFAC] dark:bg-[#166534]'
      : 'bg-[#93C5FD] dark:bg-[#1E40AF]';

  return (
    <div className="card-surface p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#0B0D10] dark:text-white">{title}</p>
        <p className="font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums text-[#0B0D10] dark:text-white mt-1.5 sm:mt-2">
          {value}
        </p>
      </div>

      <div className="flex items-end gap-1.5 h-12 sm:h-16 px-1 sm:px-2 order-3 sm:order-2 w-full sm:w-auto justify-start sm:justify-center" aria-hidden="true">
        {buckets.map((count, idx) => {
          const dots = Math.max(1, Math.min(5, Math.round((count / maxB) * 5)));
          const isPeak = count === maxB && count > 0;
          return (
            <div key={idx} className="flex flex-col-reverse gap-1">
              {Array.from({ length: dots }).map((_, dIdx) => (
                <span
                  key={dIdx}
                  className={`h-2 w-2 rounded-full ${isPeak ? dotActive : dotSoft}`}
                />
              ))}
            </div>
          );
        })}
      </div>

      <div className="text-right shrink-0 order-2 sm:order-3">
        <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">{subLabel}</p>
        <p className="font-mono text-sm font-semibold tabular-nums text-[#0B0D10] dark:text-white mt-0.5">
          {subValue}
        </p>
      </div>
    </div>
  );
}

export function DeliverySpotlightCard({ summary }: { summary: DashboardSummary }) {
  const withLinks = Math.max(0, summary.totalVideos - summary.missingLinks);
  const linkCoverage = summary.totalVideos > 0 ? Math.round((withLinks / summary.totalVideos) * 100) : 0;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#E5E7EB] dark:border-[#232833] min-h-[220px] flex flex-col justify-between p-6 text-white bg-[#1E293B]">
      <img
        src={INSIGHT_BACKDROP}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div
        className="absolute inset-0 bg-gradient-to-tr from-[#0B1220]/90 via-[#1E293B]/65 to-[#334155]/25"
        aria-hidden="true"
      />

      <div className="relative z-10 flex items-center justify-between text-xs font-medium text-white/90">
        <span>Delivery Readiness</span>
        <span className="font-mono tabular-nums">{formatShortDate(summary.latestDeliveryDate)}</span>
      </div>

      <div className="relative z-10 mt-6">
        <p className="font-display text-5xl font-bold tracking-tight tabular-nums">
          {linkCoverage}%
        </p>
        <p className="text-sm font-semibold mt-2 text-white">
          {withLinks} of {summary.totalVideos} videos have active final links
        </p>
        <p className="text-xs text-white/80 mt-1">
          {summary.missingLinks > 0
            ? `${summary.missingLinks} record(s) currently show Final link pending.`
            : 'All active records contain verified external delivery URLs.'}
        </p>
      </div>
    </div>
  );
}
