import type { View } from "../review.js";
import { alertBox, button, div, el, note, profileIcon } from "./dom.js";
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
  select: (p: Profile) => void,
  confirm: () => void,
) {
  const status = p.unmanage;
  if (!status) return;

  const area = el("section", "stop-management");
  area.setAttribute("aria-label", "Stop managing this profile");
  const trigger = button("Stop managing…", review, "stop-button");
  trigger.prepend(profileIcon("circle-slash"));
  const dependents = profiles.filter((other) => status.dependents.includes(other.id));
  const { problem } = status;
  function update() {
    const changed = sections.filter((key) => editor.dirty.has(key)).map((key) => labels[key]);
    trigger.disabled = !!(changed.length || dependents.length || problem);
    const description = div("grow", el("h3", "", "Stop managing this profile"));
    if (!trigger.disabled)
      description.append(
        note("Remove the definition. Keep your settings and installed extensions."),
      );
    area.replaceChildren(div("line stop-row", description, trigger));
    if (changed.length)
      area.append(
        alertBox(
          "Save or discard changes in " +
            new Intl.ListFormat("en").format(changed) +
            " before you stop managing this profile.",
        ),
      );
    if (problem) area.append(alertBox(problem));
    if (dependents.length) {
      const links = div("tools");
      for (const user of dependents) {
        const link = button(user.name, () => select(user), "", "Open profile · " + user.name);
        link.prepend(profileIcon(user.icon));
        link.disabled = !!changed.length;
        links.append(link);
      }
      area.append(
        div(
          "alert",
          el("strong", "", "Other profiles use " + p.name + " as a source"),
          note("Remove this source from the following profiles before you stop managing it."),
          links,
        ),
      );
    }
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
