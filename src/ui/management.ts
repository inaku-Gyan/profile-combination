import type { View } from "../review.js";
import { button, div, el, explain, note, profileIcon } from "./dom.js";
import { labels, sections, type Drafts } from "./drafts.js";

type Profile = View["profiles"][number];

export function roleLabel(p: View["unmanaged"][number] | Profile) {
  if (!("config" in p)) return p.shared || p.sharedExtensions ? "Shared" : "Unmanaged";
  if (p.builtin) return "Built-in";
  return p.role === "root" ? "Root" : p.role === "target" ? "Target" : "Rules only";
}

export function stopManagement(
  p: Profile,
  profiles: Profile[],
  editor: Drafts,
  confirm: () => void,
) {
  const status = p.unmanage;
  if (!status) return;

  const area = el("section", "stop-management");
  area.setAttribute("aria-label", "Stop managing this profile");
  const trigger = button("Stop managing…", review, "stop-button");
  trigger.prepend(profileIcon("circle-slash"));
  // The wrapper receives the native hover even when its button is disabled.
  const target = el("span", "stop-target", trigger);
  const row = div("stop-row", target);
  const dependents = profiles
    .filter((other) => status.dependents.includes(other.id))
    .map((other) => other.name);
  const { problem } = status;
  function update() {
    const changed = sections.filter((key) => editor.dirty.has(key)).map((key) => labels[key]);
    const reasons: string[] = [];
    const names = new Intl.ListFormat("en");
    if (changed.length) reasons.push("Save or discard changes in " + names.format(changed) + ".");
    if (problem) reasons.push(problem);
    if (dependents.length)
      reasons.push("Remove " + p.name + " as a source from " + names.format(dependents) + ".");
    trigger.disabled = reasons.length > 0;
    const message = trigger.disabled
      ? reasons.join("\n")
      : "Remove this profile’s rules and source bindings. Keep the profile, settings and installed extensions.";
    explain(trigger, message);
    target.title = message;
    area.replaceChildren(row);
  }
  function cancel() {
    update();
    trigger.focus();
  }
  function review() {
    const back = button("Cancel", cancel);
    const question = el("strong", "", "Stop managing " + p.name + "?");
    const message = div(
      "stop-confirmation",
      question,
      div(
        "note",
        "This removes the ",
        el("code", "", "profileCombination.*"),
        " rules and clears this profile’s local source bindings. This cannot be undone.",
      ),
      note("The profile, its current settings and installed extensions will stay in place."),
      div("tools", button("Stop managing", confirm, "stop-button"), back),
    );
    message.setAttribute("role", "group");
    message.setAttribute("aria-label", question.textContent);
    message.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    };
    area.replaceChildren(message);
    back.focus();
    message.scrollIntoView({ block: "nearest" });
  }
  update();
  return { area, update };
}
