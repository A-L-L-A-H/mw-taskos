/**
 * i18n type contracts.
 *
 * The English dictionary is the source of truth: its shape defines `MessageKey`,
 * so any locale that omits a key fails typecheck instead of silently shipping
 * an untranslated string.
 */

export const LOCALES = ["en", "id"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export interface LocaleMeta {
  /** Native name shown in the language picker (e.g. "Bahasa Indonesia"). */
  readonly native: string;
  /** BCP-47 tag used for Intl formatting. */
  readonly intl: string;
}

export const LOCALE_META: Readonly<Record<Locale, LocaleMeta>> = {
  en: { native: "English", intl: "en-US" },
  id: { native: "Bahasa Indonesia", intl: "id-ID" },
};

/** Interpolation values for `{placeholder}` tokens. */
export type InterpolationValues = Readonly<Record<string, string | number>>;
