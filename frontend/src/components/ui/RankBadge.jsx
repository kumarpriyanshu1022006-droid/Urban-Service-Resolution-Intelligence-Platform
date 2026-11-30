import React from 'react';
import { Award, Medal, Trophy } from 'lucide-react';

/**
 * Muted print-like Rank Medal Badge for top 3 podium & rank chips.
 * Always pairs color with icon and accessible label.
 */
export default function RankBadge({ rank, points, className = '' }) {
  const r = Number(rank);
  const meta =
    r === 1
      ? {
          label: 'Gold medal',
          Icon: Trophy,
          style: 'bg-[var(--medal-gold-bg)] border-[var(--medal-gold)]/50 text-[var(--medal-gold)]',
        }
      : r === 2
      ? {
          label: 'Silver medal',
          Icon: Medal,
          style: 'bg-[var(--medal-silver-bg)] border-[var(--medal-silver)]/45 text-[var(--medal-silver)]',
        }
      : r === 3
      ? {
          label: 'Bronze medal',
          Icon: Award,
          style: 'bg-[var(--medal-bronze-bg)] border-[var(--medal-bronze)]/45 text-[var(--medal-bronze)]',
        }
      : {
          label: `Rank ${r}`,
          Icon: Award,
          style: 'bg-[var(--paper)] border-[var(--rule)] text-[var(--ink-2)]',
        };

  const Icon = meta.Icon;
  const srText =
    points !== undefined && points !== null
      ? `Rank ${r}, ${meta.label}, ${Number(points).toLocaleString()} points`
      : `Rank ${r}, ${meta.label}`;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border font-mono text-[11px] font-semibold ${meta.style} ${className}`}
      aria-label={srText}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>#{r}</span>
      {r <= 3 && <span className="sr-only">{meta.label}</span>}
    </span>
  );
}
