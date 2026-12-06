/**
 * T28d — WhatsApp Operator Alert Adapter (Baileys).
 *
 * Implements `OperatorAlertSink` from telemetry.adapter.ts using
 * @whiskeysockets/baileys. Supports pairing-code login (no QR scanning
 * in headless environments) and multi-file auth state persistence.
 *
 * Baileys is imported dynamically so the core stays Baileys-free when
 * this adapter is never used.
 */

import { mkdir } from "node:fs/promises";

import { redactCommandSecrets } from "../core/redaction.js";
import { defaultWhatsAppAuthDir } from "../sync/config.js";
import type { PlanLifecycleEvent, OperatorAlertSink } from "./telemetry.adapter.js";

export const DEFAULT_AUTH_DIR = defaultWhatsAppAuthDir();

export interface WhatsAppConfig {
  /** Directory for Baileys multi-file auth state. */
  authDir?: string;
  /** International-format phone number for pairing-code login, e.g. "628123456789". */
  phoneNumber?: string;
  /** Recipient JID, e.g. "628123456789@s.whatsapp.net". */
  targetJid?: string;
  /** Reconnect on unexpected close. Default true. */
  autoReconnect?: boolean;
  /** Print QR to terminal instead of requesting a pairing code. Default false. */
  printQrInTerminal?: boolean;
}

type BaileysSocket = Awaited<ReturnType<typeof import("@whiskeysockets/baileys").makeWASocket>>;

let socket: BaileysSocket | null = null;
let connecting: Promise<BaileysSocket | null> | null = null;
const messageQueue: Array<{ jid: string; text: string }> = [];

async function getSocket(config: Required<WhatsAppConfig>): Promise<BaileysSocket | null> {
  if (socket) return socket;
  if (connecting) return connecting;

  connecting = (async () => {
    try {
      const { makeWASocket, useMultiFileAuthState, DisconnectReason } =
        await import("@whiskeysockets/baileys");

      await mkdir(config.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(config.authDir);

      const silentLogger = {
        level: "silent" as const,
        child: () => silentLogger,
        fatal: () => {},
        error: () => {},
        warn: () => {},
        info: () => {},
        debug: () => {},
        trace: () => {},
      };

      const sock = makeWASocket({
        auth: { creds: state.creds, keys: state.keys },
        printQRInTerminal: config.printQrInTerminal,
        logger: silentLogger,
      } as Parameters<typeof makeWASocket>[0]);
      socket = sock;

      sock.ev.on("creds.update", saveCreds);

      sock.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && config.phoneNumber && !config.printQrInTerminal) {
          try {
            const code = await sock.requestPairingCode(config.phoneNumber);
            process.stdout.write(`\nWhatsApp pairing code: ${code}\n`);
            process.stdout.write("Enter it in WhatsApp > Linked Devices > Link a Device\n\n");
          } catch (e) {
            process.stderr.write(`Pairing code failed: ${(e as Error).message}\n`);
          }
        }

        if (connection === "open") {
          process.stdout.write("WhatsApp connected\n");
          while (messageQueue.length > 0) {
            const msg = messageQueue.shift()!;
            try {
              await sock.sendMessage(msg.jid, { text: msg.text });
            } catch {
              /* drop on individual failure */
            }
          }
        }

        if (connection === "close") {
          const loggedOut = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
            ?.statusCode === DisconnectReason.loggedOut;
          if (loggedOut) {
            process.stderr.write(
              `\nWhatsApp logged out. Delete ${config.authDir} to pair again.\n\n`,
            );
            socket = null;
          } else if (config.autoReconnect) {
            socket = null;
            connecting = null;
            setTimeout(() => void getSocket(config), 1000);
          }
        }
      });

      return sock;
    } catch (e) {
      connecting = null;
      throw e;
    } finally {
      connecting = null;
    }
  })();

  return connecting;
}

/**
 * Create a WhatsApp `OperatorAlertSink`.
 *
 * Requires `phoneNumber` (for pairing-code login) and `targetJid` (recipient).
 * Returns null when either is missing, so callers can fall back to a null sink.
 */
export async function createWhatsAppAlertSink(
  config: WhatsAppConfig = {},
): Promise<OperatorAlertSink | null> {
  const full: Required<WhatsAppConfig> = {
    authDir: config.authDir ?? defaultWhatsAppAuthDir(),
    phoneNumber: config.phoneNumber ?? "",
    targetJid: config.targetJid ?? "",
    autoReconnect: config.autoReconnect ?? true,
    printQrInTerminal: config.printQrInTerminal ?? false,
  };

  if (!full.phoneNumber || !full.targetJid) {
    process.stderr.write(
      "WhatsApp alert sink needs phoneNumber and targetJid (e.g. 628xxxxxxxxxx@s.whatsapp.net)\n",
    );
    return null;
  }

  await getSocket(full);

  return async (_event: PlanLifecycleEvent, message: string): Promise<void> => {
    const safeText = redactCommandSecrets(message);
    const sock = socket;
    if (!sock) {
      messageQueue.push({ jid: full.targetJid, text: safeText });
      return;
    }
    try {
      await sock.sendMessage(full.targetJid, { text: safeText });
    } catch (e) {
      messageQueue.push({ jid: full.targetJid, text: safeText });
      process.stderr.write(`WhatsApp send failed: ${(e as Error).message}\n`);
      throw e;
    }
  };
}

/**
 * Fire-and-forget variant for call sites that cannot await connection setup.
 * Messages sent before the socket opens are queued and flushed on connect.
 */
export function createWhatsAppAlertSinkSync(config: WhatsAppConfig = {}): OperatorAlertSink | null {
  const full: Required<WhatsAppConfig> = {
    authDir: config.authDir ?? defaultWhatsAppAuthDir(),
    phoneNumber: config.phoneNumber ?? "",
    targetJid: config.targetJid ?? "",
    autoReconnect: config.autoReconnect ?? true,
    printQrInTerminal: config.printQrInTerminal ?? false,
  };

  if (!full.phoneNumber || !full.targetJid) return null;

  void getSocket(full).catch((e: Error) => {
    process.stderr.write(`WhatsApp connect failed: ${e.message}\n`);
  });

  return async (_event: PlanLifecycleEvent, message: string): Promise<void> => {
    const safeText = redactCommandSecrets(message);
    if (!socket) {
      messageQueue.push({ jid: full.targetJid, text: safeText });
      return;
    }
    try {
      await socket.sendMessage(full.targetJid, { text: safeText });
    } catch (e) {
      messageQueue.push({ jid: full.targetJid, text: safeText });
      process.stderr.write(`WhatsApp send failed: ${(e as Error).message}\n`);
      throw e;
    }
  };
}
