import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Camera, X, RefreshCw, Check, MapPin, AlertCircle, RotateCcw } from 'lucide-react';
import Button from './Button';
import { useLanguage } from '../../i18n';
import { captureAndWatermarkFromVideo, formatWatermarkLines } from '../../utils/watermark';

/**
 * Reusable Live Camera Capture + GPS Timestamp Watermark Modal
 * - Supports mobile rear camera (facingMode: environment) & desktop webcam
 * - Captures device GPS on user action (never fabricates coordinates)
 * - Stops MediaStream tracks cleanly on close/unmount
 */
export default function CameraCaptureModal({
  isOpen,
  onClose,
  onConfirmPhoto,
  stageLabel,
  existingGps = null,
}) {
  const { t } = useLanguage();
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [cameraState, setCameraState] = useState('initializing'); // initializing | live | preview | error
  const [cameraError, setCameraError] = useState(null);
  const [gpsState, setGpsState] = useState({
    loading: false,
    latitude: existingGps?.latitude ?? null,
    longitude: existingGps?.longitude ?? null,
    accuracy: existingGps?.accuracy ?? existingGps?.gps_accuracy ?? null,
    error: null,
  });
  const [captured, setCaptured] = useState(null); // { file, previewUrl, metadata, lines }

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const acquireGps = useCallback(() => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGpsState((prev) => ({
        ...prev,
        loading: false,
        error: t('camera.gpsUnavailable'),
      }));
      return;
    }
    setGpsState((prev) => ({ ...prev, loading: true, error: null }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsState({
          loading: false,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: pos.coords.accuracy != null ? Math.round(pos.coords.accuracy * 10) / 10 : null,
          error: null,
        });
      },
      () => {
        setGpsState((prev) => ({
          ...prev,
          loading: false,
          error: t('camera.gpsUnavailable'),
        }));
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  }, [t]);

  const startCamera = useCallback(async () => {
    stopTracks();
    setCameraError(null);
    setCameraState('initializing');

    if (typeof window !== 'undefined' && !window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      setCameraError(t('camera.errors.insecureContext'));
      setCameraState('error');
      return;
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      setCameraError(t('camera.errors.unsupported'));
      setCameraState('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraState('live');
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(t('camera.errors.permissionDenied'));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(t('camera.errors.notFound'));
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCameraError(t('camera.errors.hardwareBusy'));
      } else {
        setCameraError(t('camera.errors.generic'));
      }
      setCameraState('error');
    }
  }, [stopTracks, t]);

  useEffect(() => {
    if (!isOpen) {
      stopTracks();
      if (captured?.previewUrl) URL.revokeObjectURL(captured.previewUrl);
      setCaptured(null);
      return;
    }
    startCamera();
    if (existingGps?.latitude != null && existingGps?.longitude != null) {
      setGpsState({
        loading: false,
        latitude: existingGps.latitude,
        longitude: existingGps.longitude,
        accuracy: existingGps.accuracy ?? existingGps.gps_accuracy ?? null,
        error: null,
      });
    } else {
      acquireGps();
    }
    return () => {
      stopTracks();
    };
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const handleCapture = async () => {
    if (!videoRef.current || cameraState !== 'live') return;
    const capturedAtIso = new Date().toISOString();
    const metadata = {
      capture_source: 'DEVICE_CAMERA',
      is_watermarked: true,
      device_capture_timestamp: capturedAtIso,
      capturedAtIso,
      latitude: gpsState.latitude,
      longitude: gpsState.longitude,
      gps_accuracy: gpsState.accuracy,
      accuracy: gpsState.accuracy,
      source: 'DEVICE GPS',
    };
    const result = await captureAndWatermarkFromVideo(videoRef.current, metadata, 'evidence_cam');
    stopTracks();
    setCaptured({
      ...result,
      metadata,
      lines: formatWatermarkLines(metadata),
    });
    setCameraState('preview');
  };

  const handleRetake = () => {
    if (captured?.previewUrl) URL.revokeObjectURL(captured.previewUrl);
    setCaptured(null);
    startCamera();
  };

  const handleConfirm = () => {
    if (!captured) return;
    onConfirmPhoto?.({
      file: captured.file,
      name: captured.file.name,
      size: `${(captured.file.size / 1024).toFixed(0)} KB`,
      previewUrl: captured.previewUrl,
      metadata: captured.metadata,
    });
    setCaptured(null);
    stopTracks();
    onClose?.();
  };

  const handleClose = () => {
    if (captured?.previewUrl) URL.revokeObjectURL(captured.previewUrl);
    setCaptured(null);
    stopTracks();
    onClose?.();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#101820] text-[#F5F2EB] flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 bg-[#101820] border-b border-[#263340] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-4 h-4 text-[#2E7D4F] shrink-0" />
          <span className="text-sm font-serif font-semibold text-[#F5F2EB] truncate">
            {t('camera.modalTitle')}
          </span>
          {stageLabel && (
            <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-mono font-bold uppercase bg-[#0F5C4D] text-white shrink-0">
              {stageLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label={t('camera.closeCamera')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[2px] text-[#9AA5B1] hover:text-white hover:bg-[#263340]/60 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Live GPS & Watermark Metadata Strip */}
      <div className="px-4 py-2 bg-[#16202A] border-b border-[#263340] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2 text-[#F5F2EB]">
          <MapPin className="w-3.5 h-3.5 text-[#2E7D4F] shrink-0" />
          {gpsState.loading ? (
            <span className="text-[#9AA5B1] font-mono">{t('camera.acquiringGps')}</span>
          ) : gpsState.latitude != null && gpsState.longitude != null ? (
            <span className="font-mono text-[11px] text-[#E6ECE8]">
              {t('camera.gpsReady')}: {gpsState.latitude.toFixed(6)}, {gpsState.longitude.toFixed(6)}
              {gpsState.accuracy != null ? ` (±${Math.round(gpsState.accuracy)}m)` : ''}
            </span>
          ) : (
            <span className="text-[#E09F3E] font-mono text-[11px]">{gpsState.error || t('camera.gpsUnavailable')}</span>
          )}
        </div>
        <button
          type="button"
          onClick={acquireGps}
          disabled={gpsState.loading}
          className="min-h-[36px] px-3 py-1 rounded-[2px] border border-[#263340] bg-[#101820] text-[#F5F2EB] hover:bg-[#263340] text-xs font-mono inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${gpsState.loading ? 'animate-spin' : ''}`} />
          {t('camera.retryGps')}
        </button>
      </div>

      {/* Viewfinder / Preview Area */}
      <div className="flex-1 min-h-0 flex items-center justify-center bg-black relative p-3">
        {cameraState === 'error' ? (
          <div className="p-6 bg-[#16202A] border border-[#B5452B] rounded-[2px] text-center space-y-3 max-w-md w-full">
            <AlertCircle className="w-7 h-7 text-[#E06D53] mx-auto" />
            <p className="text-xs text-[#F5F2EB] font-medium">{cameraError}</p>
            <div className="flex justify-center gap-2">
              <Button type="button" size="sm" variant="primary" onClick={startCamera}>
                <RefreshCw className="w-3.5 h-3.5 mr-1" />
                {t('common.retry')}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={handleClose}>
                {t('camera.closeCamera')}
              </Button>
            </div>
          </div>
        ) : cameraState === 'preview' && captured ? (
          <div className="flex flex-col items-center gap-2 max-h-full w-full">
            <img
              src={captured.previewUrl}
              alt={t('camera.previewAlt')}
              className="max-h-[65vh] w-auto max-w-full object-contain border border-[#263340] bg-black"
            />
            <div className="text-[11px] font-mono text-[#A3D9B1] bg-[#0F5C4D]/30 border border-[#0F5C4D] rounded-[2px] px-3 py-1.5">
              {t('camera.watermarkApplied')}
            </div>
          </div>
        ) : (
          <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="max-h-full max-w-full object-contain"
            />
            {cameraState === 'initializing' && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-[#F5F2EB] font-mono text-xs">
                {t('camera.startingCamera')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Shutter & Confirmation Controls */}
      <div className="px-4 py-4 bg-[#101820] border-t border-[#263340] flex items-center justify-center gap-4 shrink-0">
        {cameraState === 'live' ? (
          <div className="w-full max-w-md flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[44px] px-4 py-2 rounded-[2px] border border-[#263340] text-xs font-medium text-[#E6ECE8] hover:bg-[#263340] cursor-pointer"
            >
              {t('camera.closeCamera')}
            </button>
            <button
              type="button"
              onClick={handleCapture}
              aria-label={t('camera.capturePhoto')}
              className="w-[74px] h-[74px] rounded-full bg-white border-4 border-[#0F5C4D] shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer shrink-0"
            >
              <span className="w-[56px] h-[56px] rounded-full bg-[#0F5C4D] flex items-center justify-center text-white">
                <Camera className="w-6 h-6" />
              </span>
            </button>
            <div className="w-[88px] text-right font-mono text-[10px] text-[#9AA5B1] hidden sm:block">
              IST + GPS
            </div>
          </div>
        ) : cameraState === 'preview' ? (
          <div className="flex flex-wrap items-center justify-center gap-3 w-full">
            <button
              type="button"
              onClick={handleRetake}
              className="min-h-[48px] px-5 py-2.5 rounded-[2px] border border-[#263340] bg-[#16202A] text-xs font-medium text-[#F5F2EB] hover:bg-[#263340] inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {t('camera.retake')}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="min-h-[48px] px-6 py-2.5 rounded-[2px] bg-[#0F5C4D] hover:bg-[#0B4A3E] text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {t('camera.confirmPhoto')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] px-4 py-2 rounded-[2px] border border-[#263340] text-xs font-medium text-[#E6ECE8] hover:bg-[#263340] cursor-pointer"
          >
            {t('camera.closeCamera')}
          </button>
        )}
      </div>
    </div>
  );
}
