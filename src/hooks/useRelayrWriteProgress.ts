"use client";

import { chainDisplayName } from "@/app/constants";
import { destinationStepStates } from "@/components/ui/TxSteps";
import type { RelayrDestinationProgress, RelayrSigningProgress } from "@/hooks/useReviewedRelayr";
import { useCallback, useState } from "react";

export function relayrDestinationLine(results: readonly RelayrDestinationProgress[]) {
  return results
    .map(
      ({ chainId, status }) =>
        `${chainDisplayName(chainId)} ${destinationStepStates[status].status.toLowerCase()}`,
    )
    .join(", ");
}

/** Transient feedback for a reviewed quote. The shared Relayr journal owns funding recovery. */
export function useRelayrWriteProgress() {
  const [message, onMessage] = useState<string | null>(null);
  const [signatures, setSignatures] = useState<Record<number, RelayrSigningProgress["phase"]>>({});
  const onSigning = useCallback(({ chainId, phase }: RelayrSigningProgress) => {
    setSignatures((previous) => ({ ...previous, [chainId]: phase }));
  }, []);
  const [fundingBundle, setFundingBundle] = useState<string | null>(null);
  const [results, onResults] = useState<readonly RelayrDestinationProgress[]>([]);
  const reset = useCallback(() => {
    onMessage(null);
    setSignatures({});
    setFundingBundle(null);
    onResults([]);
  }, []);

  const steps = (chainIds: readonly number[], feeLabel: string, quoted: boolean) => {
    const authorizationSteps = chainIds.map((chainId) => ({
      title: `Sign the authorization on ${chainDisplayName(chainId)}`,
      state:
        quoted || signatures[chainId] === "signed"
          ? ("complete" as const)
          : signatures[chainId] === "signing"
            ? ("active" as const)
            : ("pending" as const),
    }));
    const fee = {
      title: feeLabel,
      status: fundingBundle ? "Submitted" : undefined,
      state: quoted ? ("active" as const) : ("pending" as const),
    };
    const destinations = fundingBundle
      ? chainIds.map((chainId) => {
          const status = results.find((result) => result.chainId === chainId)?.status ?? "pending";
          return {
            title: chainDisplayName(chainId),
            ...destinationStepStates[status],
          };
        })
      : [];
    return [...authorizationSteps, fee, ...destinations];
  };
  return {
    message,
    onMessage,
    onSigning,
    fundingBundle,
    setFundingBundle,
    onResults,
    reset,
    steps,
  };
}
