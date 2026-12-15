"use client";

import { chainDisplayName, chainIdToLogo } from "@/app/constants";
import { ButtonWithWallet } from "@/components/ButtonWithWallet";
import { ChainLogo } from "@/components/ChainLogo";
import {
  encodeShopSplits,
  MAX_MEDIA_BYTES,
  type DraftSplit,
  type EncodedShopSplit,
} from "@/components/shop/itemDraft";
import { ItemSplitFields } from "@/components/shop/ItemSplitFields";
import { BatchTxProgress, useBatchCallProgress } from "@/components/ui/BatchTxProgress";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TxError } from "@/components/ui/TxError";
import { TxProgress } from "@/components/ui/TxProgress";
import { useMultichainBatch } from "@/hooks/useMultichainBatch";
import {
  requireProposedOrDone,
  reviewClosed,
  reviewedCall,
  ReviewRefusal,
  useReviewedAction,
} from "@/hooks/useReviewedAction";
import {
  COMMUNITY_STATUS_KEY,
  communityItemsScope,
  communityOpen,
  communitySwitchable,
  type CommunityStatus,
} from "@/lib/community-items";
import {
  buildCommunityCriteriaRequest,
  buildPostItemRequest,
  buildPublisherGrantRequest,
  combineCommunityRules,
  COMMUNITY_SPLIT_LOCK,
  estimatePostForwardGas,
  quotePost,
  readCommunityStatus,
  readPostedTierId,
  snapshotCommunitySettingsPreconditions,
  snapshotPostDuplicatePrecondition,
  splitProjectTerminalProblem,
  type PostQuote,
} from "@/lib/community-items-calls";
import { JBCENTER_MAX_IMAGE_BYTES, jbCenterIpfs } from "@/lib/jbcenter-ipfs";
import { useGroupWriteGate } from "@/lib/nana/groupWriteGate";
import { RECEIPT_PENDING_LINE } from "@/lib/relayr-lines";
import { isSafeConnection } from "@/lib/safe-connector";
import { splitHookProblem } from "@/lib/split-hook-check";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  encodeFunctionData,
  formatUnits,
  isAddressEqual,
  parseUnits,
  type Address,
  type PublicClient,
} from "viem";
import { useAccount, useConfig } from "wagmi";
import { getAccount, getPublicClient } from "wagmi/actions";
import type { ProjectItem } from "../shared";
import { encodeIpfsCid, formatShopAmount, TIER_UNLIMITED_SUPPLY } from "./shopLib";
import { useShopDestinations } from "./useShopDestinations";

type Pricing = { currency: number; decimals: number; symbol: string };
type ShopRef = { chainId: JBChainId; projectId: bigint; hook: Address; pricing: Pricing };

const DECIMAL_INPUT = /^(?:\d+\.?\d*|\.\d+)$/;

function exactUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!DECIMAL_INPUT.test(trimmed)) throw new Error("Invalid amount.");
  const frac = trimmed.split(".")[1];
  if (frac && frac.length > decimals) throw new Error("Too many decimal places.");
  return parseUnits(trimmed, decimals);
}

function shortError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

function useRefreshShop() {
  const queryClient = useQueryClient();
  return () =>
    Promise.allSettled([
      queryClient.invalidateQueries({ queryKey: ["v6Shop721"] }),
      queryClient.invalidateQueries({ queryKey: ["v6PayShop"] }),
      queryClient.invalidateQueries({ queryKey: ["v6Shop721Media"] }),
      queryClient.invalidateQueries({ queryKey: [COMMUNITY_STATUS_KEY] }),
    ]);
}

const pct = (percent: number) => `${+(percent / 1e7).toFixed(6)}%`;
/** Exact ETH value so review breakdown parts always add up to the wei sent. */
const exactEth = (wei: bigint) => `${formatUnits(wei, 18)} ETH`;

function postPaymentSummary(quote: PostQuote) {
  const margin = quote.value - quote.price - quote.fee;
  const parts = [`first copy ${exactEth(quote.price)}`, `Croptop fee ${exactEth(quote.fee)}`];
  if (margin > 0n) parts.push(`price buffer ${exactEth(margin)}`);
  return `${exactEth(quote.value)} (${parts.join(", ")})`;
}

const SHOP_MEDIA_ACCEPT = "image/*,video/*,audio/*,application/pdf,text/*,.md,.markdown";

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

function mediaEmoji(type: string): string {
  if (type.startsWith("video/")) return "🎬";
  if (type.startsWith("audio/")) return "🎵";
  return "📄";
}

type CommunityPostTarget = {
  chainId: JBChainId;
  projectId: bigint;
  hook: Address;
  pricing: Pricing;
  preventOverspending: boolean;
  status: CommunityStatus;
};

type PeerUnavailableReason = "closed" | "incompatible" | "no-shop" | "unavailable";
type PeerEntry = {
  key: string;
  chainId: JBChainId;
  projectId: bigint;
  reason?: PeerUnavailableReason;
};

function shortAddress(address: string) {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function describeEncodedSplit(split: EncodedShopSplit, splitPercent: number): string {
  const effectiveUnits = Math.round((splitPercent * split.percent) / 1e9);
  const share = pct(effectiveUnits);
  if (split.hook.toLowerCase() !== "0x0000000000000000000000000000000000000000") {
    return `${share} to hook ${shortAddress(split.hook)}`;
  }
  if (split.projectId > 0n) {
    return `${share} to project #${split.projectId}${split.preferAddToBalance ? " (add to balance)" : ""}`;
  }
  return `${share} to ${shortAddress(split.beneficiary)}`;
}

function summarizeEncodedSplits(
  entries: readonly { target: CommunityPostTarget; splits: readonly EncodedShopSplit[] }[],
  splitPercent: number,
): string {
  if (!entries.length || splitPercent <= 0) return "None";
  const first = entries[0].splits;
  if (!first.length) return "None";
  const pctText = pct(splitPercent);
  if (first.length > 2) return `${pctText} across ${first.length} recipients`;
  const serialize = (list: readonly EncodedShopSplit[]) =>
    list
      .map(
        (s) =>
          `${s.percent}:${s.projectId}:${s.beneficiary.toLowerCase()}:${s.hook.toLowerCase()}:${s.preferAddToBalance}`,
      )
      .join("|");
  const sameAcrossChains = entries.every((entry) => serialize(entry.splits) === serialize(first));
  if (sameAcrossChains || entries.length === 1) {
    return `${pctText} (${first.map((s) => describeEncodedSplit(s, splitPercent)).join(", ")})`;
  }
  return `${pctText} (${entries
    .map(
      (entry) =>
        `${chainDisplayName(entry.target.chainId)}: ${entry.splits
          .map((s) => describeEncodedSplit(s, splitPercent))
          .join(", ")}`,
    )
    .join("; ")})`;
}

type PostReviewEntry = {
  target: CommunityPostTarget;
  quote: PostQuote;
  splits: EncodedShopSplit[];
};

type PostReview = {
  account: Address;
  price: bigint;
  supply: number;
  splitPercent: number;
  splitSummary: string;
  entries: PostReviewEntry[];
};

const targetKey = (target: { chainId: number; projectId: bigint | number }) =>
  `${target.chainId}:${target.projectId}`;

/** Anyone adds one item, keeps a share of its sales, and buys its first copy. */
export function PostCommunityItemModal({
  shop,
  status,
  preventOverspending,
  projects = [],
  onClose,
}: {
  shop: ShopRef;
  status: CommunityStatus;
  preventOverspending: boolean;
  projects?: ProjectItem[];
  onClose: () => void;
}) {
  const { chainId, projectId, hook, pricing } = shop;
  const config = useConfig();
  const clientForChain = (targetChainId: JBChainId) => {
    const c = getPublicClient(config, { chainId: targetChainId }) as PublicClient | undefined;
    if (!c) throw new ReviewRefusal(`${chainDisplayName(targetChainId)} is unavailable.`);
    return c;
  };
  const currentTarget = useMemo<CommunityPostTarget>(
    () => ({ chainId, projectId, hook, pricing, preventOverspending, status }),
    [chainId, projectId, hook, pricing, preventOverspending, status],
  );
  const peers = useShopDestinations(projects, chainId, projectId);
  const currentKey = targetKey(currentTarget);
  const safeConnected = isSafeConnection(config);
  const otherDestinations = useMemo(
    () =>
      peers.destinations.filter(
        (destination) => destination.chainId !== chainId || destination.projectId !== projectId,
      ),
    [peers.destinations, chainId, projectId],
  );
  const peerCandidates = useMemo(
    () =>
      otherDestinations.filter(
        (destination) =>
          destination.shop.suggestionsEnabled &&
          destination.shop.pricing.currency === pricing.currency &&
          destination.shop.pricing.decimals === pricing.decimals,
      ),
    [otherDestinations, pricing.currency, pricing.decimals],
  );
  const peerKey = peerCandidates
    .map(
      (destination) => `${destination.chainId}:${destination.projectId}:${destination.shop.hook}`,
    )
    .join(",");
  const { data: peerResolution, isPending: loadingPeerStatus } = useQuery({
    queryKey: [COMMUNITY_STATUS_KEY, "post-targets", chainId, projectId.toString(), hook, peerKey],
    enabled: !safeConnected && peerCandidates.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const resolved = await Promise.all(
        peerCandidates.map(
          async (
            destination,
          ): Promise<
            | { kind: "target"; target: CommunityPostTarget }
            | { kind: "unavailable"; entry: PeerEntry }
          > => {
            try {
              const peerStatus = await readCommunityStatus(clientForChain(destination.chainId), {
                chainId: destination.chainId,
                projectId: destination.projectId,
                hook: destination.shop.hook,
              });
              if (!communityOpen(peerStatus)) {
                return {
                  kind: "unavailable",
                  entry: {
                    key: targetKey(destination),
                    chainId: destination.chainId,
                    projectId: destination.projectId,
                    reason: "closed",
                  },
                };
              }
              return {
                kind: "target",
                target: {
                  chainId: destination.chainId,
                  projectId: destination.projectId,
                  hook: destination.shop.hook,
                  pricing: destination.shop.pricing,
                  preventOverspending: !!destination.shop.configFlags?.preventOverspending,
                  status: peerStatus,
                },
              };
            } catch {
              return {
                kind: "unavailable",
                entry: {
                  key: targetKey(destination),
                  chainId: destination.chainId,
                  projectId: destination.projectId,
                  reason: "unavailable",
                },
              };
            }
          },
        ),
      );
      return {
        targets: resolved
          .filter(
            (entry): entry is { kind: "target"; target: CommunityPostTarget } =>
              entry.kind === "target",
          )
          .map((entry) => entry.target),
        unavailable: resolved
          .filter(
            (entry): entry is { kind: "unavailable"; entry: PeerEntry } =>
              entry.kind === "unavailable",
          )
          .map((entry) => entry.entry),
      };
    },
  });
  const peerTargets = useMemo(() => peerResolution?.targets ?? [], [peerResolution]);
  const availableTargets = useMemo(
    () => (safeConnected ? [currentTarget] : [currentTarget, ...peerTargets]),
    [safeConnected, currentTarget, peerTargets],
  );
  const allLinkedEntries = useMemo<PeerEntry[]>(() => {
    const entries: PeerEntry[] = [{ key: currentKey, chainId, projectId }];
    const seen = new Set([currentKey]);
    for (const destination of otherDestinations) {
      const key = targetKey(destination);
      if (seen.has(key)) continue;
      seen.add(key);
      let reason: PeerUnavailableReason | undefined;
      if (!destination.shop.suggestionsEnabled) {
        reason = "closed";
      } else if (
        destination.shop.pricing.currency !== pricing.currency ||
        destination.shop.pricing.decimals !== pricing.decimals
      ) {
        reason = "incompatible";
      } else {
        reason = peerResolution?.unavailable.find((entry) => entry.key === key)?.reason;
      }
      entries.push({
        key,
        chainId: destination.chainId,
        projectId: destination.projectId,
        reason,
      });
    }
    for (const missing of peers.unavailable) {
      const key = targetKey(missing);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        chainId: missing.chainId,
        projectId: missing.projectId,
        reason: "unavailable",
      });
    }
    for (const project of projects) {
      const peerChainId = project.chainId as JBChainId;
      const peerProjectId = BigInt(project.projectId);
      const key = targetKey({ chainId: peerChainId, projectId: peerProjectId });
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        chainId: peerChainId,
        projectId: peerProjectId,
        reason: peers.isLoading ? undefined : "no-shop",
      });
    }
    return entries;
  }, [
    currentKey,
    chainId,
    projectId,
    otherDestinations,
    pricing.currency,
    pricing.decimals,
    peerResolution,
    peers.unavailable,
    peers.isLoading,
    projects,
  ]);
  const checkingPeers =
    !safeConnected &&
    (peers.isLoading || (peerCandidates.length > 0 && loadingPeerStatus && !peerResolution));
  const [selectedKeys, setSelectedKeys] = useState<string[]>([currentKey]);
  const chosenTargets = useMemo(
    () => availableTargets.filter((target) => selectedKeys.includes(targetKey(target))),
    [availableTargets, selectedKeys],
  );
  const selectedPeers = useMemo(
    () => chosenTargets.filter((target) => targetKey(target) !== currentKey),
    [chosenTargets, currentKey],
  );
  const { runBatch, getPendingBatch } = useMultichainBatch();
  const batchScope = `community-post:${chainId}:${projectId}`;
  const savedBatch = getPendingBatch(batchScope);
  const gate = useGroupWriteGate(
    savedBatch
      ? [{ chainId, projectId }, ...projects]
      : selectedPeers.length > 0
        ? chosenTargets.map((target) => ({ chainId: target.chainId, projectId: target.projectId }))
        : [],
  );
  const rules = useMemo(
    () =>
      combineCommunityRules(
        (chosenTargets.length ? chosenTargets : [currentTarget]).map((target) => target.status),
      ),
    [chosenTargets, currentTarget],
  );
  const refresh = useRefreshShop();
  const { address } = useAccount();
  const { run } = useReviewedAction();
  const [callProgress, setCallProgress] = useBatchCallProgress();
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [resumingSaved, setResumingSaved] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const minSupply = rules.minimumTotalSupply;
  const maxSupply = rules.maximumTotalSupply;
  const unlimitedAllowed = maxSupply === 0 || maxSupply >= TIER_UNLIMITED_SUPPLY;
  const [limitedSupply, setLimitedSupply] = useState(!unlimitedAllowed);
  const [supply, setSupply] = useState(
    String(
      maxSupply > 0 && maxSupply < TIER_UNLIMITED_SUPPLY
        ? Math.max(minSupply, Math.min(100, maxSupply))
        : Math.max(100, minSupply),
    ),
  );
  const [splits, setSplits] = useState<DraftSplit[]>([]);
  const [review, setReview] = useState<PostReview | null>(null);
  const [phase, setPhase] = useState<
    "form" | "checking" | "uploading" | "sending" | "confirming" | "safe-proposed" | "done"
  >("form");
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // One upload per review: a retry sends what was already pinned.
  const pinned = useRef<`0x${string}` | null>(null);
  const multiChain = (review?.entries.length ?? chosenTargets.length) > 1;
  const busy =
    phase === "checking" || phase === "uploading" || phase === "sending" || phase === "confirming";
  const settled = phase === "done" || phase === "safe-proposed";
  const maxShare = rules.maximumSplitPercent / 1e7;

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  // Safe wallets post one chain at a time; reconcile selection if a Safe connects after picking peers.
  useEffect(() => {
    if (!unlimitedAllowed) setLimitedSupply(true);
  }, [unlimitedAllowed]);

  useEffect(() => {
    if (safeConnected) setSelectedKeys([currentKey]);
  }, [safeConnected, currentKey]);

  const toggleTarget = (key: string) => {
    if (busy || review || savedBatch) return;
    setSelectedKeys((current) => {
      if (current.includes(key)) {
        return current.length === 1 ? current : current.filter((item) => item !== key);
      }
      return [...current, key];
    });
    setMessage(null);
  };

  const hasStaleSelection = selectedKeys.some(
    (key) => !availableTargets.some((target) => targetKey(target) === key),
  );
  const allOpenSelected =
    availableTargets.length > 1 &&
    availableTargets.every((target) => selectedKeys.includes(targetKey(target)));
  const toggleAllTargets = () => {
    if (busy || review || savedBatch) return;
    setSelectedKeys(
      allOpenSelected || hasStaleSelection ? [currentKey] : availableTargets.map(targetKey),
    );
    setMessage(null);
  };

  const quoteTarget = (target: CommunityPostTarget, value: bigint) =>
    quotePost(clientForChain(target.chainId), {
      chainId: target.chainId,
      projectId: target.projectId,
      hook: target.hook,
      price: value,
      pricing: target.pricing,
      preventOverspending: target.preventOverspending,
    });

  const validateTargetLive = async (
    target: CommunityPostTarget,
    entryQuote: PostQuote,
    parsedPrice: bigint,
    count: number,
    splitPercent: number,
    encodedUri: `0x${string}` | null,
  ) => {
    const liveClient = clientForChain(target.chainId);
    const live = await readCommunityStatus(liveClient, {
      chainId: target.chainId,
      projectId: target.projectId,
      hook: target.hook,
    });
    if (!communityOpen(live)) {
      throw new ReviewRefusal(
        `The shop on ${chainDisplayName(target.chainId)} no longer takes community items.`,
      );
    }
    const liveMinSupply = Math.max(1, live.minimumTotalSupply);
    if (
      parsedPrice < live.minimumPrice ||
      count < liveMinSupply ||
      (live.maximumTotalSupply > 0 && count > live.maximumTotalSupply) ||
      splitPercent > live.maximumSplitPercent
    ) {
      throw new ReviewRefusal(
        `The shop on ${chainDisplayName(target.chainId)} changed its rules for community items. Review again.`,
      );
    }
    if (encodedUri && (await readPostedTierId(liveClient, target.hook, encodedUri))) {
      throw new ReviewRefusal(
        `This exact item is already in the shop on ${chainDisplayName(target.chainId)}. Change its name or media.`,
      );
    }
    const liveQuote = await quoteTarget(target, parsedPrice);
    if (
      target.preventOverspending
        ? liveQuote.value !== entryQuote.value
        : liveQuote.price + liveQuote.fee > entryQuote.value
    ) {
      throw new ReviewRefusal(
        `The ETH price moved on ${chainDisplayName(target.chainId)}. Review again.`,
      );
    }
  };

  const handleReview = async () => {
    if (!address || busy) return;
    setMessage(null);
    setFailure(null);
    if (chosenTargets.length !== selectedKeys.length || !chosenTargets.length) {
      setMessage("A selected chain is no longer open. Choose your chains again.");
      return;
    }
    if (rules.supplyConflict) {
      setMessage(
        "The selected chains have incompatible supply rules. Choose a smaller set of chains.",
      );
      return;
    }
    if (!file) {
      setMessage("Choose media.");
      return;
    }
    if (!name.trim()) {
      setMessage("Name the item.");
      return;
    }
    let parsed: bigint;
    try {
      parsed = exactUnits(price, pricing.decimals);
    } catch {
      setMessage("Enter a price.");
      return;
    }
    if (parsed <= 0n || parsed >= 1n << 104n) {
      setMessage("Enter a price.");
      return;
    }
    if (parsed < rules.minimumPrice) {
      setMessage(
        `The price must be at least ${formatShopAmount(rules.minimumPrice, pricing.decimals)} ${pricing.symbol}.`,
      );
      return;
    }
    const isUnlimited = unlimitedAllowed && !limitedSupply;
    const count = isUnlimited
      ? TIER_UNLIMITED_SUPPLY
      : /^\d+$/.test(supply.trim())
        ? Number(supply.trim())
        : NaN;
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      (!isUnlimited && count >= TIER_UNLIMITED_SUPPLY)
    ) {
      setMessage("Enter how many can be sold.");
      return;
    }
    if (count < minSupply) {
      setMessage(`Supply must be at least ${minSupply}.`);
      return;
    }
    if (maxSupply > 0 && count > maxSupply) {
      setMessage(`Supply can be at most ${maxSupply}.`);
      return;
    }
    const encodedByTarget = new Map<string, EncodedShopSplit[]>();
    let splitPercent = 0;
    for (const target of chosenTargets) {
      const encoded = encodeShopSplits(splits, target.chainId, maxShare, "", COMMUNITY_SPLIT_LOCK);
      if (typeof encoded === "string") {
        setMessage(encoded);
        return;
      }
      if (encoded.splitPercent > rules.maximumSplitPercent) {
        setMessage(`Sale splits can be up to ${pct(rules.maximumSplitPercent)}.`);
        return;
      }
      splitPercent = encoded.splitPercent;
      encodedByTarget.set(targetKey(target), encoded.splits);
    }
    const hookAddresses = splits
      .filter((row) => row.kind === "hook" && row.hook?.trim())
      .map((row) => row.hook!.trim() as Address);
    const chosenChainIds = [...new Set(chosenTargets.map((target) => target.chainId))];
    setPhase("checking");
    try {
      if (selectedPeers.length > 0) {
        gate.assertVerified(
          chosenTargets.map((target) => ({ chainId: target.chainId, projectId: target.projectId })),
        );
      }
      const hookProblem = await splitHookProblem(hookAddresses, chosenChainIds, (id) =>
        clientForChain(id as JBChainId),
      );
      if (hookProblem) throw new Error(hookProblem);
      const terminalProblem = await splitProjectTerminalProblem(
        chosenTargets.map((target) => ({
          chainId: target.chainId,
          splits: encodedByTarget.get(targetKey(target)) ?? [],
        })),
        clientForChain,
        chainDisplayName,
      );
      if (terminalProblem) throw new Error(terminalProblem);
      const entries = await Promise.all(
        chosenTargets.map(async (target) => {
          const live = await readCommunityStatus(clientForChain(target.chainId), {
            chainId: target.chainId,
            projectId: target.projectId,
            hook: target.hook,
          });
          if (!communityOpen(live)) {
            throw new Error(
              `The shop on ${chainDisplayName(target.chainId)} no longer takes community items.`,
            );
          }
          const liveMinSupply = Math.max(1, live.minimumTotalSupply);
          if (
            parsed < live.minimumPrice ||
            count < liveMinSupply ||
            (live.maximumTotalSupply > 0 && count > live.maximumTotalSupply) ||
            splitPercent > live.maximumSplitPercent
          ) {
            throw new Error(
              `The shop on ${chainDisplayName(target.chainId)} changed its rules for community items.`,
            );
          }
          return {
            target: { ...target, status: live },
            quote: await quoteTarget(target, parsed),
            splits: encodedByTarget.get(targetKey(target)) ?? [],
          };
        }),
      );
      setReview({
        account: address,
        price: parsed,
        supply: count,
        splitPercent,
        splitSummary: summarizeEncodedSplits(entries, splitPercent),
        entries,
      });
      pinned.current = null;
      setPhase("form");
    } catch (error) {
      setPhase("form");
      setMessage(shortError(error, "Could not price this item."));
    }
  };

  const handleConfirm = async () => {
    if (!review || !address || busy) return;
    if (!isAddressEqual(review.account, address)) {
      setReview(null);
      setMessage("Your connected account changed. Review again.");
      return;
    }
    setMessage(null);
    setFailure(null);
    setCallProgress([]);
    setBatchProgress(null);
    setPhase("uploading");
    try {
      if (!pinned.current) {
        const isImage = file!.type.startsWith("image/");
        const media =
          isImage && file!.size <= JBCENTER_MAX_IMAGE_BYTES
            ? await jbCenterIpfs.pinImage(file!)
            : await jbCenterIpfs.pinMedia(file!);
        const metadata = await jbCenterIpfs.pinJson({
          name: name.trim(),
          description: description.trim() || undefined,
          image: isImage ? `ipfs://${media.cid}` : undefined,
          animation_url: isImage ? undefined : `ipfs://${media.cid}`,
          mediaType: file!.type || undefined,
          categoryName: "Community added",
        });
        pinned.current = encodeIpfsCid(metadata.cid);
      }
      await Promise.all(
        review.entries.map(async ({ target }) => {
          if (
            await readPostedTierId(clientForChain(target.chainId), target.hook, pinned.current!)
          ) {
            throw new Error(
              review.entries.length > 1
                ? `This exact item is already in the shop on ${chainDisplayName(target.chainId)}. Change its name or media.`
                : "This exact item is already in the shop. Change its name or media.",
            );
          }
        }),
      );
    } catch (error) {
      setPhase("form");
      setFailure(shortError(error, "Could not upload media."));
      return;
    }

    if (review.entries.length === 1) {
      const [{ target, quote: singleQuote, splits: singleSplits }] = review.entries;
      const request = buildPostItemRequest({
        chainId: target.chainId,
        hook: target.hook,
        poster: review.account,
        encodedIpfsUri: pinned.current!,
        price: review.price,
        supply: review.supply,
        splitPercent: review.splitPercent,
        splits: singleSplits,
        value: singleQuote.value,
      });
      setPhase("sending");
      try {
        const result = requireProposedOrDone(
          await run({
            account: review.account,
            calls: [
              reviewedCall(request, {
                label: `Add ${name.trim()} and buy the first copy`,
                contractName: "CTPublisher",
                intent: `community-post:${target.chainId}:${target.hook.toLowerCase()}:${pinned.current!.toLowerCase()}`,
              }),
            ],
            title: `Review your item on ${chainDisplayName(target.chainId)}`,
            confirmLabel: "Confirm & add",
            context: [
              { label: "Item", value: name.trim(), strong: true },
              {
                label: "Price",
                value: `${formatShopAmount(review.price, pricing.decimals)} ${pricing.symbol}`,
              },
              {
                label: "Supply",
                value: review.supply >= TIER_UNLIMITED_SUPPLY ? "Unlimited" : String(review.supply),
              },
              { label: "Sale splits", value: review.splitSummary },
              { label: "You pay", value: postPaymentSummary(singleQuote), strong: true },
            ],
            description:
              "Your item is added to this shop and its first copy is yours. The operator can remove items.",
            reverify: () =>
              validateTargetLive(
                target,
                singleQuote,
                review.price,
                review.supply,
                review.splitPercent,
                pinned.current,
              ),
            onSubmitted: (_call, _step, hash) => {
              setTxHash(hash);
              setPhase("confirming");
            },
          }),
        );
        if (result.status === "proposed") {
          setTxHash(result.safeTxHash);
          setPhase("safe-proposed");
          return;
        }
        setPhase("done");
        await refresh();
      } catch (error) {
        setPhase("form");
        if (reviewClosed(error)) {
          setReview(null);
          return;
        }
        setFailure(shortError(error, "Could not add this item."));
      }
      return;
    }

    // Multi-chain posting via the regular Relayr / multichain batch pipeline.
    setPhase("sending");
    try {
      const liveAccount = getAccount(config).address;
      if (!liveAccount || !isAddressEqual(liveAccount, review.account)) {
        setReview(null);
        throw new Error("Your connected account changed. Review again.");
      }
      gate.assertVerified(
        review.entries.map(({ target }) => ({
          chainId: target.chainId,
          projectId: target.projectId,
        })),
      );
      const totalValue = review.entries.reduce((sum, entry) => sum + entry.quote.value, 0n);
      const batchCalls = await Promise.all(
        review.entries.map(async ({ target, quote: entryQuote, splits: entrySplits }) => {
          const request = buildPostItemRequest({
            chainId: target.chainId,
            hook: target.hook,
            poster: review.account,
            encodedIpfsUri: pinned.current!,
            price: review.price,
            supply: review.supply,
            splitPercent: review.splitPercent,
            splits: entrySplits,
            value: entryQuote.value,
          });
          const data = encodeFunctionData({
            abi: request.abi,
            functionName: request.functionName,
            args: request.args,
          });
          const targetClient = clientForChain(target.chainId);
          const [gas, duplicateGuard] = await Promise.all([
            estimatePostForwardGas(targetClient, {
              chainId: target.chainId,
              poster: review.account,
              data,
              value: request.value,
            }),
            snapshotPostDuplicatePrecondition(targetClient, target.hook, pinned.current!),
          ]);
          return {
            chainId: target.chainId,
            address: request.address,
            abi: request.abi,
            functionName: request.functionName,
            args: request.args,
            value: request.value,
            gas,
            contractName: "CTPublisher",
            recoveryScope: `community-post:${target.chainId}:${target.hook.toLowerCase()}:${pinned.current!.toLowerCase()}`,
            preconditions: [duplicateGuard],
            validate: () =>
              validateTargetLive(
                target,
                entryQuote,
                review.price,
                review.supply,
                review.splitPercent,
                pinned.current,
              ),
          };
        }),
      );
      const recheckAccount = getAccount(config).address;
      if (!recheckAccount || !isAddressEqual(recheckAccount, review.account)) {
        setReview(null);
        throw new Error("Your connected account changed. Review again.");
      }
      const result = await runBatch({
        label: `Add ${name.trim()} on ${review.entries.length} chains`,
        scope: batchScope,
        onCallProgress: setCallProgress,
        onProgress: setBatchProgress,
        context: [
          { label: "Item", value: name.trim(), strong: true },
          {
            label: "Price",
            value: `${formatShopAmount(review.price, pricing.decimals)} ${pricing.symbol}`,
          },
          {
            label: "Supply",
            value: review.supply >= TIER_UNLIMITED_SUPPLY ? "Unlimited" : String(review.supply),
          },
          { label: "Sale splits", value: review.splitSummary },
          ...review.entries.map(({ target, quote: entryQuote }) => ({
            label: `${chainDisplayName(target.chainId)} first copy`,
            value: postPaymentSummary(entryQuote),
          })),
          { label: "Total (before network fee)", value: exactEth(totalValue), strong: true },
        ],
        calls: batchCalls,
      });
      if (result.status === "pending") {
        setPhase("safe-proposed");
        return;
      }
      setPhase("done");
      await refresh();
    } catch (error) {
      setPhase("form");
      if (reviewClosed(error)) {
        setReview(null);
        return;
      }
      setFailure(shortError(error, "Could not add this item."));
    }
  };

  const handleResumeSaved = async () => {
    if (!address || busy || !savedBatch) return;
    setMessage(null);
    setFailure(null);
    setCallProgress([]);
    setBatchProgress(null);
    setResumingSaved(true);
    setPhase("sending");
    try {
      const result = await runBatch({
        label: savedBatch.label,
        scope: batchScope,
        onCallProgress: setCallProgress,
        onProgress: setBatchProgress,
        calls: [],
      });
      if (result.status === "pending") {
        setPhase("safe-proposed");
        return;
      }
      setPhase("done");
      await refresh();
    } catch (error) {
      setPhase("form");
      if (reviewClosed(error)) {
        setResumingSaved(false);
        return;
      }
      setFailure(shortError(error, "Could not resume the saved submission."));
    }
  };

  const handleMediaChange = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    if (!chosen) {
      setFile(null);
      setPreview(null);
      setMessage(null);
      return;
    }
    if (chosen.size === 0) {
      event.target.value = "";
      setFile(null);
      setPreview(null);
      setMessage("This file is empty. Choose another file.");
      return;
    }
    if (!mediaAllowed(chosen)) {
      event.target.value = "";
      setFile(null);
      setPreview(null);
      setMessage("Choose an image, video, audio, PDF, or text file.");
      return;
    }
    if (chosen.size > MAX_MEDIA_BYTES) {
      event.target.value = "";
      setFile(null);
      setPreview(null);
      setMessage(`Media must be ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB or smaller.`);
      return;
    }
    setFile(chosen);
    setPreview(chosen.type.startsWith("image/") ? URL.createObjectURL(chosen) : null);
    setMessage(null);
  };

  const closedChains = allLinkedEntries
    .filter((entry) => entry.reason === "closed")
    .map((entry) => chainDisplayName(entry.chainId));
  const noShopChains = allLinkedEntries
    .filter((entry) => entry.reason === "no-shop")
    .map((entry) => chainDisplayName(entry.chainId));
  const incompatibleChains = allLinkedEntries
    .filter((entry) => entry.reason === "incompatible")
    .map((entry) => chainDisplayName(entry.chainId));
  const unreadableChains = allLinkedEntries
    .filter((entry) => entry.reason === "unavailable")
    .map((entry) => chainDisplayName(entry.chainId));

  const splitTotal = splits.reduce((sum, row) => {
    const value = Number(row.percent);
    return Number.isFinite(value) && value > 0 ? sum + value : sum;
  }, 0);
  const chosenChainIds = useMemo(
    () => [...new Set(chosenTargets.map((target) => target.chainId))],
    [chosenTargets],
  );
  const totalEthValue = review
    ? review.entries.reduce((sum, entry) => sum + entry.quote.value, 0n)
    : 0n;

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add an item</DialogTitle>
          <DialogDescription>
            Set the price and how each sale is split. You must buy the first copy.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {savedBatch ? (
            <div className="border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-medium">
                A previous multi-chain item submission is still pending.
              </p>
              <p className="mt-1">
                Resume it to reconcile already-submitted chains and finish any remaining ones before
                adding another item.
              </p>
              <Button
                type="button"
                size="sm"
                className="mt-2"
                disabled={busy}
                onClick={() => void handleResumeSaved()}
              >
                Resume ({savedBatch.completed}/{savedBatch.total})
              </Button>
            </div>
          ) : null}

          <div className="space-y-4 border border-melon-300 p-4 sm:p-5">
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="flex shrink-0 flex-col items-start gap-2">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local preview before upload
                  <img
                    src={preview}
                    alt=""
                    className="h-20 w-20 border border-zinc-200 object-cover"
                  />
                ) : file ? (
                  <span className="flex h-20 w-20 flex-col items-center justify-center gap-1 overflow-hidden border border-zinc-200 bg-white px-1 text-center">
                    <span className="text-2xl">{mediaEmoji(file.type)}</span>
                    <span className="w-full truncate text-[10px] text-zinc-600">{file.name}</span>
                  </span>
                ) : (
                  <span className="flex h-20 w-20 items-center justify-center border border-dashed border-zinc-300 bg-white text-2xl">
                    🖼️
                  </span>
                )}
                <label className="relative cursor-pointer border border-zinc-300 bg-white px-3 py-2 text-xs font-medium hover:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-500">
                  {file ? "Change media" : "Upload media"}
                  <input
                    id="community-item-media"
                    type="file"
                    accept={SHOP_MEDIA_ACCEPT}
                    disabled={busy}
                    className="sr-only"
                    onChange={handleMediaChange}
                  />
                </label>
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <Input
                  id="community-item-name"
                  aria-label="Item name"
                  placeholder="Item name"
                  value={name}
                  maxLength={80}
                  disabled={busy}
                  className="h-11 bg-white"
                  onChange={(event) => {
                    setName(event.target.value);
                    setMessage(null);
                  }}
                />
                <div>
                  <Label htmlFor="community-item-price" className="text-xs">
                    Price ({pricing.symbol})
                  </Label>
                  <Input
                    id="community-item-price"
                    inputMode="decimal"
                    value={price}
                    placeholder={
                      rules.minimumPrice > 1n
                        ? formatShopAmount(rules.minimumPrice, pricing.decimals)
                        : "0.01"
                    }
                    disabled={busy}
                    className="mt-1 h-11 bg-white tabular-nums"
                    onChange={(event) => {
                      setPrice(event.target.value.slice(0, 32));
                      setMessage(null);
                    }}
                  />
                </div>
                <div>
                  {unlimitedAllowed ? (
                    <label className="flex items-center gap-2 text-xs font-medium text-zinc-700">
                      <input
                        type="checkbox"
                        checked={limitedSupply}
                        disabled={busy || !!review || !!savedBatch}
                        onChange={(event) => {
                          setLimitedSupply(event.target.checked);
                          setMessage(null);
                        }}
                        className="h-4 w-4 accent-zinc-900"
                      />
                      Limited supply{chosenTargets.length > 1 ? " (on each chain)" : ""}
                    </label>
                  ) : (
                    <Label htmlFor="community-item-supply" className="text-xs">
                      Limited supply (up to {maxSupply.toLocaleString()})
                    </Label>
                  )}
                  {limitedSupply || !unlimitedAllowed ? (
                    <Input
                      id="community-item-supply"
                      aria-label="Quantity"
                      inputMode="numeric"
                      placeholder="100"
                      value={supply}
                      disabled={busy}
                      className="mt-2 h-11 bg-white tabular-nums"
                      onChange={(event) => {
                        setSupply(event.target.value.replace(/[^\d]/g, "").slice(0, 9));
                        setMessage(null);
                      }}
                    />
                  ) : null}
                </div>
              </div>
            </div>

            <textarea
              id="community-item-description"
              aria-label="Short description (optional)"
              placeholder="Short description (optional)"
              value={description}
              maxLength={500}
              rows={2}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
              className="w-full border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900"
            />

            <div className="border-t border-zinc-200 pt-4">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">Split sales</Label>
                {splits.length === 0 && address && maxShare > 0 ? (
                  <button
                    type="button"
                    disabled={busy || !!review || !!savedBatch}
                    onClick={() => {
                      setSplits([
                        {
                          percent: String(Math.min(10, maxShare)),
                          beneficiary: address,
                          kind: "address",
                        },
                      ]);
                      setMessage(null);
                    }}
                    className="text-xs font-medium text-teal-700 underline decoration-teal-400 underline-offset-4 hover:text-teal-900 disabled:opacity-50"
                  >
                    Route to myself
                  </button>
                ) : splits.length > 0 ? (
                  <span
                    className={`text-xs tabular-nums ${
                      splitTotal > maxShare ? "font-medium text-red-700" : "text-zinc-600"
                    }`}
                  >
                    {+splitTotal.toFixed(2)}% of {pct(rules.maximumSplitPercent)} max
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-zinc-600">
                {maxShare > 0
                  ? `Route up to ${pct(rules.maximumSplitPercent)} of each sale to accounts, Juicebox projects, or hooks.`
                  : "This shop does not allow sale splits on community items."}
              </p>
              {maxShare > 0 || splits.length > 0 ? (
                <ItemSplitFields
                  splits={splits}
                  chains={chosenChainIds}
                  disabled={busy || !!review || !!savedBatch}
                  onChange={(next) => {
                    setSplits(next);
                    setMessage(null);
                  }}
                />
              ) : null}
              {splits.length > 0 ? (
                <p className="mt-2 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Splits apply to new payments. Shop credit purchases may bring in no new payment to
                  divide.
                </p>
              ) : null}
            </div>

            {chosenTargets.every((target) => target.projectId === 2n) ? null : (
              <p className="text-xs text-zinc-600">Croptop adds a 5% fee.</p>
            )}
          </div>

          <div className="border-t border-zinc-200 pt-5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs">Add on</Label>
              {availableTargets.length > 1 || hasStaleSelection ? (
                <button
                  type="button"
                  disabled={busy || !!review || !!savedBatch}
                  onClick={toggleAllTargets}
                  className="text-xs font-medium text-teal-700 underline decoration-teal-400 underline-offset-4 hover:text-teal-900 disabled:opacity-50"
                >
                  {allOpenSelected || hasStaleSelection
                    ? `Only ${chainDisplayName(chainId)}`
                    : "All open chains"}
                </button>
              ) : null}
            </div>
            <div
              role="group"
              aria-label="Chains to add item on"
              className="mt-2.5 flex flex-wrap gap-2"
            >
              {allLinkedEntries.map((entry) => {
                const isOpen = availableTargets.some((target) => targetKey(target) === entry.key);
                const staleSelected = !isOpen && selectedKeys.includes(entry.key);
                const active = (isOpen || staleSelected) && selectedKeys.includes(entry.key);
                const sameChainCount = allLinkedEntries.filter(
                  (item) => item.chainId === entry.chainId,
                ).length;
                const hasLogo = entry.chainId in chainIdToLogo;
                const title = isOpen
                  ? undefined
                  : staleSelected
                    ? `${chainDisplayName(entry.chainId)} is no longer open. Click to remove.`
                    : safeConnected
                      ? "Safe wallets add items one chain at a time."
                      : checkingPeers
                        ? `Checking ${chainDisplayName(entry.chainId)}…`
                        : entry.reason === "closed"
                          ? `Community items are not open on ${chainDisplayName(entry.chainId)}.`
                          : entry.reason === "no-shop"
                            ? `No compatible shop on ${chainDisplayName(entry.chainId)}.`
                            : entry.reason === "incompatible"
                              ? `${chainDisplayName(entry.chainId)} uses a different shop currency.`
                              : `Couldn’t read the shop on ${chainDisplayName(entry.chainId)}.`;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    aria-pressed={active}
                    title={title}
                    disabled={(!isOpen && !staleSelected) || busy || !!review || !!savedBatch}
                    onClick={() => toggleTarget(entry.key)}
                    className={`inline-flex min-h-[44px] items-center gap-2 border px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? "border-teal-600 bg-teal-50 text-teal-900"
                        : "border-zinc-300 bg-white text-zinc-700 hover:border-zinc-500"
                    }`}
                  >
                    {hasLogo ? <ChainLogo chainId={entry.chainId} width={20} height={20} /> : null}
                    <span>
                      {chainDisplayName(entry.chainId)}
                      {sameChainCount > 1 ? ` #${entry.projectId}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            {availableTargets.length > 1 ? (
              <p className="mt-2.5 text-xs text-zinc-600">
                You must buy the first copy on each chain you choose.
                {chosenTargets.length > 1 ? " Multi-chain items settle from one payment." : ""}
              </p>
            ) : null}
            {safeConnected && allLinkedEntries.length > 1 ? (
              <p className="mt-2 text-xs text-zinc-600">
                Safe wallets add items one chain at a time.
              </p>
            ) : null}
            {checkingPeers ? (
              <p className="mt-2 text-xs text-zinc-600">Checking other chains…</p>
            ) : null}
            {closedChains.length > 0 ? (
              <p className="mt-2 text-xs text-zinc-600">
                Community items are not open on {closedChains.join(", ")}.
              </p>
            ) : null}
            {noShopChains.length > 0 ? (
              <p className="mt-2 text-xs text-zinc-600">
                No compatible shop on {noShopChains.join(", ")}.
              </p>
            ) : null}
            {incompatibleChains.length > 0 ? (
              <p className="mt-2 text-xs text-zinc-600">
                Different shop currency on {incompatibleChains.join(", ")}.
              </p>
            ) : null}
            {unreadableChains.length > 0 ? (
              <p className="mt-2 text-xs text-zinc-600">
                Couldn’t read the shop on {unreadableChains.join(", ")}.
              </p>
            ) : null}
          </div>

          {message && !review ? <TxError error={message} /> : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <ButtonWithWallet
            targetChainId={chainId}
            onClick={() => void handleReview()}
            disabled={busy || !!savedBatch}
          >
            Review
          </ButtonWithWallet>
        </DialogFooter>

        {resumingSaved && savedBatch ? (
          <BatchTxProgress
            open
            saved={savedBatch}
            progress={callProgress}
            title={
              phase === "done"
                ? "Item added"
                : phase === "safe-proposed"
                  ? "Item submitted"
                  : "Resume saved submission"
            }
            steps={[]}
            busy={busy}
            complete={settled}
            status={batchProgress ?? undefined}
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setResumingSaved(false);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : review && multiChain ? (
          <BatchTxProgress
            open
            progress={callProgress}
            title={
              phase === "done"
                ? "Item added"
                : phase === "safe-proposed"
                  ? "Item submitted"
                  : "Add your item"
            }
            rows={[
              { label: "Item", value: name.trim(), strong: true },
              {
                label: "Supply",
                value: review.supply >= TIER_UNLIMITED_SUPPLY ? "Unlimited" : String(review.supply),
              },
              {
                label: "Chains",
                value: review.entries
                  .map(({ target }) => chainDisplayName(target.chainId))
                  .join(", "),
              },
              ...review.entries.map(({ target, quote: entryQuote }) => ({
                label: `${chainDisplayName(target.chainId)} first copy`,
                value: postPaymentSummary(entryQuote),
              })),
              {
                label: "Total (before network fee)",
                value: exactEth(totalEthValue),
                strong: true,
              },
            ]}
            steps={review.entries.map(({ target }) => ({
              key: `${target.chainId}:${target.projectId}`,
              title: `Add on ${chainDisplayName(target.chainId)} and buy the first copy`,
            }))}
            start={() => void handleConfirm()}
            busy={busy}
            complete={settled}
            status={batchProgress ?? (phase === "uploading" ? "Uploading media…" : undefined)}
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setReview(null);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : review ? (
          <TxProgress
            open
            title={
              phase === "done"
                ? "Item added"
                : phase === "safe-proposed"
                  ? "Item submitted"
                  : "Add your item"
            }
            rows={[
              { label: "Item", value: name.trim(), strong: true },
              {
                label: "Supply",
                value: review.supply >= TIER_UNLIMITED_SUPPLY ? "Unlimited" : String(review.supply),
              },
              {
                label: "You pay",
                value: exactEth(review.entries[0].quote.value),
                strong: true,
              },
              ...(txHash ? [{ label: "Transaction", value: txHash, mono: true }] : []),
            ]}
            steps={[{ title: "Add the item and buy its first copy" }]}
            activeIndex={busy ? 0 : -1}
            start={() => void handleConfirm()}
            busy={busy}
            complete={settled}
            status={
              phase === "uploading"
                ? "Uploading media…"
                : phase === "confirming"
                  ? RECEIPT_PENDING_LINE
                  : undefined
            }
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setReview(null);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

type SettingsTarget = {
  chainId: JBChainId;
  projectId: bigint;
  hook: Address;
  pricing: Pricing;
  status: CommunityStatus;
};

type SettingsUnavailableReason =
  "incompatible" | "no-permission" | "no-shop" | "revnet-locked" | "unavailable";

type SettingsPeerEntry = {
  key: string;
  chainId: JBChainId;
  projectId: bigint;
  reason?: SettingsUnavailableReason;
};

/** The operator edits rules or opens/closes community items across compatible chains. */
export function CommunitySettingsModal({
  shop,
  status,
  isRevnet,
  projects = [],
  onClose,
}: {
  shop: ShopRef;
  status: CommunityStatus;
  isRevnet: boolean;
  projects?: ProjectItem[];
  onClose: () => void;
}) {
  const { chainId, projectId, hook, pricing } = shop;
  const config = useConfig();
  const clientForChain = (targetChainId: JBChainId) => {
    const c = getPublicClient(config, { chainId: targetChainId }) as PublicClient | undefined;
    if (!c) throw new ReviewRefusal(`${chainDisplayName(targetChainId)} is unavailable.`);
    return c;
  };
  const refresh = useRefreshShop();
  const { address } = useAccount();
  const { run } = useReviewedAction();
  const { runBatch, getPendingBatch } = useMultichainBatch();
  const [callProgress, setCallProgress] = useBatchCallProgress();
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [resumingSaved, setResumingSaved] = useState(false);
  const [usingBatch, setUsingBatch] = useState(false);
  // A Safe App is bound to its connected chain.
  const isSafe = isSafeConnection(config);

  const currentTarget = useMemo<SettingsTarget>(
    () => ({ chainId, projectId, hook, pricing, status }),
    [chainId, projectId, hook, pricing, status],
  );
  const currentKey = targetKey(currentTarget);
  const peerProjects = useMemo(
    () =>
      projects.filter(
        (item) => targetKey({ chainId: item.chainId, projectId: item.projectId }) !== currentKey,
      ),
    [projects, currentKey],
  );
  const hasPeerProjects = peerProjects.length > 0;
  const peers = useShopDestinations(hasPeerProjects ? projects : [], chainId, projectId);
  const otherDestinations = useMemo(
    () => peers.destinations.filter((dest) => targetKey(dest) !== currentKey),
    [peers.destinations, currentKey],
  );
  const peerCandidates = useMemo(
    () =>
      otherDestinations.filter(
        (dest) =>
          dest.shop.pricing.currency === pricing.currency &&
          dest.shop.pricing.decimals === pricing.decimals,
      ),
    [otherDestinations, pricing.currency, pricing.decimals],
  );
  const peerCandidateKey = useMemo(
    () => peerCandidates.map((dest) => `${targetKey(dest)}:${dest.shop.hook}`).join(","),
    [peerCandidates],
  );
  const { data: peerResolution, isPending: loadingPeerStatus } = useQuery({
    queryKey: [
      COMMUNITY_STATUS_KEY,
      "settings-peers",
      currentKey,
      peerCandidateKey,
      isRevnet,
      address,
    ],
    enabled: peerCandidates.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const resolved = await Promise.all(
        peerCandidates.map(
          async (
            destination,
          ): Promise<
            | { kind: "target"; target: SettingsTarget }
            | { kind: "unavailable"; entry: SettingsPeerEntry }
          > => {
            const peerClient = getPublicClient(config, {
              chainId: destination.chainId,
            }) as PublicClient | undefined;
            if (!peerClient) {
              return {
                kind: "unavailable",
                entry: {
                  key: targetKey(destination),
                  chainId: destination.chainId,
                  projectId: destination.projectId,
                  reason: "unavailable",
                },
              };
            }
            try {
              const peerStatus = await readCommunityStatus(peerClient, {
                chainId: destination.chainId,
                projectId: destination.projectId,
                hook: destination.shop.hook,
                viewer: address,
              });
              if (!communitySwitchable(peerStatus, isRevnet)) {
                return {
                  kind: "unavailable",
                  entry: {
                    key: targetKey(destination),
                    chainId: destination.chainId,
                    projectId: destination.projectId,
                    reason:
                      !peerStatus.publisherAllowed && isRevnet ? "revnet-locked" : "no-permission",
                  },
                };
              }
              return {
                kind: "target",
                target: {
                  chainId: destination.chainId,
                  projectId: destination.projectId,
                  hook: destination.shop.hook,
                  pricing: destination.shop.pricing,
                  status: peerStatus,
                },
              };
            } catch {
              return {
                kind: "unavailable",
                entry: {
                  key: targetKey(destination),
                  chainId: destination.chainId,
                  projectId: destination.projectId,
                  reason: "unavailable",
                },
              };
            }
          },
        ),
      );
      return {
        targets: resolved
          .filter(
            (entry): entry is { kind: "target"; target: SettingsTarget } => entry.kind === "target",
          )
          .map((entry) => entry.target),
        unavailable: resolved
          .filter(
            (entry): entry is { kind: "unavailable"; entry: SettingsPeerEntry } =>
              entry.kind === "unavailable",
          )
          .map((entry) => entry.entry),
      };
    },
  });

  const peerTargets = useMemo(
    () => (isSafe ? [] : (peerResolution?.targets ?? [])),
    [isSafe, peerResolution],
  );
  const availableTargets = useMemo(
    () => [currentTarget, ...peerTargets],
    [currentTarget, peerTargets],
  );
  const allLinkedEntries = useMemo<SettingsPeerEntry[]>(() => {
    const entries: SettingsPeerEntry[] = [{ key: currentKey, chainId, projectId }];
    const seen = new Set([currentKey]);
    for (const destination of otherDestinations) {
      const key = targetKey(destination);
      if (seen.has(key)) continue;
      seen.add(key);
      let reason: SettingsUnavailableReason | undefined;
      if (
        destination.shop.pricing.currency !== pricing.currency ||
        destination.shop.pricing.decimals !== pricing.decimals
      ) {
        reason = "incompatible";
      } else {
        reason = peerResolution?.unavailable.find((entry) => entry.key === key)?.reason;
      }
      entries.push({
        key,
        chainId: destination.chainId,
        projectId: destination.projectId,
        reason,
      });
    }
    for (const missing of peers.unavailable) {
      const key = targetKey(missing);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        chainId: missing.chainId,
        projectId: missing.projectId,
        reason: "unavailable",
      });
    }
    for (const project of projects) {
      const peerChainId = project.chainId as JBChainId;
      const peerProjectId = BigInt(project.projectId);
      const key = targetKey({ chainId: peerChainId, projectId: peerProjectId });
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        chainId: peerChainId,
        projectId: peerProjectId,
        reason: peers.isLoading ? undefined : "no-shop",
      });
    }
    return entries;
  }, [
    currentKey,
    chainId,
    projectId,
    otherDestinations,
    pricing.currency,
    pricing.decimals,
    peerResolution,
    peers.unavailable,
    peers.isLoading,
    projects,
  ]);
  const checkingPeers =
    hasPeerProjects &&
    (peers.isLoading || (peerCandidates.length > 0 && loadingPeerStatus && !peerResolution));

  const [selectedKeys, setSelectedKeys] = useState<string[]>([currentKey]);
  const touchedChains = useRef(false);
  useEffect(() => {
    if (isSafe) {
      setSelectedKeys([currentKey]);
      return;
    }
    if (!peerResolution || touchedChains.current) return;
    setSelectedKeys([currentKey, ...peerResolution.targets.map((target) => targetKey(target))]);
  }, [isSafe, peerResolution, currentKey]);

  const chosenTargets = useMemo(
    () => availableTargets.filter((target) => selectedKeys.includes(targetKey(target))),
    [availableTargets, selectedKeys],
  );
  const openTargets = useMemo(
    () => chosenTargets.filter((target) => communityOpen(target.status)),
    [chosenTargets],
  );
  const closedSelectedNames = useMemo(
    () =>
      chosenTargets
        .filter((target) => !communityOpen(target.status))
        .map((target) => chainDisplayName(target.chainId)),
    [chosenTargets],
  );
  const anySelectedOpen = openTargets.length > 0;
  const allSelectedOpen = chosenTargets.length > 0 && openTargets.length === chosenTargets.length;

  // A batch started from another chain's page is saved under that chain's scope.
  const ownScope = `community-settings:${chainId}:${projectId}`;
  const batchScope =
    [
      ownScope,
      ...projects.map((item) => `community-settings:${item.chainId}:${item.projectId}`),
    ].find((scope) => getPendingBatch(scope)) ?? ownScope;
  const savedBatch = getPendingBatch(batchScope);
  // A finished resume drops the saved batch; its progress dialog keeps the last copy.
  const [resumedBatch, setResumedBatch] = useState(savedBatch);
  const gate = useGroupWriteGate(
    savedBatch
      ? [{ chainId, projectId }, ...projects]
      : chosenTargets.length > 1 ||
          (chosenTargets.length === 1 && targetKey(chosenTargets[0]) !== currentKey)
        ? chosenTargets.map((target) => ({ chainId: target.chainId, projectId: target.projectId }))
        : [],
  );

  const [minimum, setMinimum] = useState(
    status.minimumPrice > 0n ? formatUnits(status.minimumPrice, pricing.decimals) : "",
  );
  const [maxShare, setMaxShare] = useState(
    status.configured ? String(status.maximumSplitPercent / 1e7) : "50",
  );
  const [runPlan, setRunPlan] = useState<{ mode: "on" | "off"; steps: { title: string }[] } | null>(
    null,
  );
  const [activeStep, setActiveStep] = useState(-1);
  const [phase, setPhase] = useState<"form" | "sending" | "confirming" | "safe-proposed" | "done">(
    "form",
  );
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = phase === "sending" || phase === "confirming";
  const settled = phase === "done" || phase === "safe-proposed";

  const toggleTarget = (key: string) => {
    if (busy || runPlan || savedBatch) return;
    touchedChains.current = true;
    setSelectedKeys((current) => {
      if (current.includes(key)) {
        return current.length === 1 ? current : current.filter((item) => item !== key);
      }
      return [...current, key];
    });
    setMessage(null);
  };

  const allManageableSelected =
    availableTargets.length > 1 &&
    availableTargets.every((target) => selectedKeys.includes(targetKey(target)));
  const toggleAllTargets = () => {
    if (busy || runPlan || savedBatch) return;
    touchedChains.current = true;
    setSelectedKeys(
      allManageableSelected ? [currentKey] : availableTargets.map((target) => targetKey(target)),
    );
    setMessage(null);
  };

  const handleResumeSaved = async () => {
    if (!address || busy || !savedBatch) return;
    setMessage(null);
    setFailure(null);
    setCallProgress([]);
    setBatchProgress(null);
    setResumedBatch(savedBatch);
    setResumingSaved(true);
    setUsingBatch(true);
    setPhase("sending");
    try {
      gate.assertVerified([{ chainId, projectId }, ...projects]);
      const result = await runBatch({
        label: savedBatch.label,
        scope: batchScope,
        onCallProgress: setCallProgress,
        onProgress: setBatchProgress,
        calls: [],
      });
      if (result.status === "pending") {
        setPhase("safe-proposed");
        return;
      }
      setPhase("done");
      await refresh();
    } catch (error) {
      setPhase("form");
      if (reviewClosed(error)) {
        setResumingSaved(false);
        setUsingBatch(false);
        return;
      }
      setFailure(shortError(error, "Could not resume the saved update."));
    }
  };

  const submit = async (turnOn: boolean) => {
    if (!address || busy) return;
    if (savedBatch) {
      void handleResumeSaved();
      return;
    }
    setMessage(null);
    setFailure(null);
    const activeTargets = turnOn ? chosenTargets : openTargets;
    if (!activeTargets.length) {
      setMessage(
        turnOn
          ? "Select at least one chain."
          : "None of the selected chains have community items open.",
      );
      return;
    }
    let minimumPrice = 0n;
    const shareValue = Number(maxShare);
    if (turnOn) {
      try {
        minimumPrice = minimum.trim() ? exactUnits(minimum, pricing.decimals) : 0n;
      } catch {
        setMessage("Enter a minimum price.");
        return;
      }
      if (minimumPrice < 0n) {
        setMessage("Enter a minimum price.");
        return;
      }
      if (!(shareValue >= 0 && shareValue <= 100)) {
        setMessage("Enter a share between 0 and 100%.");
        return;
      }
      for (const target of activeTargets) {
        const grantNeeded = !target.status.publisherAllowed;
        if (grantNeeded && (isRevnet || !target.status.viewerCanGrant)) {
          setMessage(
            isRevnet
              ? `This revnet was launched without community items on ${chainDisplayName(target.chainId)}, so they cannot be turned on.`
              : `Connect the project owner's wallet or a root operator to turn this on for ${chainDisplayName(target.chainId)}.`,
          );
          return;
        }
      }
    }

    // One call on the active chain, or a Safe's one proposal, keeps the single-chain reviewed flow.
    // A wallet's grant and settings go below as one relayed bundle with one network payment.
    if (
      activeTargets.length === 1 &&
      targetKey(activeTargets[0]) === currentKey &&
      (isSafe || !turnOn || activeTargets[0].status.publisherAllowed)
    ) {
      const target = activeTargets[0];
      const grantNeeded = !target.status.publisherAllowed;
      setUsingBatch(false);
      try {
        const calls = [];
        if (turnOn && grantNeeded) {
          const grant = await buildPublisherGrantRequest(clientForChain(chainId), {
            chainId,
            owner: target.status.owner,
            projectId,
          });
          calls.push(
            reviewedCall(grant, {
              label: "Let Croptop add items to this shop",
              contractName: "JBPermissions",
            }),
          );
        }
        const criteria = buildCommunityCriteriaRequest({
          chainId,
          hook,
          open: turnOn,
          minimumPrice: turnOn ? minimumPrice : target.status.minimumPrice,
          maximumSplitPct: turnOn ? shareValue : target.status.maximumSplitPercent / 1e7,
          minimumTotalSupply: target.status.minimumTotalSupply || 1,
          maximumTotalSupply: target.status.maximumTotalSupply,
        });
        calls.push(
          reviewedCall(criteria, {
            label: turnOn ? "Open community items" : "Close community items",
            contractName: "CTPublisher",
          }),
        );
        setRunPlan({
          mode: turnOn ? "on" : "off",
          steps: calls.map((call) => ({ title: call.label ?? "Update community items" })),
        });
        setActiveStep(0);
        setPhase("sending");
        const result = requireProposedOrDone(
          await run({
            account: address,
            scope: communityItemsScope(chainId, projectId),
            batch: true,
            calls,
            title: turnOn ? "Turn on community items" : "Turn off community items",
            confirmLabel: turnOn ? "Confirm & save" : "Confirm & turn off",
            context: turnOn
              ? [
                  { label: "Who can add items", value: "Anyone" },
                  {
                    label: "Minimum price",
                    value:
                      minimumPrice > 0n
                        ? `${formatShopAmount(minimumPrice, pricing.decimals)} ${pricing.symbol}`
                        : "None",
                  },
                  { label: "Max poster share", value: `${shareValue}%` },
                ]
              : [{ label: "Who can add items", value: "Nobody (existing items stay for sale)" }],
            description: turnOn
              ? grantNeeded
                ? "Lets Croptop add items to this shop and opens the community category to anyone."
                : "Opens the community category with these rules."
              : "Closes the community category to new items. Items already added stay in the shop.",
            onSubmitted: (_call, step, hash) => {
              setActiveStep(step);
              setTxHash(hash);
              setPhase("confirming");
            },
          }),
        );
        if (result.status === "proposed") {
          setTxHash(result.safeTxHash);
          setPhase("safe-proposed");
          return;
        }
        setPhase("done");
        await refresh();
      } catch (error) {
        setPhase("form");
        setActiveStep(-1);
        if (reviewClosed(error)) {
          setRunPlan(null);
          return;
        }
        setFailure(shortError(error, "Could not update community items."));
      }
      return;
    }

    // Multi-chain or non-active-chain update runs through the regular multichain batch pipeline.
    setUsingBatch(true);
    setCallProgress([]);
    setBatchProgress(null);
    setPhase("sending");
    try {
      const liveAccount = getAccount(config).address;
      if (!liveAccount || !isAddressEqual(liveAccount, address)) {
        throw new Error("Your connected account changed. Review again.");
      }
      gate.assertVerified(
        activeTargets.map((target) => ({ chainId: target.chainId, projectId: target.projectId })),
      );
      const perTarget = await Promise.all(
        activeTargets.map(async (target) => {
          const targetClient = clientForChain(target.chainId);
          const live = await readCommunityStatus(targetClient, {
            chainId: target.chainId,
            projectId: target.projectId,
            hook: target.hook,
            viewer: address,
          });
          if (turnOn && !live.publisherAllowed && (isRevnet || !live.viewerCanGrant)) {
            throw new Error(
              `This wallet cannot grant Croptop access on ${chainDisplayName(target.chainId)}.`,
            );
          }
          if (!live.viewerCanConfigure) {
            throw new Error(
              `This wallet cannot manage community items on ${chainDisplayName(target.chainId)}.`,
            );
          }
          const conditions = await snapshotCommunitySettingsPreconditions(targetClient, {
            chainId: target.chainId,
            projectId: target.projectId,
            hook: target.hook,
            owner: live.owner,
          });
          const grant =
            turnOn && !live.publisherAllowed
              ? await buildPublisherGrantRequest(targetClient, {
                  chainId: target.chainId,
                  owner: live.owner,
                  projectId: target.projectId,
                })
              : null;
          return { target, live, grant, conditions };
        }),
      );
      const recheckAccount = getAccount(config).address;
      if (!recheckAccount || !isAddressEqual(recheckAccount, address)) {
        throw new Error("Your connected account changed. Review again.");
      }
      const batchCalls = perTarget.flatMap(({ target, live, grant, conditions }) => {
        const list = [];
        if (grant) {
          list.push({
            chainId: target.chainId,
            address: grant.address,
            abi: grant.abi,
            functionName: grant.functionName,
            args: grant.args,
            value: 0n,
            contractName: "JBPermissions",
            sameEntry: true,
            recoveryScope: `community-settings-grant:${target.chainId}:${target.hook.toLowerCase()}`,
            preconditions: [conditions.active, conditions.owner, conditions.permissions],
            validate: async () => {
              const fresh = await readCommunityStatus(clientForChain(target.chainId), {
                chainId: target.chainId,
                projectId: target.projectId,
                hook: target.hook,
                viewer: address,
              });
              if (!isAddressEqual(fresh.owner, live.owner)) {
                throw new ReviewRefusal(
                  `The shop on ${chainDisplayName(target.chainId)} changed owners. Review again.`,
                );
              }
              if (!fresh.publisherAllowed && !fresh.viewerCanGrant) {
                throw new ReviewRefusal(
                  `This wallet cannot grant Croptop access on ${chainDisplayName(target.chainId)}.`,
                );
              }
            },
          });
        }
        const criteria = buildCommunityCriteriaRequest({
          chainId: target.chainId,
          hook: target.hook,
          open: turnOn,
          minimumPrice: turnOn ? minimumPrice : live.minimumPrice,
          maximumSplitPct: turnOn ? shareValue : live.maximumSplitPercent / 1e7,
          minimumTotalSupply: live.minimumTotalSupply || 1,
          maximumTotalSupply: live.maximumTotalSupply,
        });
        list.push({
          chainId: target.chainId,
          address: criteria.address,
          abi: criteria.abi,
          functionName: criteria.functionName,
          args: criteria.args,
          value: 0n,
          contractName: "CTPublisher",
          // The owner's criteria call needs no grant to have landed first.
          sameEntry: true,
          recoveryScope: `community-settings-criteria:${target.chainId}:${target.hook.toLowerCase()}`,
          // Without its own grant, opening relies on the publisher's row staying as reviewed.
          preconditions: grant
            ? [conditions.active, conditions.owner, conditions.rules]
            : [conditions.active, conditions.owner, conditions.rules, conditions.permissions],
          validate: async () => {
            const fresh = await readCommunityStatus(clientForChain(target.chainId), {
              chainId: target.chainId,
              projectId: target.projectId,
              hook: target.hook,
              viewer: address,
            });
            if (!isAddressEqual(fresh.owner, live.owner)) {
              throw new ReviewRefusal(
                `The shop on ${chainDisplayName(target.chainId)} changed owners. Review again.`,
              );
            }
            if (!fresh.viewerCanConfigure) {
              throw new ReviewRefusal(
                `This wallet cannot manage community items on ${chainDisplayName(target.chainId)}.`,
              );
            }
          },
        });
        return list;
      });
      setRunPlan({
        mode: turnOn ? "on" : "off",
        steps: batchCalls.map((call) => ({
          title:
            call.contractName === "JBPermissions"
              ? `Let Croptop add items on ${chainDisplayName(call.chainId)}`
              : turnOn
                ? `Open community items on ${chainDisplayName(call.chainId)}`
                : `Close community items on ${chainDisplayName(call.chainId)}`,
        })),
      });
      const result = await runBatch({
        label: turnOn
          ? `Open community items on ${activeTargets.length} chains`
          : `Turn off community items on ${activeTargets.length} chains`,
        scope: batchScope,
        onCallProgress: setCallProgress,
        onProgress: setBatchProgress,
        context: turnOn
          ? [
              {
                label: "Chains",
                value: activeTargets.map((target) => chainDisplayName(target.chainId)).join(", "),
              },
              { label: "Who can add items", value: "Anyone" },
              {
                label: "Minimum price",
                value:
                  minimumPrice > 0n
                    ? `${formatShopAmount(minimumPrice, pricing.decimals)} ${pricing.symbol}`
                    : "None",
              },
              { label: "Max poster share", value: `${shareValue}%` },
            ]
          : [
              {
                label: "Chains",
                value: activeTargets.map((target) => chainDisplayName(target.chainId)).join(", "),
              },
              { label: "Who can add items", value: "Nobody (existing items stay for sale)" },
            ],
        calls: batchCalls,
      });
      if (result.status === "pending") {
        setPhase("safe-proposed");
        return;
      }
      setPhase("done");
      await refresh();
    } catch (error) {
      setPhase("form");
      if (reviewClosed(error)) {
        setRunPlan(null);
        setUsingBatch(false);
        return;
      }
      setFailure(shortError(error, "Could not update community items."));
    }
  };

  const namesByReason = (reason: SettingsUnavailableReason) =>
    allLinkedEntries
      .filter((entry) => entry.reason === reason)
      .map((entry) => chainDisplayName(entry.chainId));
  const noShopNames = namesByReason("no-shop");
  const incompatibleNames = namesByReason("incompatible");
  const noPermissionNames = namesByReason("no-permission");
  const revnetLockedNames = namesByReason("revnet-locked");
  const unreadableNames = namesByReason("unavailable");

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {allSelectedOpen ? "Community item settings" : "Turn on community items"}
          </DialogTitle>
          <DialogDescription>
            Anyone can add an item to your shop and keep up to this share of each sale. You can
            remove any item at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {savedBatch ? (
            <div className="border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-medium">You have an unfinished community settings update.</p>
              <p className="mt-1">
                Resume it to check status or finish the remaining chains before starting another.
              </p>
              <div className="mt-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleResumeSaved()}
                  disabled={busy}
                >
                  Resume
                </Button>
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="community-min-price">
                Minimum price ({pricing.symbol}, optional)
              </Label>
              <Input
                id="community-min-price"
                inputMode="decimal"
                value={minimum}
                placeholder="Any"
                disabled={busy || !!savedBatch}
                className="mt-1 tabular-nums"
                onChange={(event) => {
                  setMinimum(event.target.value.slice(0, 32));
                  setMessage(null);
                }}
              />
            </div>
            <div>
              <Label htmlFor="community-max-share">Maximum poster share (%)</Label>
              <Input
                id="community-max-share"
                inputMode="decimal"
                value={maxShare}
                disabled={busy || !!savedBatch}
                className="mt-1 tabular-nums"
                onChange={(event) => {
                  setMaxShare(event.target.value.slice(0, 6));
                  setMessage(null);
                }}
              />
            </div>
          </div>
          <p className="text-xs text-zinc-500">The rest of each sale goes to this revnet.</p>

          {allLinkedEntries.length > 1 ? (
            <div className="border-t border-zinc-200 pt-4">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">Apply on</Label>
                {availableTargets.length > 1 ? (
                  <button
                    type="button"
                    disabled={busy || !!runPlan || !!savedBatch}
                    onClick={toggleAllTargets}
                    className="text-xs font-medium text-teal-700 underline decoration-teal-400 underline-offset-4 hover:text-teal-900 disabled:opacity-50"
                  >
                    {allManageableSelected ? `Only ${chainDisplayName(chainId)}` : "All chains"}
                  </button>
                ) : null}
              </div>
              <div
                role="group"
                aria-label="Chains to update community items on"
                className="mt-2.5 flex flex-wrap gap-2"
              >
                {allLinkedEntries.map((entry) => {
                  const target = availableTargets.find((item) => targetKey(item) === entry.key);
                  const manageable = !!target;
                  const checked = manageable && selectedKeys.includes(entry.key);
                  const logo = chainIdToLogo[entry.chainId];
                  const title = manageable
                    ? communityOpen(target.status)
                      ? `Community items are open on ${chainDisplayName(entry.chainId)}.`
                      : `Community items are not open yet on ${chainDisplayName(entry.chainId)}.`
                    : isSafe
                      ? "Safe wallets update one chain at a time."
                      : checkingPeers
                        ? `Checking ${chainDisplayName(entry.chainId)}…`
                        : entry.reason === "no-shop"
                          ? `No compatible shop on ${chainDisplayName(entry.chainId)}.`
                          : entry.reason === "incompatible"
                            ? `${chainDisplayName(entry.chainId)} uses a different shop currency.`
                            : entry.reason === "revnet-locked"
                              ? `Community items cannot be turned on for ${chainDisplayName(entry.chainId)}.`
                              : entry.reason === "no-permission"
                                ? `This wallet cannot manage community items on ${chainDisplayName(entry.chainId)}.`
                                : `Couldn't read the shop on ${chainDisplayName(entry.chainId)}.`;
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      aria-pressed={checked}
                      title={title}
                      disabled={!manageable || busy || !!runPlan || !!savedBatch}
                      onClick={() => toggleTarget(entry.key)}
                      className={`inline-flex min-h-[38px] items-center gap-2 border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        checked
                          ? "border-teal-600 bg-teal-50 text-teal-950"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                      }`}
                    >
                      {logo ? <ChainLogo chainId={entry.chainId} width={16} height={16} /> : null}
                      <span>{chainDisplayName(entry.chainId)}</span>
                    </button>
                  );
                })}
              </div>
              {checkingPeers ? (
                <p className="mt-2 text-xs text-zinc-500">Checking other chains…</p>
              ) : null}
              {closedSelectedNames.length > 0 && openTargets.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Not open yet on {closedSelectedNames.join(", ")}.
                </p>
              ) : null}
              {noPermissionNames.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  This wallet cannot manage community items on {noPermissionNames.join(", ")}.
                </p>
              ) : null}
              {revnetLockedNames.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Community items cannot be turned on for {revnetLockedNames.join(", ")}.
                </p>
              ) : null}
              {noShopNames.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  No compatible shop on {noShopNames.join(", ")}.
                </p>
              ) : null}
              {incompatibleNames.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Different shop currency on {incompatibleNames.join(", ")}.
                </p>
              ) : null}
              {unreadableNames.length > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Couldn&apos;t read the shop on {unreadableNames.join(", ")}.
                </p>
              ) : null}
            </div>
          ) : null}

          {(message ?? failure) && !runPlan && !resumingSaved ? (
            <TxError error={(message ?? failure)!} />
          ) : null}
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
          {anySelectedOpen && !savedBatch ? (
            <button
              type="button"
              onClick={() => void submit(false)}
              disabled={busy}
              className="text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-900 disabled:opacity-40"
            >
              Turn off
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <ButtonWithWallet
              targetChainId={chainId}
              onClick={() => void submit(true)}
              disabled={busy}
            >
              {savedBatch
                ? "Resume"
                : allSelectedOpen
                  ? "Save"
                  : anySelectedOpen
                    ? "Save and turn on"
                    : "Turn on"}
            </ButtonWithWallet>
          </div>
        </DialogFooter>

        {resumingSaved && (savedBatch ?? resumedBatch) ? (
          <BatchTxProgress
            open
            saved={savedBatch ?? resumedBatch}
            progress={callProgress}
            title={
              phase === "done"
                ? "Community items updated"
                : phase === "safe-proposed"
                  ? "Proposed to Safe"
                  : "Resume community settings"
            }
            steps={[]}
            busy={busy}
            complete={settled}
            status={batchProgress ?? undefined}
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setResumingSaved(false);
              setUsingBatch(false);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : runPlan && usingBatch ? (
          <BatchTxProgress
            open
            awaitsReview={busy}
            progress={callProgress}
            title={
              phase === "safe-proposed"
                ? "Proposed to Safe"
                : phase === "done"
                  ? runPlan.mode === "on"
                    ? "Community items updated"
                    : "Community items turned off"
                  : runPlan.mode === "on"
                    ? "Saving community settings"
                    : "Turning off community items"
            }
            steps={runPlan.steps.map((step, index) => ({
              key: `${index}:${step.title}`,
              title: step.title,
            }))}
            busy={busy}
            complete={settled}
            status={batchProgress ?? undefined}
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setRunPlan(null);
              setUsingBatch(false);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : runPlan ? (
          <TxProgress
            open
            title={
              phase === "safe-proposed"
                ? "Proposed to Safe"
                : phase === "done"
                  ? runPlan.mode === "on"
                    ? "Community items updated"
                    : "Community items turned off"
                  : runPlan.mode === "on"
                    ? "Saving community settings"
                    : "Turning off community items"
            }
            rows={txHash ? [{ label: "Transaction", value: txHash, mono: true }] : []}
            steps={runPlan.steps}
            stepsIntro={
              isSafe && runPlan.steps.length > 1
                ? "Your Safe will propose these actions in one batch."
                : undefined
            }
            activeIndex={busy ? activeStep : -1}
            busy={busy}
            complete={settled}
            error={failure}
            onClose={() => {
              if (busy) return;
              if (settled) {
                onClose();
                return;
              }
              setRunPlan(null);
              setFailure(null);
              setPhase("form");
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
