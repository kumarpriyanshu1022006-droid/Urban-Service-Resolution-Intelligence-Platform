import React from 'react';
import { MapPin, Clock, Camera } from 'lucide-react';
import AuthenticatedImage from './AuthenticatedImage';
import { useLanguage } from '../../i18n';

/**
 * Evidence Plate
 * Survey-framed photograph with 1px rule and metadata caption strip
 * (coordinates, date/time, capture provenance, and uploader role).
 */
export default function EvidencePlate({
  evidence,
  stageLabel,
  onClick,
  dark = false,
  className = '',
}) {
  const { t } = useLanguage();
  if (!evidence) return null;

  const hasCoords = evidence.latitude != null && evidence.longitude != null;
  const sourceBadge =
    evidence.capture_source === 'DEVICE_CAMERA'
      ? evidence.gps_metadata_status === 'METADATA_UNAVAILABLE'
        ? t('camera.noGpsBadge')
        : t('camera.deviceCameraBadge')
      : t('camera.galleryBadge');

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`group border rounded-[4px] overflow-hidden transition-colors ${
        dark
          ? 'border-[#2E3C48] bg-[#16202A] hover:border-[#0F5C4D]'
          : 'border-[var(--rule)] bg-[var(--sheet)] hover:border-[var(--survey-green)]'
      } ${onClick ? 'cursor-pointer' : ''} ${className}`}
    >
      <div className="relative bg-[#101820]/10">
        <AuthenticatedImage
          evidenceId={evidence.id}
          alt={evidence.original_filename || stageLabel || 'Evidence Plate'}
          className="w-full h-32 object-cover group-hover:opacity-95 transition-opacity"
        />
        {stageLabel && (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-[2px] bg-[#101820]/85 text-white font-mono text-[10px] font-medium">
            {stageLabel}
          </span>
        )}
      </div>

      <div className={`p-2 border-t text-[11px] space-y-1 ${dark ? 'border-[#2E3C48] text-[#D9D3C5]' : 'border-[var(--rule)] text-[var(--ink-2)]'}`}>
        <div className="flex items-center justify-between gap-2">
          <span className={`truncate font-medium ${dark ? 'text-white' : 'text-[var(--ink)]'}`} title={evidence.original_filename}>
            {evidence.original_filename}
          </span>
          <span className="font-mono text-[10px] shrink-0">
            {(evidence.file_size / 1024).toFixed(0)} KB
          </span>
        </div>

        <div className="flex items-center gap-1 font-mono text-[10px]">
          <Clock className="w-3 h-3 shrink-0 opacity-70" />
          <span className="truncate">{evidence.uploaded_at || evidence.created_at || '—'}</span>
        </div>

        <div className="flex items-center gap-1 font-mono text-[10px]">
          <MapPin className="w-3 h-3 shrink-0 opacity-70" />
          <span className="truncate">
            {hasCoords
              ? `${Number(evidence.latitude).toFixed(5)}, ${Number(evidence.longitude).toFixed(5)}`
              : t('camera.noGpsBadge')}
          </span>
        </div>

        <div className="flex items-center justify-between gap-1 pt-0.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--survey-green)]">
            <Camera className="w-3 h-3 shrink-0" />
            {sourceBadge}
          </span>
          {evidence.uploader_role && (
            <span className="font-mono text-[10px] opacity-80">
              {evidence.uploader_role}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
