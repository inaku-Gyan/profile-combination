import { apply, preflight, skippedResults, type Result } from "./apply.js";
import { reason } from "./config.js";

import { prepare, preview, describe } from "./plan.js";
import { snapshot, type Environment } from "./snapshot.js";
import { pathOf } from "./units.js";
import { setting } from "./graph.js";
import { validate, type Finding } from "./validation.js";

export type Command =
  | { op: "validate" }
  | { op: "import"; force?: boolean }
  | { op: "apply"; preview?: boolean; planId?: string };
export interface Outcome {
  status: "ok" | "invalid" | "blocked" | "conflict" | "partial" | "failed";
  checked?: number;
  findings?: Finding[];
  conflicts?: { profiles: string[]; item: string | string[] }[];
  planId?: string;
  plans?: ReturnType<typeof describe>[];
  globalExtensions?: string[];
  code?: "stalePlan" | "importReviewRequired";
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
    const batch =
      command.op === "apply"
        ? await prepare(snap)
        : preview(snap, { mode: "import", force: command.force ?? false });
    const common = { checked: snap.items.size, warnings: batch.warnings };
    if (command.op === "apply" && command.planId && command.planId !== batch.planId)
      return {
        ...common,
        status: "blocked",
        code: "stalePlan",
        message: "The plan changed. Preview again before applying.",
      };
    if (batch.errors.size) {
      const { findings } = await validate(env, env.buffer);
      return {
        ...common,
        status:
          batch.invalidDependencies.size || findings.some((f) => f.category === "error")
            ? "invalid"
            : "blocked",
        findings,
        message: [...batch.errors]
          .map(([id, m]) => snap.items.get(id)!.p.name + " · " + m)
          .join("\n"),
      };
    }
    if (command.op === "import") {
      const legacy = batch.plans.filter((p) => p.item.stateIssue?.kind === "legacy");
      if (legacy.length)
        return {
          ...common,
          status: "blocked",
          code: "importReviewRequired",
          message:
            "Review the first import in Manage Profiles for " +
            legacy.map((p) => p.item.p.name).join(", ") +
            ". Older sync state cannot identify local edits.",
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
    const skipped = skippedResults(batch);
    const allSkipped = !!skipped.length && skipped.length === batch.plans.length;
    const status = allSkipped ? "blocked" : skipped.length ? "partial" : "ok";
    if (command.op === "apply" && command.preview) {
      await preflight(snap, batch);
      return {
        ...common,
        status,
        planId: batch.planId!,
        globalExtensions: [...snap.globalExtensions].sort(),
        plans: batch.plans.map((p) => describe(p, snap.globalExtensions)),
      };
    }
    if (allSkipped) return { ...common, status, results: skipped };
    const results = batch.plans.length ? await apply(snap, batch) : [];
    const failed = results.some((r) => r.status === "failed");
    return {
      ...common,
      status: failed ? (results.some((r) => r.ok) ? "partial" : "failed") : status,
      results,
    };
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
