import type { ActivityEvent } from "./ActivityItem";

// Pure title-slot copy shared by the feed row, its share sheet and the server card.

const ACTIVITY_LABELS: Record<ActivityEvent["type"], string> = {
  in: "Payment",
  signal: "Signal",
  out: "Cash out",
  addToBalance: "Deposit",
  mint: "Minted",
  autoIssue: "Auto issuance",
  deployErc20: "Token deployed",
  projectCreate: "Created",
  projectTransfer: "Ownership",
  operatorPermissionsSet: "Permissions",
  rulesetQueued: "Rules queued",
  swapBuy: "Swap",
  swapSell: "Swap",
  issuance: "Issuance",
  swap: "Swap",
  buybackPool: "Buyback pool",
  payout: "Payout",
  reserved: "Splits",
  reservedSplit: "Splits",
  bridgeSend: "Bridged out",
  bridgeClaim: "Bridged in",
  borrowLoan: "Loan",
  repayLoan: "Loan repaid",
  liquidateLoan: "Loan liquidated",
  mintNft: "Item minted",
};

export type ActivityTag = "in" | "out" | "signaled support" | "reserved distro";

// A signal moves no money but is still support coming in: it wears a tag of its own.
const TAGS: Partial<Record<ActivityEvent["type"], ActivityTag>> = {
  in: "in",
  addToBalance: "in",
  swapBuy: "in",
  issuance: "in",
  signal: "signaled support",
  out: "out",
  swapSell: "out",
  reserved: "reserved distro",
};

/**
 * The row's title slot: the amount, a reserved distribution's token count, and the
 * flow tag, or the event's label when it has none of those.
 */
export function activityTitleParts(event: ActivityEvent, projectTokenSymbol: string) {
  const amount = event.baseAmount
    ? [event.baseAmount, event.baseTokenSymbol].filter(Boolean).join(" ")
    : null;
  const count = event.type === "reserved" ? `${event.tokenCount} ${projectTokenSymbol}` : null;
  const tag = TAGS[event.type] ?? null;
  const label = amount || tag ? null : ACTIVITY_LABELS[event.type];
  return { amount, count, tag, label };
}

/** The title slot as plain text ("2 USDC in", "Signaled support"), for share sheets and cards. */
export function activityTitleText(event: ActivityEvent, projectTokenSymbol: string): string {
  const { amount, count, tag, label } = activityTitleParts(event, projectTokenSymbol);
  const text = [amount, count, tag ?? label].filter(Boolean).join(" ");
  return text[0].toUpperCase() + text.slice(1);
}
