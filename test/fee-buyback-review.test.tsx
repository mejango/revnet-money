// @vitest-environment jsdom
import type { useFeeBuybackReview } from "@bananapus/nana-sdk-core/review/react";
import { isFeePayingCall } from "@bananapus/nana-sdk-core/v6/fee-buyback";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FeeBuybackNotice } from "../src/components/FeeBuybackNotice";

// Core's useFeeBuybackReview owns the checks, block refreshes and confirmation; this covers what
// the notice shows of its state.
type Review = ReturnType<typeof useFeeBuybackReview>;
const fee = {
  key: "base:6",
  projectId: 6n,
  beneficiary: "0x6666666666666666666666666666666666666666",
  received: 9429n * 10n ** 18n,
  route: "fallback",
};
const review = (patch: Partial<Review>): Review =>
  ({
    enabled: true,
    status: "fallback",
    result: { status: "fallback", fees: [fee], checkedAt: Date.now() },
    busy: false,
    settled: true,
    waiting: false,
    autoRefresh: true,
    confirmLabel: null,
    confirm: vi.fn(),
    retry: vi.fn(),
    wait: vi.fn(),
    ...patch,
  }) as unknown as Review;

describe("the fee return notice", () => {
  it("skips fee estimates for terminal and shop payments while checking payout fees", () => {
    expect(isFeePayingCall({ functionName: "pay" })).toBe(false);
    expect(isFeePayingCall({ functionName: "sendPayoutsOf" })).toBe(true);
  });

  it("shows a fallback's return and offers to wait for a better rate", () => {
    const shown = review({});
    render(<FeeBuybackNotice review={shown} />);
    expect(document.body.textContent).toContain("9,429");
    expect(document.body.textContent).toContain("tokens to 0x6666…6666");
    expect(document.body.textContent).toContain("Checking new blocks automatically");
    fireEvent.click(screen.getByRole("button", { name: "Wait for better rate" }));
    expect(shown.wait).toHaveBeenCalledOnce();
  });

  it("shows a known quote being rechecked", () => {
    render(<FeeBuybackNotice review={review({ busy: true, settled: false })} />);
    expect(document.body.textContent).toContain("Checking fee return…");
    expect(document.body.textContent).not.toContain("unavailable");
    expect(screen.queryByRole("button", { name: "Retry now" })).toBeNull();
  });

  it.each([false, true])("omits an unknown estimate even while checking (%s)", (busy) => {
    render(<FeeBuybackNotice review={review({ busy, result: { status: "unknown", fees: [] } })} />);
    expect(screen.queryByRole("region", { name: "Fee token return" })).toBeNull();
  });

  it("keeps known returns when another call in the batch could not be estimated", () => {
    const shown = review({});
    render(
      <FeeBuybackNotice review={{ ...shown, result: { ...shown.result, status: "unknown" } }} />,
    );
    expect(screen.getByRole("region", { name: "Fee token return" }).textContent).toMatch(
      /^~9,429 project #6 tokens to 0x6666…6666$/,
    );
  });
});
