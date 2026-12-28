import type { Listings } from "../listings.js";
import type { View } from "../review.js";
import { button, details, div, el, icon, note } from "./dom.js";

type Profile = View["profiles"][number];

export function extensionBrowser(listings: Listings, open: (id: string) => void) {
  function entry(id: string, badge?: HTMLElement) {
    const { name, icon: src } = listings[id.toLowerCase()] ?? {};
    const label = name ? name + " · " + id : id;
    const b = button("", () => open(id), "extension", "Open extension details · " + label);
    const image = el("span", "art", icon("extension"));
    if (src) {
      const img = el("img");
      img.alt = "";
      img.loading = "lazy";
      img.onerror = () => image.replaceChildren(icon("extension"));
      img.src = src;
      image.replaceChildren(img);
    }
    const description = div("grow");
    if (name) description.append(el("strong", "", name));
    description.append(el("code", "", id));
    b.append(image, description);
    if (badge) b.append(badge);
    b.append(icon("external"));
    return b;
  }

  function group(key: string, label: string, ids: string[], show = false, missingIn?: string) {
    const node = details(key, label, ids.length, show);
    node.classList.add("extension-group");
    if (label === "Missing" || missingIn) {
      node.classList.add("missing");
      node.append(
        note(
          (missingIn
            ? "Preview Apply definitions to verify Marketplace availability for " + missingIn + ". "
            : "") + "Opening details does not switch profiles.",
        ),
      );
    }
    for (const id of ids)
      node.append(entry(id, missingIn ? el("span", "warning tag", "Pending apply") : undefined));
    return node;
  }

  function inventory(p: Profile, global: string[], heading = true) {
    const area = el("section", "inventory");
    const input = el("input");
    input.type = "search";
    input.placeholder = "Filter by name or ID";
    input.setAttribute("aria-label", "Filter extensions by name or ID");
    const list = div("groups");
    const preview = !p.rebuild || (p.rebuild.kind === "different" && p.rebuild.canApply);
    const groups = [
      ["Missing", p.missing, true],
      [
        p.sharedExtensions ? "Shared with Default" : p.stateIssue ? "Installed" : "Owned",
        p.owned,
        true,
      ],
      ["Inherited", p.inherited, true],
      ["Provided locally · unmanaged", p.local, false],
      ["Ignored locally", p.ignoredInstalled, false],
      ["Provided globally", global, false],
    ] as const;
    function filter() {
      const query = input.value.trim().toLowerCase();
      list.replaceChildren();
      for (const [label, ids, show] of groups) {
        const matches = ids.filter(
          (id) => id.includes(query) || listings[id]?.name?.toLowerCase().includes(query),
        );
        if (!matches.length) continue;
        const key = JSON.stringify([p.id, label, !!query]);
        list.append(
          group(
            key,
            label,
            matches,
            show || !!query,
            label === "Missing" && preview ? p.name : undefined,
          ),
        );
      }
      if (p.extensionIssue)
        list.prepend(
          note("The installed extension list is unavailable. Check the profile and refresh."),
        );
      else if (!list.childElementCount)
        list.append(note(query ? "No matching extensions." : "No extensions to show."));
    }
    area.append(
      div(
        "line heading",
        heading ? el("h3", "", "Extensions") : "",
        el("label", "filter", icon("search"), input),
      ),
      list,
    );
    input.oninput = filter;
    filter();
    return area;
  }
  function matches(id: string, query: string) {
    return id.includes(query) || listings[id]?.name?.toLowerCase().includes(query);
  }
  return { entry, group, inventory, matches };
}
