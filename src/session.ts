import { apply, preflight, saveConfig, type Result } from "./apply.js";
import { check, object } from "./config.js";
import { type Selection } from "./merge.js";
import { preview, type Batch } from "./plan.js";
import { builtIn } from "./profiles.js";
import { fileOf, snapshot, type Environment, type Snapshot } from "./snapshot.js";
import { confirmation, display } from "./review.js";
export type { View } from "./review.js";
export interface Interaction {
  confirm: (title: string, detail: string, label?: string) => Promise<boolean>;
  open: (path: string, exists: boolean) => Promise<void>;
}

export class Session {
  private snap: Snapshot;
  private recovery = false;
  private restore = new Set<string>();
  private decisions = new Map<string, Map<string, Selection>>();
  private ignores = new Map<string, Set<string>>();
  private batch!: Batch;
  private invalidated = false;
  private results: Result[] = [];
  constructor(snap: Snapshot, recovery = false) {
    this.recovery = recovery;
    this.snap = snap;
    this.reset(snap);
  }
  static async start(env: Environment, recovery = false) {
    return new Session(await snapshot(env), recovery);
  }
  private reset(snap: Snapshot) {
    this.snap = snap;
    this.invalidated = false;
    this.restore.clear();
    this.decisions.clear();
    this.ignores.clear();
    this.recalculate();
  }
  private recalculate() {
    this.batch = preview(
      this.snap,
      this.recovery
        ? { restore: this.restore }
        : { decisions: this.decisions, ignores: this.ignores },
    );
    for (const plan of this.batch.plans) {
      const chosen = this.decisions.get(plan.item.p.id);
      if (!chosen) continue;
      for (const key of chosen.keys())
        if (
          !plan.rows.some((row) => row.key === key && row.signature === chosen.get(key)?.signature)
        )
          chosen.delete(key);
    }
  }
  view() {
    return display(this.snap, this.batch, this.restore, this.results, this.invalidated);
  }
  async handle(message: unknown, ui: Interaction): Promise<void> {
    check(object(message) && typeof message.action === "string", "Invalid request.");
    const { action, id } = message;
    const snap = this.snap;
    this.results = [];
    if (action === "refresh") {
      this.reset(await snapshot(snap.env));
      return;
    }
    if (action === "mode") {
      check(message.mode === "sync" || message.mode === "restore", "Unknown preview mode.");
      const fresh = await snapshot(snap.env);
      this.recovery = message.mode === "restore";
      this.reset(fresh);
      if (this.recovery && typeof id === "string") {
        check(fresh.items.has(id), "Unknown profile.");
        this.restore.add(id);
        this.recalculate();
      }
      return;
    }
    if (action === "apply") {
      const batch = this.batch;
      const view = this.view();
      check(
        view.canApply && (message.mode === undefined || message.mode === batch.mode),
        "Complete the preview before applying.",
      );
      try {
        await preflight(snap, batch);
        const recovery = batch.mode === "restore";
        if (
          await ui.confirm(
            recovery ? "Restore the selected profiles?" : "Apply all reviewed changes?",
            confirmation(batch, view),
            recovery ? "Restore selected profiles" : "Apply changes",
          )
        ) {
          check(this.batch === batch, "The preview changed. Review it again.");
          this.results = await apply(snap, batch);
          this.reset(await snapshot(snap.env));
        }
      } catch (error) {
        if (this.batch === batch) this.invalidated = true;
        throw error;
      }
      return;
    }
    check(typeof id === "string", "Invalid profile.");
    const item = snap.items.get(id);
    check(item, "Unknown profile.");
    if (action === "json") {
      const p = item.p.sharedSettings ? snap.items.get(builtIn)!.p : item.p;
      await ui.open(fileOf(p), p.text !== undefined);
      return;
    }
    if (action === "save" || action === "rebind") {
      if (
        action === "rebind" &&
        !(await ui.confirm(
          "Bind to the current local sources?",
          item.p.name + " will use the profiles currently matching its references.",
        ))
      )
        return;
      await saveConfig(snap, id, message.config, action === "rebind");
      this.reset(await snapshot(snap.env));
      this.results = [
        {
          ok: true,
          name: item.p.name,
          message: "Configuration saved. Preview sync to apply inheritance.",
        },
      ];
      return;
    }
    if (action === "restore") {
      check(this.recovery, "Open the restore preview first.");
      if (message.checked === true) this.restore.add(id);
      else this.restore.delete(id);
    } else if (action === "undoIgnore") {
      check(
        !this.recovery &&
          typeof message.key === "string" &&
          this.ignores.get(id)?.delete(message.key),
        "Unknown ignore decision.",
      );
    } else if (action === "choose") {
      const entry = this.batch.plans.find((p) => p.item.p.id === id);
      const row = entry?.rows.find((r) => r.key === message.key);
      check(row && !entry!.restore && !row.waitingFor, "Unknown decision.");
      const pick = message.choice;
      if (pick === "ignore") {
        check(!row.ignoreProblem, row.ignoreProblem ?? "Invalid ignore decision.");
        const additions = this.ignores.get(id) ?? new Set<string>();
        additions.add(row.key);
        this.ignores.set(id, additions);
        this.recalculate();
        return;
      }
      check(
        (pick === "inherit" && !row.protectLocal) ||
          (pick === "delete" && !row.preventRemove) ||
          (pick === "override" && (row.local !== undefined || row.restoreOwn)),
        "Invalid decision.",
      );
      const choices = this.decisions.get(id) ?? new Map<string, Selection>();
      choices.set(row.key, { choice: pick, signature: row.signature });
      this.decisions.set(id, choices);
    } else throw new Error("Unknown request.");
    this.recalculate();
  }
}
