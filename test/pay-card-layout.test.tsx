import { V6OverviewTab } from "@/app/[slug]/components/v6/overview/V6OverviewTab";
import { V6PayCard } from "@/app/[slug]/components/v6/pay/V6PayCard";
import { ShopCartProvider, ShopCartsProvider } from "@/app/[slug]/components/v6/ShopCartContext";
import { NATIVE_TOKEN } from "@bananapus/nana-sdk-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const selected = vi.hoisted(() => ({ chainId: 1, tiers: true }));
const accepted = {
  token: NATIVE_TOKEN,
  symbol: "ETH",
  currency: 1,
  decimals: 18,
  viaRouter: false,
};
const shop = {
  hook: "0x4444444444444444444444444444444444444444",
  pricingCurrency: 1,
  pricingDecimals: 0,
  pricingSymbol: "ETH",
  tiers: [{ id: 1, price: 10n, discountPercent: 0, remaining: 2, unlimited: false }],
};
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "%40design" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/nana/project", () => ({
  useJBChainId: () => 1,
  useJBTokenContext: () => ({ token: {} }),
  useJBProjectMetadataContext: () => ({ metadata: {} }),
}));
vi.mock("@/app/[slug]/components/PayCard/SelectedSuckerContext", () => ({
  useSelectedSucker: () => ({ selectedSucker: { peerChainId: selected.chainId, projectId: 7n } }),
}));
vi.mock("@/lib/nana/suckers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/nana/suckers")>()),
  useSuckers: () => ({ verifiedPairs: [], data: [] }),
}));
vi.mock("@/app/[slug]/components/v6/pay/usePayShop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/[slug]/components/v6/pay/usePayShop")>()),
  usePayShop: () => ({ data: selected.tiers ? shop : { ...shop, tiers: [] } }),
  usePayShopCredits: () => ({ data: 0n }),
  usePayShopRoutes: () => ({
    data: {
      [`${NATIVE_TOKEN.toLowerCase()}:false`]: { supported: true, pricePerUnit: 10n ** 18n },
    },
  }),
}));
vi.mock("@/app/[slug]/components/v6/shop/shopLib", async (importOriginal) => ({
  // The pay card formats selected rows' unit prices with the Shop's own formatter.
  ...(await importOriginal<typeof import("@/app/[slug]/components/v6/shop/shopLib")>()),
  useTierMedia: () => ({ data: { 1: { name: "Print", image: "/print.png" } } }),
}));
vi.mock("@/app/[slug]/components/v6/pay/usePaySurface", () => ({
  usePaySurface: () => ({ data: { tokens: [accepted] } }),
}));
// The owners chart has its own reads; these tests cover the Shop and About layout.
vi.mock("@/app/[slug]/components/v6/overview/OverviewOwnersCard", () => ({
  OverviewOwnersCard: () => null,
}));
vi.mock("@/hooks/useReviewedAction", () => ({ useReviewedAction: () => ({}) }));
vi.mock("@/hooks/useTokenBalances", () => ({ useTokenBalances: () => ({ balances: new Map() }) }));
vi.mock("@/providers/SignInContext", () => ({ useRequestSignIn: () => vi.fn() }));
vi.mock("wagmi", () => ({
  useAccount: () => ({}),
  useConfig: () => ({}),
  usePublicClient: () => undefined,
}));
vi.mock("@/lib/bendystraw/client", () => ({
  queryBendystrawFromBrowser: async () => ({ project: null }),
}));
vi.mock("@/app/[slug]/about/components/DescriptionSection", () => ({
  DescriptionSection: () => null,
}));
vi.mock("@/app/[slug]/components/v6/overview/OtherInfoPanel", () => ({
  OtherInfoPanel: () => null,
}));

function sections(client: QueryClient, overview = true) {
  return (
    <QueryClientProvider client={client}>
      <ShopCartsProvider>
        <ShopCartProvider scope="group">
          <aside aria-label="Pay card">
            <V6PayCard />
          </aside>
          {overview && (
            <main>
              <V6OverviewTab projects={[]} auditPrompt="prompt" />
            </main>
          )}
        </ShopCartProvider>
      </ShopCartsProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  selected.chainId = 1;
  selected.tiers = true;
});

it("shows the selectable Shop above About and keeps checkout in the pay card", () => {
  const client = new QueryClient();
  const view = render(sections(client));
  const overview = within(screen.getByRole("main"));
  const preview = within(overview.getByRole("region", { name: "Shop" }));
  const card = within(screen.getByRole("complementary", { name: "Pay card" }));
  expect(overview.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
    "Shop",
    "About",
  ]);
  expect(card.queryByRole("region", { name: "Shop" })).toBeNull();
  expect(preview.getByRole("link", { name: "View all shop items" })).toHaveAttribute(
    "href",
    "/@design/shop",
  );
  fireEvent.error(preview.getByRole("img", { name: "Print" }));
  const retry = preview.getByRole("button", { name: "Retry media for Print" });
  expect(retry.parentElement?.closest("button")).toBeNull();
  fireEvent.click(retry);
  expect(preview.getByRole("img", { name: "Print" })).toHaveAttribute("src", "/print.png");
  expect(card.queryByText("1 item")).toBeNull();
  fireEvent.click(preview.getByTitle("Add Print to cart"));
  expect(card.getByText("1 item")).toBeInTheDocument();
  fireEvent.click(preview.getByRole("button", { name: "Add one Print" }));
  expect(card.getByText("2 items")).toBeInTheDocument();
  expect(preview.getByRole("button", { name: "Add one Print" })).toBeDisabled();
  view.rerender(sections(client, false));
  expect(screen.queryByRole("region", { name: "Shop" })).toBeNull();
  expect(card.getByText("2 items")).toBeInTheDocument();
});

it("links to the selected chain's inventory and omits an empty preview", () => {
  const client = new QueryClient();
  selected.chainId = 8453;
  const view = render(sections(client));
  expect(screen.getByRole("link", { name: "View all shop items" })).toHaveAttribute(
    "href",
    "/base:7/shop",
  );
  selected.tiers = false;
  view.rerender(sections(client));
  expect(screen.queryByRole("region", { name: "Shop" })).toBeNull();
  expect(screen.getByRole("heading", { name: "About" })).toBeInTheDocument();
});

it("lets a visitor browse while adding to balance and uses the cart due when they choose an item", () => {
  render(sections(new QueryClient()));
  const mode = screen.getByRole("combobox", { name: "Payment mode" });
  const amount = screen.getByRole("textbox", { name: "Amount" });
  fireEvent.change(mode, { target: { value: "addbalance" } });
  fireEvent.change(amount, { target: { value: "123" } });
  const preview = within(screen.getByRole("region", { name: "Shop" }));
  expect(preview.getByRole("link", { name: "View all shop items" })).toBeInTheDocument();
  expect(mode).toHaveValue("addbalance");
  expect(amount).toHaveValue("123");
  fireEvent.click(preview.getByTitle("Add Print to cart"));
  expect(mode).toHaveValue("pay");
  expect(amount).toHaveValue("10");
  expect(screen.getByText("1 item")).toBeInTheDocument();
});
