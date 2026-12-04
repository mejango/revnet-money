import {
  BASE_CURRENCY_ETH,
  usePayShop,
  usePayShopRoutes,
  type V6PayShop,
} from "@/app/[slug]/components/v6/pay/usePayShop";
import { loadShopInventory, useShopInventory } from "@/app/[slug]/components/v6/shop/shopLib";
import { payTokenKey } from "@/lib/v6/pay";
import { getJBContractAddress, NATIVE_TOKEN, RevnetCoreContracts } from "@bananapus/nana-sdk-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { zeroAddress, type PublicClient } from "viem";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProject721Shop: vi.fn(),
  getCurrentRuleset: vi.fn(),
  client: { readContract: vi.fn(), multicall: vi.fn(), getBlockNumber: vi.fn() },
}));
vi.mock("wagmi", () => ({ usePublicClient: () => mocks.client }));
vi.mock("@/hooks/useViewedAccount", () => ({ useViewedAccount: () => ({ address: undefined }) }));
vi.mock("@bananapus/nana-sdk-core/v6", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bananapus/nana-sdk-core/v6")>()),
  getProject721Shop: mocks.getProject721Shop,
  getCurrentRuleset: mocks.getCurrentRuleset,
}));

const hook = "0x0000000000000000000000000000000000000721" as const;
const store = "0x0000000000000000000000000000000000000002" as const;
const feed = "0x0000000000000000000000000000000000000003" as const;
const projectId = 4n;
const metadata = {
  metadata: 0,
  dataHook: getJBContractAddress(RevnetCoreContracts.REVOwner, 6, 1),
  pausePay: false,
  useDataHookForPay: true,
};
const ruleset = { id: 1, start: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getProject721Shop.mockResolvedValue(null);
  mocks.getCurrentRuleset.mockResolvedValue({ ruleset, metadata });
  mocks.client.getBlockNumber.mockResolvedValue(123n);
});

function queryWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

it("reads a shop once for the Pay card and the Shop tab together", async () => {
  const { result } = renderHook(() => [useShopInventory(1, 4n), usePayShop(1, 4n)] as const, {
    wrapper: queryWrapper(),
  });
  await waitFor(() => expect(result.current.every((query) => query.isSuccess)).toBe(true));
  expect(mocks.getProject721Shop).toHaveBeenCalledTimes(1);
});

function setInventory(
  tiers: {
    id: number;
    initialSupply: number;
    remainingSupply: number;
    reserveFrequency: number;
  }[] = [],
) {
  mocks.getProject721Shop.mockResolvedValue({
    hook,
    store,
    metadataIdTarget: hook,
    pricing: { currency: BASE_CURRENCY_ETH, decimals: 18 },
  });
  mocks.client.readContract.mockImplementation(async ({ functionName, args }) => {
    if (functionName === "allOf") return [];
    if (functionName === "flagsOf") return { preventOverspending: true };
    if (functionName === "tiersOf") {
      return args[2]
        ? []
        : tiers.map((tier) => ({
            ...tier,
            price: 1n,
            splitPercent: 0,
            category: 0,
            encodedIpfsUri: `0x${"ab".repeat(32)}`,
          }));
    }
    return "";
  });
}

it.each([
  ["disabled pay hook", { ...metadata, useDataHookForPay: false }, ruleset],
  ["paused payment", { ...metadata, pausePay: true }, ruleset],
  ["different active data hook", { ...metadata, dataHook: zeroAddress }, ruleset],
  ["empty ruleset", metadata, { ...ruleset, id: 0 }],
  ["future start", metadata, { ...ruleset, start: Math.floor(Date.now() / 1000) + 3_600 }],
])("withholds suggestions during a %s", async (_scenario, currentMetadata, currentRuleset) => {
  setInventory();
  mocks.getCurrentRuleset.mockResolvedValue({ ruleset: currentRuleset, metadata: currentMetadata });
  const shop = await loadShopInventory(mocks.client as unknown as PublicClient, 1, projectId);
  expect(shop?.suggestionsEnabled).toBe(false);
});

it("keeps inventory browsable when the active stage cannot be verified", async () => {
  setInventory();
  mocks.getCurrentRuleset.mockRejectedValue(new Error("read unavailable"));
  const shop = await loadShopInventory(mocks.client as unknown as PublicClient, 1, projectId);
  expect(shop?.suggestionsEnabled).toBe(false);
});

it("quotes the remaining public mints at the inventory block", async () => {
  setInventory([
    { id: 1, initialSupply: 5, remainingSupply: 3, reserveFrequency: 0 },
    { id: 2, initialSupply: 5, remainingSupply: 5, reserveFrequency: 1 },
    { id: 3, initialSupply: 5, remainingSupply: 2, reserveFrequency: 1 },
    { id: 4, initialSupply: 5, remainingSupply: 2, reserveFrequency: 1 },
  ]);
  mocks.client.multicall.mockResolvedValue([
    { status: "success", result: 1n },
    { status: "failure" },
  ]);
  const { result } = renderHook(() => usePayShop(1, projectId), { wrapper: queryWrapper() });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.suggestionsEnabled).toBe(true);
  expect(result.current.data?.preventOverspending).toBe(true);
  // The pay card labels unit prices with the inventory's own resolved symbol.
  expect(result.current.data?.pricingSymbol).toBe("ETH");
  expect(result.current.data?.tiers.map((tier) => tier.availableForPurchase)).toEqual([
    3,
    2,
    0,
    null,
  ]);
  expect(mocks.client.readContract).toHaveBeenCalledWith(
    expect.objectContaining({
      functionName: "tiersOf",
      blockNumber: 123n,
    }),
  );
  expect(mocks.client.multicall).toHaveBeenCalledWith(
    expect.objectContaining({
      blockNumber: 123n,
      contracts: [3n, 4n].map((id) =>
        expect.objectContaining({
          functionName: "numberOfReservesMintedFor",
          args: [hook, id],
        }),
      ),
    }),
  );
});

it.each([feed, zeroAddress, null])(
  "uses the NFT hook's own feed for a differing native currency ID (%s)",
  async (prices) => {
    mocks.client.readContract.mockImplementation(async ({ functionName }) => {
      if (functionName === "PRICES") {
        if (prices === null) throw new Error("RPC offline");
        return prices;
      }
      if (functionName === "pricePerUnitOf") return 2n * 10n ** 18n;
      throw new Error("unexpected contract read");
    });
    const shop: V6PayShop = {
      hook,
      store,
      idTarget: hook,
      pricingCurrency: BASE_CURRENCY_ETH,
      pricingDecimals: 18,
      pricingSymbol: "ETH",
      suggestionsEnabled: true,
      preventOverspending: false,
      tiers: [],
    };
    const token = {
      token: NATIVE_TOKEN,
      currency: 61166,
      decimals: 18,
      symbol: "ETH",
      viaRouter: false,
    };
    const { result } = renderHook(() => usePayShopRoutes(1, projectId, shop, [token]), {
      wrapper: queryWrapper(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const quote = result.current.data?.[payTokenKey(token)];
    expect(quote?.supported).toBe(prices === feed);
    if (prices === feed) {
      expect(quote?.pricePerUnit).toBe(2n * 10n ** 18n);
      expect(mocks.client.readContract).toHaveBeenCalledWith(
        expect.objectContaining({
          address: feed,
          functionName: "pricePerUnitOf",
          args: [projectId, 61166n, BigInt(BASE_CURRENCY_ETH), 18n],
        }),
      );
    } else {
      expect(quote?.unavailable).toBe(prices === null);
    }
  },
);
