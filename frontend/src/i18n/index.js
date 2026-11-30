import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  SUPPORTED_LANGUAGES,
  DEFAULT_LANGUAGE,
  translateKey,
  translateList,
  detectInitialLanguage,
  persistLanguagePreference,
  formatStatusLabel,
  formatPriorityLabel,
  formatCategoryLabel,
  getSpeechLocaleForAppLang,
} from './helpers';

const LanguageContext = createContext(null);

export function LanguageProvider({ children, userId = null }) {
  const [lang, setLangState] = useState(() =>
    detectInitialLanguage({
      storage: typeof window !== 'undefined' ? window.localStorage : null,
      navigatorLang: typeof navigator !== 'undefined' ? navigator.language : null,
      userId,
    })
  );

  // Sync user-scoped language when authenticated user changes
  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    const preferred = detectInitialLanguage({
      storage: window.localStorage,
      navigatorLang: typeof navigator !== 'undefined' ? navigator.language : null,
      userId,
    });
    setLangState(preferred);
  }, [userId]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLanguage = useCallback(
    (nextLang) => {
      const safe = SUPPORTED_LANGUAGES.includes(nextLang) ? nextLang : DEFAULT_LANGUAGE;
      setLangState(safe);
      persistLanguagePreference(safe, {
        storage: typeof window !== 'undefined' ? window.localStorage : null,
        userId,
      });
    },
    [userId]
  );

  const t = useCallback((key, vars = null) => translateKey(lang, key, vars), [lang]);
  const tList = useCallback((key) => translateList(lang, key), [lang]);
  const tStatus = useCallback((val) => formatStatusLabel(lang, val), [lang]);
  const tPriority = useCallback((val) => formatPriorityLabel(lang, val), [lang]);
  const tCategory = useCallback((val) => formatCategoryLabel(lang, val), [lang]);

  return React.createElement(
    LanguageContext.Provider,
    {
      value: {
        lang,
        setLanguage,
        t,
        tList,
        tStatus,
        tPriority,
        tCategory,
        defaultSpeechLocale: getSpeechLocaleForAppLang(lang),
        isHindi: lang === 'hi',
      },
    },
    children
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}

export function useTranslation() {
  return useLanguage();
}

export {
  SUPPORTED_LANGUAGES,
  DEFAULT_LANGUAGE,
  translateKey,
  detectInitialLanguage,
  persistLanguagePreference,
  formatStatusLabel,
  formatPriorityLabel,
  formatCategoryLabel,
  getSpeechLocaleForAppLang,
};
