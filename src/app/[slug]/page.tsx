import { CardSkeleton } from "@/components/loading/CardSkeleton";
import { activityPath, activityQuery, parseActivityLink } from "@/lib/activity-link";
import { routeAuditPrompt } from "@/lib/project-audit-prompt";
import { getActivityPreview } from "@/lib/server/activity-preview";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ComponentProps } from "react";
import { LazyTokenPriceChart } from "./components/TokenPrice/LazyTokenPriceChart";
import { V6OverviewTab } from "./components/v6/overview/V6OverviewTab";
import { projectItemsWithFallback } from "./components/v6/shared";
import { getProjectWithFallback } from "./getProjectFallback";
import { getSuckerGroup } from "./getSuckerGroup";
import { ProjectPageBoundary } from "./ProjectRouteContext";
import { projectRouteSnapshot } from "./projectRouteIdentity";
import { resolveProjectRoute } from "./resolveProjectRoute.server";
import { getRulesets } from "./terms/getRulesets";

interface Props {
  params: Promise<{ slug: string }>;
}

/** A shared feed row's link (`?activity=`) previews that row; otherwise the layout's metadata stands. */
export async function generateMetadata({
  params,
  searchParams,
}: Props & {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const activity = parseActivityLink((await searchParams).activity);
  if (!activity) return {};
  const route = await resolveProjectRoute((await params).slug);
  if (!route) return {};
  const { chainId, projectId } = route;
  const shared = await getActivityPreview(chainId, Number(projectId), activity).catch(() => null);
  if (!shared) return {};
  const title = `${shared.title} | ${shared.projectName}`;
  const description =
    [shared.by, shared.note ? `“${shared.note}”` : null].filter(Boolean).join(" ") ||
    `${shared.title} on Revnet.`;
  const url = activityPath(chainId, projectId, activity.chainId, activity.txHash);
  const image = {
    url: `/api/project-og/${chainId}/${projectId}?${activityQuery(activity.chainId, activity.txHash)}`,
    width: 1200,
    height: 630,
    alt: title,
    type: "image/png",
  };
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

async function StartedProjectChart(props: ComponentProps<typeof LazyTokenPriceChart>) {
  const rulesets = await getRulesets(props.projectId, props.chainId).catch(() => null);
  if (!rulesets) return <p role="status">Price history is unavailable.</p>;
  const startDate = rulesets[0]?.start;
  return !startDate || startDate <= Math.floor(Date.now() / 1000) ? (
    <LazyTokenPriceChart {...props} />
  ) : null;
}

export default async function AboutPage(props: Props) {
  const { slug } = await props.params;
  const route = await resolveProjectRoute(slug);
  if (!route) notFound();
  const { chainId, projectId } = route;

  // Resolve through the on-chain fallback, exactly as the layout does. Bendystraw being
  // down returns null from the indexed read, which is indistinguishable from a project that
  // doesn't exist — 404-ing on it tells the owner of a live project that it was deleted.
  const resolved = await getProjectWithFallback(projectId, chainId);
  if (!resolved) notFound();
  const { project } = resolved;

  const suckerGroup = await getSuckerGroup(project.suckerGroupId, chainId, projectId);
  const projects = projectItemsWithFallback(
    suckerGroup?.projects?.items,
    project,
    chainId,
    projectId,
  );

  return (
    <ProjectPageBoundary snapshot={projectRouteSnapshot(route)}>
      <div className="flex flex-col gap-6">
        {/* A missing accounting context means NOT YET INDEXED, never ETH/18 (tokenUtils.ts:44-48).
          Defaulting here rendered a USDC project's floor history divided by 1e18 and labelled
          ETH — off by twelve orders of magnitude under a wrong symbol. Wait for the real
          context instead. */}
        {suckerGroup && project.token && project.decimals != null && (
          <Suspense fallback={<CardSkeleton rows={4} />}>
            <StartedProjectChart
              projectId={projectId.toString()}
              chainId={chainId}
              suckerGroupId={suckerGroup.id}
              token={project.token}
              tokenSymbol={project.tokenSymbol ?? ""}
              tokenDecimals={project.decimals}
            />
          </Suspense>
        )}
        <V6OverviewTab projects={projects} auditPrompt={routeAuditPrompt(route, project)} />
      </div>
    </ProjectPageBoundary>
  );
}
