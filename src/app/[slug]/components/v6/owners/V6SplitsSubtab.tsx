"use client";

import { chainDisplayName, RESERVED_TOKEN_SPLIT_GROUP_ID } from "@/app/constants";
import { ChainLogo } from "@/components/ChainLogo";
import { EthereumAddress } from "@/components/EthereumAddress";
import { TableSkeleton } from "@/components/loading/LoadingSkeletons";
import { StickyRecipient } from "@/components/sticky/StickyRecipient";
import { TokenAmount } from "@/components/TokenAmount";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAllRulesetsByChain } from "@/hooks/useAllRulesetsByChain";
import { useCompleteProjectPermissions } from "@/hooks/useCompleteBendystrawLists";
import { useHydrated } from "@/hooks/useHydrated";
import { useJBChainId, useJBContractContext, useJBTokenContext } from "@/lib/nana/project";
import type { JBChainId } from "@/lib/nana/types";
import { pickRevnetOperator } from "@/lib/revnetOperator";
import { DISTRIBUTION_CALLER, isCallerSplit } from "@/lib/split-recipient";
import { isStickyHook } from "@/lib/sticky";
import { formatTokenSymbol } from "@/lib/utils";
import {
  formatUnits,
  JB_CHAINS,
  jbControllerAbi,
  JBCoreContracts,
  jbDirectoryAbi,
  jbSplitsAbi,
  SPLITS_TOTAL_PERCENT,
} from "@bananapus/nana-sdk-core";
import { useState } from "react";
import { twJoin } from "tailwind-merge";
import { isAddress, zeroAddress } from "viem";
import { useReadContracts } from "wagmi";
import { ChangeSplitRecipientsDialog } from "../../../owners/components/ChangeSplitRecipientsDialog";
import { DistributeReservedTokensButton } from "../../../owners/components/DistributeReservedTokensButton";
import { currentStageIndex, effectiveSplitPercent } from "../../../owners/components/splitsLib";
import { ProjectItem } from "../shared";

const BURN_SENTINEL = "0x000000000000000000000000000000000000dead";

type Split = {
  beneficiary: `0x${string}`;
  hook: `0x${string}`;
  percent: number;
  /** A Sticky split's holder group; otherwise the project the split pays. */
  projectId: bigint;
};

/**
 * Splits subtab, every chain inline (jbm-v6 presentation, website/
 * renderOwnersSplits data): the operator, stage tabs, and per-chain split
 * tables for the selected stage. A split routed to a hook shows the hook's
 * address (the beneficiary is unused there); the 0xdead beneficiary is the
 * burn sentinel.
 */
export function V6SplitsSubtab({ projects }: { projects: ProjectItem[] }) {
  // Persisted rulesets may restore before this streamed subtab hydrates.
  const hydrated = useHydrated();
  const { projectId, contractAddress } = useJBContractContext();
  const chainId = useJBChainId();
  const { token } = useJBTokenContext();
  const tokenSymbol = formatTokenSymbol(token);

  // null until the user picks a tab: the current stage is selected by default.
  const [chosenStageIdx, setSelectedStageIdx] = useState<number | null>(null);

  const chains = projects
    .filter((p) => Boolean(JB_CHAINS[p.chainId as JBChainId]))
    .map((p) => ({ chainId: p.chainId as JBChainId, projectId: p.projectId }));

  // The real operator (bendystraw permissionHolders isRevnetOperator) — NOT the
  // first split's beneficiary, which is zero when the split routes to a hook.
  const operatorQuery = useCompleteProjectPermissions({
    chainId: Number(chainId),
    projectId: Number(projectId),
    version: 6,
    isRevnetOperator: true,
  });
  const operator = pickRevnetOperator(operatorQuery.data ?? []);

  // Each chain's ruleset list (chronological). Stage tabs follow the context
  // chain; per-chain reads use each chain's own ruleset id at that index.
  const rulesetReads = useAllRulesetsByChain(chains);

  type RulesetRow = { id: number; start: number; metadata: bigint };
  const rulesetsByChain = new Map<number, RulesetRow[]>();
  chains.forEach((c) => {
    const result = rulesetReads.data?.[Number(c.chainId)];
    if (result) {
      rulesetsByChain.set(Number(c.chainId), result as unknown as RulesetRow[]);
    }
  });

  const homeRulesets = rulesetsByChain.get(Number(chainId)) ?? [];
  const currentStageIdx = currentStageIndex(homeRulesets);
  const selectedStageIdx = chosenStageIdx ?? currentStageIdx;

  // Reserved percent (the stage's split limit) comes from the ruleset metadata:
  // bits 4-19 hold reservedPercent out of 10_000, so 2.5% is 250. It stays in
  // those units until the last division so fractional limits survive.
  const splitLimitBps = (() => {
    const metadata = homeRulesets[selectedStageIdx]?.metadata;
    if (metadata === undefined) return undefined;
    return (metadata >> 4n) & 0xffffn;
  })();
  const splitLimitLabel = splitLimitBps === undefined ? undefined : formatUnits(splitLimitBps, 2);

  // Only chains that actually HAVE a ruleset at the selected index can be read.
  // `useReadContracts` cannot disable an individual entry, so a `?? 0n` id would not
  // "disable the read" — it would execute `splitsOf(pid, 0, …)`, and ruleset 0 is the
  // FALLBACK group. Stage tabs index off the home chain's list, and another chain's list
  // can be shorter (or empty), so building the batch from the resolved ids is the only
  // way to keep a different group's recipients from rendering as this stage's splits.
  const readableChains = chains.filter(
    (c) => rulesetsByChain.get(Number(c.chainId))?.[selectedStageIdx] !== undefined,
  );
  const readIndexByChain = new Map(readableChains.map((c, index) => [Number(c.chainId), index]));

  // Per-chain splits + pending balances for the selected stage.
  const splitReads = useReadContracts({
    contracts: readableChains.map((c) => {
      const ruleset = rulesetsByChain.get(Number(c.chainId))![selectedStageIdx];
      return {
        chainId: c.chainId,
        address: contractAddress(JBCoreContracts.JBSplits, c.chainId),
        abi: jbSplitsAbi,
        functionName: "splitsOf" as const,
        args: [BigInt(c.projectId), BigInt(ruleset.id), RESERVED_TOKEN_SPLIT_GROUP_ID] as const,
      };
    }),
    query: { enabled: readableChains.length > 0 },
  });

  // Distribution always uses each destination's live controller/current ruleset,
  // independently of the historical stage whose split table is being viewed.
  const controllerReads = useReadContracts({
    contracts: chains.map((project) => ({
      chainId: project.chainId,
      address: contractAddress(JBCoreContracts.JBDirectory, project.chainId),
      abi: jbDirectoryAbi,
      functionName: "controllerOf" as const,
      args: [BigInt(project.projectId)] as const,
    })),
    query: { enabled: chains.length > 0 },
  });
  const pendingTargets = chains.flatMap((project, index) => {
    const result = controllerReads.data?.[index];
    const controller = result?.status === "success" ? result.result : undefined;
    return typeof controller === "string" && isAddress(controller) && controller !== zeroAddress
      ? [{ ...project, controller }]
      : [];
  });
  const pendingReads = useReadContracts({
    contracts: pendingTargets.map((project) => ({
      chainId: project.chainId,
      address: project.controller,
      abi: jbControllerAbi,
      functionName: "pendingReservedTokenBalanceOf" as const,
      args: [BigInt(project.projectId)] as const,
    })),
    query: { enabled: pendingTargets.length > 0 },
  });
  const pendingByProject = new Map(
    pendingTargets.map((project, index) => {
      const result = pendingReads.data?.[index];
      return [
        `${project.chainId}:${project.projectId}`,
        result?.status === "success" ? (result.result as bigint) : undefined,
      ] as const;
    }),
  );

  // The balance reads can only start once the controller reads have landed.
  const pendingLoading = controllerReads.isLoading || pendingReads.isLoading;

  if (!hydrated) return <TableSkeleton rows={4} columns={3} />;

  return (
    <div>
      {rulesetReads.isLoading ? <TableSkeleton rows={4} columns={3} /> : null}
      <p className="text-md text-black font-light italic mb-2">
        Splits send a share of new tokens to the recipients listed below. The revnet operator can
        change the recipients, but cannot raise a stage&apos;s fixed share.
      </p>

      <div className="text-sm font-medium text-zinc-500 mt-2 border-l border-zinc-300 pl-2 py-1">
        Revnet operator is currently{" "}
        {operator ? (
          <EthereumAddress
            address={operator as `0x${string}`}
            chain={chainId ? JB_CHAINS[chainId].chain : undefined}
            short
            withEnsName
          />
        ) : (
          <Skeleton className="inline-block h-3 w-28 align-middle" />
        )}
      </div>

      <div className="flex gap-4 my-2">
        {homeRulesets.map((ruleset, idx) => (
          <Button
            variant={selectedStageIdx === idx ? "tab-selected" : "bottomline"}
            className={twJoin("text-md text-zinc-400", selectedStageIdx === idx && "text-inherit")}
            key={String(ruleset.id)}
            aria-pressed={selectedStageIdx === idx}
            onClick={() => setSelectedStageIdx(idx)}
          >
            Stage {idx + 1}
            {idx === currentStageIdx && (
              <>
                <span
                  aria-hidden
                  className="rounded-full h-2 w-2 bg-orange-400 border-[2px] border-orange-200 ml-1"
                />
                <span className="sr-only">, current stage</span>
              </>
            )}
          </Button>
        ))}
      </div>

      {splitLimitLabel !== undefined && (
        <div className="text-sm font-medium text-zinc-500 mb-4">
          The split limit for this stage is {splitLimitLabel}%
        </div>
      )}

      <DistributeReservedTokensButton
        projects={chains.map((project) => ({
          ...project,
          projectId: BigInt(project.projectId),
          pending: pendingByProject.get(`${project.chainId}:${project.projectId}`),
        }))}
        pendingLoading={pendingLoading}
        tokenSymbol={tokenSymbol}
        onSuccess={() => {
          void pendingReads.refetch();
        }}
      />

      <div className="flex flex-col gap-6">
        {chains.map((c) => {
          const readIdx = readIndexByChain.get(Number(c.chainId));
          const hasStage = readIdx !== undefined;
          const splitsResult = hasStage ? splitReads.data?.[readIdx] : undefined;
          const splits =
            splitsResult?.status === "success" ? (splitsResult.result as readonly Split[]) : null;
          const pending = pendingByProject.get(`${c.chainId}:${c.projectId}`);

          return (
            <div key={c.chainId}>
              <div className="flex items-center gap-2 mb-2 text-sm font-medium">
                <ChainLogo chainId={c.chainId} />
                {chainDisplayName(c.chainId)}
              </div>
              <div>
                <div>
                  <Table className="max-sm:block">
                    <TableHeader className="max-sm:hidden">
                      <TableRow>
                        <TableHead className="w-auto md:w-1/2">Account</TableHead>
                        <TableHead>Percentage</TableHead>
                        <TableHead>Pending splits</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="max-sm:block">
                      {!hasStage ? (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-zinc-400">
                            This chain has no stage {selectedStageIdx + 1}.
                          </TableCell>
                        </TableRow>
                      ) : splitReads.isLoading ? (
                        Array.from({ length: 3 }, (_, index) => (
                          <TableRow key={index}>
                            <TableCell>
                              <Skeleton className="h-3 w-32" />
                            </TableCell>
                            <TableCell>
                              <Skeleton className="h-3 w-24" />
                            </TableCell>
                            <TableCell>
                              <Skeleton className="h-3 w-28" />
                            </TableCell>
                          </TableRow>
                        ))
                      ) : !splits ? (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-zinc-400">
                            Couldn&apos;t load this chain&apos;s splits.
                          </TableCell>
                        </TableRow>
                      ) : splits.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-zinc-400">
                            No splits on this chain.
                          </TableCell>
                        </TableRow>
                      ) : (
                        splits.map((split, i) => {
                          const routesToHook = split.hook.toLowerCase() !== zeroAddress;
                          const isBurn = split.beneficiary.toLowerCase() === BURN_SENTINEL;
                          const shown = routesToHook ? split.hook : split.beneficiary;
                          return (
                            <TableRow
                              key={`${shown}-${i}`}
                              className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:py-2"
                            >
                              <TableCell className="max-sm:block max-sm:min-w-0 max-sm:px-0 max-sm:py-1 max-sm:col-span-2">
                                {isStickyHook(split.hook, c.chainId) ? (
                                  <span className="text-sm">
                                    <StickyRecipient split={split} chainId={c.chainId} />
                                  </span>
                                ) : isCallerSplit(split) ? (
                                  // Nobody is named: whoever sends the distribution gets it.
                                  <span className="text-sm">{DISTRIBUTION_CALLER}</span>
                                ) : (
                                  <span className="inline-flex items-center gap-2 text-sm">
                                    <EthereumAddress
                                      address={shown}
                                      chain={JB_CHAINS[c.chainId].chain}
                                      short
                                      withEnsAvatar
                                      withEnsName
                                    />
                                    {routesToHook && <span className="text-zinc-400">(hook)</span>}
                                    {isBurn && !routesToHook && (
                                      <span className="text-zinc-400">(burn)</span>
                                    )}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="max-sm:block max-sm:min-w-0 max-sm:px-0 max-sm:py-1">
                                <span className="block text-xs text-zinc-500 sm:hidden">
                                  Percentage
                                </span>
                                {splitLimitBps !== undefined ? (
                                  <>
                                    {effectiveSplitPercent(BigInt(split.percent), splitLimitBps)}%
                                    <span className="text-zinc-500 ml-2">
                                      ({formatUnits(BigInt(split.percent), 7)}% of limit)
                                    </span>
                                  </>
                                ) : (
                                  `${formatUnits(BigInt(split.percent), 7)}% of limit`
                                )}
                              </TableCell>
                              <TableCell className="max-sm:block max-sm:min-w-0 max-sm:px-0 max-sm:py-1">
                                <span className="block text-xs text-zinc-500 sm:hidden">
                                  Pending splits
                                </span>
                                {pending !== undefined ? (
                                  // THIS split's share of the chain's pending reserved balance.
                                  <TokenAmount
                                    value={
                                      (pending * BigInt(split.percent)) /
                                      BigInt(SPLITS_TOTAL_PERCENT)
                                    }
                                    decimals={18}
                                    symbol={tokenSymbol}
                                  />
                                ) : pendingLoading ? (
                                  <Skeleton className="h-3 w-20" />
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {chainId && homeRulesets[selectedStageIdx] && (
        <div className="mt-4">
          <ChangeSplitRecipientsDialog
            stageIdx={selectedStageIdx}
            initialChainId={chainId}
            splitLimit={splitLimitBps && splitLimitLabel ? `${splitLimitLabel}%` : undefined}
          />
        </div>
      )}
    </div>
  );
}
