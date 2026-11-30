import React from 'react';

/**
 * Initials-based Avatar (never uses fake photos).
 * Derives up to 2 initials from the permitted display name.
 */
export default function Avatar({ name = '', size = 'md', className = '' }) {
  const clean = String(name || '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
      : clean
      ? clean.slice(0, 2).toUpperCase()
      : 'CZ';

  const sizeClass = {
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-9 h-9 text-xs',
    lg: 'w-11 h-11 text-sm',
  }[size] || 'w-9 h-9 text-xs';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--survey-green)]/12 text-[var(--survey-green)] font-mono font-semibold shrink-0 select-none ${sizeClass} ${className}`}
    >
      {initials}
    </span>
  );
}
