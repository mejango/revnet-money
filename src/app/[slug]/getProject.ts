import { ProjectOperation } from "@/lib/bendystraw/operations";
import { PREVIEW_READ, queryBendystraw } from "@/lib/bendystraw/query.server";
import type { ProjectQuery } from "@/lib/bendystraw/types";
import { indexedProjectStatus, type IndexedReadResult } from "@/lib/projectIndexStatus";
import { fillIndexedMetadata } from "@/lib/projectMetadataFill.server";
import { cachedIndexedDisplay, displayFamily } from "@/lib/server/projectDisplayCache";
import { cache } from "react";

async function readIndexedProject(
  projectId: number,
  chainId: number,
  preview: boolean,
): Promise<IndexedReadResult<NonNullable<ProjectQuery["project"]>>> {
  try {
    return await cachedIndexedDisplay(
      [displayFamily("project", preview), chainId, projectId],
      async () => {
        const result = await queryBendystraw(
          chainId,
          ProjectOperation,
          { projectId, chainId, version: 6 },
          preview ? PREVIEW_READ : {},
        );
        if (!result.project) return { data: null, status: "missing" };
        // The row's name/logo can be null when the indexer's metadata fetch missed;
        // the page title, description, and link-preview card all read from here.
        const project = (await fillIndexedMetadata([result.project]))[0];
        return { data: project, status: indexedProjectStatus(project) };
      },
    );
  } catch {
    return { data: null, status: "unavailable" };
  }
}

const getNormalizedIndexedProject = cache((projectId: number, chainId: number) =>
  readIndexedProject(projectId, chainId, false),
);

// Normalize before React's argument comparison, not only before the request:
// metadata receives a bigint while the fallback and preview callers use numbers.
export function getIndexedProject(projectId: number | bigint, chainId: number) {
  return getNormalizedIndexedProject(Number(projectId), chainId);
}

export const getProject = cache(
  async (projectId: number | bigint, chainId: number) =>
    (await getIndexedProject(projectId, chainId)).data,
);

/** The same read for the gated preview routes: the indexer is asked once. */
export const getPreviewProject = cache(
  async (projectId: number, chainId: number) =>
    (await readIndexedProject(projectId, chainId, true)).data,
);
