import React from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import ProgressBar from './ProgressBar';

/**
 * Achievement Badge Tile using backend badge state/criteria only.
 * Visually distinct unlocked vs locked states with explicit text labels.
 */
export default function BadgeTile({
  badge,
  verifiedCount = 0,
  unlockedLabel = 'Unlocked',
  lockedLabel = 'Locked',
  earnedOnLabel = 'Earned on',
  requiresLabel = 'Requires',
}) {
  const earned = Boolean(badge?.earned);
  const reqCount = Number(badge?.required_verified_count || 0);
  const showProgress = !earned && reqCount > 0;
  const clampedCount = Math.min(verifiedCount, reqCount);

  return (
    <div
      className={`p-4 rounded-[4px] border space-y-2.5 transition-colors ${
        earned
          ? 'bg-[#2E7D4F]/8 border-[#2E7D4F]/40 survey-enter'
          : 'bg-[var(--paper)] border-[var(--rule)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-serif font-semibold text-sm text-[var(--ink)]">{badge.name}</span>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border shrink-0 ${
            earned
              ? 'bg-[#2E7D4F]/15 border-[#2E7D4F]/40 text-[#1E5C38]'
              : 'bg-[var(--sheet)] border-[var(--rule)] text-[var(--ink-2)]'
          }`}
        >
          {earned ? (
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
          ) : (
            <Lock className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{earned ? unlockedLabel : lockedLabel}</span>
        </span>
      </div>

      <p className="text-xs text-[var(--ink-2)] leading-relaxed">{badge.description}</p>

      {showProgress && (
        <div className="space-y-1">
          <ProgressBar
            value={clampedCount}
            max={reqCount}
            label={`${badge.name} progress`}
            className="h-2"
          />
          <div className="font-mono text-[10px] text-[var(--ink-2)]">
            {clampedCount} / {reqCount}
          </div>
        </div>
      )}

      <div className="text-[11px] font-mono font-medium text-[var(--survey-green)]">
        {earned
          ? `${earnedOnLabel} ${badge.awarded_at}`
          : `${requiresLabel} ${reqCount}`}
      </div>
    </div>
  );
}
