"use client";

import { chainDisplayName } from "@/app/constants";
import { TxProgress } from "@/components/ui/TxProgress";
import { destinationStepStates } from "@/components/ui/TxSteps";
import type { BatchCallProgress } from "@/hooks/useMultichainBatch";
import { RELAYR_SIGNING_INTRO } from "@/lib/relayr-lines";
import { etherscanLink } from "@/lib/utils";
import { useState, type ComponentProps } from "react";

const states = {
  ...destinationStepStates,
  signing: { status: "Waiting for signature", state: "active" },
  signed: { status: "Authorization signed", state: "pending" },
  submitting: { status: "Wallet request started", state: "active" },
  proposed: { status: "Proposed to Safe", state: "pending" },
  skipped: { status: "Already handled", state: "complete" },
} as const;

export function useBatchCallProgress() {
  return useState<readonly BatchCallProgress[]>([]);
}

export function BatchTxProgress({
  progress,
  saved,
  steps,
  rows,
  ...props
}: Omit<ComponentProps<typeof TxProgress>, "activeIndex"> & {
  progress: readonly BatchCallProgress[] | null;
  saved?: { calls: readonly { chainId: number }[]; progress?: readonly BatchCallProgress[] };
}) {
  const calls = progress?.length ? progress : (saved?.progress ?? []);
  const actions = steps.length
    ? steps
    : (saved?.calls ?? []).map((call, index) => ({
        key: String(index),
        title: chainDisplayName(call.chainId),
      }));
  const funding = calls.flatMap(({ funding }) =>
    funding
      ? [
          {
            label: "Network-fee payment submitted",
            value: (
              <a
                className="underline"
                target="_blank"
                rel="noreferrer"
                href={etherscanLink(funding.hash, { type: "tx", chainId: funding.chainId })}
              >
                {chainDisplayName(funding.chainId)} {funding.hash.slice(0, 10)}…
              </a>
            ),
          },
        ]
      : [],
  );
  return (
    <TxProgress
      stepsIntro={
        calls.some(({ status }) => status === "signing" || status === "signed")
          ? RELAYR_SIGNING_INTRO
          : "Each transaction has its own result."
      }
      {...props}
      rows={[...(rows ?? []), ...funding]}
      activeIndex={-1}
      steps={actions.map((step, index) => {
        const chainId = calls[index]?.chainId ?? saved?.calls[index]?.chainId;
        return {
          ...step,
          ...(calls[index] ? states[calls[index].status] : {}),
          chainId,
          chainStatus: chainId === undefined ? undefined : chainStatus(calls, chainId),
        };
      })}
    />
  );
}

/** A chain whose calls ran in one relayed transaction: that transaction's status, linked. */
function chainStatus(calls: readonly BatchCallProgress[], chainId: number) {
  const mine = calls.filter((call) => call.chainId === chainId);
  const hashes = new Set(mine.map((call) => call.hash));
  const [hash] = hashes;
  if (mine.length < 2 || hashes.size !== 1 || !hash) return undefined;
  const status = mine.find((call) => call.status === "reverted")?.status ?? mine[0].status;
  const label = status in states ? states[status as keyof typeof states].status : undefined;
  return label ? (
    <a
      className="underline"
      target="_blank"
      rel="noreferrer"
      href={etherscanLink(hash, { type: "tx", chainId })}
    >
      {label}
    </a>
  ) : undefined;
}
