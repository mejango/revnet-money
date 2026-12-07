import { cachedOgCard, clearOgCardCache, ogCardCacheKey } from "@/lib/server/ogCardCache";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTopProjects: vi.fn(),
  getHomepageActivityPage: vi.fn(),
  invalidateProjectDisplay: vi.fn(),
}));

vi.mock("@/app/getTopProjects", () => ({ getTopProjects: mocks.getTopProjects }));
vi.mock("@/app/getHomepageActivity", () => ({
  getHomepageActivityPage: mocks.getHomepageActivityPage,
}));
vi.mock("@/lib/server/projectDisplayCache", () => ({
  invalidateProjectDisplay: mocks.invalidateProjectDisplay,
}));

import { refreshProjectDisplay } from "@/app/[slug]/invalidateProjectDisplay";
import { GET as getHomepageActivityRoute } from "@/app/api/homepage-activity/route";
import { GET as getTopProjectsRoute } from "@/app/api/top-projects/route";

afterEach(() => {
  clearOgCardCache();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("revnet campaign hardening", () => {
  it("caps /api/top-projects offset at 200 and returns 503 on upstream failure", async () => {
    mocks.getTopProjects.mockResolvedValueOnce([]);
    const ok = await getTopProjectsRoute(
      new Request("https://revnet.money/api/top-projects?limit=8&offset=9999"),
    );
    expect(ok.status).toBe(200);
    expect(mocks.getTopProjects).toHaveBeenCalledWith(9, 200);

    mocks.getTopProjects.mockRejectedValueOnce(new Error("indexer down"));
    const fail = await getTopProjectsRoute(
      new Request("https://revnet.money/api/top-projects?limit=8&offset=0"),
    );
    expect(fail.status).toBe(503);
  });

  it("caps /api/homepage-activity offset at 200", async () => {
    mocks.getHomepageActivityPage.mockResolvedValueOnce([]);
    const ok = await getHomepageActivityRoute(
      new Request("https://revnet.money/api/homepage-activity?limit=8&offset=9999"),
    );
    expect(ok.status).toBe(200);
    expect(mocks.getHomepageActivityPage).toHaveBeenCalledWith(9, 200);
  });

  it("enforces a 10s per-key cooldown on refreshProjectDisplay", async () => {
    vi.useFakeTimers();
    await refreshProjectDisplay([{ chainId: 1, projectId: 42, groupId: "g-cool" }]);
    await refreshProjectDisplay([{ chainId: 1, projectId: 42, groupId: "g-cool" }]);
    expect(mocks.invalidateProjectDisplay).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    await refreshProjectDisplay([{ chainId: 1, projectId: 42, groupId: "g-cool" }]);
    expect(mocks.invalidateProjectDisplay).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent OG card renders and serves repeat hits from LRU cache", async () => {
    const key = ogCardCacheKey(1, 42, "single-flight-revnet");
    const render = vi.fn(async () => new Response("png-bytes", { status: 200 }));
    const [r1, r2] = await Promise.all([cachedOgCard(key, render), cachedOgCard(key, render)]);
    expect(await r1.text()).toBe("png-bytes");
    expect(await r2.text()).toBe("png-bytes");
    expect(render).toHaveBeenCalledTimes(1);
    const r3 = await cachedOgCard(key, render);
    expect(await r3.text()).toBe("png-bytes");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("retains homepage revalidation, SuckerGroupOperation sharing, and pay-path guards", () => {
    expect(readFileSync("src/app/page.tsx", "utf8")).toContain("export const revalidate = 60;");
    expect(readFileSync("src/app/api/bendystraw/[net]/query/route.ts", "utf8")).toContain(
      "SuckerGroupOperation.id",
    );
    const payCard = readFileSync("src/app/[slug]/components/v6/pay/V6PayCard.tsx", "utf8");
    expect(payCard).toContain("assertActiveShopHook");
    expect(payCard).toContain("confirmingRef.current");
    expect(payCard).toContain("Math.min(defaultQueryStaleTime, 10_000)");
  });
});
