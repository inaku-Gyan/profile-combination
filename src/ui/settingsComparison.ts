import type { SettingsReview } from "../profileSettings.js";
import { div, el, tag } from "./dom.js";

export function comparison(review: SettingsReview) {
  if (!review.rows.length)
    return div("success settings-comparison", "All managed settings match the saved definition.");
  const heading = "Differences from the saved definition";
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
        ...["Setting", "Current", "Definition", "Difference"].map((t) => el("th", "", t)),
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
    const { local, defined, label } = row;
    const last = el("td");
    last.append(tag(local === undefined ? "Missing" : defined === undefined ? "Extra" : "Changed"));
    const name = el("td", "", el("code", "", label));
    body.append(el("tr", "", name, cell(local), cell(defined), last));
  }
  table.append(body);
  result.append(table);
  return result;
}
