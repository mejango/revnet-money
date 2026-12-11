"use client";

import { ChainLogo } from "@/components/ChainLogo";
import { EthereumAddress } from "@/components/EthereumAddress";
import { SkeletonLines } from "@/components/ui/skeleton";
import { useCompleteProjectPermissions } from "@/hooks/useCompleteBendystrawLists";
import type { PermissionHolder } from "@/lib/bendystraw/types";
import {
  getJBContractAddress,
  JB_CHAINS,
  JBChainId,
  JBCoreContracts,
  jbProjectsAbi,
} from "@bananapus/nana-sdk-core";
import { useMemo } from "react";
import { Address, isAddress } from "viem";
import { useReadContracts } from "wagmi";
import {
  ChainProjectRow,
  type PermissionProject,
  revnetGrantsWhere,
  revnetOwnerAddress,
} from "./operatorLib";
import { OperatorSection } from "./OperatorSection";
import { permissionInfo } from "./permissionMeta";

type Grant = {
  operator: Address;
  /** The account that granted these powers — only effective while it still owns the project. */
  account: Address;
  isRevnetOperator: boolean;
  rows: PermissionHolder[];
  /** Union of granted permission ids across chains, ascending. */
  union: number[];
  /** True when a chain is missing the grant or the sets differ by chain. */
  differs: boolean;
  /** Scoped to project 0: applies to every project the grantor owns, not just this one. */
  wildcard: boolean;
};

function samePermissionSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const aa = [...a].sort((x, y) => x - y);
  const bb = [...b].sort((x, y) => x - y);
  return aa.every((value, index) => value === bb[index]);
}

export function aggregateGrants(items: PermissionHolder[], rows: PermissionProject[]): Grant[] {
  const groups = new Map<string, Grant>();
  for (const item of items) {
    const wildcard = item.projectId === 0;
    if (
      item.version !== 6 ||
      !rows.some(
        (row) =>
          row.chainId === item.chainId &&
          (wildcard || row.projectId === item.projectId) &&
          row.owner.toLowerCase() === item.account.toLowerCase(),
      )
    )
      continue;
    const permissions = (item.permissions ?? []).map(Number).filter((id) => id > 0);
    if (!permissions.length) continue; // stale/cleared grant — holds nothing
    if (!isAddress(item.operator)) continue;
    // Wildcard (projectId 0) grants stay a SEPARATE entry from project-scoped ones: they're distinct
    // grants with a wider blast radius, not two halves of the same authorization.
    const key = `${item.account.toLowerCase()}|${item.operator.toLowerCase()}|${wildcard ? "w" : "p"}`;
    const grant = groups.get(key) ?? {
      operator: item.operator as Address,
      account: item.account as Address,
      isRevnetOperator: false,
      rows: [],
      union: [],
      differs: false,
      wildcard,
    };
    const existing = grant.rows.find(
      (row) => row.chainId === item.chainId && row.projectId === item.projectId,
    );
    if (existing) {
      existing.permissions = [
        ...new Set([...(existing.permissions ?? []).map(Number), ...permissions]),
      ];
      existing.isRevnetOperator ||= Boolean(item.isRevnetOperator);
    } else {
      grant.rows.push({ ...item, permissions });
    }
    grant.isRevnetOperator ||= Boolean(item.isRevnetOperator);
    grant.union = [...new Set([...grant.union, ...permissions])].sort((a, b) => a - b);
    groups.set(key, grant);
  }
  for (const grant of groups.values()) {
    const first = (grant.rows[0]?.permissions ?? []).map(Number).filter((id) => id > 0);
    // Wildcard grants carry projectId 0, so coverage is only meaningful per chain for them.
    const covered = new Set(
      grant.rows.map((row) =>
        grant.wildcard ? String(row.chainId) : `${row.chainId}:${row.projectId}`,
      ),
    );
    grant.differs =
      rows.some(
        (row) =>
          !covered.has(grant.wildcard ? String(row.chainId) : `${row.chainId}:${row.projectId}`),
      ) ||
      grant.rows.some(
        (row) =>
          !samePermissionSet(
            first,
            (row.permissions ?? []).map(Number).filter((id) => id > 0),
          ),
      );
  }
  return [...groups.values()];
}

/**
 * website/-parity renderPermissionsCard, revnet branch: a READ-ONLY list of
 * every permission holder across the sucker group's chains and the human
 * meaning of each granted v6 permission id. The operator role is set on the
 * revnet itself (REVOwner), not via setPermissionsFor here.
 */
export function PermissionsCard({ rows }: { rows: ChainProjectRow[] }) {
  const contracts = useMemo(
    () =>
      rows.map(({ chainId, projectId }) => ({
        address: getJBContractAddress(JBCoreContracts.JBProjects, 6, chainId),
        abi: jbProjectsAbi,
        functionName: "ownerOf" as const,
        args: [BigInt(projectId)] as const,
        chainId,
      })),
    [rows],
  );
  const ownership = useReadContracts({
    contracts,
    query: { enabled: rows.length > 0, staleTime: 15_000 },
  });
  const verified = useMemo(
    () =>
      rows.flatMap((row, i) => {
        const read = ownership.data?.[i];
        const owner = revnetOwnerAddress(row.chainId);
        return !ownership.isError &&
          owner &&
          read?.status === "success" &&
          read.result.toLowerCase() === owner.toLowerCase()
          ? [{ ...row, owner }]
          : [];
      }),
    [rows, ownership.data, ownership.isError],
  );
  const ownershipIncomplete =
    ownership.isError ||
    rows.some(
      (row, i) => !revnetOwnerAddress(row.chainId) || ownership.data?.[i]?.status !== "success",
    );
  const query = useCompleteProjectPermissions(revnetGrantsWhere(verified), verified.length > 0);
  const grants = useMemo(() => aggregateGrants(query.data ?? [], verified), [query.data, verified]);
  // The owner never appears in the indexed grants: JBPermissioned._requirePermissionFrom passes on
  // `sender == account` before consulting JBPermissions at all. For a revnet that owner is REVOwner,
  // the contract whose fixed permission set the operator role is expressed through — so listing only
  // the operator hides where its powers come from.
  const owners = useMemo(() => {
    const seen = new Map<string, JBChainId[]>();
    for (const { owner, chainId } of verified) {
      const key = owner.toLowerCase();
      seen.set(key, [...new Set([...(seen.get(key) ?? []), chainId])]);
    }
    return [...seen.entries()].map(([address, chains]) => ({
      address: address as Address,
      chains,
    }));
  }, [verified]);

  return (
    <OperatorSection title="Permissions">
      <div>
        <p className="text-sm text-zinc-500">
          Every account that can act on this revnet, and what each one can do. The revnet
          operator&apos;s powers come with the role, including any NFT powers granted at launch.
        </p>
        {owners.length ? (
          <div className="mt-3 border-b border-melon-200 pb-3">
            {owners.map((owner) => (
              <div key={owner.address} className="flex flex-wrap items-center gap-2">
                <EthereumAddress
                  showSafe
                  address={owner.address}
                  short
                  chain={JB_CHAINS[owner.chains[0]]?.chain}
                />
                <span className="rounded-full bg-teal-50 text-teal-700 px-2 py-0.5 text-[11px] font-medium">
                  Project owner (REVOwner)
                </span>
                <span className="flex items-center gap-1" title="On">
                  {owner.chains.map((chainId) => (
                    <ChainLogo key={chainId} chainId={chainId} width={14} height={14} standalone />
                  ))}
                </span>
              </div>
            ))}
            <p className="mt-2 text-xs leading-relaxed text-zinc-500">
              The REVOwner contract holds the owner role and enforces the revnet&apos;s rules. It
              gives the operator the limited permissions listed below.
            </p>
          </div>
        ) : null}
        {!ownership.isPending && ownershipIncomplete && (
          <p className="text-sm text-zinc-500 mt-3">
            Could not verify project ownership on every chain.
          </p>
        )}
        {ownership.isPending || query.isLoading ? (
          <SkeletonLines lines={4} className="mt-3" />
        ) : query.isError ? (
          <p className="text-sm text-zinc-500 mt-3">Could not read permissions.</p>
        ) : verified.length === 0 && ownershipIncomplete ? null : grants.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">
            {verified.length
              ? "No active grants found for the verified project owners."
              : "REVOwner does not own these projects."}
          </p>
        ) : (
          <div className="mt-3 divide-y divide-melon-200 bg-melon-50 px-4">
            {grants.map((grant) => (
              <div
                key={`${grant.account}:${grant.operator}:${grant.wildcard ? "wildcard" : "project"}`}
                className="py-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <EthereumAddress
                    showSafe
                    address={grant.operator}
                    short
                    withEnsName
                    chain={JB_CHAINS[grant.rows[0]?.chainId as JBChainId]?.chain}
                  />
                  {grant.isRevnetOperator ? (
                    <span className="rounded-full bg-teal-50 text-teal-700 px-2 py-0.5 text-[11px] font-medium">
                      Revnet operator
                    </span>
                  ) : null}
                  {grant.wildcard ? (
                    <span
                      className="rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-[11px] font-medium"
                      title={`Granted for every project ${grant.account} owns, not just this one.`}
                    >
                      Every project this owner owns
                    </span>
                  ) : null}
                  {grant.differs ? (
                    <span className="rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-[11px] font-medium">
                      Differs by chain
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 space-y-2">
                  {grant.union.map((id) => {
                    const info = permissionInfo(id);
                    const onChains = grant.rows
                      .filter((row) => (row.permissions ?? []).map(Number).includes(id))
                      .map((row) => row.chainId);
                    return (
                      <div
                        key={id}
                        className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[12rem_1fr_auto]"
                      >
                        <span className="text-sm font-medium">
                          {info.label}
                          <span className="ml-1 font-mono text-[10px] text-zinc-500">#{id}</span>
                        </span>
                        <span className="text-xs text-zinc-500">{info.description}</span>
                        <span
                          className="flex flex-wrap items-center gap-1 sm:justify-end"
                          title="Granted on"
                        >
                          {onChains.map((chainId) => (
                            <ChainLogo
                              key={chainId}
                              chainId={chainId as JBChainId}
                              width={14}
                              height={14}
                              standalone
                            />
                          ))}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </OperatorSection>
  );
}
