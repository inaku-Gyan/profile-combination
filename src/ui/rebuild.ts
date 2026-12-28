import type { View } from "../review.js";
import { action, button, div, el } from "./dom.js";

type Profile = View["profiles"][number];
type Differences = Extract<Profile["rebuild"], { kind: "different" }>;

function quantity(n: number, label: string) {
  return n + " " + label + (n === 1 ? "" : "s");
}

function summary({ missing, extra, settings }: Differences) {
  return [
    missing.length && quantity(missing.length, "missing extension"),
    extra.length && quantity(extra.length, "extra extension"),
    settings.length && quantity(settings.length, "setting difference"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function stateOverview(
  profiles: Profile[],
  select: (p: Profile) => void,
  rebuild: () => void,
) {
  const notices: HTMLElement[] = [];
  const older = profiles.filter((p) => p.stateIssue?.kind === "legacy" && p.rebuild);
  if (older.length) {
    const versions = new Set(
      older.map((p) => p.stateIssue?.kind === "legacy" && "v" + p.stateIssue.version),
    );
    const ready = older.filter((p) => p.rebuild?.kind === "ready").length;
    const remaining = older.length - ready;
    const header = div(
      "line",
      div(
        "grow",
        el(
          "strong",
          "",
          quantity(older.length, "profile") +
            " with older sync state (" +
            [...versions].join(", ") +
            ")",
        ),
        div(
          "",
          ready +
            " ready to rebuild · " +
            remaining +
            (remaining === 1 ? " needs attention" : " need attention"),
        ),
      ),
    );
    if (ready) header.append(button("Rebuild " + quantity(ready, "profile"), rebuild));
    const notice = div("alert state-notice", header);
    for (const p of older) {
      const check = p.rebuild;
      if (!check || check.kind === "ready") continue;
      const label = check.kind === "different" ? "Review differences" : "Review";
      notice.append(
        div(
          "line state-review",
          div(
            "grow",
            el("strong", "", p.name + " · "),
            check.kind === "different" ? summary(check) : check.message,
          ),
          button(label, () => select(p), "", label + " · " + p.name),
        ),
      );
    }
    notices.push(notice);
  }
  for (const p of profiles) {
    const issue = p.stateIssue;
    if (!issue || older.includes(p)) continue;
    const message =
      issue.kind === "corrupt" && p.rebuild
        ? "Damaged sync state · " +
          (p.rebuild.kind === "ready"
            ? "Ready to rebuild individually"
            : p.rebuild.kind === "different"
              ? summary(p.rebuild)
              : p.rebuild.message)
        : issue.message;
    notices.push(
      div(
        "line alert state-notice",
        div("grow", el("strong", "", p.name + " · "), message),
        button("Review", () => select(p), "", "Review " + p.name),
      ),
    );
  }
  return notices;
}

function differences(check: Differences, profile: string) {
  const list = div("state-differences");
  for (const { id, source, via } of check.missing) {
    const origins = [];
    if (source) origins.push(source === profile ? "Required here" : "Inherited from " + source);
    for (const { kind, parent } of via ?? [])
      origins.push((kind === "member" ? "Member of " : "Required by ") + parent);
    list.append(div("", el("code", "", id), " · Missing", ...origins.map((s) => " · " + s)));
  }
  for (const id of check.extra) list.append(div("", el("code", "", id), " · Extra extension"));
  for (const path of check.settings)
    list.append(div("", el("code", "", path), " · Setting differs"));
  return list;
}

export function stateNotice(
  p: Profile,
  controls: {
    rebuild: () => void;
    preview: (mode: View["mode"]) => void;
    validate: () => void;
    refresh: () => void;
  },
) {
  const issue = p.stateIssue!;
  const check = p.rebuild;
  const version = issue.kind === "legacy" ? "Sync state v" + issue.version : "Damaged sync state";
  if (check?.kind === "ready")
    return div(
      "line success state-notice",
      div(
        "grow",
        el("strong", "", version + " · Ready to rebuild"),
        div("", "Managed content matches the definition. Only the sync state will change."),
      ),
      button("Rebuild Sync State", controls.rebuild),
    );
  const notice = div("alert state-notice");
  const tools = div("tools");
  if (check?.kind === "different") {
    notice.append(el("strong", "", version + " · " + summary(check)), differences(check, p.name));
    if (check.canApply)
      tools.append(action("apply", "Preview Apply", () => controls.preview("apply"), "primary"));
    if (check.canImport)
      tools.append(action("import", "Preview Import", () => controls.preview("import")));
    if (tools.childElementCount) {
      notice.append(div("", "Previews include all managed targets and open at " + p.name + "."));
      if (check.missing.length && check.canImport)
        notice.append(
          div(
            "",
            "A first import keeps requirements for missing extensions. Change their rules in the Extensions tab.",
          ),
        );
    } else if (issue.kind === "corrupt")
      notice.append(
        div(
          "",
          "Resolve the differences before rebuilding. Damaged state blocks Apply and Import.",
        ),
      );
    else notice.append(div("", "Resolve the reported issues and refresh before syncing."));
  } else if (check?.kind === "blocked") {
    notice.append(
      el("strong", "", version + " · Cannot verify managed content"),
      div("", check.message),
    );
  } else {
    notice.append(div("", issue.message));
  }
  if (!tools.childElementCount)
    tools.append(
      action("validate", "Validate configuration", controls.validate),
      action("refresh", "Refresh profiles", controls.refresh),
    );
  notice.append(tools);
  return notice;
}
