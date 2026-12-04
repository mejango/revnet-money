import {
  remainingShopOffer,
  shopValueOfPayment,
  suggestShopCart,
} from "@/app/[slug]/components/v6/pay/shopCartSuggestion";
import { describe, expect, it } from "vitest";

function tier(
  id: number,
  price: bigint,
  availableForPurchase: number | null = 1,
  cantBuyWithCredits = false,
) {
  return { id, price, discountPercent: 0, availableForPurchase, cantBuyWithCredits };
}

const checkout = {
  amount: 10n,
  pricingDecimals: 0,
  pricePerUnit: 1n,
  preventOverspending: false,
  credits: 0n,
};

describe("shop cart suggestions", () => {
  it("starts with the highest discounted price and breaks ties by tier ID", () => {
    const tiers = [
      tier(3, 2n, 10),
      tier(4, 8n),
      tier(2, 8n),
      { ...tier(1, 18n), discountPercent: 120 },
    ];
    expect(suggestShopCart({ ...checkout, tiers })).toEqual({
      items: [
        { tierId: 1, quantity: 1, price: 8n },
        { tierId: 3, quantity: 1, price: 2n },
      ],
      cost: 10n,
      remainder: 0n,
    });
  });

  it("skips free, unavailable, and unencodable tiers, and bounds the whole suggestion", () => {
    const tiers = [
      tier(65536, 60n),
      tier(0, 60n),
      tier(4, 55n, null),
      tier(5, 50n, 0),
      tier(6, 10n, 5),
      tier(7, 2n, 2000),
      tier(8, 0n, 2000),
    ];
    expect(suggestShopCart({ ...checkout, tiers, amount: 10000n })).toEqual({
      items: [
        { tierId: 6, quantity: 5, price: 10n },
        { tierId: 7, quantity: 94, price: 2n },
      ],
      cost: 238n,
      remainder: 9762n,
    });
    expect(suggestShopCart({ ...checkout, tiers: [tier(9, 0n)] })).toBeNull();
  });

  it("spends only fresh payment on restricted items and applies credits to eligible items", () => {
    const tiers = [tier(8, 5n, 3, true), tier(3, 7n), tier(4, 2n, 2)];
    expect(suggestShopCart({ ...checkout, tiers, amount: 9n, credits: 7n })).toEqual({
      items: [
        { tierId: 3, quantity: 1, price: 7n },
        { tierId: 8, quantity: 1, price: 5n },
        { tierId: 4, quantity: 2, price: 2n },
      ],
      cost: 9n,
      remainder: 0n,
    });
    expect(suggestShopCart({ ...checkout, tiers: [tier(3, 5n)], credits: 50n })).toMatchObject({
      cost: 0n,
      remainder: 10n,
    });
  });

  it("floors the normalized payment budget and rounds up the combined fresh cost once", () => {
    // The hook converts 11 payment-token units to 15 whole shop units.
    expect(shopValueOfPayment(11n, 1, 7n)).toBe(15n);
    // Four shop units per tier cost 2.8 payment-token units each.
    const terms = {
      ...checkout,
      tiers: [tier(1, 4n, 8)],
      amount: 11n,
      pricePerUnit: 7n,
      pricingDecimals: 1,
    };
    expect(suggestShopCart(terms)).toEqual({
      items: [{ tierId: 1, quantity: 3, price: 4n }],
      cost: 9n,
      remainder: 2n,
    });
    expect(suggestShopCart({ ...terms, amount: 2n })).toBeNull();
  });

  it("offers exact-only collections only when the hook consumes the normalized payment and all credits", () => {
    const terms = { ...checkout, preventOverspending: true, credits: 2n, tiers: [tier(1, 6n, 2)] };
    expect(suggestShopCart(terms)).toMatchObject({ cost: 10n, remainder: 0n });
    expect(suggestShopCart({ ...terms, credits: 3n })).toBeNull();
    expect(suggestShopCart({ ...terms, tiers: [tier(1, 10n, 1, true)] })).toBeNull();
  });

  it("waits for the live price, flags, credits and a positive typed amount", () => {
    const terms = { ...checkout, tiers: [tier(1, 2n)] };
    expect(suggestShopCart({ ...terms, amount: 0n })).toBeNull();
    expect(suggestShopCart({ ...terms, credits: undefined })).toBeNull();
    expect(suggestShopCart({ ...terms, pricePerUnit: null })).toBeNull();
    expect(suggestShopCart({ ...terms, preventOverspending: null })).toBeNull();
  });

  it("offers only what the cart lacks of the plan, and nothing once the cart leaves the plan", () => {
    const plan = suggestShopCart({ ...checkout, tiers: [tier(1, 4n, 2), tier(2, 1n, 5)] })!.items;
    const whole = [
      { tierId: 1, quantity: 2, total: 2, price: 4n },
      { tierId: 2, quantity: 2, total: 2, price: 1n },
    ];
    expect(remainingShopOffer(plan, [])).toEqual(whole);
    // An accepted row leaves; a partly held one offers the rest and still names the plan's total.
    expect(remainingShopOffer(plan, [{ tierId: 1n, quantity: 2 }])).toEqual([whole[1]]);
    expect(remainingShopOffer(plan, [{ tierId: 2n, quantity: 1 }])).toEqual([
      whole[0],
      { tierId: 2, quantity: 1, total: 2, price: 1n },
    ]);
    // The whole plan in the cart leaves nothing to add again.
    expect(
      remainingShopOffer(plan, [
        { tierId: 1n, quantity: 2 },
        { tierId: 2n, quantity: 2 },
      ]),
    ).toEqual([]);
    // More than the plan holds, or a tier outside it, spends a budget the plan did not check.
    expect(remainingShopOffer(plan, [{ tierId: 1n, quantity: 3 }])).toBeNull();
    expect(remainingShopOffer(plan, [{ tierId: 9n, quantity: 1 }])).toBeNull();
    // Stock fell below what was accepted: the new plan no longer covers the cart.
    const shrunk = suggestShopCart({ ...checkout, tiers: [tier(1, 4n, 1), tier(2, 1n, 5)] })!.items;
    expect(remainingShopOffer(shrunk, [{ tierId: 1n, quantity: 2 }])).toBeNull();
  });
});
