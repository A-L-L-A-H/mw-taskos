/**
 * CLI — `notify` command: send a WhatsApp message via the Baileys adapter.
 *
 * Usage:
 *   plan-taskos notify --phone <628...> --to <628...@s.whatsapp.net> --message "text"
 *   plan-taskos notify --message "text"            (phone/to from env)
 *
 * Env defaults:
 *   TASKOS_WHATSAPP_PHONE, TASKOS_WHATSAPP_TO
 */

import { createWhatsAppAlertSink } from "./adapters/whatsapp.adapter.js";

interface NotifyArgs {
  readonly flags: Readonly<Record<string, string | boolean>>;
  readonly positional: readonly string[];
  readonly json: boolean;
}

export async function cmdNotify(args: NotifyArgs): Promise<void> {
  const phone = (args.flags.phone as string | undefined) ?? process.env.TASKOS_WHATSAPP_PHONE ?? "";
  const to = (args.flags.to as string | undefined) ?? process.env.TASKOS_WHATSAPP_TO ?? "";
  const message =
    (args.flags.message as string | undefined) ??
    (args.flags.text as string | undefined) ??
    args.positional.join(" ");

  if (!message) {
    process.stderr.write("error: --message <text> is required\n");
    process.exit(1);
  }

  if (!phone || !to) {
    process.stderr.write(
      "error: --phone and --to are required (or set TASKOS_WHATSAPP_PHONE and TASKOS_WHATSAPP_TO)\n",
    );
    process.exit(1);
  }

  const sink = await createWhatsAppAlertSink({ phoneNumber: phone, targetJid: to });
  if (!sink) {
    process.stderr.write("error: WhatsApp sink could not be created\n");
    process.exit(1);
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

  // Give the socket a moment to flush before exiting.
  await new Promise((resolve) => setTimeout(resolve, 1500));

  if (args.json) {
    process.stdout.write(`${JSON.stringify({ sent: true, to, message }, null, 2)}\n`);
  } else {
    process.stdout.write(`sent to ${to}\n`);
  }
  process.exit(0);
}
