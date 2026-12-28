import type { Config } from "../config.js";
import { extensionId } from "../identifiers.js";
import { expand } from "../requirements.js";
import type { extensionSources, providedExtensions } from "../profileExtensions.js";

export const groups = [
  "Inherit",
  "Install",
  "Remove",
  "Ignore",
  "Extra",
  "Awaiting checks",
  "Unmanaged",
  "Protected",
] as const;
export const ruleKeys = ["install", "remove", "ignore"] as const;
export type Rule = (typeof ruleKeys)[number];
export type ExtensionRow = {
  id: string;
  group: (typeof groups)[number];
  origin: string;
  status: "Missing" | "To remove" | "Extra" | "Pending" | "Blocked" | "";
  local: boolean;
};

// A dependency can appear in Install without an explicit rule. Compare the
// declarations themselves so menu counts match the IDs that will change.
export function ruleMoves(
  rules: Config["extensions"],
  selected: ReadonlySet<string>,
  root: boolean,
) {
  const moves = new Map<Rule | "clear", Set<string>>();
  if (!selected.size) return moves;
  const clear = new Set<string>();
  for (const key of ruleKeys) {
    const add = new Set(selected);
    for (const id of rules[key]) if (add.delete(id)) clear.add(id);
    if (add.size && (!root || key === "ignore")) moves.set(key, add);
  }
  if (clear.size) moves.set("clear", clear);
  return moves;
}

export function moveRules(
  rules: Config["extensions"],
  ids: ReadonlySet<string>,
  to: Rule | "clear",
) {
  for (const key of ruleKeys) rules[key] = rules[key].filter((id) => !ids.has(id));
  if (to !== "clear") rules[to].push(...ids);
}

export function extensionRows(
  input: ReturnType<typeof extensionSources>,
  provided: ReturnType<typeof providedExtensions>,
  rules: Config["extensions"],
  managed: boolean,
) {
  const installed = new Map(input.installed.map((item) => [item.id, item]));
  const global = new Map(provided.protected.map((item) => [item.id, item]));
  const builtin = new Set([...provided.builtin, extensionId]);
  const install = new Set(rules.install),
    remove = new Set(rules.remove),
    ignore = new Set(rules.ignore);
  const globalIgnore = new Set(provided.ignored);
  const blocked = new Set([...input.removed.filter((id) => !install.has(id)), ...remove]);
  const direct = [...install, ...Object.keys(input.sources)];
  const required = expand(
    {
      installed,
      global,
      builtin,
      ignored: new Set([...ignore, ...globalIgnore]),
      probes: new Map(),
    },
    direct,
    blocked,
  );
  const ids = new Set([
    ...direct,
    ...remove,
    ...ignore,
    ...required.ids,
    ...required.contradictions.keys(),
    ...required.problems.keys(),
    ...installed.keys(),
    ...global.keys(),
  ]);
  const missing = [...required.ids].filter((id) => !installed.has(id));
  const pending = !!(
    input.error ||
    missing.length ||
    required.contradictions.size ||
    required.problems.size ||
    input.installed.some((e) => !e.verified) ||
    provided.protected.some((e) => !e.verified)
  );
  // Propagate local ownership through packs and dependency cycles.
  const local = new Set(install);
  const children = new Map<string, string[]>();
  for (const [id, via] of required.reasons)
    for (const { parent } of via) {
      const list = children.get(parent) ?? [];
      list.push(id);
      children.set(parent, list);
    }
  for (const id of local)
    for (const child of children.get(id) ?? []) if (!input.sources[child]) local.add(child);
  const rows: ExtensionRow[] = [];
  for (const id of ids) {
    const ext = installed.get(id);
    const own = install.has(id) || remove.has(id) || ignore.has(id);
    const guarded = global.has(id)
      ? "Provided globally"
      : builtin.has(id) || ext?.protected
        ? "Protected by VS Code"
        : ext?.origin === "manual"
          ? "Local installation"
          : globalIgnore.has(id)
            ? "Ignored globally"
            : "";
    const via = required.reasons
      .get(id)
      ?.map(({ kind, parent }) => (kind === "dependency" ? "Required by " : "Member of ") + parent);
    const origin =
      via?.join(", ") || (!own && input.sources[id] ? "From " + input.sources[id] : "");
    const row: ExtensionRow = { id, origin, group: "Unmanaged", status: "", local: own };
    if (guarded) {
      row.group = "Protected";
      row.origin = guarded;
    } else if (ignore.has(id)) row.group = "Ignore";
    else if (remove.has(id)) {
      row.group = "Remove";
      if (ext) row.status = "To remove";
    } else if (required.ids.has(id)) {
      row.group = local.has(id) ? "Install" : "Inherit";
      if (!ext) row.status = input.error ? "Pending" : "Missing";
    } else if (managed) {
      row.group = pending ? "Awaiting checks" : "Extra";
      row.status = pending ? "Pending" : "Extra";
    }
    const problem = required.contradictions.get(id) ?? required.problems.get(id);
    if (problem) {
      if (row.group === "Awaiting checks" || row.group === "Extra") row.group = "Remove";
      row.status = "Blocked";
      row.origin = problem;
    }
    rows.push(row);
  }
  return {
    rows,
    missing: rows.filter((r) => r.status === "Missing").length,
    removing: rows.filter((r) => r.status === "Extra" || r.status === "To remove").length,
    differences: rows.filter((r) => r.status).length,
  };
}
