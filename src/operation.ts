import { apply, type Result } from "./apply.js";
import { reason } from "./config.js";
import type { Direction } from "./merge.js";
import { preview } from "./plan.js";
import { snapshot, type Environment } from "./snapshot.js";
import { pathOf } from "./units.js";
import { setting } from "./graph.js";
import { validate, type Finding } from "./validation.js";

export type Command = { op: "validate" } | { op: Direction; force?: boolean };
export interface Outcome {
  status: "ok" | "invalid" | "blocked" | "conflict" | "partial" | "failed";
  checked?: number;
  findings?: Finding[];
  conflicts?: { profiles: string[]; item: string | string[] }[];
  missing?: { profile: string; extensions: string[] }[];
  results?: Result[];
  warnings?: string[];
  message?: string;
}

export async function operate(env: Environment, command: Command): Promise<Outcome> {
  try {
    if (command.op === "validate") {
      const { checked, findings } = await validate(env, env.buffer);
      return {
        status: findings.some((f) => f.category === "error")
          ? "invalid"
          : findings.some((f) => f.category === "blocker")
            ? "blocked"
            : "ok",
        checked,
        findings,
      };
    }
    const snap = await snapshot(env);
    const batch = preview(snap, { mode: command.op, force: command.force ?? false });
    const common = { checked: snap.items.size, warnings: batch.warnings };
    if (batch.errors.size) {
      const { findings } = await validate(env, env.buffer);
      return {
        ...common,
        status: findings.some((f) => f.category === "error") ? "invalid" : "blocked",
        findings,
        message: [...batch.errors]
          .map(([id, m]) => snap.items.get(id)!.p.name + " · " + m)
          .join("\n"),
      };
    }
    if (batch.pending)
      return {
        ...common,
        status: "conflict",
        conflicts: batch.conflicts.map((c) => ({
          profiles: c.path.map((id) => snap.items.get(id)!.p.name),
          item: setting(c.key) ? pathOf(c.key) : c.key,
        })),
      };
    const results = batch.plans.length ? await apply(snap, batch) : [];
    const missing = batch.plans
      .filter((p) => p.ops.missing.length)
      .map((p) => ({ profile: p.item.p.name, extensions: p.ops.missing }));
    const status = results.every((r) => r.ok)
      ? "ok"
      : results.some((r) => r.ok)
        ? "partial"
        : "failed";
    return { ...common, status, results, missing };
  } catch (error) {
    // A failure to read Default or the registry can precede graph creation.
    if (command.op !== "validate") {
      const report = await validate(env, env.buffer).catch(() => undefined);
      if (report?.findings.some((f) => f.category === "error"))
        return { status: "invalid", checked: report.checked, findings: report.findings };
    }
    return {
      status: "failed",
      message:
        error instanceof SyntaxError ? "Cannot parse local profile metadata." : reason(error),
    };
  }
}
