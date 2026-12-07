import "server-only";

import type { IndexedReadResult } from "@/lib/projectIndexStatus";
import { QueryClient } from "@tanstack/query-core";

// Public indexed display data only. A stale fetch waits for its replacement;
// Next's stale-while-revalidate cache could keep an old success through an outage.
const displayCache = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: false },
  },
});

/**
 * Each display read is kept once for pages and once for the gated preview
 * routes, whose indexer reads are not retried. Every key is built by
 * `displayFamily` and invalidation reads `FAMILY_VARIANTS`, so the preview
 * entries are evicted with the page's and a further variant cannot be left out.
 */
const FAMILY_VARIANTS = ["", "preview-"] as const;
type Family = "project" | "group";
type Variant = (typeof FAMILY_VARIANTS)[number];

export const displayFamily = <F extends Family>(family: F, preview: boolean) =>
  `${preview ? "preview-" : ""}${family}` as `${Variant}${F}`;

const isFamily = (key: unknown, family: Family) =>
  FAMILY_VARIANTS.some((variant) => key === `${variant}${family}`);

type DisplayKey =
  | readonly [`${Variant}project`, number, number]
  | readonly [`${Variant}group`, number, string, number | undefined];

class IncompleteIndexedRead extends Error {
  constructor(readonly result: IndexedReadResult<unknown>) {
    super("Indexed display data is incomplete");
  }
}

const MAX_DISPLAY_CACHE_ENTRIES = 2_000;

function trimDisplayCache(): void {
  const cache = displayCache.getQueryCache();
  const all = cache.getAll();
  if (all.length <= MAX_DISPLAY_CACHE_ENTRIES) return;
  const excess = all.length - MAX_DISPLAY_CACHE_ENTRIES;
  const sorted = [...all].sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
  for (let i = 0; i < excess; i++) {
    cache.remove(sorted[i]);
  }
}

/** Missing, incomplete and failed reads must remain retryable on the next request. */
export async function cachedIndexedDisplay<T>(
  key: DisplayKey,
  read: () => Promise<IndexedReadResult<T>>,
): Promise<IndexedReadResult<T>> {
  trimDisplayCache();
  try {
    return await displayCache.fetchQuery({
      queryKey: key,
      queryFn: async () => {
        const result = await read();
        if (result.status !== "available") throw new IncompleteIndexedRead(result);
        return result;
      },
    });
  } catch (error) {
    if (error instanceof IncompleteIndexedRead) return error.result as IndexedReadResult<T>;
    throw error;
  }
}

/**
 * One display read shared by every request for `staleTime`: concurrent callers wait on the same
 * read, and a failed one is never kept. `keep` refuses to retain an answer, such as a partial one.
 * Never for a read that feeds a wallet prompt, an authority check or a proof.
 */
export async function sharedDisplayRead<T>(
  key: readonly unknown[],
  read: () => Promise<T>,
  { staleTime = 30_000, keep }: { staleTime?: number; keep?: (value: T) => boolean } = {},
): Promise<T> {
  trimDisplayCache();
  const queryKey = ["shared", ...key];
  const value = await displayCache.fetchQuery({
    queryKey,
    queryFn: read,
    staleTime,
    gcTime: 2 * staleTime,
  });
  if (keep && !keep(value)) displayCache.removeQueries({ queryKey, exact: true });
  return value;
}

export type ProjectDisplayRef = { chainId: number; projectId: number; groupId?: string };

/**
 * Cancel known affected fills as well as evicting successes. Callers supply a
 * group ID when available so even unresolved peer groups can be identified.
 * Unknown peer groups and other server processes retain the 30s expiry bound.
 */
export function invalidateProjectDisplay(refs: readonly ProjectDisplayRef[]): void {
  const groupIds = new Set(refs.flatMap((ref) => (ref.groupId ? [ref.groupId] : [])));
  for (const ref of refs) {
    for (const variant of FAMILY_VARIANTS) {
      const cached = displayCache.getQueryData<IndexedReadResult<{ suckerGroupId: string }>>([
        `${variant}project`,
        ref.chainId,
        ref.projectId,
      ]);
      if (cached?.data?.suckerGroupId) groupIds.add(cached.data.suckerGroupId);
    }
  }

  displayCache.removeQueries({
    predicate: (query) => {
      const [family, chainId, id, requestedProjectId] = query.queryKey;
      if (family === "shared" && chainId === "onchain-fallback") {
        return refs.some((ref) => ref.chainId === id && ref.projectId === requestedProjectId);
      }
      if (isFamily(family, "project")) {
        return refs.some((ref) => ref.chainId === chainId && ref.projectId === id);
      }
      if (!isFamily(family, "group")) return false;
      // The requested tuple scopes pending groups before membership is known.
      // Never cancel unrelated visitors' in-flight reads to refresh one project.
      if (
        groupIds.has(String(id)) ||
        refs.some((ref) => ref.chainId === chainId && ref.projectId === requestedProjectId)
      )
        return true;
      const result = query.state.data as
        IndexedReadResult<{ projects?: { items?: ProjectDisplayRef[] } }> | undefined;
      return Boolean(
        result?.data?.projects?.items?.some((project) =>
          refs.some(
            (ref) => ref.chainId === project.chainId && ref.projectId === project.projectId,
          ),
        ),
      );
    },
  });
}
