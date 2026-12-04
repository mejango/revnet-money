import {
  earnedShopCredits,
  paymentForShopCost,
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
    expect(suggestShopCart({ ...checkout, tiers })).toEqual([
      { tierId: 1, quantity: 1, total: 1, price: 8n },
      { tierId: 3, quantity: 1, total: 1, price: 2n },
    ]);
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
    expect(suggestShopCart({ ...checkout, tiers, amount: 10000n })).toEqual([
      { tierId: 6, quantity: 5, total: 5, price: 10n },
      { tierId: 7, quantity: 94, total: 94, price: 2n },
    ]);
    expect(suggestShopCart({ ...checkout, tiers: [tier(9, 0n)] })).toBeNull();
  });

  it("spends only fresh payment on restricted items and applies credits to eligible items", () => {
    const tiers = [tier(8, 5n, 3, true), tier(3, 7n), tier(4, 2n, 2)];
    expect(suggestShopCart({ ...checkout, tiers, amount: 9n, credits: 7n })).toEqual([
      { tierId: 3, quantity: 1, total: 1, price: 7n },
      { tierId: 8, quantity: 1, total: 1, price: 5n },
      { tierId: 4, quantity: 2, total: 2, price: 2n },
    ]);
    expect(suggestShopCart({ ...checkout, tiers: [tier(3, 5n)], credits: 50n })).toEqual([
      { tierId: 3, quantity: 1, total: 1, price: 5n },
    ]);
  });

  it("floors the normalized payment budget and rounds up the combined fresh cost once", () => {
    // The hook converts 11 payment-token units to 15 whole shop units.
    expect(shopValueOfPayment(11n, 1, 7n)).toBe(15n);
    expect(paymentForShopCost(12n, 1, 7n)).toBe(9n);
    // Four shop units per tier cost 2.8 payment-token units each.
    const terms = {
      ...checkout,
      tiers: [tier(1, 4n, 8)],
      amount: 11n,
      pricePerUnit: 7n,
      pricingDecimals: 1,
    };
    expect(suggestShopCart(terms)).toEqual([{ tierId: 1, quantity: 3, total: 3, price: 4n }]);
    expect(suggestShopCart({ ...terms, amount: 2n })).toBeNull();
    // A held item is part of the one rounded cost, never rounded up on its own.
    const held = [{ tierId: 1n, quantity: 1 }];
    expect(suggestShopCart({ ...terms, held })).toEqual([
      { tierId: 1, quantity: 2, total: 3, price: 4n },
    ]);
    // 2 units convert to 2 shop units, short of the held item's 4.
    expect(suggestShopCart({ ...terms, held, amount: 2n })).toBeNull();
  });

  it("offers exact-only collections only when the hook consumes the normalized payment and all credits", () => {
    const terms = { ...checkout, preventOverspending: true, credits: 2n, tiers: [tier(1, 6n, 2)] };
    expect(suggestShopCart(terms)).toEqual([{ tierId: 1, quantity: 2, total: 2, price: 6n }]);
    expect(suggestShopCart({ ...terms, credits: 3n })).toBeNull();
    expect(suggestShopCart({ ...terms, tiers: [tier(1, 10n, 1, true)] })).toBeNull();
    // The same gate once a part is held: the rest must land on the exact total.
    const held = [{ tierId: 1n, quantity: 1 }];
    expect(suggestShopCart({ ...terms, held })).toEqual([
      { tierId: 1, quantity: 1, total: 2, price: 6n },
    ]);
    expect(suggestShopCart({ ...terms, held, credits: 3n })).toBeNull();
  });

  it("waits for the live price, flags, credits and a positive typed amount", () => {
    const terms = { ...checkout, tiers: [tier(1, 2n)] };
    expect(suggestShopCart({ ...terms, amount: 0n })).toBeNull();
    expect(suggestShopCart({ ...terms, credits: undefined })).toBeNull();
    expect(suggestShopCart({ ...terms, pricePerUnit: null })).toBeNull();
    expect(suggestShopCart({ ...terms, preventOverspending: null })).toBeNull();
  });

  it("pays for the cart first, then offers what the rest of the amount covers", () => {
    const terms = { ...checkout, tiers: [tier(1, 4n, 2), tier(2, 1n, 5)] };
    const held = (tierId: bigint, quantity: number) => ({ tierId, quantity });
    const whole = [
      { tierId: 1, quantity: 2, total: 2, price: 4n },
      { tierId: 2, quantity: 2, total: 2, price: 1n },
    ];
    expect(suggestShopCart(terms)).toEqual(whole);
    // An accepted row leaves; a partly held one offers the rest and names the tier's new total.
    expect(suggestShopCart({ ...terms, held: [held(1n, 2)] })).toEqual([whole[1]]);
    expect(suggestShopCart({ ...terms, held: [held(2n, 1)] })).toEqual([
      whole[0],
      { tierId: 2, quantity: 1, total: 2, price: 1n },
    ]);
    // Everything the amount covers is already in the cart: nothing to add again.
    const all = [held(1n, 2), held(2n, 2)];
    expect(suggestShopCart({ ...terms, held: all })).toBeNull();
    // A larger amount offers more of a held tier, up to the stock the cart has not taken.
    expect(suggestShopCart({ ...terms, held: all, amount: 20n })).toEqual([
      { tierId: 2, quantity: 3, total: 5, price: 1n },
    ]);
  });

  it("keeps a cheaper held item that a plan for the whole amount would have displaced", () => {
    const terms = { ...checkout, tiers: [tier(1, 10n), tier(2, 3n, 5)] };
    // An empty cart spends all 10 on the dearer tier, which leaves no room for the held one.
    expect(suggestShopCart(terms)).toEqual([{ tierId: 1, quantity: 1, total: 1, price: 10n }]);
    expect(suggestShopCart({ ...terms, held: [{ tierId: 2n, quantity: 1 }] })).toEqual([
      { tierId: 2, quantity: 2, total: 3, price: 3n },
    ]);
  });

  it("offers nothing when the amount, stock or slots no longer cover the cart", () => {
    const terms = { ...checkout, tiers: [tier(1, 4n, 2), tier(2, 1n, 2000)] };
    const held = (tierId: bigint, quantity: number) => [{ tierId, quantity }];
    // More than is in stock, a tier that is gone, and a cart dearer than the payment.
    expect(suggestShopCart({ ...terms, held: held(1n, 3) })).toBeNull();
    expect(suggestShopCart({ ...terms, held: held(9n, 1) })).toBeNull();
    expect(suggestShopCart({ ...terms, held: held(1n, 2), amount: 7n })).toBeNull();
    // Held and offered items share the 99 a payment can mint.
    const large = { ...terms, amount: 500n };
    expect(suggestShopCart({ ...large, held: held(2n, 97) })).toEqual([
      { tierId: 1, quantity: 2, total: 2, price: 4n },
    ]);
    expect(suggestShopCart({ ...large, held: held(2n, 98) })).toEqual([
      { tierId: 1, quantity: 1, total: 1, price: 4n },
    ]);
    expect(suggestShopCart({ ...large, held: held(2n, 99) })).toBeNull();
    expect(suggestShopCart({ ...large, held: held(2n, 100) })).toBeNull();
  });

  it("reserves fresh payment for held fresh-only items before credits buy anything more", () => {
    const tiers = [tier(8, 5n, 3, true), tier(3, 7n), tier(4, 2n, 2)];
    const terms = { ...checkout, tiers, amount: 9n, credits: 7n };
    // 5 of the 9 fresh is spoken for. Credits cover the 7, and the last 4 fresh buy two at 2.
    expect(suggestShopCart({ ...terms, held: [{ tierId: 8n, quantity: 1 }] })).toEqual([
      { tierId: 3, quantity: 1, total: 1, price: 7n },
      { tierId: 4, quantity: 2, total: 2, price: 2n },
    ]);
    // Two fresh-only items need 10 fresh. Credits cannot make up the difference.
    expect(suggestShopCart({ ...terms, held: [{ tierId: 8n, quantity: 2 }] })).toBeNull();
  });
});

describe("shop credits a payment newly earns", () => {
  const tiers = [tier(1, 4n, 5), tier(2, 3n, 5, true)];
  const held = (...quantities: number[]) =>
    quantities.map((quantity, index) => ({ tierId: BigInt(index + 1), quantity }));

  it("is the whole normalized payment with no items, then what the full cart leaves of it", () => {
    expect(earnedShopCredits({ ...checkout, tiers })).toBe(10n);
    expect(earnedShopCredits({ ...checkout, tiers: [] })).toBe(10n);
    expect(earnedShopCredits({ ...checkout, tiers, held: held(1) })).toBe(6n);
    expect(earnedShopCredits({ ...checkout, tiers, held: held(1, 1) })).toBe(3n);
    expect(earnedShopCredits({ ...checkout, tiers, held: held(1, 2) })).toBe(0n);
    // The hook floors 11 payment-token units to 15 shop units before the 4 is taken.
    const converted = { ...checkout, tiers, amount: 11n, pricePerUnit: 7n, pricingDecimals: 1 };
    expect(earnedShopCredits({ ...converted, held: held(1) })).toBe(11n);
  });

  it("never counts credits already held, whether or not the cart spends them", () => {
    const terms = { ...checkout, tiers, credits: 50n };
    expect(earnedShopCredits(terms)).toBe(10n);
    // 10 fresh against a cart of 8: 2 is new, however much saved credit the hook nets off.
    expect(earnedShopCredits({ ...terms, held: held(2) })).toBe(2n);
    // Saved credit pays for part of the cart: the payment adds none.
    expect(earnedShopCredits({ ...terms, held: held(3) })).toBe(0n);
  });

  it("is zero when the hook would revert or what it reads is unknown", () => {
    const terms = { ...checkout, tiers, credits: 50n };
    // Fresh-only items need 12 fresh, and the cart costs more than payment and credit together.
    expect(earnedShopCredits({ ...terms, held: [{ tierId: 2n, quantity: 4 }] })).toBe(0n);
    expect(earnedShopCredits({ ...checkout, tiers, held: held(3) })).toBe(0n);
    // More than is in stock, stock unread, and a tier the inventory no longer lists.
    expect(earnedShopCredits({ ...checkout, tiers: [tier(1, 1n, 1)], held: held(2) })).toBe(0n);
    expect(earnedShopCredits({ ...checkout, tiers: [tier(1, 1n, null)], held: held(1) })).toBe(0n);
    expect(earnedShopCredits({ ...checkout, tiers: [], held: held(1) })).toBe(0n);
    for (const unknown of [
      { preventOverspending: true },
      { preventOverspending: null },
      { pricePerUnit: null },
      { pricePerUnit: 0n },
      { credits: undefined },
      { amount: 0n },
    ])
      expect(earnedShopCredits({ ...checkout, tiers, ...unknown })).toBe(0n);
  });
});
