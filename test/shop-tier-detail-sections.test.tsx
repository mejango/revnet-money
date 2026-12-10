import {
  TIER_UNLIMITED_SUPPLY,
  type ShopInventory,
  type ShopTier,
} from "@/app/[slug]/components/v6/shop/shopLib";
import { TierDetailModal } from "@/app/[slug]/components/v6/shop/TierDetailModal";
import { ShopCartProvider, ShopCartsProvider } from "@/app/[slug]/components/v6/ShopCartContext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("wagmi", () => ({
  useConfig: () => ({}),
  usePublicClient: () => undefined,
  useReadContract: () => ({ data: undefined, isPending: false, isError: false }),
}));
vi.mock("wagmi/actions", () => ({ getPublicClient: () => undefined }));
vi.mock("@/app/[slug]/components/v6/shop/TierMediaPreview", () => ({
  TierMediaPreview: () => null,
}));
vi.mock("@/components/ChainLogo", () => ({ ChainLogo: () => null }));
// The modal renders inline here; the section order is what is under test.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: ReactNode }) => <>{children}</>,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

const tier: ShopTier = {
  id: 7,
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
  encodedIpfsUri: "0x",
  resolvedUri: "",
  flags: {
    allowOwnerMint: true,
    transfersPausable: false,
    cantBeRemoved: false,
    cantIncreaseDiscountPercent: false,
    cantBuyWithCredits: false,
  },
};
const shop: ShopInventory = {
  hook: "0x0000000000000000000000000000000000000721",
  store: "0x0000000000000000000000000000000000000722",
  idTarget: "0x0000000000000000000000000000000000000723",
  collection: { name: "Items", symbol: "IT" },
  suggestionsEnabled: true,
  pricing: { currency: 1, decimals: 18, symbol: "ETH" },
  tiers: [tier],
  configFlags: null,
  fixedTierTransferability: null,
  transfersPaused: null,
  transferPauseByStage: null,
};

function renderModal(
  props: { onMint?: () => void; onChangeItem?: (change: string) => void },
  tierOverrides: Partial<ShopTier> = {},
) {
  const shown = { ...tier, ...tierOverrides };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 0 } } })}>
      <ShopCartsProvider>
        <ShopCartProvider scope="group">
          <TierDetailModal
            shop={{ ...shop, tiers: [shown] }}
            chainId={1}
            // The current chain's supply row reads straight from the tier.
            projects={[
              {
                chainId: 1,
                projectId: 1,
                token: null,
                currency: 1,
                decimals: 18,
                tokenSymbol: "ETH",
              },
            ]}
            sharePath={`/eth:1/shop?item=7&hook=${shop.hook}`}
            tier={shown}
            media={undefined}
            onClose={() => {}}
            {...props}
          />
        </ShopCartProvider>
      </ShopCartsProvider>
    </QueryClientProvider>,
  );
}

const CHANGE_LABELS = [
  ["media", "Replace media across chains →"],
  ["details", "Edit details →"],
  ["discount", "Set discount →"],
  ["remove", "Remove item →"],
] as const;

/** True when `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("item detail sections", () => {
  it("groups the mint and every item change under one Operator actions section, after Info and Item rules", () => {
    const onMint = vi.fn();
    const onChangeItem = vi.fn();
    renderModal({ onMint, onChangeItem });

    const info = screen.getByRole("heading", { name: "Info" });
    const itemId = screen.getByText("Item ID");
    const rules = screen.getByText("Item rules");
    const operator = screen.getByRole("heading", { name: "Operator actions" });
    const mint = screen.getByRole("button", { name: "Give to a recipient without payment →" });

    expect(precedes(info, itemId)).toBe(true);
    expect(info.parentElement).toContainElement(itemId);
    expect(precedes(itemId, rules)).toBe(true);
    expect(precedes(rules, operator)).toBe(true);
    expect(screen.getAllByText("Operator actions")).toHaveLength(1);
    expect(operator.parentElement).toContainElement(mint);

    fireEvent.click(mint);
    expect(onMint).toHaveBeenCalledTimes(1);
    expect(onChangeItem).not.toHaveBeenCalled();

    for (const [change, label] of CHANGE_LABELS) {
      const button = screen.getByRole("button", { name: label });
      expect(operator.parentElement).toContainElement(button);
      fireEvent.click(button);
      expect(onChangeItem).toHaveBeenLastCalledWith(change);
    }
    expect(onChangeItem).toHaveBeenCalledTimes(CHANGE_LABELS.length);
    expect(onMint).toHaveBeenCalledTimes(1);
  });

  it("offers the item link, an X post and more sharing options", () => {
    renderModal({});
    fireEvent.click(screen.getByRole("button", { name: "Share item" }));
    expect(screen.getByAltText("Revnet")).toHaveAttribute("src", "/assets/img/revnet-hero.svg");
    expect(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Post on X" })).toBeVisible();
    expect(screen.getByRole("button", { name: "More options" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Farcaster" })).toBeNull();
  });

  it("renders no operator section without either action", () => {
    renderModal({});

    expect(screen.getByRole("heading", { name: "Info" })).toBeInTheDocument();
    expect(screen.getByText("Item rules")).toBeInTheDocument();
    expect(screen.queryByText("Operator actions")).toBeNull();
    expect(screen.queryByRole("button", { name: /→$/u })).toBeNull();
  });

  it("shows only the mint action for a wallet that can mint but not manage", () => {
    renderModal({ onMint: vi.fn() });

    const operator = screen.getByRole("heading", { name: "Operator actions" });
    expect(operator.parentElement).toContainElement(
      screen.getByRole("button", { name: "Give to a recipient without payment →" }),
    );
    for (const [, label] of CHANGE_LABELS) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
  });

  it("shows only the item changes for a wallet that can manage but not mint", () => {
    renderModal({ onChangeItem: vi.fn() });

    const operator = screen.getByRole("heading", { name: "Operator actions" });
    for (const [, label] of CHANGE_LABELS) {
      expect(operator.parentElement).toContainElement(screen.getByRole("button", { name: label }));
    }
    expect(screen.queryByRole("button", { name: /Give to a recipient/u })).toBeNull();
  });

  it("offers no removal for an item locked against it, keeping the other changes", () => {
    const onChangeItem = vi.fn();
    renderModal({ onChangeItem }, { flags: { ...tier.flags!, cantBeRemoved: true } });

    expect(screen.queryByRole("button", { name: "Remove item →" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set discount →" }));
    expect(onChangeItem).toHaveBeenCalledExactlyOnceWith("discount");
  });
});

describe("item detail quantity and supply", () => {
  it("leaves the in-stock count to Supply by chain and caps the quantity at what remains", async () => {
    renderModal({}, { remaining: 2, availableForPurchase: 2 });

    expect(await screen.findByText("2 / 5 left")).toBeInTheDocument();
    expect(screen.queryByText(/left on/u)).toBeNull();
    expect(screen.queryByText("Sold out")).toBeNull();

    const add = screen.getByRole("button", { name: "Add one Item #7" });
    fireEvent.click(add);
    fireEvent.click(add);
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(add).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #7" }));
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(add).toBeEnabled();
  });

  it("keeps Sold out beside a disabled stepper", async () => {
    renderModal({}, { remaining: 0, availableForPurchase: 0 });

    expect(screen.getByText("Sold out")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add one Item #7" })).toBeDisabled();
    expect(await screen.findByText("0 / 5 left")).toBeInTheDocument();
  });

  it("states unlimited inventory once, in Supply by chain", async () => {
    renderModal(
      {},
      { unlimited: true, remaining: TIER_UNLIMITED_SUPPLY, initial: TIER_UNLIMITED_SUPPLY },
    );

    expect(await screen.findByText("Unlimited")).toBeInTheDocument();
    expect(screen.queryByText("Unlimited inventory")).toBeNull();
    expect(screen.getByRole("button", { name: "Add one Item #7" })).toBeEnabled();
  });
});
