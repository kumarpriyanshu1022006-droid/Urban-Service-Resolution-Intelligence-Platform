import React from 'react';

export default function StatCard({
  label,
  value,
  unit,
  context,
  icon: Icon,
  trend,
  className = '',
}) {
  return (
    <div className={`bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-4 sm:p-5 flex flex-col justify-between ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium text-[var(--ink-2)]">
          {label}
        </span>
        {Icon && (
          <div className="w-7 h-7 rounded-[2px] border border-[var(--rule)] bg-[var(--paper)] flex items-center justify-center text-[var(--survey-green)] shrink-0">
            <Icon className="w-4 h-4" strokeWidth={1.5} />
          </div>
        )}
      </div>

      <div className="mt-3 pt-2 border-t border-[var(--rule)]/70">
        <div className="flex items-baseline gap-1.5">
          <span className="text-2xl md:text-3xl font-serif font-normal text-[var(--ink)] tabular-nums">
            {value}
          </span>
          {unit && (
            <span className="text-xs font-mono text-[var(--ink-2)]">
              {unit}
            </span>
          )}
        </div>

        {context && (
          <p className="mt-1 text-xs text-[var(--ink-2)] leading-relaxed">
            {context}
          </p>
        )}

        {trend && (
          <div className="mt-2 font-mono text-[11px] text-[var(--survey-green)]">
            {trend}
          </div>
        )}
      </div>
    </div>
  );
}
