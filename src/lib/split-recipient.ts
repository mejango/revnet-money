import { chainDisplayName } from "@/app/constants";
import type { SplitDraft } from "@/app/create/types";
import {
  isStickyHook,
  isStickyRow,
  requireStickyDistributor,
  stickyDraftGroupId,
  stickyGroupOf,
  stickyRecipientLabel,
} from "@/lib/sticky";
import { jbV6ContractAddress } from "@bananapus/nana-sdk-core";
import { type Address, getAddress, isAddress, zeroAddress } from "viem";

export const SPLIT_PROJECT_ID = /^#?\d{1,10}$/u;
const idOf = (value: string) => BigInt(value.trim().replace("#", ""));

/** What a reserved-token split row pays. */
export type SplitRowKind = "address" | "caller" | "project" | "sticky" | "fundmarket" | "custom";

/**
 * A reserved-token split with no hook, no project and a zero beneficiary mints to whoever sends
 * the distribution (JBController: `split.beneficiary != address(0) ? split.beneficiary :
 * messageSender`). It is only ever written by choosing this recipient type, never by a blank
 * or zero address. The 721 hook has no such rule: a shop split like that pays nobody.
 */
export const DISTRIBUTION_CALLER = "Distribution caller";
export const DISTRIBUTION_CALLER_HELP = "Goes to whoever sends this distribution permissionlessly";

/** A valid address other than the zero address. */
export function isNonzeroAddress(value: string, options = { strict: false }): value is Address {
  return value !== zeroAddress && isAddress(value, options);
}

/** Whether a stored split is the distribution caller's: nothing routes it and nobody is named. */
export function isCallerSplit(split: {
  beneficiary: string;
  hook?: string | null;
  projectId?: bigint | number | string | null;
}): boolean {
  return (
    split.beneficiary.toLowerCase() === zeroAddress &&
    (!split.hook || split.hook.toLowerCase() === zeroAddress) &&
    BigInt(split.projectId ?? 0) === 0n
  );
}

export function splitRowKind(row: Pick<SplitDraft, "kind" | "hookKind">): SplitRowKind {
  if (row.kind === "project") return "project";
  if (row.kind === "caller") return "caller";
  if (row.kind !== "hook") return "address";
  return isStickyRow(row) ? "sticky" : row.hookKind === "fundmarket" ? "fundmarket" : "custom";
}

/** The Market maker (LP split hook) deployment on a chain, or undefined where there is none. */
function lpSplitHookOn(chainId: number): Address | undefined {
  const hook = (jbV6ContractAddress.JBP6FeeLPSplitHook as Partial<Record<number, string>>)[chainId];
  return hook ? getAddress(hook) : undefined;
}

/**
 * Who an encoded reserved-token split pays, in words, with every address in full. Read from
 * the split as it is signed, so a review says what the chain will do, not what a form holds.
 */
export function reservedSplitRecipientLabel(
  split: { projectId: bigint; beneficiary: Address; hook: Address },
  chainId: number,
): string {
  if (isStickyHook(split.hook, chainId)) return stickyRecipientLabel(split, split.beneficiary);
  const named = split.beneficiary.toLowerCase() !== zeroAddress;
  if (split.hook.toLowerCase() !== zeroAddress) {
    const kind =
      lpSplitHookOn(chainId)?.toLowerCase() === split.hook.toLowerCase()
        ? "Market maker"
        : "split hook";
    return `${kind} ${split.hook}${split.projectId ? `, project #${split.projectId}` : ""}${
      named ? `, recipient ${split.beneficiary}` : ""
    }`;
  }
  if (split.projectId) {
    return `project #${split.projectId}, its tokens to ${
      named ? split.beneficiary : `the ${DISTRIBUTION_CALLER.toLowerCase()}`
    }`;
  }
  return named ? split.beneficiary : `the ${DISTRIBUTION_CALLER.toLowerCase()}`;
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
  if (kind === "caller" || kind === "address") {
    if (kind === "address" && !address) return "Address is required";
    if (
      (kind === "address" && !isNonzeroAddress(address)) ||
      (row.beneficiary ?? []).some(
        (entry) => !entry?.caller && !isNonzeroAddress(entry?.address?.trim() ?? ""),
      )
    ) {
      return `Enter a nonzero address on every chain, or choose ${DISTRIBUTION_CALLER}`;
    }
    return null;
  }
  if (kind === "custom") {
    if (!isNonzeroAddress(row.hookAddress?.trim() ?? ""))
      return "Enter the hook's contract address";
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
  if (kind === "project" && !isNonzeroAddress(address)) {
    return "Enter a nonzero address to receive the project's tokens";
  }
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
  const override = row.beneficiary?.find((entry) => Number(entry.chainId) === chainId);
  const beneficiary = override
    ? override.caller
      ? zeroAddress
      : (override.address.trim() as Address)
    : kind === "caller"
      ? zeroAddress
      : (address as Address);
  return { projectId: 0n, beneficiary, hook: zeroAddress };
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
