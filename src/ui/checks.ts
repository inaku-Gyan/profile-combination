import type { CheckProgress } from "../plan.js";
import { button, div, el, note, text } from "./dom.js";

export function previewProgress(id: number, cancel: () => void) {
  const started = Date.now();
  const elapsed = el("span", "elapsed", "0s");
  const timer = window.setInterval(() => {
    elapsed.textContent = Math.floor((Date.now() - started) / 1000) + "s";
  }, 1000);
  const status = el("strong", "grow", "Reading local profiles…");
  status.setAttribute("role", "status");
  const active = div("check-ids");
  const page = el(
    "main",
    "",
    el("h2", "", "Apply definitions"),
    note("Preparing a read-only preview. No changes have been made to your profiles."),
    div(
      "check-panel",
      div("line", status, elapsed, button("Cancel preview", cancel)),
      div("check-bar"),
      active,
      note(
        "VS Code may download missing extensions into an isolated directory to verify dependencies.",
      ),
    ),
  );
  return {
    id,
    page,
    update(check: CheckProgress) {
      status.textContent =
        check.total === check.checked
          ? "Resolving dependencies…"
          : `Marketplace checks · ${check.checked} of ${check.total} complete`;
      active.replaceChildren(...check.active.map((name) => text(name)));
    },
    dispose: () => window.clearInterval(timer),
  };
}
