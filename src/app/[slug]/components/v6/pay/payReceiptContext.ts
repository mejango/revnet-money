import { routerEntriesFor } from "@/lib/protocol-rollout";
import {
  getJBContractAddress,
  JBCoreContracts,
  jbTokensAbi,
  jbV6ContractAddress,
  type JBChainId,
} from "@bananapus/nana-sdk-core";
import {
  isAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import type { PayReceiptScope } from "./payReceiptEvidence";

/** What a confirmed payment's receipt reads of its execution. */
export type PaidReceipt = Pick<TransactionReceipt, "status" | "logs" | "transactionHash"> &
  Partial<Pick<TransactionReceipt, "blockNumber">>;

/**
 * What a payment's receipt is labelled with, frozen when the payment is prepared. It names things
 * and scopes the proof; every outcome shown comes from the confirmed execution's own logs.
 */
export interface PayReceiptContext {
  /** The paid chain's own project. */
  projectId: bigint;
  /** The page's project name, only when the paid chain is a verified member of its group. */
  projectName: string | null;
  tokenSymbol: string;
  payer: Address;
  beneficiary: Address;
  /** The payment enters through a router, which may swap it before the project is paid. */
  routed: boolean;
  settlementTokens?: readonly { token: Address; symbol: string; decimals: number }[];
  /** What a proof is read against; null when no terminal we trust would record the payment. */
  scope: PayReceiptScope | null;
  /** The active shop's pricing units, which its mints and credits are counted in. */
  shop: { pricingDecimals: number; pricingSymbol: string } | null;
  /** The selected items' labels, by tier of that shop. */
  items: { tierId: bigint; name?: string; imageUri?: string }[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function payReceiptContext(input: {
  chainId: JBChainId;
  projectId: bigint;
  /** The page's project name, passed only for a verified pair whose file read without error. */
  projectName: unknown;
  tokenSymbol: string;
  payer: Address;
  beneficiary: Address;
  /** The contract the payment is sent to. */
  entry: Address;
  routed: boolean;
  settlementTokens?: PayReceiptContext["settlementTokens"];
  memo?: string;
  /** The directory's terminals for the project; undefined when unread. */
  attachedTerminals: readonly Address[] | undefined;
  /** The project's active 721 shop on the paid chain, when its inventory read. */
  shop: { hook: Address; pricingDecimals: number; pricingSymbol: string } | null | undefined;
  items: readonly { tierId: bigint; name?: string; imageUri?: string }[];
}): PayReceiptContext {
  const { chainId, projectId, payer, beneficiary, entry, routed, shop } = input;
  const terminals = input.attachedTerminals ?? [];
  const multi = jbV6ContractAddress[JBCoreContracts.JBMultiTerminal][chainId] as
    Address | undefined;
  // ponytail: only the protocol's own multi terminal is a trusted source of Pay events. A project
  // paid at another terminal keeps the plain confirmation; widen this when one is verified.
  const terminal =
    multi &&
    (routed
      ? routerEntriesFor(chainId, terminals).some((router) => same(router, entry))
      : same(entry, multi))
      ? multi
      : null;
  const name = typeof input.projectName === "string" ? input.projectName.trim().slice(0, 80) : "";
  return {
    projectId,
    projectName: name || null,
    tokenSymbol: input.tokenSymbol,
    payer,
    beneficiary,
    routed,
    settlementTokens: input.settlementTokens,
    scope: terminal
      ? {
          chainId,
          projectId,
          terminal,
          payer,
          beneficiary,
          memo: input.memo,
          ...(shop ? { shopHook: shop.hook } : {}),
          ...(routed ? { paymentRouter: entry } : {}),
        }
      : null,
    shop: shop
      ? { pricingDecimals: shop.pricingDecimals, pricingSymbol: shop.pricingSymbol }
      : null,
    items: input.items.map(({ tierId, name, imageUri }) => ({ tierId, name, imageUri })),
  };
}

/**
 * The project's ERC-20 on the paid chain, from JBTokens itself, or undefined: an indexed or
 * another chain's address never scopes a proof.
 */
export async function readProjectErc20(
  client: PublicClient,
  chainId: JBChainId,
  projectId: bigint,
  blockNumber?: bigint,
): Promise<Address | undefined> {
  try {
    const token: unknown = await client.readContract({
      address: getJBContractAddress(JBCoreContracts.JBTokens, 6, chainId),
      abi: jbTokensAbi,
      functionName: "tokenOf",
      args: [projectId],
      blockNumber,
    });
    return typeof token === "string" && isAddress(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A successful execution's receipt, or null. A proposal, an approval alone, a reverted or an unread
 * transaction is no confirmed payment.
 */
export function executedReceipt(value: unknown): PaidReceipt | null {
  const receipt = value as Partial<PaidReceipt> | null | undefined;
  return receipt &&
    receipt.status === "success" &&
    typeof receipt.transactionHash === "string" &&
    Array.isArray(receipt.logs)
    ? (receipt as PaidReceipt)
    : null;
}

/**
 * How a run that ended done is confirmed. `sent` is the payment this card itself submitted; a run
 * can also end on an earlier payment's success under the same intent, which is not `prepared`.
 * Only an executed receipt's hash, or this card's own non-Safe send, is a transaction to link.
 */
export function confirmedPay(
  prepared: { identity: string },
  receipt: unknown,
  sent: { identity: string; hash: Hex | null } | null,
): { type: "done"; receipt: PaidReceipt | null; matches: boolean; hash: Hex | null } {
  const executed = executedReceipt(receipt);
  const matches = sent?.identity === prepared.identity;
  return {
    type: "done",
    receipt: executed,
    matches,
    hash: executed?.transactionHash ?? (matches ? (sent?.hash ?? null) : null),
  };
}
