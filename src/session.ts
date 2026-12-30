import { apply, preflight, saveConfig, type Result } from "./apply.js";
import { enroll, unmanage } from "./management.js";
import {
  settingsPlan,
  settingsDiff,
  compareSettings,
  type SettingsDiff,
  type SettingsReview,
} from "./profileSettings.js";
import { check, object } from "./config.js";
import { type Direction, type Selection } from "./merge.js";
import { prepare, preview, type Batch, type PreviewCheck } from "./plan.js";
import { builtIn } from "./profiles.js";
import { fileOf, snapshot, type Environment, type Snapshot } from "./snapshot.js";
import { confirmation, display, type View } from "./review.js";
import { rebuild, rebuildChecks, type RebuildStatus } from "./rebuild.js";
import { listings } from "./listings.js";
export type { View } from "./review.js";
export interface Interaction {
  confirm: (title: string, detail: string, label?: string) => Promise<boolean>;
  open: (path: string, exists: boolean) => Promise<void>;
  activity?: (label: string) => void;
  reviewSettings?: (diff: SettingsDiff) => Promise<boolean>;
}

export class Session {
  private snap: Snapshot;
  private mode: Direction;
  private force = false;
  private decisions = new Map<string, Map<string, Selection>>();
  private ignores = new Map<string, Set<string>>();
  private batch!: Batch;
  private missing = new Map<string, string[]>();
  private checks = new Map<string, RebuildStatus>();
  private sentListings = false;
  private settingsReview: SettingsReview | undefined;
  private invalidated = false;
  private results: Result[] = [];
  constructor(snap: Snapshot, mode: Direction = "apply") {
    this.mode = mode;
    this.snap = snap;
    this.reset(snap);
  }
  static async start(env: Environment, mode?: Direction) {
    const session = new Session(await snapshot(env, "manage"), mode);
    if (mode === "apply") session.batch = await prepare(session.snap);
    return session;
  }
  private reset(snap: Snapshot) {
    this.snap = snap;
    this.settingsReview = undefined;
    this.invalidated = false;
    this.force = false;
    this.decisions.clear();
    this.ignores.clear();
    this.recalculate();
    const initial = this.mode === "apply" ? this.batch : preview(snap);
    this.missing = new Map(initial.plans.map((plan) => [plan.item.p.id, plan.ops.missing]));
    this.checks = rebuildChecks(snap, initial, this.mode === "import" ? this.batch : undefined);
    this.sentListings = false;
  }
  private recalculate() {
    this.batch = preview(this.snap, {
      mode: this.mode,
      force: this.force,
      decisions: this.decisions,
      ignores: this.ignores,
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
    return display(
      this.snap,
      this.batch,
      this.results,
      this.invalidated,
      this.missing,
      this.checks,
      this.settingsReview,
    );
  }
  profileIds() {
    return [...this.snap.items.keys(), ...(this.snap.catalog.unmanaged?.keys() ?? [])];
  }
  async panelMessage(forceListings = false) {
    const metadata = this.sentListings && !forceListings ? undefined : await listings(this.snap);
    this.sentListings = true;
    return { view: this.view(), listings: metadata };
  }
  async handle(
    message: unknown,
    ui: Interaction,
    checkPreview?: PreviewCheck<View>,
  ): Promise<void> {
    check(object(message) && typeof message.action === "string", "Invalid request.");
    const { action, id } = message;
    const snap = this.snap;
    if (action === "mode" || action === "refresh") {
      const next = action === "mode" ? message.mode : this.mode;
      check(next === "apply" || next === "import", "Unknown preview mode.");
      // A stopped preview must not authorize submitting an older batch.
      if (checkPreview && this.mode === "apply") this.invalidated = true;
      const fresh = await snapshot(snap.env, "manage");
      // Never replace the session with a provisional plan.
      const checked =
        next === "apply" && message.mode === "apply"
          ? await prepare(
              fresh,
              checkPreview && {
                signal: checkPreview.signal,
                progress: checkPreview.progress,
                partial: (batch) =>
                  checkPreview.partial?.({
                    ...display(fresh, batch, [], false),
                    canApply: false,
                  }),
              },
            )
          : undefined;
      checkPreview?.signal.throwIfAborted();
      this.results = [];
      this.mode = next;
      this.reset(fresh);
      if (checked) this.batch = checked;
      return;
    }
    if (action !== "json") this.results = [];
    if (action === "force") {
      check(
        this.mode === "import" && typeof message.enabled === "boolean",
        "Expected a force switch.",
      );
      this.force = message.enabled;
      this.decisions.clear();
      this.ignores.clear();
      this.recalculate();
      return;
    }
    if (action === "rebuild" || action === "rebuildAll") {
      check(
        action === "rebuild" ? typeof id === "string" : id === undefined,
        "Invalid rebuild scope.",
      );
      const results = await rebuild(snap, typeof id === "string" ? id : undefined, ui.confirm);
      if (results) {
        this.reset(await snapshot(snap.env, "manage"));
        this.results = results;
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
        if (
          await ui.confirm(
            batch.force ? "Overwrite all managed targets?" : "Commit all reviewed changes?",
            confirmation(batch, view),
            batch.mode === "apply" ? "Apply definitions" : "Import current settings",
          )
        ) {
          check(this.batch === batch, "The preview changed. Review it again.");
          this.results = await apply(snap, batch, !!batch.planId, ui.activity);
          this.reset(await snapshot(snap.env, "manage"));
        }
      } catch (error) {
        if (this.batch === batch) this.invalidated = true;
        throw error;
      }
      return;
    }
    check(typeof id === "string", "Invalid profile.");
    const item = snap.items.get(id);
    if (action === "json") {
      const profile = item?.p ?? snap.catalog.unmanaged?.get(id);
      check(profile, "Unknown profile.");
      const p = profile.sharedSettings ? snap.items.get(builtIn)!.p : profile;
      await ui.open(fileOf(p), p.text !== undefined);
      return;
    }
    if (action === "enroll") {
      const candidate = snap.catalog.unmanaged?.get(id);
      check(candidate, "Unknown unmanaged profile.");
      check(!message.initialize, "Reopen the manager to choose a role.");
      await enroll(snap, id, message.role);
      this.reset(await snapshot(snap.env, "manage"));
      this.results = [
        {
          ok: true,
          name: candidate.name,
          message:
            message.role === "root"
              ? "Saved as a root."
              : "Saved as a target. Add sources in Metadata or set up local rules.",
        },
      ];
      return;
    }
    check(item, "Unknown profile.");
    if (action === "unmanage") {
      check(message.confirmed === true, "Confirm before you stop managing this profile.");
      await unmanage(snap, id);
      this.reset(await snapshot(snap.env, "manage"));
      this.results = [
        {
          ok: true,
          name: item.p.name,
          message:
            "Stopped managing this profile. Settings and installed extensions are unchanged.",
        },
      ];
      return;
    }
    if (action === "validateSettings") {
      const current = await snapshot(snap.env, "manage");
      this.settingsReview = compareSettings(settingsPlan(current, id, "apply"));
      return;
    }
    if (action === "applySettings" || action === "importSettings" || action === "applyExtensions") {
      let batch: Batch;
      if (action === "applyExtensions") {
        ui.activity?.("Checking the full extension list for " + item.p.name + "…");
        batch = await prepare(snap, undefined, { id, resource: "extensions" });
        check(!batch.errors.size, batch.errors.get(id) ?? "Cannot resolve extensions.");
      } else {
        const mode = action === "applySettings" ? "apply" : "import";
        if (message.choices !== undefined)
          check(
            this.settingsReview?.kind === "import" && this.settingsReview.id === id,
            "Review the current conflicts first.",
          );
        batch = settingsPlan(snap, id, mode, message.choices);
        if (batch.pending) {
          this.settingsReview = compareSettings(batch);
          return;
        }
        check(ui.reviewSettings, "Open the settings diff in VS Code to continue.");
        const diff = await settingsDiff(snap, batch);
        ui.activity?.(
          "Review the settings diff. Use the check mark in the editor title to confirm, or close the diff to cancel.",
        );
        if (!(await ui.reviewSettings(diff))) return;
      }
      check(this.snap === snap, "The profile changed. Review again.");
      const results = await apply(snap, batch, false, ui.activity);
      this.reset(await snapshot(snap.env, "manage"));
      this.results = results.length
        ? results
        : [{ name: item.p.name, ok: true, message: "Already up to date." }];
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
      const part = message.part;
      check(
        part === undefined || part === "metadata" || part === "settings" || part === "extensions",
        "Unknown profile section.",
      );
      await saveConfig(snap, id, message.config, action === "rebind", message.empty, part);
      this.reset(await snapshot(snap.env, "manage"));
      this.results = [
        {
          ok: true,
          name: item.p.name,
          message:
            part === "metadata"
              ? "Metadata saved."
              : part === "settings"
                ? "Settings rules saved."
                : part === "extensions"
                  ? "Extension rules saved."
                  : "Configuration saved. Apply definitions to update current settings.",
        },
      ];
      return;
    }
    check(this.mode === "import", "Only import accepts decisions.");
    if (action === "undoIgnore") {
      check(
        typeof message.key === "string" && this.ignores.get(id)?.delete(message.key),
        "Unknown ignore decision.",
      );
    } else if (action === "choose") {
      const entry = this.batch.plans.find((p) => p.item.p.id === id);
      const row = entry?.rows.find((r) => r.key === message.key);
      check(row && !row.waitingFor && !this.force, "Unknown decision.");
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
        ((pick === "inherit" || pick === "defined") && !row.protectedChild) ||
          (pick === "delete" && !row.preventRemove) ||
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
