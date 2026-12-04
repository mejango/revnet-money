import { effectiveTierPrice } from "@bananapus/nana-sdk-core/v6";

export const SHOP_CREDIT_NOTE = "Any excess in the shop’s currency becomes shop credit.";

type SuggestionTier = {
  id: number;
  price: bigint;
  discountPercent: number;
  availableForPurchase?: number | null;
  cantBuyWithCredits: boolean;
};

interface SuggestionInputs {
  tiers: readonly SuggestionTier[];
  /** Raw units of the payment token entered by the user. */
  amount: bigint;
  pricingDecimals: number;
  /** Raw payment-token units per whole shop-pricing unit. */
  pricePerUnit: bigint | null | undefined;
  preventOverspending: boolean | null | undefined;
  /** Credits in the shop's pricing units. */
  credits: bigint | undefined;
}

/** A tier marked fresh-payment-only cannot spend the buyer's saved credit. */
export function appliedShopCredits(totalCost: bigint, restrictedCost: bigint, credits: bigint) {
  const eligibleCost = totalCost - restrictedCost;
  return credits < eligibleCost ? credits : eligibleCost;
}

/** Shop units the hook recognizes after flooring the payment-token conversion. */
export function shopValueOfPayment(amount: bigint, pricingDecimals: number, pricePerUnit: bigint) {
  return (amount * 10n ** BigInt(pricingDecimals)) / pricePerUnit;
}

/** Minimum payment-token amount whose normalized value covers this shop cost. */
export function paymentForShopCost(
  shopAmount: bigint,
  pricingDecimals: number,
  pricePerUnit: bigint,
) {
  const unit = 10n ** BigInt(pricingDecimals);
  return (shopAmount * pricePerUnit + unit - 1n) / unit;
}

export function suggestShopCart({
  tiers,
  amount,
  pricingDecimals,
  pricePerUnit,
  preventOverspending,
  credits,
}: SuggestionInputs) {
  if (
    amount <= 0n ||
    pricePerUnit == null ||
    pricePerUnit <= 0n ||
    credits == null ||
    credits < 0n ||
    preventOverspending == null
  )
    return null;

  // The hook floors once when it converts the entire payment into the shop's currency.
  const freshBudget = shopValueOfPayment(amount, pricingDecimals, pricePerUnit);
  const totalBudget = freshBudget + credits;
  const priced = tiers
    .map((tier) => ({ tier, price: effectiveTierPrice(tier.price, tier.discountPercent) }))
    .sort((a, b) => (a.price === b.price ? a.tier.id - b.tier.id : a.price > b.price ? -1 : 1));
  let shopCost = 0n;
  let restrictedCost = 0n;
  let slots = 99;
  const items: { tierId: number; quantity: number; price: bigint }[] = [];
  for (const { tier, price } of priced) {
    const stock = tier.availableForPurchase;
    if (
      price <= 0n ||
      stock == null ||
      stock <= 0 ||
      !Number.isSafeInteger(stock) ||
      !Number.isInteger(tier.id) ||
      tier.id <= 0 ||
      tier.id > 0xffff
    )
      continue;
    let budget = totalBudget - shopCost;
    if (tier.cantBuyWithCredits && freshBudget - restrictedCost < budget) {
      budget = freshBudget - restrictedCost;
    }
    const cap = Math.min(stock, slots);
    const affordable = budget / price;
    const quantity = affordable >= BigInt(cap) ? cap : Number(affordable);
    if (quantity === 0) continue;
    items.push({ tierId: tier.id, quantity, price });
    const lineCost = BigInt(quantity) * price;
    shopCost += lineCost;
    if (tier.cantBuyWithCredits) restrictedCost += lineCost;
    slots -= quantity;
    if (!slots || shopCost === totalBudget) break;
  }
  if (!items.length || (preventOverspending && shopCost !== totalBudget)) return null;

  const appliedCredits = appliedShopCredits(shopCost, restrictedCost, credits);
  const cost = paymentForShopCost(shopCost - appliedCredits, pricingDecimals, pricePerUnit);
  return { items, cost, remainder: amount - cost };
}

/**
 * The part of a live full-budget plan the cart does not hold yet. Each row carries the quantity
 * still to add and the plan's `total` for its tier, so accepting sets a quantity rather than
 * adding one. Null when the cart holds anything the plan does not cover: the plan's budget is
 * then no longer what the cart spends.
 */
export function remainingShopOffer(
  plan: NonNullable<ReturnType<typeof suggestShopCart>>["items"],
  cart: readonly { tierId: bigint; quantity: number }[],
) {
  const available = new Map(plan.map((item) => [item.tierId, item.quantity]));
  for (const item of cart) {
    const id = Number(item.tierId);
    const quantity = available.get(id);
    if (quantity === undefined || quantity < item.quantity) return null;
    available.set(id, quantity - item.quantity);
  }
  return plan.flatMap(({ tierId, quantity: total, price }) => {
    const quantity = available.get(tierId) ?? 0;
    return quantity > 0 ? [{ tierId, quantity, total, price }] : [];
  });
}
