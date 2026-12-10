import { PAY_FLOW_START, payFlow, payFlowView } from "@/app/[slug]/components/v6/pay/payFlow";
import { paymentShareText, payReceiptView } from "@/app/[slug]/components/v6/pay/PayReceipt";
import {
  confirmedPay,
  executedReceipt,
  payReceiptContext,
  type PaidReceipt,
} from "@/app/[slug]/components/v6/pay/payReceiptContext";
import {
  V6PayConfirmDialog,
  type PreparedV6Pay,
} from "@/app/[slug]/components/v6/pay/V6PayConfirmDialog";
import { chainDisplayName } from "@/app/constants";
import { JBCoreContracts, jbV6ContractAddress, USDC_ADDRESSES } from "@bananapus/nana-sdk-core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Address, Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A confirmed payment's receipt: labels are frozen with the prepared payment, every outcome comes
// from the decoder's proof of the executed logs, and anything unproven falls back to less. The
// decoder has its own tests; here it is a stand-in that says what the logs prove.

const PAYER = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const HOOK = "0x4444444444444444444444444444444444444444" as Address;
const ELSEWHERE = "0x3333333333333333333333333333333333333333" as Address;
const MULTI = jbV6ContractAddress[JBCoreContracts.JBMultiTerminal][1] as Address;
const SENT = `0x${"ab".repeat(32)}` as Hex;
const EXECUTED = `0x${"cd".repeat(32)}` as Hex;
const PROPOSAL = `0x${"ef".repeat(32)}` as Hex;
const CHAIN = chainDisplayName(1);

const mocks = vi.hoisted(() => ({ outcomes: vi.fn() }));
vi.mock("@/app/[slug]/components/v6/pay/payReceiptEvidence", () => ({
  confirmedPayOutcomes: mocks.outcomes,
}));
vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useAccount: () => ({ address: "0x1111111111111111111111111111111111111111" }),
}));
vi.mock("@/app/[slug]/components/PayCard/SelectedSuckerContext", () => ({
  useSelectedSucker: () => ({ selectedSucker: { peerChainId: 1, projectId: 7n } }),
}));

const frozen = (over: Partial<Parameters<typeof payReceiptContext>[0]> = {}) =>
  payReceiptContext({
    chainId: 1,
    projectId: 7n,
    projectName: "  Bananapus  ",
    tokenSymbol: "NANA",
    payer: PAYER,
    beneficiary: PAYER,
    entry: MULTI,
    routed: false,
    attachedTerminals: [MULTI],
    shop: { hook: HOOK, pricingDecimals: 6, pricingSymbol: "USDC" },
    items: [{ tierId: 1n, name: "Hat", imageUri: "https://example.test/hat.png" }],
    ...over,
  });

/** A 1 ETH payment with the direct receipt context, unless `over` says otherwise. */
const prepared = (over: Record<string, unknown> = {}) =>
  ({
    identity: "a",
    mode: "pay",
    chainId: 1,
    amount: 10n ** 18n,
    token: { symbol: "ETH", decimals: 18 },
    receipt: frozen(),
    ...over,
  }) as PreparedV6Pay;

const RECEIPT: PaidReceipt = { status: "success", transactionHash: EXECUTED, logs: [] };
const OUTCOME = {
  beneficiary: PAYER,
  paid: 98n * 10n ** 16n,
  tokens: 1234n * 10n ** 18n,
  mints: [
    { tierId: 1n, quantity: 2 },
    { tierId: 9n, quantity: 1 },
  ],
  credits: 1_500_000n,
};
const OWN = { receipt: RECEIPT, matches: true };

beforeEach(() => {
  mocks.outcomes.mockReset().mockReturnValue(null);
});
afterEach(cleanup);

describe("the receipt context frozen with a prepared payment", () => {
  it("scopes a direct payment's proof to the protocol's own terminal, the active shop and the chain's project token", () => {
    const context = frozen({ memo: "gm" });
    expect(context).toMatchObject({ projectId: 7n, projectName: "Bananapus", routed: false });
    expect(context.scope).toEqual({
      chainId: 1,
      projectId: 7n,
      terminal: MULTI,
      payer: PAYER,
      beneficiary: PAYER,
      memo: "gm",
      shopHook: HOOK,
    });
    expect(context.shop).toEqual({ pricingDecimals: 6, pricingSymbol: "USDC" });
  });

  it("scopes no proof to a terminal it does not know, and substitutes none", () => {
    expect(frozen({ entry: ELSEWHERE, attachedTerminals: [ELSEWHERE] }).scope).toBeNull();
    // A routed payment through an entry that is not a known router, though the terminal is attached.
    expect(
      frozen({ entry: ELSEWHERE, routed: true, attachedTerminals: [MULTI, ELSEWHERE] }).scope,
    ).toBeNull();
  });

  it("falls back to the project's number without a name, and leaves an unread token and shop out", () => {
    const context = frozen({ projectName: undefined, shop: null });
    expect(context.projectName).toBeNull();
    expect(context.scope).not.toHaveProperty("projectToken");
    expect(context.scope).not.toHaveProperty("shopHook");
    expect(payReceiptView(prepared({ receipt: context }), OWN)?.project).toBe("Project #7");
    expect(frozen({ projectName: "   " }).projectName).toBeNull();
  });
});

describe("how a run that ended done is confirmed", () => {
  it("links the execution the receipt names, not the hash that was submitted", () => {
    expect(confirmedPay({ identity: "a" }, RECEIPT, { identity: "a", hash: SENT })).toEqual({
      type: "done",
      receipt: RECEIPT,
      matches: true,
      hash: EXECUTED,
    });
  });

  it("never counts a Safe proposal's hash, a reverted or an unread receipt as a transaction", () => {
    // A followed Safe proposal whose execution receipt was not read.
    expect(confirmedPay({ identity: "a" }, null, { identity: "a", hash: null }).hash).toBeNull();
    expect(executedReceipt({ ...RECEIPT, status: "reverted" })).toBeNull();
    expect(executedReceipt({ status: "success", safeTxHash: PROPOSAL })).toBeNull();
    expect(executedReceipt(undefined)).toBeNull();
  });

  it("does not take an earlier payment's success for the payment on screen", () => {
    // Nothing submitted by this card, or another payment was.
    expect(confirmedPay({ identity: "b" }, undefined, null)).toMatchObject({
      matches: false,
      hash: null,
    });
    expect(confirmedPay({ identity: "b" }, RECEIPT, { identity: "a", hash: SENT })).toMatchObject({
      matches: false,
      hash: EXECUTED,
    });
  });

  it("replaces a proposal's hash in the flow with the execution's, or with none", () => {
    const proposed = [
      { type: "open" } as const,
      { type: "prepared", prepared: prepared() } as const,
      { type: "send", phase: "signing" } as const,
      { type: "proposed", hash: PROPOSAL, approval: false } as const,
    ].reduce(payFlow, PAY_FLOW_START);
    expect(payFlowView(proposed).confirmed).toBeNull();
    const done = payFlow(proposed, confirmedPay(prepared(), null, { identity: "a", hash: null }));
    expect(payFlowView(done)).toMatchObject({
      phase: "success",
      txHash: undefined,
      confirmed: { receipt: null, matches: true },
    });
  });
});

describe("a confirmed payment's receipt", () => {
  it("shows what the logs prove: the amount the terminal took, tokens, minted items and credits", () => {
    mocks.outcomes.mockReturnValue(OUTCOME);
    const context = frozen();
    const view = payReceiptView(prepared({ receipt: context }), OWN);
    expect(mocks.outcomes).toHaveBeenCalledWith(RECEIPT, context.scope);
    expect(view).toEqual({
      project: "Bananapus",
      chain: CHAIN,
      proven: true,
      // What the terminal recorded, not the 1 ETH that was sent.
      amount: { label: "Paid", value: "0.98 ETH" },
      tokens: { value: "1,234 NANA", exact: "1234 NANA" },
      items: [
        { tierId: "1", quantity: 2, name: "Hat", imageUri: "https://example.test/hat.png" },
        // A tier the frozen cart never held takes no label from it.
        { tierId: "9", quantity: 1, name: "Item #9", imageUri: undefined },
      ],
      // In the shop's own units, to the last one.
      credits: "1.5 USDC",
      beneficiary: null,
    });
  });

  it("names a beneficiary who is not the payer", () => {
    mocks.outcomes.mockReturnValue({ ...OUTCOME, beneficiary: OTHER });
    expect(payReceiptView(prepared(), OWN)?.beneficiary).toBe(OTHER);
  });

  it("shows the terminal's verified currency and amount on a partial routed fill", () => {
    const routed = { ...frozen(), routed: true };
    const receive = () => payReceiptView(prepared({ receipt: routed }), OWN)?.amount;
    mocks.outcomes.mockReturnValue({ ...OUTCOME, paid: 700_000n });
    expect(receive()).toBeNull();
    mocks.outcomes.mockReturnValue({
      ...OUTCOME,
      paid: 700_000n,
      currency: { token: USDC_ADDRESSES[1], decimals: 6 },
    });
    expect(receive()).toEqual({ label: "Paid", value: "0.7 USDC" });
  });

  it("claims only the sent amount when its own direct payment's logs prove nothing", () => {
    for (const [context, receipt] of [
      // No matching Pay, no trusted terminal to read against, and no receipt read at all.
      [frozen(), RECEIPT],
      [frozen({ entry: ELSEWHERE }), RECEIPT],
      [frozen(), null],
    ] as const) {
      expect(
        payReceiptView(prepared({ receipt: context }), { receipt, matches: true }),
      ).toMatchObject({
        proven: false,
        amount: { label: "Sent", value: "1 ETH" },
        tokens: null,
        items: [],
        credits: null,
      });
    }
    // Only a receipt with a scope is ever decoded.
    expect(mocks.outcomes).toHaveBeenCalledTimes(1);
  });

  it("falls back the same way when the decoder throws on the logs", () => {
    mocks.outcomes.mockImplementation(() => {
      throw new Error("malformed log");
    });
    expect(payReceiptView(prepared(), OWN)?.proven).toBe(false);
  });

  it("is the plain confirmation for an earlier payment, whatever its logs prove, and for add to balance", () => {
    mocks.outcomes.mockReturnValue(OUTCOME);
    // The payment on screen is not the one that confirmed: none of its details are attached.
    expect(payReceiptView(prepared(), { receipt: RECEIPT, matches: false })).toBeNull();
    expect(payReceiptView(prepared({ receipt: undefined }), OWN)).toBeNull();
    expect(payReceiptView(prepared({ mode: "addbalance" }), OWN)).toBeNull();
    expect(payReceiptView(null, OWN)).toBeNull();
    expect(mocks.outcomes).not.toHaveBeenCalled();
  });

  it("shows no mints or credits without the active shop's units, and no zero rows", () => {
    mocks.outcomes.mockReturnValue(OUTCOME);
    expect(payReceiptView(prepared({ receipt: frozen({ shop: null }) }), OWN)).toMatchObject({
      items: [],
      credits: null,
    });
    // The buyback's return could not be attributed, and nothing was minted or credited.
    mocks.outcomes.mockReturnValue({ ...OUTCOME, tokens: null, mints: [], credits: 0n });
    expect(payReceiptView(prepared(), OWN)).toMatchObject({
      tokens: null,
      items: [],
      credits: null,
    });
  });
});

describe("the confirm dialog once the payment is confirmed", () => {
  const dialog = (props: Partial<Parameters<typeof V6PayConfirmDialog>[0]> = {}) => {
    const onDone = vi.fn();
    render(
      <V6PayConfirmDialog
        open
        onOpenChange={vi.fn()}
        prepared={prepared()}
        phase="success"
        mode="pay"
        error={null}
        projectTokenSymbol="NANA"
        txHash={EXECUTED}
        confirmed={OWN}
        onConfirm={vi.fn()}
        onDone={onDone}
        {...props}
      />,
    );
    return onDone;
  };

  it("renders the receipt with a horizontal item strip, Done and the execution's explorer link", () => {
    mocks.outcomes.mockReturnValue({
      ...OUTCOME,
      mints: Array.from({ length: 12 }, (_, index) => ({
        tierId: BigInt(index + 1),
        quantity: index === 0 ? 2 : 1,
      })),
    });
    const onDone = dialog();
    const confirmed = screen.getByRole("dialog", { name: "Payment confirmed" });
    within(confirmed).getByText("Bananapus");
    expect(within(confirmed).getByText(/paid on/)).toHaveTextContent(`0.98 ETH paid on ${CHAIN}`);
    expect(within(confirmed).getByText("Tokens received").nextElementSibling).toHaveTextContent(
      "1,234 NANA",
    );
    expect(within(confirmed).getByText("Shop credits earned").nextElementSibling).toHaveTextContent(
      "1.5 USDC",
    );
    // Proven, so nothing vaguer is said, and no beneficiary is named for the payer themself.
    expect(within(confirmed).queryByText("Your payment went through.")).toBeNull();
    expect(within(confirmed).queryByText(/Beneficiary/)).toBeNull();

    const items = within(confirmed).getByRole("list", { name: "Minted items" });
    expect(within(items).getAllByRole("listitem")).toHaveLength(12);
    // Every purchased item is in a single keyboard-scrollable row.
    expect(items).toHaveClass("flex-nowrap", "overflow-x-auto");
    expect(items.querySelector("img")).toHaveClass("receipt-item-art");
    expect(items).toHaveAttribute("tabindex", "0");
    expect(within(items).getAllByRole("listitem")[0]).toHaveTextContent("2 × Hat");
    // Artwork only where the frozen cart had it; the rest show their tier number.
    expect(items.querySelectorAll("img")).toHaveLength(1);
    within(items).getByText("#12");

    expect(within(confirmed).getByRole("link", { name: "View transaction" })).toHaveAttribute(
      "href",
      expect.stringContaining(EXECUTED),
    );
    fireEvent.click(within(confirmed).getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("shares the executed amount and minted items, linking a single tier directly", () => {
    mocks.outcomes.mockReturnValue({ ...OUTCOME, mints: [{ tierId: 1n, quantity: 2 }] });
    dialog();
    fireEvent.click(screen.getByRole("button", { name: "Share payment" }));
    const sheet = screen.getByRole("dialog", { name: "Share payment" });
    const items = within(sheet).getByRole("list", { name: "Minted items" });
    expect(within(items).getByText("2 × Hat").tagName).toBe("FIGCAPTION");
    expect(items.querySelector("img")).toHaveAttribute("src", "https://example.test/hat.png");
    expect(
      within(sheet)
        .getByText("Just paid Bananapus 0.98 ETH and got 2 × Hat on Revnet.")
        .compareDocumentPosition(items) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(sheet).queryByAltText("Revnet")).toBeNull();
    const post = new URL(
      within(sheet).getByRole("link", { name: "Post on X" }).getAttribute("href")!,
    );
    expect(post.searchParams.get("text")).toBe(
      "Just paid Bananapus 0.98 ETH and got 2 × Hat on Revnet.",
    );
    expect(new URL(post.searchParams.get("url")!).pathname).toBe("/eth:7/shop");
    expect(new URL(post.searchParams.get("url")!).search).toBe(`?item=1&hook=${HOOK}`);
  });

  it("keeps share text scoped to the confirmed payment and its beneficiary", () => {
    const view = payReceiptView(prepared(), OWN)!;
    expect(paymentShareText(view)).toBe("Just supported Bananapus on Revnet.");
    const paid = {
      ...view,
      project: "Banny Network",
      amount: { label: "Paid" as const, value: "0.01 ETH" },
      items: [{ tierId: "5", name: "Work Station", quantity: 1 }],
    };
    expect(paymentShareText(paid)).toBe(
      "Just paid Banny Network 0.01 ETH and got a Work Station on Revnet.",
    );
    expect(paymentShareText({ ...paid, beneficiary: OTHER })).toBe(
      "Just paid Banny Network 0.01 ETH and sent a Work Station to another wallet on Revnet.",
    );
  });

  it("keeps more share destinations available without native sharing", () => {
    dialog();
    fireEvent.click(screen.getByRole("button", { name: "Share payment" }));
    const sheet = screen.getByRole("dialog", { name: "Share payment" });
    expect(within(sheet).queryByRole("list")).toBeNull();
    expect(sheet.querySelector("img")).toBeNull();
    expect(within(sheet).queryByRole("link", { name: "Farcaster" })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "More options" }));
    expect(within(sheet).getByRole("link", { name: "Farcaster" })).toHaveAttribute(
      "href",
      expect.stringContaining("farcaster.xyz/~/compose"),
    );
    expect(within(sheet).getByRole("link", { name: "Email" })).toHaveAttribute(
      "href",
      expect.stringContaining("mailto:"),
    );
  });

  it("links no transaction when only a Safe proposal's hash was ever known", () => {
    dialog({ txHash: undefined, confirmed: { receipt: null, matches: true } });
    const confirmed = screen.getByRole("dialog", { name: "Payment confirmed" });
    within(confirmed).getByText("Your payment went through.");
    expect(within(confirmed).getByText(/sent on/)).toHaveTextContent(`1 ETH sent on ${CHAIN}`);
    expect(within(confirmed).queryByRole("link")).toBeNull();
    within(confirmed).getByRole("button", { name: "Done" });
  });

  it("keeps the plain confirmation for an earlier payment's success", () => {
    mocks.outcomes.mockReturnValue(OUTCOME);
    dialog({ confirmed: { receipt: RECEIPT, matches: false } });
    const confirmed = screen.getByRole("dialog", { name: "Payment confirmed" });
    within(confirmed).getByText("Your payment went through.");
    expect(within(confirmed).queryByText("Bananapus")).toBeNull();
    expect(within(confirmed).queryByText("Tokens received")).toBeNull();
    expect(within(confirmed).queryByRole("button", { name: "Share payment" })).toBeNull();
  });

  it("keeps add to balance's confirmation as it was", () => {
    dialog({ mode: "addbalance", prepared: prepared({ mode: "addbalance", receipt: undefined }) });
    const added = screen.getByRole("dialog", { name: "Added to the balance" });
    within(added).getByText("The balance grew. No tokens were minted.");
    expect(within(added).queryByText(/You supported/)).toBeNull();
    within(added).getByRole("link", { name: "View the transaction" });
    within(added).getByRole("button", { name: "Done" });
  });
});
