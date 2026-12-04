import { chainDisplayName } from "@/app/constants";
import { formatPayAmount, type V6PayMode } from "@/lib/v6/pay";
import { PAY_QUOTE_FAILED_MESSAGE } from "@bananapus/nana-sdk-core/v6";
import { formatUnits } from "viem";
import { SHOP_CREDIT_NOTE } from "./shopCartSuggestion";

/** What a payment sends and gets, as its progress and its one review show it. */
export function payContext(
  prepared: {
    mode: V6PayMode;
    amount: bigint;
    token: { symbol: string; decimals: number };
    chainId: number;
    minReturned: bigint;
    quoteFailed: boolean;
    additionalPayment?: bigint;
    cartRows: { quantity: number; name: string }[];
    memo: string;
    account: string;
    projectNotice: string;
  },
  projectTokenSymbol: string,
): { label: string; value: string; strong?: boolean; note?: string }[] {
  const formattedAmount =
    prepared.additionalPayment === undefined
      ? formatPayAmount(prepared.amount, prepared.token.decimals)
      : formatUnits(prepared.amount, prepared.token.decimals);
  return [
    {
      label: "Send",
      value: `${formattedAmount} ${prepared.token.symbol}`,
      strong: true,
    },
    {
      label: "On",
      value: chainDisplayName(prepared.chainId),
    },
    prepared.mode === "pay"
      ? {
          label: "You get at least",
          value: `${formatPayAmount(prepared.minReturned, 18)} ${projectTokenSymbol}`,
          ...(prepared.quoteFailed ? { note: PAY_QUOTE_FAILED_MESSAGE } : {}),
        }
      : { label: "Effect", value: "Adds money to the project without giving you tokens." },
    ...(prepared.cartRows.length
      ? [
          {
            label: "Items",
            value: prepared.cartRows.map((row) => `${row.quantity}× ${row.name}`).join(", "),
          },
        ]
      : []),
    ...(prepared.additionalPayment !== undefined && prepared.additionalPayment > 0n
      ? [
          {
            label: "Additional project payment",
            value: `${formatUnits(prepared.additionalPayment, prepared.token.decimals)} ${prepared.token.symbol}`,
            note: SHOP_CREDIT_NOTE,
          },
        ]
      : []),
    ...(prepared.mode === "pay" ? [{ label: "Beneficiary", value: prepared.account }] : []),
    ...(prepared.memo ? [{ label: "Note", value: prepared.memo }] : []),
    // What the project asks every payer to read before paying.
    ...(prepared.projectNotice
      ? [{ label: "Project notice", value: prepared.projectNotice, strong: true }]
      : []),
  ];
}
