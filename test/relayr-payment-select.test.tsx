import { RelayrPaymentSelect, RelayrQuotePaymentSelect } from "@/components/RelayrPaymentSelect";
import type { ChainPayment } from "@/lib/nana/types";
import { relayrPaymentOptions } from "@/lib/transaction-review";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ACCOUNT } from "./fixtures/revnet";

const mocks = vi.hoisted(() => ({
  account: undefined as string | undefined,
  config: {},
  unaffordable: vi.fn(),
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: mocks.account }),
  useConfig: () => mocks.config,
}));
vi.mock("@/lib/transaction-review", async (original) => ({
  ...(await original<typeof import("@/lib/transaction-review")>()),
  relayrUnaffordable: mocks.unaffordable,
}));

const payments = [
  { chain: 8453, amount: (10n ** 15n).toString() },
  { chain: 10, amount: (2n * 10n ** 15n).toString() },
] as ChainPayment[];

const options = () => screen.getAllByRole("option").slice(1) as HTMLOptionElement[];

beforeEach(() => {
  mocks.account = TEST_ACCOUNT;
  mocks.unaffordable.mockReset();
});

describe("RelayrPaymentSelect", () => {
  it("lists a quoted chain the wallet cannot pay on without letting it be chosen", async () => {
    mocks.unaffordable.mockResolvedValue(new Set([10]));
    render(<RelayrQuotePaymentSelect payments={payments} value={null} onValueChange={vi.fn()} />);

    expect(
      await screen.findByRole("option", { name: /Optimism .*, not enough ETH$/ }),
    ).toBeDisabled();
    expect(options()[0]).toBeEnabled();
    expect(options()[0]).toHaveTextContent(/^Base \(0\.001 ETH\)$/);
    expect(mocks.unaffordable).toHaveBeenCalledExactlyOnceWith(
      mocks.config,
      payments,
      TEST_ACCOUNT,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lets go of a chain chosen before it was known to be short", async () => {
    mocks.unaffordable.mockResolvedValue(new Set([10]));
    const onValueChange = vi.fn();
    render(
      <RelayrQuotePaymentSelect payments={payments} value={10} onValueChange={onValueChange} />,
    );

    await vi.waitFor(() => expect(onValueChange).toHaveBeenCalledExactlyOnceWith(null));
  });

  it("keeps a locked choice, whose payment may already be sent", async () => {
    mocks.unaffordable.mockResolvedValue(new Set([10]));
    const onValueChange = vi.fn();
    render(
      <RelayrQuotePaymentSelect
        payments={payments}
        value={10}
        onValueChange={onValueChange}
        disabled
      />,
    );

    await screen.findByRole("option", { name: /, not enough ETH$/ });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("says so when the wallet can pay on none of the quoted chains", async () => {
    mocks.unaffordable.mockRejectedValue(new Error("Not enough ETH to pay."));
    render(<RelayrQuotePaymentSelect payments={payments} value={null} onValueChange={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not enough ETH to pay.");
    expect(options().every((option) => option.disabled)).toBe(true);
  });

  it("checks nothing without a wallet, and shows options as they were given", () => {
    mocks.account = undefined;
    const { rerender } = render(
      <RelayrQuotePaymentSelect payments={payments} value={null} onValueChange={vi.fn()} />,
    );
    expect(options().every((option) => !option.disabled)).toBe(true);

    mocks.account = TEST_ACCOUNT;
    rerender(
      <RelayrPaymentSelect
        options={relayrPaymentOptions(payments, new Set([8453]))}
        value={null}
        onValueChange={vi.fn()}
      />,
    );
    expect(options().map((option) => option.disabled)).toEqual([true, false]);
    expect(mocks.unaffordable).not.toHaveBeenCalled();
  });
});
