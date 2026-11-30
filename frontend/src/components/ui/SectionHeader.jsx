import React from 'react';

/**
 * Municipal Survey Sheet Section Header
 * Monospace section index + Editorial serif title + 1px hairline rule beneath.
 */
export default function SectionHeader({
  index,
  title,
  subtitle,
  action,
  className = '',
}) {
  return (
    <div className={`pb-3 border-b border-[var(--rule)] flex flex-col sm:flex-row sm:items-end justify-between gap-3 ${className}`}>
      <div>
        {index && (
          <span className="block font-mono text-[11px] font-medium text-[var(--survey-green)] tracking-wide mb-0.5">
            {index}
          </span>
        )}
        <h2 className="text-xl sm:text-2xl font-serif font-normal text-[var(--ink)] leading-snug">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs sm:text-sm text-[var(--ink-2)] mt-1">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
