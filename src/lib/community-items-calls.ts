import { COMMUNITY_CATEGORY, CT_PUBLISHER, type CommunityStatus } from "@/lib/community-items";
import { ctPublisherAbi } from "@/lib/ct-publisher-abi";
import {
  getJBContractAddress,
  jb721TiersHookAbi,
  jb721TiersHookStoreAbi,
  JBCoreContracts,
  jbDirectoryAbi,
  jbMultiTerminalAbi,
  jbPermissionsAbi,
  jbPricesAbi,
  NATIVE_TOKEN,
  RevnetCoreContracts,
  revOwnerAbi,
  SPLITS_TOTAL_PERCENT,
  type JBChainId,
} from "@bananapus/nana-sdk-core";
import {
  buildSetPermissionsTx,
  decodePermissionBitmap,
  hasPermissions,
  JBPermissionIdsV6,
} from "@bananapus/nana-sdk-core/v6";
import {
  concatHex,
  encodeFunctionData,
  isAddressEqual,
  maxUint256,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

/* The reads and calls behind community items; loaded with the Shop tab's community dialogs. */

/** Croptop's fee, 1/20 of the price, paid to its project (#2) on every post. */
const FEE_DIVISOR = 20n;
const CROPTOP_PROJECT_ID = 2n;
/** A closed category lists only this address, which no one controls. */
const CLOSED_TO: Address = "0x000000000000000000000000000000000000dEaD";
const NATIVE_CURRENCY = 61166; // uint32(uint160(NATIVE_TOKEN))
const ETH_CURRENCY = 1;
/** A poster's split can never be rewritten by the project. */
const LOCKED_FOREVER = 2 ** 48 - 1;

export async function readCommunityStatus(
  client: PublicClient,
  {
    chainId,
    projectId,
    hook,
    viewer,
  }: { chainId: JBChainId; projectId: bigint; hook: Address; viewer?: Address },
): Promise<CommunityStatus> {
  const [owner, allowance] = await Promise.all([
    client.readContract({ address: hook, abi: jb721TiersHookAbi, functionName: "owner" }),
    client.readContract({
      address: CT_PUBLISHER,
      abi: ctPublisherAbi,
      functionName: "allowanceFor",
      args: [hook, BigInt(COMMUNITY_CATEGORY)],
    }),
  ]);
  const [
    minimumPrice,
    minimumTotalSupply,
    maximumTotalSupply,
    maximumSplitPercent,
    allowedAddresses,
  ] = allowance;
  const holds = (operator: Address, permissionId: number) =>
    hasPermissions(client, {
      chainId,
      operator,
      account: owner,
      projectId,
      permissionIds: [permissionId],
      includeRoot: true,
      includeWildcardProjectId: true,
    });
  // The wallet that would sign, not a Safe it belongs to: both contracts check the caller itself.
  const isOwner = !!viewer && isAddressEqual(viewer, owner);
  const [publisherAllowed, viewerCanConfigure, viewerCanGrant] = await Promise.all([
    holds(CT_PUBLISHER, JBPermissionIdsV6.ADJUST_721_TIERS),
    !viewer ? false : isOwner ? true : holds(viewer, JBPermissionIdsV6.ADJUST_721_TIERS),
    !viewer ? false : isOwner ? true : holds(viewer, JBPermissionIdsV6.ROOT),
  ]);
  return {
    owner,
    publisherAllowed,
    configured: minimumTotalSupply > 0n,
    open: minimumTotalSupply > 0n && allowedAddresses.length === 0,
    minimumPrice,
    minimumTotalSupply: Number(minimumTotalSupply),
    maximumTotalSupply: Number(maximumTotalSupply),
    maximumSplitPercent: Number(maximumSplitPercent),
    viewerCanConfigure,
    viewerCanGrant,
  };
}

/** The active tier an identical post already made, or 0: removed or metadata-edited tiers no longer block a fresh post. */
export async function readPostedTierId(client: PublicClient, hook: Address, encodedIpfsUri: Hex) {
  const tierId = await client.readContract({
    address: CT_PUBLISHER,
    abi: ctPublisherAbi,
    functionName: "tierIdForEncodedIpfsUriOf",
    args: [hook, encodedIpfsUri],
  });
  if (tierId === 0n) return 0n;
  const store = await client.readContract({
    address: hook,
    abi: jb721TiersHookAbi,
    functionName: "STORE",
  });
  const [removed, tier] = await Promise.all([
    client.readContract({
      address: store,
      abi: jb721TiersHookStoreAbi,
      functionName: "isTierRemoved",
      args: [hook, tierId],
    }),
    client.readContract({
      address: store,
      abi: jb721TiersHookStoreAbi,
      functionName: "tierOf",
      args: [hook, tierId, false],
    }),
  ]);
  if (
    removed ||
    tier.id === 0 ||
    tier.encodedIpfsUri.toLowerCase() !== encodedIpfsUri.toLowerCase()
  ) {
    return 0n;
  }
  return tierId;
}

export type PostQuote = {
  /** The item's price in ETH, as the publisher converts it. */
  price: bigint;
  fee: bigint;
  /** What the wallet sends: price, fee and, for a converted price, a margin paid into the project for the poster. */
  value: bigint;
};

/**
 * What posting an item costs in ETH, computed the way CTPublisher does: the shop's price in
 * the project's ETH terms (decimals scaled up exactly, or converted by the project's price feed
 * and rounded up), plus 1/20 of that for Croptop. A converted price can move before the
 * transaction lands, so it carries a 1% margin unless the shop refuses any overpayment.
 */
export async function quotePost(
  client: PublicClient,
  {
    chainId,
    projectId,
    hook,
    price,
    pricing,
    preventOverspending,
  }: {
    chainId: JBChainId;
    projectId: bigint;
    hook: Address;
    price: bigint;
    pricing: { currency: number; decimals: number };
    preventOverspending: boolean;
  },
): Promise<PostQuote> {
  const terminal = await client.readContract({
    address: getJBContractAddress(JBCoreContracts.JBDirectory, 6, chainId),
    abi: jbDirectoryAbi,
    functionName: "primaryTerminalOf",
    args: [projectId, NATIVE_TOKEN],
  });
  if (isAddressEqual(terminal, zeroAddress)) {
    throw new Error("This project does not accept ETH here.");
  }
  const context = await client.readContract({
    address: terminal,
    abi: jbMultiTerminalAbi,
    functionName: "accountingContextForTokenOf",
    args: [projectId, NATIVE_TOKEN],
  });
  if (!isAddressEqual(context.token, NATIVE_TOKEN) || context.currency === 0) {
    throw new Error("This project does not accept ETH here.");
  }

  let converted: bigint;
  let feed = false;
  const ethPair =
    (context.currency === ETH_CURRENCY || context.currency === NATIVE_CURRENCY) &&
    (pricing.currency === ETH_CURRENCY || pricing.currency === NATIVE_CURRENCY);
  if (context.currency === pricing.currency || ethPair) {
    converted = scale(price, pricing.decimals, context.decimals);
  } else {
    const prices = await client.readContract({
      address: hook,
      abi: jb721TiersHookAbi,
      functionName: "PRICES",
    });
    const ratio = await client.readContract({
      address: prices,
      abi: jbPricesAbi,
      functionName: "pricePerUnitOf",
      args: [
        projectId,
        BigInt(context.currency),
        BigInt(pricing.currency),
        BigInt(context.decimals),
      ],
    });
    if (ratio === 0n) throw new Error("This project has no price feed for ETH.");
    converted = ceilDiv(price * ratio, 10n ** BigInt(pricing.decimals));
    feed = true;
  }
  const fee = projectId === CROPTOP_PROJECT_ID ? 0n : converted / FEE_DIVISOR;
  const margin = feed && !preventOverspending ? ceilDiv(converted, 100n) : 0n;
  return { price: converted, fee, value: converted + fee + margin };
}

function scale(amount: bigint, from: number, to: number) {
  if (from === to) return amount;
  if (from < to) return amount * 10n ** BigInt(to - from);
  return ceilDiv(amount, 10n ** BigInt(from - to));
}

function ceilDiv(a: bigint, b: bigint) {
  return (a + b - 1n) / b;
}

export const COMMUNITY_SPLIT_LOCK = LOCKED_FOREVER;

export type CommunityPostSplit = {
  percent: number;
  projectId: bigint;
  beneficiary: Address;
  preferAddToBalance: boolean;
  lockedUntil: number;
  hook: Address;
};

/**
 * Verify every non-hook project split has an ETH terminal on its target chain so the mandatory
 * first ETH purchase actually routes that share instead of silently falling back to the selling shop.
 */
export async function splitProjectTerminalProblem(
  entries: readonly { chainId: JBChainId; splits: readonly CommunityPostSplit[] }[],
  getClient: (chainId: JBChainId) => PublicClient,
  chainLabel: (chainId: JBChainId) => string,
): Promise<string | null> {
  const checks: { chainId: JBChainId; projectId: bigint }[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const split of entry.splits) {
      if (!isAddressEqual(split.hook, zeroAddress) || split.projectId <= 0n) continue;
      const key = `${entry.chainId}:${split.projectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checks.push({ chainId: entry.chainId, projectId: split.projectId });
    }
  }
  if (!checks.length) return null;
  const missing = (
    await Promise.all(
      checks.map(async ({ chainId, projectId }) => {
        const terminal = await getClient(chainId).readContract({
          address: getJBContractAddress(JBCoreContracts.JBDirectory, 6, chainId),
          abi: jbDirectoryAbi,
          functionName: "primaryTerminalOf",
          args: [projectId, NATIVE_TOKEN],
        });
        return isAddressEqual(terminal, zeroAddress)
          ? `project #${projectId} on ${chainLabel(chainId)}`
          : null;
      }),
    )
  ).filter(Boolean);
  return missing.length
    ? `No ETH terminal for ${missing.join(", ")}. Choose a project that accepts ETH on each selected chain.`
    : null;
}

/** One community item: the poster sets price, supply and sale splits (to accounts, projects, or hooks). */
export function buildPostItemRequest({
  chainId,
  hook,
  poster,
  encodedIpfsUri,
  price,
  supply,
  splitPct,
  splitPercent: explicitSplitPercent,
  splits: explicitSplits,
  value,
}: {
  chainId: JBChainId;
  hook: Address;
  poster: Address;
  encodedIpfsUri: Hex;
  /** In the shop's pricing terms. */
  price: bigint;
  supply: number;
  /** 0 to 100 self-split shortcut when explicit `splits` are not provided. */
  splitPct?: number;
  /** Explicit split percent out of SPLITS_TOTAL_PERCENT (1e9). */
  splitPercent?: number;
  /** Explicit JBSplit[] whose relative percents sum to SPLITS_TOTAL_PERCENT (1e9). */
  splits?: readonly CommunityPostSplit[];
  value: bigint;
}) {
  if (price <= 0n || price >= 1n << 104n) throw new Error("Enter a price.");
  if (!Number.isSafeInteger(supply) || supply < 1 || supply >= 1_000_000_000) {
    throw new Error("Enter how many can be sold.");
  }
  let splitPercent: number;
  let splits: readonly CommunityPostSplit[];
  if (explicitSplits !== undefined || explicitSplitPercent !== undefined) {
    splitPercent = explicitSplitPercent ?? 0;
    if (
      !Number.isSafeInteger(splitPercent) ||
      splitPercent < 0 ||
      splitPercent > SPLITS_TOTAL_PERCENT
    ) {
      throw new Error("Enter splits between 0 and 100%.");
    }
    splits = splitPercent > 0 ? (explicitSplits ?? []) : [];
    if (splitPercent > 0) {
      if (!splits.length) throw new Error("Add at least one split recipient.");
      const shareSum = splits.reduce((sum, row) => sum + row.percent, 0);
      if (
        splits.some((row) => !Number.isSafeInteger(row.percent) || row.percent <= 0) ||
        shareSum !== SPLITS_TOTAL_PERCENT
      ) {
        throw new Error("Split shares must add up to 100% of the split.");
      }
    }
  } else {
    const pctValue = splitPct ?? 0;
    if (!(pctValue >= 0 && pctValue <= 100)) throw new Error("Enter a share between 0 and 100%.");
    splitPercent = Math.round(pctValue * 1e7);
    splits =
      splitPercent > 0
        ? [
            {
              percent: SPLITS_TOTAL_PERCENT,
              projectId: 0n,
              beneficiary: poster,
              preferAddToBalance: false,
              lockedUntil: LOCKED_FOREVER,
              hook: zeroAddress,
            },
          ]
        : [];
  }
  const posts = [
    {
      encodedIpfsUri,
      totalSupply: supply,
      price,
      category: COMMUNITY_CATEGORY,
      splitPercent,
      splits,
    },
  ] as const;
  return {
    chainId,
    address: CT_PUBLISHER,
    abi: ctPublisherAbi,
    functionName: "mintFrom" as const,
    args: [hook, posts, NATIVE_TOKEN, value, poster, poster, "0x"] as const,
    value,
  };
}

export type CombinedCommunityRules = {
  minimumPrice: bigint;
  minimumTotalSupply: number;
  /** 0 means unlimited across all selected chains. */
  maximumTotalSupply: number;
  maximumSplitPercent: number;
  /** True when one chain's minimum supply exceeds another chain's maximum supply. */
  supplyConflict: boolean;
};

/** Strictest posting rules satisfied simultaneously on every chosen chain. */
export function combineCommunityRules(
  statuses: readonly Pick<
    CommunityStatus,
    "minimumPrice" | "minimumTotalSupply" | "maximumTotalSupply" | "maximumSplitPercent"
  >[],
): CombinedCommunityRules {
  let minimumPrice = 0n;
  let minimumTotalSupply = 1;
  let maximumTotalSupply = 0;
  let maximumSplitPercent = SPLITS_TOTAL_PERCENT;
  for (const status of statuses) {
    if (status.minimumPrice > minimumPrice) minimumPrice = status.minimumPrice;
    const minSupply = Math.max(1, status.minimumTotalSupply);
    if (minSupply > minimumTotalSupply) minimumTotalSupply = minSupply;
    if (status.maximumTotalSupply > 0) {
      maximumTotalSupply =
        maximumTotalSupply === 0
          ? status.maximumTotalSupply
          : Math.min(maximumTotalSupply, status.maximumTotalSupply);
    }
    if (status.maximumSplitPercent < maximumSplitPercent) {
      maximumSplitPercent = status.maximumSplitPercent;
    }
  }
  if (!statuses.length) maximumSplitPercent = 0;
  return {
    minimumPrice,
    minimumTotalSupply,
    maximumTotalSupply,
    maximumSplitPercent,
    supplyConflict: maximumTotalSupply > 0 && minimumTotalSupply > maximumTotalSupply,
  };
}

const POST_FORWARD_GAS_FLOOR = 750_000n;
const POST_FORWARD_GAS_CAP = 3_000_000n;

/** Measure forwarded gas for CTPublisher.mintFrom with a funded forwarder override so unfunded destination chains quote cleanly. */
export async function estimatePostForwardGas(
  client: PublicClient,
  {
    chainId,
    poster,
    data,
    value,
  }: { chainId: JBChainId; poster: Address; data: Hex; value: bigint },
): Promise<bigint> {
  const forwarder = getJBContractAddress(JBCoreContracts.ERC2771Forwarder, 6, chainId) as
    Address | undefined;
  if (!forwarder) return POST_FORWARD_GAS_FLOOR;
  let estimated: bigint;
  try {
    estimated = await client.estimateGas({
      account: forwarder,
      to: CT_PUBLISHER,
      data: concatHex([data, poster]),
      value,
      stateOverride: [{ address: forwarder, balance: maxUint256 }],
    });
  } catch {
    return POST_FORWARD_GAS_FLOOR;
  }
  const buffered = (estimated * 130n) / 100n + 100_000n;
  if (buffered > POST_FORWARD_GAS_CAP) {
    throw new Error(
      `This post exceeds the Relayr gas limit on chain ${chainId}. Submit it directly on that chain instead.`,
    );
  }
  return buffered > POST_FORWARD_GAS_FLOOR ? buffered : POST_FORWARD_GAS_FLOOR;
}

/** Snapshot the publisher's tier mapping for this URI so a concurrent duplicate post blocks signing/recovery. */
export async function snapshotPostDuplicatePrecondition(
  client: PublicClient,
  hook: Address,
  encodedIpfsUri: Hex,
): Promise<{ address: Address; data: Hex; expected: Hex }> {
  const data = encodeFunctionData({
    abi: ctPublisherAbi,
    functionName: "tierIdForEncodedIpfsUriOf",
    args: [hook, encodedIpfsUri],
  });
  const result = await client.call({ to: CT_PUBLISHER, data });
  return { address: CT_PUBLISHER, data, expected: result.data ?? "0x" };
}

/**
 * Snapshot what a settings write depends on: the revnet's active shop, the shop's owner, the
 * category's rules (the criteria call rewrites its supply bounds) and the publisher's permission
 * row (the grant replaces it whole). A saved call is refused at signing and on resume once any of
 * them has changed.
 */
export async function snapshotCommunitySettingsPreconditions(
  client: PublicClient,
  {
    chainId,
    projectId,
    hook,
    owner,
  }: { chainId: JBChainId; projectId: bigint; hook: Address; owner: Address },
) {
  const snapshot = async (address: Address, data: Hex) => ({
    address,
    data,
    expected: (await client.call({ to: address, data })).data ?? ("0x" as Hex),
  });
  const [active, ownerOf, rules, permissions] = await Promise.all([
    snapshot(
      getJBContractAddress(RevnetCoreContracts.REVOwner, 6, chainId),
      encodeFunctionData({ abi: revOwnerAbi, functionName: "tiered721HookOf", args: [projectId] }),
    ),
    snapshot(hook, encodeFunctionData({ abi: jb721TiersHookAbi, functionName: "owner" })),
    snapshot(
      CT_PUBLISHER,
      encodeFunctionData({
        abi: ctPublisherAbi,
        functionName: "allowanceFor",
        args: [hook, BigInt(COMMUNITY_CATEGORY)],
      }),
    ),
    snapshot(
      getJBContractAddress(JBCoreContracts.JBPermissions, 6, chainId),
      encodeFunctionData({
        abi: jbPermissionsAbi,
        functionName: "permissionsOf",
        args: [CT_PUBLISHER, owner, projectId],
      }),
    ),
  ]);
  // A revnet that replaced its shop must not have the retired one updated.
  if (BigInt(active.expected) !== BigInt(hook)) {
    throw new Error("The live shop changed. Reopen settings to review again.");
  }
  return { active, owner: ownerOf, rules, permissions };
}

/** Open the community category to everyone, or close it again; either keeps the owner's settings readable. */
export function buildCommunityCriteriaRequest({
  chainId,
  hook,
  open,
  minimumPrice,
  maximumSplitPct,
  minimumTotalSupply = 1,
  maximumTotalSupply = 0,
}: {
  chainId: JBChainId;
  hook: Address;
  open: boolean;
  minimumPrice: bigint;
  /** 0 to 100. */
  maximumSplitPct: number;
  minimumTotalSupply?: number;
  maximumTotalSupply?: number;
}) {
  if (minimumPrice < 0n || minimumPrice >= 1n << 104n) throw new Error("Enter a minimum price.");
  if (!(maximumSplitPct >= 0 && maximumSplitPct <= 100)) {
    throw new Error("Enter a share between 0 and 100%.");
  }
  const minSupply = Math.max(1, minimumTotalSupply);
  const maxSupply =
    maximumTotalSupply > 0 && maximumTotalSupply >= minSupply ? maximumTotalSupply : 0;
  return {
    chainId,
    address: CT_PUBLISHER,
    abi: ctPublisherAbi,
    functionName: "configurePostingCriteriaFor" as const,
    args: [
      [
        {
          hook,
          category: COMMUNITY_CATEGORY,
          minimumPrice,
          minimumTotalSupply: minSupply,
          maximumTotalSupply: maxSupply,
          maximumSplitPercent: Math.round(maximumSplitPct * 1e7),
          allowedAddresses: open ? [] : [CLOSED_TO],
        },
      ],
    ] as const,
  };
}

/**
 * The owner's grant letting the publisher add items. JBPermissions replaces a whole row, so the
 * grant keeps whatever the owner already gave the publisher for this project.
 */
export async function buildPublisherGrantRequest(
  client: PublicClient,
  { chainId, owner, projectId }: { chainId: JBChainId; owner: Address; projectId: bigint },
) {
  const bitmap = await client.readContract({
    address: getJBContractAddress(JBCoreContracts.JBPermissions, 6, chainId),
    abi: jbPermissionsAbi,
    functionName: "permissionsOf",
    args: [CT_PUBLISHER, owner, projectId],
  });
  const permissionIds = [
    ...new Set([...decodePermissionBitmap(bitmap), JBPermissionIdsV6.ADJUST_721_TIERS]),
  ].sort((a, b) => a - b);
  return buildSetPermissionsTx({
    chainId,
    account: owner,
    operator: CT_PUBLISHER,
    projectId,
    permissionIds,
  });
}
