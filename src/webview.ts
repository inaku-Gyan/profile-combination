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
let mode: "manage" | "sync" = "manage";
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
function setMode(next: typeof mode) {
  if (dirty && next !== "manage") {
    error = "Save or discard your profile edits before reviewing changes.";
    render();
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
  const recovery = state.conflicts.length > 0;
  const list = el(
    "aside",
    "",
    el(
      "h2",
      "small",
      mode === "manage" ? "Local profiles" : recovery ? "Restore profiles" : "Sync targets",
    ),
  );
  for (const p of state.profiles) {
    if (mode === "sync" && !(recovery ? p.affected : p.eligible)) continue;
    const node =
      mode === "manage"
        ? button(p.name, () => select(p), "name" + (p.id === selected ? " active" : ""))
        : checkbox(
            p.name,
            recovery ? p.restore : p.selected,
            (checked) => send(recovery ? "restore" : "target", { id: p.id, checked }),
            !!p.problems.length || (recovery && !p.restorable),
          );
    const row = div("side-entry", node);
    if (p.builtin) row.append(tag("Built-in"));
    if (p.problems.length || p.blocked) row.append(tag("Check"));
    list.append(row);
  }
  if (list.children.length === 1) list.append(note("No configured targets."));
  if (mode === "sync")
    list.append(
      note(
        recovery
          ? "Choose the profiles to restore. Other profiles keep their edits."
          : "Only selected targets apply inheritance.",
      ),
    );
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
function editExclusions(kind: "settings" | "extensions") {
  const panel = div("grow", el("h3", "", kind === "settings" ? "Settings" : "Extensions"));
  const items = draft.exclude[kind];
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
          "Remove exclusion " + name,
        ),
      ),
    );
  }
  const input = el("input");
  input.placeholder = kind === "settings" ? "Setting or JSON path array" : "publisher.extension";
  input.setAttribute("aria-label", "Exclude " + kind);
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
        draft.exclude.settings.push(path);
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
  panel.append(div("tools", input, button("Add", add, "", "Add " + kind + " exclusion")));
  return panel;
}
function manage(p: Profile) {
  const panel = el("main");
  const open = button("Open JSON", () => send("json", { id: p.id }));
  open.disabled = dirty;
  panel.append(div("line", el("h2", "grow", p.name), open));
  if (p.problems.length) {
    for (const msg of p.problems) panel.append(alertBox(msg));
    return panel;
  }
  if (p.builtin || p.shared) {
    panel.append(
      note(
        p.builtin
          ? "Built-in source only. Edit application-wide merge rules in Default settings."
          : "Settings are shared with Default. Select independent settings in VS Code Profiles before configuring this target.",
      ),
    );
    return panel;
  }
  if (p.blocked) {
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
  panel.append(
    el(
      "section",
      "",
      el("h3", "", "Exclusions"),
      div("columns", editExclusions("settings"), editExclusions("extensions")),
    ),
  );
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
    button("Preview sync", () => setMode("sync")),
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
        note("Review values and restore inheritance in Sync preview."),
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
  if (!key.startsWith("[")) return text("Installed");
  return el("code", "value", JSON.stringify(x));
}
function decision(plan: Plan, row: Row) {
  const node = div("change");
  const action = row.skip
    ? "Skipped"
    : row.choice === "override"
      ? "Keep"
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
      div("grow", note("Target"), value(row.local, row.key)),
      div(
        "grow",
        note((plan.restore ? "Restored" : "Source") + (row.provider ? " · " + row.provider : "")),
        value(row.upstream, row.key),
      ),
    ),
  );
  if (row.skip) node.append(alertBox(row.skip));
  if (!plan.restore) {
    const controls = div("tools decisions");
    for (const choice of ["inherit", "override", "delete"] as const) {
      const label =
        choice === "inherit"
          ? row.group === "unchanged" && row.choice !== "inherit"
            ? "Restore inheritance"
            : "Inherit"
          : choice === "override"
            ? "Override"
            : "Delete & exclude";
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
        (choice === "override" && row.local === undefined) ||
        (choice === "inherit" && !!row.protectLocal);
      b.setAttribute("aria-pressed", String(choice === row.choice));
      b.dataset.choice = id;
      controls.append(b);
    }
    node.append(controls);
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
  for (const msg of plan.notes) part.append(note(msg));
  if (plan.config) part.append(el("pre", "value", JSON.stringify(plan.config, null, 2)));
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
  if (!plan.rows.length) part.append(note("No item changes."));
  return part;
}
function review() {
  const pane = el("main");
  const recovery = !!state.conflicts.length;
  if (recovery) {
    pane.append(
      el("h2", "", "Sync stopped"),
      alertBox(
        "Multiple profiles on one path changed. No profiles were written. Choose which definitions to restore.",
      ),
    );
    for (const c of state.conflicts)
      pane.append(
        div(
          "change",
          el("strong", "", c.path.join(" → ")),
          note(c.path[0] + " · " + c.upstream.join(", ")),
          note(c.path.at(-1) + " · " + c.downstream.join(", ")),
        ),
      );
  }
  for (const p of state.profiles) {
    if (p.blocked || p.problems.length)
      pane.append(alertBox(p.name + " · " + (p.blocked ?? p.problems.join(" "))));
  }
  if (!state.plans.length && !recovery)
    pane.append(
      el("h2", "", "No targets selected"),
      note("Choose a target or configure a profile in Manage."),
    );
  for (const plan of state.plans) pane.append(changes(plan));
  if (state.metadata.length)
    pane.append(note("Comparison state only · " + state.metadata.join(", ")));
  if (state.plans.length) {
    pane.append(
      note(
        "State is compressed Base64. It can include previous setting values and sync across devices.",
      ),
    );
    const apply = button(
      recovery ? "Restore definitions" : "Apply changes",
      () => send("apply"),
      "primary",
    );
    apply.disabled = state.pending > 0;
    pane.append(
      div(
        "footer",
        text(
          state.pending
            ? state.pending + (state.pending === 1 ? " choice remaining" : " choices remaining")
            : state.plans.length +
                (state.plans.length === 1 ? " profile ready" : " profiles ready"),
        ),
        apply,
      ),
    );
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
      button("Sync preview", () => setMode("sync"), mode === "sync" ? "tab active" : "tab"),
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
  (event: MessageEvent<{ error?: string; view?: View; mode?: typeof mode }>) => {
    const message = event.data;
    busy = false;
    app.inert = false;
    app.removeAttribute("aria-busy");
    error = message.error ?? "";
    if (message.mode) mode = message.mode;
    if (message.view) {
      state = message.view;
      dirty = false;
    }
    if (state) render();
    else if (error) app.replaceChildren(alertBox(error));
    if (error || state?.results.length) window.scrollTo(0, 0);
  },
);
send("ready");
