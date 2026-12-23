"use client";

import { usePayPublicClient } from "@/hooks/usePayPublicClient";
import dynamic from "next/dynamic";

import { chainDisplayName, chainSortIndex } from "@/app/constants";
import { ImageWithFallback } from "@/components/IpfsImage";
import { Button } from "@/components/ui/button";
import { Photo } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";
import { ReviewRefusal, signPayAuthorization, useReviewedAction } from "@/hooks/useReviewedAction";
import { useSecondsUntil } from "@/hooks/useSecondsUntil";
import { useTokenBalances } from "@/hooks/useTokenBalances";
import { ProjectPayNoticeOperation } from "@/lib/bendystraw";
import { queryBendystrawFromBrowser } from "@/lib/bendystraw/client";
import { erc20ApproveAbi } from "@/lib/erc20-approve";
import { legacyIntents } from "@/lib/legacy-intents";
import { memoWithMedia } from "@/lib/memo-media";
import { useJBChainId, useJBProjectMetadataContext, useJBTokenContext } from "@/lib/nana/project";
import {
  hasSuckerPair,
  isPairCheckPending,
  unverifiedPairLine,
  useSuckers,
} from "@/lib/nana/suckers";
import { exceedsDecimals } from "@/lib/number";
import { resolveBestV6PayRoute } from "@/lib/paymentTerminal";
import { ACCOUNT_CHANGED, failedLine, revertedStep, reviewedCall } from "@/lib/reviewed-call";
import { isSafeConnection } from "@/lib/safe-connector";
import { Token } from "@/lib/token";
import { canonicalTokenSymbol } from "@/lib/tokenUtils";
import { formatTokenSymbol, formatWalletError } from "@/lib/utils";
import {
  formatPayAmount,
  formatPayMinimum,
  formatStartCountdown,
  isNativePayToken,
  MEMO_MAX_LENGTH,
  payReturnLabel,
  payTokenKey,
  V6PayMode,
} from "@/lib/v6/pay";
import { useViewAs } from "@/lib/view-as";
import { heldLineOf } from "@/lib/write-hold";
import { useRequestSignIn } from "@/providers/SignInContext";
import {
  JBChainId,
  JBCoreContracts,
  jbMultiTerminalAbi,
  jbRouterTerminalRegistryAbi,
  jbV6ContractAddress,
  USDC_ADDRESSES,
} from "@bananapus/nana-sdk-core";
import { approvalIntent, payIntent } from "@bananapus/nana-sdk-core/review";
import {
  addPermit2PayMetadata,
  buildPayTx,
  decodePayFailure,
  effectiveTierPrice,
  PAY_DEFAULT_SLIPPAGE_BPS,
  PAY_QUOTE_FAILED_MESSAGE,
  PAY_SWAP_QUOTE_FAILED_MESSAGE,
  payNoticeView,
  payRetrySlippageBps,
  PaySwapQuoteFailedError,
  PERMIT2_ADDRESS,
  permit2PayAuthorizationReusable,
  planErc20PayAuthorization,
  prepareUserPay,
  resolvePaymentTerminal,
  resolveProject721Hook,
  type SignedPermit2PayAuthorization,
  type UserPayTiers,
} from "@bananapus/nana-sdk-core/v6";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Address,
  encodeFunctionData,
  formatUnits,
  maxUint256,
  parseUnits,
  PublicClient,
  zeroAddress,
  type Hex,
} from "viem";
import { useAccount, useConfig, usePublicClient } from "wagmi";
import { useSelectedSucker } from "../../PayCard/SelectedSuckerContext";
import { ShopItemLink } from "../shop/ShopItemHere";
import { useShopCart } from "../ShopCartContext";
import { MemoCount } from "./MemoCount";
import { payTokenLabels, pickedTokenIndex, type PickedPayToken } from "./payCardLayout";
import { PAY_FLOW_START, payFlow, payFlowView } from "./payFlow";
import { PayNoticeNote } from "./PayNoticeNote";
import { confirmedPay, payReceiptContext, readProjectErc20 } from "./payReceiptContext";
import { PAY_ITEM_ART_FRAME, ShopCartOffer, ShopUnitPrice } from "./ShopCartOffer";
import {
  appliedShopCredits,
  earnedShopCredits,
  paymentForShopCost,
  shopValueOfPayment,
  suggestShopCart,
} from "./shopCartSuggestion";
import { TextSelect } from "./TextSelect";
import {
  BASE_CURRENCY_ETH,
  BASE_CURRENCY_USD,
  usePayShop,
  usePayShopCredits,
  usePayShopRoutes,
} from "./usePayShop";
import { usePaySurface } from "./usePaySurface";
import type { PreparedV6Pay } from "./V6PayConfirmDialog";
import { V6PayShopStrip } from "./V6PayShopStrip";

const loadPayConfirm = () => import("./V6PayConfirmDialog");
const V6PayConfirmDialog = dynamic(
  () => loadPayConfirm().then((module) => module.V6PayConfirmDialog),
  { ssr: false },
);

function payChainName(chainId: JBChainId): string {
  const compactNames: Partial<Record<JBChainId, string>> = {
    11155420: "OP Sep",
    84532: "Base Sep",
    421614: "Arb Sep",
  };
  return compactNames[chainId] ?? chainDisplayName(chainId);
}

/**
 * The full-featured v6 pay card (website/ pay-card parity): mode + chain
 * header, on-chain accepted-token list (direct + live-probed via-router),
 * debounced live preview, 721 shop strip with credits, memo, and a
 * confirm-before-send flow with a fresh previewed minimum and simulate-first
 * sends.
 */
/** Sentinel for the token menu's buy entry; never a token index. */

const SAFE_APPROVAL_DONE = "Your Safe approved the token. Review the payment again to send it.";

// Arbitrum first, then the other L2s; testnets mirror the order.
const SIGNAL_CHAIN_ORDER: number[] = [42161, 8453, 10, 421614, 84532, 11155420];

export function V6PayCard() {
  const { selectedSucker, setSelectedSucker } = useSelectedSucker();
  const chainId = selectedSucker.peerChainId;
  const projectId = selectedSucker.projectId;

  const suckerQuery = useSuckers();
  const { data: suckers, verifiedPairs } = suckerQuery;
  // The picker lists indexer-seeded chains for speed, but a payment is built for the
  // selected pair, so only a pair the on-chain sucker registry lists can be paid.
  const pairVerified = hasSuckerPair(verifiedPairs, selectedSucker);
  const pairPending = !pairVerified && isPairCheckPending(suckerQuery);
  const pairLine = pairVerified ? null : unverifiedPairLine(suckerQuery, chainDisplayName(chainId));
  const chainOptions = useMemo(
    () => (suckers && suckers.length > 0 ? suckers : [selectedSucker]),
    [suckers, selectedSucker],
  );

  const { address, isConnected } = useAccount();
  const { viewAs } = useViewAs();
  const wagmiConfig = useConfig();
  const publicClient = usePayPublicClient(chainId);
  // Every wallet action confirms through the one transaction safety check —
  // the same shell every multi-step flow uses. The confirm dialog only shows
  // the intent summary and the step queue.
  // The latest render's inputs and settled quote, read across the awaits of a
  // send (the write hook's review and final simulation included): a
  // preparation is sent only while it still matches both.
  const currentPayRef = useRef<CurrentPay>({ identity: "", quoteTerminal: null });
  const pay = useReviewedAction();
  /** A signed pay authorization, kept while its payment retries. */
  const signedAuthorization = useRef<SignedPermit2PayAuthorization | null>(null);
  /**
   * The payment this card itself submitted, until a run ends done. A run can also end on an earlier
   * payment's success under the same intent: that one is not what is on screen now. `hash` is its
   * transaction, null for a Safe proposal.
   */
  const sentPayment = useRef<{ identity: string; hash: Hex | null } | null>(null);

  const projectToken = useJBTokenContext().token.data;
  const { metadata: projectMetadata, fullMetadataLoading } = useJBProjectMetadataContext();
  const pageChainId = useJBChainId();
  // Each chain keeps its own project file, so the notice is read per chain: the page's chain from
  // its full file, the others from the indexer.
  const noticeChainsKey = JSON.stringify(
    chainOptions.map((s) => [s.peerChainId, Number(s.projectId)]),
  );
  const noticeRead = useQuery({
    queryKey: ["payNotices", noticeChainsKey],
    staleTime: 60_000,
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          (JSON.parse(noticeChainsKey) as [number, number][]).map(async ([cid, pid]) => {
            const notice = await queryBendystrawFromBrowser(
              ProjectPayNoticeOperation,
              { chainId: cid, projectId: pid, version: 6 },
              cid,
            )
              .then((data) => (data.project ? (data.project.payDisclosure ?? "").trim() : null))
              .catch(() => null);
            return [cid, notice] as const;
          }),
        ),
      ) as Record<number, string | null>,
  });
  const pageFile = projectMetadata?.data as { payDisclosure?: unknown } | undefined;
  const byChainOrder = (a: number, b: number) => chainSortIndex(a) - chainSortIndex(b);
  const noticeView = payNoticeView(
    chainId,
    {
      ...noticeRead.data,
      // The page chain's full file is the source once it is read; a failed read falls to the indexer.
      ...(pageChainId !== undefined && pageFile && !projectMetadata.error
        ? {
            [pageChainId]:
              typeof pageFile.payDisclosure === "string" ? pageFile.payDisclosure.trim() : "",
          }
        : {}),
    },
    byChainOrder,
  );
  // Still reading is not a failed read.
  if (noticeRead.isFetching || fullMetadataLoading) noticeView.failed = false;
  const projectNotice = noticeView.notice;
  const retryNotice = () => {
    void noticeRead.refetch();
    void projectMetadata.refetch?.();
  };
  const projectTokenLabel = projectToken?.symbol
    ? formatTokenSymbol(projectToken.symbol)
    : "tokens";
  const nativeSymbol = "ETH";

  // ---- Form state ----
  const [mode, setMode] = useState<V6PayMode>("pay");
  const [amount, setAmount] = useState("");
  const [debouncedAmount, setDebouncedAmount] = useState("");
  const [memo, setMemo] = useState("");
  // Signal: a payment of nothing with the note, so supporters can show up without paying.
  const signal = mode === "signal";
  // One picture per note, pinned when picked: its link rides at the end of the memo.
  const [media, setMedia] = useState<{
    preview: string;
    uri: string | null;
    error?: string;
  } | null>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const sentMemo = memoWithMedia(memo, media?.uri ?? null);
  const pickMedia = async (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    const preview = URL.createObjectURL(file);
    setMedia({ preview, uri: null });
    try {
      const { jbCenterIpfs, JBCENTER_MAX_IMAGE_BYTES } = await import("@/lib/jbcenter-ipfs");
      if (file.size > JBCENTER_MAX_IMAGE_BYTES) throw new Error("Pictures must be under 25 MB.");
      const { uri } = await jbCenterIpfs.pinImage(file);
      setMedia((current) => (current?.preview === preview ? { preview, uri } : current));
    } catch (reason) {
      const error =
        reason instanceof Error && reason.message.startsWith("Pictures")
          ? reason.message
          : "The picture could not be uploaded. Try again.";
      setMedia((current) =>
        current?.preview === preview ? { preview, uri: null, error } : current,
      );
    }
  };
  const removeMedia = () => {
    if (media) URL.revokeObjectURL(media.preview);
    setMedia(null);
    if (mediaInput.current) mediaInput.current.value = "";
  };
  const mediaPending = !!media && !media.uri;
  /** A tolerance the payer loosened after a shortfall, for the payment it was set on. */
  const [payerSlippage, setPayerSlippage] = useState<{ bps: number; payment: string } | null>(null);
  const [tokenIndex, setTokenIndex] = useState(0);
  // True once the user explicitly picks a pay token. Until then the selection
  // auto-defaults to the project's accounting token (list[0]) so an ETH/USDC
  // router option never shadows a USDC/ETH project's real token.
  const [tokenTouched, setTokenTouched] = useState(false);
  /** The payer pressed Try again on a failed quote; a background refetch is not a retry. */
  // The quote the payer asked to read again; another amount's quote shows its own state.
  const [retriedQuote, setRetriedQuote] = useState<unknown>(null);
  // The token the amount on screen is in, picked or defaulted: its chain, address and route.
  // A background refetch or chain switch finds that same asset again, never a ticker.
  const lastTokenRef = useRef<PickedPayToken | null>(null);
  /** Why the token changed under the payer and the amount was cleared, until they move on. */
  const [droppedToken, setDroppedToken] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedAmount(amount), 400);
    return () => clearTimeout(t);
  }, [amount]);

  // ---- Payment surface: accepted tokens + live ruleset gates ----
  const {
    data: surface,
    isError: surfaceError,
    isFetching: surfaceFetching,
    refetch: refetchSurface,
  } = usePaySurface(chainId, projectId);
  const tokens = useMemo(() => surface?.tokens ?? [], [surface]);
  const tokenLabels = useMemo(() => payTokenLabels(tokens), [tokens]);
  // A signal pays the terminal directly, never through the router: ETH when accepted, else the first direct token.
  const signalToken =
    tokens.find((t) => !t.viaRouter && isNativePayToken(t.token)) ??
    tokens.find((t) => !t.viaRouter);
  const selected = signal
    ? signalToken
    : tokens.length > 0
      ? tokens[Math.min(tokenIndex, tokens.length - 1)]
      : undefined;
  const decimals = selected?.decimals ?? 18;

  // Keep the index in lock-step with the token list as it (re)resolves: default
  // to list[0] (the accounting token) until touched; re-find an explicit pick.
  // The digits on screen are in one token's units. They survive only while that same asset,
  // paid the same way, is still the selection: anything else clears them, and says so.
  useEffect(() => {
    if (tokens.length === 0) return;
    const last = lastTokenRef.current;
    const found = last ? pickedTokenIndex(tokens, Number(chainId), last) : -1;
    // Once an asset disappears, only a new selection can re-arm the payment.
    if (!last && tokenTouched && tokenIndex === -1) return;
    const preserve = tokenTouched || !!amount.trim();
    if (last && preserve && found < 0) {
      setDroppedToken(
        `${last.symbol} is no longer available on this route. Choose a payment token.`,
      );
      setAmount("");
      setDebouncedAmount("");
      setTokenIndex(-1);
      setTokenTouched(true);
      lastTokenRef.current = null;
      return;
    }
    const next = preserve && found >= 0 ? found : 0;
    if (next !== tokenIndex) setTokenIndex(next);
    const now = tokens[next];
    lastTokenRef.current = {
      chainId: Number(chainId),
      token: now.token,
      viaRouter: now.viaRouter,
      symbol: now.symbol,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokens, tokenTouched, chainId]);

  // ---- Ruleset start countdown ----
  const startsAt = surface?.rulesetStart ?? 0;
  const untilStart = useSecondsUntil(startsAt) ?? 0;
  const notStarted = untilStart > 0;

  // `parseUnits` rounds digits the token cannot hold, which would pay an amount nobody typed.
  // Such an amount is no amount: nothing is quoted or prepared for it, and the card says why.
  const amountTooPrecise = !!selected && exceedsDecimals(amount, decimals);
  const amountRaw = useMemo(() => {
    try {
      const trimmed = debouncedAmount.trim();
      if (signal || !trimmed || Number(trimmed) <= 0 || exceedsDecimals(trimmed, decimals))
        return 0n;
      return parseUnits(trimmed, decimals);
    } catch {
      return 0n;
    }
  }, [debouncedAmount, decimals, signal]);

  // ---- 721 shop ----
  const { data: shop, isError: shopError } = usePayShop(chainId, projectId);
  const creditQuery = usePayShopCredits(chainId, shop?.hook);
  const { data: shopCredits = 0n, isLoading: shopCreditsLoading } = creditQuery;
  const knownCredits = address ? (creditQuery.isError ? undefined : creditQuery.data) : 0n;
  const {
    data: shopRoutes,
    isLoading: shopRoutesLoading,
    isError: shopRoutesError,
  } = usePayShopRoutes(chainId, projectId, shop, tokens);

  const cart = useShopCart();
  const selectedShopRoute = selected ? shopRoutes?.[payTokenKey(selected)] : undefined;
  const shopMatchesToken = !!selectedShopRoute?.supported;
  // The entered amount belongs to this payment route even if Shop inventory is still loading.
  const [typedBudget, setTypedBudget] = useState<{ route: string; hook?: Address } | null>(null);
  const cartRoute = [chainId, projectId, selected ? payTokenKey(selected) : ""].join("|");
  const budgetHook =
    typedBudget?.hook ?? (shop?.suggestionsEnabled && shopMatchesToken ? shop.hook : undefined);
  const keepTypedAmount = mode === "pay" && typedBudget?.route === cartRoute && !!budgetHook;
  const chainCartItems = useMemo(
    () =>
      cart.items.filter(
        (i) =>
          i.chainId === Number(chainId) &&
          (!shop || i.hook.toLowerCase() === shop.hook.toLowerCase()),
      ),
    [cart.items, chainId, shop],
  );
  const cartCount = chainCartItems.reduce((sum, i) => sum + i.quantity, 0);
  const otherChainCart = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of cart.items) {
      if (item.chainId !== Number(chainId))
        counts.set(item.chainId, (counts.get(item.chainId) ?? 0) + item.quantity);
    }
    return chainOptions.flatMap((option) => {
      const count = counts.get(Number(option.peerChainId));
      return count ? [{ chainId: option.peerChainId, count }] : [];
    })[0];
  }, [cart.items, chainId, chainOptions]);

  // The digits on screen stop meaning what they meant when the cart that set them empties.
  // A cart that remains sets its own total below.
  const previousCartCount = useRef(cartCount);
  useEffect(() => {
    const hadItems = previousCartCount.current > 0;
    previousCartCount.current = cartCount;
    if (typedBudget) {
      if (
        mode !== "pay" ||
        typedBudget.route !== cartRoute ||
        (!amount.trim() && cartCount === 0)
      ) {
        setTypedBudget(null);
      } else if (!typedBudget.hook && budgetHook) {
        setTypedBudget({ route: cartRoute, hook: budgetHook });
      }
    }
    if (hadItems && cartCount === 0 && !keepTypedAmount) {
      setAmount("");
      setDebouncedAmount("");
    }
  }, [amount, budgetHook, cartCount, cartRoute, keepTypedAmount, mode, typedBudget]);

  // Clamp stale cart quantities against live per-chain supply; drop dead tiers.
  useEffect(() => {
    // An accepted offer keeps its reviewed quantities visible if inventory moves.
    if (!shop || keepTypedAmount) return;
    for (const item of chainCartItems) {
      const tier = shop.tiers.find((t) => t.id === Number(item.tierId));
      if (!tier) {
        cart.remove(item.tierId, item.chainId);
        continue;
      }
      const cap = tier.unlimited ? 99 : tier.remaining;
      if (item.quantity > cap) cart.setQuantity(item.tierId, item.chainId, cap);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop, chainCartItems, keepTypedAmount]);

  // A feed the app could not READ is not a feed the protocol lacks. Both hide the route, but
  // only one of them is permanent, and only one of them is worth retrying.
  const shopRouteCheckFailed = useMemo(
    () => !!shopRoutes && tokens.some((t) => shopRoutes[payTokenKey(t)]?.unavailable),
    [shopRoutes, tokens],
  );
  const supportedShopTokenIndexes = useMemo(
    () => tokens.flatMap((t, index) => (shopRoutes?.[payTokenKey(t)]?.supported ? [index] : [])),
    [tokens, shopRoutes],
  );

  // Selecting items moves the token selector to the best verified checkout
  // token instead of silently discarding the cart.
  useEffect(() => {
    if (
      cartCount === 0 ||
      shopRoutesLoading ||
      shopMatchesToken ||
      !shop ||
      tokenTouched ||
      amount.trim()
    )
      return;
    const preferred = supportedShopTokenIndexes
      .map((index) => ({ index, token: tokens[index] }))
      .sort((a, b) => {
        const score = (t: (typeof tokens)[number]) =>
          t.currency === shop.pricingCurrency
            ? 3
            : shop.pricingCurrency === BASE_CURRENCY_ETH && isNativePayToken(t.token)
              ? 2
              : // This chain's own USDC by address: another token can carry the ticker.
                shop.pricingCurrency === BASE_CURRENCY_USD &&
                  USDC_ADDRESSES[chainId]?.toLowerCase() === t.token.toLowerCase()
                ? 2
                : 1;
        return score(b.token) - score(a.token);
      })[0];
    if (!preferred) return;
    setTokenIndex(preferred.index);
    lastTokenRef.current = { ...preferred.token, chainId: Number(chainId) };
    setTokenTouched(true);
  }, [
    cartCount,
    shopRoutesLoading,
    shopMatchesToken,
    supportedShopTokenIndexes,
    tokens,
    shop,
    tokenTouched,
    amount,
    chainId,
  ]);

  const shopPricingSymbol = shop?.pricingSymbol ?? "";

  // Checkout totals, in the shop's pricing units.
  const cartTotal = useMemo(() => {
    if (!shop || cartCount === 0) return 0n;
    return shop.tiers.reduce((sum, tier) => {
      const qty = chainCartItems.find((i) => Number(i.tierId) === tier.id)?.quantity ?? 0;
      return sum + effectiveTierPrice(tier.price, tier.discountPercent) * BigInt(qty);
    }, 0n);
  }, [shop, chainCartItems, cartCount]);
  const restrictedCartTotal = useMemo(() => {
    if (!shop) return 0n;
    return shop.tiers.reduce((sum, tier) => {
      if (!tier.cantBuyWithCredits) return sum;
      const qty = chainCartItems.find((i) => Number(i.tierId) === tier.id)?.quantity ?? 0;
      return sum + effectiveTierPrice(tier.price, tier.discountPercent) * BigInt(qty);
    }, 0n);
  }, [shop, chainCartItems]);
  const shopCreditApplied = appliedShopCredits(cartTotal, restrictedCartTotal, shopCredits);
  const cartAmountDue = cartTotal - shopCreditApplied;

  // Keep the entered amount at least the verified checkout total. The price
  // feed is expressed in payment-token units and this direction rounds up,
  // matching the hook's fail-safe normalization.
  const cartTotalInToken = useMemo(() => {
    const pricePerUnit = selectedShopRoute?.pricePerUnit;
    if (!shop || mode !== "pay" || cartAmountDue === 0n || !selected || !pricePerUnit) return 0n;
    return paymentForShopCost(cartAmountDue, shop.pricingDecimals, pricePerUnit);
  }, [shop, mode, cartAmountDue, selected, selectedShopRoute]);

  useEffect(() => {
    if (mode !== "pay" || cartCount === 0 || !shopMatchesToken || keepTypedAmount) return;
    const current = (() => {
      try {
        return parseUnits(amount.trim() || "0", decimals);
      } catch {
        return 0n;
      }
    })();
    if (current === cartTotalInToken) return;
    const next = formatUnits(cartTotalInToken, decimals);
    setAmount(next);
    setDebouncedAmount(next);
    // The chain and token are here so a total cleared with the token it was in is set again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cartTotalInToken,
    cartCount,
    shopMatchesToken,
    keepTypedAmount,
    mode,
    chainId,
    selected?.token,
  ]);

  const tierIds = useMemo(
    () =>
      chainCartItems.flatMap((item) => Array.from({ length: item.quantity }, () => item.tierId)),
    [chainCartItems],
  );
  // Metadata ids key off the hook's METADATA_ID_TARGET (the shared
  // implementation), never the clone — else the payment mints ZERO NFTs.
  const tiers: UserPayTiers | undefined =
    shop && tierIds.length > 0 && shopMatchesToken
      ? { metadataIdTarget: shop.idTarget, tierIdsToMint: tierIds }
      : undefined;
  const tiersKey = tiers ? `${tiers.metadataIdTarget}:${tiers.tierIdsToMint.join(",")}` : "";

  // The tolerance prepareUserPay floors its quote by: the SDK default, or the
  // one the payer loosened after this same payment fell short.
  const paymentInputs = [
    chainId,
    projectId,
    selected ? payTokenKey(selected) : "",
    amountRaw,
    tiersKey,
    address ?? "",
  ].join("|");
  const slippageBps = payerSlippage?.payment === paymentInputs ? payerSlippage.bps : undefined;
  // A tolerance ends with the payment it was set on, even if the same inputs come back.
  useEffect(() => {
    if (payerSlippage && payerSlippage.payment !== paymentInputs) setPayerSlippage(null);
  }, [payerSlippage, paymentInputs]);

  // Everything a quote is read for except the items it mints.
  const quoteScope = [
    mode,
    chainId,
    surface?.terminals?.join(",") ?? "",
    surface?.rulesetStart ?? "",
    surface?.pausePay ?? "",
    projectId,
    selected ? payTokenKey(selected) : "",
    amountRaw,
    address ?? "",
    slippageBps ?? "",
    shop?.hook ?? "",
    shop?.idTarget ?? "",
    shop?.suggestionsEnabled ?? "",
  ].join("|");

  // ---- Debounced live preview via the best route (multi vs router) ----
  const queryClient = useQueryClient();
  const defaultQueryStaleTime = queryClient.getDefaultOptions().queries?.staleTime;
  const payQuoteStaleTime =
    typeof defaultQueryStaleTime === "number" ? Math.min(defaultQueryStaleTime, 10_000) : 0;

  const {
    data: preview,
    isFetching: previewLoading,
    isError: previewError,
    error: previewFailure,
    isPlaceholderData: previewIsPrevious,
    isStale: previewIsStale,
    refetch: refetchPreview,
  } = useQuery({
    queryKey: ["v6PayPreview", quoteScope, tiersKey],
    enabled: !!publicClient && !!selected && mode === "pay" && (amountRaw > 0n || cartCount > 0),
    staleTime: payQuoteStaleTime,
    // Only a change to tier metadata can retain the preceding direct quote as a display estimate.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === quoteScope &&
      previous?.routeType === "multi" &&
      !previous.quoteFailed
        ? previous
        : undefined,
    retry: false,
    queryFn: async () => {
      const client = publicClient as PublicClient;
      const beneficiary = address ?? zeroAddress;
      if (tiers) {
        // Item checkout goes to the directly resolved terminal so the 721 hook
        // sees the tier metadata.
        const resolved = await resolvePaymentTerminal(client, {
          chainId,
          projectId,
          token: selected!.token,
        });
        const p = await prepareUserPay(client, {
          chainId,
          terminal: resolved.address,
          projectId,
          token: selected!.token,
          amount: amountRaw,
          beneficiary,
          tiers,
          ...(slippageBps !== undefined ? { slippageBps: BigInt(slippageBps) } : {}),
        });
        return {
          ...p.preview,
          metadata: p.metadata,
          minReturned: p.minReturnedTokens,
          minimumBasis: p.minimumBasis,
          quoteFailed: !!p.quoteFailed,
          terminal: resolved.address,
          routeType: resolved.isRouter ? "swap" : "multi",
        } as const;
      }
      const route = await resolveBestV6PayRoute({
        attachedTerminals: surface?.terminals,
        client,
        chainId,
        projectId,
        token: selected!.token,
        amount: amountRaw,
        beneficiary,
        ...(slippageBps !== undefined ? { slippageBps: BigInt(slippageBps) } : {}),
        ...(address ? { simulateFrom: address } : {}),
      });
      if (!route) throw new Error("No pay route with a live quote");
      return {
        ...route.preview,
        beneficiaryTokenCount: route.simulatedTokenCount ?? route.preview.beneficiaryTokenCount,
        metadata: route.metadata,
        minReturned: route.minReturnedTokens,
        minimumBasis: route.minimumBasis,
        quoteFailed: !!route.quoteFailed,
        terminal: route.address,
        routeType: route.type,
      } as const;
    },
  });

  // A VERIFIED zero preview may submit (zero-issuance pay is legitimate); an
  // unavailable preview blocks — never send blind.
  const previewReady =
    mode !== "pay" || (!!preview && !previewError && !previewLoading && !previewIsPrevious);

  // ---- Wallet balance ----
  const balanceToken = useMemo<Token[]>(
    () =>
      tokens.map((token) => ({
        address: token.token,
        symbol: token.symbol,
        decimals: token.decimals,
        isNative: isNativePayToken(token.token),
      })),
    [tokens],
  );
  const { balances, isLoading: balancesLoading } = useTokenBalances(balanceToken, chainId);
  // Undefined while unread or when the read failed: never a zero balance.
  const walletBalance = selected ? balances.get(selected.token) : undefined;
  const insufficientBalance =
    isConnected &&
    !!selected &&
    walletBalance !== undefined &&
    amountRaw > 0n &&
    amountRaw > walletBalance;

  const requestSignIn = useRequestSignIn();

  // Add-to-balance has no on-chain minimum-output field, so a router swap
  // can't be bounded — refuse it; only direct tokens top up.
  const addBalanceViaRouter = mode === "addbalance" && !!selected?.viaRouter;

  // ---- Confirm + send flow ----
  const [flow, dispatch] = useReducer(payFlow, PAY_FLOW_START);
  const confirmOpen = flow.open;
  const confirmMounted = useOpenedOnce(confirmOpen);
  const {
    phase,
    prepared,
    error: txError,
    retrySlippageBps,
    revertedOnchain,
    txHash,
    confirmed,
  } = payFlowView(flow);
  // Receipt presentation can finish reading the token while a confirmed payment is already visible.
  // Its verification runs on the paid chain and block and never holds up payment or review.
  const receiptScope = prepared?.receipt?.scope;
  const paidBlock = confirmed?.receipt?.blockNumber;
  const receiptClient = usePublicClient({ chainId: receiptScope?.chainId ?? chainId });
  const { data: receiptProjectToken } = useQuery({
    queryKey: [
      "confirmedPayProjectToken",
      receiptScope?.chainId,
      receiptScope?.projectId.toString(),
      paidBlock?.toString(),
    ],
    enabled:
      confirmOpen &&
      !!confirmed?.matches &&
      !!receiptClient &&
      !!receiptScope &&
      paidBlock !== undefined,
    queryFn: () =>
      readProjectErc20(
        receiptClient as PublicClient,
        receiptScope!.chainId,
        receiptScope!.projectId,
        paidBlock,
      ).then((value) => value ?? null),
    staleTime: Infinity,
  });
  /** The Safe proposal awaited is the token approval, not the payment itself. */
  const proposedApproval = flow.phase === "safe-proposed" && flow.approval;

  const busy =
    phase === "safe-proposed" ||
    (confirmOpen &&
      (phase === "authorizing" ||
        phase === "approving-token" ||
        phase === "simulating" ||
        phase === "signing" ||
        phase === "pending"));

  const quoteSettled = !!preview && !previewIsPrevious && !previewError && !previewLoading;
  const shopRouteReady =
    !!selected &&
    !selected.viaRouter &&
    !!selectedShopRoute?.supported &&
    !!selectedShopRoute.pricePerUnit &&
    !shopRoutesError &&
    !shopRoutesLoading;
  const directOfferQuote = quoteSettled && !preview.quoteFailed && preview.routeType === "multi";
  const exactCheckoutValue =
    shop?.preventOverspending && selectedShopRoute?.pricePerUnit && knownCredits !== undefined
      ? shopValueOfPayment(amountRaw, shop.pricingDecimals, selectedShopRoute.pricePerUnit) +
        knownCredits
      : null;
  const shopBudgetReady =
    mode === "pay" &&
    !!shop?.suggestionsEnabled &&
    !shopError &&
    pairVerified &&
    surface?.pausePay === false &&
    !surfaceError &&
    !notStarted &&
    !viewAs &&
    shopRouteReady &&
    !shopCreditsLoading &&
    !amountTooPrecise &&
    amount === debouncedAmount &&
    !confirmOpen &&
    !busy;
  const canSuggest =
    shopBudgetReady &&
    (cart.items.length === 0
      ? directOfferQuote
      : // Keep the rest while the cart is quoted. An exact-payment shop can reject a
        // partial cart until the payer adds what the rest of the amount covers.
        keepTypedAmount &&
        budgetHook.toLowerCase() === shop.hook.toLowerCase() &&
        cart.items.length === chainCartItems.length &&
        !(quoteSettled && preview.routeType !== "multi") &&
        (directOfferQuote ||
          ((previewLoading || previewIsPrevious) && !previewError) ||
          (exactCheckoutValue !== null && exactCheckoutValue > cartTotal)));
  const shopBudget = useMemo(
    () =>
      shopBudgetReady && shop
        ? {
            tiers: shop.tiers,
            held: chainCartItems,
            amount: amountRaw,
            pricingDecimals: shop.pricingDecimals,
            pricePerUnit: selectedShopRoute?.pricePerUnit,
            preventOverspending: shop.preventOverspending,
            credits: knownCredits,
          }
        : null,
    [shopBudgetReady, shop, amountRaw, selectedShopRoute, knownCredits, chainCartItems],
  );
  // Retain the current items first. Only the remaining budget can fund suggested items.
  const suggestion = useMemo(
    () => (canSuggest && shopBudget ? suggestShopCart(shopBudget) : null),
    [canSuggest, shopBudget],
  );

  // If inventory or pricing moves after acceptance, let the payer change the cart or amount.
  // Keep the amount they offered; automatically charging more would be a different payment.
  const cartBudgetProblem = (() => {
    if (
      !keepTypedAmount ||
      !cart.items.some(
        (item) =>
          item.chainId === Number(chainId) && item.hook.toLowerCase() === budgetHook.toLowerCase(),
      )
    )
      return null;
    if (
      !shop?.suggestionsEnabled ||
      shopError ||
      shop.hook.toLowerCase() !== budgetHook.toLowerCase() ||
      !shopRouteReady ||
      !selectedShopRoute?.pricePerUnit ||
      knownCredits === undefined ||
      shop.preventOverspending == null ||
      (quoteSettled && (preview.routeType !== "multi" || preview.quoteFailed))
    ) {
      return "Item checkout on this route is unavailable.";
    }
    if (
      chainCartItems.some(
        (item) =>
          item.quantity >
          (shop.tiers.find((tier) => tier.id === Number(item.tierId))?.availableForPurchase ?? 0),
      )
    )
      return "Some items are no longer available in this quantity. Adjust your cart to continue.";
    if (amountRaw < cartTotalInToken)
      return "The items cost more than the payment amount. Adjust the amount or cart to continue.";
    if (exactCheckoutValue !== null && exactCheckoutValue !== cartTotal) {
      return "This shop requires an exact payment. Adjust the amount or cart to continue.";
    }
    return null;
  })();
  const additionalPayment =
    keepTypedAmount &&
    cartCount > 0 &&
    !cartBudgetProblem &&
    amount === debouncedAmount &&
    amountRaw > cartTotalInToken
      ? amountRaw - cartTotalInToken
      : 0n;

  // Shop credit the payment on screen newly earns, promised only beside its own settled direct
  // quote for the cart as it is now. The hook credits the signed-in payer as beneficiary. The
  // terminal counts an ERC-20's balance change, so only the native token or this chain's USDC by
  // address is taken to arrive as typed.
  const canShowEarnedCredits =
    !!address &&
    !insufficientBalance &&
    directOfferQuote &&
    !cartBudgetProblem &&
    canonicalTokenSymbol({ chainId, token: selected?.token }) !== null;
  const earnedCredits = useMemo(
    () => (canShowEarnedCredits && shopBudget ? earnedShopCredits(shopBudget) : 0n),
    [canShowEarnedCredits, shopBudget],
  );

  const creditOnlyCheckout = mode === "pay" && cartCount > 0 && cartAmountDue === 0n;

  // Everything a preparation is built from. If any of it changes, the reviewed
  // payment is no longer the one on screen.
  const payIdentity = [
    mode,
    pairVerified,
    chainId,
    projectId,
    selected ? payTokenKey(selected) : "",
    amountRaw,
    address ?? "",
    tiersKey,
    sentMemo,
    slippageBps ?? "",
    cartBudgetProblem ?? "",
    keepTypedAmount ? additionalPayment : "",
    // A notice that arrives or changes after the review opened is reviewed again.
    projectNotice,
  ].join("|");
  const preparationChanged =
    !!prepared &&
    (prepared.identity !== payIdentity ||
      (prepared.mode === "pay" &&
        (previewError || (quoteSettled && preview.terminal !== prepared.terminal))));

  // Set before the review dialog's effects run, so a review it opens checks this render's quote.
  useLayoutEffect(() => {
    currentPayRef.current = {
      identity: payIdentity,
      quoteTerminal: quoteSettled ? preview.terminal : null,
    };
  });

  const trackingPayment = !confirmOpen && (phase === "pending" || phase === "success");

  const openConfirm = () => {
    if (trackingPayment) {
      dispatch({ type: "show", open: true });
      return;
    }
    if (phase === "safe-proposed") return;
    if (!selected || amount !== debouncedAmount || amountTooPrecise) return;
    if (amountRaw <= 0n && !creditOnlyCheckout && !signal) return;
    if (mediaPending) return;
    if (!pairVerified || cartBudgetProblem) return;
    if (notStarted || surfaceError || addBalanceViaRouter || insufficientBalance) return;
    if (mode === "pay" && (surface?.pausePay || !previewReady)) return;
    if (signal && surface?.pausePay) return;
    if (cartCount > 0 && (shopRoutesLoading || shopCreditsLoading || !shopMatchesToken)) return;

    dispatch({ type: "open" });
  };

  // Preparing runs as an effect once the confirm is open, so the confirm is on
  // screen while the payment is prepared. The card's quote is reused unless it
  // is stale.
  useEffect(() => {
    if (!confirmOpen || phase !== "preparing") return;
    if (!address || !publicClient || !selected) return;
    let cancelled = false;
    const client = publicClient as PublicClient;
    (async () => {
      if (!pairVerified) {
        throw new Error("Couldn't confirm this chain belongs to this project. Nothing was sent.");
      }
      if (cartBudgetProblem) throw new Error(cartBudgetProblem);
      const cartRows = chainCartItems.map((item) => {
        const tier = shop?.tiers.find((t) => t.id === Number(item.tierId));
        return {
          tierId: Number(item.tierId),
          quantity: item.quantity,
          name: item.name ?? `Item #${item.tierId}`,
          imageUri: item.imageUri,
          category: tier?.category ?? 0,
          splitPercent: tier?.splitPercent ?? 0,
        };
      });

      let next: PreparedV6Pay;
      if (signal) {
        if (selected.viaRouter) throw new Error("This project accepts no token directly.");
        // Nothing moves: the terminal records a payment of 0 with the note, which mints nothing.
        const request = buildPayTx({
          chainId,
          terminal: jbV6ContractAddress[JBCoreContracts.JBMultiTerminal][chainId],
          projectId,
          token: selected.token,
          amount: 0n,
          beneficiary: address,
          minReturnedTokens: 0n,
          memo: sentMemo || undefined,
        });
        next = {
          identity: payIdentity,
          account: address,
          projectNotice,
          mode,
          chainId,
          token: selected,
          amount: 0n,
          memo: sentMemo,
          terminal: request.address,
          expectedTokens: null,
          reservedTokens: null,
          minReturned: 0n,
          minimumBasis: null,
          quoteFailed: false,
          needsApproval: false,
          tokenApprovalComplete: false,
          tokenApproval: null,
          authorization: null,
          cartRows: [],
          request: {
            address: request.address,
            abi: jbMultiTerminalAbi,
            functionName: request.functionName,
            args: request.args,
            value: request.value,
          },
          calldata: encodeFunctionData({
            abi: jbMultiTerminalAbi,
            functionName: request.functionName,
            args: request.args,
          }),
        };
      } else if (mode === "pay") {
        if (tiers && selected.viaRouter) {
          throw new Error("Item checkout requires a directly accepted token.");
        }
        // The card's live quote is the quote. Only a stale, missing, or
        // previous-amount quote is refetched here (fail closed either way).
        // A failed refetch keeps the old data, so only a successful one counts.
        const quote =
          quoteSettled && !previewIsStale
            ? preview
            : await refetchPreview().then((result) =>
                result.isSuccess && !result.isPlaceholderData ? result.data : undefined,
              );
        if (cancelled) return;
        if (!quote) {
          throw new Error("Couldn't verify what this payment returns. Nothing was sent.");
        }
        // The quote's metadata and minimum are what the terminal is paid with.
        const request = buildPayTx({
          chainId,
          terminal: quote.terminal,
          projectId,
          token: selected.token,
          amount: amountRaw,
          beneficiary: address,
          minReturnedTokens: quote.minReturned,
          memo: sentMemo || undefined,
          metadata: quote.metadata,
        });
        const terminal = request.address;
        const abi = quote.routeType === "swap" ? jbRouterTerminalRegistryAbi : jbMultiTerminalAbi;
        const authorization = await payAuthorizationOf(client, {
          chainId,
          owner: address,
          token: selected,
          entry: terminal,
          amount: amountRaw,
          isSafe: isSafeConnection(wagmiConfig),
        });
        next = {
          identity: payIdentity,
          account: address,
          projectNotice,
          mode,
          chainId,
          token: selected,
          amount: amountRaw,
          memo: sentMemo,
          terminal,
          // Frozen here: the receipt names what was paid for, whatever the card shows by then.
          receipt: payReceiptContext({
            chainId,
            projectId,
            projectName:
              pairVerified && !projectMetadata?.error ? projectMetadata?.data?.name : undefined,
            tokenSymbol: pageChainId === chainId ? projectTokenLabel : "project tokens",
            payer: address,
            beneficiary: address,
            entry: terminal,
            routed: quote.routeType === "swap",
            attachedTerminals: surface?.terminals,
            settlementTokens: surface?.tokens.filter((token) => !token.viaRouter),
            memo: sentMemo,
            shop: shopError ? null : shop,
            items: chainCartItems,
          }),
          expectedTokens: quote.beneficiaryTokenCount,
          reservedTokens: quote.reservedTokenCount,
          minReturned: quote.minReturned,
          minimumBasis: quote.minimumBasis,
          quoteFailed: quote.quoteFailed,
          needsApproval: !!authorization.tokenApproval,
          tokenApprovalComplete: false,
          ...authorization,
          cartRows,
          ...(shopCreditApplied > 0n ? { shopCreditApplied } : {}),
          ...(keepTypedAmount && cartCount > 0 ? { additionalPayment } : {}),
          request: {
            address: request.address,
            abi,
            functionName: request.functionName,
            args: request.args,
            value: request.value,
          },
          calldata: encodeFunctionData({
            abi,
            functionName: request.functionName,
            args: request.args,
          }),
        };
      } else {
        if (selected.viaRouter) {
          throw new Error("Add to balance only supports tokens the project accepts directly.");
        }
        const terminal = jbV6ContractAddress[JBCoreContracts.JBMultiTerminal][chainId];
        const args = [projectId, selected.token, amountRaw, false, sentMemo, "0x"] as const;
        const value = isNativePayToken(selected.token) ? amountRaw : 0n;
        const authorization = await payAuthorizationOf(client, {
          chainId,
          owner: address,
          token: selected,
          entry: terminal,
          amount: amountRaw,
          isSafe: isSafeConnection(wagmiConfig),
        });
        next = {
          identity: payIdentity,
          account: address,
          projectNotice,
          mode,
          chainId,
          token: selected,
          amount: amountRaw,
          memo: sentMemo,
          terminal,
          expectedTokens: null,
          reservedTokens: null,
          minReturned: 0n,
          minimumBasis: null,
          quoteFailed: false,
          needsApproval: !!authorization.tokenApproval,
          tokenApprovalComplete: false,
          ...authorization,
          cartRows: [],
          request: {
            address: terminal,
            abi: jbMultiTerminalAbi,
            functionName: "addToBalanceOf",
            args,
            value,
          },
          calldata: encodeFunctionData({
            abi: jbMultiTerminalAbi,
            functionName: "addToBalanceOf",
            args,
          }),
        };
      }
      if (cancelled) return;
      dispatch({ type: "prepared", prepared: next });
    })().catch((err) => {
      if (cancelled) return;
      dispatch({
        type: "failed",
        error: formatWalletError(err, "Couldn't prepare the transaction. Please try again."),
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    confirmOpen,
    phase,
    address,
    publicClient,
    chainId,
    selected,
    amountRaw,
    tiers,
    mode,
    cartBudgetProblem,
  ]);

  // A changed input or route rebuilds the payment for review again.
  useEffect(() => {
    if (!confirmOpen || phase !== "ready" || !prepared || !preparationChanged) return;
    dispatch({
      type: "prepare",
      notice:
        prepared.account.toLowerCase() !== address?.toLowerCase()
          ? ACCOUNT_CHANGED
          : PAYMENT_CHANGED,
    });
  }, [confirmOpen, phase, prepared, preparationChanged, address]);

  /** Prepare the payment again with the tolerance the payer chose, and review it from the start. */
  const reviewWithSlippage = (bps: number) => {
    setPayerSlippage({ bps, payment: paymentInputs });
    dispatch({ type: "prepare" });
  };

  const confirmingRef = useRef(false);

  const confirm = async () => {
    if (!publicClient || !address || confirmingRef.current) return;
    if (retrySlippageBps !== null) {
      reviewWithSlippage(retrySlippageBps);
      return;
    }
    if (revertedOnchain) {
      // A fresh quote, reviewed and simulated at the latest block; only that simulation's
      // failure is a reason.
      void refetchPreview();
      dispatch({ type: "prepare" });
      return;
    }
    if (!prepared) {
      // Preparing failed — retry with a fresh quote.
      dispatch({ type: "prepare" });
      return;
    }
    if (prepared.account.toLowerCase() !== address.toLowerCase()) {
      // The plan pays its tokens to the account it was built for. Build it
      // again for this one, and let the payer review that before it sends.
      dispatch({ type: "prepare", notice: ACCOUNT_CHANGED });
      return;
    }
    confirmingRef.current = true;
    const assertActiveShopHook = async () => {
      const expectedHook =
        prepared.cartRows.length > 0 ? prepared.receipt?.scope?.shopHook : undefined;
      if (!expectedHook) return;
      let activeHook: Address | null;
      try {
        activeHook =
          (
            await resolveProject721Hook(publicClient as PublicClient, {
              chainId: prepared.chainId,
              projectId: BigInt(projectId),
              isRevnet: true,
            })
          )?.hook ?? null;
      } catch (cause) {
        throw new ReviewRefusal("Couldn't confirm NFT purchases are still available. Try again.", {
          cause,
        });
      }
      if (!activeHook || activeHook.toLowerCase() !== expectedHook.toLowerCase()) {
        throw new ReviewRefusal("NFT purchases changed for this project. Review your cart again.");
      }
    };
    // Held by the project and beneficiary alone: one payment to a project at a time, whatever
    // the cart, token, route, amount or memo.
    const intent = payIntent({
      chainId: prepared.chainId,
      project: projectId,
      beneficiary: prepared.account,
    });
    const approval =
      prepared.tokenApproval && !prepared.tokenApprovalComplete ? prepared.tokenApproval : null;
    try {
      requireCurrent(prepared, currentPayRef.current);
      let request = prepared.request;
      if (prepared.authorization) {
        // The free signature comes first: declining it sends nothing and leaves no approval behind.
        dispatch({ type: "send", phase: "authorizing" });
        let signed: SignedPermit2PayAuthorization;
        try {
          await assertActiveShopHook();
          const plan = await planErc20PayAuthorization(publicClient as PublicClient, {
            chainId: prepared.chainId,
            owner: prepared.account,
            token: prepared.token.token,
            entry: prepared.request.address,
            amount: prepared.amount,
            isSafe: isSafeConnection(wagmiConfig),
          });
          // The wallet or its approvals changed since the review was built: build it again.
          if (plan.kind !== "permit2" || plan.needsTokenApproval !== !!approval) {
            dispatch({ type: "prepare", notice: PAYMENT_CHANGED });
            return;
          }
          const kept = signedAuthorization.current;
          signed = permit2PayAuthorizationReusable(kept, plan.authorization, prepared.account)
            ? kept
            : {
                owner: prepared.account,
                authorization: plan.authorization,
                signature: await signPayAuthorization(
                  wagmiConfig,
                  plan.authorization,
                  prepared.account,
                ),
              };
          signedAuthorization.current = signed;
        } catch (err) {
          dispatch({ type: "failed", error: formatWalletError(err) });
          return;
        }
        requireCurrent(prepared, currentPayRef.current);
        // The payment carries the signed allowance in its metadata, its last argument.
        const args = [...prepared.request.args];
        args[args.length - 1] = addPermit2PayMetadata({
          metadata: args.at(-1) as Hex | undefined,
          ...signed,
        });
        request = { ...prepared.request, args };
      }
      // In flight from here: the confirm holds, and a changed payment is caught by the write gate.
      dispatch({ type: "send", phase: approval ? "approving-token" : "simulating" });
      // The review's rows load with the confirm that called this, never with the card.
      const { payContext } = await loadPayConfirm();
      let paymentSubmitted = false;
      sentPayment.current = null;
      const result = await pay.run({
        account: prepared.account,
        title: "Review the payment",
        confirmLabel: "Agree & send",
        context: payContext(prepared, projectTokenLabel),
        calls: [
          ...(approval
            ? [
                reviewedCall(
                  { chainId: prepared.chainId, ...approval.request },
                  // Core holds a Safe batch under its first call's key: the whole batch is the
                  // payment, held by the payment's own key, so paying again another way waits on it.
                  isSafeConnection(wagmiConfig)
                    ? { intent, legacyIntents: legacyIntents.pay(projectId, prepared.account) }
                    : {
                        intent: approvalIntent(intent, {
                          step: "erc20",
                          token: prepared.token.token,
                          spender: approval.request.args[0] as Address,
                        }),
                      },
                ),
              ]
            : []),
          reviewedCall(
            {
              chainId: prepared.chainId,
              ...request,
              args: request.args as readonly unknown[],
            },
            {
              intent,
              legacyIntents: legacyIntents.pay(projectId, prepared.account),
              dependsOnPrior: !!approval,
            },
          ),
        ],
        scope: approval ? intent : undefined,
        // A Safe takes the approval and the payment as one proposal, signed once and run together.
        batch: true,
        // Sent only while it is still the payment on screen.
        assertWriteState: () => requireCurrent(prepared, currentPayRef.current),
        beforeWallet: async (_call, step) => {
          await assertActiveShopHook();
          // The payment step opens only after the approval's receipt succeeded.
          if (approval && step === 1) dispatch({ type: "approved" });
          dispatch({ type: "send", phase: approval && step === 0 ? "approving-token" : "signing" });
          await nextUiPaint();
        },
        onSubmitted: (_call, step, hash, sent) => {
          if (approval && step === 0) return;
          // A Safe batch submits every step at once; a lone approval proposal never reaches the payment.
          paymentSubmitted = true;
          // An adopted send is an earlier one's; a Safe's hash is its proposal, not a transaction.
          if (!sent.adopted)
            sentPayment.current = { identity: prepared.identity, hash: sent.safe ? null : hash };
          if (!sent.safe) dispatch({ type: "submitted", hash });
        },
      });
      if (!result) {
        // Closing the review closes the payment; the card keeps its inputs.
        dispatch({ type: "closed" });
        return;
      }
      if (result.status === "proposed") {
        dispatch({
          type: "proposed",
          hash: result.safeTxHash,
          approval: !!approval && result.step === 0 && !paymentSubmitted,
        });
        return;
      }
      if (result.status === "done") {
        // The last step is the payment: its executed receipt is what the confirmation reads.
        const finalHash = result.hashes.at(-1);
        const paymentReceipt = finalHash
          ? result.receipts.find((receipt) => receipt.transactionHash === finalHash)
          : undefined;
        dispatch(confirmedPay(prepared, paymentReceipt, sentPayment.current));
        sentPayment.current = null;
        return;
      }
      const { failure } = result;
      if (failure instanceof PaymentChangedError) throw failure;
      if (revertedStep(failure) === (approval ? 1 : 0)) {
        // A receipt carries no reason, and replaying it can't establish one.
        dispatch({ type: "failed", error: PAYMENT_REVERTED, recovery: { kind: "reverted" } });
        return;
      }
      // The revert's own reason, when known, and a looser minimum when that is the fix.
      const decoded = decodePayFailure(failure);
      // Only a priced buyback can benefit from a wider market tolerance.
      // The tolerance is the failed attempt's, never a loosened one not yet sent.
      const retry =
        prepared.mode === "pay" && prepared.minimumBasis === "buyback" && !prepared.quoteFailed
          ? payRetrySlippageBps(
              decoded,
              slippageBps === undefined ? PAY_DEFAULT_SLIPPAGE_BPS : BigInt(slippageBps),
            )
          : null;
      dispatch({
        type: "failed",
        error: decoded?.message ?? failedLine(result),
        recovery: retry === null ? null : { kind: "slippage", bps: Number(retry) },
      });
    } catch (err) {
      if (err instanceof ReviewRefusal) {
        dispatch({ type: "failed", error: err.message });
        return;
      }
      if (!(err instanceof PaymentChangedError)) throw err;
      // Stop before the wallet and rebuild what is on screen for review.
      dispatch({ type: "prepare", notice: PAYMENT_CHANGED });
    } finally {
      confirmingRef.current = false;
    }
  };

  // A confirmation can outlive the cart, selected chain, or amount that was on screen at send.
  const clearPaidInputs = useCallback(
    (paid: PreparedV6Pay | null, matches: boolean) => {
      if (
        !matches ||
        !paid ||
        paid.identity !== currentPayRef.current.identity ||
        amount !== debouncedAmount
      )
        return;
      const rows = paid.cartRows;
      if (
        chainCartItems.length !== rows.length ||
        !chainCartItems.every(
          (item, index) =>
            item.tierId === BigInt(rows[index].tierId) &&
            item.quantity === rows[index].quantity &&
            (!paid.receipt?.scope?.shopHook ||
              item.hook.toLowerCase() === paid.receipt.scope.shopHook.toLowerCase()),
        )
      )
        return;
      setPayerSlippage(null);
      setAmount("");
      setDebouncedAmount("");
      setMemo("");
      setMedia(null);
      if (paid.mode === "pay")
        for (const item of chainCartItems) cart.remove(item.tierId, item.chainId);
    },
    [amount, debouncedAmount, chainCartItems, cart],
  );

  const resetAfterSuccess = () => {
    if (flow.phase === "success") clearPaidInputs(flow.prepared, flow.matches);
    dispatch({ type: "reset" });
  };

  useEffect(() => {
    if (phase !== "safe-proposed") return;
    if ((pay.status === "done" || pay.settledStep === 0) && proposedApproval) {
      // The Safe ran the approval: the payment is still to send, from a fresh review.
      dispatch({ type: "prepare", notice: SAFE_APPROVAL_DONE });
    } else if (pay.status === "done" && prepared) {
      // The followed proposal ran: the receipt is its execution's, never the proposal's hash.
      const sent = sentPayment.current;
      const done = confirmedPay(prepared, pay.receipt, sent ? { ...sent, hash: null } : null);
      sentPayment.current = null;
      dispatch(done);
      clearPaidInputs(prepared, done.matches);
    } else if (pay.error) {
      dispatch({ type: "failed", error: pay.error });
    } else if (pay.held?.exit) {
      // Its result can't be confirmed: the payment is no longer awaiting the Safe here.
      dispatch({ type: "failed", error: heldLineOf(pay.held) ?? null });
    }
  }, [
    clearPaidInputs,
    phase,
    proposedApproval,
    prepared,
    pay.error,
    pay.held,
    pay.receipt,
    pay.status,
    pay.settledStep,
  ]);

  // The card's chain picker. The token selection re-maps to the same token on
  // the new chain via the key-remap effect; an open confirm re-prepares from a
  // fresh quote.
  const switchChain = (value: string) => {
    if (busy) return;
    const next = chainOptions.find((s) => Number(s.peerChainId) === Number(value));
    if (!next) return;
    setDroppedToken(null);
    setSelectedSucker(next);
    if (confirmOpen) dispatch({ type: "prepare" });
  };

  // A signal costs only gas, so it goes where gas is cheapest: Arbitrum, else another L2 the project is on.
  const supportWithoutPaying = () => {
    setMode("signal");
    const l2 = SIGNAL_CHAIN_ORDER.find((cid) =>
      chainOptions.some((s) => Number(s.peerChainId) === cid),
    );
    if (
      l2 &&
      l2 !== chainId &&
      (l2 === 42161 || l2 === 421614 || !SIGNAL_CHAIN_ORDER.includes(chainId))
    )
      switchChain(String(l2));
  };
  // Under 0.1 of the payment token: offer the free way to show support.
  const lowBalance =
    mode === "pay" &&
    isConnected &&
    !!selected &&
    walletBalance !== undefined &&
    walletBalance < 10n ** BigInt(selected.decimals) / 10n;

  // Signed out, this button signs in, so the checks that describe a payment
  // do not apply to it yet — gating on them would leave a disabled button
  // with nothing explaining why.
  const payDisabled =
    busy ||
    // The payment notice is in the full metadata file: no review opens before it is read.
    fullMetadataLoading ||
    notStarted ||
    surfaceError ||
    (isConnected && !pairVerified) ||
    (isConnected &&
      (!selected ||
        amount !== debouncedAmount ||
        amountTooPrecise ||
        !!cartBudgetProblem ||
        addBalanceViaRouter ||
        insufficientBalance ||
        (surface?.pausePay === true && mode !== "addbalance") ||
        mediaPending ||
        (cartCount > 0 && (shopRoutesLoading || shopCreditsLoading || !shopMatchesToken)) ||
        (amountRaw <= 0n && !creditOnlyCheckout && !signal) ||
        (mode === "pay" && !previewReady)));

  // The confirm discloses a failed quote itself; the card's line is for a payment not yet sent
  // that nothing else already blocks.
  const showQuoteFailed =
    mode === "pay" &&
    (amountRaw > 0n || cartCount > 0) &&
    !previewError &&
    !!preview?.quoteFailed &&
    // Only the quote for what is typed now: not the last amount's, nor one still being debounced.
    amount === debouncedAmount &&
    !previewIsPrevious &&
    !confirmOpen &&
    !busy &&
    !notStarted &&
    !surfaceError &&
    !surface?.pausePay &&
    !insufficientBalance;

  const earnedCreditAmount =
    earnedCredits > 0n && shop
      ? `${formatUnits(earnedCredits, shop.pricingDecimals)} ${shop.pricingSymbol}`
      : null;
  const receiptCredit = suggestion ? null : earnedCreditAmount;
  const showPayReceipt =
    mode === "pay" &&
    (cartCount > 0 ||
      !!receiptCredit ||
      (amountRaw > 0n &&
        !previewError &&
        (previewLoading || (!!preview && preview.beneficiaryTokenCount > 0n))));
  // What the receipt reads, and whether it still answers what is typed.
  const receipt =
    amount === debouncedAmount && !previewIsPrevious && !previewError ? preview : undefined;
  const receiptPending = amount !== debouncedAmount || previewLoading || previewIsPrevious;
  const receiptPendingClass = receiptPending ? "opacity-40" : "";
  // A cart edit changes only the items the hook mints, which can still change the tokens returned.
  // The last direct quote for this same payment stays on screen as a labelled estimate until the
  // new one arrives. It never enables Pay, and no review or minimum is built from it.
  const previousEstimate =
    amount === debouncedAmount &&
    previewIsPrevious &&
    !previewError &&
    !shopError &&
    !surfaceError &&
    !!shop?.suggestionsEnabled &&
    !!preview &&
    preview.beneficiaryTokenCount > 0n
      ? preview
      : undefined;
  const receiptShown = receipt ?? previousEstimate;
  const showsTokenReturn = receiptShown && receiptShown.beneficiaryTokenCount > 0n;

  return (
    <div>
      <div className="w-full">
        <div className="relative w-full border border-b-0 border-melon-600">
          {cart.previewSlot && shop?.tiers.length
            ? createPortal(
                <V6PayShopStrip
                  shop={shop}
                  chainId={chainId}
                  projectId={projectId}
                  pricingSymbol={shopPricingSymbol}
                  busy={busy}
                  onSelect={() => {
                    if (mode !== "addbalance") return;
                    setTypedBudget(null);
                    setMode("pay");
                    setAmount("");
                    setDebouncedAmount("");
                  }}
                />,
                cart.previewSlot,
              )
            : null}
          {mode === "pay" && cartCount > 0 && shop?.tiers.length ? (
            <div className="w-full bg-zinc-100 px-4 pt-3 empty:hidden">
              {shopRoutesLoading ? (
                <div
                  className="mb-2 flex items-center gap-2"
                  role="status"
                  aria-label="Loading checkout currencies"
                >
                  <Skeleton className="h-3 w-36" />
                </div>
              ) : supportedShopTokenIndexes.length === 0 ? (
                <p className="mb-2 text-xs text-red-700">
                  {shopRouteCheckFailed
                    ? "Couldn't read the prices needed to pay for these items. Try again in a moment."
                    : "None of the accepted payment tokens has a verified price for these items."}
                </p>
              ) : !shopMatchesToken ? (
                <p className="mb-2 text-xs text-zinc-500">
                  Switching to a supported checkout currency…
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex justify-center items-center flex-col [&>*:last-child]:border-b-0">
            {/* Pay block: mode dropdown in the label spot, big amount input, token selector at right */}
            <div
              className={`grid w-full grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_auto] content-center bg-zinc-100 px-4 ${
                showPayReceipt ? "border-b border-melon-200" : ""
              }`}
            >
              <div className="col-start-1 row-start-1 flex items-center gap-1.5 self-start whitespace-nowrap">
                <TextSelect
                  value={mode}
                  onChange={(v) => setMode(v as V6PayMode)}
                  disabled={busy}
                  ariaLabel="Payment mode"
                  className="relative inline-flex items-center gap-1"
                  labelClassName="text-md text-black-700"
                  options={[
                    { value: "pay", label: "Pay" },
                    {
                      value: "addbalance",
                      label: "Add to balance",
                      selectedLabel: "Add",
                    },
                    { value: "signal", label: "Signal" },
                  ]}
                />
                <span className="text-md text-zinc-500">on</span>
                {chainOptions.length > 1 ? (
                  <TextSelect
                    value={String(chainId)}
                    onChange={switchChain}
                    disabled={busy}
                    ariaLabel="Chain"
                    className="relative inline-flex shrink-0 items-center gap-1"
                    labelClassName="text-md text-black-700"
                    options={chainOptions.map((option) => ({
                      value: String(option.peerChainId),
                      label: payChainName(option.peerChainId),
                    }))}
                  />
                ) : (
                  <span className="shrink-0 whitespace-nowrap text-md text-black-700">
                    {payChainName(chainId)}
                  </span>
                )}
              </div>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (mode === "pay") setTypedBudget({ route: cartRoute, hook: budgetHook });
                }}
                disabled={busy || tokenIndex === -1}
                placeholder="0.00"
                aria-label="Amount"
                hidden={signal}
                className="col-start-1 row-start-2 min-h-11 border-0 bg-transparent pl-0 pr-3 pt-1 pb-0 text-zinc-900 text-2xl w-full placeholder:text-zinc-400 focus:ring-0 focus:outline-none sm:leading-6 disabled:opacity-60"
              />
              {signal ? (
                <p className="col-span-2 col-start-1 row-start-2 pb-2 pt-1 text-sm text-zinc-600">
                  Show your support without paying in.
                </p>
              ) : tokens.length > 1 || (tokens.length === 1 && tokenIndex === -1) ? (
                // Valued by INDEX, not address — a token can appear direct and
                // via-router, so the option stays in lock-step with the selection.
                <TextSelect
                  value={String(Math.min(tokenIndex, tokens.length - 1))}
                  onChange={(value) => {
                    setDroppedToken(null);
                    const i = Number(value);
                    setTokenIndex(i);
                    const picked = tokens[i];
                    if (picked) lastTokenRef.current = { ...picked, chainId: Number(chainId) };
                    setTokenTouched(true);
                  }}
                  disabled={busy}
                  ariaLabel="Payment token"
                  className="relative col-start-2 row-start-2 inline-flex shrink-0 justify-self-end self-center items-center gap-1"
                  labelClassName="text-right select-none text-lg text-zinc-900"
                  options={[
                    ...(tokenIndex === -1
                      ? [{ value: "-1", label: "Choose token", disabled: true }]
                      : []),
                    ...tokens.map((t, i) => ({
                      value: String(i),
                      label: tokenLabels[i],
                      disabled: cartCount > 0 && !shopRoutes?.[payTokenKey(t)]?.supported,
                    })),
                  ]}
                />
              ) : (
                <span className="col-start-2 row-start-2 justify-self-end self-center text-right select-none text-lg">
                  {selected?.symbol ?? nativeSymbol}
                </span>
              )}
              {/* Sits under the token it describes. Already computed for the
                  insufficient-funds notice; showing it is what makes that
                  notice predictable rather than a surprise at submit time. */}
              {lowBalance ? (
                <p className="col-start-1 row-start-3 -mt-0.5 pb-1.5 text-xs text-zinc-500">
                  or,{" "}
                  <button
                    type="button"
                    onClick={supportWithoutPaying}
                    className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-900"
                  >
                    support
                  </button>{" "}
                  without paying
                </p>
              ) : null}
              {/* The balance line holds its height before the wallet reads, so the card never jumps. */}
              {signal ? null : (
                <div className="col-start-2 row-start-3 -mt-0.5 flex flex-col items-end justify-self-end pb-1.5 pr-[18px]">
                  {selected && isConnected && (walletBalance !== undefined || !balancesLoading) ? (
                    <span className="whitespace-nowrap text-xs text-zinc-600">
                      {walletBalance === undefined
                        ? "Balance unavailable"
                        : `Balance: ${formatPayAmount(walletBalance, selected.decimals)}`}
                    </span>
                  ) : (
                    <span aria-hidden className="invisible whitespace-nowrap text-xs">
                      Balance
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Receipt — hidden while idle; item checkouts expand into a detailed cart. */}
            {showPayReceipt ? (
              <div className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2.5">
                <p className="text-sm text-zinc-500">
                  {previousEstimate
                    ? "Previous estimate, updating"
                    : payReturnLabel(
                        receipt,
                        receipt?.beneficiaryTokenCount ??
                          (cartCount > 0 || receiptCredit ? 0n : undefined),
                      )}
                </p>
                {showsTokenReturn ? (
                  <p
                    title={`${formatUnits(receiptShown.minReturned, 18)} ${projectTokenLabel}`}
                    aria-live="polite"
                    aria-busy={receiptPending}
                    className={`text-xl font-semibold text-zinc-900 transition-opacity ${receiptPendingClass}`}
                  >
                    {formatPayMinimum(receiptShown.minReturned)} {projectTokenLabel}
                  </p>
                ) : amountRaw > 0n && receiptPending ? (
                  <Skeleton
                    className="mt-1 h-5 w-24"
                    role="status"
                    aria-label="Calculating token return"
                  />
                ) : null}
                {cartCount > 0 && shop ? (
                  <div className="mt-2 text-sm">
                    {showsTokenReturn ? <p className="mb-2 text-xs text-zinc-500">and</p> : null}
                    <div className="space-y-3">
                      {chainCartItems.map((item) => {
                        const tier = shop.tiers.find(
                          (candidate) => candidate.id === Number(item.tierId),
                        );
                        const canIncrement =
                          !tier || tier.unlimited || item.quantity < tier.remaining;
                        const itemName = item.name ?? `Item #${item.tierId}`;

                        return (
                          <div key={item.tierId.toString()} className="flex items-center gap-3">
                            <ShopItemLink
                              chainId={item.chainId}
                              tierId={Number(item.tierId)}
                              hook={item.hook}
                              aria-label={`View ${itemName}`}
                              className={`${PAY_ITEM_ART_FRAME} bg-zinc-100 text-xs text-zinc-500`}
                            >
                              <ImageWithFallback
                                src={item.imageUri}
                                alt=""
                                className="h-full w-full object-contain"
                                fallback={<span>#{item.tierId.toString()}</span>}
                              />
                            </ShopItemLink>
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-zinc-900">
                                <ShopItemLink
                                  chainId={item.chainId}
                                  tierId={Number(item.tierId)}
                                  hook={item.hook}
                                  className="hover:underline"
                                >
                                  {itemName}
                                </ShopItemLink>
                              </p>
                              {tier && !shopError ? (
                                <ShopUnitPrice
                                  price={effectiveTierPrice(tier.price, tier.discountPercent)}
                                  quantity={item.quantity}
                                  shop={shop}
                                />
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  cart.setQuantity(item.tierId, item.chainId, item.quantity - 1)
                                }
                                disabled={busy}
                                aria-label={`Remove one ${itemName}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-300 text-zinc-700 transition-colors hover:border-teal-500 hover:text-teal-700 disabled:opacity-40"
                              >
                                −
                              </button>
                              <span className="min-w-4 text-center tabular-nums">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  cart.setQuantity(item.tierId, item.chainId, item.quantity + 1)
                                }
                                disabled={busy || !canIncrement}
                                aria-label={`Add one ${itemName}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-300 text-zinc-700 transition-colors hover:border-teal-500 hover:text-teal-700 disabled:opacity-40"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-3 space-y-1.5 pt-3">
                      <div className="flex justify-between gap-3">
                        <span className="text-zinc-600">
                          {cartCount} item{cartCount === 1 ? "" : "s"}
                        </span>
                        <span className="tabular-nums text-zinc-900">
                          {formatPayAmount(cartTotal, shop.pricingDecimals)} {shopPricingSymbol}
                        </span>
                      </div>
                      {!shopCreditsLoading && shopCreditApplied > 0n ? (
                        <div className="flex justify-between gap-3 text-teal-700">
                          <span>Shop credit applied</span>
                          <span className="tabular-nums">
                            −{formatPayAmount(shopCreditApplied, shop.pricingDecimals)}{" "}
                            {shopPricingSymbol}
                          </span>
                        </div>
                      ) : !shopCreditsLoading && shopCredits > 0n ? (
                        <div className="flex justify-between gap-3 text-zinc-500">
                          <span>Shop credit available</span>
                          <span className="tabular-nums">
                            {formatPayAmount(shopCredits, shop.pricingDecimals)} {shopPricingSymbol}
                          </span>
                        </div>
                      ) : null}
                      {!shopCreditsLoading && shopCredits > 0n && restrictedCartTotal > 0n ? (
                        <div className="flex justify-between gap-3 text-zinc-500">
                          <span>
                            {restrictedCartTotal === cartTotal
                              ? "These items require fresh payment"
                              : "Some items require fresh payment"}
                          </span>
                          <span className="tabular-nums">
                            {formatPayAmount(restrictedCartTotal, shop.pricingDecimals)}{" "}
                            {shopPricingSymbol}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {receiptCredit ? (
                  <p
                    className={`wrap-anywhere text-zinc-900 ${
                      receipt?.beneficiaryTokenCount ? "text-sm" : "text-xl font-semibold"
                    }`}
                  >
                    {receiptCredit} of shop credits
                  </p>
                ) : null}
              </div>
            ) : mode === "addbalance" ? (
              <p className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-xs text-zinc-600">
                Adds to the project balance. You get no {projectTokenLabel}.
              </p>
            ) : null}

            {suggestion && shop && selected ? (
              <ShopCartOffer
                shop={shop}
                chainId={chainId}
                items={suggestion}
                earnedCreditAmount={earnedCreditAmount}
                onAdd={(item) => {
                  setTypedBudget({ route: cartRoute, hook: shop.hook });
                  cart.add(item, "at-least");
                }}
              />
            ) : null}

            {cartBudgetProblem ? (
              <p role="status" className="w-full bg-zinc-100 px-4 py-2 text-xs text-red-700">
                {cartBudgetProblem}
              </p>
            ) : null}

            {mode === "pay" &&
            previewFailure instanceof PaySwapQuoteFailedError &&
            (amountRaw > 0n || cartCount > 0) ? (
              <p className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-xs text-zinc-600">
                {retriedQuote === previewFailure ? (
                  <span role="status">Refreshing…</span>
                ) : (
                  <>
                    {PAY_SWAP_QUOTE_FAILED_MESSAGE}{" "}
                    <button
                      type="button"
                      onClick={() => {
                        const retried = previewFailure;
                        setRetriedQuote(retried);
                        void refetchPreview().finally(() =>
                          setRetriedQuote((current: unknown) =>
                            current === retried ? null : current,
                          ),
                        );
                      }}
                      className="font-medium underline underline-offset-2"
                    >
                      Try again
                    </button>
                  </>
                )}
              </p>
            ) : mode === "pay" && previewError && (amountRaw > 0n || cartCount > 0) ? (
              <p className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-xs text-red-700">
                Couldn&apos;t check what you will receive. Try again once the preview loads.
              </p>
            ) : null}

            {showQuoteFailed ? (
              <p className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-xs text-zinc-600">
                {retriedQuote === preview ? (
                  <span role="status">Refreshing…</span>
                ) : (
                  <>
                    {PAY_QUOTE_FAILED_MESSAGE}{" "}
                    <button
                      type="button"
                      onClick={() => {
                        const retried = preview;
                        setRetriedQuote(retried);
                        // A later retry of another amount keeps its own progress.
                        void refetchPreview().finally(() =>
                          setRetriedQuote((current: unknown) =>
                            current === retried ? null : current,
                          ),
                        );
                      }}
                      className="font-medium underline underline-offset-2"
                    >
                      Try again
                    </button>
                  </>
                )}
              </p>
            ) : null}

            {notStarted ? (
              <p className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-xs text-zinc-500">
                Starts in {formatStartCountdown(untilStart)}.
              </p>
            ) : null}
          </div>
        </div>

        {/* Memo + Pay — compact by default; the button keeps its height if the memo is resized. */}
        <div className="relative flex w-full flex-row items-start">
          <div className="relative min-w-0 flex-1">
            <textarea
              rows={1}
              value={memo}
              onChange={(e) => setMemo(e.target.value.slice(0, MEMO_MAX_LENGTH))}
              maxLength={MEMO_MAX_LENGTH}
              disabled={busy}
              placeholder="Add a note"
              className="flex min-h-14 w-full border border-melon-600 bg-white py-1.5 pl-3 pr-10 text-md ring-offset-white placeholder:text-zinc-500 focus:border-melon-600 focus:ring-0 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            />
            <MemoCount
              length={memo.length}
              className="pointer-events-none absolute bottom-1 right-5 bg-white px-1"
            />
            <input
              ref={mediaInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void pickMedia(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => mediaInput.current?.click()}
              disabled={busy || !!media}
              aria-label="Add a picture"
              title="Add a picture"
              className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center text-zinc-400 hover:text-zinc-900 disabled:opacity-40"
            >
              <Photo className="h-[18px] w-[18px]" />
            </button>
          </div>
          <div className="relative flex h-14 w-[150px] shrink-0 items-start border-y border-r border-melon-600">
            <Button
              disabled={!trackingPayment && payDisabled}
              loading={!trackingPayment && (busy || (isConnected && pairPending))}
              // Load the confirmation dialog on intent, so Pay opens it without waiting.
              onPointerEnter={() => void loadPayConfirm()}
              onFocus={() => void loadPayConfirm()}
              onClick={trackingPayment || isConnected ? openConfirm : requestSignIn}
              className="h-14 w-full bg-teal-500 text-melon-950 hover:bg-teal-600"
            >
              {trackingPayment
                ? phase === "success"
                  ? "View receipt"
                  : "Track payment"
                : notStarted
                  ? "Soon"
                  : !isConnected
                    ? "Sign in"
                    : mode === "pay"
                      ? "Pay"
                      : signal
                        ? "Signal"
                        : "Add"}
            </Button>
          </div>
        </div>
      </div>

      {media ? (
        <div className="relative mt-2 w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the picked file */}
          <img
            src={media.preview}
            alt="Picture for your note"
            className={`max-h-40 ${media.uri ? "" : "opacity-60"}`}
          />
          <button
            type="button"
            onClick={removeMedia}
            disabled={busy}
            aria-label="Remove the picture"
            className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900/70 text-sm leading-none text-white hover:bg-zinc-900"
          >
            ×
          </button>
          {media.error ? (
            <p role="alert" className="mt-1 text-xs text-red-700">
              {media.error}
            </p>
          ) : !media.uri ? (
            <p role="status" className="mt-1 text-xs text-zinc-500">
              Uploading…
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Notices */}
      {insufficientBalance && selected ? (
        <p className="mt-2 text-xs text-red-700">
          You don&apos;t have enough {selected.symbol} on {chainDisplayName(chainId)}.
        </p>
      ) : null}
      {amountTooPrecise && selected ? (
        <p className="mt-2 text-xs text-red-700" role="alert">
          {selected.symbol} has {decimals} decimal place{decimals === 1 ? "" : "s"}. Enter an amount
          it can hold.
        </p>
      ) : null}
      {pairLine ? <p className="mt-2 text-sm text-zinc-600">{pairLine}</p> : null}
      {droppedToken ? (
        <p className="mt-2 text-sm text-zinc-600" role="status">
          {droppedToken}
        </p>
      ) : null}
      {otherChainCart && mode === "pay" ? (
        <p className="mt-2 text-sm text-zinc-600" role="status">
          {otherChainCart.count} item{otherChainCart.count === 1 ? "" : "s"} in your{" "}
          {chainDisplayName(otherChainCart.chainId)} cart.{" "}
          <button
            type="button"
            className="underline disabled:opacity-50"
            disabled={busy}
            onClick={() => switchChain(String(otherChainCart.chainId))}
          >
            Switch
          </button>
        </p>
      ) : null}
      {/* A failed read being read again is still loading: the verdict waits for its answer. */}
      {surfaceError && !surfaceFetching ? (
        <p className="mt-2 text-sm text-red-700">
          Couldn&apos;t verify this project&apos;s accepted tokens. Payments are off.{" "}
          <button type="button" className="underline" onClick={() => void refetchSurface()}>
            Try again
          </button>
        </p>
      ) : null}
      {surface?.routingUnavailable ? (
        <p className="mt-2 text-sm text-zinc-600" role="status">
          Some payment routes could not be checked.{" "}
          <button
            type="button"
            className="underline disabled:opacity-50"
            disabled={surfaceFetching}
            onClick={() => void refetchSurface()}
          >
            {surfaceFetching ? "Checking routes…" : "Try again"}
          </button>
        </p>
      ) : null}
      {surface?.pausePay && mode === "pay" ? (
        <p className="mt-2 text-sm text-zinc-600">Payments are paused under the current rules.</p>
      ) : null}
      {/* On the form, not in the review: the review opens over everything once a payment is prepared. */}
      {mode === "pay" ? <PayNoticeNote view={noticeView} retry={retryNotice} /> : null}
      {addBalanceViaRouter ? (
        <p className="mt-2 text-sm text-zinc-600">
          This token can&apos;t be added to the balance. Pick another, or use Pay.
        </p>
      ) : null}

      {confirmMounted ? (
        <V6PayConfirmDialog
          open={confirmOpen}
          following={pay.following}
          onOpenChange={(open) => {
            // A sent payment only followed until its hold settles closes: the SDK remembers it, so
            // Pay again follows it, or closes on its success, never sending it twice. A Safe
            // proposal's run already returned: closing hides it, and the card keeps following it.
            if (!open && pay.following && phase !== "safe-proposed" && !pay.dismiss()) return;
            // Closing the review abandons a loosened tolerance.
            dispatch({ type: "show", open });
            if (!open) setPayerSlippage(null);
          }}
          prepared={prepared}
          phase={phase}
          mode={mode}
          error={txError}
          reviewAgain={revertedOnchain}
          retrySlippage={
            retrySlippageBps !== null
              ? { bps: retrySlippageBps, onChange: (bps) => dispatch({ type: "slippage", bps }) }
              : null
          }
          quoteSettled={mode !== "pay" || quoteSettled}
          projectTokenSymbol={projectTokenLabel}
          txHash={txHash}
          confirmed={confirmed}
          receiptProjectToken={receiptProjectToken ?? undefined}
          onConfirm={confirm}
          onSwitchChain={switchChain}
          onDone={resetAfterSuccess}
        />
      ) : null}
    </div>
  );
}

/**
 * What the payer still owes before `entry` can take `amount`, by the SDK's one rule: nothing, an
 * exact approval of the entry (a Safe or other contract wallet), or a free Permit2 signature after
 * one approval of Permit2 itself.
 */
async function payAuthorizationOf(
  client: PublicClient,
  {
    chainId,
    owner,
    token,
    entry,
    amount,
    isSafe,
  }: {
    chainId: JBChainId;
    owner: Address;
    token: PreparedV6Pay["token"];
    entry: Address;
    amount: bigint;
    /** The connection is a Safe app, which never signs. */
    isSafe: boolean;
  },
): Promise<Pick<PreparedV6Pay, "tokenApproval" | "authorization">> {
  if (isNativePayToken(token.token) || amount === 0n) {
    return { tokenApproval: null, authorization: null };
  }
  const plan = await planErc20PayAuthorization(client, {
    chainId,
    owner,
    token: token.token,
    entry,
    amount,
    isSafe,
  });
  const approve = (spender: Address, approved: bigint, label: string) => {
    const args = [spender, approved] as const;
    return {
      kind: "token-approval" as const,
      label,
      request: {
        address: token.token,
        abi: erc20ApproveAbi,
        functionName: "approve" as const,
        args,
        value: 0n,
      },
      calldata: encodeFunctionData({ abi: erc20ApproveAbi, functionName: "approve", args }),
    };
  };
  if (plan.kind === "none") return { tokenApproval: null, authorization: null };
  if (plan.kind === "approve") {
    return {
      tokenApproval: approve(plan.spender, plan.amount, `Approve ${token.symbol} access`),
      authorization: null,
    };
  }
  return {
    tokenApproval: plan.needsTokenApproval
      ? approve(PERMIT2_ADDRESS, maxUint256, `Let Permit2 move your ${token.symbol} (one time)`)
      : null,
    authorization: plan.authorization,
  };
}

const PAYMENT_CHANGED = "The payment changed. Review it again.";

const PAYMENT_REVERTED = "The payment reverted.";

class PaymentChangedError extends Error {
  constructor() {
    super(PAYMENT_CHANGED);
  }
}

type CurrentPay = { identity: string; quoteTerminal: Address | null };

function requireCurrent(p: PreparedV6Pay, current: CurrentPay) {
  if (
    p.identity !== current.identity ||
    (p.mode === "pay" && current.quoteTerminal?.toLowerCase() !== p.terminal.toLowerCase())
  ) {
    throw new PaymentChangedError();
  }
}

function nextUiPaint(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });
}
