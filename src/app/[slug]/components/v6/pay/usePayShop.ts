"use client";

import { usePayPublicClient } from "@/hooks/usePayPublicClient";
import { useViewedAccount } from "@/hooks/useViewedAccount";
import { chainRevert } from "@/lib/contract-revert";
import { payTokenKey, V6PayTokenOption } from "@/lib/v6/pay";
import { jb721TiersHookAbi, JBChainId, jbPricesAbi } from "@bananapus/nana-sdk-core";
import { BASE_CURRENCY_ETH, BASE_CURRENCY_USD } from "@bananapus/nana-sdk-core/v6";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Address, PublicClient, zeroAddress } from "viem";
import { loadShopInventory } from "../shop/shopLib";

export interface V6PayShopTier {
  id: number;
  category: number;
  /** Full (undiscounted) price in the shop's pricing units. */
  price: bigint;
  /** Out of 200 (DISCOUNT_DENOMINATOR). */
  discountPercent: number;
  /** 1e9-scaled share of each sale routed to the tier's splits. */
  splitPercent: number;
  initial: number;
  remaining: number;
  reservesMinted?: number;
  availableForPurchase: number | null;
  unlimited: boolean;
  /** True when shop credits can't fund this tier — fresh payment required. */
  cantBuyWithCredits: boolean;
  /** tokenUriResolver output (data URI), "" when the hook has no resolver. */
  resolvedUri: string;
  encodedIpfsUri: `0x${string}`;
}

export interface V6PayShop {
  hook: Address;
  store: Address;
  /**
   * The metadata id target — the hook's METADATA_ID_TARGET (the shared
   * implementation), NOT the clone. Keying by the clone address makes the
   * hook miss the tier ids entirely: payment goes through, no NFT mints.
   */
  idTarget: Address;
  pricingCurrency: number;
  pricingDecimals: number;
  /** The inventory's resolved display symbol, or its `currency #id` fallback. */
  pricingSymbol: string;
  suggestionsEnabled: boolean;
  preventOverspending: boolean | null;
  tiers: V6PayShopTier[];
}

export interface V6ShopPayRoute {
  supported: boolean;
  /** Payment-token units per one whole shop-pricing unit. */
  pricePerUnit: bigint | null;
  reason?: string;
  /** The feed could not be READ, as opposed to not existing. Temporary, and worth retrying. */
  unavailable?: boolean;
}

/** The project's 721 shop (hook + tiers) on the selected chain, or null. */
export function usePayShop(chainId: JBChainId, projectId: bigint) {
  const publicClient = usePayPublicClient(chainId);
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ["v6PayShop", chainId, projectId.toString()],
    enabled: !!publicClient,
    staleTime: 120_000,
    retry: 1,
    queryFn: async (): Promise<V6PayShop | null> => {
      const client = publicClient as PublicClient;
      // Share the Shop tab's bounded, non-resolving inventory read. Asking the
      // store to resolve every token URI in one RPC call can revert for larger
      // collections and used to make the pay-card strip disappear entirely.
      const resolved = await queryClient.fetchQuery({
        queryKey: ["v6Shop721", chainId, projectId.toString()],
        staleTime: 60_000,
        queryFn: () => loadShopInventory(client, chainId, projectId),
      });
      if (!resolved) return null;
      return {
        hook: resolved.hook,
        store: resolved.store,
        idTarget: resolved.idTarget,
        pricingCurrency: resolved.pricing.currency,
        pricingDecimals: resolved.pricing.decimals,
        pricingSymbol: resolved.pricing.symbol,
        suggestionsEnabled: resolved.suggestionsEnabled,
        preventOverspending: resolved.configFlags?.preventOverspending ?? null,
        tiers: resolved.tiers.map((t) => ({
          id: t.id,
          category: t.category,
          price: t.price,
          discountPercent: t.discountPercent,
          splitPercent: t.splitPercent,
          initial: t.initial,
          remaining: t.remaining,
          reservesMinted: t.reservesMinted,
          availableForPurchase: t.availableForPurchase,
          unlimited: t.unlimited,
          // Fail closed if the store doesn't return flags: charging fresh
          // funds is safer than underfunding a credit-restricted mint.
          cantBuyWithCredits: t.flags?.cantBuyWithCredits ?? true,
          // Display metadata resolves through the shared useTierMedia chain.
          resolvedUri: t.resolvedUri ?? "",
          encodedIpfsUri: t.encodedIpfsUri,
        })),
      };
    },
  });
}

/** The connected wallet's shop credits (`payCreditsOf`) on the hook. */
export function usePayShopCredits(chainId: JBChainId, hook: Address | undefined) {
  const publicClient = usePayPublicClient(chainId);
  const { address } = useViewedAccount();

  return useQuery({
    queryKey: ["v6PayShopCredits", chainId, hook, address],
    enabled: !!publicClient && !!hook && !!address,
    staleTime: 15_000,
    retry: 1,
    queryFn: () =>
      (publicClient as PublicClient).readContract({
        address: hook!,
        abi: jb721TiersHookAbi,
        functionName: "payCreditsOf",
        args: [address!],
      }),
  });
}

/**
 * Verify every accepted token against the shop's pricing context. JBPrices
 * returns payment-token units per one whole shop-pricing unit; router inputs
 * stay unsupported because the hook only sees the post-swap token.
 */
export function usePayShopRoutes(
  chainId: JBChainId,
  projectId: bigint,
  shop: V6PayShop | null | undefined,
  tokens: V6PayTokenOption[],
) {
  const publicClient = usePayPublicClient(chainId);

  return useQuery({
    queryKey: [
      "v6PayShopRoutes",
      chainId,
      projectId.toString(),
      shop?.hook,
      shop?.pricingCurrency,
      shop?.pricingDecimals,
      tokens.map((token) => `${payTokenKey(token)}:${token.currency}:${token.decimals}`).join(","),
    ],
    enabled: !!publicClient && !!shop && tokens.length > 0,
    staleTime: 60_000,
    retry: 1,
    queryFn: async (): Promise<Record<string, V6ShopPayRoute>> => {
      const needsFeed = tokens.some(
        (token) => !token.viaRouter && token.currency !== shop!.pricingCurrency,
      );
      const prices = needsFeed
        ? await (publicClient as PublicClient)
            .readContract({
              address: shop!.hook,
              abi: jb721TiersHookAbi,
              functionName: "PRICES",
            })
            .catch(() => null)
        : null;
      const entries = await Promise.all(
        tokens.map(async (payToken) => {
          const key = payTokenKey(payToken);
          if (payToken.viaRouter) {
            return [
              key,
              {
                supported: false,
                pricePerUnit: null,
                reason: "Item checkout requires a directly accepted token.",
              },
            ] as const;
          }

          if (payToken.currency === shop!.pricingCurrency) {
            return [
              key,
              { supported: true, pricePerUnit: 10n ** BigInt(payToken.decimals) },
            ] as const;
          }

          if (!prices || prices === zeroAddress) {
            return [
              key,
              {
                supported: false,
                pricePerUnit: null,
                reason:
                  prices === null
                    ? "Couldn't check the shop's price contract. Try again in a moment."
                    : "This shop has no price contract for this currency.",
                unavailable: prices === null,
              },
            ] as const;
          }
          // A REVERT is JBPrices_PriceFeedNotFound: this pair genuinely has no feed, and saying
          // so is a true statement about the protocol. A network failure is not — it used to
          // collapse into the same `0n` and produce the same permanent-sounding verdict about
          // a momentary outage. Both still fail closed; only the explanation differs.
          let pricePerUnit: bigint;
          try {
            pricePerUnit = await (publicClient as PublicClient).readContract({
              address: prices,
              abi: jbPricesAbi,
              functionName: "pricePerUnitOf",
              args: [
                projectId,
                BigInt(payToken.currency),
                BigInt(shop!.pricingCurrency),
                BigInt(payToken.decimals),
              ],
            });
          } catch (error) {
            return [
              key,
              contractReverted(error)
                ? {
                    supported: false,
                    pricePerUnit: null,
                    reason: "No price feed converts this payment token.",
                  }
                : {
                    supported: false,
                    pricePerUnit: null,
                    unavailable: true,
                    reason: "Couldn't check this token's price feed. Try again in a moment.",
                  },
            ] as const;
          }
          return [
            key,
            pricePerUnit > 0n
              ? { supported: true, pricePerUnit }
              : {
                  supported: false,
                  pricePerUnit: null,
                  reason: "No price feed converts this payment token.",
                },
          ] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
  });
}

/** A revert (as opposed to a transport failure) means the chain answered — so the absence of
 *  a feed is a fact about the protocol, not about the network. */
function contractReverted(error: unknown): boolean {
  return chainRevert(error) !== null;
}

export { BASE_CURRENCY_ETH, BASE_CURRENCY_USD };
