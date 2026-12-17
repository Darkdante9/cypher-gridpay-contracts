export type Locale = 'en' | 'es' | 'ar';

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'es', 'ar'] as const;

export const RTL_LOCALES: readonly Locale[] = ['ar'] as const;

export function isRtlLocale(locale: Locale): boolean {
  return RTL_LOCALES.includes(locale);
}

export function getDirection(locale: Locale): 'ltr' | 'rtl' {
  return isRtlLocale(locale) ? 'rtl' : 'ltr';
}

const LOCALE_TAGS: Record<Locale, string> = {
  en: 'en-US',
  es: 'es-ES',
  ar: 'ar-EG',
};

export function toIntlLocale(locale: Locale): string {
  return LOCALE_TAGS[locale] ?? LOCALE_TAGS.en;
}

export function formatNumber(
  value: number,
  locale: Locale,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(toIntlLocale(locale), options).format(value);
}

export function formatCurrency(
  value: number,
  locale: Locale,
  currency = 'USD',
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(toIntlLocale(locale), {
    style: 'currency',
    currency,
    ...options,
  }).format(value);
}

export function formatDate(
  value: Date | number | string,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(toIntlLocale(locale), options).format(date);
}

export function formatDateTime(
  value: Date | number | string,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(toIntlLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...options,
  }).format(date);
}

/**
 * Stellar addresses (G.../C...), transaction hashes, and numeric currency codes
 * must always render left-to-right even inside RTL layouts.
 */
export function isLtrIsolatedValue(value: string): boolean {
  return /^(G|C)[A-Z2-7]{20,}$/.test(value) || /^[0-9a-fA-F]{32,}$/.test(value);
}

export function isolateLtr(value: string): string {
  return `\u2066${value}\u2069`;
}
