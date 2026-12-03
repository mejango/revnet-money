import type { SplitDraft } from "@/app/create/types";
import { isRecord, issue, schema, ValidationIssue } from "@/lib/formValidation";
import {
  DISTRIBUTION_CALLER,
  isCallerSplit,
  isNonzeroAddress,
  splitRowError,
} from "@/lib/split-recipient";
import {
  isStickyRow,
  stickyGroupDraftError,
  stickyGroupOf,
  type StickyGroupDraft,
} from "@/lib/sticky";
import { isAddress } from "viem";

export type ChangeSplitsValues = {
  chains: Array<{
    chainId: number;
    selected: boolean;
    splits: Array<{
      beneficiary: string;
      percentage: string;
      kind?: "address" | "caller" | "project" | "hook";
      hookKind?: "sticky" | "fundmarket" | "custom";
      projectIdText?: string;
      hookText?: string;
    }>;
  }>;
};

/**
 * A row being added as a project, Market maker or custom hook recipient, as the reserved
 * split draft the create form validates and encodes. Null for every other row.
 */
export function routedDraft(split: Record<string, unknown>): SplitDraft | null {
  if (split.kind !== "project" && (split.kind !== "hook" || isStickyRow(split))) return null;
  return {
    percentage: String(split.percentage ?? ""),
    defaultBeneficiary: String(split.beneficiary ?? ""),
    kind: split.kind,
    hookKind: split.hookKind as SplitDraft["hookKind"],
    projectId: String(split.projectIdText ?? ""),
    hookAddress: String(split.hookText ?? ""),
  };
}

export const changeSplitsSchema = schema<ChangeSplitsValues>((input) => {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input) || !Array.isArray(input.chains)) {
    issue(issues, ["chains"], "Invalid chains");
    return issues;
  }

  input.chains.forEach((chain, chainIndex) => {
    const chainPath = ["chains", chainIndex] as Array<string | number>;
    if (!isRecord(chain)) {
      issue(issues, chainPath, "Invalid chain");
      return;
    }
    if (typeof chain.chainId !== "number" || !Number.isFinite(chain.chainId)) {
      issue(issues, [...chainPath, "chainId"], "Invalid chain");
    }
    if (typeof chain.selected !== "boolean") {
      issue(issues, [...chainPath, "selected"], "Invalid selection");
    }
    if (!Array.isArray(chain.splits)) {
      issue(issues, [...chainPath, "splits"], "Invalid splits");
      return;
    }

    let total = 0;
    chain.splits.forEach((split, splitIndex) => {
      const splitPath = [...chainPath, "splits", splitIndex];
      if (!isRecord(split)) {
        issue(issues, splitPath, "Invalid split");
        return;
      }

      const percentage = String(split.percentage ?? "");
      const numericPercentage = Number(percentage);
      if (!percentage) {
        issue(issues, [...splitPath, "percentage"], "Percentage is required");
      } else if (!Number.isFinite(numericPercentage) || numericPercentage <= 0) {
        issue(issues, [...splitPath, "percentage"], "Percentage must be greater than 0");
      }
      total += numericPercentage || 0;

      if (isStickyRow(split)) {
        const groupError = stickyGroupDraftError(stickyGroupOf(split as Partial<StickyGroupDraft>));
        if (groupError) issue(issues, [...splitPath, "stickyMinWeeks"], groupError);
      }

      const routed = routedDraft(split);
      if (routed) {
        const problem = splitRowError(routed);
        if (problem) issue(issues, [...splitPath, "beneficiary"], problem);
        return;
      }

      // The distribution caller names no address. A stored split that a hook or project
      // routes keeps the beneficiary it has: only percent is the form's to change there.
      if (split.kind === "caller") return;
      const beneficiary = String(split.beneficiary ?? "");
      if (!beneficiary) {
        issue(issues, [...splitPath, "beneficiary"], "Address is required");
      } else if (!isAddress(beneficiary, { strict: false })) {
        issue(issues, [...splitPath, "beneficiary"], "Invalid Ethereum address");
      } else if (
        !isNonzeroAddress(beneficiary) &&
        !isStickyRow(split) &&
        isCallerSplit({
          beneficiary,
          hook: split.hook as string | undefined,
          projectId: split.projectId as bigint | undefined,
        })
      ) {
        issue(
          issues,
          [...splitPath, "beneficiary"],
          `Enter a nonzero address, or choose ${DISTRIBUTION_CALLER}`,
        );
      }
    });

    if (chain.selected && chain.splits.length > 0 && Math.abs(total - 100) >= 0.01) {
      issue(issues, [...chainPath, "splits"], "Splits must sum to 100%");
    }
  });

  if (!input.chains.some((chain) => isRecord(chain) && chain.selected === true)) {
    issue(issues, ["chains"], "Select at least one chain");
  }

  return issues;
});
