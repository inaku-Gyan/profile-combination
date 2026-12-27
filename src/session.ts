import { apply, metadataEdit, saveConfig, type Result } from "./apply.js";
import { check, object } from "./config.js";
import { type Selection } from "./merge.js";
import { preview, type Batch } from "./plan.js";
import { builtIn } from "./profiles.js";
import { eligible, fileOf, snapshot, type Environment, type Snapshot } from "./snapshot.js";
import { checkpoint } from "./state.js";
import { showKey } from "./units.js";

function display(
  snap: Snapshot,
  batch: Batch,
  targets: Set<string>,
  restore: Set<string>,
  results: Result[],
) {
  const affected = new Set(batch.conflicts.flatMap((c) => [c.path[0], c.path.at(-1)]));
  const name = (id: string) => snap.items.get(id)?.p.name ?? id;
  return {
    profiles: [...snap.items.values()].map((item) => {
      const { p, state } = item;
      return {
        id: p.id,
        name: p.name,
        builtin: p.id === builtIn,
        shared: p.sharedSettings,
        sharedExtensions: p.sharedExtensions,
        problems: p.problems,
        config: p.config,
        eligible: eligible(item),
        selected: targets.has(p.id),
        affected: affected.has(p.id),
        restorable: p.id !== builtIn && !p.sharedSettings && !!checkpoint(state),
        restore: restore.has(p.id),
        blocked: batch.errors.get(p.id),
        extensionIssue: item.extensionIssue,
      };
    }),
    metadata: [...batch.metadata].filter((id) => metadataEdit(snap, id)).map(name),
    pending: batch.pending,
    results,
    conflicts: batch.conflicts.map((c) => ({
      path: c.path.map(name),
      upstream: c.upstream.map(showKey),
      downstream: c.downstream.map(showKey),
    })),
    plans: batch.plans.map((plan) => ({
      id: plan.item.p.id,
      name: plan.item.p.name,
      notes: plan.notes,
      restore: plan.restore,
      chain: plan.graph.order.map((p) => ({
        name: p.name,
        sources: plan.graph.parents.get(p.id)!.map((e) => e.profile.name),
      })),
      config: plan.restore
        ? {
            current: { sources: plan.item.p.config.sources, exclude: plan.item.p.config.exclude },
            restored: {
              sources: plan.state.definition.sources,
              exclude: plan.state.definition.exclude,
            },
          }
        : undefined,
      rows: plan.rows.map((r) => ({
        ...r,
        label: showKey(r.key),
        provider: r.provider ? name(r.provider) : undefined,
        skip: plan.ops.skipped.get(r.key),
      })),
    })),
  };
}
export type View = ReturnType<typeof display>;
export interface Interaction {
  confirm: (title: string, detail: string) => Promise<boolean>;
  open: (path: string, exists: boolean) => Promise<void>;
}

export class Session {
  private snap: Snapshot;
  private targets = new Set<string>();
  private restore = new Set<string>();
  private decisions = new Map<string, Map<string, Selection>>();
  private batch!: Batch;
  private results: Result[] = [];
  constructor(snap: Snapshot) {
    this.snap = snap;
    this.reset(snap);
  }
  static async start(env: Environment) {
    return new Session(await snapshot(env));
  }
  private reset(snap: Snapshot) {
    this.snap = snap;
    this.targets = new Set([...snap.items.values()].filter(eligible).map((i) => i.p.id));
    this.restore.clear();
    this.decisions.clear();
    this.recalculate();
  }
  private recalculate() {
    this.batch = preview(this.snap, {
      targets: this.targets,
      restore: this.restore,
      decisions: this.decisions,
    });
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
    return display(this.snap, this.batch, this.targets, this.restore, this.results);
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
    if (action === "apply") {
      const recovery = this.batch.conflicts.length > 0;
      check(
        !this.batch.pending && this.batch.plans.length > 0,
        "Complete the preview before applying.",
      );
      const targets = this.batch.plans.map((p) => p.item.p.name).join(", ");
      const metadata = this.view().metadata;
      const summary =
        "Updates will apply to " +
        targets +
        (metadata.length
          ? "\nOnly the comparison state will change in " + metadata.join(", ")
          : "") +
        "\nThe state is readable Base64 and may sync with your settings. Review any extension installs and removals.";
      if (
        await ui.confirm(
          recovery ? "Restore the selected definitions?" : "Apply the reviewed changes?",
          summary,
        )
      ) {
        this.results = await apply(snap, this.batch);
        this.reset(await snapshot(snap.env));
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
    if (action === "target" || action === "restore") {
      const set = action === "target" ? this.targets : this.restore;
      if (message.checked === true) set.add(id);
      else set.delete(id);
      if (!set.has(id)) this.decisions.delete(id);
    } else if (action === "choose") {
      const entry = this.batch.plans.find((p) => p.item.p.id === id);
      const row = entry?.rows.find((r) => r.key === message.key);
      check(row && !entry!.restore, "Unknown decision.");
      const pick = message.choice;
      check(
        (pick === "inherit" && !row.protectLocal) ||
          pick === "delete" ||
          (pick === "override" && row.local !== undefined),
        "Invalid decision.",
      );
      const choices = this.decisions.get(id) ?? new Map<string, Selection>();
      choices.set(row.key, { choice: pick, signature: row.signature });
      this.decisions.set(id, choices);
    } else throw new Error("Unknown request.");
    this.recalculate();
  }
}
