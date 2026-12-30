import { check, globalConfig, object, parseSettings, type Document } from "./config.js";
import { fingerprint } from "./graph.js";
import { ruleIssues } from "./ignore.js";
import {
  fieldsFor,
  fieldSpecs,
  initialText,
  parseField,
  type Field,
  type FieldSource,
  type TextSection,
} from "./jsonFields.js";
import { builtIn, type Profile } from "./profiles.js";
import { fieldText, patchFields } from "./ruleText.js";
import { fileOf, snapshot, type Snapshot } from "./snapshot.js";
import { locked, replace, verify, verifyProtection } from "./writes.js";

export function editorSource(p: Profile, part: TextSection): FieldSource {
  const fields = fieldsFor(part, p.config.root || p.id === builtIn);
  const values = p.text && !p.problems.length ? fieldText(p.text, fields) : {};
  // The manager can refresh while the user has an uncommitted draft. Retain
  // the original field presence and comments, independent of other tabs.
  const version = fingerprint([p.id, part, fields, values]);
  for (const field of fields) values[field] ??= initialText(fieldSpecs[field]);
  return { values, version };
}

export function editedRules(p: Profile, part: TextSection, draft: unknown) {
  check(
    !p.problems.length && !p.sharedSettings && !p.sharedExtensions,
    "Repair the profile before editing rules.",
  );
  check(part !== "global" || p.id === builtIn, "Only Default can edit global rules.");
  const root = p.id === builtIn || p.config.root;
  const fields = fieldsFor(part, root);
  const local = part === "settings" && !root;
  check(
    object(draft) && object(draft.values) && (!local || typeof draft.keep === "boolean"),
    "Invalid rules draft.",
  );
  check(Object.keys(draft.values).length === fields.length, "Unexpected rule fields.");
  const source = editorSource(p, part);
  check(
    source.version === draft.version,
    "These rules changed. Discard the draft and review the latest rules.",
  );
  const parsed = new Map<Field, ReturnType<typeof parseField>>();
  for (const field of fields) {
    const raw = draft.values[field];
    check(typeof raw === "string", "Missing " + field + " field.");
    parsed.set(field, parseField(raw, fieldSpecs[field]));
  }
  const original = p.text ?? "{\n}\n";
  const expected = parseSettings(original);
  const edits = new Map<Field, string | undefined>();
  const empty = local && parsed.get("override")!.empty && parsed.get("remove")!.empty;
  for (const [field, input] of parsed) {
    const { parent, key } = fieldSpecs[field];
    const options = expected[parent];
    check(options === undefined || object(options), "Invalid " + parent + ".");
    const exists = !!options && Object.hasOwn(options, key);
    let keep = input.value !== undefined;
    if (empty && (field === "override" || field === "remove")) {
      // Only synthesize a positive declaration when neither key was present.
      keep = !!draft.keep && (exists || (field === "override" && !options?.remove));
    } else if (draft.values[field] === source.values[field]) continue;
    else if (input.empty) keep = false;
    if (keep) {
      if (exists && input.text === source.values[field]) continue;
      const group = options ?? {};
      group[key] = input.value;
      expected[parent] = group;
      edits.set(field, input.text);
    } else if (options && exists) {
      delete options[key];
      edits.set(field, undefined);
    }
  }
  const text = patchFields(original, edits);
  const data = parseSettings(text);
  check(fingerprint(data) === fingerprint(expected), "Could not verify the saved rules.");
  return { text, data, changed: text !== original };
}

function globalConflicts(snap: Snapshot, data: Document) {
  const catalog = { ...snap.catalog, ...globalConfig(data) };
  const conflicts: string[] = [];
  for (const { p, issues } of snap.items.values()) {
    for (const issue of ruleIssues(catalog, p, snap.globalExtensions)) {
      if (
        issues.some(
          (old) =>
            old.field === issue.field && old.key === issue.key && old.message === issue.message,
        )
      )
        continue;
      conflicts.push(p.name + " · " + issue.name + "." + issue.field + " · " + issue.message);
    }
  }
  return conflicts;
}

export async function saveGlobalRules(snap: Snapshot, id: string, draft: unknown) {
  check(id === builtIn, "Only Default can edit global rules.");
  const { env } = snap;
  await locked(env, async () => {
    await verifyProtection(env);
    const current = await snapshot(env);
    verify(snap, current, [id], "settings");
    const { p } = current.items.get(id)!;
    const { text, data, changed } = editedRules(p, "global", draft);
    if (!changed) return;
    const conflicts = globalConflicts(current, data);
    check(!conflicts.length, conflicts.join("\n"));
    await replace(fileOf(p), p.text, text, env);
  });
}
