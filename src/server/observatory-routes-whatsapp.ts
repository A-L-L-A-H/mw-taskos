/**
 * WhatsApp notification routes: read/write operator-alert config and send a test message.
 *
 * Endpoints:
 *   GET  /api/whatsapp/config    current config + readiness flags
 *   POST /api/whatsapp/config    merge a config patch and persist it
 *   POST /api/whatsapp/test-send send one test message to the configured recipient
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./observatory-http.js";
import { loadWhatsAppConfig, saveWhatsAppConfig } from "../sync/config.js";

/** A phone number is a plain international-format digit string, e.g. "628123456789". */
const PHONE_PATTERN = /^\d{8,15}$/;

/** A WhatsApp JID is `<digits>@s.whatsapp.net` for a person, `<digits>@g.us` for a group. */
const JID_PATTERN = /^\d{8,15}@(s\.whatsapp\.net|g\.us)$/;

export function handleGetWhatsAppConfig(res: ServerResponse): void {
  const config = loadWhatsAppConfig();
  sendJson(res, 200, { ok: true, config });
}

export async function handleSaveWhatsAppConfig(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const body = await readJsonBody(req);

  const patch: {
    enabled?: boolean;
    phoneNumber?: string;
    targetJid?: string;
    authDir?: string;
  } = {};

  if (typeof body.enabled === "boolean") {
    patch.enabled = body.enabled;
  }

  if (body.phoneNumber !== undefined) {
    const phoneNumber = typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
    if (phoneNumber && !PHONE_PATTERN.test(phoneNumber)) {
      sendJson(res, 400, {
        ok: false,
        error: "INVALID_PHONE_NUMBER",
        message: "Phone number must be 8-15 digits in international format, without + or spaces.",
      });
      return;
    }
    patch.phoneNumber = phoneNumber;
  }

  if (body.targetJid !== undefined) {
    const targetJid = typeof body.targetJid === "string" ? body.targetJid.trim() : "";
    if (targetJid && !JID_PATTERN.test(targetJid)) {
      sendJson(res, 400, {
        ok: false,
        error: "INVALID_TARGET_JID",
        message: "Recipient must look like 628123456789@s.whatsapp.net or 628123456789@g.us.",
      });
      return;
    }
    patch.targetJid = targetJid;
  }

  if (typeof body.authDir === "string" && body.authDir.trim()) {
    patch.authDir = body.authDir.trim();
  }

  const config = saveWhatsAppConfig(patch);
  sendJson(res, 200, { ok: true, config });
}

export async function handleWhatsAppTestSend(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const body = await readJsonBody(req);
  const message =
    typeof body.message === "string" && body.message.trim()
      ? body.message.trim()
      : "TaskOS test — notifikasi WhatsApp aktif.";

  const config = loadWhatsAppConfig();
  if (!config.configured) {
    sendJson(res, 400, {
      ok: false,
      error: "WHATSAPP_NOT_CONFIGURED",
      message: "Set a phone number and a recipient before sending a test message.",
    });
    return;
  }

  try {
    const { createWhatsAppAlertSink } = await import("../adapters/whatsapp.adapter.js");
    const sink = await createWhatsAppAlertSink({
      authDir: config.authDir,
      phoneNumber: config.phoneNumber,
      targetJid: config.targetJid,
    });
    if (!sink) {
      sendJson(res, 500, { ok: false, error: "WHATSAPP_SINK_UNAVAILABLE" });
      return;
    }
    await sink(
      {
        name: "task.blocked",
        severity: "info",
        planId: "manual",
        timestamp: new Date().toISOString(),
      },
      message,
    );
    sendJson(res, 200, { ok: true, sent: true, targetJid: config.targetJid });
  } catch (e) {
    sendJson(res, 502, {
      ok: false,
      error: "WHATSAPP_SEND_FAILED",
      message: (e as Error).message,
    });
  }
}
