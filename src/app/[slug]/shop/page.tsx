import { projectPreviewSlogan } from "@/lib/project-link-preview";
import { getShopItemPreview } from "@/lib/server/shop-item-preview";
import {
  parseShopItemHook,
  parseShopItemId,
  shopItemPath,
  shopItemQuery,
} from "@/lib/shop-item-link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { projectItemsWithFallback } from "../components/v6/shared";
import { V6ShopTab } from "../components/v6/shop/V6ShopTab";
import { getProject } from "../getProject";
import { getProjectWithFallback } from "../getProjectFallback";
import { getSuckerGroup } from "../getSuckerGroup";
import { ProjectPageBoundary } from "../ProjectRouteContext";
import { projectRouteSnapshot } from "../projectRouteIdentity";
import { resolveProjectRoute } from "../resolveProjectRoute.server";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: Props & {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const query = await searchParams;
  const tierId = parseShopItemId(query.item);
  const hook = parseShopItemHook(query.hook);
  if (tierId === null || !hook) return {};
  const route = await resolveProjectRoute((await params).slug);
  if (!route) return {};
  const { chainId, projectId } = route;
  const [item, project] = await Promise.all([
    getShopItemPreview(chainId, projectId, tierId, hook).catch(() => null),
    getProject(projectId, chainId),
  ]);
  if (!item) return {};
  const projectName = project?.name || `Project #${projectId}`;
  const title = `${item.name} | ${projectName}`;
  const description = projectPreviewSlogan(item.description) || `Shop ${projectName} on Revnet.`;
  const url = shopItemPath(chainId, projectId, tierId, hook);
  const image = {
    url: `/api/project-og/${chainId}/${projectId}?${shopItemQuery(tierId, hook)}`,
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

export default async function ShopPage(props: Props) {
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
  return (
    <ProjectPageBoundary snapshot={projectRouteSnapshot(route)}>
      <V6ShopTab
        projects={projectItemsWithFallback(
          suckerGroup?.projects?.items,
          project,
          chainId,
          projectId,
        )}
      />
    </ProjectPageBoundary>
  );
}
