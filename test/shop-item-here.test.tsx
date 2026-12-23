import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ segment: null as string | null, search: "" }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  useSelectedLayoutSegment: () => mocks.segment,
}));
vi.mock("next/dynamic", () => ({
  default: () => (props: { tier: { id: number }; onClose: () => void }) => (
    <div role="dialog">
      Item {props.tier.id}
      <button onClick={props.onClose}>Close</button>
    </div>
  ),
}));
vi.mock("@/app/[slug]/components/v6/shop/shopLib", () => ({
  useShopInventory: () => ({ data: shop, isLoading: false }),
  useTierMedia: () => ({ data: {} }),
}));

import { ShopItemHere, ShopItemLink } from "@/app/[slug]/components/v6/shop/ShopItemHere";
import { fireEvent, render, screen } from "@testing-library/react";

const HOOK = "0x0000000000000000000000000000000000000721";
const shop = { hook: HOOK, tiers: [{ id: 7, category: 0 }] };
const projects = [
  { chainId: 1, projectId: 13 },
  { chainId: 8453, projectId: 21 },
] as never;

function page(link: { chainId: number; tierId?: number; hook?: string }) {
  return render(
    <ShopItemHere chainId={1} projectId={13n} projects={projects}>
      <ShopItemLink chainId={link.chainId} tierId={link.tierId ?? 7} hook={link.hook ?? HOOK}>
        Print
      </ShopItemLink>
    </ShopItemHere>,
  );
}

describe("a shop item link on its project's page", () => {
  beforeEach(() => {
    mocks.segment = null;
    mocks.search = "";
    window.history.replaceState(null, "", "/eth:13/activity?tab=all");
  });

  it("opens the item over the tab the visitor is on", () => {
    page({ chainId: 1 });
    const link = screen.getByRole("link", { name: "Print" });
    expect(link).toHaveAttribute("href", `/eth:13/shop?item=7&hook=${HOOK}`);
    // jsdom follows no link: an unprevented click would leave the address alone too, so check both.
    expect(fireEvent.click(link)).toBe(false);
    expect(window.location.pathname).toBe("/eth:13/activity");
    expect(window.location.search).toBe(`?tab=all&item=7&hook=${HOOK}`);
  });

  it("leaves another chain's deployment, and a new-tab click, to the link", () => {
    page({ chainId: 8453 });
    const link = screen.getByRole("link", { name: "Print" });
    expect(link).toHaveAttribute("href", `/base:21/shop?item=7&hook=${HOOK}`);
    expect(fireEvent.click(link)).toBe(true);
    expect(window.location.search).toBe("?tab=all");
  });

  it("leaves a modified click to the browser", () => {
    page({ chainId: 1 });
    expect(fireEvent.click(screen.getByRole("link", { name: "Print" }), { metaKey: true })).toBe(
      true,
    );
    expect(window.location.search).toBe("?tab=all");
  });

  it("shows the item named in the address, and closing keeps the tab", () => {
    mocks.search = `tab=all&item=7&hook=${HOOK}`;
    window.history.replaceState(null, "", `/eth:13/activity?${mocks.search}`);
    page({ chainId: 1 });
    expect(screen.getByRole("dialog")).toHaveTextContent("Item 7");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(window.location.pathname + window.location.search).toBe("/eth:13/activity?tab=all");
  });

  it.each([
    ["the Shop tab's inventory, which shows its own", "shop", `item=7&hook=${HOOK}`],
    ["an item of another collection", null, `item=7&hook=0x${"11".repeat(20)}`],
    ["an unknown item", null, `item=9&hook=${HOOK}`],
    ["two items", null, `item=7&item=8&hook=${HOOK}`],
    ["no item", null, ""],
  ])("shows nothing over %s", (_name, segment, search) => {
    mocks.segment = segment;
    mocks.search = search;
    page({ chainId: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("drops an item the shop no longer lists from the address", () => {
    mocks.search = `tab=all&item=9&hook=${HOOK}`;
    window.history.replaceState(null, "", `/eth:13/activity?${mocks.search}`);
    page({ chainId: 1 });
    expect(window.location.search).toBe("?tab=all");
  });

  it("shows over the Shop tab's customers, where the inventory is not showing", () => {
    mocks.segment = "shop";
    mocks.search = `subtab=customers&item=7&hook=${HOOK}`;
    page({ chainId: 1 });
    expect(screen.getByRole("dialog")).toHaveTextContent("Item 7");
  });

  it("is plain text where no shop can be named", () => {
    render(
      <ShopItemLink chainId={1} tierId={7} hook={HOOK} className="frame">
        Print
      </ShopItemLink>,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Print")).toHaveClass("frame");
  });
});
