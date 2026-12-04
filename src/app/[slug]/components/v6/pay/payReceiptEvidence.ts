import { routerEntriesFor } from "@/lib/protocol-rollout";
import {
  jb721TiersHookAbi,
  JBCoreContracts,
  jbMultiTerminalAbi,
  jbTokensAbi,
  jbV6ContractAddress,
  type JBChainId,
} from "@bananapus/nana-sdk-core";
import {
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";

export type PayReceiptScope = {
  projectId: bigint;
  /** The terminal expected to record the payment. Only the chain's canonical JBMultiTerminal is read. */
  terminal: Address;
  payer: Address;
  beneficiary: Address;
  /** The project's known shop. Its mints and credits count only inside its own pay-hook span. */
  shopHook?: Address;
  /**
   * The project’s ERC-20 at the payment block. Zero means only internal credits existed.
   */
  projectToken?: Address;
  chainId: JBChainId;
  /** The contract the payment was sent to when that is a router rather than `terminal`. */
  paymentRouter?: Address;
  /** The memo and metadata actually sent, when the caller can correlate them with the Pay event. */
  memo?: string;
  metadata?: Hex;
};

export type ConfirmedPayOutcomes = {
  beneficiary: Address;
  /** What the terminal recorded, in the token it accepted. A routed payment's is the swap output. */
  paid: bigint;
  /** The actual terminal currency when a matching hook records its accounting context. */
  currency?: { token: Address; decimals: number };
  /** Project tokens the beneficiary received. Null when the logs do not prove the whole total. */
  tokens: bigint | null;
  mints: { tierId: bigint; quantity: number }[];
  credits: bigint;
};

type Logs = TransactionReceipt["logs"];

const sameHex = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/**
 * The beneficiary's net project-token change inside one pay-hook span: JBTokens' own record of
 * mints, burns, credit transfers and claims, plus plain transfers of the project's ERC-20. The
 * ERC-20's mint and burn transfers (to or from the zero address) repeat a JBTokens event, so they
 * are skipped rather than counted twice.
 */
function tokenChange(
  span: Logs,
  ledger: Address,
  token: Address | undefined,
  scope: PayReceiptScope,
): bigint | null {
  const of = (who: Address, count: bigint) => (isAddressEqual(who, scope.beneficiary) ? count : 0n);
  const by = (emitter: Address) => span.filter((log) => isAddressEqual(log.address, emitter));
  let change = 0n;
  for (const event of parseEventLogs({
    abi: jbTokensAbi,
    eventName: ["Mint", "Burn", "TransferCredits", "ClaimTokens"],
    logs: by(ledger),
  })) {
    if (event.args.projectId !== scope.projectId) continue;
    const { holder, count } = event.args;
    if (event.eventName === "Mint") change += of(holder, count);
    else change -= of(holder, count);
    if (event.eventName === "TransferCredits") change += of(event.args.recipient, count);
    if (event.eventName === "ClaimTokens") change += of(event.args.beneficiary, count);
  }
  if (token && isAddressEqual(token, zeroAddress)) return change;
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: token ? by(token) : span,
  });
  for (const { args } of transfers) {
    if (isAddressEqual(args.from, zeroAddress) || isAddressEqual(args.to, zeroAddress)) continue;
    const moved = of(args.to, args.value) - of(args.from, args.value);
    if (!token && moved !== 0n) return null;
    change += moved;
  }
  return change;
}

/**
 * What one confirmed payment actually produced, read from the receipt's protocol logs alone. Null
 * unless the transaction succeeded and the canonical terminal recorded exactly one payment in it,
 * to this project and beneficiary, paid and called by this payer (or, when routed, by recognized
 * router entries), with every pay-hook record after it carrying that same payment's context.
 * Hook outcomes are read only between the Pay event and each hook's closing HookAfterRecordPay.
 * Previews and minimums are never consulted.
 */
export function confirmedPayOutcomes(
  receipt: Pick<TransactionReceipt, "status" | "logs">,
  scope: PayReceiptScope,
): ConfirmedPayOutcomes | null {
  if (receipt.status !== "success") return null;
  const { projectId, terminal, beneficiary, chainId } = scope;
  const contracts = jbV6ContractAddress;
  const canonical = contracts[JBCoreContracts.JBMultiTerminal][chainId] as Address | undefined;
  if (!canonical || !isAddressEqual(canonical, terminal)) return null;
  // Spans are cut by log position, so a reorged-out or unplaced log makes the receipt unreadable.
  if (receipt.logs.some((log) => log.removed || !Number.isInteger(log.logIndex))) return null;
  const recorded = receipt.logs.filter((log) => isAddressEqual(log.address, terminal));

  // One Pay in the whole transaction, for any project: a second payment's hooks, mints and
  // transfers cannot be told apart from this one's.
  const pays = parseEventLogs({ abi: jbMultiTerminalAbi, eventName: "Pay", logs: recorded });
  if (pays.length !== 1) return null;
  const { args: pay, logIndex: paidAt } = pays[0];
  if (pay.projectId !== projectId || !isAddressEqual(pay.beneficiary, beneficiary)) return null;
  const router =
    scope.paymentRouter && !isAddressEqual(scope.paymentRouter, terminal)
      ? scope.paymentRouter
      : null;
  // A router pays the terminal itself, so a routed payment's payer and caller are router entries.
  if (
    router
      ? routerEntriesFor(chainId, [router, pay.payer, pay.caller]).length !== 3
      : !isAddressEqual(pay.payer, scope.payer) || !isAddressEqual(pay.caller, scope.payer)
  )
    return null;
  if (!isAddressEqual(pay.payer, pay.caller)) return null;
  if (scope.memo !== undefined && pay.memo !== scope.memo) return null;
  if (scope.metadata !== undefined && !sameHex(pay.metadata, scope.metadata)) return null;

  const closes = parseEventLogs({
    abi: jbMultiTerminalAbi,
    eventName: "HookAfterRecordPay",
    logs: recorded,
  }).sort((a, b) => a.logIndex - b.logIndex);
  const ledger = contracts[JBCoreContracts.JBTokens][chainId] as Address | undefined;
  // The Pay count already includes the terminal's direct issuance before its hooks.
  let tokens: bigint | null = pay.newlyIssuedTokenCount;
  const mints = new Map<bigint, number>();
  let credits = 0n;
  let currency: ConfirmedPayOutcomes["currency"];
  let start = paidAt;
  for (const { args, logIndex } of closes) {
    const { context } = args;
    // A hook record before the Pay, or for any other payment, belongs to something unaccounted.
    if (
      logIndex < start ||
      !isAddressEqual(args.caller, pay.caller) ||
      !isAddressEqual(context.payer, pay.payer) ||
      !isAddressEqual(context.beneficiary, pay.beneficiary) ||
      context.projectId !== pay.projectId ||
      context.rulesetId !== pay.rulesetId ||
      context.amount.value !== pay.amount ||
      context.newlyIssuedTokenCount !== pay.newlyIssuedTokenCount ||
      !sameHex(context.payerMetadata, pay.metadata)
    )
      return null;
    const decimals = Number(context.amount.decimals);
    if (decimals < 0 || decimals > 255 || !Number.isInteger(decimals)) return null;
    if (
      currency &&
      (!isAddressEqual(currency.token, context.amount.token) || currency.decimals !== decimals)
    )
      return null;
    currency = { token: context.amount.token, decimals };
    const span = receipt.logs.filter((log) => log.logIndex > start && log.logIndex < logIndex);
    start = logIndex;
    if (tokens !== null) {
      const delta = ledger ? tokenChange(span, ledger, scope.projectToken, scope) : null;
      tokens = delta === null ? null : tokens + delta;
    }

    if (!scope.shopHook || !isAddressEqual(args.hook, scope.shopHook)) continue;
    const shop = span.filter((log) => isAddressEqual(log.address, args.hook));
    // Paid mints only: a reserve mint is another event.
    const minted = parseEventLogs({ abi: jb721TiersHookAbi, eventName: "Mint", logs: shop }).filter(
      (event) => isAddressEqual(event.args.beneficiary, beneficiary),
    );
    const credited = parseEventLogs({
      abi: jb721TiersHookAbi,
      eventName: ["AddPayCredits", "UsePayCredits"],
      logs: shop,
    }).filter((event) => isAddressEqual(event.args.account, beneficiary));
    // Inside this payment's span the shop can only have been called by the terminal.
    if ([...minted, ...credited].some((event) => !isAddressEqual(event.args.caller, terminal)))
      return null;
    for (const event of minted)
      mints.set(event.args.tierId, (mints.get(event.args.tierId) ?? 0) + 1);
    for (const event of credited)
      credits += event.eventName === "AddPayCredits" ? event.args.amount : -event.args.amount;
  }

  return {
    beneficiary: pay.beneficiary,
    paid: pay.amount,
    ...(currency ? { currency } : {}),
    // A hook ran and its token movements cannot all be seen, or they net below zero: unproven.
    tokens: tokens !== null && tokens >= 0n ? tokens : null,
    mints: [...mints].map(([tierId, quantity]) => ({ tierId, quantity })),
    credits: credits > 0n ? credits : 0n,
  };
}
