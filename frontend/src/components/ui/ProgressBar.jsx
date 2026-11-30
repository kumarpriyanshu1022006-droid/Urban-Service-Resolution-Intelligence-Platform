import React from 'react';

/**
 * Ruled survey-style progress bar with subtle tick dividers.
 */
export default function ProgressBar({ value = 0, max = 100, label = 'Progress', className = '' }) {
  const safeMax = max > 0 ? max : 100;
  const pct = Math.max(0, Math.min(100, Math.round((Number(value || 0) / safeMax) * 100)));

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`relative w-full h-3.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[2px] overflow-hidden ${className}`}
    >
      <div
        className="h-full bg-[var(--survey-green)] transition-all duration-300 motion-reduce:transition-none"
        style={{ width: `${pct}%` }}
      />
      <div className="absolute inset-0 flex justify-between px-[25%] pointer-events-none" aria-hidden="true">
        <span className="h-full w-px bg-[var(--rule)]" />
        <span className="h-full w-px bg-[var(--rule)]" />
        <span className="h-full w-px bg-[var(--rule)]" />
      </div>
    </div>
  );
}
