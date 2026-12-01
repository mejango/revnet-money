// @vitest-environment node
import { getPreviewProject, getProject } from "@/app/[slug]/getProject";
import { getPreviewSuckerGroup, getSuckerGroup } from "@/app/[slug]/getSuckerGroup";
import { ProjectOperation, SuckerGroupOperation } from "@/lib/bendystraw/operations";
import { invalidateProjectDisplay } from "@/lib/server/projectDisplayCache";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Query = typeof import("@/lib/bendystraw/query.server").queryBendystraw;
const mocks = vi.hoisted(() => ({ query: vi.fn(), actual: undefined as Query | undefined }));
vi.mock("@/lib/bendystraw/query.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bendystraw/query.server")>();
  mocks.actual = actual.queryBendystraw;
  return { ...actual, queryBendystraw: mocks.query };
});

const row = (projectId: number, chainId = 1, suckerGroupId: string | null = null) => ({
  projectId,
  chainId,
  version: 6,
  name: `P${projectId}`,
  suckerGroupId,
  token: "0x000000000000000000000000000000000000EEEe",
  decimals: 18,
  currency: 1,
});
const group = (...projects: ReturnType<typeof row>[]) => ({
  suckerGroup: { projects: { items: projects }, paymentsCount: 0 },
});

const PAGE = {};
const PREVIEW = { retryDelaysMs: [] };
/** The retry option each indexer request was made with, in order. */
const asked = () => mocks.query.mock.calls.map(([, operation, , options]) => [operation, options]);

beforeEach(() => {
  mocks.query.mockReset();
});

describe("the second indexer read, with the project read answered", () => {
  const groupCalls = () =>
    vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("graphql")).length;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    mocks.query.mockImplementation((chainId, operation, variables, options) =>
      operation === ProjectOperation
        ? Promise.resolve({ project: row(variables.projectId, chainId, "group-a") })
        : mocks.actual!(chainId, operation, variables, options),
    );
  });

  it("is retried for the page", async () => {
    const project = await getProject(9201, 1);
    expect(await getSuckerGroup(project!.suckerGroupId!, 1, 9201)).toBeNull();
    expect(groupCalls()).toBe(3);
  });

  it("is asked once for a preview", async () => {
    const project = await getPreviewProject(9202, 1);
    expect(await getPreviewSuckerGroup(project!.suckerGroupId!, 1, 9202)).toBeNull();
    expect(groupCalls()).toBe(1);
  });
});

describe("page and preview reads of the same project", () => {
  it("a page in flight is not joined by a preview, and does not get its failure", async () => {
    const page = Promise.withResolvers<unknown>();
    const preview = Promise.withResolvers<unknown>();
    mocks.query.mockReturnValueOnce(page.promise).mockReturnValueOnce(preview.promise);
    const pageRead = getProject(9301, 1);
    const previewRead = getPreviewProject(9301, 1);
    await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(2));
    expect(asked()).toEqual([
      [ProjectOperation, PAGE],
      [ProjectOperation, PREVIEW],
    ]);
    preview.reject(new Error("one attempt failed"));
    expect(await previewRead).toBeNull();
    page.resolve({ project: row(9301) });
    expect((await pageRead)?.name).toBe("P9301");
  });

  it("a preview in flight is not joined by a page", async () => {
    const preview = Promise.withResolvers<unknown>();
    const page = Promise.withResolvers<unknown>();
    mocks.query.mockReturnValueOnce(preview.promise).mockReturnValueOnce(page.promise);
    const previewRead = getPreviewProject(9302, 1);
    const pageRead = getProject(9302, 1);
    await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(2));
    expect(asked()).toEqual([
      [ProjectOperation, PREVIEW],
      [ProjectOperation, PAGE],
    ]);
    preview.reject(new Error("one attempt failed"));
    page.resolve({ project: row(9302) });
    expect(await previewRead).toBeNull();
    expect((await pageRead)?.name).toBe("P9302");
  });

  it("neither is served from the other's warm entry", async () => {
    mocks.query.mockResolvedValue({ project: row(9303) });
    await getPreviewProject(9303, 1);
    await getPreviewProject(9303, 1);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    await getProject(9303, 1);
    expect(asked()).toEqual([
      [ProjectOperation, PREVIEW],
      [ProjectOperation, PAGE],
    ]);

    mocks.query.mockClear();
    mocks.query.mockResolvedValue({ project: row(9304) });
    await getProject(9304, 1);
    await getPreviewProject(9304, 1);
    expect(asked()).toEqual([
      [ProjectOperation, PAGE],
      [ProjectOperation, PREVIEW],
    ]);
  });
});

describe("page and preview reads of the same group", () => {
  it("are separate in flight and when warm, in both orders", async () => {
    const page = Promise.withResolvers<unknown>();
    const preview = Promise.withResolvers<unknown>();
    mocks.query.mockReturnValueOnce(page.promise).mockReturnValueOnce(preview.promise);
    const pageRead = getSuckerGroup("group-c", 1, 9401);
    const previewRead = getPreviewSuckerGroup("group-c", 1, 9401);
    await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(2));
    expect(asked()).toEqual([
      [SuckerGroupOperation, PAGE],
      [SuckerGroupOperation, PREVIEW],
    ]);
    preview.reject(new Error("one attempt failed"));
    expect(await previewRead).toBeNull();
    page.resolve(group(row(9401, 1, "group-c")));
    expect((await pageRead)?.projects?.items).toHaveLength(1);

    // The page's entry is warm now; a preview still asks for itself, once.
    mocks.query.mockClear();
    mocks.query.mockResolvedValue(group(row(9401, 1, "group-c")));
    await getPreviewSuckerGroup("group-c", 1, 9401);
    await getPreviewSuckerGroup("group-c", 1, 9401);
    expect(asked()).toEqual([[SuckerGroupOperation, PREVIEW]]);

    // And the other order: a warm preview entry does not serve a page.
    mocks.query.mockClear();
    mocks.query.mockResolvedValue(group(row(9402, 1, "group-d")));
    await getPreviewSuckerGroup("group-d", 1, 9402);
    await getSuckerGroup("group-d", 1, 9402);
    expect(asked()).toEqual([
      [SuckerGroupOperation, PREVIEW],
      [SuckerGroupOperation, PAGE],
    ]);
  });
});

describe("invalidating a project", () => {
  const answer = (project: ReturnType<typeof row>, ...peers: ReturnType<typeof row>[]) =>
    mocks.query.mockImplementation((_chainId, operation) =>
      Promise.resolve(operation === ProjectOperation ? { project } : group(project, ...peers)),
    );

  it("evicts the preview entries with the page's, including a group that only contains it", async () => {
    answer(row(9501, 1, "group-e"), row(77, 10, "group-e"));
    const warm = async () => {
      await getProject(9501, 1);
      await getPreviewProject(9501, 1);
      await getSuckerGroup("group-e", 1, 9501);
      await getPreviewSuckerGroup("group-e", 1, 9501);
    };
    await warm();
    await warm();
    expect(mocks.query).toHaveBeenCalledTimes(4);

    // The peer deployment: only the group snapshots' contents name it.
    mocks.query.mockClear();
    invalidateProjectDisplay([{ chainId: 10, projectId: 77 }]);
    await warm();
    expect(asked()).toEqual([
      [SuckerGroupOperation, PAGE],
      [SuckerGroupOperation, PREVIEW],
    ]);

    mocks.query.mockClear();
    invalidateProjectDisplay([{ chainId: 1, projectId: 9501 }]);
    await warm();
    expect(mocks.query).toHaveBeenCalledTimes(4);
  });

  it("finds the group to evict from a preview's cached project", async () => {
    answer(row(9601, 1, "group-f"));
    await getPreviewProject(9601, 1);
    // A peer's view of the same group, which does not list project 9601.
    mocks.query.mockResolvedValue(group(row(88, 10, "group-f")));
    await getPreviewSuckerGroup("group-f", 10, 88);
    mocks.query.mockClear();

    invalidateProjectDisplay([{ chainId: 1, projectId: 9601 }]);
    await getPreviewSuckerGroup("group-f", 10, 88);
    expect(asked()).toEqual([[SuckerGroupOperation, PREVIEW]]);
  });
});
