import React from 'react';
import { FileText, UserCheck, Wrench, Clock, CheckCircle2, RotateCcw, PauseCircle } from 'lucide-react';
import { useLanguage } from '../../i18n';

const STATUS_STYLE_MAP = {
  Submitted: {
    classes: 'border-[#16202A]/40 bg-[#FBFAF6] text-[#16202A]',
    icon: FileText,
  },
  'Under Review': {
    classes: 'border-[#1F5F7A]/40 bg-[#1F5F7A]/10 text-[#1F5F7A]',
    icon: Clock,
  },
  Assigned: {
    classes: 'border-[#B97A0B]/40 bg-[#B97A0B]/12 text-[#8A5A00]',
    icon: UserCheck,
  },
  'In Progress': {
    classes: 'border-[#1F5F7A]/40 bg-[#1F5F7A]/12 text-[#1F5F7A]',
    icon: Wrench,
  },
  'On Hold': {
    classes: 'border-[#B5452B]/40 bg-[#B5452B]/10 text-[#B5452B]',
    icon: PauseCircle,
  },
  'Resolved - Pending Verification': {
    classes: 'border-[#B97A0B] bg-[#FBFAF6] text-[#8A5A00]',
    icon: Clock,
  },
  Closed: {
    classes: 'border-[#2E7D4F]/40 bg-[#2E7D4F]/12 text-[#1E5C38] font-semibold',
    icon: CheckCircle2,
  },
  Rejected: {
    classes: 'border-[#B5452B]/50 bg-[#B5452B]/12 text-[#B5452B] font-semibold',
    icon: RotateCcw,
  },
};

/**
 * Reusable Complaint Status Badge (Color + Icon + Bilingual Text)
 * Preserves exact backend enum values internally while translating presentation labels.
 */
export default function StatusBadge({ status, isRework = false, className = '' }) {
  const { tStatus } = useLanguage();
  const effectiveKey = isRework && status === 'In Progress' ? 'Rejected' : status;
  const style = STATUS_STYLE_MAP[effectiveKey] || STATUS_STYLE_MAP.Submitted;
  const Icon = style.icon;
  const label = tStatus(status);

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs leading-tight whitespace-nowrap ${style.classes} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
