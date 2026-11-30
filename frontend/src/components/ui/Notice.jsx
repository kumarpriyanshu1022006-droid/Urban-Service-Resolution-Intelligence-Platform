import React from 'react';
import { Info, AlertTriangle, AlertCircle, CheckCircle2 } from 'lucide-react';

const VARIANTS = {
  info: {
    container: 'bg-[var(--sheet)] border-[var(--rule)] border-l-4 border-l-[var(--slate-blue)] text-[var(--ink)]',
    icon: Info,
    iconColor: 'text-[var(--slate-blue)]',
  },
  warning: {
    container: 'bg-[var(--sheet)] border-[var(--rule)] border-l-4 border-l-[var(--ochre)] text-[var(--ink)]',
    icon: AlertTriangle,
    iconColor: 'text-[var(--ochre)]',
  },
  danger: {
    container: 'bg-[var(--sheet)] border-[var(--rule)] border-l-4 border-l-[var(--brick)] text-[var(--ink)]',
    icon: AlertCircle,
    iconColor: 'text-[var(--brick)]',
  },
  success: {
    container: 'bg-[var(--sheet)] border-[var(--rule)] border-l-4 border-l-[var(--leaf)] text-[var(--ink)]',
    icon: CheckCircle2,
    iconColor: 'text-[var(--leaf)]',
  },
};

export default function Notice({
  variant = 'info',
  title,
  children,
  className = '',
}) {
  const config = VARIANTS[variant] || VARIANTS.info;
  const Icon = config.icon;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`border rounded-[4px] p-3.5 flex items-start gap-3 text-xs leading-relaxed ${config.container} ${className}`}
    >
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${config.iconColor}`} />
      <div>
        {title && <p className="font-semibold mb-0.5 text-[var(--ink)]">{title}</p>}
        <div className="text-[var(--ink-2)]">{children}</div>
      </div>
    </div>
  );
}
