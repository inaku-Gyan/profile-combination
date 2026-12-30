import { config, globalConfig, prefix, reason } from "../config.js";
import {
  fieldSpecs,
  initialText,
  parseField,
  type Field,
  type FieldSource,
} from "../jsonFields.js";
import { details, div, el, note } from "./dom.js";

const descriptions = {
  override: ["Setting overrides", "Set local values. Delete a key to follow its source."],
  ignore: ["Ignore", "Keep these settings local, even when missing."],
  remove: ["Remove & block inheritance", "Remove these settings on Apply."],
  settingsIgnore: ["Ignored settings", "Use setting names or arrays of literal keys."],
  extensionsIgnore: ["Ignored extensions", "Use extension IDs in publisher.name format."],
  mergeRules: ["Custom merge rules", "Choose replace, shallow or deep for each setting."],
} as const;

export function jsonEditor(field: Field, draft: FieldSource, onChange: () => void) {
  const spec = fieldSpecs[field];
  const [label, description] = descriptions[field];
  const input = el("textarea", "json-input");
  input.id = "json-" + field;
  input.spellcheck = false;
  input.value = draft.values[field] || initialText(spec);
  const minimum =
    field === "mergeRules"
      ? 7
      : spec.type === "array" && spec.parent === prefix + "settings"
        ? 3
        : 5;
  input.rows = Math.max(minimum, Math.min(14, input.value.split("\n").length));
  input.setAttribute("aria-label", label);
  const caption = el("label", "json-label", label);
  caption.htmlFor = input.id;
  const help = note(description);
  help.id = input.id + "-help";
  const error = el("div", "json-error");
  error.id = input.id + "-error";
  error.setAttribute("aria-live", "polite");
  input.setAttribute("aria-describedby", help.id + " " + error.id);
  const heading = div("line", caption, el("span", "muted", "JSONC " + spec.type));
  const panel = div("json-field", heading, help, input, error);
  function validate(submit = false) {
    if (submit && !input.value.trim()) {
      input.value = initialText(spec);
      // Keep an explicit clear distinguishable from an untouched [] or {}.
      draft.values[field] = "";
    }
    try {
      const { value } = parseField(input.value, spec);
      if (value !== undefined) {
        const group = { [spec.key]: value };
        if (spec.parent === prefix + "settings") config({ settings: group });
        else globalConfig({ [spec.parent]: group });
      }
      error.textContent = "";
      input.removeAttribute("aria-invalid");
      return true;
    } catch (e) {
      error.textContent = reason(e);
      input.setAttribute("aria-invalid", "true");
      return false;
    }
  }
  input.oninput = () => {
    input.removeAttribute("aria-invalid");
    error.textContent = "";
    draft.values[field] = input.value;
    onChange();
  };
  input.onblur = () => validate();
  return { panel, input, validate };
}

export function mergeExample() {
  const example = details("merge-example", "Merge rule example");
  example.append(
    note(
      "Replace the entire value, merge direct keys with shallow, or merge nested objects with deep. Use children for exceptions.",
    ),
    el(
      "pre",
      "value",
      JSON.stringify(
        {
          "files.associations": "replace",
          "example.options": { strategy: "shallow", children: { "ui.palette": "deep" } },
        },
        null,
        2,
      ),
    ),
  );
  return example;
}
