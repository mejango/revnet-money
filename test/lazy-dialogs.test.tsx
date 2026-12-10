import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// Dialogs and modals load when first opened (next/dynamic). These pin that each still opens from
// its trigger, and that hovering the trigger loads it ahead of the click.
const loaded = vi.hoisted(() => ({ detail: vi.fn(), editor: vi.fn() }));

vi.mock("@/hooks/useUserPermissions", () => ({
  useUserPermissions: () => ({ hasPermission: () => true }),
}));
vi.mock("@/hooks/useViewedAccount", () => ({ useViewedAccount: () => ({ address: undefined }) }));
vi.mock("wagmi", () => ({ usePublicClient: () => undefined }));
vi.mock("@/lib/nana/project", () => ({
  useJBProjectMetadataContext: () => ({ metadata: { data: { description: "About" } } }),
}));
vi.mock("@/app/[slug]/about/components/RichPreview", () => ({
  RichPreview: ({ source }: { source: string }) => <p>{source}</p>,
}));
vi.mock("@/app/[slug]/about/components/EditMetadataDialog", () => {
  loaded.editor();
  return {
    EditMetadataDialog: ({ initiallyOpen }: { initiallyOpen: boolean }) =>
      initiallyOpen ? <div role="dialog" aria-label="Edit metadata" /> : null,
  };
});
vi.mock("@/app/[slug]/components/v6/pay/usePayShop", () => ({
  usePayShopCredits: () => ({ data: undefined }),
}));
vi.mock("@/app/[slug]/components/v6/shop/TierMediaPreview", () => ({
  TierMediaPreview: () => null,
}));
vi.mock("@/components/EtherscanLink", () => ({ default: () => null }));
vi.mock("@/app/[slug]/components/v6/shop/TierDetailModal", () => {
  loaded.detail();
  return {
    TierDetailModal: ({ onClose }: { onClose: () => void }) => (
      <div role="dialog" aria-label="Item details">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    ),
  };
});

import { DescriptionSection } from "@/app/[slug]/about/components/DescriptionSection";
import {
  ShopCartProvider,
  ShopCartsProvider,
  useShopCart,
} from "@/app/[slug]/components/v6/ShopCartContext";
import { InventorySection } from "@/app/[slug]/components/v6/shop/InventorySection";

function withQueries(children: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 0 } } })}>
      <ShopCartsProvider>
        <ShopCartProvider scope="group">{children}</ShopCartProvider>
      </ShopCartsProvider>
    </QueryClientProvider>
  );
}

/** What the Pay card reads: the shared cart, as "tier x quantity". */
function SharedCart() {
  const { items } = useShopCart();
  return (
    <output aria-label="Shared cart">
      {items.map((item) => `${item.tierId}x${item.quantity}`).join(",")}
    </output>
  );
}

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

const tier = {
  id: 1,
  price: 10n ** 18n,
  remaining: 5,
  availableForPurchase: 5,
  initial: 5,
  unlimited: false,
  category: 1,
  discountPercent: 0,
  reserveFrequency: 0,
  votingUnits: 0n,
  splitPercent: 0,
  encodedIpfsUri: "0x" as const,
  resolvedUri: "",
  flags: null,
};
const shop = {
  hook: "0x0000000000000000000000000000000000000721" as const,
  store: "0x0000000000000000000000000000000000000722" as const,
  idTarget: "0x0000000000000000000000000000000000000723" as const,
  collection: { name: "Items", symbol: "IT" },
  suggestionsEnabled: true,
  pricing: { currency: 1, decimals: 18, symbol: "ETH" },
  tiers: [tier],
  configFlags: null,
  fixedTierTransferability: null,
  transfersPaused: null,
  transferPauseByStage: null,
};

describe("lazily loaded dialogs", () => {
  it("shows the metadata editor trigger immediately and opens the editor on request", async () => {
    render(withQueries(<DescriptionSection projects={[]} />));
    const trigger = screen.getByRole("button", { name: "Edit metadata" });
    expect(trigger).toBeEnabled();
    expect(loaded.editor).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Edit metadata" })).toBeVisible();
    expect(loaded.editor).toHaveBeenCalledTimes(1);
  });

  it("loads a shop item's details on hover and opens them on click", async () => {
    const inventory = (selectedItem: string | null, selectedHook: string | null = shop.hook) =>
      withQueries(
        <InventorySection
          selectedItem={selectedItem}
          selectedHook={selectedHook}
          shop={shop}
          chainId={1}
          projectId={1n}
          projects={[]}
          mediaById={undefined}
        />,
      );
    const { rerender } = render(inventory(null));
    const card = screen.getByRole("link", { name: /View details for/u });
    expect(card).toHaveAttribute("href", `/eth:1/shop?item=1&hook=${shop.hook}`);
    expect(loaded.detail).not.toHaveBeenCalled();
    fireEvent.pointerEnter(card.parentElement!.parentElement!);
    await settle();
    expect(loaded.detail).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(card);
    expect(location.search).toBe(`?item=1&hook=${shop.hook}`);
    rerender(inventory(new URLSearchParams(location.search).get("item")));
    expect(await screen.findByRole("dialog", { name: "Item details" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(location.search).toBe("");
    rerender(inventory(null));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(inventory("1", "0x0000000000000000000000000000000000000722"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("This item is unavailable");
    rerender(inventory("8"));
    expect(screen.getByRole("status")).toHaveTextContent("This item is unavailable");
  });

  it("puts a selected tile in the shared cart without a checkout banner", () => {
    render(
      withQueries(
        <>
          <InventorySection
            selectedItem={null}
            selectedHook={null}
            shop={shop}
            chainId={1}
            projectId={1n}
            projects={[]}
            mediaById={undefined}
          />
          <SharedCart />
        </>,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByLabelText("Shared cart")).toHaveTextContent("1x1");
    fireEvent.click(screen.getByRole("button", { name: /^Add one/u }));
    expect(screen.getByLabelText("Shared cart")).toHaveTextContent("1x2");
    expect(screen.queryByText(/Check out/u)).toBeNull();
  });
});
