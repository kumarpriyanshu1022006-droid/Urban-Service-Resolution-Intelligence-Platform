import React from 'react';
import Button from './Button';

/**
 * Municipal Survey Sheet Empty State
 * Subtle inline SVG contour/pin motif + plain-language message + single clear next action.
 */
export default function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}) {
  return (
    <div className={`py-10 px-6 text-center border border-[var(--rule)] bg-[var(--sheet)] rounded-[4px] survey-grid-bg space-y-3 ${className}`}>
      <svg
        className="w-12 h-12 mx-auto text-[var(--survey-green)] opacity-75"
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="1" strokeDasharray="3 3" opacity="0.4" />
        <circle cx="24" cy="24" r="13" stroke="currentColor" strokeWidth="1" opacity="0.5" />
        <path d="M24 13c-4.4 0-8 3.6-8 8 0 6 8 14 8 14s8-8 8-14c0-4.4-3.6-8-8-8z" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="24" cy="21" r="2.5" fill="currentColor" />
      </svg>
      {title && (
        <h3 className="text-base font-serif text-[var(--ink)]">{title}</h3>
      )}
      {description && (
        <p className="text-xs sm:text-sm text-[var(--ink-2)] max-w-md mx-auto">
          {description}
        </p>
      )}
      {actionLabel && onAction && (
        <div className="pt-1">
          <Button size="sm" variant="primary" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
