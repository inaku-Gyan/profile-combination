import type { SettingsReview } from "../profileSettings.js";
import { div, el, note, tag } from "./dom.js";

export function comparison(review: SettingsReview, choices: Record<string, string>) {
  const importing = review.kind === "import";
  if (!review.rows.length)
    return div("success settings-comparison", "All managed settings match the saved definition.");
  const heading = importing
    ? "Resolve conflicts, then select Import… to review the diff."
    : "Differences from the saved definition";
  const result = div(
    "settings-comparison",
    div("line", el("strong", "", heading), tag(String(review.rows.length))),
  );
  const table = el("table");
  table.append(
    el(
      "thead",
      "",
      el(
        "tr",
        "",
        ...["Setting", "Current", "Definition", importing ? "Import choice" : "Difference"].map(
          (t) => el("th", "", t),
        ),
      ),
    ),
  );
  function cell(value: unknown) {
    return el(
      "td",
      "",
      value === undefined
        ? el("span", "muted", "Absent")
        : el("code", "value", JSON.stringify(value)),
    );
  }
  const body = el("tbody");
  for (const row of review.rows) {
    const { key, local, defined, label } = row;
    const last = el("td");
    if (importing) {
      const select = el("select");
      select.setAttribute("aria-label", "Resolve " + label);
      for (const [value, name, disabled] of [
        ["", "Choose…", false],
        ["override", "Keep current as override", local === undefined],
        ["defined", "Keep definition", !!row.protectedChild],
        ["inherit", "Inherit", !!row.protectedChild],
        ["delete", "Remove and block", row.preventRemove],
        ["ignore", "Ignore", !!row.ignoreProblem],
      ] as const) {
        const option = el("option", "", name);
        option.value = value;
        option.disabled = disabled;
        select.append(option);
      }
      select.value = choices[key] ?? "";
      select.onchange = () => {
        choices[key] = select.value;
      };
      last.append(select);
      if (row.protectedChild) last.append(note("Preserve ignored " + row.protectedChild + "."));
    } else
      last.append(
        tag(local === undefined ? "Missing" : defined === undefined ? "Extra" : "Changed"),
      );
    const name = el("td", "", el("code", "", label));
    if (importing)
      name.append(
        note("Source · " + (row.upstream === undefined ? "Absent" : JSON.stringify(row.upstream))),
      );
    body.append(el("tr", "", name, cell(local), cell(defined), last));
  }
  table.append(body);
  result.append(table);
  return result;
}
