/// <reference lib="dom" />
import { Drafts } from "./ui/drafts.js";
import { profileEditor, referenceButton } from "./ui/profileEditor.js";
import type { ReferenceSection } from "./settingsReference.js";
import { roleLabel, stopManagement } from "./ui/management.js";
import type { Listings } from "./listings.js";
import type { CheckProgress } from "./plan.js";
import { previewProgress } from "./ui/checks.js";
import { applyExtensions, applyFilter } from "./ui/apply.js";
import { extensionBrowser } from "./ui/extensions.js";
import { inheritanceTree, type TreeView } from "./ui/tree.js";
import type { View } from "./session.js";
import {
  el,
  div,
  text,
  explain,
  groupInfo,
  note,
  alertBox,
  toast,
  tag,
  button,
  action,
  icon,
  profileIcon,
  readingPosition,
  count,
  details,
  resources,
} from "./ui/dom.js";
declare function acquireVsCodeApi(): { postMessage: (data: unknown) => void };
type Profile = View["profiles"][number];
type Candidate = View["unmanaged"][number];
type Plan = View["plans"][number];

const api = acquireVsCodeApi();
const app = document.querySelector<HTMLElement>("#app")!;
let state: View;
let selected = "";
let pendingSettings: string | undefined;
let windowProfile: string | null = null;
let profileExpiry: number | undefined;
type Mode = "manage" | "apply";
let mode: Mode = "manage";
let resource: "settings" | "extensions" = "settings";
let previewTarget: string | undefined;
let busy = false;
let activityDismissed = false;
let previewSequence = 0;
let checking: ReturnType<typeof previewProgress> | undefined;
const search = applyFilter();
let error = "";
let editor = new Drafts();
const dirty = () => !!enrollment || editor.dirty.size > 0;
const overview: TreeView = { filter: "all" };
let disconnectPage: (() => void) | undefined;
let enrollment: "root" | "target" | undefined;
const openExtension = (id: string) => inspect("extension", id);
let extensions = extensionBrowser({}, openExtension);
const showReference = (section: ReferenceSection) => inspect("settingsReference", section);
function inspect(action: "validate" | "json" | "extension" | "settingsReference", id?: string) {
  api.postMessage({ action, id });
}
function endPreview(cancel: boolean) {
  if (!checking) return;
  if (cancel && !checking.stopped)
    api.postMessage({ action: "cancelPreview", previewId: checking.id });
  state = checking.previous;
  checking.dispose();
  checking = undefined;
}
function stopChecks() {
  if (!checking || checking.stopped) return;
  api.postMessage({ action: "cancelPreview", previewId: checking.id });
  checking.stop();
  render();
}
function startPreview() {
  if (mode !== "apply") search.clear();
  endPreview(true);
  mode = "apply";
  error = "";
  checking = previewProgress(++previewSequence, state, resource, stopChecks, startPreview);
  render(true);
  api.postMessage({ action: "preview", id: selected, resource, previewId: checking.id });
}
function send(action: string, data: Record<string, unknown> = {}) {
  if (busy || (checking && action === "apply")) return;
  if (action === "preview") {
    resource = data.resource === "extensions" ? "extensions" : "settings";
    return startPreview();
  }
  if (action === "refresh") editor.selectedExtensions.clear();
  if (action === "refresh" && mode === "apply") return startPreview();
  busy = true;
  activityDismissed = false;
  app.setAttribute("aria-busy", "true");
  // Keep the notification controls available while the host owns the action.
  app.querySelector(".move-result")?.remove();
  for (const node of app.querySelectorAll<HTMLElement>(":scope > header, :scope > .layout"))
    node.inert = true;
  api.postMessage({ action, ...data });
}
function backToProfile() {
  endPreview(true);
  mode = "manage";
  previewTarget = undefined;
  send("refresh");
}
function errorToast(message: string) {
  return toast("alert", message, () => {
    error = "";
  });
}
function warn(message: string) {
  app.querySelector("#feedback")!.replaceChildren(errorToast(message));
}
function scratch() {
  app.querySelectorAll<HTMLButtonElement>("[data-clean]").forEach((b) => {
    b.disabled = true;
  });
}
function cleanOnly(b: HTMLButtonElement) {
  b.dataset.clean = "";
  b.disabled = dirty();
  return b;
}
function select(p: Candidate, tab: Drafts["tab"] = "metadata") {
  if (dirty()) {
    warn("Save or discard your edits before switching profiles.");
    return;
  }
  endPreview(true);
  previewTarget = undefined;
  selected = p.id;
  mode = "manage";
  editor = new Drafts();
  editor.tab = tab;
  error = "";
  render(true);
}
function focusTarget(id: string) {
  const part = document.getElementById("target-" + id);
  if (!part) return;
  const heading = part.querySelector("h2") ?? part;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  part.scrollIntoView({ block: "start" });
}

// An identity update can arrive while a field, popup or preview is active.
// Only touch the badges, leaving focus, selection and unsaved inputs intact.
function markWindowProfile() {
  const description = "Current profile in this VS Code window";
  for (const label of app.querySelectorAll<HTMLElement>("[data-profile-label]")) {
    const current = label.dataset.profileLabel === windowProfile;
    const badge = label.querySelector(".current-profile");
    if (current === !!badge) continue;
    const button = label.closest("button");
    if (button)
      button.setAttribute(
        "aria-label",
        current ? button.title + " · " + description : button.title,
      );
    if (current) {
      const marker = el("span", "current-profile", text("Current"));
      marker.title = description;
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", description);
      label.append(marker);
    } else badge?.remove();
  }
}

function sidebar() {
  const list = el("aside", "", el("h2", "side-title", mode === "manage" ? "Profiles" : "Targets"));
  function entry(p: Profile | Candidate) {
    const managed = "config" in p;
    const active = mode === "manage" && selected === p.id;
    const label = roleLabel(p);
    const status =
      p.problems.length || (managed && (p.blocked || p.ruleIssues.length || p.issues.length))
        ? "Check"
        : "";
    const node = button(
      "",
      () => {
        if (mode === "manage") select(p);
        else if (checking && !checking.received) previewTarget = p.id;
        else focusTarget(p.id);
      },
      "name" + (active ? " active" : ""),
      [p.name, label, status].filter(Boolean).join(" · "),
    );
    node.dataset.profile = p.id;
    const name = el("span", "grow profile-name", text(p.name));
    name.dataset.profileLabel = p.id;
    node.append(profileIcon(p.icon), name);
    if (mode === "manage" && label !== "Unmanaged") node.append(el("small", "", label));
    if (status) node.append(el("span", "warning tag", status));
    if (active) node.setAttribute("aria-current", "true");
    list.append(node);
  }
  if (mode !== "manage") {
    if (!checking || checking.received) {
      const targets = new Set([...state.plans.map((p) => p.id), ...state.errors.map((e) => e.id)]);
      for (const p of state.profiles) if (targets.has(p.id)) entry(p);
    }
    if (list.children.length === 1)
      list.append(note(checking ? "Reading profiles…" : "No targets."));
    return list;
  }
  const tree = button(
    "",
    () => {
      if (dirty())
        return warn("Save or discard your definition before opening the inheritance tree.");
      selected = "";
      error = "";
      render(true);
    },
    "name tree-entry" + (!selected ? " active" : ""),
    "Inheritance tree",
  );
  tree.append(icon("tree"), el("span", "grow", "Inheritance tree"), icon("chevron"));
  if (!selected) tree.setAttribute("aria-current", "page");
  list.append(tree);
  entry(state.profiles.find((p) => p.builtin)!);
  const managed = state.profiles.filter((p) => !p.builtin);
  for (const [label, items] of [
    ["Managed", managed],
    ["Unmanaged", state.unmanaged],
  ] as const) {
    list.append(el("h3", "group", label, count(items.length)));
    for (const p of items) entry(p);
  }
  return list;
}

function profileTitle(p: Candidate | Profile) {
  const role = roleLabel(p);
  const badge = explain(
    tag(role),
    {
      "Built-in":
        "Default can supply settings and extensions. Its global rules apply to all managed profiles.",
      Root: "This profile supplies its current settings and extensions without inheriting from another profile.",
      Target:
        "This profile can inherit from sources and supply other profiles. Each resource is managed separately.",
      "Rules only":
        "Apply skips this profile. In Metadata, add a source or select Read-only root to include it in the inheritance tree.",
      Unmanaged: "Choose a role to start managing this profile.",
      Shared: "Give this profile independent settings and extensions in VS Code to manage it here.",
    }[role],
  );
  const heading = div("line profile-title", el("h2", "", p.name), badge);
  heading.dataset.profileLabel = p.id;
  if (p.shared || p.sharedExtensions) return div("line heading", heading);
  const open = cleanOnly(action("json", "Open JSON", () => inspect("json", p.id)));
  return div("line heading", heading, div("tools", open));
}

function onboard(p: Candidate) {
  const pane = el("main", "", profileTitle(p));
  for (const message of p.problems) pane.append(alertBox(message));
  if (p.shared || p.sharedExtensions) {
    const shared =
      p.shared && p.sharedExtensions
        ? "Settings and Extensions"
        : p.shared
          ? "Settings"
          : "Extensions";
    pane.append(
      el("h3", "section-title", "Shared with Default"),
      note(
        p.name +
          " uses Default’s " +
          shared +
          ". Profile Combination needs separate settings and extensions to manage this profile independently.",
      ),
      note(
        "In VS Code, open Profiles and select " +
          p.name +
          ". Under Contents, change " +
          shared +
          " from Default to this profile. Then refresh this page.",
      ),
    );
    return pane;
  }
  if (p.problems.length) return pane;
  pane.append(el("h3", "section-title", "Choose a role"));
  for (const role of ["root", "target"] as const) {
    const root = role === "root";
    const active = enrollment === role;
    const label = "Use as a " + role;
    const option = button(
      "",
      () => {
        enrollment = role;
        scratch();
        render();
      },
      "option" + (active ? " picked" : ""),
      label,
    );
    const caption = root
      ? "Share current settings and extensions with other profiles. A root has no sources."
      : "Start with no sources. Add sources and local rules after saving.";
    option.append(
      icon(root ? "root" : "profile"),
      div("grow", el("strong", "", label), note(caption)),
      icon(active ? "validate" : "chevron"),
    );
    option.setAttribute("aria-pressed", String(active));
    option.setAttribute("aria-description", caption);
    pane.append(option);
  }
  if (enrollment)
    pane.append(
      note("Only the role is saved. Your settings and installed extensions stay unchanged."),
      div(
        "tools enroll-actions",
        button("Start managing", () => send("enroll", { id: p.id, role: enrollment }), "primary"),
        button("Cancel", discard),
      ),
    );
  return pane;
}
function discard() {
  editor = new Drafts();
  enrollment = undefined;
  error = "";
  render(true);
}
function globalRules(p: Profile, kind: "settings" | "extensions") {
  const base = state.profiles.find((profile) => profile.builtin)!;
  const items = state.globalIgnore[kind];
  const rules = kind === "settings" ? Object.keys(state.mergeRules) : [];
  const panel = details("shared-" + p.id + kind, "Global rules", items.length + rules.length);
  groupInfo(
    panel.querySelector("summary")!,
    (kind === "settings"
      ? "The number counts your saved ignore paths and custom merge rules. Global rules"
      : "The extension ignore rules") +
      " in Default apply to every managed profile, even without a source link to Default.",
  );
  const edit = button("Edit global rules", () => {
    if (p.builtin) document.getElementById("section-global")?.click();
    else select(base, "global");
  });
  const message = base.problems.length
    ? "Open Default’s JSON to resolve its configuration issues."
    : items.length || rules.length
      ? "These rules apply to every managed profile."
      : kind === "settings"
        ? "No custom rules saved for settings."
        : "No global rules for extensions.";
  panel.append(
    div(
      "line global-summary",
      el("span", "grow muted", message),
      p.builtin ? edit : cleanOnly(edit),
    ),
  );
  if (items.length) {
    panel.append(
      div(
        "rule-list",
        text("Ignored " + kind),
        ...items.map((v) =>
          kind === "extensions" && typeof v === "string"
            ? extensions.entry(v)
            : el("code", "", Array.isArray(v) ? v.join(" › ") : v),
        ),
      ),
    );
  }
  if (rules.length) {
    const group = details("merge-rules", "Custom merge rules", rules.length);
    group.append(el("pre", "value", JSON.stringify(state.mergeRules, null, 2)));
    panel.append(group);
  }
  if (kind === "settings")
    panel.append(
      div(
        "line reference-actions",
        referenceButton(state, "settingsIgnore", showReference),
        referenceButton(state, "mergeRules", showReference),
      ),
    );
  return panel;
}

function tree(profile?: Profile) {
  const graph = inheritanceTree(state, profile ? editor.tree : overview, select, render, profile);
  disconnectPage = graph.disconnect;
  return graph.page;
}

function manage(p: Profile) {
  const panel = el("main", "profile-page", profileTitle(p));
  if (p.builtin)
    panel.append(
      note(
        "Default is VS Code’s built-in profile. Choosing another profile for new windows leaves Default and its inheritance links unchanged.",
      ),
    );
  for (const problem of [...p.problems, ...p.ruleIssues]) panel.append(alertBox(problem));
  if (p.blocked && !p.ruleIssues.length && !p.problems.length) {
    panel.append(alertBox(p.blocked));
    if (p.blocked.includes("Rebind"))
      panel.append(
        cleanOnly(
          button("Review binding", () =>
            send("rebind", { id: p.id, config: p.config, part: "metadata" }),
          ),
        ),
      );
  }
  const writable = !p.problems.length;
  const stop =
    !writable || editor.tab === "metadata"
      ? stopManagement(p, state.profiles, editor, () =>
          send("unmanage", { id: p.id, confirmed: true }),
        )
      : undefined;
  if (writable) {
    profileEditor(panel, p, state, editor, extensions, {
      send,
      showReference,
      scratch() {
        scratch();
        stop?.update();
      },
      select,
      render: () => {
        error = "";
        render();
      },
    });
    if (editor.tab === "extensions")
      for (const issue of p.issues) {
        const group = details("issue-" + p.id + issue.reason, issue.reason, issue.ids.length);
        for (const id of issue.ids) group.append(el("code", "chip", id));
        panel.append(group);
      }
  } else {
    if (dirty()) panel.append(button("Discard unsaved changes", discard));
    panel.append(extensions.inventory(p, state.globalExtensions));
  }
  if (writable && editor.tab === "metadata") panel.append(tree(p));
  if (stop) panel.append(stop.area);
  if (writable && (editor.tab === "settings" || editor.tab === "extensions"))
    panel.append(globalRules(p, editor.tab));
  return panel;
}
function chain(plan: Plan) {
  const content = div("chain");
  for (const n of plan.chain)
    if (n.sources.length)
      content.append(
        div("line", el("strong", "", n.name), text("←"), text(n.sources.join("  ·  "))),
      );
  return content;
}
function value(x: unknown, key: string) {
  if (x === undefined) return el("span", "muted", "Absent");
  if (!key.startsWith("[")) return text("Present");
  return el("code", "value", JSON.stringify(x));
}
function applyDetails(part: HTMLElement, plan: Plan) {
  const { summary } = plan;
  const skipped = summary.skips.length > 0;
  if (skipped) {
    part.append(alertBox("Skipped · This profile will remain unchanged."));
    for (const issue of summary.skips) {
      if (issue.ids.length === 1 && summary.extensions.some((entry) => entry.id === issue.ids[0]))
        continue;
      const group = details(plan.id + issue.reason, "Affected items", issue.ids.length);
      for (const id of issue.ids) group.append(el("code", "chip", id));
      part.append(note(issue.reason), group);
    }
  } else {
    if (!summary.scope.settings && !summary.scope.extensions)
      part.append(note("No managed resources."));
    const remove =
      summary.settings.filter((s) => s.action === "remove").length + plan.removed.length;
    if (summary.clearsSettings || summary.clearsExtensions)
      part.append(
        alertBox(
          "Apply will clear all managed " +
            [summary.clearsSettings ? "settings" : "", summary.clearsExtensions ? "extensions" : ""]
              .filter(Boolean)
              .join(" and ") +
            " in " +
            plan.name +
            ".",
        ),
      );
    else if (remove > 1)
      part.append(alertBox("Apply will remove " + remove + " items from " + plan.name + "."));
  }
  if (summary.settings.length) {
    const group = details(
      plan.id + "settings",
      skipped ? "Skipped settings" : "Setting changes",
      summary.settings.length,
      true,
    );
    for (const change of summary.settings) {
      const row = plan.rows.find((r) => r.key === JSON.stringify(change.path))!;
      const item = div(
        "change",
        div("line", el("strong", "grow", row.label), tag(change.action)),
        div(
          "columns",
          div("grow", note("Current"), value(row.local, row.key)),
          div("grow", note("Definition · " + change.source), value(row.defined, row.key)),
        ),
        ...(change.replacesLocal ? [note("Replaces the current value.")] : []),
      );
      item.dataset.anchor = JSON.stringify([plan.id, change.path]);
      group.append(item);
    }
    part.append(group);
  }
  if (resource === "extensions") applyExtensions(part, plan, extensions, checking);
  if (!skipped && !summary.settings.length && !plan.missing.length && !plan.removed.length)
    part.append(note("No setting or extension changes."));
}

function changes(plan: Plan) {
  const pending =
    checking && plan.summary.extensions.some((e) => e.action === "install" && !e.version);
  const part = el(
    "section",
    "plan",
    div(
      "line",
      el("h2", "grow", plan.name),
      ...(plan.summary.scope.settings || plan.summary.scope.extensions
        ? [tag(resources(plan.summary.scope))]
        : []),
      tag(
        plan.summary.skips.length
          ? "Skipped"
          : pending
            ? checking?.stopped
              ? "Not checked"
              : "Checking"
            : plan.changed
              ? "Apply"
              : "Up to date",
      ),
    ),
    chain(plan),
  );
  part.id = "target-" + plan.id;
  part.querySelector("h2")!.dataset.anchor = plan.id;
  applyDetails(part, plan);
  return part;
}
function review() {
  const pane = el("main");
  const title = div("line heading", el("h2", "", "Apply " + resource));
  if (resource === "extensions") title.append(search.label);
  pane.append(
    title,
    note("Review changes before applying. Only the listed profiles are included."),
  );
  if (resource === "extensions") {
    if (checking && !checking.stopped)
      pane.append(
        note("VS Code may download extensions to a temporary folder to verify dependencies."),
      );
    pane.append(search.caption);
  }
  for (const warning of state.warnings) pane.append(alertBox(warning));
  if (state.invalidated)
    pane.append(alertBox("This preview is no longer valid. Refresh to review the latest changes."));
  if (resource === "extensions" && state.globalExtensions.length)
    pane.append(extensions.group("global", "Managed globally by VS Code", state.globalExtensions));
  if (state.errors.length) {
    pane.append(alertBox("Fix these issues and refresh before committing changes."));
    for (const issue of state.errors) {
      const problem = div("line problem", el("strong", "", issue.name), text(issue.message));
      if (!state.plans.some((p) => p.id === issue.id)) problem.id = "target-" + issue.id;
      pane.append(problem);
    }
  }
  if (!state.plans.length && !state.errors.length)
    pane.append(
      note(
        "No configured targets. Add profileCombination.root or profileCombination.sources to a local user settings file.",
      ),
    );
  for (const plan of state.plans) pane.append(changes(plan));
  if (resource === "extensions") search.attach(pane);
  if (checking) {
    pane.append(checking.footer);
    return pane;
  }
  if (state.plans.length) {
    const apply = button(
      "Confirm and apply",
      () => send("apply", { planId: state.planId }),
      "primary",
    );
    apply.disabled = !state.canApply;
    const skipped = state.plans.filter((p) => p.summary.skips.length).length;
    const status =
      state.invalidated || state.errors.length
        ? "Blocked"
        : state.ready +
          (state.ready === 1 ? " profile to update" : " profiles to update") +
          (skipped ? " · " + skipped + " skipped" : "");
    pane.append(div("footer", text(status), button("Cancel", backToProfile), apply));
  }
  return pane;
}
function header() {
  const top = el(
    "header",
    "",
    div(
      "line bar",
      div(
        "line brand",
        el("h1", "", "Profile Combination"),
        el("span", "device", icon("display"), "Local desktop"),
      ),
      div(
        "tools",
        explain(
          action("validate", "Validate", () => inspect("validate"), "", "Validate Configuration"),
          "Check all managed profiles for configuration issues and differences from their definitions. Choose Show Report for counts by profile.",
        ),
        ...(mode === "apply" ? [button("Back to profile", backToProfile)] : []),
        cleanOnly(action("refresh", "", () => send("refresh", { mode }), "refresh", "Refresh")),
      ),
    ),
  );
  return top;
}

function render(reset = false) {
  disconnectPage?.();
  disconnectPage = undefined;
  const candidate = state.unmanaged.find((p) => p.id === selected);
  const profile = state.profiles.find((p) => p.id === selected);
  if (!candidate && !profile) {
    selected = "";
    editor = new Drafts();
  }
  const main = app.querySelector("main");
  const restore = !reset && mode === "apply" && readingPosition(main);
  const lastPosition = main?.scrollTop ?? 0;
  const sidePosition = app.querySelector("aside")?.scrollTop ?? 0;
  const focus = document.activeElement?.getAttribute("aria-label");
  const group = document.activeElement?.getAttribute("data-group");
  const feedback = div("feedback");
  feedback.id = "feedback";
  feedback.setAttribute("role", "alert");
  if (error) feedback.append(errorToast(error));
  app.replaceChildren(header(), feedback);
  if (!checking && state.results.length) {
    const results = div("results");
    results.setAttribute("role", "status");
    for (const r of state.results)
      results.append(
        toast(r.ok ? "success" : "alert", r.name + " · " + r.message, () => {
          state.results.splice(state.results.indexOf(r), 1);
        }),
      );
    app.append(results);
  }
  const side = sidebar();
  let page: HTMLElement;
  if (checking && !checking.received) page = checking.loading;
  else if (mode !== "manage") page = review();
  else if (candidate) page = onboard(candidate);
  else if (profile) page = manage(profile);
  else page = tree();
  app.append(div("layout", side, page));
  markWindowProfile();
  // A wrapped toolbar must not cover a focused checkbox or a newly added ID.
  const toolbar = page.querySelector<HTMLElement>(".section-navigation:has(.extension-tools)");
  if (toolbar) {
    const inset = () => {
      document.documentElement.style.setProperty("--toolbar-height", toolbar.offsetHeight + "px");
    };
    inset();
    const observer = new ResizeObserver(inset);
    observer.observe(toolbar);
    disconnectPage = () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--toolbar-height");
    };
  }
  side.scrollTop = sidePosition;
  if (!reset) page.scrollTop = lastPosition;
  if (restore) restore(page);
  if (previewTarget && (!checking || checking.received) && mode !== "manage") {
    focusTarget(previewTarget);
    previewTarget = undefined;
  } else if (reset) {
    const title = page.querySelector("h2");
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
    side.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  } else if (group) {
    for (const node of page.querySelectorAll<HTMLElement>("summary[data-group]"))
      if (node.dataset.group === group) node.focus({ preventScroll: true });
  } else if (focus) {
    for (const node of app.querySelectorAll<HTMLElement>("[aria-label]"))
      if (node.getAttribute("aria-label") === focus) {
        node.focus({ preventScroll: true });
        break;
      }
  }
}
window.addEventListener(
  "message",
  (
    event: MessageEvent<{
      error?: string;
      view?: View;
      listings?: Listings;
      mode?: Mode;
      previewId?: number;
      partial?: View;
      progress?: CheckProgress;
      activity?: string;
      validated?: boolean;
      windowProfile?: string | null;
      openSettings?: string;
    }>,
  ) => {
    const message = event.data;
    if (message.openSettings && !message.view) {
      if (busy || mode !== "manage") return;
      if (dirty()) {
        if (selected === message.openSettings) document.getElementById("section-settings")?.click();
        else warn("Save or discard your edits before switching profiles.");
        return;
      }
      // The JSON editor may have changed a profile or its rules since this page opened.
      pendingSettings = message.openSettings;
      send("refresh");
      return;
    }
    if (message.windowProfile !== undefined) {
      // An orphaned tab cannot receive a new ID after the host restarts.
      window.clearTimeout(profileExpiry);
      if (message.windowProfile) {
        profileExpiry = window.setTimeout(() => {
          windowProfile = null;
          markWindowProfile();
        }, 5000);
      }
      if (windowProfile !== message.windowProfile) {
        windowProfile = message.windowProfile;
        markWindowProfile();
      }
      return;
    }
    if (message.validated && (busy || mode !== "manage")) return;
    if (message.activity) {
      if (busy && !activityDismissed)
        app.querySelector("#feedback")?.replaceChildren(
          toast("activity", message.activity, () => {
            activityDismissed = true;
          }),
        );
      return;
    }
    if (message.previewId !== undefined) {
      if (!checking || checking.stopped || checking.id !== message.previewId) return;
      if (message.progress) return checking.update(message.progress);
      if (message.partial) {
        const first = !checking.received;
        checking.received = true;
        state = message.partial;
        render(first);
        return;
      }
      if (message.error) mode = "manage";
    }
    const changedGroup =
      message.view &&
      selected &&
      state?.unmanaged.some((p) => p.id === selected) !==
        message.view.unmanaged.some((p) => p.id === selected);
    if (changedGroup) editor = new Drafts();
    const reset = (!!checking && !checking.received) || !!message.mode || !!changedGroup;
    endPreview(false);
    busy = false;
    app.removeAttribute("aria-busy");
    error = message.error ?? "";
    if (message.error || message.mode) previewTarget = undefined;
    if (message.mode) mode = message.mode;
    if (message.listings) extensions = extensionBrowser(message.listings, openExtension);
    if (message.view) {
      state = message.view;
      if (mode === "apply" && !state.target) mode = "manage";
      if (!message.error && editor.saving) editor.finish(editor.saving);
      if ((!message.validated && !message.error) || changedGroup) enrollment = undefined;
    }
    editor.saving = undefined;
    const target = message.openSettings ?? pendingSettings;
    pendingSettings = undefined;
    if (target && message.view && !error) {
      const profile = [...state.profiles, ...state.unmanaged].find((p) => p.id === target);
      if (profile) return select(profile, "settings");
      error = "This profile is no longer available.";
    }
    if (state) render(reset);
    else if (error)
      app.replaceChildren(
        errorToast(error),
        button("Retry", () => send("ready")),
      );
    if (error || state?.results.length) window.scrollTo(0, 0);
  },
);
send("ready");
