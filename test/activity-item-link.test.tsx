import { ActivityItemRow } from "@/app/[slug]/components/ActivityFeed/ActivityItem";
import {
  groupSameTxEvents,
  mapActivityEvents,
  type ActivityEventItem,
} from "@/app/[slug]/components/ActivityFeed/mapActivityEvents";
import { ShopItemHere } from "@/app/[slug]/components/v6/shop/ShopItemHere";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const HOOK = "0x62d31e021649e0bd229df1699a6a7058e0cfb705";
const mocks = vi.hoisted(() => ({ shopHook: "" }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useSelectedLayoutSegment: () => null,
}));
vi.mock("@/components/ProfilesContext", () => ({ useProfile: () => null }));
vi.mock("@/lib/nana/project", async (original) => ({
  ...(await original<object>()),
  useJBChainId: () => 1,
  useChain: () => undefined,
}));
vi.mock("@/app/[slug]/components/v6/shop/shopLib", async (original) => ({
  ...(await original<object>()),
  useShopInventory: () => ({
    data: {
      hook: mocks.shopHook,
      store: "0x0000000000000000000000000000000000000722",
      pricing: { decimals: 18, symbol: "ETH" },
      tiers: [{ id: 6, splitPercent: 0 }],
    },
  }),
  useTierMedia: () => ({ data: { 6: { name: "Still Life" } } }),
}));
vi.mock("@/app/[slug]/components/v6/shop/TierMediaPreview", () => ({
  TierMediaPreview: () => (
    <>
      <span>art</span>
      <button>Retry media</button>
    </>
  ),
}));

const actor = "0x755ff2f75a0a586ecfa2b9a3c959cb662458a105";

function row() {
  const event = {
    id: "mint-1",
    chainId: 1,
    timestamp: 1_700_000_000,
    txHash: "0xaaa",
    project: { id: "1-3", projectId: 3, chainId: 1, version: 6 },
    mintNftEvent: {
      txHash: "0xaaa",
      timestamp: 1_700_000_000,
      from: actor,
      beneficiary: actor,
      hook: HOOK,
      tierId: 6,
      tokenId: "6000000001",
      totalAmountPaid: "10000000000000000",
    },
  } as unknown as ActivityEventItem;
  const rows = groupSameTxEvents(
    mapActivityEvents([event], () => ({ tokenSymbol: "ETH", decimals: 18 })),
  );
  return render(
    <ShopItemHere chainId={1} projectId={3n} projects={[]}>
      <ActivityItemRow
        event={rows[0]}
        projectTokenSymbol="REV"
        project={{ chainId: 1, projectId: 3n }}
      />
    </ShopItemHere>,
  );
}

describe("a feed row's shop item", () => {
  beforeEach(() => {
    mocks.shopHook = HOOK;
    window.history.replaceState(null, "", "/eth:3");
  });

  it("opens over the feed from its picture and its name, and not from the picture's own controls", () => {
    row();
    const opened = `?item=6&hook=${HOOK}`;
    expect(screen.getByRole("link", { name: "Still Life" })).toHaveAttribute(
      "href",
      `/eth:3/shop${opened}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry media" }));
    expect(window.location.search).toBe("");

    fireEvent.click(screen.getByText("art"));
    expect(window.location.pathname + window.location.search).toBe(`/eth:3${opened}`);

    window.history.replaceState(null, "", "/eth:3");
    fireEvent.click(screen.getByRole("link", { name: "Still Life" }));
    expect(window.location.pathname + window.location.search).toBe(`/eth:3${opened}`);
  });

  it("is not a link when its collection is no longer the shop's", () => {
    mocks.shopHook = "0x0000000000000000000000000000000000000721";
    row();
    expect(screen.queryByRole("link", { name: "Still Life" })).toBeNull();
    fireEvent.click(screen.getByText("art"));
    expect(window.location.search).toBe("");
  });
});
