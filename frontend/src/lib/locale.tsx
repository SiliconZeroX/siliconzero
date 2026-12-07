"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type Locale = "zh" | "en";

type LocaleSettings = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (zh: string, en: string) => string;
};

const storageKey = "siliconzero-locale";
const defaultLocale: Locale = "zh";
const LocaleContext = createContext<LocaleSettings | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, updateLocale] = useState<Locale>(defaultLocale);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(storageKey) === "en") updateLocale("en");
    } catch {
      // Language selection remains available even when browser storage is blocked.
    }
    const changed = (event: StorageEvent) => {
      if (event.key === storageKey) updateLocale(event.newValue === "en" ? "en" : defaultLocale);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    updateLocale(next);
    try { window.localStorage.setItem(storageKey, next); } catch { /* State still updates. */ }
  }, []);
  const settings = useMemo(() => ({ locale, setLocale, t: (zh: string, en: string) => locale === "zh" ? zh : en }), [locale, setLocale]);
  return <LocaleContext.Provider value={settings}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const settings = useContext(LocaleContext);
  if (!settings) throw new Error("LocaleProvider is required for SiliconZero localization.");
  return settings;
}
