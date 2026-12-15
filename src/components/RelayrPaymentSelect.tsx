"use client";

import type { FundingChainOption } from "@/lib/transaction-review";

/** Where a Relayr quote is paid: every quoted chain with its price, none preselected. */
export function RelayrPaymentSelect({
  options,
  value,
  onValueChange,
  disabled = false,
}: {
  options: readonly FundingChainOption[];
  value: number | null;
  onValueChange: (chainId: number) => void;
  disabled?: boolean;
}) {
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
          <option key={option.chainId} value={option.chainId}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
