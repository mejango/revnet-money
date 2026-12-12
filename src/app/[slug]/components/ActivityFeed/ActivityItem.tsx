"use client";

import { TierMediaPreview } from "@/app/[slug]/components/v6/shop/TierMediaPreview";
import { chainDisplayName } from "@/app/constants";
import { ChainLogo } from "@/components/ChainLogo";
import { DateRelative } from "@/components/DateRelative";
import EtherscanLink from "@/components/EtherscanLink";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { StickyRecipient } from "@/components/sticky/StickyRecipient";
import { farcasterComposeUrl } from "@/lib/farcaster-compose";
import { ipfsUriToAppUrl } from "@/lib/ipfs";
import { memoMedia } from "@/lib/memo-media";
import { useJBTokenContext } from "@/lib/nana/project";
import type { JBChainId } from "@/lib/nana/types";
import { stickyRecipientLabel } from "@/lib/sticky";
import { formatTokenSymbol } from "@/lib/utils";
import { JB_CHAINS, SPLITS_TOTAL_PERCENT } from "@bananapus/nana-sdk-core";
import type { Address, Chain } from "viem";
import { formatShopAmount, useShopInventory, useTierMedia } from "../v6/shop/shopLib";
import { payRoles, type PayAttribution, type RolePart } from "./payRoles";

type ActivityEventType =
  | "in"
  | "signal"
  | "out"
  | "addToBalance"
  | "mint"
  | "autoIssue"
  | "deployErc20"
  | "projectCreate"
  | "projectTransfer"
  | "operatorPermissionsSet"
  | "rulesetQueued"
  | "swapBuy"
  | "swapSell"
  | "issuance"
  | "swap"
  | "buybackPool"
  | "payout"
  | "reserved"
  | "reservedSplit"
  | "bridgeSend"
  | "bridgeClaim"
  | "borrowLoan"
  | "repayLoan"
  | "liquidateLoan"
  | "mintNft";

const ACTIVITY_LABELS: Record<ActivityEventType, string> = {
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

export interface ActivityEvent {
  id: string;
  type: ActivityEventType;
  txHash: string;
  timestamp: number;
  beneficiary: Address;
  chainId: JBChainId;
  /** Matching setup on other chains, each with its own original transaction. */
  chains?: { chainId: JBChainId; txHash: string }[];
  baseAmount?: string;
  /** The unabbreviated amount (and raw accounting amount when the headline is USD). */
  exactAmount?: string;
  baseTokenSymbol?: string;
  tokenCount?: string;
  /** Exact whole-token amount retained when the displayed count is abbreviated. */
  exactTokenCount?: string;
  /** The unformatted token count, for ordering same-tx reserved-split receipts. */
  rawTokenCount?: string;
  memo?: string;
  /** Pre-formatted suffix detail, e.g. "ART" for deployErc20 or a truncated address for transfers. */
  detail?: string;
  /** Other events from the same transaction, folded into this row's sentence. */
  also?: ActivityEvent[];
  /** A pay's funding and recipient roles, as far as the indexed evidence shows. */
  attribution?: PayAttribution;
  /** A 721 mint: which item, what was paid for it, and for which project. */
  item?: { projectId: number; tierId: number; amountPaid: string };
  /** A reserved-split receipt paid to Sticky holders: the group and the Sticky token. */
  sticky?: { projectId: bigint; beneficiary: Address };
}

/** A tx with several pays reads as one payment and names who got what. */
function fansOut(entries: ActivityEvent[]): boolean {
  return entries.filter((entry) => entry.type === "in").length > 1;
}

const issuedTokens = (event: ActivityEvent) => !!event.tokenCount && event.tokenCount !== "0";

const shortAddress = (address?: Address) =>
  address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";

/** Pay roles as plain text, for the share copy. */
const rolesText = (parts: RolePart[]) =>
  parts
    .map((part) => (typeof part === "string" ? part : (part.label ?? shortAddress(part.address))))
    .join("");

/** Pay roles as links: a named contract to its own address, an account to its profile. */
function RoleParts({ parts, chain }: { parts: RolePart[]; chain: Chain }) {
  return (
    <>
      {parts.map((part, index) =>
        typeof part === "string" ? (
          part
        ) : part.label ? (
          <EtherscanLink key={index} value={part.address} chain={chain}>
            {part.label}
          </EtherscanLink>
        ) : (
          <ProfileAvatar key={index} address={part.address} short chain={chain} />
        ),
      )}
    </>
  );
}

/**
 * The group members worth describing. A zero-issuance pay's "paid in" adds
 * nothing next to the row's amount and "in" tag, so it contributes no
 * fragment when other actions exist — it still anchors the row's meta.
 */
function describableEntries(event: ActivityEvent): ActivityEvent[] {
  const entries = [event, ...(event.also ?? [])];
  if (entries.length === 1) return entries;
  // A reserved distribution's receipts name who got what — its own
  // "distributed" fragment adds nothing beside them.
  const hasReceipts = entries.some((entry) => entry.type === "reservedSplit");
  // A fan-out's buyback swaps carry the payer, not the payee; the remint each
  // one pairs with already names who got what.
  const fanOut = fansOut(entries);
  // A pay whose funder differs from its siblings' keeps its fragment: nothing
  // else in the row says who funded it.
  const { legLead } = payRoles(event);
  const visible = entries.filter((entry) => {
    if (entry.type === "in") return issuedTokens(entry) || legLead(entry).length > 0;
    if (entry.type === "reserved") return !hasReceipts;
    if (entry.type === "swapBuy") return !fanOut;
    return true;
  });
  return visible.length ? visible : entries;
}

/** Whether the row's transaction distributed reserved tokens — its receipts then read "to <recipient>". */
function distributesReserved(event: ActivityEvent): boolean {
  return event.type === "reserved" || !!event.also?.some((entry) => entry.type === "reserved");
}

/** One sentence for a row and its same-tx companions: "bought …, and received …". */
export function combinedDescription(event: ActivityEvent, projectTokenSymbol: string): string {
  const distributed = distributesReserved(event);
  const fanOut = fansOut([event, ...(event.also ?? [])]);
  const { legLead } = payRoles(event);
  const fragments = describableEntries(event).map((entry) => {
    const lead = rolesText(legLead(entry));
    const text = eventDescription(entry, projectTokenSymbol, distributed, fanOut);
    return lead ? `${text}, ${lead}` : text;
  });
  if (fragments.length === 1) return fragments[0];
  if (fragments.length === 2) return `${fragments[0]} and ${fragments[1]}`;
  return `${fragments.slice(0, -1).join(", ")}, and ${fragments[fragments.length - 1]}`;
}

type DescriptionParts = {
  /** An address the sentence opens with ("<who> got …"), rendered as a profile link. */
  lead?: Address;
  pre: string;
  /** The token amount, slightly emphasized when rendered (same color, heavier weight). */
  strong?: string;
  post?: string;
  /** An address the sentence ends on, rendered as a profile link. */
  recipient?: Address;
  /** Sticky holders the sentence ends on, named by group and token. */
  sticky?: { projectId: bigint; beneficiary: Address };
};

function descriptionParts(
  event: ActivityEvent,
  projectTokenSymbol: string,
  distributed = false,
  fanOut = false,
): DescriptionParts {
  const count = `${event.tokenCount} ${projectTokenSymbol}`;
  switch (event.type) {
    case "in":
      // Acquisitions read "bought <amount> <token> <source>", matching the
      // buyback fragment. A buyback-routed pay issues nothing itself — the
      // same-tx remint row carries the payer's receipt, so "bought 0" would
      // misread.
      if (!issuedTokens(event)) {
        return fanOut && event.attribution?.recipient
          ? { pre: "paid in, beneficiary ", recipient: event.attribution?.recipient }
          : { pre: "paid in" };
      }
      return fanOut
        ? { lead: event.attribution?.recipient, pre: " got ", strong: count }
        : { pre: "bought ", strong: count, post: " from issuance" };
    case "signal":
      return { pre: "signaled support" };
    case "out":
      return { pre: "cashed out ", strong: count };
    case "addToBalance":
      return { pre: "added to balance" };
    case "mint":
      // `detail` marks the reserved-rate remint of a same-tx buyback swap.
      if (fanOut) {
        return {
          lead: event.beneficiary,
          pre: " got ",
          strong: count,
          post: event.detail ? ` ${event.detail}` : undefined,
        };
      }
      return event.detail
        ? { pre: "received ", strong: count, post: ` ${event.detail}` }
        : { pre: "minted ", strong: count };
    case "autoIssue":
      return { pre: "auto-issued ", strong: count };
    case "deployErc20":
      return { pre: `deployed the ${event.detail ?? projectTokenSymbol} token` };
    case "projectCreate":
      return { pre: "created the project" };
    case "projectTransfer":
      return { pre: `transferred the project${event.detail ? ` to ${event.detail}` : ""}` };
    case "operatorPermissionsSet":
      return { pre: "updated permissions" };
    case "rulesetQueued":
      return { pre: "queued a ruleset" };
    case "swapBuy":
      return { pre: "bought ", strong: count, post: " via the buyback pool" };
    case "swapSell":
      return { pre: "sold ", strong: count, post: " via the buyback pool" };
    case "issuance":
      return { pre: "bought ", strong: count, post: " from issuance" };
    case "swap":
      return { pre: "swapped ", strong: count, post: " via the buyback pool" };
    case "buybackPool":
      return { pre: "set the buyback pool" };
    case "payout":
      return { pre: "sent payouts" };
    case "bridgeSend":
      return { pre: "sending ", strong: count, post: ` to ${event.detail}` };
    case "bridgeClaim":
      return { pre: "claimed ", strong: count, post: ` from ${event.detail}` };
    case "borrowLoan":
      return { pre: "borrowed against ", strong: count };
    case "repayLoan":
      return { pre: "repaid a loan" };
    case "liquidateLoan":
      return { pre: "liquidated a loan" };
    case "reserved":
      return { pre: "distributed reserved ", strong: count };
    case "mintNft":
      return { pre: `minted item #${event.item?.tierId ?? ""}` };
    case "reservedSplit":
      // Under its distribution a receipt names who got what; on its own it
      // is what the account received.
      if (!distributed) return { pre: "received ", strong: count, post: " from a reserved split" };
      if (event.sticky) return { pre: "", strong: count, post: " to ", sticky: event.sticky };
      return event.detail
        ? { pre: "", strong: count, post: ` to ${event.detail}` }
        : { pre: "", strong: count, post: " to ", recipient: event.beneficiary };
  }
}

function eventDescription(
  event: ActivityEvent,
  projectTokenSymbol: string,
  distributed = false,
  fanOut = false,
): string {
  const parts = descriptionParts(event, projectTokenSymbol, distributed, fanOut);
  return `${shortAddress(parts.lead)}${parts.pre}${parts.strong ?? ""}${parts.post ?? ""}${shortAddress(parts.recipient)}${parts.sticky ? stickyRecipientLabel(parts.sticky) : ""}`;
}

/** Hand-rolled markers: the dot sits flush left while wrapped lines keep hanging-indent alignment with the first line's text. */
const BULLET_CLASS =
  "relative break-words pl-3.5 before:absolute before:left-0 before:top-[5px] before:h-1.5 before:w-1.5 before:rounded-full before:bg-zinc-300 before:content-['']";

/**
 * "minted item #2" grows into the item's name and, when the tier splits its
 * sales, a second bullet for the share of this payment that went to the split
 * recipients — the part of the price the buyer's token count does not account for.
 */
function ItemMintBullets({
  chainId,
  item,
}: {
  chainId: JBChainId;
  item: NonNullable<ActivityEvent["item"]>;
}) {
  const shop = useShopInventory(chainId, BigInt(item.projectId));
  const tier = shop.data?.tiers.find((entry) => entry.id === item.tierId);
  const media = useTierMedia(
    chainId,
    tier && shop.data
      ? {
          hook: shop.data.hook,
          store: shop.data.store,
          tiers: [tier],
          hasResolver: shop.data.tiers.some((entry) => entry.resolvedUri),
        }
      : null,
  );
  const tierMedia = media.data[item.tierId];
  const name = tierMedia?.name;
  const split =
    tier && shop.data && tier.splitPercent > 0
      ? {
          amount: `${formatShopAmount(
            (BigInt(item.amountPaid) * BigInt(tier.splitPercent)) / BigInt(SPLITS_TOTAL_PERCENT),
            shop.data.pricing.decimals,
          )} ${shop.data.pricing.symbol}`,
          percent: `${tier.splitPercent / 1e7}%`,
        }
      : null;
  return (
    <>
      {/* The item's art, at the size of a note's picture. */}
      <li className="pt-1">
        <figure className="flex w-40 max-w-full flex-col items-center text-center">
          <div className="mb-1 h-40 w-40 max-w-full overflow-hidden border border-zinc-300">
            <TierMediaPreview
              media={tierMedia}
              tierId={item.tierId}
              alt={name ?? `Item #${item.tierId}`}
            />
          </div>
          <figcaption className="break-words text-xs font-medium leading-snug text-zinc-900">
            {name ?? `Item #${item.tierId}`}
          </figcaption>
        </figure>
      </li>
      {split ? (
        <li className={BULLET_CLASS}>
          <span className="font-medium">{split.amount}</span>
          {` (${split.percent}) sent to item recipients`}
        </li>
      ) : null}
    </>
  );
}

/** Project-page wrapper: reads the project token context for the symbol. */
export function ActivityItem({ event }: { event: ActivityEvent }) {
  const { token } = useJBTokenContext();

  if (!token?.data) return null;

  return (
    <ActivityItemRow event={event} projectTokenSymbol={formatTokenSymbol(token.data.symbol)} />
  );
}

/**
 * Context-free row renderer, usable outside a ProjectProvider (e.g. the
 * account view). When the symbol is unknown, amounts render without one.
 */
export function ActivityItemRow({
  event,
  projectTokenSymbol: symbol,
}: {
  event: ActivityEvent;
  projectTokenSymbol?: string;
}) {
  const chain = JB_CHAINS[event.chainId].chain;

  const projectTokenSymbol = symbol ?? "tokens";
  const isPayEvent = event.type === "in";
  const isInflow =
    isPayEvent ||
    event.type === "addToBalance" ||
    event.type === "swapBuy" ||
    event.type === "issuance";
  const isOutflow = event.type === "out" || event.type === "swapSell";
  // A signal moves no money but is still support coming in: it wears the inflow tag.
  const isSignal = event.type === "signal";
  // These rows identify the recipient, which need not be the caller.
  const isRecipient =
    event.type === "mint" ||
    event.type === "autoIssue" ||
    event.type === "reservedSplit" ||
    event.type === "mintNft";
  // A reserved distribution leads with the count the way value flows lead
  // with the amount: "3.6M ART" tagged "reserved distro".
  const isReserved = event.type === "reserved";
  const hasFlowTitle = !!event.baseAmount || isInflow || isOutflow || isReserved || isSignal;
  const distributed = distributesReserved(event);
  const fanOut = fansOut([event, ...(event.also ?? [])]);
  const roles = payRoles(event);
  // One fragment per same-tx event: a lone one reads inline, several read as bullets.
  const fragments = describableEntries(event).map((entry, index) => {
    if (entry.type === "mintNft" && entry.item) {
      return <ItemMintBullets key={index} chainId={entry.chainId} item={entry.item} />;
    }
    const parts = descriptionParts(entry, projectTokenSymbol, distributed, fanOut);
    const legLead = roles.legLead(entry);
    return (
      <li key={index} className={BULLET_CLASS}>
        {parts.lead ? <ProfileAvatar address={parts.lead} short chain={chain} /> : null}
        {parts.pre}
        {parts.strong ? (
          <span
            className="font-medium"
            title={
              entry.exactTokenCount ? `${entry.exactTokenCount} ${projectTokenSymbol}` : undefined
            }
          >
            {parts.strong}
          </span>
        ) : null}
        {parts.post}
        {parts.recipient ? <ProfileAvatar address={parts.recipient} short chain={chain} /> : null}
        {parts.sticky ? <StickyRecipient split={parts.sticky} chainId={entry.chainId} /> : null}
        {legLead.length ? (
          <>
            {", "}
            <RoleParts parts={legLead} chain={chain} />
          </>
        ) : null}
      </li>
    );
  });
  const description = combinedDescription(event, projectTokenSymbol);
  // A note may end in a pinned picture's link: the row shows the picture, not the link.
  const note = memoMedia(event.memo ?? "");
  const noteMedia = note.mediaUri ? ipfsUriToAppUrl(note.mediaUri) : undefined;
  const attributionLine = roles.row.length ? (
    <div className="mt-1 break-words text-xs text-zinc-500">
      <RoleParts parts={roles.row} chain={chain} />
    </div>
  ) : null;

  const handleShare = async () => {
    const embedUrl = typeof window !== "undefined" ? window.location.href : "";
    const handle = shortAddress(event.beneficiary);
    // The same roles as the rendered line, so the memo is never pinned on the recipient.
    const attributionText = rolesText(roles.row);
    const amount = [event.baseAmount, event.baseTokenSymbol].filter(Boolean).join(" ");
    const body = [amount, description].filter(Boolean).join(", ");
    // A transaction can include a different account's action or memo. Keep the
    // payment roles on their own line and quote the memo without naming an author.
    const hasPay = isPayEvent || event.also?.some((entry) => entry.type === "in");
    const shareText = hasPay
      ? `⏩ ${[body, attributionText, event.memo && `Memo “${event.memo}”`].filter(Boolean).join("\n")}`
      : event.type === "out"
        ? `⏩ ${handle} cashed out ${event.tokenCount} ${projectTokenSymbol} for ${event.baseAmount} ${event.baseTokenSymbol}`
        : `⏩ ${handle} ${description}`;
    if (navigator.share) {
      try {
        await navigator.share({ text: shareText, url: embedUrl });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }

    window.open(farcasterComposeUrl(shareText, embedUrl), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="py-3 border-b border-zinc-200 last:border-b-0 flex gap-2">
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          {/* One shape for every row: the flow cluster left with "time on
              <chain>" right, the prefixed actor below, then the memo headline
              and the actions as fine-print bullets. The exact value is one
              hover away — `title` has no open delay, so an abbreviated or
              USD-denominated headline never hides the real number. */}
          <span className="flex min-w-0 items-center gap-2 text-sm text-zinc-500">
            {event.baseAmount && (
              <span className="truncate font-semibold text-zinc-800" title={event.exactAmount}>
                {event.baseTokenSymbol
                  ? `${event.baseAmount} ${event.baseTokenSymbol}`
                  : event.baseAmount}
              </span>
            )}
            {isReserved && (
              <span className="truncate font-semibold text-zinc-800">
                {event.tokenCount} {projectTokenSymbol}
              </span>
            )}
            {(isInflow || isSignal) && (
              <span className="inline-flex h-5 min-w-7 items-center justify-center border border-teal-600 bg-teal-50 px-1 text-center text-[10px] leading-none text-teal-600">
                {isSignal ? "signal in" : "in"}
              </span>
            )}
            {isOutflow && (
              <span className="inline-flex h-5 min-w-7 items-center justify-center border border-orange-500 bg-orange-50 px-1 text-center text-[10px] leading-none text-orange-500">
                out
              </span>
            )}
            {isReserved && (
              <span className="inline-flex h-5 min-w-7 items-center justify-center border border-violet-600 bg-violet-50 px-1 text-center text-[10px] leading-none text-violet-600">
                reserved distro
              </span>
            )}
            {!hasFlowTitle && (
              <span className="inline-flex h-5 items-center border border-zinc-300 px-1.5 text-[10px] font-medium leading-none text-zinc-600">
                {ACTIVITY_LABELS[event.type]}
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <EtherscanLink type="tx" value={event.txHash} chain={chain}>
              <DateRelative timestamp={event.timestamp} insideLink />
            </EtherscanLink>
            {event.chains ? (
              <span className="isolate inline-flex items-center">
                {event.chains.map((entry, index, chains) => (
                  <span
                    key={entry.chainId}
                    className="relative -ml-1.5 inline-flex first:ml-0"
                    style={{ zIndex: chains.length - index }}
                  >
                    <EtherscanLink
                      type="tx"
                      value={entry.txHash}
                      chain={JB_CHAINS[entry.chainId].chain}
                      className="inline-flex items-center justify-center rounded-full hover:opacity-70"
                    >
                      <span className="sr-only">
                        View transaction on {chainDisplayName(entry.chainId)}
                      </span>
                      <ChainLogo chainId={entry.chainId} width={18} height={18} />
                    </EtherscanLink>
                  </span>
                ))}
              </span>
            ) : (
              <ChainLogo chainId={event.chainId} width={18} height={18} standalone />
            )}
          </span>
        </div>
        {/* A pay row names its verified roles instead of one actor; a pay
            folded under another action adds them below that action's actor. */}
        {isPayEvent ? null : (
          <div className="mt-1 flex min-w-0 items-center gap-1 text-xs text-zinc-500">
            {isSignal
              ? "Support signaled by"
              : isOutflow || isRecipient
                ? "to"
                : isInflow
                  ? "from"
                  : "by"}{" "}
            <span className="min-w-0 truncate">
              <ProfileAvatar address={event.beneficiary} short chain={chain} />
            </span>
          </div>
        )}
        {attributionLine}
        {note.text && (
          <p className="text-sm text-zinc-700 break-all mt-3">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="text-left hover:underline"
              title="Share this activity"
              aria-label={`Share activity: ${note.text}`}
            >
              “{note.text}”
            </button>
          </p>
        )}
        {noteMedia ? (
          // eslint-disable-next-line @next/next/no-img-element -- pinned by the payer, any size
          <img
            src={noteMedia}
            alt=""
            loading="lazy"
            className={`${note.text ? "mt-2" : "mt-3"} max-h-40 max-w-full`}
          />
        ) : null}
        {/* A signal's chip and line already say what happened: no bullet repeats it. */}
        {isSignal && !event.also?.length ? null : (
          <ul className={`${event.memo ? "mt-1" : "mt-3"} space-y-0.5 text-xs text-zinc-500`}>
            {fragments}
          </ul>
        )}
      </div>
    </div>
  );
}
