import type { Reference, Source } from "../config.js";
import type { View } from "../review.js";
import { button, div, el, explain, profileIcon, tag } from "./dom.js";

type Profile = View["profiles"][number];

function reference(p: Profile): Reference {
  if (p.builtin) return { builtin: "default" };
  return p.config.id ? { id: p.config.id } : { profile: p.name };
}

export function refers(r: Reference, p: Profile) {
  if ("builtin" in r) return p.builtin;
  return !p.builtin && ("id" in r ? r.id === p.config.id : p.name === r.profile);
}

export function sourceLabel(r: Reference, p: Profile | undefined) {
  if ("builtin" in r) return "Built-in";
  if ("id" in r) return "ID · " + r.id;
  if (!p) return r.profile;
  return p.config.root ? "Root" : "Target";
}

export function sourceChoices(profiles: Profile[], target: Profile, sources: Source[]) {
  return profiles
    .filter(
      (p) =>
        p.id !== target.id &&
        p.role !== "inactive" &&
        !p.problems.length &&
        !sources.some((s) => refers(s, p)),
    )
    .map((profile) => ({
      profile,
      source: { ...reference(profile), settings: true, extensions: true },
    }));
}

export function sourceMenu(choices: ReturnType<typeof sourceChoices>, add: (s: Source) => void) {
  const trigger = el("button", "add-source", profileIcon("add"), "Add source");
  trigger.type = "button";
  trigger.setAttribute("aria-label", "Add source");
  trigger.setAttribute("aria-haspopup", "menu");
  if (!choices.length) {
    trigger.disabled = true;
    explain(
      trigger,
      "No available sources. Use a managed root or target that is not already in this list.",
    );
    return [trigger];
  }
  explain(
    trigger,
    "Add a source with settings and extensions selected. Review both switches before saving.",
  );

  const menu = div("source-menu");
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Available sources");
  trigger.popoverTargetElement = menu;
  // A top-layer popover can outlive its anchor's visibility in the scrolling panel.
  const visibility = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) return;
    visibility.disconnect();
    if (menu.matches(":popover-open")) menu.hidePopover();
  });
  trigger.ariaExpanded = "false";
  menu.onbeforetoggle = (event) => {
    const open = event.newState === "open";
    trigger.ariaExpanded = String(open);
    if (open) visibility.observe(trigger);
    else visibility.disconnect();
  };
  const items = choices.map(({ profile, source }, i) => {
    const label = sourceLabel(source, profile);
    const item = button("", () => add(source), "", profile.name + " · " + label);
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    item.autofocus = i === 0;
    item.append(profileIcon(profile.icon), el("span", "grow", profile.name), tag(label));
    return item;
  });
  menu.append(...items);
  trigger.onkeydown = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    trigger.click();
    if (e.key === "ArrowUp") items.at(-1)?.focus();
  };
  menu.onkeydown = (e) => {
    if (e.key === "Tab") return menu.hidePopover();
    const i = items.findIndex((item) => item === e.target);
    let next;
    if (e.key === "ArrowDown") next = items[i + 1] ?? items[0];
    else if (e.key === "ArrowUp") next = items.at(i - 1);
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items.at(-1);
    else return;
    e.preventDefault();
    next?.focus();
  };
  return [trigger, menu];
}
