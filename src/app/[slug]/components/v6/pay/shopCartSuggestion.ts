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
  /** What the cart already holds at this shop. */
  held?: readonly { tierId: bigint | number; quantity: number }[];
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

/**
 * The cart's held quantities charged against the typed payment: their live cost, fresh-only
 * share, eligible credits, stock and part of the 99 slots. Null when an input the hook reads is
 * unknown, or when the payment, stock or slots do not cover the cart, where the hook reverts.
 */
function reserveHeldCart({
  tiers,
  held = [],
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
  const holding = new Map<number, number>();
  for (const { tierId, quantity } of held) {
    if (!Number.isInteger(quantity) || quantity <= 0) return null;
    holding.set(Number(tierId), (holding.get(Number(tierId)) ?? 0) + quantity);
  }
  const priced = tiers.map((tier) => {
    const stock = tier.availableForPurchase;
    const encodable = Number.isInteger(tier.id) && tier.id > 0 && tier.id <= 0xffff;
    return {
      tier,
      price: effectiveTierPrice(tier.price, tier.discountPercent),
      stock: encodable && stock != null && Number.isSafeInteger(stock) ? stock : 0,
    };
  });
  const cart = { cost: 0n, restrictedCost: 0n, slots: 99 };
  const take = (tier: SuggestionTier, price: bigint, quantity: number) => {
    const lineCost = BigInt(quantity) * price;
    cart.cost += lineCost;
    if (tier.cantBuyWithCredits) cart.restrictedCost += lineCost;
    cart.slots -= quantity;
  };

  let unmatched = holding.size;
  for (const { tier, price, stock } of priced) {
    const quantity = holding.get(tier.id);
    if (quantity === undefined) continue;
    if (quantity > stock || price < 0n) return null;
    take(tier, price, quantity);
    unmatched -= 1;
  }
  // Credits pay only for eligible items, so the fresh-only share needs fresh payment alone.
  if (unmatched || cart.slots < 0 || cart.restrictedCost > freshBudget || cart.cost > totalBudget)
    return null;
  return { priced, holding, freshBudget, totalBudget, cart, take };
}

/**
 * Shop credit this payment newly earns, in the shop's pricing units: the fresh value the hook
 * recognizes beyond the whole cart's live cost, which is the whole value while the cart is empty.
 * Credits the payer already holds are never part of it, and credits applied to the cart do not
 * raise it. Zero when the shop refuses overspending, an input is unknown or the cart would revert.
 */
export function earnedShopCredits(inputs: SuggestionInputs) {
  const reserved = inputs.preventOverspending === false ? reserveHeldCart(inputs) : null;
  if (!reserved || reserved.freshBudget <= reserved.cart.cost) return 0n;
  return reserved.freshBudget - reserved.cart.cost;
}

/**
 * Items the typed payment could still buy once everything the cart holds is paid for. Each
 * offered row carries the quantity to add and the `total` its tier would hold, so accepting sets
 * a quantity rather than adding one. Null when nothing more fits or the held cart is invalid.
 */
export function suggestShopCart(inputs: SuggestionInputs) {
  const reserved = reserveHeldCart(inputs);
  if (!reserved) return null;
  const { priced, holding, freshBudget, totalBudget, cart, take } = reserved;

  const items: { tierId: number; quantity: number; total: number; price: bigint }[] = [];
  priced.sort((a, b) => (a.price === b.price ? a.tier.id - b.tier.id : a.price > b.price ? -1 : 1));
  for (const { tier, price, stock } of priced) {
    if (!cart.slots || cart.cost === totalBudget) break;
    if (price <= 0n) continue;
    const held = holding.get(tier.id) ?? 0;
    let budget = totalBudget - cart.cost;
    if (tier.cantBuyWithCredits && freshBudget - cart.restrictedCost < budget) {
      budget = freshBudget - cart.restrictedCost;
    }
    const cap = Math.min(stock - held, cart.slots);
    const affordable = budget / price;
    const quantity = affordable >= BigInt(cap) ? cap : Number(affordable);
    if (quantity <= 0) continue;
    items.push({ tierId: tier.id, quantity, total: held + quantity, price });
    take(tier, price, quantity);
  }
  if (!items.length || (inputs.preventOverspending && cart.cost !== totalBudget)) return null;

  return items;
}
