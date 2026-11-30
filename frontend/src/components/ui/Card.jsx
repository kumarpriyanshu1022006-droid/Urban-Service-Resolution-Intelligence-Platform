import React from 'react';

export default function Card({
  title,
  subtitle,
  action,
  children,
  footer,
  className = '',
  bodyClassName = '',
  headerClassName = '',
}) {
  return (
    <div className={`bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] overflow-hidden ${className}`}>
      {(title || subtitle || action) && (
        <div className={`px-5 py-4 border-b border-[var(--rule)] flex flex-wrap items-center justify-between gap-4 ${headerClassName}`}>
          <div>
            {title && (
              <h3 className="text-base font-serif font-normal text-[var(--ink)]">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs text-[var(--ink-2)] mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={`p-5 ${bodyClassName}`}>
        {children}
      </div>
      {footer && (
        <div className="px-5 py-3 border-t border-[var(--rule)] bg-[var(--paper)]/60 text-xs text-[var(--ink-2)]">
          {footer}
        </div>
      )}
    </div>
  );
}
