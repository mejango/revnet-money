"use client";

import type { ChainPayment } from "@/lib/nana/types";
import {
  relayrPaymentOptions,
  relayrUnaffordable,
  type FundingChainOption,
} from "@/lib/transaction-review";
import { useEffect, useState } from "react";
import { useAccount, useConfig } from "wagmi";

type Choice = {
  value: number | null;
  onValueChange: (chainId: number | null) => void;
  disabled?: boolean;
};

/**
 * Where a Relayr quote is paid: every quoted chain with its price, none
 * preselected. A chain marked unaffordable stays listed and cannot be chosen.
 */
export function RelayrPaymentSelect({
  options,
  value,
  onValueChange,
  disabled = false,
  children,
}: Choice & { options: readonly FundingChainOption[]; children?: React.ReactNode }) {
  return (
    <label className="block text-sm">
      Pay network fee on
      <select
        className="mt-2 block h-11 w-full max-w-sm border border-melon-300 bg-white px-3 pr-10 disabled:opacity-50"
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onValueChange(Number(event.target.value))}
      >
        <option value="" disabled>
          Choose a chain
        </option>
        {options.map((option) => (
          <option key={option.chainId} value={option.chainId} disabled={option.unaffordable}>
            {option.label}
            {option.unaffordable ? ", not enough ETH" : ""}
          </option>
        ))}
      </select>
      {children}
    </label>
  );
}

const UNKNOWN: { short: ReadonlySet<number>; line: string | null } = {
  short: new Set(),
  line: null,
};

/** The select for a quote's own payments: the chains the connected wallet cannot pay on are marked here. */
export function RelayrQuotePaymentSelect({
  payments,
  ...choice
}: Choice & { payments: readonly ChainPayment[] }) {
  const { address } = useAccount();
  const config = useConfig();
  const [funds, setFunds] = useState(UNKNOWN);
  const quoted = payments.map((payment) => `${payment.chain}:${payment.amount}`).join();
  useEffect(() => {
    setFunds(UNKNOWN);
    if (!address) return;
    let current = true;
    relayrUnaffordable(config, payments, address).then(
      (short) => current && setFunds({ short, line: null }),
      (refusal: unknown) =>
        current &&
        setFunds({
          short: new Set(payments.map((payment) => payment.chain)),
          line: refusal instanceof Error ? refusal.message : null,
        }),
    );
    return () => {
      current = false;
    };
    // The quote's chains and prices and the wallet, not the identity of an array or of the app's one config.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoted, address]);
  // A chain chosen before its balance was read is let go, unless the choice is locked: a payment already sent keeps its chain.
  const { value, onValueChange, disabled } = choice;
  const chosenShort = !disabled && value !== null && funds.short.has(value);
  useEffect(() => {
    if (chosenShort) onValueChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenShort]);
  return (
    <RelayrPaymentSelect options={relayrPaymentOptions(payments, funds.short)} {...choice}>
      {funds.line ? (
        <span role="alert" className="mt-2 block text-red-700">
          {funds.line}
        </span>
      ) : null}
    </RelayrPaymentSelect>
  );
}
