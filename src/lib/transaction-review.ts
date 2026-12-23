"use client";

import { chainDisplayName } from "@/app/constants";
import type { ChainPayment } from "@/lib/nana/types";
import { explorerBaseUrl } from "@/lib/utils";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import {
  buildTransactionDebugPrompt as buildDebugPrompt,
  buildTransactionReviewPrompt as buildReviewPrompt,
  fundingChainLabel,
  requireFundingChainSelection,
  type FundingChainOption,
  type ReviewModel,
  type TransactionReviewRequest,
} from "@bananapus/nana-sdk-core/review";
import type { Address } from "viem";
import type { Config } from "wagmi";
import { getAccount, getPublicClient } from "wagmi/actions";

export {
  fundingChainLabel,
  registerFundingChainSelectionHandler,
  requireFundingChainSelection,
  TransactionReviewCancelledError,
  transactionReviewJson,
  type FundingChainOption,
  type TransactionReviewCall,
  type TransactionReviewRequest,
} from "@bananapus/nana-sdk-core/review";

const display = {
  chainName: chainDisplayName,
  explorerOrigin: (chainId: number) => explorerBaseUrl(chainId) ?? null,
};

export function buildTransactionDebugPrompt(calls: { chainId: number; txHash: string }[]): string {
  return buildDebugPrompt(calls, display);
}

export function buildTransactionReviewPrompt(
  request: TransactionReviewRequest | ReviewModel,
): string {
  return buildReviewPrompt(request, display);
}

/**
 * One choice per quoted chain, labelled with its fee. The first quote on a
 * chain wins. A chain in `short` cannot be chosen.
 */
export function relayrPaymentOptions(
  payments: readonly ChainPayment[],
  short?: ReadonlySet<number>,
): FundingChainOption[] {
  const chains = new Set<number>();
  return payments.flatMap((payment) => {
    if (chains.has(payment.chain)) return [];
    chains.add(payment.chain);
    return [
      {
        chainId: payment.chain,
        label: fundingChainLabel(chainDisplayName(payment.chain), BigInt(payment.amount)),
        ...(short?.has(payment.chain) ? { unaffordable: true } : {}),
      },
    ];
  });
}

/**
 * The quoted chains `account` is known not to hold the payment on. Refuses,
 * with the SDK's line, when that is every one of them.
 */
export async function relayrUnaffordable(
  config: Config,
  payments: readonly ChainPayment[],
  account: Address,
): Promise<Set<number>> {
  // With the send engine, which every flow that pays has loaded.
  const { unaffordableRelayrPayments } = await import("@bananapus/nana-sdk-core/review");
  return unaffordableRelayrPayments(
    // The first quote on a chain is the one offered and paid.
    payments
      .filter(
        (payment, index) => payments.findIndex(({ chain }) => chain === payment.chain) === index,
      )
      .map((payment) => ({ chain: payment.chain, amount: BigInt(payment.amount) })),
    account,
    (chainId) => {
      const client = getPublicClient(config, { chainId: chainId as JBChainId });
      if (!client) throw new Error("No client for this chain.");
      return client;
    },
  );
}

/** With `config`, the chains its connected wallet cannot pay on are listed and cannot be chosen. */
export async function chooseRelayrPayment(
  payments: readonly ChainPayment[],
  preferredChainId?: number,
  config?: Config,
): Promise<ChainPayment> {
  if (!payments.length) throw new Error("No payment option is available.");
  const account = config && getAccount(config).address;
  const chosen = await requireFundingChainSelection(
    relayrPaymentOptions(
      payments,
      account && (await relayrUnaffordable(config, payments, account)),
    ),
    preferredChainId,
  );
  return payments.find((payment) => payment.chain === chosen)!;
}
