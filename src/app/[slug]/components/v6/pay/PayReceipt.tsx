"use client";

import { chainDisplayName } from "@/app/constants";
import { ImageWithFallback } from "@/components/IpfsImage";
import { formatEthAddress } from "@/lib/utils";
import { formatPayMinimum, type V6PayMode } from "@/lib/v6/pay";
import { NATIVE_TOKEN, USDC_ADDRESSES, type JBChainId } from "@bananapus/nana-sdk-core";
import { formatUnits, isAddressEqual, type Address } from "viem";
import type { PaidReceipt, PayReceiptContext } from "./payReceiptContext";
import { confirmedPayOutcomes } from "./payReceiptEvidence";

export interface PayReceiptView {
  project: string;
  chain: string;
  /** Read from the payment's own confirmed logs. Otherwise only what was sent is stated. */
  proven: boolean;
  amount: { label: "Paid" | "Sent"; value: string } | null;
  /** Project tokens the beneficiary got, cut short for reading, and in full. */
  tokens: { value: string; exact: string } | null;
  items: { tierId: string; quantity: number; name: string; imageUri?: string }[];
  credits: string | null;
  /** Named only when it is not the payer. */
  beneficiary: string | null;
}

/**
 * A confirmed payment's receipt, or null for the plain confirmation. Tokens, items and credits come
 * only from the execution's own logs, proven against the frozen scope. The frozen payment names
 * its amount only when it is the payment that confirmed (`matches`): a run can also end on an
 * earlier payment under the same project and beneficiary, whose token and amount are not known here.
 */
export function payReceiptView(
  prepared: {
    mode: V6PayMode;
    chainId: number;
    amount: bigint;
    token: { token?: Address; symbol: string; decimals: number };
    receipt?: PayReceiptContext;
  } | null,
  confirmed: { receipt: PaidReceipt | null; matches: boolean } | null | undefined,
  projectToken?: Address,
): PayReceiptView | null {
  const context = prepared?.mode === "pay" ? prepared.receipt : undefined;
  if (!prepared || !context || !confirmed?.matches) return null;
  let outcome: ReturnType<typeof confirmedPayOutcomes> = null;
  try {
    if (confirmed.receipt && context.scope)
      outcome = confirmedPayOutcomes(
        confirmed.receipt,
        projectToken ? { ...context.scope, projectToken } : context.scope,
      );
  } catch {
    // Unreadable logs prove nothing: the payment is still confirmed, with nothing claimed of it.
  }

  const inPayToken = (value: bigint) =>
    `${formatUnits(value, prepared.token.decimals)} ${prepared.token.symbol}`;
  // A router can swap currencies and refund a partial fill. Only the destination terminal's
  // actual amount and proven denomination can describe the routed payment.
  let amount: PayReceiptView["amount"] = null;
  if (!context.routed) {
    amount = outcome
      ? { label: "Paid", value: inPayToken(outcome.paid) }
      : { label: "Sent", value: inPayToken(prepared.amount) };
  } else if (outcome?.currency) {
    const { token, decimals } = outcome.currency;
    const usdc = USDC_ADDRESSES[prepared.chainId as JBChainId];
    const symbol =
      isAddressEqual(token, NATIVE_TOKEN) && decimals === 18
        ? "ETH"
        : usdc && isAddressEqual(token, usdc) && decimals === 6
          ? "USDC"
          : context.settlementTokens?.find(
              (entry) => isAddressEqual(entry.token, token) && entry.decimals === decimals,
            )?.symbol;
    if (symbol)
      amount = { label: "Paid", value: `${formatUnits(outcome.paid, decimals)} ${symbol}` };
  }
  const shop = outcome ? context.shop : null;
  const beneficiary = outcome?.beneficiary ?? context.beneficiary;
  return {
    project: context.projectName ?? `Project #${context.projectId}`,
    chain: chainDisplayName(prepared.chainId),
    proven: !!outcome,
    amount,
    tokens:
      outcome?.tokens != null && outcome.tokens > 0n
        ? {
            value: `${formatPayMinimum(outcome.tokens)} ${context.tokenSymbol}`,
            exact: `${formatUnits(outcome.tokens, 18)} ${context.tokenSymbol}`,
          }
        : null,
    // A tier's label is the frozen shop's own for that tier; a tier it never held goes by its id.
    items:
      outcome && shop
        ? outcome.mints.map((mint) => {
            const label = context.items.find((item) => item.tierId === mint.tierId);
            return {
              tierId: mint.tierId.toString(),
              quantity: mint.quantity,
              name: label?.name ?? `Item #${mint.tierId}`,
              imageUri: label?.imageUri,
            };
          })
        : [],
    credits:
      outcome && shop && outcome.credits > 0n
        ? `${formatUnits(outcome.credits, shop.pricingDecimals)} ${shop.pricingSymbol}`
        : null,
    beneficiary: beneficiary.toLowerCase() === context.payer.toLowerCase() ? null : beneficiary,
  };
}

export function paymentShareText(view: PayReceiptView): string {
  const payment =
    view.amount?.label === "Paid"
      ? `Just paid ${view.project} ${view.amount.value}`
      : `Just supported ${view.project}`;
  const items = view.items.map(({ name, quantity }) => {
    if (quantity > 1) return `${quantity} × ${name}`;
    if (/^(a|an|the)\s/i.test(name)) return name;
    return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
  });
  const names = new Intl.ListFormat("en").format(items);
  const purchase = !names
    ? ""
    : view.beneficiary
      ? ` and sent ${names} to another wallet`
      : ` and got ${names}`;
  return `${payment}${purchase} on Revnet.`;
}

export function PaidMark() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/assets/img/small-bw.svg"
      alt=""
      width={28}
      height={14}
      className="h-auto w-7 shrink-0"
    />
  );
}

export function ReceiptItems({ items }: { items: PayReceiptView["items"] }) {
  if (!items.length) return null;
  const single = items.length === 1;
  return (
    <ul
      aria-label="Minted items"
      tabIndex={single ? undefined : 0}
      className={
        single
          ? "p-1"
          : "flex min-w-0 max-w-full flex-nowrap justify-center-safe gap-3 overflow-x-auto overscroll-x-contain p-1"
      }
    >
      {items.map((item) => (
        <li key={item.tierId} className={single ? "min-w-0" : "w-28 shrink-0"}>
          <figure className="flex flex-col items-center gap-2 text-center">
            <ImageWithFallback
              src={item.imageUri}
              alt=""
              loading={single ? "eager" : "lazy"}
              className={
                single
                  ? "receipt-item-art h-auto max-h-44 w-auto max-w-full object-contain"
                  : "receipt-item-art h-auto max-h-24 w-auto max-w-full object-contain"
              }
              fallback={
                single ? null : <span className="text-xs text-zinc-500">#{item.tierId}</span>
              }
            />
            <figcaption className="max-w-full wrap-anywhere text-sm font-medium">
              {item.quantity > 1 ? `${item.quantity} × ` : ""}
              {item.name}
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}

export function PayReceipt({ view, txLink }: { view: PayReceiptView; txLink?: string }) {
  return (
    <section aria-label="Payment receipt" className="min-w-0 text-left text-zinc-900">
      <h3 className="mt-2">
        <span className="block text-sm font-normal text-zinc-600">You supported </span>
        <span className="mt-1 block wrap-anywhere text-2xl font-semibold leading-tight">
          {view.project}
        </span>
      </h3>
      <p className="mt-2 wrap-anywhere text-sm text-zinc-600">
        {view.amount ? (
          <>
            <strong className="font-medium text-zinc-900">{view.amount.value}</strong>
            {view.amount.label === "Paid" ? " paid on " : " sent on "}
          </>
        ) : (
          "On "
        )}
        {view.chain}
      </p>
      {txLink ? (
        <a
          href={txLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block py-1 text-xs text-zinc-700 underline underline-offset-2 hover:text-zinc-900"
        >
          View transaction
        </a>
      ) : null}
      {/* Nothing its logs prove: only that it confirmed, and what was sent. */}
      {!view.proven ? (
        <p className="mt-2 text-sm text-zinc-600">Your payment went through.</p>
      ) : null}
      {view.beneficiary ? (
        <p className="mt-2 text-sm text-zinc-600">
          Beneficiary{" "}
          <span title={view.beneficiary} className="font-mono text-zinc-900">
            {formatEthAddress(view.beneficiary)}
          </span>
        </p>
      ) : null}

      {view.items.length > 0 ? (
        <div className="mt-5">
          <ReceiptItems items={view.items} />
        </div>
      ) : null}

      {view.tokens || view.credits ? (
        <dl className="mt-5 space-y-2 border-t border-zinc-200 pt-3 text-sm">
          {view.tokens ? (
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <dt className="text-zinc-600">Tokens received</dt>
              <dd
                title={view.tokens.exact}
                className="min-w-0 wrap-anywhere font-medium tabular-nums text-melon-700"
              >
                {view.tokens.value}
              </dd>
            </div>
          ) : null}
          {view.credits ? (
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <dt className="text-zinc-600">Shop credits earned</dt>
              <dd className="min-w-0 wrap-anywhere font-medium tabular-nums">{view.credits}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}
