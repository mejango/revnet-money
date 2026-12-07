"use server";

import { isSupportedChainId } from "@/app/constants";
import { invalidateProjectDisplay, type ProjectDisplayRef } from "@/lib/server/projectDisplayCache";

const REFRESH_COOLDOWN_MS = 10_000;
const MAX_COOLDOWN_KEYS = 1_000;
const recentRefreshes = new Map<string, number>();

/** Public display eviction only; callers cannot mutate or authorize project actions here. */
export async function refreshProjectDisplay(refs: readonly ProjectDisplayRef[]): Promise<void> {
  if (
    !Array.isArray(refs) ||
    refs.length === 0 ||
    refs.length > 8 ||
    refs.some(
      (ref) =>
        !ref ||
        !isSupportedChainId(ref.chainId) ||
        !Number.isSafeInteger(ref.projectId) ||
        ref.projectId < 0 ||
        (ref.groupId !== undefined &&
          (typeof ref.groupId !== "string" || ref.groupId.length > 256)),
    )
  ) {
    throw new Error("Invalid project display refresh");
  }
  const now = Date.now();
  const eligible = refs.filter((ref) => {
    const key = `${ref.chainId}:${ref.projectId}:${ref.groupId ?? ""}`;
    const last = recentRefreshes.get(key);
    if (last !== undefined && now - last < REFRESH_COOLDOWN_MS) return false;
    recentRefreshes.delete(key);
    if (recentRefreshes.size >= MAX_COOLDOWN_KEYS) {
      const oldest = recentRefreshes.keys().next();
      if (!oldest.done) recentRefreshes.delete(oldest.value);
    }
    recentRefreshes.set(key, now);
    return true;
  });
  if (eligible.length === 0) return;
  invalidateProjectDisplay(eligible);
}
