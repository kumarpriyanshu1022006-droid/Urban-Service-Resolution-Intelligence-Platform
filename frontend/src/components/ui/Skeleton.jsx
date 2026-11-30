import React from 'react';

export function SkeletonLine({ className = 'h-3 w-full' }) {
  return (
    <div
      aria-hidden="true"
      className={`bg-[var(--rule)]/55 rounded-[2px] animate-pulse motion-reduce:animate-none ${className}`}
    />
  );
}

export function SkeletonStatRow({ count = 4 }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 lg:grid-cols-4 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)]"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="p-4 space-y-2">
          <SkeletonLine className="h-2.5 w-24" />
          <SkeletonLine className="h-7 w-16" />
          <SkeletonLine className="h-2.5 w-20" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonList({ rows = 3 }) {
  return (
    <div aria-hidden="true" className="space-y-3">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="p-4 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] space-y-2">
          <div className="flex items-center justify-between gap-3">
            <SkeletonLine className="h-3.5 w-32" />
            <SkeletonLine className="h-5 w-24 rounded-full" />
          </div>
          <SkeletonLine className="h-3 w-3/4" />
          <SkeletonLine className="h-2.5 w-1/2" />
        </div>
      ))}
    </div>
  );
}
