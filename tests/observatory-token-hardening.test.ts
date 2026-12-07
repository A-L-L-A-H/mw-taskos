import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import {
  hasValidTaskOsToken,
  isMutatingMethod,
  TASKOS_TOKEN_HEADER,
} from "../src/server/observatory-http.js";
import { serveBindingGuard } from "../src/cli-commands-serve.js";

function fakeRequest(headers: Record<string, string | undefined>): IncomingMessage {
  return { headers } as unknown as IncomingMessage;
}

describe("serve binding guard (T2.2 transport security)", () => {
  it("always allows loopback hosts", () => {
    for (const host of ["127.0.0.1", "localhost", "::1", "[::1]", "127.0.0.5"]) {
      expect(serveBindingGuard(host, {})).toEqual({ ok: true });
      expect(serveBindingGuard(host.toUpperCase(), {})).toEqual({ ok: true });
    }
  });

  it("refuses non-loopback binding without an explicit opt-in", () => {
    const result = serveBindingGuard("0.0.0.0", {});
    expect(result.ok).toBe(false);
    expect(result.code).toBe("NON_LOOPBACK_BIND_FORBIDDEN");
    expect(result.message).toContain("--allow-external");
    expect(result.message).toContain("--insecure-host");
  });

  it("refuses non-loopback binding with --allow-external but no transport security", () => {
    for (const flag of ["allow-external", "allow-remote"]) {
      const result = serveBindingGuard("192.168.1.10", { [flag]: true });
      expect(result.ok).toBe(false);
      expect(result.code).toBe("NON_LOOPBACK_REQUIRES_TRANSPORT_SECURITY");
      expect(result.message).toContain("--behind-tls");
      expect(result.message).toContain("--insecure-host");
    }
  });

  it("allows non-loopback binding behind a TLS-terminating proxy", () => {
    const result = serveBindingGuard("192.168.1.10", {
      "allow-external": true,
      "behind-tls": true,
    });
    expect(result.ok).toBe(true);
    expect(result.warning).toContain("X-TaskOS-Token");
    expect(result.warning).not.toContain("plaintext");
  });

  it("allows deliberate plaintext binding only through --insecure-host", () => {
    const result = serveBindingGuard("0.0.0.0", { "insecure-host": true });
    expect(result.ok).toBe(true);
    expect(result.warning).toContain("plaintext");
    expect(result.warning).toContain("X-TaskOS-Token");
  });
});

describe("mutating method classification", () => {
  it("flags every mutating verb case-insensitively", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post", "delete"]) {
      expect(isMutatingMethod(method)).toBe(true);
    }
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(isMutatingMethod(method)).toBe(false);
    }
  });
});

describe("X-TaskOS-Token validation", () => {
  const token = "a".repeat(64);

  it("accepts the exact token from the header", () => {
    expect(hasValidTaskOsToken(fakeRequest({ [TASKOS_TOKEN_HEADER]: token }), token)).toBe(true);
    expect(
      hasValidTaskOsToken(fakeRequest({ [TASKOS_TOKEN_HEADER]: `  ${token}  ` }), token),
    ).toBe(true);
  });

  it("rejects a missing, empty, wrong-length, or wrong-value token", () => {
    expect(hasValidTaskOsToken(fakeRequest({}), token)).toBe(false);
    expect(hasValidTaskOsToken(fakeRequest({ [TASKOS_TOKEN_HEADER]: "" }), token)).toBe(false);
    expect(hasValidTaskOsToken(fakeRequest({ [TASKOS_TOKEN_HEADER]: "deadbeef" }), token)).toBe(
      false,
    );
    expect(
      hasValidTaskOsToken(fakeRequest({ [TASKOS_TOKEN_HEADER]: "b".repeat(64) }), token),
    ).toBe(false);
  });

  it("ignores array-valued headers that do not match", () => {
    const req = { headers: { [TASKOS_TOKEN_HEADER]: ["deadbeef"] } } as unknown as IncomingMessage;
    expect(hasValidTaskOsToken(req, token)).toBe(false);
  });
});
