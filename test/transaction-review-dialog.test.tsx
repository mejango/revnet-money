// @vitest-environment jsdom

/**
 * The review dialog's rendered DOM for each SDK fixture request. The dialog
 * renders the SDK's ReviewModel, and this snapshot pins that it shows the
 * same rows it showed before.
 */

import { jbMultiTerminalAbi } from "@bananapus/nana-sdk-core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { encodeFunctionData, zeroAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: "0x1111111111111111111111111111111111111111", chainId: 1 }),
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => createElement("img", { ...props, src: "asset" }),
}));
// No fee-buyback reads: the notice stays in its unknown state.
vi.mock("@/lib/fee-buyback-client", () => ({
  feeBuybackContext: vi.fn(() => {
    throw new Error("No fee-buyback reads in this test.");
  }),
}));

import { TransactionReviewProvider } from "@/components/TransactionReviewProvider";
import { feeBuybackContext } from "@/lib/fee-buyback-client";
import { type TransactionReviewRequest } from "@/lib/transaction-review";
import { promptReviewForTests, REVIEW_REQUESTS } from "@bananapus/nana-sdk-core/testing";
import { requireReview as requireTransactionReview } from "./support/core-review";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderedDialog(
  request: (typeof REVIEW_REQUESTS)[keyof typeof REVIEW_REQUESTS],
): Promise<string> {
  act(() => root.render(<TransactionReviewProvider>{null}</TransactionReviewProvider>));
  await act(async () => {
    // The modal unmounts after the test, which cancels the review.
    requireTransactionReview(request as TransactionReviewRequest).catch(() => {});
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  const dialog = document.querySelector("dialog");
  if (!dialog) throw new Error("The review dialog did not render.");
  return dialog.outerHTML;
}

/** The model core shows for `request`, as its review prompt builds it. */
function modelOf(request: TransactionReviewRequest) {
  const { model, outcome } = promptReviewForTests(request);
  outcome.catch(() => {});
  return model;
}

describe("transaction review dialog", () => {
  for (const [name, request] of Object.entries(REVIEW_REQUESTS)) {
    it(`renders the ${name} fixture`, async () => {
      expect(await renderedDialog(request)).toMatchSnapshot();
    });
  }

  it("uses the reviewed sender for a fee quote and keeps exact-call consent when the read fails", async () => {
    const { TransactionReviewDialog } = await import("@/components/TransactionReviewDialog");
    const from = "0x2222222222222222222222222222222222222222";
    const call = {
      chainId: 8453,
      from,
      to: "0x3333333333333333333333333333333333333333",
      abi: jbMultiTerminalAbi,
      functionName: "sendPayoutsOf",
      args: [42n, zeroAddress, 200n, 1n, 199n],
    } as const;
    const model = modelOf({
      calls: [{ ...call, data: encodeFunctionData(call) }],
      confirmLabel: "Confirm payout",
    });
    const onFinish = vi.fn();
    await act(async () =>
      root.render(
        <TransactionReviewDialog pending={{ kind: "review", id: 1, model }} onFinish={onFinish} />,
      ),
    );
    expect(feeBuybackContext).toHaveBeenCalledWith(call.chainId, from);
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector('[aria-label="Fee token return"]')).toBeNull();
    const confirm = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Confirm payout",
    )!;
    expect(confirm.disabled).toBe(true);
    act(() => dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => confirm.click());
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("shows each signature the action asks for, with its text, rows and calls", async () => {
    const payment = REVIEW_REQUESTS["pay with 721 metadata"].calls[0];
    const { TransactionReviewDialog } = await import("@/components/TransactionReviewDialog");
    const request = {
      calls: [],
      signatures: [
        { kind: "message", chainId: 8453, message: "List my project on Sticky" },
        {
          kind: "permit2",
          chainId: 1,
          typedData: { primaryType: "PermitSingle" },
          steps: [
            {
              title: "Permit2 allowance",
              rows: [["Spender", "0x2222222222222222222222222222222222222222"]],
            },
          ],
        },
        {
          kind: "forward-request",
          chainId: 8453,
          typedData: { primaryType: "ForwardRequest" },
          calls: [payment],
        },
      ],
    } as unknown as TransactionReviewRequest;
    act(() =>
      root.render(
        <TransactionReviewDialog
          pending={{ kind: "review", id: 1, model: modelOf(request) }}
          onFinish={() => {}}
        />,
      ),
    );
    const text = document.querySelector("dialog")?.textContent ?? "";
    expect(text).toContain("Signature 1 of 3");
    expect(text).toContain("List my project on Sticky");
    expect(text).toContain("Permit2 approval");
    expect(text).toContain("Spender:0x2222222222222222222222222222222222222222");
    expect(text).toContain("Relayed request");
    expect(text).toContain("Calls it lets someone run, in order");
    expect(text).toContain("pay(uint256, address, uint256, address, uint256, string, bytes)");
    expect(text).toContain("plus the exact message and typed data your signatures commit to");
  });

  it("describes a message authorization on a call as a message", async () => {
    const payment = REVIEW_REQUESTS["pay with 721 metadata"].calls[0];
    const { TransactionReviewDialog } = await import("@/components/TransactionReviewDialog");
    const request = {
      kind: "authorization",
      calls: [payment],
      authorization: { kind: "message", message: "hello" },
    } as unknown as TransactionReviewRequest;
    act(() =>
      root.render(
        <TransactionReviewDialog
          pending={{ kind: "review", id: 1, model: modelOf(request) }}
          onFinish={() => {}}
        />,
      ),
    );
    const text = document.querySelector("dialog")?.textContent ?? "";
    expect(text).toContain("plus the exact message your signature commits to");
    expect(text).not.toContain("typed data");
  });

  it("refuses a request it cannot describe, and Close declines it", async () => {
    const payment = REVIEW_REQUESTS["pay with 721 metadata"].calls[0];
    const { TransactionReviewDialog } = await import("@/components/TransactionReviewDialog");
    const finished: unknown[] = [];
    const request = {
      calls: [payment],
      authorization: { amount: Number.NaN },
    } as unknown as TransactionReviewRequest;
    act(() =>
      root.render(
        <TransactionReviewDialog
          pending={{ kind: "review", id: 1, model: modelOf(request) }}
          onFinish={(approved) => finished.push(approved)}
        />,
      ),
    );
    const dialog = document.querySelector("dialog");
    expect(dialog?.textContent).toContain("Can't review this request");
    const close = [...(dialog?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Close",
    );
    act(() => close?.click());
    expect(finished).toEqual([false]);
  });
});
