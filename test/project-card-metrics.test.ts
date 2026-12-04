// @vitest-environment node
import { ParticipantsOperation } from "@/lib/bendystraw/operations";
import { projectRefsWhere } from "@/lib/bendystraw/projectRefs";
import type { SuckerGroupQuery } from "@/lib/bendystraw/types";
import { getProjectCardMetrics } from "@/lib/server/project-card-metrics";
import { afterEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/bendystraw/query.server", () => ({
  queryBendystraw: query,
  PREVIEW_READ: { retryDelaysMs: [] },
}));

const refs = [1, 8453, 10, 42161].map((chainId) => ({ chainId, projectId: 4, version: 6 }));
const group = (volumeUsd: unknown) =>
  ({
    id: "fixture-group",
    volumeUsd,
    projects: { items: refs },
  }) as SuckerGroupQuery["suckerGroup"];
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const row = (n: number, chain = 0) => ({ ...refs[chain], address: address(n), balance: "1" });
const data = (items: ReturnType<typeof row>[], totalCount = items.length) => ({
  participants: { items, totalCount },
});
afterEach(() => query.mockReset());

describe("project share metrics", () => {
  it("uses the group's 18-decimal payment volume and deduplicates its funded wallets across deployments", async () => {
    const rows = Array.from({ length: 129 }, (_, i) => row(i + 1));
    rows.push(
      ...rows.slice(0, 25).map((r, i) => ({
        ...row(i + 1, 1),
        address: r.address.toUpperCase().replace("0X", "0x"),
      })),
    );
    query.mockResolvedValue(data(rows));
    expect(await getProjectCardMetrics(group("0"), 8453, 4)).toEqual({
      volume: "$0",
      owners: "129",
    });
    expect(query).toHaveBeenCalledExactlyOnceWith(
      8453,
      ParticipantsOperation,
      {
        where: { ...projectRefsWhere(refs), balance_gt: "0" },
        limit: 250,
        offset: 0,
        orderBy: "balance",
        orderDirection: "desc",
      },
      { retryDelaysMs: [] },
    );
  });
  it("labels partial results as a lower bound and keeps huge volumes legible", async () => {
    query.mockResolvedValue(data([row(1), row(1, 1), row(2)], 8000));
    expect(
      await getProjectCardMetrics(
        group("123456789012345678901234567890123456789012345678"),
        8453,
        4,
      ),
    ).toEqual({ volume: "$1.23e29", owners: "2+" });
  });
  it("can show volume alone or owners alone, and distinguishes tiny positive volume from zero", async () => {
    query.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue(data([]));
    expect(await getProjectCardMetrics(group("7450000000000000000000"), 8453, 4)).toEqual({
      volume: "$7.45k",
      owners: null,
    });
    expect(await getProjectCardMetrics(group(undefined), 8453, 4)).toEqual({
      volume: null,
      owners: "0",
    });
    expect(await getProjectCardMetrics(group("1"), 8453, 4)).toEqual({
      volume: "<$0.01",
      owners: "0",
    });
  });
  it("omits unproven, invalid or cross-project rows", async () => {
    expect(await getProjectCardMetrics(group("0"), 8453, 888)).toEqual({
      volume: null,
      owners: null,
    });
    expect(query).not.toHaveBeenCalled();
    query
      .mockResolvedValueOnce(data([{ ...row(1), projectId: 99 }]))
      .mockResolvedValueOnce(data([], 12));
    expect(await getProjectCardMetrics(group(-2), 8453, 4)).toEqual({ volume: null, owners: null });
    expect(await getProjectCardMetrics(group("0"), 8453, 4)).toEqual({
      volume: "$0",
      owners: null,
    });
  });
});
