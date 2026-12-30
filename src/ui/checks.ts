import type { CheckProgress } from "../plan.js";
import type { View } from "../review.js";
import { button, div, el } from "./dom.js";

export function previewProgress(
  id: number,
  previous: View,
  resource: "settings" | "extensions",
  stop: () => void,
  retry: () => void,
) {
  const started = Date.now();
  const elapsed = el("span", "elapsed", "0s");
  const timer = window.setInterval(() => {
    elapsed.textContent = Math.floor((Date.now() - started) / 1000) + "s";
  }, 1000);
  const status = el("span", "", "Reading local profiles…");
  status.setAttribute("role", "status");
  const controls = div("line", status, elapsed, button("Stop checks", stop));
  const submit = button("Confirm and apply", () => {}, "primary");
  submit.disabled = true;
  const footer = div("footer checks", controls, submit);
  const loading = el("main", "", el("h2", "", "Apply " + resource), footer);
  let active = new Set<string>();
  let stopped = false;
  function updateRow(row: HTMLElement) {
    const running = !stopped && active.has(row.dataset.checkId!);
    row.classList.toggle("checking", running);
    row.textContent = stopped ? "Not checked" : running ? "Checking…" : "Queued";
  }
  return {
    id,
    previous,
    loading,
    footer,
    received: false,
    get stopped() {
      return stopped;
    },
    stop() {
      stopped = true;
      window.clearInterval(timer);
      status.textContent = "Checks stopped. Review only.";
      status.removeAttribute("title");
      controls.replaceChildren(status, button("Check again", retry));
    },
    row(key: string) {
      const row = el("span", "tag check-status");
      row.dataset.checkId = key;
      updateRow(row);
      return row;
    },
    update(check: CheckProgress) {
      status.textContent =
        check.total === check.checked
          ? "Resolving dependencies…"
          : "Checking " + check.checked + "/" + check.total;
      status.title = check.active.join(", ");
      active = new Set(check.active);
      document.querySelectorAll<HTMLElement>("[data-check-id]").forEach(updateRow);
    },
    dispose: () => window.clearInterval(timer),
  };
}
export type PreviewProgress = ReturnType<typeof previewProgress>;
