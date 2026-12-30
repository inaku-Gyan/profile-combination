import { apply, saveConfig, type Result } from "./apply.js";
import { enroll, unmanage } from "./management.js";
import { saveGlobalRules } from "./ruleEditor.js";
import {
  settingsPlan,
  settingsDiff,
  compareSettings,
  type SettingsDiff,
  type SettingsReview,
} from "./profileSettings.js";
import { check, object } from "./config.js";
import { prepare, preview, hasChanges, targetIds, type Batch, type PreviewCheck } from "./plan.js";
import { fileOf, snapshot, type Environment, type Snapshot } from "./snapshot.js";
import { display, effects, type View } from "./review.js";
import { listings } from "./listings.js";
import { settingsReference, type SettingsReference } from "./settingsReference.js";
export type { View } from "./review.js";
export interface Interaction {
  confirm: (title: string, detail: string, label?: string) => Promise<boolean>;
  open: (path: string, exists: boolean) => Promise<void>;
  activity?: (label: string) => void;
  reviewSettings?: (diff: SettingsDiff) => Promise<boolean>;
}

export class Session {
  private snap: Snapshot;
  private batch!: Batch;
  private available!: ReturnType<typeof effects>;
  private missing = new Map<string, string[]>();
  private sentListings = false;
  private settingsReview: SettingsReview | undefined;
  private invalidated = false;
  private results: Result[] = [];
  reference: SettingsReference | undefined;
  onReferenceChange?: (reference: SettingsReference | undefined) => void;
  constructor(snap: Snapshot) {
    this.snap = snap;
    this.reset(snap);
  }
  static async start(env: Environment) {
    return new Session(await snapshot(env, "manage"));
  }
  private reset(snap: Snapshot) {
    this.snap = snap;
    this.settingsReview = undefined;
    this.invalidated = false;
    this.batch = preview(snap);
    this.available = effects(snap);
    this.missing = new Map(this.batch.plans.map((plan) => [plan.item.p.id, plan.ops.missing]));
    this.sentListings = false;
    this.reference = settingsReference(snap);
    this.onReferenceChange?.(this.reference);
  }
  view() {
    return display(
      this.snap,
      this.batch,
      this.results,
      this.invalidated,
      this.missing,
      this.available,
      this.settingsReview,
      this.reference,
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
  async afterValidation(idle: () => boolean) {
    const before = this.snap;
    if (this.batch.target || !idle()) return;
    const fresh = await snapshot(before.env, "manage");
    if (!idle() || this.snap !== before) return;
    this.reset(fresh);
    const message = await this.panelMessage(true);
    if (idle() && this.snap === fresh) return message;
  }
  async handle(
    message: unknown,
    ui: Interaction,
    checkPreview?: PreviewCheck<View>,
  ): Promise<void> {
    check(object(message) && typeof message.action === "string", "Invalid request.");
    const { action, id } = message;
    const snap = this.snap;
    if (action === "refresh") {
      // VS Code can register application settings after the manager first opens.
      const { env } = snap;
      const fresh = env.readApplication
        ? { ...env, application: await env.readApplication() }
        : env;
      this.reset(await snapshot(fresh, "manage"));
      this.results = [];
      return;
    }
    if (action !== "json") this.results = [];
    if (action === "apply") {
      const batch = this.batch;
      check(
        this.view().canApply && batch.planId && message.planId === batch.planId,
        "Review the changes before applying.",
      );
      // The scoped preview's confirmation button is the single consent step.
      this.invalidated = true;
      try {
        this.results = await apply(snap, batch, true, ui.activity);
      } finally {
        this.reset(await snapshot(snap.env, "manage"));
      }
      return;
    }
    check(typeof id === "string", "Invalid profile.");
    const item = snap.items.get(id);
    if (action === "json") {
      const profile = item?.p ?? snap.catalog.unmanaged?.get(id);
      check(
        profile && !profile.sharedSettings && !profile.sharedExtensions,
        "Choose an independent profile.",
      );
      await ui.open(fileOf(profile), profile.text !== undefined);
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
    if (action === "saveGlobalRules") {
      await saveGlobalRules(snap, id, message.config);
      this.reset(await snapshot(snap.env, "manage"));
      this.results = [{ ok: true, name: item.p.name, message: "Global rules saved." }];
      return;
    }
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
      this.reset(current);
      this.settingsReview = compareSettings(settingsPlan(current, id, "apply"));
      return;
    }
    if (
      action === "preview" ||
      action === "applySettings" ||
      action === "importSettings" ||
      action === "applyExtensions"
    ) {
      const resource =
        action === "preview"
          ? message.resource
          : action === "applyExtensions"
            ? "extensions"
            : "settings";
      check(resource === "settings" || resource === "extensions", "Choose a resource.");
      const target = { id, resource, downstream: true } as const;
      if (
        action === "preview" ||
        (action !== "importSettings" &&
          !message.onlyCurrent &&
          this.available.get(id)?.[resource].downstream)
      ) {
        this.invalidated = true;
        const fresh = await snapshot(snap.env, "manage");
        const affected = targetIds(fresh, target);
        check(
          [...affected].some((key) => key !== id),
          "The downstream scope changed. Refresh first.",
        );
        const checked = await prepare(
          fresh,
          checkPreview && {
            signal: checkPreview.signal,
            progress: checkPreview.progress,
            partial: (batch) => checkPreview.partial?.(display(fresh, batch, [], false)),
          },
          target,
        );
        checkPreview?.signal.throwIfAborted();
        check(this.snap === snap, "The profile changed. Review again.");
        this.reset(fresh);
        this.batch = checked;
        return;
      }
      let batch: Batch;
      if (action === "applyExtensions") {
        ui.activity?.("Checking the full extension list for " + item.p.name + "…");
        batch = await prepare(snap, undefined, { id, resource: "extensions" });
        check(!batch.errors.size, batch.errors.get(id) ?? "Cannot resolve extensions.");
      } else {
        batch = settingsPlan(snap, id, action === "applySettings" ? "apply" : "import");
        if (!batch.plans.some(hasChanges)) return;
        check(ui.reviewSettings, "Open the settings diff in VS Code to continue.");
        const diff = await settingsDiff(snap, batch);
        ui.activity?.(
          "Review the settings diff. Use the check mark in the editor title to confirm, or close the diff to cancel.",
        );
        if (!(await ui.reviewSettings(diff))) return;
      }
      check(this.snap === snap, "The profile changed. Review again.");
      let results: Result[];
      try {
        results = await apply(snap, batch, false, ui.activity);
      } finally {
        this.reset(await snapshot(snap.env, "manage"));
      }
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
                  : "Configuration saved. Apply to update this profile.",
        },
      ];
      return;
    }
    throw new Error("Unknown request.");
  }
}
