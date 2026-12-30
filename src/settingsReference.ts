import {
  controlKey,
  fromSettings,
  globalConfig,
  language,
  object,
  parseSettings,
  prefix,
  sharedKey,
  type SettingPath,
} from "./config.js";
import { builtIn, fixedSharedSettings, sharedSettings } from "./profiles.js";
import type { Snapshot } from "./snapshot.js";
import { builtinMergeRules, defaultStrategy } from "./units.js";

const fixed = [prefix + "*", ...fixedSharedSettings];

// The manager can inspect a dirty VS Code buffer. This reference always describes
// saved rules, even when the user has also edited Default outside the webview.
function savedRules({ catalog, env }: Snapshot) {
  const base = catalog.profiles.get(builtIn)!;
  if (!catalog.savedDefault) {
    if (base.problems.length) return;
    const { shared, globalIgnore, rules } = catalog;
    return { data: base.data, config: base.config, shared, globalIgnore, rules };
  }
  try {
    const data = parseSettings(catalog.savedDefault.text ?? "{}");
    return {
      data,
      config: fromSettings(data, undefined, true),
      shared: sharedSettings(data, env.application),
      ...globalConfig(data),
    };
  } catch {
    return;
  }
}

function exclusions(user: SettingPath[], application: string[], shared: string[]) {
  return {
    user,
    application,
    shared,
    count: { user: user.length, builtin: fixed.length + application.length + shared.length },
  };
}

export function settingsReference(snap: Snapshot) {
  const saved = savedRules(snap);
  if (!saved) return;
  const keys = new Set(snap.env.application);
  const application: string[] = [];
  const shared: string[] = [];
  for (const name of saved.shared) {
    if (controlKey(name) || fixed.includes(name)) continue;
    (keys.has(name) ? application : shared).push(name);
  }
  const present = new Set(Object.keys(saved.data));
  for (const [name, value] of Object.entries(saved.data)) {
    if (language(name) && object(value)) for (const key of Object.keys(value)) present.add(key);
  }
  const global = exclusions(saved.globalIgnore.settings, application.sort(), shared.sort());
  const local = exclusions(
    saved.config.settings.ignore,
    application.filter((key) => present.has(key)),
    shared.filter((key) => present.has(key)),
  );
  return {
    global,
    local,
    rules: saved.rules,
    counts: {
      settingsIgnore: global.count,
      mergeRules: {
        user: Object.keys(saved.rules).length,
        builtin: Object.keys(builtinMergeRules).length,
      },
      ignore: local.count,
    },
  };
}

export type SettingsReference = NonNullable<ReturnType<typeof settingsReference>>;
export type ReferenceSection = keyof SettingsReference["counts"];

export function referenceDocument(reference: SettingsReference) {
  const lines = [
    "// Profile Combination · Saved settings rules",
    "// Read-only. Edit your rules in Default, then save or refresh the manager.",
    "// Counts show saved entries + built-in entries. Overlaps count on both sides.",
    "{",
  ];
  function field(name: string, value: unknown, last = false) {
    const json = JSON.stringify(name) + ": " + JSON.stringify(value, null, 2) + (last ? "" : ",");
    for (const line of json.split("\n")) lines.push("    " + line);
  }
  function excluded(group: SettingsReference["global"]) {
    field("savedIgnore", group.user);
    lines.push('    "alwaysExcluded": [');
    for (const [i, name] of fixed.entries()) {
      const reason =
        name === sharedKey
          ? "VS Code owns the list of shared settings."
          : controlKey(name)
            ? "Keep each profile's definition and legacy state separate."
            : "Leave legacy MCP server commands and credentials in place.";
      lines.push(
        "      " + JSON.stringify(name) + (i + 1 === fixed.length ? "" : ",") + " // " + reason,
      );
    }
    lines.push("    ],");
    lines.push("    // VS Code shares these settings at your request.");
    field("sharedByVSCode", group.shared);
    lines.push("    // VS Code manages these settings for the whole application.");
    field("applicationSettings", group.application, true);
  }
  const settingsIgnore = lines.length;
  lines.push(
    '  "globalExclusions": {',
    "    // Ignore keeps each profile's local value and leaves missing settings absent.",
  );
  excluded(reference.global);
  lines.push("  },", "");
  const mergeRules = lines.length;
  lines.push(
    '  "mergeRules": {',
    "    // Saved rules win. Arrays, scalars and null always replace the whole value.",
  );
  field("fallback", defaultStrategy);
  lines.push(
    '    // "shallow" merges direct keys. "deep" also merges nested object keys.',
    '    "builtIn": {',
  );
  const entries = Object.entries(builtinMergeRules);
  for (const [i, [name, strategy]] of entries.entries()) {
    const saved = Object.hasOwn(reference.rules, name) ? reference.rules[name] : undefined;
    const rule = typeof saved === "string" ? saved : saved?.strategy;
    const nested = typeof saved === "object" && Object.keys(saved.children ?? {}).length;
    const note = rule ? " // Saved rule uses " + rule + (nested ? " with child rules" : "") : "";
    lines.push(
      '      "' + name + '": "' + strategy + '"' + (i + 1 < entries.length ? "," : "") + note,
    );
  }
  lines.push("    },");
  field("saved", reference.rules, true);
  lines.push("  },", "");
  const ignore = lines.length;
  lines.push(
    '  "defaultExclusions": {',
    "    // Default does not supply these settings. Other sources can still supply",
    "    // items in savedIgnore. The automatic protections also apply globally.",
    "    // Only application and shared keys found in Default are shown here.",
  );
  excluded(reference.local);
  lines.push("  }", "}", "");
  return { text: lines.join("\n"), sections: { settingsIgnore, mergeRules, ignore } };
}
