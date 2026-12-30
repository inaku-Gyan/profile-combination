import { commands } from "vscode";
import { object } from "./config.js";

const key = "profileCombination.windowProfileIds";

// VS Code exposes the window's native profile ID to menu conditions, but
// not to the stable extension API. The two complementary Manage entries
// in package.json always leave exactly one command in the palette.
async function matches(ids: readonly string[]) {
  await commands.executeCommand("setContext", key, ids);
  const entries: unknown = await commands.executeCommand("_getAllCommands", true);
  if (!Array.isArray(entries)) return;
  const menu = entries.filter(
    (e: unknown) => object(e) && e.command === "profileCombination.manage",
  );
  if (menu.length !== 1 || !object(menu[0])) return;
  if (menu[0].precondition === `currentProfile in '${key}'`) return true;
  if (menu[0].precondition === `currentProfile not in '${key}'`) return false;
}

// Check the last ID first on reveal. Otherwise halve the candidate list
// per round trip. Even the final ID needs a positive match because the
// window can be using a temporary profile outside the catalog.
async function identify(ids: readonly string[], previous?: string) {
  if (previous && ids.includes(previous)) {
    const match = await matches([previous]);
    if (match === undefined) return;
    if (match) return previous;
    ids = ids.filter((id) => id !== previous);
  }
  while (ids.length) {
    const candidates = ids.slice(0, Math.ceil(ids.length / 2));
    const match = await matches(candidates);
    if (match === undefined) return;
    if (match && candidates.length === 1) return candidates[0];
    ids = match ? candidates : ids.slice(candidates.length);
  }
}

export async function windowProfile(ids: readonly string[], previous?: string) {
  try {
    return await identify(ids, previous).finally(() =>
      commands.executeCommand("setContext", key, undefined),
    );
  } catch {
    // This internal command is optional. An unsupported host can still manage profiles.
    return undefined;
  }
}
