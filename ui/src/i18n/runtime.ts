/**
 * Pure i18n runtime (framework-agnostic, DOM-optional, zero dependencies).
 *
 * Kept separate from React context/hooks so Node/Vitest unit tests and
 * non-React helpers can import and exercise translation logic directly without
 * requiring `react` or DOM globals at module load time.
 */
import { en, type MessageKey } from "./en.js";
import { id } from "./id.js";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_META,
  type InterpolationValues,
  type Locale,
  type LocaleMeta,
} from "./types.js";

export {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_META,
  type InterpolationValues,
  type Locale,
  type LocaleMeta,
  type MessageKey,
};

export const STORAGE_KEY = "mw-obs-locale";

const CATALOGUES: Readonly<Record<Locale, Record<MessageKey, string>>> = {
  en,
  id,
};

export type TranslateFn = (key: MessageKey, values?: InterpolationValues) => string;

function interpolate(template: string, values?: InterpolationValues): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, token: string) =>
    token in values ? String(values[token]) : match
  );
}

/** Pure translate: usable outside React (tests, non-component helpers). */
export function translate(locale: Locale, key: MessageKey, values?: InterpolationValues): string {
  const catalogue = CATALOGUES[locale] ?? CATALOGUES[DEFAULT_LOCALE];
  const template = catalogue[key] ?? en[key] ?? key;
  return interpolate(template, values);
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface DocumentLike {
  documentElement?: { lang?: string };
}

function getStorage(): StorageLike | undefined {
  return (globalThis as typeof globalThis & { localStorage?: StorageLike }).localStorage;
}

function getDocument(): DocumentLike | undefined {
  return (globalThis as typeof globalThis & { document?: DocumentLike }).document;
}

export function readStoredLocale(): Locale | null {
  try {
    const raw = getStorage()?.getItem(STORAGE_KEY) ?? null;
    return isLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function persistLocale(locale: Locale): void {
  try {
    getStorage()?.setItem(STORAGE_KEY, locale);
  } catch {
    // storage may be unavailable (private mode) — in-memory state still applies
  }
}

export function detectLocale(): Locale {
  const stored = readStoredLocale();
  if (stored) return stored;
  try {
    const nav = (globalThis as typeof globalThis & {
      navigator?: { languages?: readonly string[]; language?: string };
    }).navigator;
    const langs = nav ? nav.languages ?? (nav.language ? [nav.language] : []) : [];
    for (const tag of langs) {
      const base = tag?.toLowerCase().split("-")[0];
      if (isLocale(base)) return base;
    }
  } catch {
    // ignore — fall through to default
  }
  return DEFAULT_LOCALE;
}

export function applyDocumentLocale(locale: Locale): void {
  try {
    const doc = getDocument();
    if (doc?.documentElement) {
      doc.documentElement.lang = LOCALE_META[locale].intl;
    }
  } catch {
    // ignore
  }
}

// Non-React modules (action factories, async callbacks) cannot call hooks.
// The provider publishes its current translator here; actions call `tr()` at
// invocation time so they always use the locale that is active on screen.
let actionTranslator: TranslateFn = (key, values) => translate(DEFAULT_LOCALE, key, values);

export function setActionTranslator(translator: TranslateFn): void {
  actionTranslator = translator;
}

export function tr(key: MessageKey, values?: InterpolationValues): string {
  return actionTranslator(key, values);
}
