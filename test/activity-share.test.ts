import type { ActivityEventItem } from "@/app/[slug]/components/ActivityFeed/mapActivityEvents";
import { activityPath, parseActivityLink } from "@/lib/activity-link";
import { beforeEach, describe, expect, it, vi } from "vitest";

const indexed = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("@/lib/bendystraw/query.server", () => ({
  PREVIEW_READ: {},
  queryBendystraw: async () => ({ activityEvents: { items: indexed.items } }),
}));
vi.mock("@/app/[slug]/getProject", () => {
  const project = async () => ({ name: "Bananas", suckerGroupId: "group", tokenSymbol: "NANA" });
  return { getProject: project, getPreviewProject: project };
});
vi.mock("@/app/[slug]/getSuckerGroup", () => {
  const group = async () => ({
    projects: { items: [{ chainId: 1, tokenSymbol: "ETH", decimals: 18 }] },
  });
  return { getSuckerGroup: group, getPreviewSuckerGroup: group };
});
vi.mock("@/lib/server/shop-item-preview", () => ({
  getShopItemPreview: async () => ({ name: "Hat", image: "ipfs://hat" }),
}));

const { getActivityPreview } = await import("@/lib/server/activity-preview");

const TX = `0x${"ab".repeat(32)}`;
const PAYER = "0x167600000000000000000000000000000000d637";
const HOOK = "0x1111111111111111111111111111111111111111";
const base = { chainId: 1, timestamp: 1_700_000_000, txHash: TX };
function pay(amount: string, memo = ""): ActivityEventItem {
  return {
    ...base,
    id: "pay",
    payEvent: {
      id: "pay-event",
      amount,
      amountUsd: "0",
      beneficiary: PAYER,
      caller: PAYER,
      from: PAYER,
      memo,
      newlyIssuedTokenCount: "1000000000000000000",
      timestamp: base.timestamp,
      txHash: TX,
      feeFromProject: null,
      distributionFromProjectId: null,
      projectId: 3,
      project: null,
    },
  } as ActivityEventItem;
}
const mint = {
  ...base,
  id: "mint",
  project: { projectId: 3 },
  mintNftEvent: {
    txHash: TX,
    timestamp: base.timestamp,
    from: PAYER,
    beneficiary: PAYER,
    hook: HOOK,
    tierId: 2,
    tokenId: "2000000001",
    totalAmountPaid: "10000000000000000",
  },
} as unknown as ActivityEventItem;
const link = { chainId: 1, txHash: TX };

describe("activity links", () => {
  it("round-trips a row link and refuses anything else", () => {
    const path = activityPath(1, 3n, 8453, TX.toUpperCase().replace("0X", "0x"));
    expect(path).toBe(`/eth:3?activity=8453:${TX}`);
    expect(parseActivityLink(new URL(path, "https://x").searchParams.get("activity"))).toEqual({
      chainId: 8453,
      txHash: TX,
    });
    for (const bad of [null, "", "8453", `0:${TX}`, `8453:${TX.slice(0, -1)}`, `8453:${TX}x`]) {
      expect(parseActivityLink(bad)).toBeNull();
    }
  });
});

describe("activity preview", () => {
  beforeEach(() => {
    indexed.items = [];
  });

  it("leads a purchase with the bought item and its art", async () => {
    indexed.items = [pay("10000000000000000"), mint];
    const shared = await getActivityPreview(1, 3, link);
    expect(shared?.title).toBe("Bought Hat");
    expect(shared).toMatchObject({ label: "Bought", name: "Hat" });
    expect(shared?.by).toBe("By 0x1676…d637 for 0.01 ETH");
    expect(shared?.pictureUri).toBe("ipfs://hat");
  });

  it("titles a plain payment by its flow and shows no picture", async () => {
    indexed.items = [pay("10000000000000000", "gm")];
    const shared = await getActivityPreview(1, 3, link);
    expect(shared).toMatchObject({
      title: "0.01 ETH in",
      by: "By 0x1676…d637",
      note: "gm",
      pictureUri: null,
      projectName: "Bananas",
      label: null,
      name: null,
    });
  });

  it("names a signal's support", async () => {
    indexed.items = [pay("0")];
    expect((await getActivityPreview(1, 3, link))?.title).toBe("Signaled support");
  });

  it("is null when the project has no row in the transaction", async () => {
    expect(await getActivityPreview(1, 3, link)).toBeNull();
  });
});
