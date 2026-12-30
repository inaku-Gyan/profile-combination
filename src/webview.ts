/// <reference lib="dom" />
import { Drafts } from "./ui/drafts.js";
import { profileEditor } from "./ui/profileEditor.js";
import type { Listings } from "./listings.js";
import type { CheckProgress } from "./plan.js";
import { previewProgress } from "./ui/checks.js";
import { applyExtensions, applyFilter } from "./ui/apply.js";
import { extensionBrowser } from "./ui/extensions.js";
import { stateNotice } from "./ui/rebuild.js";
import { treePage } from "./ui/tree.js";
import type { Filter } from "./ui/layers.js";
import type { View } from "./session.js";
import {
  el,
  div,
  text,
  note,
  alertBox,
  toast,
  tag,
  button,
  action,
  icon,
  profileIcon,
  readingPosition,
  checkbox,
  count,
  details,
  resources,
} from "./ui/dom.js";
declare function acquireVsCodeApi(): { postMessage: (data: unknown) => void };
type Profile = View["profiles"][number];
type Candidate = View["unmanaged"][number];
type Plan = View["plans"][number];
type Row = Plan["rows"][number];

const api = acquireVsCodeApi();
const app = document.querySelector<HTMLElement>("#app")!;
let state: View;
let selected = "";
let windowProfile: string | null = null;
let profileExpiry: number | undefined;
type Mode = "manage" | View["mode"];
let mode: Mode = "manage";
let requestedMode: Mode | undefined;
let previewTarget: string | undefined;
let busy = false;
let activityDismissed = false;
let previewSequence = 0;
let checking: ReturnType<typeof previewProgress> | undefined;
const search = applyFilter();
let error = "";
let focusId = "";
let editor = new Drafts();
const dirty = () => !!enrollment || editor.dirty.size > 0;
let include = { settings: false, extensions: false };
let treeOpen = true;
let filter: Filter = "all";
let disconnectPage: (() => void) | undefined;
let enrollment: "root" | "target" | undefined;
const openExtension = (id: string) => inspect("extension", id);
let extensions = extensionBrowser({}, openExtension);
function inspect(action: "validate" | "guide" | "json" | "extension", id?: string) {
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
  checking = previewProgress(++previewSequence, state, stopChecks, startPreview);
  render(true);
  api.postMessage({ action: "mode", mode, previewId: checking.id });
}
function send(action: string, data: Record<string, unknown> = {}) {
  if (busy || (checking && action === "apply")) return;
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
function setMode(next: Mode, target?: string) {
  if (next === mode) return;
  if (dirty()) {
    warn("Save or discard your profile edits before reviewing changes.");
    return;
  }
  previewTarget = target;
  if (next === "apply") return startPreview();
  const wasChecking = !!checking;
  endPreview(true);
  if (
    next === "import" &&
    (wasChecking || next !== state.mode || (target && (state.force || state.invalidated)))
  ) {
    if (wasChecking) mode = "manage";
    requestedMode = next;
    send("mode", { mode: next });
    return;
  }
  mode = next;
  error = "";
  render(true);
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
function select(p: Candidate) {
  if (dirty()) {
    warn("Save or discard your edits before switching profiles.");
    return;
  }
  endPreview(true);
  previewTarget = undefined;
  selected = p.id;
  treeOpen = false;
  mode = "manage";
  editor = new Drafts();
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
function roleLabel(p: Candidate | Profile) {
  if (!("config" in p)) return p.shared ? "Shared" : "Unmanaged";
  if (p.builtin) return "Built-in";
  if (p.shared) return "Shared";
  return p.role === "root" ? "Root" : p.role === "target" ? "Target" : "Rules only";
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
  const list = el(
    "aside",
    "",
    el("h2", "side-title", mode === "manage" ? "Profiles" : "All targets"),
  );
  function entry(p: Profile | Candidate) {
    const managed = "config" in p;
    const active = mode === "manage" && !treeOpen && selected === p.id;
    const label = roleLabel(p);
    const status =
      p.problems.length ||
      (managed && (p.stateIssue || p.blocked || p.ruleIssues.length || p.issues.length))
        ? "Check"
        : mode !== "manage" && managed && p.affected
          ? "Conflict"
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
    for (const p of state.profiles) if (p.eligible || p.clearing || p.blocked) entry(p);
    if (list.children.length === 1) list.append(note("No configured targets."));
    return list;
  }
  const tree = button(
    "",
    () => {
      if (dirty())
        return warn("Save or discard your definition before opening the inheritance tree.");
      editor = new Drafts();
      treeOpen = true;
      error = "";
      render(true);
    },
    "name tree-entry" + (treeOpen ? " active" : ""),
    "Inheritance tree",
  );
  tree.append(icon("tree"), el("span", "grow", "Inheritance tree"), icon("chevron"));
  if (treeOpen) tree.setAttribute("aria-current", "page");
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
  const heading = div("line profile-title", el("h2", "", p.name), tag(roleLabel(p)));
  heading.dataset.profileLabel = p.id;
  const open = cleanOnly(
    action("json", p.shared ? "Open Default JSON" : "Open JSON", () => inspect("json", p.id)),
  );
  return div("line heading", heading, div("tools", open));
}

function onboard(p: Candidate) {
  const pane = el("main", "", profileTitle(p));
  for (const message of p.problems) pane.append(alertBox(message));
  if (p.shared) {
    pane.append(
      note(
        "This profile uses Default settings. In VS Code’s Profiles editor, switch Settings to an independent copy before adding a definition.",
      ),
    );
    return pane;
  }
  pane.append(
    note(
      p.name +
        " is outside validation, apply and import. Browsing keeps its settings and extensions untouched.",
    ),
  );
  if (p.problems.length) return pane;
  if (p.sharedExtensions)
    pane.append(note("Extensions are shared with Default. Only settings can be updated."));
  pane.append(el("h3", "section-title", "Start managing " + p.name));
  for (const role of ["root", "target"] as const) {
    const root = role === "root";
    const active = enrollment === role;
    const label = "Use as a " + role;
    const option = button(
      "",
      () => {
        enrollment = role;
        include = { settings: false, extensions: false };
        scratch();
        render();
      },
      "option" + (active ? " picked" : ""),
      label,
    );
    const caption = root
      ? "Share current settings and installed extensions with other profiles. A root has no sources."
      : "Inherit from other profiles and keep local overrides. Start with an empty source list.";
    option.append(
      icon(root ? "root" : "profile"),
      div("grow", el("strong", "", label), note(caption)),
      icon(active ? "validate" : "chevron"),
    );
    option.setAttribute("aria-pressed", String(active));
    option.setAttribute("aria-description", caption);
    pane.append(option);
  }
  if (enrollment) {
    const root = enrollment === "root";
    if (!root) {
      const selectResource = (name: "settings" | "extensions") =>
        checkbox(name === "settings" ? "Settings" : "Extensions", include[name], (checked) => {
          include[name] = checked;
          render();
        });
      const options = div("line", selectResource("settings"));
      if (!p.sharedExtensions) options.append(selectResource("extensions"));
      pane.append(
        el("h3", "section-title", "Initialize from current content"),
        options,
        note(
          "Choose what to manage. Unchecked resources stay untouched. Only Marketplace extensions are imported.",
        ),
      );
    }
    const seed = !root && (include.settings || include.extensions);
    const preview =
      state.initial?.id === p.id &&
      state.initial.include.settings === include.settings &&
      state.initial.include.extensions === include.extensions
        ? state.initial.definition
        : undefined;
    if (seed && !preview) {
      pane.append(
        div(
          "tools",
          button("Preview definition", () => send("initialize", { id: p.id, include }), "primary"),
          button("Cancel", discard),
        ),
      );
      return pane;
    }
    const data = seed
      ? preview
      : root
        ? { "profileCombination.root": true }
        : { "profileCombination.sources": [] };
    pane.append(
      div(
        "enrollment",
        el("h3", "", "Definition to save"),
        el("pre", "value", JSON.stringify(data, null, 2)),
        note(
          "Saving keeps current settings and extensions." +
            (root
              ? " Other profiles can use this root."
              : seed
                ? " Review these local declarations before saving."
                : " No resources selected."),
        ),
      ),
      div(
        "tools",
        button(
          "Save definition",
          () => send("enroll", { id: p.id, role: enrollment, initialize: seed }),
          "primary",
        ),
        button("Cancel", discard),
      ),
    );
  }
  return pane;
}
function discard() {
  editor = new Drafts();
  enrollment = undefined;
  error = "";
  render(true);
}
function sharedRules(p: Profile) {
  const base = state.profiles.find((profile) => profile.builtin)!;
  const open = cleanOnly(button("Open Default settings", () => inspect("json", base.id)));
  const panel = el(
    "section",
    "",
    div("line", el("h3", "grow", "Rules from Default"), open),
    note(
      "Global ignores apply to every profile. Shared resources also use Default’s own ignore list.",
    ),
  );
  for (const kind of ["settings", "extensions"] as const) {
    const source = p.builtin ? p.config[kind].ignore : p.sharedIgnore[kind];
    for (const [label, items] of [
      ["Global", state.globalIgnore[kind]],
      [p.builtin ? "Default only" : "Shared with Default", source],
    ] as const) {
      if (!items.length) continue;
      panel.append(
        div(
          "rule-list",
          text(label + " · " + kind),
          ...items.map((v) =>
            kind === "extensions" && typeof v === "string"
              ? extensions.entry(v)
              : el("code", "", Array.isArray(v) ? v.join(" › ") : v),
          ),
        ),
      );
    }
  }
  const rules = Object.keys(state.mergeRules);
  if (rules.length) {
    const group = details("merge-rules", "Custom merge rules", rules.length);
    group.append(el("pre", "value", JSON.stringify(state.mergeRules, null, 2)));
    panel.append(group);
  }
  return panel;
}

function manage(p: Profile) {
  const panel = el("main", "profile-page", profileTitle(p));
  const blocked = p.rebuild?.kind === "blocked" ? p.rebuild.message : undefined;
  for (const problem of [...p.problems, ...p.ruleIssues])
    if (problem !== blocked) panel.append(alertBox(problem));
  if (p.stateIssue) {
    const notice = stateNotice(p, {
      rebuild: () => send("rebuild", { id: p.id }),
      preview: (direction) => setMode(direction, p.id),
      validate: () => inspect("validate"),
      refresh: () => send("refresh"),
    });
    for (const b of notice.querySelectorAll("button")) cleanOnly(b);
    panel.append(notice);
  }
  if (
    p.blocked &&
    p.blocked !== p.stateIssue?.message &&
    !p.ruleIssues.length &&
    !p.problems.length
  ) {
    if (blocked !== p.blocked) panel.append(alertBox(p.blocked));
    if (p.blocked.includes("Rebind"))
      panel.append(
        cleanOnly(
          button("Review binding", () =>
            send("rebind", { id: p.id, config: p.config, part: "metadata" }),
          ),
        ),
      );
  }
  if (p.builtin)
    panel.append(
      note("Built-in source only. Edit application-wide merge rules in Default settings."),
    );
  else if (p.shared)
    panel.append(
      note(
        "Settings are shared with Default. Select independent settings in VS Code Profiles before configuring this target.",
      ),
    );
  else if (p.sharedExtensions)
    panel.append(note("Extensions are shared with Default. Only settings can be updated."));
  const writable =
    !p.problems.length &&
    !p.builtin &&
    !p.shared &&
    (!p.stateIssue || p.stateIssue.kind === "legacy" || p.stateIssue.kind === "corrupt");
  if (writable) {
    profileEditor(panel, p, state, editor, extensions, {
      send,
      scratch,
      select,
      render: () => {
        error = "";
        render();
      },
    });
    if (editor.tab === "extensions")
      for (const issue of p.issues) {
        if (issue.reason === blocked) continue;
        const group = details("issue-" + p.id + issue.reason, issue.reason, issue.ids.length);
        for (const id of issue.ids) group.append(el("code", "chip", id));
        panel.append(group);
      }
  } else panel.append(extensions.inventory(p, state.globalExtensions));
  if (p.builtin || p.shared) panel.append(sharedRules(p));
  else if (writable && editor.tab !== "metadata") {
    const rules = details(
      "shared-" + p.id,
      "Rules from Default",
      state.globalIgnore[editor.tab].length +
        (editor.tab === "settings" ? Object.keys(state.mergeRules).length : 0),
    );
    rules.append(sharedRules(p));
    panel.append(rules);
  }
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
function decision(plan: Plan, row: Row) {
  const node = div("change");
  const title = row.key.startsWith("[")
    ? el("strong", "grow", row.label)
    : extensions.entry(row.key);
  if (row.waitingFor) {
    node.append(title, note("Waiting for a decision in " + row.waitingFor + "."));
    return node;
  }
  if (row.conflict) {
    node.classList.add("conflict");
    node.append(
      div(
        "line",
        tag(row.choice ? "Conflict resolved" : "Conflict"),
        text(row.conflict.join(" → ")),
      ),
    );
  }
  const action = row.skip
    ? "Blocked"
    : !row.choice
      ? "Choose an action"
      : plan.missing.includes(row.key)
        ? "Install"
        : plan.removed.includes(row.key)
          ? "Uninstall"
          : row.choice === "override"
            ? "Local override"
            : row.choice === "delete"
              ? "Removed"
              : row.choice === "defined"
                ? "Use definition"
                : "Inherit";
  const heading = div("line", title, tag(action));
  node.append(
    heading,
    div(
      "columns",
      div("grow", note("Current"), value(row.local, row.key)),
      div(
        "grow",
        note("Source" + (row.provider ? " · " + row.provider : "")),
        value(row.upstream, row.key),
      ),
    ),
  );
  if (row.skip) node.append(alertBox(row.skip));
  node.append(
    div(
      "columns",
      div("grow", note("Definition"), value(row.defined, row.key)),
      div(
        "grow",
        note(state.mode === "apply" ? "After apply" : "Next apply"),
        row.choice ? value(row.result, row.key) : text("Choose an action"),
      ),
    ),
  );
  if (row.localChange) node.append(tag("Current content changed"));
  if (row.definitionChange) node.append(tag("Definition changed"));
  if (row.sourceChange) node.append(tag("Source changed"));
  if (state.mode === "import" && !state.force) {
    if (row.protectedChild)
      node.append(
        alertBox(
          "Inheriting this value would replace the ignored item " +
            row.protectedChild +
            ". Keep the local value or ignore the parent.",
        ),
      );
    else if (row.preventRemove)
      node.append(note("A removal rule here would also cover an ignored item."));
    const controls = div("tools decisions");
    for (const choice of ["defined", "inherit", "override", "delete"] as const) {
      const label = {
        defined: "Use definition",
        inherit: "Inherit",
        override: "Keep current as override",
        delete: "Remove & block inheritance",
      }[choice];
      const id = JSON.stringify([plan.id, row.key, choice]);
      const b = button(
        label,
        () => {
          focusId = id;
          send("choose", { id: plan.id, key: row.key, choice });
        },
        choice === row.choice ? "picked" : "",
        label + " · " + row.label,
      );
      b.disabled =
        (choice === "delete" && !!row.preventRemove) ||
        (choice === "override" && row.local === undefined) ||
        ((choice === "defined" || choice === "inherit") && !!row.protectedChild);
      b.setAttribute("aria-pressed", String(choice === row.choice));
      b.dataset.choice = id;
      controls.append(b);
    }
    const ignore = button(
      "Ignore",
      () => {
        focusId = JSON.stringify([plan.id, row.key, "undo"]);
        send("choose", { id: plan.id, key: row.key, choice: "ignore" });
      },
      "",
      "Ignore in " + plan.name + " · " + row.label,
    );
    ignore.disabled = !!row.ignoreProblem;
    ignore.title = row.ignoreProblem ?? "Keep this item local and out of future operations.";
    ignore.dataset.choice = JSON.stringify([plan.id, row.key, "ignore"]);
    controls.append(ignore);
    node.append(controls);
    if (row.ignoreProblem) node.append(note(row.ignoreProblem));
  }
  return node;
}
function applyDetails(part: HTMLElement, plan: Plan) {
  const { summary } = plan;
  const skipped = summary.skips.length > 0;
  if (skipped) {
    part.append(
      alertBox("Skipped · This profile will keep its settings, extensions and baseline."),
    );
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
    if (plan.baseline && !checking) part.append(note("The comparison baseline will be updated."));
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
        ...(change.replacesLocal ? [note("Replaces a local change.")] : []),
      );
      item.dataset.anchor = JSON.stringify([plan.id, change.path]);
      group.append(item);
    }
    part.append(group);
  }
  applyExtensions(part, plan, extensions, checking);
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
        plan.clearing
          ? "Root"
          : plan.summary.skips.length
            ? "Skipped"
            : pending
              ? checking?.stopped
                ? "Not checked"
                : "Checking"
              : state.mode === "apply"
                ? "Apply"
                : "Import",
      ),
    ),
    chain(plan),
  );
  part.id = "target-" + plan.id;
  part.querySelector("h2")!.dataset.anchor = plan.id;
  if (state.mode === "apply" && !plan.clearing) {
    applyDetails(part, plan);
    return part;
  }
  for (const msg of plan.notes) part.append(note(msg));
  if (plan.baseline) part.append(note("The comparison baseline will be updated."));
  if (plan.newIgnores.length) {
    part.append(
      el("h3", "", "Ignore on confirmation"),
      note("These items will stay local. Downstream previews already reflect this choice."),
    );
    for (const item of plan.newIgnores) {
      const undo = button(
        "Undo",
        () => {
          focusId = JSON.stringify([plan.id, item.key, "ignore"]);
          send("undoIgnore", { id: plan.id, key: item.key });
        },
        "",
        "Undo ignore · " + item.label,
      );
      undo.dataset.choice = JSON.stringify([plan.id, item.key, "undo"]);
      part.append(
        div(
          "chip",
          item.key.startsWith("[") ? el("code", "grow", item.label) : extensions.entry(item.key),
          undo,
        ),
      );
    }
  }
  const groups = {
    review: "Review",
    new: "New requirements",
    unchanged: "Unchanged · manage overrides",
  };
  for (const key of ["review", "new", "unchanged"] as const) {
    const rows = plan.rows.filter((r) => r.group === key);
    if (!rows.length) continue;
    const parent =
      key === "review"
        ? part
        : details(
            plan.id + key,
            groups[key],
            rows.length,
            key === "new" && previewTarget === plan.id,
          );
    for (const row of rows) parent.append(decision(plan, row));
    if (parent !== part) part.append(parent);
  }
  if (plan.missing.length)
    part.append(
      extensions.group(
        "missing-" + plan.id,
        "Missing in " + plan.name,
        plan.missing,
        true,
        plan.name,
      ),
    );
  if (!plan.rows.length && !plan.newIgnores.length) part.append(note("No item changes."));
  return part;
}
function review() {
  const pane = el("main");
  const applying = state.mode === "apply";
  pane.append(
    applying
      ? div("line heading", el("h2", "", "Apply definitions"), search.label)
      : el("h2", "", "Import current settings"),
    note(
      applying
        ? "Apply replaces unimported changes across managed profiles on this desktop. Edit definitions or import current settings first to keep them."
        : "Record local changes in definitions. Current settings and installations stay unchanged until you apply.",
    ),
    ...(!applying
      ? [
          checkbox("Force import across all managed targets", state.force, (enabled) =>
            send("force", { enabled }),
          ),
        ]
      : []),
  );
  if (applying) {
    if (checking && !checking.stopped)
      pane.append(
        note(
          "VS Code may download missing extensions into a temporary folder to check dependencies. Your profiles stay unchanged during preview.",
        ),
      );
    pane.append(search.caption);
  }
  for (const warning of state.warnings) pane.append(alertBox(warning));
  if (state.invalidated)
    pane.append(alertBox("This preview is no longer valid. Refresh to review the latest changes."));
  if (state.globalExtensions.length)
    pane.append(extensions.group("global", "Managed globally by VS Code", state.globalExtensions));
  if (state.errors.length) {
    pane.append(alertBox("Fix these issues and refresh before committing changes."));
    for (const issue of state.errors) {
      const problem = div("line problem", el("strong", "", issue.name), text(issue.message));
      if (!state.plans.some((p) => p.id === issue.id)) problem.id = "target-" + issue.id;
      problem.append(
        button("Manage", () => {
          select(state.profiles.find((p) => p.id === issue.id)!);
        }),
      );
      pane.append(problem);
    }
  }
  if (state.conflicts.length) {
    pane.append(div("line", el("h3", "grow", "Resolve conflicts below")));
    for (const conflict of state.conflicts)
      pane.append(note(conflict.path.join(" → ") + " · " + conflict.key));
  }
  if (!state.plans.length && !state.errors.length)
    pane.append(
      note(
        "No configured targets. Add profileCombination.root or profileCombination.sources to a local user settings file.",
      ),
    );
  for (const plan of state.plans) pane.append(changes(plan));
  if (applying) search.attach(pane);
  if (checking) {
    pane.append(checking.footer);
    return pane;
  }
  if (state.plans.length) {
    pane.append(
      note(
        "The baseline may contain readable values and sync even if the original setting is excluded. Check this device’s installations before importing. There is no undo.",
      ),
    );
    const apply = button(
      applying ? "Apply definitions" : "Import current settings",
      () => send("apply", { mode: state.mode }),
      "primary",
    );
    apply.disabled = !state.canApply || (applying && !state.prepared);
    const status =
      state.invalidated || state.errors.length
        ? "Blocked"
        : state.pending
          ? state.pending + (state.pending === 1 ? " choice remaining" : " choices remaining")
          : state.ready +
            (state.ready === 1 ? " profile ready" : " profiles ready") +
            (state.ready < state.plans.length
              ? " · " + (state.plans.length - state.ready) + " skipped"
              : "");
    if (applying && !state.prepared && !state.errors.length)
      pane.append(
        div(
          "footer",
          text("Refresh to check the current plan."),
          button("Check again", startPreview),
        ),
      );
    else pane.append(div("footer", text(status), apply));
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
        action("validate", "Validate", () => inspect("validate"), "", "Validate Configuration"),
        action("guide", "CLI Guide", () => inspect("guide"), "", "Show CLI Guide"),
        cleanOnly(action("refresh", "", () => send("refresh", { mode }), "refresh", "Refresh")),
      ),
    ),
  );
  const nav = el("nav");
  for (const [name, label] of [
    ["manage", "Manage"],
    ["apply", "Apply definitions"],
    ["import", "Import current settings"],
  ] as const) {
    const tab = action(name, label, () => setMode(name), mode === name ? "tab active" : "tab");
    if (mode === name) tab.setAttribute("aria-current", "page");
    nav.append(tab);
  }
  top.append(nav);
  return top;
}

function render(reset = false) {
  disconnectPage?.();
  disconnectPage = undefined;
  const candidate = state.unmanaged.find((p) => p.id === selected);
  const profile = state.profiles.find((p) => p.id === selected);
  if (!candidate && !profile) {
    selected = "";
    treeOpen = true;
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
  else if (!treeOpen && candidate) page = onboard(candidate);
  else if (!treeOpen && profile) {
    page = manage(profile);
  } else {
    const tree = treePage(
      state,
      selected,
      select,
      filter,
      (next) => {
        filter = next;
        render();
      },
      () => send("rebuildAll"),
    );
    disconnectPage = tree.disconnect;
    page = tree.page;
  }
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
  } else if (focusId) {
    for (const b of app.querySelectorAll<HTMLButtonElement>("button[data-choice]"))
      if (b.dataset.choice === focusId) b.focus({ preventScroll: true });
    focusId = "";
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
      windowProfile?: string | null;
    }>,
  ) => {
    const message = event.data;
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
    const reset =
      (!!checking && !checking.received) ||
      !!message.mode ||
      !!requestedMode ||
      (!!message.view && !!enrollment);
    endPreview(false);
    busy = false;
    app.removeAttribute("aria-busy");
    error = message.error ?? "";
    if (message.error || message.mode) previewTarget = undefined;
    if (requestedMode && message.view) {
      mode = requestedMode;
      window.scrollTo(0, 0);
    }
    requestedMode = undefined;
    if (message.mode) mode = message.mode;
    if (message.listings) extensions = extensionBrowser(message.listings, openExtension);
    if (
      message.view?.initial &&
      enrollment === "target" &&
      message.view.initial.id === selected &&
      !message.mode &&
      !requestedMode
    ) {
      state = message.view;
      render();
      return;
    }
    if (message.view) {
      if (
        message.view.settingsReview?.kind !== "import" ||
        state?.settingsReview?.kind !== "import"
      )
        editor.choices = {};
      state = message.view;
      if (mode !== "manage") mode = state.mode;
      if (!message.error && editor.saving) editor.finish(editor.saving);
      enrollment = undefined;
    }
    editor.saving = undefined;
    if (message.mode && dirty()) {
      mode = "manage";
      error = "Save or discard your profile edits before reviewing changes.";
    }
    if (!dirty() && message.mode === "apply" && message.view && !message.view.prepared)
      return startPreview();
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
