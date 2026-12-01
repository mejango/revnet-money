import { SuckerGroupOperation } from "@/lib/bendystraw/operations";
import { PREVIEW_READ, queryBendystraw } from "@/lib/bendystraw/query.server";
import type { SuckerGroupQuery } from "@/lib/bendystraw/types";
import { indexedGroupStatus, type IndexedReadResult } from "@/lib/projectIndexStatus";
import { cachedIndexedDisplay, displayFamily } from "@/lib/server/projectDisplayCache";
import { cache } from "react";

// Share successful display reads briefly; failed/incomplete reads remain retryable.
async function readIndexedSuckerGroup(
  suckerGroupId: string,
  chainId: number,
  projectId: number | undefined,
  preview: boolean,
): Promise<IndexedReadResult<NonNullable<SuckerGroupQuery["suckerGroup"]>>> {
  if (!suckerGroupId) return { data: null, status: "not-checked" };
  try {
    return await cachedIndexedDisplay(
      [displayFamily("group", preview), chainId, suckerGroupId, projectId],
      async () => {
        const result = await queryBendystraw(
          chainId,
          SuckerGroupOperation,
          { id: suckerGroupId },
          preview ? PREVIEW_READ : {},
        );
        return {
          data: result.suckerGroup,
          status: indexedGroupStatus(result.suckerGroup, projectId, chainId),
        };
      },
    );
  } catch {
    return { data: null, status: "unavailable" };
  }
}

const getNormalizedIndexedSuckerGroup = cache(
  (suckerGroupId: string, chainId: number, projectId: number | undefined) =>
    readIndexedSuckerGroup(suckerGroupId, chainId, projectId, false),
);

export function getIndexedSuckerGroup(
  suckerGroupId: string,
  chainId: number,
  projectId?: number | bigint,
) {
  return getNormalizedIndexedSuckerGroup(
    suckerGroupId,
    chainId,
    projectId === undefined ? undefined : Number(projectId),
  );
}

export const getSuckerGroup = cache(
  async (suckerGroupId: string, chainId: number, projectId?: number | bigint) =>
    (await getIndexedSuckerGroup(suckerGroupId, chainId, projectId)).data,
);

/** The same read for the gated preview routes: the indexer is asked once. */
export const getPreviewSuckerGroup = cache(
  async (suckerGroupId: string, chainId: number, projectId: number) =>
    (await readIndexedSuckerGroup(suckerGroupId, chainId, projectId, true)).data,
);
