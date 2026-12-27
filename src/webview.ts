/// <reference lib="dom" />
import type { Config, Reference, Source } from "./config.js";
import type { View } from "./session.js";
declare function acquireVsCodeApi(): { postMessage: (data: unknown) => void };
type Profile = View["profiles"][number];
type Plan = View["plans"][number];
type Row = Plan["rows"][number];

const api = acquireVsCodeApi();
const app = document.querySelector<HTMLElement>("#app")!;
let state: View;
let selected = "";
type Mode = "manage" | View["mode"];
let mode: Mode = "manage";
let requestedMode: Mode | undefined;
let busy = false;
let error = "";
let focusId = "";
let dirty = false;
let draft: Config;
const expanded = new Set<string>();
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...nodes: (Node | string)[]) {
  const element = document.createElement(tag);
  element.className = cls;
  element.append(...nodes);
  return element;
}
const div = (cls: string, ...nodes: (Node | string)[]) => el("div", cls, ...nodes);
const text = (v: string) => el("span", "", v);
const note = (v: string) => div("note", v);
const alertBox = (v: string) => div("alert", v);
const tag = (v: string) => el("span", "tag", v);
function button(label: string, run: () => void, cls = "", title = label) {
  const b = el("button", cls, label);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", run);
  return b;
}
function checkbox(label: string, checked: boolean, run: (v: boolean) => void, disabled = false) {
  const input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  input.disabled = disabled;
  input.onchange = () => run(input.checked);
  return el("label", "check", input, text(label));
}
function send(action: string, data: Record<string, unknown> = {}) {
  if (busy) return;
  busy = true;
  app.setAttribute("aria-busy", "true");
  app.inert = true;
  api.postMessage({ action, ...data });
}
function setMode(next: Mode, id?: string) {
  if (dirty && next !== "manage") {
    error = "Save or discard your profile edits before reviewing changes.";
    render();
    return;
  }
  const operation = next === "restore" ? "restore" : "sync";
  if (operation !== state.mode || id) {
    requestedMode = next;
    send("mode", { mode: operation, id });
    return;
  }
  mode = next;
  error = "";
  window.scrollTo(0, 0);
  render();
}
function scratch() {
  dirty = true;
  const save = document.getElementById("save") as HTMLButtonElement | null;
  if (save) save.disabled = false;
}
function select(p: Profile) {
  if (dirty && selected !== p.id) {
    error = "Save or discard your edits before switching profiles.";
    render();
    return;
  }
  selected = p.id;
  error = "";
  render();
}
function sidebar() {
  const list = el(
    "aside",
    "",
    el(
      "h2",
      "small",
      mode === "restore" ? "Restore profiles" : mode === "sync" ? "All targets" : "Local profiles",
    ),
  );
  for (const p of state.profiles) {
    if (mode === "sync" && !p.eligible && !p.blocked) continue;
    const node =
      mode === "manage"
        ? button(p.name, () => select(p), "name" + (p.id === selected ? " active" : ""))
        : mode === "restore"
          ? checkbox(
              p.name,
              p.restore,
              (checked) => send("restore", { id: p.id, checked }),
              !p.restorable && !p.restore,
            )
          : button(
              p.name,
              () => document.getElementById("target-" + p.id)?.scrollIntoView({ block: "start" }),
              "name",
            );
    const row = div("side-entry", node);
    if (p.builtin) row.append(tag("Built-in"));
    if (mode === "restore" && p.restoreProblem) row.append(note(p.restoreProblem));
    else if (p.problems.length || p.blocked || p.ruleIssues.length) row.append(tag("Check"));
    else if (mode === "sync" && p.affected) row.append(tag("Conflict"));
    list.append(row);
  }
  if (list.children.length === 1) list.append(note("No configured targets."));
  if (mode === "restore")
    list.append(note("Choose one or more profiles to preview. Others keep their edits."));
  return list;
}
function reference(p: Profile): Reference {
  if (p.builtin) return { builtin: "default" };
  return p.config.id ? { id: p.config.id } : { profile: p.name };
}
function refers(r: Reference, p: Profile) {
  if ("builtin" in r) return p.builtin;
  return !p.builtin && ("id" in r ? r.id === p.config.id : p.name === r.profile);
}
function editSources(p: Profile) {
  const list = div("sources");
  function swap(index: number, direction: number) {
    const other = index + direction;
    const a = draft.sources;
    if (other < 0 || other >= a.length) return;
    [a[other], a[index]] = [a[index]!, a[other]!];
    scratch();
    render();
  }
  draft.sources.forEach((s, i) => {
    const linked = state.profiles.find((x) => refers(s, x));
    const label = linked?.name ?? "Missing source";
    const info = "builtin" in s ? "Built-in" : "id" in s ? "ID · " + s.id : "Name · " + s.profile;
    const row = div("source", tag(String(i + 1)), div("grow", el("strong", "", label), note(info)));
    for (const k of ["settings", "extensions"] as const) {
      row.append(
        checkbox(
          k === "settings" ? "Settings" : "Extensions",
          s[k],
          (checked) => {
            s[k] = checked;
            scratch();
          },
          k === "extensions" && p.sharedExtensions && !s[k],
        ),
      );
    }
    const up = button("↑", () => swap(i, -1), "icon", "Move " + label + " up");
    const down = button("↓", () => swap(i, 1), "icon", "Move " + label + " down");
    up.disabled = i === 0;
    down.disabled = i === draft.sources.length - 1;
    row.append(
      div(
        "tools",
        up,
        down,
        button(
          "×",
          () => {
            draft.sources.splice(i, 1);
            scratch();
            render();
          },
          "icon",
          "Remove " + label,
        ),
      ),
    );
    list.append(row);
  });
  const options = el("select");
  options.setAttribute("aria-label", "Available sources");
  for (const candidate of state.profiles) {
    if (
      candidate === p ||
      candidate.problems.length ||
      draft.sources.some((s) => refers(s, candidate))
    )
      continue;
    const option = el(
      "option",
      "",
      candidate.name +
        (candidate.builtin
          ? " (built-in)"
          : candidate.config.id
            ? " · " + candidate.config.id
            : ""),
    );
    option.value = candidate.id;
    options.append(option);
  }
  const add = button("Add source", () => {
    const profile = state.profiles.find((n) => n.id === options.value);
    if (!profile) return;
    const s: Source = { ...reference(profile), settings: true, extensions: !p.sharedExtensions };
    draft.sources.push(s);
    scratch();
    render();
  });
  add.disabled = !options.length;
  list.append(div("tools", options, add));
  return list;
}
function editRules(kind: "settings" | "extensions", field: "ignore" | "remove") {
  const label = field === "ignore" ? "Ignore" : "Remove & block inheritance";
  const panel = div(
    "grow",
    el("h3", "", label),
    note(
      field === "ignore"
        ? "Keep local, even when missing. Sync and restore leave these items alone."
        : "Remove on sync and block inheritance until this rule is cleared.",
    ),
  );
  const items = draft[kind][field];
  for (const [i, entry] of items.entries()) {
    const name = Array.isArray(entry) ? entry.join(" › ") : entry;
    panel.append(
      div(
        "chip",
        el("code", "grow", name),
        button(
          "×",
          () => {
            items.splice(i, 1);
            scratch();
            render();
          },
          "icon",
          "Clear " + field + " rule for " + name,
        ),
      ),
    );
  }
  const input = el("input");
  input.placeholder = kind === "settings" ? "Setting or JSON path array" : "publisher.extension";
  input.setAttribute("aria-label", label + " · " + kind);
  const add = () => {
    const value = input.value.trim();
    if (!value) return;
    if (kind === "settings" && value.startsWith("[")) {
      try {
        const path: unknown = JSON.parse(value);
        if (
          !Array.isArray(path) ||
          !path.length ||
          !path.every((s) => typeof s === "string" && s.length > 0)
        )
          throw new Error();
        draft.settings[field].push(path);
      } catch {
        input.setCustomValidity('Use a path like ["files.exclude","**/*.js"].');
        input.reportValidity();
        return;
      }
    } else items.push(value);
    scratch();
    render();
  };
  input.oninput = () => input.setCustomValidity("");
  input.onkeydown = (e) => {
    if (e.key === "Enter") add();
  };
  panel.append(div("tools", input, button("Add", add, "", "Add " + kind + " " + field + " rule")));
  return panel;
}
function sharedRules(p: Profile) {
  const base = state.profiles.find((profile) => profile.builtin)!;
  const open = button("Open Default settings", () => send("json", { id: base.id }));
  open.disabled = dirty;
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
          ...items.map((v) => el("code", "", Array.isArray(v) ? v.join(" › ") : v)),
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
  const panel = el("main");
  const open = button("Open JSON", () => send("json", { id: p.id }));
  open.disabled = dirty;
  const restore = button("Preview restore", () => setMode("restore", p.id));
  restore.disabled = dirty || !p.restorable;
  panel.append(div("line", el("h2", "grow", p.name), open, restore));
  if (p.restoreProblem) panel.append(note(p.restoreProblem));
  const inventory = el("section", "", el("h3", "", "Installed extensions"));
  for (const [label, ids] of [
    [p.sharedExtensions ? "Shared with Default" : "Owned", p.owned],
    ["Inherited", p.inherited],
    ["Ignored locally", p.ignoredInstalled],
    ["Provided globally", state.globalExtensions],
  ] as const) {
    if (!ids.length) continue;
    inventory.append(extensionList(p.id + label, label, ids));
  }
  if (inventory.children.length > 1) panel.append(inventory);
  if (p.problems.length) {
    for (const msg of p.problems) panel.append(alertBox(msg));
    return panel;
  }
  for (const problem of p.ruleIssues) panel.append(alertBox(problem));
  if (p.builtin || p.shared) {
    panel.append(sharedRules(p));
    panel.append(
      note(
        p.builtin
          ? "Built-in source only. Edit application-wide merge rules in Default settings."
          : "Settings are shared with Default. Select independent settings in VS Code Profiles before configuring this target.",
      ),
    );
    return panel;
  }
  if (p.blocked && !p.ruleIssues.length) {
    panel.append(alertBox(p.blocked));
    if (p.blocked.includes("Rebind"))
      panel.append(button("Review binding", () => send("rebind", { id: p.id, config: draft })));
  }
  if (p.sharedExtensions)
    panel.append(note("Extensions are shared with Default. Only settings can be updated."));
  else if (p.extensionIssue) panel.append(note(p.extensionIssue));
  const alias = el("input");
  alias.placeholder = "Optional";
  alias.value = draft.id;
  alias.oninput = () => {
    draft.id = alias.value;
    scratch();
  };
  panel.append(el("label", "line", "Custom ID", alias));
  panel.append(
    el(
      "section",
      "",
      el("h3", "", "Sources"),
      note("Later sources take priority. Local overrides take precedence."),
      editSources(p),
    ),
  );
  for (const kind of ["settings", "extensions"] as const) {
    panel.append(
      el(
        "section",
        "",
        el("h3", "", kind === "settings" ? "Settings" : "Extensions"),
        div("columns", editRules(kind, "ignore"), editRules(kind, "remove")),
      ),
    );
  }
  panel.append(sharedRules(p));
  const save = button(
    "Save configuration",
    () => send("save", { id: p.id, config: draft }),
    "primary",
  );
  save.id = "save";
  save.disabled = !dirty;
  const discard = button("Discard", () => {
    dirty = false;
    error = "";
    render();
  });
  const controls = div(
    "tools",
    save,
    discard,
    button("Preview sync for all", () => setMode("sync")),
  );
  panel.append(controls);
  const plan = state.plans.find((v) => v.id === p.id);
  if (plan)
    panel.append(
      el(
        "section",
        "",
        el("h3", "", "Inheritance"),
        chain(plan),
        note("Review values and restore inheritance in Sync all."),
      ),
    );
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
  if (!key.startsWith("["))
    return text(x === "gallery" ? "Installed · Marketplace" : "Installed · manual origin");
  return el("code", "value", JSON.stringify(x));
}
function decision(plan: Plan, row: Row) {
  const node = div("change");
  if (row.waitingFor) {
    node.append(
      el("strong", "", row.label),
      note("Waiting for a decision in " + row.waitingFor + "."),
    );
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
    : row.choice === "override"
      ? row.restoreOwn
        ? "Reinstall"
        : "Keep"
      : row.choice === "delete" || (row.choice === "inherit" && row.upstream === undefined)
        ? "Remove"
        : row.local === undefined && row.upstream !== undefined
          ? "Add"
          : row.choice === "inherit"
            ? row.group === "unchanged"
              ? "Inherited"
              : "Update"
            : row.localChange && row.sourceChange
              ? "Both changed"
              : row.localChange
                ? "Local change"
                : row.sourceChange
                  ? "Source change"
                  : "Review";
  const heading = div("line", el("strong", "grow", row.label), tag(action));
  node.append(
    heading,
    div(
      "columns",
      div("grow", note(plan.restore ? "Current" : "Target"), value(row.local, row.key)),
      div(
        "grow",
        note((plan.restore ? "Restored" : "Source") + (row.provider ? " · " + row.provider : "")),
        value(row.upstream, row.key),
      ),
    ),
  );
  if (row.skip) node.append(alertBox(row.skip));
  if (row.restoreOwn)
    node.append(
      note("Previously owned before global sharing. Choose Reinstall to keep it as your own."),
    );
  if (!plan.restore) {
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
    for (const choice of ["inherit", "override", "delete"] as const) {
      const label =
        choice === "inherit"
          ? row.group === "unchanged" && row.choice !== "inherit"
            ? "Restore inheritance"
            : "Inherit"
          : choice === "override"
            ? row.restoreOwn
              ? "Reinstall"
              : "Override"
            : "Remove & block inheritance";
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
        (choice === "override" && row.local === undefined && !row.restoreOwn) ||
        (choice === "inherit" && !!row.protectLocal);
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
    ignore.title =
      row.ignoreProblem ?? "Keep this item local and out of future sync and restore operations.";
    ignore.dataset.choice = JSON.stringify([plan.id, row.key, "ignore"]);
    controls.append(ignore);
    node.append(controls);
    if (row.ignoreProblem) node.append(note(row.ignoreProblem));
  }
  return node;
}
function details(id: string, label: string, count: number) {
  const d = el("details");
  d.open = expanded.has(id);
  d.append(el("summary", "", label + " (" + count + ")"));
  d.ontoggle = () => {
    if (d.open) expanded.add(id);
    else expanded.delete(id);
  };
  return d;
}
function changes(plan: Plan) {
  const part = el(
    "section",
    "plan",
    div("line", el("h2", "grow", plan.name), tag(plan.restore ? "Restore" : "Sync")),
    chain(plan),
  );
  part.id = "target-" + plan.id;
  for (const msg of plan.notes)
    part.append(plan.restore && msg.includes("first time") ? alertBox(msg) : note(msg));
  if (plan.config) {
    const { current, restored } = plan.config;
    for (const key of ["sources", "remove"] as const)
      if (JSON.stringify(current[key]) !== JSON.stringify(restored[key]))
        part.append(configChange(key, current[key], restored[key]));
  }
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
      part.append(div("chip", el("code", "grow", item.label), undo));
    }
  }
  const groups = {
    review: "Review",
    new: "New · inherit together",
    same: "Already present · keep local",
    unchanged: "Unchanged · manage overrides",
  };
  for (const key of ["review", "new", "same", "unchanged"] as const) {
    const rows = plan.rows.filter((r) => r.group === key);
    if (!rows.length) continue;
    const parent = key === "review" ? part : details(plan.id + key, groups[key], rows.length);
    for (const row of rows) parent.append(decision(plan, row));
    if (parent !== part) part.append(parent);
  }
  if (!plan.rows.length && !plan.newIgnores.length) part.append(note("No item changes."));
  return part;
}
function extensionList(id: string, label: string, ids: string[]) {
  const group = details(id, label, ids.length);
  for (const key of ids) group.append(el("code", "value", key));
  return group;
}
function configChange(label: string, before: unknown, after: unknown) {
  return div(
    "change",
    el("strong", "", label),
    div(
      "columns",
      div("grow", note("Current"), el("pre", "value", JSON.stringify(before, null, 2))),
      div("grow", note("Restored"), el("pre", "value", JSON.stringify(after, null, 2))),
    ),
  );
}
function checkpointChanges(metadata: View["metadata"][number]) {
  const part = el(
    "section",
    "plan",
    div("line", el("h2", "grow", metadata.name), tag("Source only")),
    note(
      "Only the recovery point and comparison data will change. Current settings and installations stay as they are.",
    ),
  );
  const list = metadata.initial
    ? details("initial-" + metadata.name, "First recovery point", metadata.changes.length)
    : part;
  for (const change of metadata.changes)
    list.append(
      div(
        "change",
        el("strong", "", change.label),
        div(
          "columns",
          div("grow", note("Previous recovery point"), value(change.before, change.key)),
          div("grow", note("Current value to record"), value(change.after, change.key)),
        ),
      ),
    );
  if (list !== part) part.append(list);
  for (const key of ["sources", "remove", "ignore"] as const) {
    const diff = metadata[key];
    if (diff)
      part.append(
        div("change", el("strong", "", key), el("pre", "value", JSON.stringify(diff, null, 2))),
      );
  }
  return part;
}
function review() {
  const pane = el("main");
  const recovery = state.mode === "restore";
  pane.append(
    el("h2", "", recovery ? "Restore profiles" : "Sync all profiles"),
    note(
      recovery
        ? "Review what will change when each selected definition is recalculated."
        : "Review changes from the top of each inheritance chain. All targets share one confirmation.",
    ),
  );
  if (state.invalidated)
    pane.append(alertBox("This preview is no longer valid. Refresh to review the latest changes."));
  if (state.globalExtensions.length)
    pane.append(extensionList("global", "Managed globally by VS Code", state.globalExtensions));
  if (state.errors.length) {
    pane.append(
      alertBox(
        recovery
          ? "Resolve the issues or deselect the affected profiles."
          : "Sync is blocked. Fix these issues and refresh before applying changes.",
      ),
    );
    for (const issue of state.errors) {
      const problem = div("line problem", el("strong", "", issue.name), text(issue.message));
      if (!state.plans.some((p) => p.id === issue.id)) problem.id = "target-" + issue.id;
      if (!recovery)
        problem.append(
          button("Manage", () => {
            selected = issue.id;
            setMode("manage");
          }),
        );
      pane.append(problem);
    }
  }
  if (state.conflicts.length) {
    pane.append(
      div(
        "line",
        el("h3", "grow", "Resolve conflicts below"),
        button("Preview restore…", () => setMode("restore")),
      ),
    );
    for (const conflict of state.conflicts)
      pane.append(note(conflict.path.join(" → ") + " · " + conflict.key));
  }
  if (!state.plans.length && !state.errors.length)
    pane.append(
      note(
        recovery
          ? "Select a profile to see the changes. Nothing is selected."
          : "No configured profiles or inherited items to sync.",
      ),
    );
  for (const metadata of state.metadata) pane.append(checkpointChanges(metadata));
  for (const plan of state.plans) pane.append(changes(plan));
  if (state.plans.length) {
    pane.append(
      note(
        "Recovery data is readable Base64. It can include previous setting values and sync across devices.",
      ),
    );
    const apply = button(
      recovery ? "Restore selected profiles" : "Apply all changes",
      () => send("apply", { mode: state.mode }),
      "primary",
    );
    apply.disabled = !state.canApply;
    const status =
      state.invalidated || state.errors.length
        ? "Blocked"
        : state.pending
          ? state.pending + " choices remaining"
          : state.plans.length + (state.plans.length === 1 ? " profile ready" : " profiles ready");
    pane.append(div("footer", text(status), apply));
  }
  return pane;
}
function render() {
  const p =
    state.profiles.find((x) => x.id === selected) ??
    state.profiles.find((x) => x.eligible) ??
    state.profiles.find((x) => !x.builtin) ??
    state.profiles[0]!;
  selected = p.id;
  if (!dirty) draft = structuredClone(p.config);
  const refresh = button("Refresh", () => send("refresh"));
  refresh.disabled = dirty;
  const top = el(
    "header",
    "",
    div("line", el("h1", "grow", "Profile Combination"), tag("Local desktop"), refresh),
    el(
      "nav",
      "",
      button("Manage", () => setMode("manage"), mode === "manage" ? "tab active" : "tab"),
      button("Sync all", () => setMode("sync"), mode === "sync" ? "tab active" : "tab"),
      button("Restore", () => setMode("restore"), mode === "restore" ? "tab active" : "tab"),
    ),
  );
  app.replaceChildren(top);
  if (error) app.append(alertBox(error));
  if (state.results.length) {
    const results = div("results");
    results.setAttribute("role", "status");
    for (const r of state.results)
      results.append(div(r.ok ? "success" : "alert", r.name + " · " + r.message));
    app.append(results);
  }
  app.append(div("layout", sidebar(), mode === "manage" ? manage(p) : review()));
  if (focusId) {
    for (const b of app.querySelectorAll<HTMLButtonElement>("button[data-choice]"))
      if (b.dataset.choice === focusId) b.focus({ preventScroll: true });
    focusId = "";
  }
}
window.addEventListener(
  "message",
  (event: MessageEvent<{ error?: string; view?: View; mode?: Mode }>) => {
    const message = event.data;
    busy = false;
    app.inert = false;
    app.removeAttribute("aria-busy");
    error = message.error ?? "";
    if (requestedMode && message.view) {
      mode = requestedMode;
      window.scrollTo(0, 0);
    }
    requestedMode = undefined;
    if (message.mode) mode = message.mode;
    if (message.view) {
      state = message.view;
      if (mode !== "manage" || state.mode === "restore") mode = state.mode;
      dirty = false;
    }
    if (state) render();
    else if (error) app.replaceChildren(alertBox(error));
    if (error || state?.results.length) window.scrollTo(0, 0);
  },
);
send("ready");
