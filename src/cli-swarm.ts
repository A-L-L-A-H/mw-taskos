/**
 * CLI router for `plan-taskos swarm <subcommand>` — universal multi-agent swarm engine.
 */

import type { BrainStorageDriver } from "./brain/storage.js";
import { discoverPlans } from "./core/loader.js";
import { detectAvailableSwarmRuntimes } from "./swarm/runtime-spawner.js";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  readSwarmBoard,
  switchSwarmModel,
  upsertSwarmThread,
  waitSwarmBoard,
  type SwarmRole,
} from "./swarm/swarm-engine.js";

export interface SwarmCliArgs {
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

function writeOut(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

export async function cmdSwarm(
  repoRoot: string,
  args: SwarmCliArgs,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const sub = args.positional[0] ?? "status";
  const swarmId = (args.flags.swarm as string | undefined) ?? "default";
  const planId = args.flags.plan as string | undefined;

  if (sub === "init" || sub === "title") {
    const title = args.positional.slice(1).join(" ").trim() || (args.flags.title as string | undefined);
    if (!title) throw new Error("swarm title requires a title string");
    const session = await initOrTitleSwarm(store, repoRoot, {
      swarmId,
      title,
      planId,
      coordinatorRuntime: (args.flags.runtime as string | undefined) ?? "universal",
    });
    const label = `swarm [${session.swarm_id}] "${session.title}" (plan=${session.plan_id || "none"})`;
    writeOut(json ? session : label, json);
    return;
  }

  if (sub === "add") {
    const baseName = args.positional[1];
    if (!baseName) throw new Error("swarm add requires <name>");
    const runtime = (args.flags.runtime as string | undefined) ?? "auto";
    const role = ((args.flags.role as string | undefined) ?? "worker") as SwarmRole;
    const workspaceMode = ((args.flags.workspace as string | undefined) ?? "inherit") as "inherit" | "worktree";
    const brief = args.flags.brief as string | undefined;
    const model = args.flags.model as string | undefined;
    const modelTier = args.flags.tier as string | undefined;
    const doSpawn = args.flags.spawn === true;
    const taskList = typeof args.flags.tasks === "string"
      ? args.flags.tasks.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    const nCopies = args.flags.n ? Math.max(1, Number(args.flags.n)) : 1;

    const results = [];
    if (taskList.length > 0) {
      for (let i = 0; i < taskList.length; i++) {
        results.push(
          await addSwarmWorker(store, repoRoot, {
            name: `${baseName}-${i + 1}`,
            swarmId,
            planId,
            taskCode: taskList[i],
            role,
            runtime,
            model,
            modelTier,
            workspaceMode,
            brief,
            spawn: doSpawn,
          })
        );
      }
    } else if (nCopies > 1) {
      for (let i = 1; i <= nCopies; i++) {
        results.push(
          await addSwarmWorker(store, repoRoot, {
            name: `${baseName}-${i}`,
            swarmId,
            planId,
            role,
            runtime,
            model,
            modelTier,
            workspaceMode,
            brief,
            spawn: doSpawn,
          })
        );
      }
    } else {
      results.push(
        await addSwarmWorker(store, repoRoot, {
          name: baseName,
          swarmId,
          planId,
          taskCode: args.flags.task as string | undefined,
          role,
          runtime,
          model,
          modelTier,
          workspaceMode,
          brief,
          spawn: doSpawn,
        })
      );
    }
    const summary = results
      .map((r) => {
        const task = r.member.task_code || "-";
        return `added @${r.member.name} [${r.member.runtime}] brief=#${r.briefSeq} task=${task}`;
      });
    writeOut(json ? results : summary.join("\n"), json);
    return;
  }

  if (sub === "post") {
    const agent = (args.flags.agent as string | undefined) ?? "coordinator";
    const text = args.positional.slice(1).join(" ").trim() || (args.flags.text as string | undefined);
    if (!text) throw new Error("swarm post requires message text");
    const msg = postSwarmMessage(store, repoRoot, {
      swarmId,
      agent,
      text,
      taskCode: args.flags.task as string | undefined,
    });
    writeOut(json ? msg : `#${msg.seq} [${msg.agent}] ${msg.text}`, json);
    return;
  }

  if (sub === "read") {
    if (args.flags.status === true) {
      const snap = getSwarmSnapshot(store, swarmId);
      writeOut(snap, json);
      return;
    }
    const seqs = typeof args.flags.seqs === "string"
      ? args.flags.seqs.split(",").map((n) => Number(n.trim())).filter(Number.isFinite)
      : undefined;
    const res = readSwarmBoard(store, {
      swarmId,
      since: args.flags.since !== undefined ? Number(args.flags.since) : undefined,
      seqs,
      limit: args.flags.limit ? Number(args.flags.limit) : undefined,
      readerAgent: args.flags.agent as string | undefined,
    });
    const messages = res.messages
      .map((m) => `#${m.seq} [${m.agent}] (${m.kind}) ${m.text}`)
      .join("\n") || `(no messages; head=${res.head})`;
    writeOut(json ? res : messages, json);
    return;
  }

  if (sub === "wait") {
    const agent = (args.flags.agent as string | undefined) ?? args.positional[1];
    if (!agent) throw new Error("swarm wait requires --agent <name>");
    const res = await waitSwarmBoard(store, {
      swarmId,
      agent,
      since: args.flags.since !== undefined ? Number(args.flags.since) : 0,
      mentionsOnly: args.flags["all-messages"] !== true,
      timeoutSec: args.flags.timeout ? Number(args.flags.timeout) : 30,
    });
    writeOut(res, json);
    return;
  }

  if (sub === "model") {
    const name = args.positional[1];
    const model = args.flags.model as string | undefined;
    if (!name || !model) throw new Error("swarm model requires <name> --model <id>");
    const member = switchSwarmModel(store, repoRoot, {
      name,
      model,
      reason: args.flags.reason as string | undefined,
      swarmId,
    });
    writeOut(json ? member : `@${member.name} switched to ${member.model}`, json);
    return;
  }

  if (sub === "thread") {
    const id = (args.flags.id as string | undefined) ?? args.positional[1];
    const title = args.flags.title as string | undefined;
    if (!id || !title) throw new Error("swarm thread requires --id <id> --title <t>");
    const members = typeof args.flags.members === "string"
      ? args.flags.members.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    const row = upsertSwarmThread(store, repoRoot, {
      id,
      title,
      goal: (args.flags.goal as string | undefined) ?? "",
      members,
      swarmId,
    });
    writeOut(row, json);
    return;
  }

  if (sub === "monitor") {
    const stallMinutes = args.flags["stall-minutes"] ? Number(args.flags["stall-minutes"]) : 15;
    const res = monitorSwarmStalls(store, repoRoot, { swarmId, stallMinutes });
    writeOut(res, json);
    return;
  }

  if (sub === "kill") {
    const name = args.positional[1];
    if (!name) throw new Error("swarm kill requires <name>");
    const res = await killSwarmMember(store, repoRoot, { name });
    writeOut(res, json);
    return;
  }

  if (sub === "runtimes") {
    const detected = detectAvailableSwarmRuntimes(repoRoot);
    const plans = await discoverPlans(repoRoot);
    const planIds = plans.map(
      (p: { readonly manifest: { readonly plan_id: string } }) => p.manifest.plan_id
    );
    writeOut({ detected, plans: planIds }, json);
    return;
  }

  const snap = getSwarmSnapshot(store, swarmId);
  if (json) {
    writeOut(snap, true);
    return;
  }
  const id = snap.session?.swarm_id ?? swarmId;
  const title = snap.session?.title ?? "(uninitialized)";
  const header = `swarm=${id} | title="${title}" | head=#${snap.head}`;
  const lines = [
    header,
    ...snap.members.map((m) => {
      const task = m.task_code || "-";
      return `  @${m.name.padEnd(16)} ${m.state.padEnd(8)} [${m.runtime}]` +
        ` task=${task} read=#${m.last_read_seq} post=#${m.last_post_seq}`;
    }),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}
