import React from 'react';
import { Loader2 } from 'lucide-react';

export default function Button({
  children,
  variant = 'primary',
  size = 'md',
  type = 'button',
  loading = false,
  disabled = false,
  onClick,
  icon: Icon,
  className = '',
  ...props
}) {
  const baseClasses = 'inline-flex items-center justify-center font-medium rounded-[4px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer select-none';

  const sizeClasses = {
    xs: 'text-xs px-2.5 py-1.5 min-h-[36px] sm:min-h-[32px] gap-1',
    sm: 'text-xs px-3.5 py-2 min-h-[40px] sm:min-h-[36px] gap-1.5',
    md: 'text-sm px-4 py-2.5 min-h-[44px] gap-2',
    lg: 'text-base px-5 py-3 min-h-[48px] gap-2.5',
  }[size] || 'text-sm px-4 py-2.5 min-h-[44px] gap-2';

  const variantClasses = {
    primary: 'bg-[var(--survey-green)] text-white hover:bg-[var(--survey-green-ink)] focus-visible:outline-[var(--survey-green)]',
    secondary: 'bg-[#8A5A00] text-white hover:bg-[#704900] focus-visible:outline-[#8A5A00]',
    accent: 'bg-[var(--slate-blue)] text-white hover:bg-[#174A5F] focus-visible:outline-[var(--slate-blue)]',
    outline: 'border border-[var(--rule)] bg-[var(--sheet)] text-[var(--ink)] hover:bg-[var(--paper)] hover:border-[var(--ink-2)] focus-visible:outline-[var(--survey-green)]',
    ghost: 'text-[var(--ink)] hover:bg-[var(--paper)] focus-visible:outline-[var(--survey-green)]',
    danger: 'bg-[var(--brick)] text-white hover:bg-[#963620] focus-visible:outline-[var(--brick)]',
  }[variant] || 'bg-[var(--survey-green)] text-white hover:bg-[var(--survey-green-ink)]';

  return (
    <button
      type={type}
      disabled={disabled || loading}
      onClick={onClick}
      className={`${baseClasses} ${sizeClasses} ${variantClasses} ${className}`}
      {...props}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin text-current" />
      ) : Icon ? (
        <Icon className="w-4 h-4 shrink-0" />
      ) : null}
      <span>{children}</span>
    </button>
  );
}
