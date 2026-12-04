import type { ShopInventory, ShopTier } from "@/app/[slug]/components/v6/shop/shopLib";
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

function renderModal(props: { onMint?: () => void; onChangeItem?: () => void }) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 0 } } })}>
      <ShopCartsProvider>
        <ShopCartProvider scope="group">
          <TierDetailModal
            shop={shop}
            chainId={1}
            projects={[]}
            tier={tier}
            media={undefined}
            onClose={() => {}}
            {...props}
          />
        </ShopCartProvider>
      </ShopCartsProvider>
    </QueryClientProvider>,
  );
}

/** True when `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("item detail sections", () => {
  it("heads the item facts with Info and puts the mint action under Operator actions, after Item rules", () => {
    const onMint = vi.fn();
    const onChangeItem = vi.fn();
    renderModal({ onMint, onChangeItem });

    const info = screen.getByRole("heading", { name: "Info" });
    const itemId = screen.getByText("Item ID");
    const rules = screen.getByText("Item rules");
    const operator = screen.getByRole("heading", { name: "Operator actions" });
    const mint = screen.getByRole("button", { name: "Give to a recipient without payment →" });
    const edit = screen.getByRole("button", { name: "Edit details →" });

    expect(precedes(info, itemId)).toBe(true);
    expect(info.parentElement).toContainElement(itemId);
    expect(precedes(itemId, rules)).toBe(true);
    expect(precedes(rules, operator)).toBe(true);
    expect(operator.parentElement).toContainElement(mint);
    // The other edit controls stay above the details, outside the operator section.
    expect(precedes(edit, info)).toBe(true);
    expect(operator.parentElement).not.toContainElement(edit);

    fireEvent.click(mint);
    expect(onMint).toHaveBeenCalledTimes(1);
    expect(onChangeItem).not.toHaveBeenCalled();
  });

  it("renders no operator section without a mint action", () => {
    renderModal({ onChangeItem: vi.fn() });

    expect(screen.getByRole("heading", { name: "Info" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit details →" })).toBeInTheDocument();
    expect(screen.queryByText("Operator actions")).toBeNull();
    expect(screen.queryByRole("button", { name: /Give to a recipient/u })).toBeNull();
  });
});
