// @vitest-environment node
import { getPreviewProject, getProject } from "@/app/[slug]/getProject";
import { GET as image } from "@/app/api/project-image/[chainId]/[projectId]/route";
import { GET as card } from "@/app/api/project-og/[chainId]/[projectId]/route";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gated preview routes hold a render slot while they read, so their
 * indexer read is asked once. A page's read keeps the SDK's two retries.
 */
describe("indexer attempts with the indexer unreachable", () => {
  const indexerCalls = () =>
    vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("graphql")).length;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
  });

  it("retries on the page path", async () => {
    expect(await getProject(9101, 1)).toBeNull();
    expect(indexerCalls()).toBe(3);
  });

  it("asks once on the preview path", async () => {
    expect(await getPreviewProject(9102, 1)).toBeNull();
    expect(indexerCalls()).toBe(1);
  });

  it.each([
    ["project card", card, "project-og", "9103"],
    ["project image", image, "project-image", "9104"],
  ])("the %s route asks once and keeps its 404", async (_name, GET, path, projectId) => {
    const response = await GET(new NextRequest(`https://revnet.money/api/${path}/1/${projectId}`), {
      params: Promise.resolve({ chainId: "1", projectId }),
    });
    expect(response.status).toBe(404);
    expect(indexerCalls()).toBe(1);
  });
});
