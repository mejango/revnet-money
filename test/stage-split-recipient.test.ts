import { changeSplitsSchema, routedDraft } from "@/app/[slug]/owners/components/changeSplitsSchema";
import type { SplitDraft } from "@/app/create/types";
import { readJbDraftFile, writeJbDraftFile } from "@/lib/jb-draft";
import { parseRevnetDraft } from "@/lib/revnet-draft";
import {
  marketMakerUnavailableReason,
  splitRowError,
  stageSplitHooks,
  stageSplitRecipient,
} from "@/lib/split-recipient";
import { jbV6ContractAddress } from "@bananapus/nana-sdk-core";
import { getAddress, zeroAddress } from "viem";
import { describe, expect, it } from "vitest";
import { validRevnetForm } from "./fixtures/revnet";

const WALLET = "0x1111111111111111111111111111111111111111";
const HOOK = "0x2222222222222222222222222222222222222222";
const project: SplitDraft = {
  percentage: "10",
  defaultBeneficiary: WALLET,
  kind: "project",
  projectId: "7",
  projectIdPerChain: { 8453: "42" },
};
const market: SplitDraft = {
  percentage: "5",
  defaultBeneficiary: "",
  kind: "hook",
  hookKind: "fundmarket",
};
const custom: SplitDraft = {
  percentage: "5",
  defaultBeneficiary: "",
  kind: "hook",
  hookKind: "custom",
  hookAddress: HOOK,
  projectId: "",
};

describe("reserved-token split recipients", () => {
  it("pays a project its chain's id and issues its tokens to the beneficiary", () => {
    expect(stageSplitRecipient(project, 1)).toEqual({
      projectId: 7n,
      beneficiary: WALLET,
      hook: zeroAddress,
    });
    expect(stageSplitRecipient(project, 8453).projectId).toBe(42n);
    expect(splitRowError({ ...project, projectId: "0" })).toMatch(/project ID/u);
    expect(splitRowError({ ...project, defaultBeneficiary: "" })).toMatch(/required/u);
    expect(() => stageSplitRecipient({ ...project, defaultBeneficiary: zeroAddress }, 1)).toThrow(
      /nonzero address/u,
    );
  });

  it("encodes the Market maker as the chain's LP split hook, and refuses a chain without one", () => {
    expect(stageSplitRecipient(market, 8453)).toEqual({
      projectId: 0n,
      beneficiary: zeroAddress,
      hook: getAddress(jbV6ContractAddress.JBP6FeeLPSplitHook[8453]),
    });
    expect(marketMakerUnavailableReason([8453])).toBeNull();
    expect(marketMakerUnavailableReason([8453, 999])).toMatch(/not deployed/u);
    expect(() => stageSplitRecipient(market, 999)).toThrow(/not deployed/u);
  });

  it("encodes a custom hook with an optional project and recipient", () => {
    expect(stageSplitRecipient(custom, 1)).toEqual({
      projectId: 0n,
      beneficiary: zeroAddress,
      hook: HOOK,
    });
    expect(splitRowError({ ...custom, hookAddress: "0x12" })).toMatch(/hook/u);
    expect(() => stageSplitRecipient({ ...custom, hookAddress: zeroAddress }, 1)).toThrow(/hook/u);
    expect(stageSplitHooks([{ splits: [project, market, custom] }])).toEqual([HOOK]);
  });

  it("carries the new rows through both draft formats", () => {
    const form = validRevnetForm();
    form.stages[0].splits = [project, market, custom];
    const jb = readJbDraftFile(writeJbDraftFile(form)).stages[0].splits;
    expect(jb.map((row) => [row.kind, row.hookKind])).toEqual([
      ["project", undefined],
      ["hook", "fundmarket"],
      ["hook", "custom"],
    ]);
    expect(jb[0]).toMatchObject({ projectId: "7", projectIdPerChain: { 8453: "42" } });
    expect(jb[2]).toMatchObject({ hookAddress: HOOK });
    const browser = parseRevnetDraft(
      JSON.stringify({ app: "revnet.money", data: JSON.parse(JSON.stringify(form)) }),
    ).stages[0].splits;
    expect(browser[0]).toMatchObject({
      kind: "project",
      projectId: "7",
      projectIdPerChain: { 8453: "42" },
    });
    expect(browser[1]).toMatchObject({ kind: "hook", hookKind: "fundmarket" });
    expect(browser[2]).toMatchObject({ kind: "hook", hookKind: "custom", hookAddress: HOOK });
  });
});

describe("split recipients added after launch", () => {
  const chain = (splits: Record<string, unknown>[]) => ({
    chains: [{ chainId: 8453, selected: true, splits }],
  });
  const problems = (splits: Record<string, unknown>[]) => {
    const result = changeSplitsSchema.safeParse(chain(splits));
    return result.success ? [] : result.error.issues.map((entry) => entry.message);
  };

  it("accepts project, Market maker and custom hook rows and names what is missing", () => {
    expect(
      problems([
        { percentage: "50", beneficiary: WALLET, kind: "project", projectIdText: "7" },
        { percentage: "25", beneficiary: "", kind: "hook", hookKind: "fundmarket" },
        { percentage: "25", beneficiary: "", kind: "hook", hookKind: "custom", hookText: HOOK },
      ]),
    ).toEqual([]);
    expect(
      problems([{ percentage: "100", beneficiary: WALLET, kind: "project", projectIdText: "" }]),
    ).toEqual(["Enter a project ID"]);
    expect(
      problems([
        { percentage: "100", beneficiary: "", kind: "hook", hookKind: "custom", hookText: "" },
      ]),
    ).toEqual(["Enter the hook's contract address"]);
  });

  it("leaves stored and Sticky rows to their own rules", () => {
    expect(routedDraft({ percentage: "1", beneficiary: WALLET })).toBeNull();
    expect(routedDraft({ kind: "hook", hookKind: "sticky" })).toBeNull();
    expect(routedDraft({ kind: "project", projectIdText: "7", beneficiary: WALLET })).toMatchObject(
      {
        kind: "project",
        projectId: "7",
        defaultBeneficiary: WALLET,
      },
    );
  });
});

describe("per-chain caller recipients", () => {
  it.each([true, false])(
    "preserves the default and each v2 and browser override (caller default %s)",
    (callerDefault) => {
      const form = validRevnetForm();
      form.chainIds = [1, 8453];
      form.operator = [];
      for (const stage of form.stages) stage.autoIssuance = [];
      form.stages[0].splits = [
        {
          percentage: "100",
          ...(callerDefault ? { kind: "caller" as const } : {}),
          defaultBeneficiary: callerDefault ? "" : WALLET,
          beneficiary: [
            {
              chainId: 8453,
              address: callerDefault ? WALLET : "",
              ...(!callerDefault ? { caller: true as const } : {}),
            },
          ],
        },
      ];
      const check = (decoded: SplitDraft) => {
        expect(splitRowError(decoded)).toBeNull();
        expect(stageSplitRecipient(decoded, 1).beneficiary).toBe(
          callerDefault ? zeroAddress : WALLET,
        );
        expect(stageSplitRecipient(decoded, 8453).beneficiary).toBe(
          callerDefault ? WALLET : zeroAddress,
        );
      };
      check(readJbDraftFile(writeJbDraftFile(form)).stages[0].splits[0]);
      check(
        parseRevnetDraft(JSON.stringify({ v: 1, app: "revnet.money", data: form })).stages[0]
          .splits[0],
      );
      form.stages[0].splits[0] = {
        percentage: "100",
        defaultBeneficiary: callerDefault ? zeroAddress : WALLET,
        beneficiary: [{ chainId: 8453, address: callerDefault ? WALLET : zeroAddress }],
      };
      check(
        parseRevnetDraft(JSON.stringify({ v: 1, app: "revnet.money", data: form })).stages[0]
          .splits[0],
      );
    },
  );

  it("keeps a deliberately unfilled wallet override invalid across reload and export", () => {
    const form = validRevnetForm();
    const chainId = form.chainIds[0];
    form.stages[0].splits = [
      {
        percentage: "100",
        kind: "caller",
        defaultBeneficiary: "",
        beneficiary: [{ chainId, address: "", caller: false }],
      },
    ];
    for (const restored of [
      readJbDraftFile(writeJbDraftFile(form)),
      parseRevnetDraft(JSON.stringify({ v: 1, app: "revnet.money", data: form })),
    ]) {
      expect(splitRowError(restored.stages[0].splits[0])).toMatch(/nonzero/);
    }
  });

  it("requires each wallet override to name a nonzero wallet", () => {
    for (const address of ["", zeroAddress]) {
      const draft: SplitDraft = {
        percentage: "100",
        kind: "caller",
        defaultBeneficiary: "",
        beneficiary: [{ chainId: 8453, address }],
      };
      expect(splitRowError(draft)).toMatch(/nonzero/);
      expect(() => stageSplitRecipient(draft, 8453)).toThrow(/nonzero/);
    }
  });
});
