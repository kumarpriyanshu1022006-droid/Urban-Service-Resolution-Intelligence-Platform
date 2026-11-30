import React, { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Square, RefreshCw, AlertCircle } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { getSpeechLocaleForAppLang } from '../../i18n/helpers';
import {
  getSpeechRecognitionConstructor,
  appendRecognizedSegment,
  createSpeechController,
} from '../../utils/speech';

/**
 * Reusable Bilingual Voice-to-Text Textarea
 * - Single-click microphone interaction (no manual language selector buttons)
 * - Uses browser-native SpeechRecognition / webkitSpeechRecognition with active app locale (hi-IN / en-IN)
 * - Appends finalized speech without overwriting existing manual text
 * - Keeps manual typing 100% functional if unsupported or permission denied
 */
export default function VoiceInput({
  id,
  name,
  value = '',
  onChange,
  placeholder,
  rows = 3,
  required = false,
  minLength,
  disabled = false,
  className = '',
  ariaLabel,
}) {
  const { lang, t } = useLanguage();
  const [status, setStatus] = useState('idle'); // idle | listening | processing | error
  const [interimText, setInterimText] = useState('');
  const [errorKey, setErrorKey] = useState(null);

  const controllerRef = useRef(null);
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const RecognitionCtor = getSpeechRecognitionConstructor();
  const isSupported = Boolean(RecognitionCtor);
  const activeLocale = getSpeechLocaleForAppLang(lang);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (controllerRef.current) {
        controllerRef.current.destroy();
        controllerRef.current = null;
      }
    };
  }, []);

  const stopRecognition = () => {
    if (controllerRef.current) {
      controllerRef.current.stop();
      controllerRef.current.destroy();
      controllerRef.current = null;
    }
    setInterimText('');
    setStatus('idle');
  };

  const startRecognition = () => {
    if (!isSupported || disabled) return;

    if (controllerRef.current) {
      controllerRef.current.destroy();
      controllerRef.current = null;
    }

    setErrorKey(null);
    setInterimText('');

    const ctrl = createSpeechController({
      RecognitionCtor,
      lang: activeLocale,
      onInterim: (txt) => setInterimText(txt),
      onFinal: (finalSegment) => {
        const nextValue = appendRecognizedSegment(valueRef.current, finalSegment);
        valueRef.current = nextValue;
        onChange?.({
          target: {
            name: name || '',
            value: nextValue,
          },
        });
      },
      onStateChange: (next) => {
        setStatus((prev) => (typeof next === 'function' ? next(prev) : next));
      },
      onError: (key) => {
        setErrorKey(key);
      },
    });

    if (ctrl) {
      controllerRef.current = ctrl;
      ctrl.start();
    }
  };

  const isActive = status === 'listening' || status === 'processing';

  return (
    <div className="space-y-2">
      {/* Single Clean Microphone Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-[var(--ink-2)] min-w-0">
          {isActive ? (
            <span className="inline-flex items-center gap-2 font-medium text-[var(--survey-green)]">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--brick)] animate-pulse shrink-0" aria-hidden="true" />
              <span>{status === 'processing' ? t('voice.processing') : t('voice.listening')}</span>
            </span>
          ) : (
            <span className="truncate">{t('voice.autoHint')}</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isSupported ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
              <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('voice.unsupportedTitle')}</span>
            </span>
          ) : isActive ? (
            <button
              type="button"
              onClick={stopRecognition}
              aria-label={t('voice.stopSpeaking')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] rounded-[4px] bg-[var(--brick)] hover:bg-[#963620] text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brick)]"
            >
              <Square className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
              <span>{t('voice.stopSpeaking')}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={startRecognition}
              aria-label={status === 'error' ? t('voice.retry') : t('voice.startSpeaking')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] rounded-[4px] bg-[var(--survey-green)] hover:bg-[var(--survey-green-ink)] text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--survey-green)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {status === 'error' ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('voice.retry')}</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('voice.startSpeaking')}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Editable Textarea */}
      <textarea
        id={id}
        name={name}
        value={value}
        onChange={onChange}
        rows={rows}
        placeholder={placeholder}
        required={required}
        minLength={minLength}
        disabled={disabled}
        aria-label={ariaLabel}
        className={`w-full text-sm px-3 py-2 bg-[var(--sheet)] border rounded-[4px] focus:outline-none focus:border-[var(--survey-green)] focus:ring-1 focus:ring-[var(--survey-green)] text-[var(--ink)] ${
          isActive ? 'border-[var(--leaf)] ring-1 ring-[var(--leaf)]/40' : 'border-[var(--rule)]'
        } ${className}`}
      />

      {/* Live Interim Transcript Preview */}
      {isActive && interimText && (
        <div
          aria-live="polite"
          className="px-3 py-1.5 rounded-[4px] bg-[var(--leaf)]/10 border border-[var(--leaf)]/30 text-[11px] text-[var(--survey-green)]"
        >
          <span className="font-semibold">{t('voice.interimPrefix')}</span> &ldquo;{interimText}&rdquo;
        </div>
      )}

      {/* Unsupported Browser Notice */}
      {!isSupported && (
        <div className="text-[11px] text-[var(--ink-2)] bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] px-2.5 py-1.5">
          {t('voice.unsupportedBody')}
        </div>
      )}

      {/* Error Message */}
      {errorKey && status === 'error' && (
        <div
          role="alert"
          className="p-2.5 rounded-[4px] bg-[var(--brick)]/10 border border-[var(--brick)]/30 text-xs text-[var(--brick)] flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t(errorKey)}</span>
          </div>
          <button
            type="button"
            onClick={startRecognition}
            className="text-[11px] font-semibold underline shrink-0 cursor-pointer"
          >
            {t('voice.retry')}
          </button>
        </div>
      )}
    </div>
  );
}
