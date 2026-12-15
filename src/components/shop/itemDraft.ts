"use client";

import { reserveWouldDeadlock } from "@/lib/shop-item-policy";
import { isNonzeroAddress, SPLIT_PROJECT_ID } from "@/lib/split-recipient";

import {
  discountUnitsOf,
  encodeIpfsCid,
  TIER_UNLIMITED_SUPPLY,
  tierPriceLabel,
} from "@/app/[slug]/components/v6/shop/shopLib";
import { pinJsonMetadata, pinMediaFile } from "@/app/create/helpers/pinProjectMetaData";
import { cidFromIpfsUri } from "@/lib/ipfs";
import { JBCENTER_MAX_MEDIA_BYTES } from "@/lib/jbcenter-ipfs";
import { exceedsDecimals } from "@/lib/number";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { fillSplitPercents } from "@bananapus/nana-sdk-core/v6";
import { Address, Hex, isAddress, parseUnits, zeroAddress } from "viem";

/**
 * The shop item draft, shared by the two places items are written: the create flow's store
 * section, which encodes them into the launch's 721 hook config, and the operator's "Add items"
 * modal, which encodes them for `adjustTiers` on a live hook. One encoder for both, so a
 * collection cannot be stocked differently from how it was deployed.
 */
export interface DraftSplit {
  percent: string;
  /** A wallet row's recipient. A project row's token beneficiary. Optional on a hook row. */
  beneficiary: string;
  /** Absent reads as a wallet row (drafts from before project rows). */
  kind?: "address" | "project" | "hook";
  /** A project row's recipient. Optional on a hook row. */
  projectId?: string;
  /** A project row adds to the project's balance instead of paying it, so no tokens issue. */
  addToBalance?: boolean;
  /** A hook row's split hook contract, the same address on every chain. */
  hook?: string;
  /** Per-chain overrides of the recipient: a wallet, or a project id. A project's id differs by chain. */
  perChain?: Record<number, string>;
}

export interface DraftItem {
  name: string;
  description: string;
  mediaUri: string;
  /** MIME type of the media at `mediaUri`. Empty reads as an image. */
  mediaType: string;
  mediaFile: File | null;
  mediaPreview: string | null;
  /** ipfs:// URI (or bare DAG-PB CID) of the item's metadata JSON. Optional. */
  uri: string;
  price: string;
  /** Empty = unlimited. */
  supply: string;
  category: string;
  reserveFrequency: string;
  reserveBeneficiary: string;
  discountPct: string;
  votingUnits: string;
  splits: DraftSplit[];
  allowOwnerMint: boolean;
  cantBeRemoved: boolean;
  allowCredits: boolean;
  operatorCanEditDiscount: boolean;
  nonTransferable: boolean;
  moreOpen: boolean;
  /** Per-chain quantity overrides, keyed by chain id. '' = use `supply`; "unlimited" allowed.
   *  Only the create flow sets these — a live hook is stocked one chain at a time. */
  perChainSupply: Record<number, string>;
  perChainSupplyOpen: boolean;
}

export function newDraftItem(): DraftItem {
  return {
    name: "",
    description: "",
    mediaUri: "",
    mediaType: "",
    mediaFile: null,
    mediaPreview: null,
    uri: "",
    price: "",
    supply: "",
    category: "0",
    reserveFrequency: "",
    reserveBeneficiary: "",
    discountPct: "",
    votingUnits: "",
    splits: [],
    allowOwnerMint: false,
    cantBeRemoved: false,
    allowCredits: true,
    operatorCanEditDiscount: true,
    nonTransferable: false,
    moreOpen: false,
    perChainSupply: {},
    perChainSupplyOpen: false,
  };
}

const MAX_UINT104 = (1n << 104n) - 1n;
export const SHOP_MEDIA_ACCEPT = "image/*,video/*,audio/*,application/pdf,text/*,.md,.markdown";

function mediaAllowed(file: File): boolean {
  const type = file.type.trim().toLowerCase().split(";")[0];
  if (
    type.startsWith("image/") ||
    type.startsWith("video/") ||
    type.startsWith("audio/") ||
    type === "application/pdf" ||
    type.startsWith("text/")
  ) {
    return true;
  }
  if (!type || type === "application/octet-stream" || type === "binary/octet-stream") {
    return /\.(md|markdown|txt)$/i.test(file.name);
  }
  return false;
}

/** Why a chosen file cannot be an item's media, or null when it can. */
export function mediaProblem(file: File): string | null {
  if (!file.size) return "This file is empty. Choose another file.";
  if (!mediaAllowed(file)) return "Choose an image, video, audio, PDF, or text file.";
  if (file.size > JBCENTER_MAX_MEDIA_BYTES) {
    return `Media must be ${JBCENTER_MAX_MEDIA_BYTES / (1024 * 1024)} MB or smaller.`;
  }
  return null;
}

const ZERO_BYTES32 = `0x${"0".repeat(64)}` as Hex;

type TierConfig = {
  price: bigint;
  initialSupply: number;
  votingUnits: number;
  reserveFrequency: number;
  reserveBeneficiary: Address;
  encodedIpfsUri: Hex;
  category: number;
  discountPercent: number;
  flags: {
    allowOwnerMint: boolean;
    useReserveBeneficiaryAsDefault: boolean;
    transfersPausable: boolean;
    useVotingUnits: boolean;
    cantBeRemoved: boolean;
    cantIncreaseDiscountPercent: boolean;
    cantBuyWithCredits: boolean;
  };
  splitPercent: number;
  splits: {
    percent: number;
    projectId: bigint;
    beneficiary: Address;
    preferAddToBalance: boolean;
    lockedUntil: number;
    hook: Address;
  }[];
};

/**
 * Validate the drafts and build the `adjustTiers` tier configs.
 *
 * Two order-sensitive store rules are handled here:
 * - tiers must be sorted by ascending category (`InvalidCategorySortOrder`);
 * - `recordAddTiers` validates each tier strictly IN ARRAY ORDER, so a tier
 *   with `reserveFrequency > 0` and no beneficiary reverts with
 *   `MissingReserveBeneficiary` unless a default was set BEFORE it. We avoid
 *   the trap at the root by requiring an explicit per-tier beneficiary for
 *   every reserved tier (`useReserveBeneficiaryAsDefault` stays false).
 */
type SplitRecipient = {
  projectId: bigint;
  beneficiary: Address;
  preferAddToBalance: boolean;
  hook: Address;
};

/** The split hooks a set of items names by address, for the contract-code check. */
export function itemSplitHooks(items: DraftItem[]): Address[] {
  return items.flatMap((item) =>
    item.splits.flatMap((split) => {
      const hook = split.hook?.trim() ?? "";
      return split.kind === "hook" && isAddress(hook) ? [hook] : [];
    }),
  );
}

/** Who one split row pays on one chain, or what is wrong with the row. */
function splitRecipient(split: DraftSplit, chainId?: JBChainId): SplitRecipient | string {
  const override = (chainId !== undefined && split.perChain?.[chainId]?.trim()) || "";
  const beneficiary = split.beneficiary.trim();
  const plain = { preferAddToBalance: false, hook: zeroAddress };
  const projectIdOf = (id: string) => BigInt(id.replace("#", ""));
  if (split.kind === "hook") {
    const hook = split.hook?.trim() ?? "";
    const id = split.projectId?.trim() ?? "";
    if (!isNonzeroAddress(hook, { strict: true })) return "needs a valid, nonzero hook address.";
    if (id && !SPLIT_PROJECT_ID.test(id)) return "needs a valid project ID, or none.";
    if (beneficiary && !isAddress(beneficiary)) return "needs a valid recipient address, or none.";
    return {
      projectId: id ? projectIdOf(id) : 0n,
      beneficiary: (beneficiary || zeroAddress) as Address,
      preferAddToBalance: false,
      hook,
    };
  }
  if (split.kind !== "project") {
    const address = override || beneficiary;
    // The 721 hook pays nobody for a split that names no one (it has no "caller" rule: the
    // share falls back to the project's balance), so a wallet row always names a wallet.
    if (!isNonzeroAddress(address, { strict: true })) {
      return "needs a valid, nonzero beneficiary address.";
    }
    return { ...plain, projectId: 0n, beneficiary: address };
  }
  const id = override || split.projectId?.trim() || "";
  if (!SPLIT_PROJECT_ID.test(id) || projectIdOf(id) === 0n) return "needs a project ID.";
  if (split.addToBalance) {
    return {
      projectId: projectIdOf(id),
      beneficiary: zeroAddress,
      preferAddToBalance: true,
      hook: zeroAddress,
    };
  }
  if (!isNonzeroAddress(beneficiary, { strict: true })) {
    return "needs a valid, nonzero address to receive the project's tokens.";
  }
  return { ...plain, projectId: projectIdOf(id), beneficiary };
}

/**
 * A draft's price as a buyer will pay it, for summaries and confirmations: the discount is
 * applied as the hook applies it. While the price or discount is not something the encoder
 * accepts, the typed text is shown as it is.
 */
export function draftPriceLabel(
  item: Pick<DraftItem, "price" | "discountPct">,
  decimals: number,
  symbol: string,
  /** A destination's own price, where it overrides the draft's. */
  price = item.price,
): string {
  const units = discountUnitsOf(item.discountPct.trim() || "0");
  const typed = price.trim();
  // The same shape `parseUnits` accepts: at least one digit.
  const parses = /^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(typed);
  if (units === null || !parses || exceedsDecimals(typed, decimals)) {
    return `${typed} ${symbol}`;
  }
  return tierPriceLabel(parseUnits(typed, decimals), units, decimals, symbol);
}

export type EncodedShopSplit = {
  percent: number;
  projectId: bigint;
  beneficiary: Address;
  preferAddToBalance: boolean;
  lockedUntil: number;
  hook: Address;
};

/** Validate and encode a shop item's sale splits for one chain, capped at `maxPercent` (default 100). */
export function encodeShopSplits(
  rawSplits: readonly DraftSplit[],
  chainId?: JBChainId,
  maxPercent = 100,
  label = "",
  lockedUntil = 0,
): { splitPercent: number; totalSplitPct: number; splits: EncodedShopSplit[] } | string {
  const validSplits = rawSplits.filter(
    (split) =>
      split.percent.trim() ||
      split.beneficiary.trim() ||
      split.projectId?.trim() ||
      split.hook?.trim() ||
      Object.values(split.perChain ?? {}).some((value) => value.trim()),
  );
  if (validSplits.length === 0) {
    return { splitPercent: 0, totalSplitPct: 0, splits: [] };
  }
  const splitValues: number[] = [];
  for (let splitIndex = 0; splitIndex < validSplits.length; splitIndex++) {
    const split = validSplits[splitIndex];
    const percent = Number(split.percent);
    if (!Number.isFinite(percent) || percent <= 0) {
      return `${label}split ${splitIndex + 1} needs a percentage above 0.`;
    }
    const recipient = splitRecipient(split, chainId);
    if (typeof recipient === "string") return `${label}split ${splitIndex + 1} ${recipient}`;
    splitValues.push(percent);
  }
  const totalSplitPct = splitValues.reduce((total, value) => total + value, 0);
  if (totalSplitPct > maxPercent + 1e-9) {
    return maxPercent < 100
      ? `${label}sales splits can add up to at most ${+maxPercent.toFixed(2)}%.`
      : `${label}sales splits cannot add up to more than 100%.`;
  }
  const splitPercent = Math.round((totalSplitPct / 100) * 1e9);
  if (splitPercent < 1) {
    return `${label}the total sales split is too small to encode.`;
  }
  if (splitPercent > Math.round((maxPercent / 100) * 1e9)) {
    return maxPercent < 100
      ? `${label}sales splits can add up to at most ${+maxPercent.toFixed(2)}%.`
      : `${label}sales splits cannot add up to more than 100%.`;
  }
  // Each row's share of the sales bucket, out of SPLITS_TOTAL_PERCENT (1e9). A row so
  // small it rounds to zero would be encoded as a split that can never pay anything, so
  // it is rejected here rather than written into the tier.
  const roundedShares = splitValues.map((value) => Math.round((value / totalSplitPct) * 1e9));
  const tooSmall = roundedShares.findIndex((share) => share < 1);
  if (tooSmall !== -1) {
    return `${label}split ${tooSmall + 1} is too small a share of the other splits to encode.`;
  }
  // `fillSplitPercents` assigns the rounding remainder to the LARGEST row, so the group
  // sums to exactly 1e9 (JBSplits reverts otherwise) and no row can be driven to zero or
  // negative — which absorbing the remainder into the last-entered row could do.
  let splitPercents: number[];
  try {
    splitPercents = fillSplitPercents(roundedShares);
  } catch {
    return `${label}the sales splits could not be encoded. Check each split's percentage.`;
  }
  const splits = validSplits.map((split, splitIndex) => ({
    percent: splitPercents[splitIndex],
    ...(splitRecipient(split, chainId) as SplitRecipient),
    lockedUntil,
  }));
  return { splitPercent, totalSplitPct, splits };
}

export function buildTierConfigs(
  items: DraftItem[],
  decimals: number,
  /** When given, each item's override for this chain wins over its default quantity. */
  chainId?: JBChainId,
): TierConfig[] | string {
  const configs: TierConfig[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const label = items.length > 1 ? `Item ${i + 1}: ` : "";

    // parseUnits rounds what the token cannot hold: say so instead of launching another price.
    if (exceedsDecimals(item.price, decimals)) {
      return `${label}the price exceeds ${decimals} decimal places.`;
    }
    let price: bigint;
    try {
      price = parseUnits(item.price.trim(), decimals);
    } catch {
      return `${label}enter a valid price.`;
    }
    if (price < 0n || price > MAX_UINT104) return `${label}the price must fit uint104.`;

    const override = chainId === undefined ? "" : (item.perChainSupply?.[chainId] ?? "").trim();
    const supplyStr = override === "unlimited" ? "" : override || item.supply.trim();
    if (supplyStr !== "" && !/^\d+$/.test(supplyStr)) {
      return `${label}the supply must be a whole number (or empty for unlimited).`;
    }
    const initialSupply = supplyStr === "" ? TIER_UNLIMITED_SUPPLY : Number(supplyStr);
    if (initialSupply <= 0 || initialSupply > TIER_UNLIMITED_SUPPLY) {
      return `${label}the supply must be between 1 and ${TIER_UNLIMITED_SUPPLY.toLocaleString("en-US")}, or empty for unlimited.`;
    }

    const categoryStr = item.category.trim() || "0";
    if (!/^\d+$/.test(categoryStr) || Number(categoryStr) > 0xffffff) {
      return `${label}the category must be a number that fits uint24.`;
    }
    const category = Number(categoryStr);

    const reserveStr = item.reserveFrequency.trim() || "0";
    if (!/^\d+$/.test(reserveStr) || Number(reserveStr) > 0xffff) {
      return `${label}the reserve frequency must fit uint16.`;
    }
    const reserveFrequency = Number(reserveStr);
    let reserveBeneficiary: Address = zeroAddress;
    if (reserveFrequency > 0) {
      if (reserveWouldDeadlock(initialSupply, reserveFrequency)) {
        return `${label}a reserved item needs a supply of at least 2 (or unlimited).`;
      }
      if (!isAddress(item.reserveBeneficiary.trim())) {
        return `${label}enter a reserve beneficiary address (required when a reserve frequency is set).`;
      }
      reserveBeneficiary = item.reserveBeneficiary.trim() as Address;
    }

    const discountPercent = discountUnitsOf(item.discountPct.trim() || "0");
    if (discountPercent === null) {
      return `${label}the discount must be from 0 to 100%, in steps of 0.5.`;
    }

    const encodedSplits = encodeShopSplits(item.splits, chainId, 100, label);
    if (typeof encodedSplits === "string") return encodedSplits;
    const { splitPercent, splits } = encodedSplits;

    let encodedIpfsUri: Hex = ZERO_BYTES32;
    const uri = item.uri.trim();
    if (uri) {
      const cid = uri.startsWith("ipfs://") ? cidFromIpfsUri(uri) : uri;
      if (!cid) return `${label}the metadata URI must contain an IPFS CID.`;
      try {
        encodedIpfsUri = encodeIpfsCid(cid);
      } catch {
        return `${label}the metadata must use a DAG-PB CIDv0 or CIDv1 without a path.`;
      }
    }

    configs.push({
      price,
      initialSupply,
      votingUnits: 0,
      reserveFrequency,
      reserveBeneficiary,
      encodedIpfsUri,
      category,
      discountPercent,
      flags: {
        allowOwnerMint: item.allowOwnerMint,
        useReserveBeneficiaryAsDefault: false,
        // Every stage in a newly deployed revnet keeps the collection-level
        // transfer gate closed. This immutable tier flag therefore means
        // exactly "non-transferable", never "possibly paused later".
        transfersPausable: item.nonTransferable,
        useVotingUnits: false,
        cantBeRemoved: item.cantBeRemoved,
        cantIncreaseDiscountPercent: !item.operatorCanEditDiscount,
        cantBuyWithCredits: !item.allowCredits,
      },
      splitPercent,
      splits,
    });
  }
  // The store reverts InvalidCategorySortOrder unless categories ascend.
  return configs.sort((a, b) => a.category - b.category);
}

/**
 * Pin each item's media and metadata JSON, returning drafts whose `uri` points at the pinned
 * metadata. CIDs are chain-independent, so a multichain launch pins once and deploys the same
 * digest everywhere.
 *
 * Items that compose no metadata (no name, description, or media) pass through untouched — an
 * item can also be listed against metadata that was pinned elsewhere, via `uri`.
 */
export async function pinDraftItems(
  items: DraftItem[],
  /** Category names, so an item's shelf travels with its metadata. */
  categories: { id: number; name: string }[] = [],
): Promise<DraftItem[]> {
  return Promise.all(
    items.map(async (item, index) => {
      const label = items.length > 1 ? `Item ${index + 1}: ` : "";
      // Metadata that already exists is the whole answer — it carries its own name, description
      // and media. Pinning a second document from the form's fields would replace what the
      // reader explicitly asked to use.
      if (item.uri.trim()) return item;
      let mediaUri = item.mediaUri.trim();
      const mediaType = item.mediaFile ? item.mediaFile.type : item.mediaType;
      if (item.mediaFile) {
        const mediaCid = await pinMediaFile(item.mediaFile);
        mediaUri = `ipfs://${mediaCid}`;
      }
      const composesMetadata = item.name.trim() || item.description.trim() || mediaUri;
      if (!composesMetadata) return item;
      if (!item.name.trim()) {
        throw new Error(`${label}enter a name when composing item metadata.`);
      }
      const categoryName = categories.find(
        (category) => String(category.id) === (item.category.trim() || "0") && category.id !== 0,
      )?.name;
      const cid = await pinJsonMetadata({
        name: item.name.trim(),
        ...(item.description.trim() ? { description: item.description.trim() } : {}),
        ...(mediaUri
          ? mediaType && !mediaType.startsWith("image/")
            ? { animation_url: mediaUri, mediaType }
            : { image: mediaUri }
          : {}),
        ...(categoryName ? { categoryName } : {}),
      });
      return { ...item, uri: `ipfs://${cid}` };
    }),
  );
}
