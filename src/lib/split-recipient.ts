import { chainDisplayName } from "@/app/constants";
import type { SplitDraft } from "@/app/create/types";
import {
  isStickyRow,
  requireStickyDistributor,
  stickyDraftGroupId,
  stickyGroupOf,
} from "@/lib/sticky";
import { jbV6ContractAddress } from "@bananapus/nana-sdk-core";
import { type Address, getAddress, isAddress, zeroAddress } from "viem";

export const SPLIT_PROJECT_ID = /^#?\d{1,10}$/u;
const idOf = (value: string) => BigInt(value.trim().replace("#", ""));

/** What a reserved-token split row pays. */
export type SplitRowKind = "address" | "project" | "sticky" | "fundmarket" | "custom";

export function splitRowKind(row: Pick<SplitDraft, "kind" | "hookKind">): SplitRowKind {
  if (row.kind === "project") return "project";
  if (row.kind !== "hook") return "address";
  return isStickyRow(row) ? "sticky" : row.hookKind === "fundmarket" ? "fundmarket" : "custom";
}

/** The Market maker (LP split hook) deployment on a chain, or undefined where there is none. */
function lpSplitHookOn(chainId: number): Address | undefined {
  const hook = (jbV6ContractAddress.JBP6FeeLPSplitHook as Partial<Record<number, string>>)[chainId];
  return hook ? getAddress(hook) : undefined;
}

/** Why the Market maker can't be offered on `chainIds`, or null when it can. */
export function marketMakerUnavailableReason(chainIds: readonly number[]): string | null {
  const gap = chainIds.filter((chainId) => !lpSplitHookOn(chainId));
  return gap.length > 0
    ? `Market maker is not deployed on ${gap.map(chainDisplayName).join(", ")}.`
    : null;
}

/** What is wrong with a row's recipient fields, or null. Chain-independent. */
export function splitRowError(row: SplitDraft): string | null {
  const kind = splitRowKind(row);
  const address = row.defaultBeneficiary?.trim() ?? "";
  const valid = (value: string) => isAddress(value, { strict: false });
  if (kind === "fundmarket") return null;
  if (kind === "custom") {
    if (!valid(row.hookAddress?.trim() ?? "")) return "Enter the hook's contract address";
    if (row.projectId?.trim() && !SPLIT_PROJECT_ID.test(row.projectId.trim())) {
      return "Enter a project ID, or none";
    }
    return address && !valid(address) ? "Enter a recipient address, or none" : null;
  }
  if (kind === "project") {
    const ids = [row.projectId ?? "", ...Object.values(row.projectIdPerChain ?? {})];
    if (!SPLIT_PROJECT_ID.test((row.projectId ?? "").trim()) || idOf(row.projectId!) === 0n) {
      return "Enter a project ID";
    }
    if (ids.some((id) => id.trim() && (!SPLIT_PROJECT_ID.test(id.trim()) || idOf(id) === 0n))) {
      return "Enter a valid project ID for each chain, or leave it blank";
    }
  }
  if (!address) return "Address is required";
  return valid(address) ? null : "Invalid address";
}

/** Who a reserved-token split row pays on one chain. Throws on a row `splitRowError` rejects. */
export function stageSplitRecipient(
  row: SplitDraft,
  chainId: number,
): { projectId: bigint; beneficiary: Address; hook: Address } {
  const kind = splitRowKind(row);
  const address = row.defaultBeneficiary?.trim() ?? "";
  if (kind === "sticky") {
    // The distributor is the hook, the token is the beneficiary, the group rides in projectId.
    return {
      projectId: stickyDraftGroupId(stickyGroupOf(row)),
      beneficiary: address as Address,
      hook: requireStickyDistributor(chainId),
    };
  }
  if (kind === "fundmarket") {
    const hook = lpSplitHookOn(chainId);
    if (!hook) throw new Error(marketMakerUnavailableReason([chainId])!);
    return { projectId: 0n, beneficiary: zeroAddress, hook };
  }
  const problem = splitRowError(row);
  if (problem) throw new Error(problem);
  if (kind === "custom") {
    return {
      projectId: row.projectId?.trim() ? idOf(row.projectId) : 0n,
      beneficiary: (address || zeroAddress) as Address,
      hook: row.hookAddress!.trim() as Address,
    };
  }
  if (kind === "project") {
    return {
      projectId: idOf(row.projectIdPerChain?.[chainId]?.trim() || row.projectId!),
      beneficiary: address as Address,
      hook: zeroAddress,
    };
  }
  const override = row.beneficiary?.find((b) => Number(b?.chainId) === Number(chainId))?.address;
  return { projectId: 0n, beneficiary: (override || address) as Address, hook: zeroAddress };
}

/** The split hooks stage rows name by address, for the contract-code check. */
export function stageSplitHooks(stages: readonly { splits: SplitDraft[] }[]): Address[] {
  return stages.flatMap((stage) =>
    stage.splits.flatMap((row) => {
      const hook = row.hookAddress?.trim() ?? "";
      return splitRowKind(row) === "custom" && isAddress(hook, { strict: false })
        ? [hook as Address]
        : [];
    }),
  );
}
