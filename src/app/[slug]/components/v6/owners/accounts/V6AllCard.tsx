"use client";

import { formatTokenSymbol } from "@/lib/utils";
import { ParticipantsPieChart } from "../../../../owners/components/ParticipantsPieChart";
import { ParticipantsTable } from "../../../../owners/components/ParticipantsTable";
import { useOwnersDistribution } from "./useOwnersDistribution";

/**
 * "All" card (website/ parity: renderOwnersAll): the holder distribution pie +
 * table, aggregated per account across every chain in the sucker group.
 */
export function V6AllCard() {
  const { token, totalOutstandingTokens, participants, totalLabel, isError } =
    useOwnersDistribution();

  return (
    <div className="@container">
      <p className="text-md text-black font-light italic mb-2">
        {formatTokenSymbol(token)} owners are accounts who either paid in, received splits, received
        auto issuance, or traded for them on the market.
      </p>
      {isError ? (
        <p className="mb-3 text-sm text-red-600">Owner balances are temporarily unavailable.</p>
      ) : null}
      <div className="grid items-start gap-8 @4xl:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)]">
        <div className="min-w-0">
          <ParticipantsPieChart
            participants={participants}
            totalSupply={totalOutstandingTokens}
            token={token?.data}
            showOwnerCount
          />
          {totalLabel ? (
            <p className="-mt-4 text-center text-sm text-melon-700">Total: {totalLabel}</p>
          ) : null}
        </div>
        <div className="w-full min-w-0">
          <ParticipantsTable
            participants={participants}
            token={token?.data}
            totalSupply={totalOutstandingTokens}
            condensed
          />
        </div>
      </div>
      {participants.length > 0 ? (
        <p className="mt-4 text-sm text-melon-700">
          {participants.length} holder{participants.length === 1 ? "" : "s"} — ranked by balance, as
          shares of the balances tracked here
        </p>
      ) : null}
    </div>
  );
}
