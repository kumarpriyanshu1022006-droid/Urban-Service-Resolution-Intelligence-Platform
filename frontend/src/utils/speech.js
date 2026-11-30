/**
 * Pure Web Speech API helpers for reusable voice-to-text input.
 */

export function getSpeechRecognitionConstructor(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

/**
 * Append finalized speech text to existing textarea content without overwriting
 * or duplicating whitespace.
 */
export function appendRecognizedSegment(existingText, newSegment) {
  const cleanSegment = (newSegment || '').trim();
  if (!cleanSegment) return existingText || '';
  const current = existingText || '';
  if (!current.trim()) {
    return cleanSegment;
  }
  const needsSpace = !/\s$/.test(current);
  return `${current}${needsSpace ? ' ' : ''}${cleanSegment}`;
}

/**
 * Map browser SpeechRecognitionErrorEvent.error codes to i18n keys.
 */
export function mapSpeechErrorToKey(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
    case 'no-speech':
    case 'audio-capture':
    case 'network':
    case 'aborted':
      return `voice.errors.${errorCode}`;
    default:
      return 'voice.errors.generic';
  }
}

/**
 * Create and configure a SpeechRecognition session controller (testable with mocks).
 */
export function createSpeechController({
  RecognitionCtor,
  lang = 'en-IN',
  onInterim,
  onFinal,
  onStateChange,
  onError,
}) {
  if (!RecognitionCtor) {
    return null;
  }

  const recognition = new RecognitionCtor();
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let active = true;

  recognition.onstart = () => {
    if (!active) return;
    onStateChange?.('listening');
  };

  recognition.onresult = (event) => {
    if (!active || !event?.results) return;
    let interimText = '';
    let finalText = '';

    for (let i = event.resultIndex || 0; i < event.results.length; i += 1) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript || '';
      if (result?.isFinal) {
        finalText += (finalText ? ' ' : '') + transcript.trim();
      } else {
        interimText += transcript;
      }
    }

    onInterim?.(interimText.trim());
    if (finalText.trim()) {
      onStateChange?.('processing');
      onFinal?.(finalText.trim());
      onStateChange?.('listening');
    }
  };

  recognition.onerror = (event) => {
    if (!active) return;
    const errCode = event?.error || 'generic';
    if (errCode === 'aborted') {
      onStateChange?.('idle');
      return;
    }
    onError?.(mapSpeechErrorToKey(errCode), errCode);
    onStateChange?.('error');
  };

  recognition.onend = () => {
    if (!active) return;
    onInterim?.('');
    onStateChange?.((prev) => (prev === 'error' ? 'error' : 'idle'));
  };

  return {
    start() {
      try {
        recognition.start();
      } catch (err) {
        onError?.('voice.errors.generic', err?.message || 'start-failed');
        onStateChange?.('error');
      }
    },
    stop() {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors if already ended
      }
    },
    destroy() {
      active = false;
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors on unmount
      }
    },
  };
}
