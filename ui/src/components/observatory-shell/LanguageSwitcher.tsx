import { useId } from "react";
import { useI18n } from "../../i18n";
import { LOCALES, LOCALE_META, type Locale } from "../../i18n/types";

/**
 * Compact locale selector. Uses a native <select> so it inherits the shell's
 * select styling and stays keyboard- and screen-reader-friendly.
 */
export function LanguageSwitcher({
  className = "obs-select",
  showLabel = true,
}: {
  readonly className?: string;
  readonly showLabel?: boolean;
}) {
  const { locale, setLocale, t } = useI18n();
  // The switcher appears in both the header and Settings; a stable per-instance
  // id keeps the <label> association valid when both are mounted at once.
  const selectId = useId();
  return (
    <span className="obs-lang-switcher">
      {showLabel && (
        <label htmlFor={selectId} className="obs-mono obs-lang-label">
          {t("header.language")}
        </label>
      )}
      <select
        id={selectId}
        aria-label={t("header.language")}
        className={className}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
      >
        {LOCALES.map((code) => (
          <option key={code} value={code}>
            {LOCALE_META[code].native}
          </option>
        ))}
      </select>
    </span>
  );
}
