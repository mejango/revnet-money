"use client";

import { useFeeBuybackReview } from "@bananapus/nana-sdk-core/review/react";
import { feeMessage, feeReceipt } from "@bananapus/nana-sdk-core/v6/fee-buyback";

export function FeeBuybackNotice({ review }: { review: ReturnType<typeof useFeeBuybackReview> }) {
  if (!review.enabled || review.result.status === "none") return null;
  const knownFees = review.result.fees.filter((fee) => fee.route !== "unknown");
  const hasQuote = review.result.status !== "unknown";
  if (!hasQuote && !knownFees.length) return null;
  return (
    <section aria-label="Fee token return" className="my-3 rounded-lg border p-3 text-sm">
      {hasQuote ? (
        <p role="status">{review.busy ? "Checking fee return…" : feeMessage(review.result)}</p>
      ) : null}
      {knownFees.map((fee) => (
        <p key={fee.key}>{feeReceipt(fee)}</p>
      ))}
      {hasQuote && review.settled && review.autoRefresh ? (
        <p className="mt-1 text-xs">
          {review.waiting && review.result.status !== "ready" ? "Waiting. " : ""}
          Checking new blocks automatically.{" "}
          {review.result.checkedAt
            ? `Last checked ${new Date(review.result.checkedAt).toLocaleTimeString()}.`
            : ""}
        </p>
      ) : null}
      {review.result.status === "fallback" && !review.waiting ? (
        <button type="button" className="mt-2 underline" onClick={review.wait}>
          Wait for better rate
        </button>
      ) : null}
    </section>
  );
}
