import {
  IndexedProjectsOperation,
  IndexedSuckerGroupOperation,
  ProjectErc20TickersOperation,
} from "@/lib/bendystraw/operations";
import { projectRefsWhere } from "@/lib/bendystraw/projectRefs";
import { queryBendystraw } from "@/lib/bendystraw/query.server";
import type { IndexedProjectSummary } from "@/lib/bendystraw/types";
import { sharedDisplayRead } from "@/lib/server/projectDisplayCache";
import { NextRequest, NextResponse } from "next/server";

type SearchProject = IndexedProjectSummary & { ticker: string | null };
const MAX_SEARCH_GROUPS = 12;
const SEARCH_CACHE_HEADERS = { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" };

export async function GET(request: NextRequest) {
  const text = (request.nextUrl.searchParams.get("q")?.trim() ?? "").replace(/^\$/u, "");
  if (text.length < 1 || text.length > 64) {
    return NextResponse.json({ projects: [] });
  }

  const numericId = /^\d+$/u.test(text) ? Number(text) : null;
  const validNumericId =
    numericId !== null && Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;

  try {
    const projects = await sharedDisplayRead(
      ["search-projects", text.toLowerCase()],
      async () => {
        const [nameData, idData, tickerData] = await Promise.all([
          queryBendystraw(1, IndexedProjectsOperation, {
            where: {
              AND: [{ version: 6 }, { isRevnet: true }, { name_contains_nocase: text }],
            },
            orderBy: "volumeUsd",
            orderDirection: "desc",
            limit: 32,
            offset: 0,
          }),
          validNumericId === null
            ? null
            : queryBendystraw(1, IndexedProjectsOperation, {
                where: {
                  AND: [{ version: 6 }, { isRevnet: true }, { projectId: validNumericId }],
                },
                orderBy: "volumeUsd",
                orderDirection: "desc",
                limit: 32,
                offset: 0,
              }),
          queryBendystraw(1, ProjectErc20TickersOperation, {
            where: { symbol_contains_nocase: text },
            limit: 100,
            offset: 0,
          }),
        ]);

        const tickerByDeployment = new Map<string, string>();
        for (const event of tickerData.deployErc20Events.items) {
          tickerByDeployment.set(`${event.chainId}:${event.projectId}`, event.symbol);
        }
        const tickerRefs = Array.from(tickerByDeployment.keys()).map((pair) => {
          const [chainId, projectId] = pair.split(":").map(Number);
          return { chainId, projectId, version: 6 };
        });
        const tickerProjects =
          tickerRefs.length > 0
            ? (
                await queryBendystraw(1, IndexedProjectsOperation, {
                  where: {
                    AND: [{ isRevnet: true }, projectRefsWhere(tickerRefs)!],
                  },
                  orderBy: "volumeUsd",
                  orderDirection: "desc",
                  limit: 32,
                  offset: 0,
                })
              ).projects.items
            : [];
        const matchedDeployments = new Map<string, IndexedProjectSummary>();
        const exactTickerProjects = tickerProjects.filter((project) =>
          tickerByDeployment.has(`${project.chainId}:${project.projectId}`),
        );
        for (const project of [
          ...nameData.projects.items,
          ...(idData?.projects.items ?? []),
          ...exactTickerProjects,
        ]) {
          matchedDeployments.set(`${project.chainId}:${project.projectId}`, project);
        }
        const matches: SearchProject[] = Array.from(matchedDeployments.values()).map((project) => ({
          ...project,
          ticker: tickerByDeployment.get(`${project.chainId}:${project.projectId}`) ?? null,
        }));
        const groups = new Map<
          string,
          { representative: SearchProject; members: SearchProject[] }
        >();
        for (const project of matches) {
          const key = project.suckerGroupId ?? `${project.chainId}:${project.projectId}`;
          const group = groups.get(key);
          if (!group) {
            groups.set(key, {
              representative: project,
              members: [project],
            });
          } else {
            group.members.push(project);
            if (BigInt(project.volumeUsd || "0") > BigInt(group.representative.volumeUsd || "0")) {
              group.representative = project;
            }
          }
        }

        // Bound sucker-group fan-out to the highest-volume matches.
        const rankedGroups = Array.from(groups.values())
          .sort((a, b) => {
            const left = BigInt(a.representative.volumeUsd || "0");
            const right = BigInt(b.representative.volumeUsd || "0");
            return right > left ? 1 : right < left ? -1 : 0;
          })
          .slice(0, MAX_SEARCH_GROUPS);

        const completeGroups = await Promise.all(
          rankedGroups.map(async (group) => {
            const id = group.representative.suckerGroupId;
            if (!id) return group;
            try {
              const groupData = await queryBendystraw(1, IndexedSuckerGroupOperation, { id });
              return {
                ...group,
                members:
                  groupData.suckerGroup?.projects?.items?.map((member) => ({
                    ...member,
                    ticker: null,
                  })) ?? group.members,
              };
            } catch {
              return group;
            }
          }),
        );

        return completeGroups.map(({ representative, members }) => ({
          ...representative,
          ticker: representative.ticker ?? members.find((member) => member.ticker)?.ticker ?? null,
          chainIds: Array.from(new Set(members.map((member) => member.chainId))),
        }));
      },
      { staleTime: 15_000 },
    );

    return NextResponse.json({ projects }, { headers: SEARCH_CACHE_HEADERS });
  } catch {
    return NextResponse.json({ projects: [] }, { status: 503 });
  }
}
