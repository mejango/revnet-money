"use client";

import { chainDisplayName } from "@/app/constants";
import { ButtonWithWallet } from "@/components/ButtonWithWallet";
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
  type CommunityStatus,
} from "@/lib/community-items";
import {
  buildCommunityCriteriaRequest,
  buildPostItemRequest,
  buildPublisherGrantRequest,
  combineCommunityRules,
  estimatePostForwardGas,
  quotePost,
  readCommunityStatus,
  readPostedTierId,
  snapshotPostDuplicatePrecondition,
  type PostQuote,
} from "@/lib/community-items-calls";
import { jbCenterIpfs } from "@/lib/jbcenter-ipfs";
import { useGroupWriteGate } from "@/lib/nana/groupWriteGate";
import { isSafeConnection } from "@/lib/safe-connector";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { encodeIpfsCid, formatShopAmount } from "./shopLib";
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

function useChainClient(chainId: JBChainId) {
  const config = useConfig();
  return {
    config,
    client: () => {
      const client = getPublicClient(config, { chainId }) as PublicClient | undefined;
      if (!client) throw new ReviewRefusal(`${chainDisplayName(chainId)} is unavailable.`);
      return client;
    },
  };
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

const pct = (percent: number) => `${+(percent / 1e7).toFixed(2)}%`;
/** Exact ETH value so review breakdown parts always add up to the wei sent. */
const exactEth = (wei: bigint) => `${formatUnits(wei, 18)} ETH`;

function postPaymentSummary(quote: PostQuote) {
  const margin = quote.value - quote.price - quote.fee;
  const parts = [`first copy ${exactEth(quote.price)}`, `Croptop fee ${exactEth(quote.fee)}`];
  if (margin > 0n) parts.push(`price buffer ${exactEth(margin)}`);
  return `${exactEth(quote.value)} (${parts.join(", ")})`;
}

type CommunityPostTarget = {
  chainId: JBChainId;
  projectId: bigint;
  hook: Address;
  pricing: Pricing;
  preventOverspending: boolean;
  status: CommunityStatus;
};

type PostReviewEntry = {
  target: CommunityPostTarget;
  quote: PostQuote;
};

type PostReview = {
  account: Address;
  price: bigint;
  supply: number;
  share: number;
  entries: PostReviewEntry[];
};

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
  const peerCandidates = useMemo(
    () =>
      peers.destinations.filter(
        (destination) =>
          (destination.chainId !== chainId || destination.projectId !== projectId) &&
          destination.shop.suggestionsEnabled &&
          destination.shop.pricing.currency === pricing.currency &&
          destination.shop.pricing.decimals === pricing.decimals,
      ),
    [peers.destinations, chainId, projectId, pricing.currency, pricing.decimals],
  );
  const peerKey = peerCandidates
    .map(
      (destination) => `${destination.chainId}:${destination.projectId}:${destination.shop.hook}`,
    )
    .join(",");
  const { data: peerTargets = [] } = useQuery({
    queryKey: [COMMUNITY_STATUS_KEY, "post-targets", chainId, projectId.toString(), hook, peerKey],
    enabled: peerCandidates.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const resolved = await Promise.all(
        peerCandidates.map(async (destination): Promise<CommunityPostTarget | null> => {
          try {
            const peerStatus = await readCommunityStatus(clientForChain(destination.chainId), {
              chainId: destination.chainId,
              projectId: destination.projectId,
              hook: destination.shop.hook,
            });
            if (!communityOpen(peerStatus)) return null;
            return {
              chainId: destination.chainId,
              projectId: destination.projectId,
              hook: destination.shop.hook,
              pricing: destination.shop.pricing,
              preventOverspending: !!destination.shop.configFlags?.preventOverspending,
              status: peerStatus,
            };
          } catch {
            return null;
          }
        }),
      );
      return resolved.filter((entry): entry is CommunityPostTarget => entry !== null);
    },
  });
  const targetKey = (target: Pick<CommunityPostTarget, "chainId" | "projectId">) =>
    `${target.chainId}:${target.projectId}`;
  const currentKey = targetKey(currentTarget);
  const safeConnected = isSafeConnection(config);
  const availableTargets = useMemo(
    () => (safeConnected ? [currentTarget] : [currentTarget, ...peerTargets]),
    [safeConnected, currentTarget, peerTargets],
  );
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
  const [supply, setSupply] = useState(
    String(maxSupply > 0 ? Math.max(minSupply, Math.min(10, maxSupply)) : Math.max(10, minSupply)),
  );
  const [share, setShare] = useState("");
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

  const allOpenSelected =
    availableTargets.length > 1 &&
    availableTargets.every((target) => selectedKeys.includes(targetKey(target)));
  const toggleAllTargets = () => {
    if (busy || review || savedBatch) return;
    setSelectedKeys(allOpenSelected ? [currentKey] : availableTargets.map(targetKey));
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
    shareValue: number,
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
      Math.round(shareValue * 1e7) > live.maximumSplitPercent
    ) {
      throw new ReviewRefusal(
        `The shop on ${chainDisplayName(target.chainId)} changed its rules for community items. Review again.`,
      );
    }
    if (encodedUri && (await readPostedTierId(liveClient, target.hook, encodedUri))) {
      throw new ReviewRefusal(
        `This exact item is already in the shop on ${chainDisplayName(target.chainId)}. Change its name or picture.`,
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
      setMessage("Choose a picture.");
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
    const count = Number(supply);
    if (!Number.isSafeInteger(count) || count < 1 || count >= 1_000_000_000) {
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
    const shareValue = maxShare === 0 || share.trim() === "" ? 0 : Number(share);
    if (!(shareValue >= 0 && shareValue <= maxShare)) {
      setMessage(`Your share can be up to ${pct(rules.maximumSplitPercent)}.`);
      return;
    }
    setPhase("checking");
    try {
      if (selectedPeers.length > 0) {
        gate.assertVerified(
          chosenTargets.map((target) => ({ chainId: target.chainId, projectId: target.projectId })),
        );
      }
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
            Math.round(shareValue * 1e7) > live.maximumSplitPercent
          ) {
            throw new Error(
              `The shop on ${chainDisplayName(target.chainId)} changed its rules for community items.`,
            );
          }
          return {
            target: { ...target, status: live },
            quote: await quoteTarget(target, parsed),
          };
        }),
      );
      setReview({
        account: address,
        price: parsed,
        supply: count,
        share: shareValue,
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
        const media = file!.type.startsWith("image/")
          ? await jbCenterIpfs.pinImage(file!)
          : await jbCenterIpfs.pinMedia(file!);
        const isImage = file!.type.startsWith("image/");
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
                ? `This exact item is already in the shop on ${chainDisplayName(target.chainId)}. Change its name or picture.`
                : "This exact item is already in the shop. Change its name or picture.",
            );
          }
        }),
      );
    } catch (error) {
      setPhase("form");
      setFailure(shortError(error, "Could not upload the picture."));
      return;
    }

    if (review.entries.length === 1) {
      const [{ target, quote: singleQuote }] = review.entries;
      const request = buildPostItemRequest({
        chainId: target.chainId,
        hook: target.hook,
        poster: review.account,
        encodedIpfsUri: pinned.current!,
        price: review.price,
        supply: review.supply,
        splitPct: review.share,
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
              { label: "Supply", value: String(review.supply) },
              { label: "Your share of sales", value: `${review.share}%` },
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
                review.share,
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
        review.entries.map(async ({ target, quote: entryQuote }) => {
          const request = buildPostItemRequest({
            chainId: target.chainId,
            hook: target.hook,
            poster: review.account,
            encodedIpfsUri: pinned.current!,
            price: review.price,
            supply: review.supply,
            splitPct: review.share,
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
                review.share,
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
          { label: "Supply", value: String(review.supply) },
          { label: "Your share of sales", value: `${review.share}%` },
          ...review.entries.map(({ target, quote: entryQuote }) => ({
            label: `${chainDisplayName(target.chainId)} first copy`,
            value: postPaymentSummary(entryQuote),
          })),
          { label: "Total (before relay fee)", value: exactEth(totalValue), strong: true },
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

  const totalEthValue = review
    ? review.entries.reduce((sum, entry) => sum + entry.quote.value, 0n)
    : 0n;

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add an item</DialogTitle>
          <DialogDescription>
            Set the price and how much you keep of each sale. You must buy the first copy.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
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
                Resume saved submission ({savedBatch.completed}/{savedBatch.total})
              </Button>
            </div>
          ) : null}

          {availableTargets.length > 1 ? (
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label>Chains</Label>
                <button
                  type="button"
                  disabled={busy || !!review || !!savedBatch}
                  onClick={toggleAllTargets}
                  className="text-xs font-medium text-teal-700 underline decoration-teal-400 underline-offset-4 hover:text-teal-900 disabled:opacity-50"
                >
                  {allOpenSelected ? `Only ${chainDisplayName(chainId)}` : "All open chains"}
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {availableTargets.map((target) => {
                  const key = targetKey(target);
                  const active = selectedKeys.includes(key);
                  const sameChainCount = availableTargets.filter(
                    (item) => item.chainId === target.chainId,
                  ).length;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={busy || !!review || !!savedBatch}
                      onClick={() => toggleTarget(key)}
                      className={`border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? "border-teal-600 bg-teal-50 text-teal-900"
                          : "border-zinc-300 bg-white text-zinc-600 hover:border-zinc-400"
                      }`}
                    >
                      {chainDisplayName(target.chainId)}
                      {sameChainCount > 1 ? ` #${target.projectId}` : ""}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-zinc-600">
                You must buy the first copy on each chain you choose.
                {chosenTargets.length > 1
                  ? " Multi-chain items relay through Relayr from one payment."
                  : ""}
              </p>
            </div>
          ) : null}

          <div>
            <Label htmlFor="community-item-picture">Picture</Label>
            <input
              id="community-item-picture"
              type="file"
              accept="image/*"
              disabled={busy}
              className="mt-1.5 block w-full text-sm"
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                setFile(chosen);
                setPreview(chosen ? URL.createObjectURL(chosen) : null);
                setMessage(null);
              }}
            />
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview before upload
              <img
                src={preview}
                alt=""
                className="mt-2 max-h-40 max-w-full border border-zinc-200"
              />
            ) : null}
          </div>

          <div>
            <Label htmlFor="community-item-name">Name</Label>
            <Input
              id="community-item-name"
              value={name}
              maxLength={80}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setMessage(null);
              }}
            />
          </div>

          <div>
            <Label htmlFor="community-item-description">Description (optional)</Label>
            <textarea
              id="community-item-description"
              value={description}
              maxLength={500}
              rows={2}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
              className="mt-1 w-full border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label htmlFor="community-item-price">Price ({pricing.symbol})</Label>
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
                className="tabular-nums"
                onChange={(event) => {
                  setPrice(event.target.value.slice(0, 32));
                  setMessage(null);
                }}
              />
            </div>
            <div>
              <Label htmlFor="community-item-supply">Supply</Label>
              <Input
                id="community-item-supply"
                type="number"
                min={1}
                step={1}
                value={supply}
                disabled={busy}
                className="tabular-nums"
                onChange={(event) => {
                  setSupply(event.target.value.slice(0, 9));
                  setMessage(null);
                }}
              />
            </div>
            <div>
              <Label htmlFor="community-item-share">Your share (%)</Label>
              <Input
                id="community-item-share"
                inputMode="decimal"
                value={share}
                placeholder="0"
                disabled={busy || maxShare === 0}
                className="tabular-nums"
                onChange={(event) => {
                  setShare(event.target.value.slice(0, 6));
                  setMessage(null);
                }}
              />
            </div>
          </div>

          <p className="text-xs text-zinc-500">
            Up to {pct(rules.maximumSplitPercent)} of each sale can come back to you.
            {chosenTargets.every((target) => target.projectId === 2n)
              ? ""
              : " Croptop adds a 5% fee."}
          </p>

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
                label: "Total (before relay fee)",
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
            status={batchProgress ?? (phase === "uploading" ? "Uploading the picture…" : undefined)}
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
                ? "Uploading the picture…"
                : phase === "confirming"
                  ? "Waiting for confirmation…"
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

/** The operator edits rules or opens/closes community items when the publisher is granted. */
export function CommunitySettingsModal({
  shop,
  status,
  isRevnet,
  onClose,
}: {
  shop: ShopRef;
  status: CommunityStatus;
  isRevnet: boolean;
  onClose: () => void;
}) {
  const { chainId, projectId, hook, pricing } = shop;
  const { config, client } = useChainClient(chainId);
  const refresh = useRefreshShop();
  const { address } = useAccount();
  const { run } = useReviewedAction();
  const open = communityOpen(status);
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
  const isSafe = isSafeConnection(config);
  const grantNeeded = !status.publisherAllowed;
  const grantBlocked = grantNeeded && (isRevnet || !address || !status.viewerCanGrant);

  const submit = async (turnOn: boolean) => {
    if (!address || busy) return;
    setMessage(null);
    setFailure(null);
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
      if (grantBlocked) {
        setMessage(
          isRevnet
            ? "This revnet was launched without community items, so they cannot be turned on."
            : "Connect the project owner's wallet or a root operator to turn this on.",
        );
        return;
      }
    }
    try {
      const calls = [];
      if (turnOn && grantNeeded) {
        const grant = await buildPublisherGrantRequest(client(), {
          chainId,
          owner: status.owner,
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
        minimumPrice: turnOn ? minimumPrice : status.minimumPrice,
        maximumSplitPct: turnOn ? shareValue : status.maximumSplitPercent / 1e7,
        minimumTotalSupply: status.minimumTotalSupply || 1,
        maximumTotalSupply: status.maximumTotalSupply,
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
  };

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{open ? "Community item settings" : "Turn on community items"}</DialogTitle>
          <DialogDescription>
            Anyone can add an item to your shop and keep up to this share of each sale. You can
            remove any item at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="community-min-price">Minimum price ({pricing.symbol}, optional)</Label>
            <Input
              id="community-min-price"
              inputMode="decimal"
              value={minimum}
              placeholder="Any"
              disabled={busy}
              className="tabular-nums"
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
              disabled={busy}
              className="tabular-nums"
              onChange={(event) => {
                setMaxShare(event.target.value.slice(0, 6));
                setMessage(null);
              }}
            />
            <p className="mt-1 text-xs text-zinc-500">The rest of each sale goes to this revnet.</p>
          </div>
          {message && !runPlan ? <TxError error={message} /> : null}
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
          {open ? (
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
              disabled={busy || grantBlocked}
            >
              {open ? "Save" : "Turn on"}
            </ButtonWithWallet>
          </div>
        </DialogFooter>

        {runPlan ? (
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
