import { chainDisplayName } from "@/app/constants";
import { COMMUNITY_CATEGORY } from "@/lib/community-items";
import { ipfsUriToAppUrl } from "@/lib/ipfs";
import { memoMedia } from "@/lib/memo-media";
import { formatPayAmount, formatPayMinimum, payReturnLabel, type V6PayMode } from "@/lib/v6/pay";
import { PAY_QUOTE_FAILED_MESSAGE, type PreparedUserPay } from "@bananapus/nana-sdk-core/v6";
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
    expectedTokens: bigint | null;
    minimumBasis: PreparedUserPay["minimumBasis"] | null;
    quoteFailed: boolean;
    additionalPayment?: bigint;
    shopCreditApplied?: bigint;
    cartRows: {
      quantity: number;
      name: string;
      imageUri?: string;
      category?: number;
      splitPercent?: number;
    }[];
    memo: string;
    account: string;
    projectNotice: string;
  },
  projectTokenSymbol: string,
): {
  label: string;
  value: string;
  strong?: boolean;
  /** The project's own words, shown apart from the payer's entries. */
  notice?: boolean;
  note?: string;
  lines?: string[];
  lineImages?: (string | null)[];
  /** A picture shown under the value: the note's own. */
  image?: string;
}[] {
  const formattedAmount =
    prepared.additionalPayment === undefined
      ? formatPayAmount(prepared.amount, prepared.token.decimals)
      : formatUnits(prepared.amount, prepared.token.decimals);
  const splitRows =
    prepared.mode === "pay" && prepared.amount > 0n
      ? prepared.cartRows.filter((row) => (row.splitPercent ?? 0) > 0)
      : [];
  const splitNotice =
    splitRows.length > 0
      ? [
          {
            label: splitRows.every((row) => row.category === COMMUNITY_CATEGORY)
              ? "Poster share"
              : "Item split",
            value: splitRows
              .map((row) => {
                const pct = +(Number(row.splitPercent ?? 0) / 1e7).toFixed(2);
                const dest =
                  row.category === COMMUNITY_CATEGORY
                    ? "the item's split recipient"
                    : "item recipients";
                const prefix = splitRows.length > 1 ? `${row.name}: ` : "";
                const shareCopy =
                  (prepared.shopCreditApplied ?? 0n) > 0n
                    ? `${pct}% of the item price (capped at the fresh payment)`
                    : `${pct}% of the sale`;
                return `${prefix}${shareCopy} goes to ${dest}`;
              })
              .join("; "),
          },
        ]
      : [];
  return [
    {
      label: "Send",
      value: prepared.mode === "signal" ? "Nothing" : `${formattedAmount} ${prepared.token.symbol}`,
      strong: true,
    },
    {
      label: "On",
      value: chainDisplayName(prepared.chainId),
    },
    prepared.mode === "pay"
      ? {
          label: payReturnLabel(prepared, prepared.expectedTokens),
          value: `${formatPayMinimum(prepared.minReturned)} ${projectTokenSymbol}`,
          ...(prepared.quoteFailed ? { note: PAY_QUOTE_FAILED_MESSAGE } : {}),
          // Bought items come with the tokens: they sit under what the payer gets.
          ...(prepared.cartRows.length
            ? {
                lines: prepared.cartRows.map((row) => `${row.quantity} ${row.name}`),
                lineImages: prepared.cartRows.map((row) => row.imageUri ?? null),
              }
            : {}),
        }
      : prepared.mode === "signal"
        ? {
            label: "Effect",
            value: "Shows your support without paying in. You pay only the network fee.",
          }
        : { label: "Effect", value: "Adds money to the project without giving you tokens." },
    // With no tokens to sit under, the items keep a row of their own.
    ...(prepared.mode !== "pay" && prepared.cartRows.length
      ? [
          {
            label: "Items",
            value: prepared.cartRows.map((row) => `${row.quantity} ${row.name}`).join(", "),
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
    ...splitNotice,
    ...(prepared.mode === "pay" ? [{ label: "Beneficiary", value: prepared.account }] : []),
    // The note reads as written, with its picture, never as the link the memo carries.
    ...(prepared.memo ? [noteRow(prepared.memo)] : []),
    // What the project asks every payer to read before paying.
    ...(prepared.projectNotice
      ? [{ label: "Project notice", value: prepared.projectNotice, notice: true }]
      : []),
  ];
}

function noteRow(memo: string) {
  const { text, mediaUri } = memoMedia(memo);
  const image = mediaUri ? ipfsUriToAppUrl(mediaUri) : undefined;
  return { label: "Note", value: text, ...(image ? { image } : {}) };
}
