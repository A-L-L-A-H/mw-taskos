import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & {
  readonly size?: number;
};

/**
 * Primary Brand Emblem: Cyan boundary frame ("Dalam Garis"), diagonal yellow
 * crayon nib, magenta collar, and 4-point proof star.
 */
export function CrayonMark({ size = 20, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="3" stroke="#00f0ff" />
      <path d="M7 16.5L14.8 8.7L17.3 11.2L9.5 19H7V16.5Z" fill="#ffe600" stroke="#040509" strokeWidth={1.6} />
      <path d="M13.5 10L16 12.5" stroke="#ff2a85" strokeWidth={1.8} />
      <path d="M17.8 5.2L18.4 6.6L19.8 7.2L18.4 7.8L17.8 9.2L17.2 7.8L15.8 7.2L17.2 6.6Z" fill="#ffe600" stroke="none" />
    </svg>
  );
}

/** Monochrome single-ink variant for print headers, stamps & high-contrast outlines. */
export function CrayonMarkMono({ size = 20, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="3" />
      <path d="M7 16.5L14.8 8.7L17.3 11.2L9.5 19H7V16.5Z" />
      <path d="M13.5 10L16 12.5" />
    </svg>
  );
}

/** Compact high-legibility 14-16px mark for narrow utility pills & tabs. */
export function CrayonCompactMark({ size = 14, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke="#00f0ff" />
      <path d="M4.5 11.5L10.2 5.8L11.8 7.4L6.1 13.1H4.5V11.5Z" fill="#ffe600" stroke="#040509" strokeWidth={1.2} />
    </svg>
  );
}

export function CrayonNibIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <path d="M4 20h4.5L19.5 9 15 4.5 4 15.5V20Z" />
      <path d="M12.5 7L17 11.5" />
    </svg>
  );
}

export function StarStampIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 6.5l1.6 3.5 3.8.5-2.8 2.6.7 3.8L12 15l-3.3 1.9.7-3.8-2.8-2.6 3.8-.5L12 6.5Z" />
    </svg>
  );
}

export function BoundaryRuleIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <rect x="4" y="4" width="16" height="16" strokeDasharray="3 2" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

export function SketchbookIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <rect x="5" y="3" width="15" height="18" rx="1.5" />
      <path d="M3 7h3M3 12h3M3 17h3" />
      <path d="M9.5 9h7M9.5 13h5" />
    </svg>
  );
}

export function ChalkboardIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <rect x="3" y="4" width="18" height="13" rx="1" />
      <path d="M7 20l2-3M17 20l-2-3M8 10h8" />
    </svg>
  );
}

export function RadarCrayonIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12l5.5-5.5" />
    </svg>
  );
}
