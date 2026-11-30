import en from './translations/en.js';
import hi from './translations/hi.js';

export const SUPPORTED_LANGUAGES = ['en', 'hi'];
export const DEFAULT_LANGUAGE = 'en';
export const STORAGE_KEY = 'civic_platform_lang';

export const DICTIONARIES = { en, hi };

/**
 * Resolve a nested translation key like "submitComplaint.submitBtn"
 * with safe fallback to English, then to the raw key string.
 */
function resolveNested(obj, path) {
  if (!obj || !path) return undefined;
  const parts = String(path).split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in cur) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function translateKey(lang, key, vars = null) {
  const safeLang = SUPPORTED_LANGUAGES.includes(lang) ? lang : DEFAULT_LANGUAGE;
  const localized = resolveNested(DICTIONARIES[safeLang], key);
  if (localized === undefined && safeLang !== DEFAULT_LANGUAGE) {
    if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
      console.warn(`[i18n] Missing '${safeLang}' translation for key: ${key}`);
    }
  }
  let template = localized ?? resolveNested(DICTIONARIES[DEFAULT_LANGUAGE], key) ?? key;

  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
    }
  }
  return template;
}

export function translateList(lang, key) {
  const safeLang = SUPPORTED_LANGUAGES.includes(lang) ? lang : DEFAULT_LANGUAGE;
  const lookup = (dict) => {
    if (!dict || !key) return undefined;
    let cur = dict;
    for (const part of String(key).split('.')) {
      if (cur && typeof cur === 'object' && part in cur) {
        cur = cur[part];
      } else {
        return undefined;
      }
    }
    return Array.isArray(cur) ? cur : undefined;
  };
  return lookup(DICTIONARIES[safeLang]) ?? lookup(DICTIONARIES[DEFAULT_LANGUAGE]) ?? [];
}

/**
 * Determine initial language on first visit:
 * 1. User-scoped saved preference (if authenticated & provided)
 * 2. Global saved preference in storage
 * 3. Browser language if Hindi (hi / hi-IN), otherwise English
 */
export function detectInitialLanguage({ storage = null, navigatorLang = null, userId = null } = {}) {
  try {
    if (storage) {
      if (userId) {
        const userSaved = storage.getItem(`${STORAGE_KEY}_user_${userId}`);
        if (SUPPORTED_LANGUAGES.includes(userSaved)) return userSaved;
      }
      const saved = storage.getItem(STORAGE_KEY);
      if (SUPPORTED_LANGUAGES.includes(saved)) return saved;
    }
  } catch {
    // Ignore storage access errors
  }

  const navLang = (navigatorLang || '').toLowerCase();
  if (navLang === 'hi' || navLang.startsWith('hi-')) {
    return 'hi';
  }
  return DEFAULT_LANGUAGE;
}

export function persistLanguagePreference(lang, { storage = null, userId = null } = {}) {
  if (!SUPPORTED_LANGUAGES.includes(lang) || !storage) return;
  try {
    storage.setItem(STORAGE_KEY, lang);
    if (userId) {
      storage.setItem(`${STORAGE_KEY}_user_${userId}`, lang);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function formatStatusLabel(lang, statusValue) {
  if (!statusValue) return '';
  const translated = resolveNested(DICTIONARIES[lang] || DICTIONARIES.en, `status.${statusValue}`);
  return translated || statusValue;
}

export function formatPriorityLabel(lang, priorityValue) {
  if (!priorityValue) return '';
  const translated = resolveNested(DICTIONARIES[lang] || DICTIONARIES.en, `priority.${priorityValue}`);
  return translated || priorityValue;
}

export function formatCategoryLabel(lang, categoryValue) {
  if (!categoryValue) return '';
  const translated = resolveNested(DICTIONARIES[lang] || DICTIONARIES.en, `categories.${categoryValue}`);
  return translated || categoryValue;
}

export function getSpeechLocaleForAppLang(lang) {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}
