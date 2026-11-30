/**
 * Automated Node Test Suite: i18n Dictionary, Fallback, Persistence, and Mocked SpeechRecognition
 * Run with: node scratch/test_i18n_and_voice.mjs
 */
import assert from 'node:assert/strict';
import en from '../frontend/src/i18n/translations/en.js';
import hi from '../frontend/src/i18n/translations/hi.js';
import {
  translateKey,
  detectInitialLanguage,
  persistLanguagePreference,
  formatStatusLabel,
  formatPriorityLabel,
  formatCategoryLabel,
  getSpeechLocaleForAppLang,
} from '../frontend/src/i18n/helpers.js';
import {
  getSpeechRecognitionConstructor,
  appendRecognizedSegment,
  mapSpeechErrorToKey,
  createSpeechController,
} from '../frontend/src/utils/speech.js';
import { formatWatermarkLines } from '../frontend/src/utils/watermark.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
  };
}

// 1. Translation lookup & Hindi coverage
assert.equal(translateKey('en', 'submitComplaint.submitBtn'), 'Submit Complaint');
assert.equal(translateKey('hi', 'submitComplaint.submitBtn'), 'शिकायत दर्ज करें');
assert.equal(translateKey('hi', 'voice.speakInHindi'), 'हिंदी में बोलें');
assert.equal(translateKey('en', 'voice.speakInEnglish'), 'Speak in English');
assert.equal(
  translateKey('hi', 'submitComplaint.photosAttachedSuccess', { count: 2, ref: 'NYC-2026-12345' }),
  '2 समस्या (BEFORE) फ़ोटो NYC-2026-12345 के साथ सुरक्षित रूप से जुड़ गई हैं।'
);

// 2. Fallback to English for missing Hindi keys and raw key for unknown keys
assert.equal(translateKey('hi', 'nonExistent.key.path'), 'nonExistent.key.path');
assert.equal(formatStatusLabel('hi', 'Closed'), 'सत्यापित एवं बंद');
assert.equal(formatPriorityLabel('hi', 'Emergency'), 'आपातकालीन');
assert.equal(formatCategoryLabel('hi', 'Dirty Conditions'), 'गंदगी / कचरा समस्या');

// 3. First-visit browser language detection & persistence
const storage = createMemoryStorage();
assert.equal(detectInitialLanguage({ storage, navigatorLang: 'hi-IN' }), 'hi');
assert.equal(detectInitialLanguage({ storage, navigatorLang: 'en-US' }), 'en');

persistLanguagePreference('hi', { storage, userId: 4 });
assert.equal(detectInitialLanguage({ storage, navigatorLang: 'en-US', userId: 4 }), 'hi');
assert.equal(detectInitialLanguage({ storage, navigatorLang: 'en-US' }), 'hi');

assert.equal(getSpeechLocaleForAppLang('hi'), 'hi-IN');
assert.equal(getSpeechLocaleForAppLang('en'), 'en-IN');

// 4. Speech text appending without overwriting existing manual text
assert.equal(appendRecognizedSegment('', 'सड़क पर कचरा पड़ा है'), 'सड़क पर कचरा पड़ा है');
assert.equal(
  appendRecognizedSegment('Main road issue:', 'two streetlights are broken'),
  'Main road issue: two streetlights are broken'
);
assert.equal(
  appendRecognizedSegment('Existing note ', '   added speech  '),
  'Existing note added speech'
);

// 5. SpeechRecognition feature detection & mocked multi-segment recognition
assert.equal(getSpeechRecognitionConstructor({}), null);
class MockSpeechRecognition {
  constructor() {
    this.lang = '';
    this.continuous = false;
    this.interimResults = false;
  }
  start() {
    this.onstart?.();
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
}
const ctor = getSpeechRecognitionConstructor({ webkitSpeechRecognition: MockSpeechRecognition });
assert.equal(ctor, MockSpeechRecognition);

let text = 'Initial note.';
const states = [];
const interims = [];
const errors = [];
let mockInstance = null;

class CapturingMockSpeech extends MockSpeechRecognition {
  constructor() {
    super();
    mockInstance = this;
  }
}

const ctrl = createSpeechController({
  RecognitionCtor: CapturingMockSpeech,
  lang: 'hi-IN',
  onInterim: (t) => interims.push(t),
  onFinal: (seg) => {
    text = appendRecognizedSegment(text, seg);
  },
  onStateChange: (s) => states.push(typeof s === 'function' ? s('listening') : s),
  onError: (key) => errors.push(key),
});

ctrl.start();
assert.equal(mockInstance.lang, 'hi-IN');
assert.equal(states[0], 'listening');

// Interim result
mockInstance.onresult({
  resultIndex: 0,
  results: [{ isFinal: false, 0: { transcript: 'नाली जाम' } }],
});
assert.equal(interims.at(-1), 'नाली जाम');
assert.equal(text, 'Initial note.');

// Final Hindi segment appended without overwriting initial note
mockInstance.onresult({
  resultIndex: 0,
  results: [{ isFinal: true, 0: { transcript: 'नाली जाम है।' } }],
});
assert.equal(text, 'Initial note. नाली जाम है।');

// Permission denied error mapping
mockInstance.onerror({ error: 'not-allowed' });
assert.equal(errors[0], 'voice.errors.not-allowed');
assert.equal(mapSpeechErrorToKey('no-speech'), 'voice.errors.no-speech');

ctrl.stop();
ctrl.destroy();

// 6. Complete EN <-> HI dictionary parity check (no missing keys in either language)
function collectLeafKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

const enKeys = collectLeafKeys(en);
const hiKeys = collectLeafKeys(hi);
const hiSet = new Set(hiKeys);
const enSet = new Set(enKeys);
const missingInHi = enKeys.filter((k) => !hiSet.has(k));
const missingInEn = hiKeys.filter((k) => !enSet.has(k));
assert.deepEqual(missingInHi, [], `Keys missing in hi.js: ${missingInHi.join(', ')}`);
assert.deepEqual(missingInEn, [], `Keys missing in en.js: ${missingInEn.join(', ')}`);
assert.ok(enKeys.length >= 150, `Expected comprehensive dictionary, got ${enKeys.length} keys`);

for (const k of enKeys) {
  const hiVal = translateKey('hi', k);
  assert.ok(hiVal && hiVal.trim().length > 0, `Empty Hindi translation for ${k}`);
}

// 7. Watermark formatting (IST timezone, lat/lon, accuracy, unavailable GPS fallback)
const wmWithGps = formatWatermarkLines({
  capturedAtIso: '2026-11-29T05:12:35.000Z', // 10:42:35 AM IST
  latitude: 28.4625,
  longitude: 77.4935,
  accuracy: 8.2,
  source: 'DEVICE GPS',
});
assert.ok(wmWithGps.some((l) => l.includes('29 NOV 2026')));
assert.ok(wmWithGps.some((l) => l.includes('10:42:35 AM IST')));
assert.ok(wmWithGps.some((l) => l.includes('LAT: 28.462500')));
assert.ok(wmWithGps.some((l) => l.includes('LONG: 77.493500')));
assert.ok(wmWithGps.some((l) => l.includes('GPS ACCURACY: ±8 METERS')));

const wmNoGps = formatWatermarkLines({
  capturedAtIso: '2026-11-29T05:12:35.000Z',
  latitude: null,
  longitude: null,
});
assert.ok(wmNoGps.some((l) => l.includes('UNAVAILABLE')));

console.log(`ALL I18N (${enKeys.length} KEYS PARITY), WATERMARK & VOICE-TO-TEXT AUTOMATED TESTS PASSED (100%)`);
