import { createHash } from "node:crypto";

const REDACTION_MASK = "[REDACTED]";

interface RedactionRule {
  pattern: RegExp;
  replacement: string;
}

const BUILTIN_REDACTION_RULES: readonly RedactionRule[] = [
  { pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: `Bearer ${REDACTION_MASK}` },
  { pattern: /\bsk-[A-Za-z0-9_-]{8,}\b/g, replacement: REDACTION_MASK },
  { pattern: /\bghp_[A-Za-z0-9]{20,}\b/g, replacement: REDACTION_MASK },
  { pattern: /\bgho_[A-Za-z0-9]{20,}\b/g, replacement: REDACTION_MASK },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: REDACTION_MASK },
  {
    pattern: /\b(?:postgres|postgresql):\/\/[^\s/:@]+:[^\s/@]+@[^\s]+/g,
    replacement: REDACTION_MASK,
  },
  {
    pattern: /\b(MW_SETUP_TOKEN|JWT_SECRET|PASSWORD|SECRET)\s*[=:]\s*[^\s"',;]+/gi,
    replacement: `$1=${REDACTION_MASK}`,
  },
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: `-----BEGIN PRIVATE KEY-----\n${REDACTION_MASK}\n-----END PRIVATE KEY-----`,
  },
];

export interface RedactionResult {
  text: string;
  redacted: boolean;
}

/**
 * Scrub known secret shapes (and any caller-supplied `knownSecrets`) from
 * arbitrary tool output. Never emit unredacted secrets downstream.
 */
export function redactSensitiveText(input: string, knownSecrets?: readonly string[]): RedactionResult {
  let text = input;
  let redacted = false;
  for (const rule of BUILTIN_REDACTION_RULES) {
    const next = text.replace(rule.pattern, rule.replacement);
    if (next !== text) {
      redacted = true;
      text = next;
    }
  }
  if (knownSecrets) {
    for (const secret of knownSecrets) {
      if (!secret) {
        continue;
      }
      if (text.includes(secret)) {
        redacted = true;
        text = text.split(secret).join(REDACTION_MASK);
      }
    }
  }
  return { text, redacted };
}

/**
 * Extra rules for command lines / argv / alert text. Applied on top of the
 * builtin rules by `redactCommandSecrets`.
 */
const COMMAND_REDACTION_RULES: readonly RedactionRule[] = [
  // `--api-key=...`, `--token "..."`, `--password foo` (value glued by `=` or separated by whitespace).
  {
    pattern:
      /(--?(?:api[-_]?key|access[-_]?token|auth[-_]?token|token|password|passwd|secret|client[-_]?secret)(?:=|\s+))("[^"]*"|'[^']*'|[^\s"']+)/gi,
    replacement: `$1${REDACTION_MASK}`,
  },
  // Slack / Stripe-style provider tokens.
  { pattern: /\bxox[abeprs]-[A-Za-z0-9-]{8,}/g, replacement: REDACTION_MASK },
  { pattern: /\bghs_[A-Za-z0-9]{20,}\b/g, replacement: REDACTION_MASK },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: REDACTION_MASK },
  { pattern: /\bAuthorization:\s*Basic\s+[A-Za-z0-9+/=]+/gi, replacement: `Authorization: Basic ${REDACTION_MASK}` },
  // Generic `FOO_KEY=bar`, `TOKEN=bar`, `DB_PASSWORD=bar`, `CLIENT_SECRET: bar`.
  {
    pattern:
      /\b([A-Za-z0-9_.-]*(?:KEY|TOKEN|PASSWORD|PASSWD|SECRET))\s*[=:]\s*("[^"]*"|'[^']*'|(?!\[REDACTED\])[^\s"',;]+)/gi,
    replacement: `$1=${REDACTION_MASK}`,
  },
  // URL credentials `scheme://user:pass@host` (any scheme).
  {
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi,
    replacement: `$1${REDACTION_MASK}@`,
  },
];

/**
 * Scrub secrets from a command line / alert text before it is displayed in the
 * Observatory UI, sent as a WhatsApp/webhook alert, or posted as ORM telemetry.
 * Idempotent: redacting already-redacted text is a no-op.
 */
export function redactCommandSecrets(text: string, knownSecrets?: readonly string[]): string {
  if (!text) return text;
  let out = redactSensitiveText(text, knownSecrets).text;
  for (const rule of COMMAND_REDACTION_RULES) {
    out = out.replace(rule.pattern, rule.replacement);
  }
  return out;
}

const SECRET_FLAG_PATTERN =
  /^--?(?:api[-_]?key|access[-_]?token|auth[-_]?token|token|password|passwd|secret|client[-_]?secret)$/i;

/**
 * Redact an argv array element-wise. A bare secret flag (`--api-key`) masks the
 * following element, and every element is also scrubbed for inline secrets.
 */
export function redactArgv(argv: readonly string[], knownSecrets?: readonly string[]): string[] {
  const out: string[] = [];
  let maskNext = false;
  for (const arg of argv) {
    if (maskNext) {
      out.push(REDACTION_MASK);
      maskNext = false;
      continue;
    }
    if (SECRET_FLAG_PATTERN.test(arg)) {
      maskNext = true;
      out.push(arg);
      continue;
    }
    out.push(redactCommandSecrets(arg, knownSecrets));
  }
  return out;
}

/** Hex SHA-256 of a UTF-8 string. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Deterministic JSON serializer: object keys sorted lexicographically at
 * every depth, no whitespace.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const body = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",");
  return `{${body}}`;
}
