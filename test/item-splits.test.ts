import { buildTierConfigs, itemSplitHooks, newDraftItem } from "@/components/shop/itemDraft";
import { zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

const WALLET = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const item = (splits: ReturnType<typeof newDraftItem>["splits"]) => [
  { ...newDraftItem(), name: "Hat", price: "1", splits },
];
const splitsOn = (splits: ReturnType<typeof newDraftItem>["splits"], chainId: 1 | 10) => {
  const configs = buildTierConfigs(item(splits), 18, chainId);
  if (typeof configs === "string") throw new Error(configs);
  return configs[0].splits;
};

describe("shop item split recipients", () => {
  it("pays a project and names who receives its tokens", () => {
    const [split] = splitsOn(
      [{ percent: "10", kind: "project", projectId: "#7", beneficiary: WALLET }],
      1,
    );
    expect(split).toMatchObject({ projectId: 7n, beneficiary: WALLET, preferAddToBalance: false });
  });

  it("uses a chain's own recipient where one is set, and the default elsewhere", () => {
    const project = [
      {
        percent: "10",
        kind: "project" as const,
        projectId: "7",
        beneficiary: WALLET,
        perChain: { 10: "42" },
      },
    ];
    expect(splitsOn(project, 1)[0].projectId).toBe(7n);
    expect(splitsOn(project, 10)[0].projectId).toBe(42n);
    const wallet = [{ percent: "10", beneficiary: WALLET, perChain: { 10: OTHER } }];
    expect(splitsOn(wallet, 1)[0]).toMatchObject({ projectId: 0n, beneficiary: WALLET });
    expect(splitsOn(wallet, 10)[0].beneficiary).toBe(OTHER);
  });

  it("adds to a project's balance without a token beneficiary", () => {
    const [split] = splitsOn(
      [{ percent: "10", kind: "project", projectId: "7", beneficiary: "", addToBalance: true }],
      1,
    );
    expect(split).toMatchObject({ projectId: 7n, preferAddToBalance: true });
  });

  it("sends a share to a split hook, with an optional project and recipient", () => {
    const bare = splitsOn([{ percent: "10", kind: "hook", hook: OTHER, beneficiary: "" }], 1)[0];
    expect(bare).toMatchObject({ hook: OTHER, projectId: 0n, preferAddToBalance: false });
    const full = splitsOn(
      [{ percent: "10", kind: "hook", hook: OTHER, projectId: "7", beneficiary: WALLET }],
      10,
    )[0];
    expect(full).toMatchObject({ hook: OTHER, projectId: 7n, beneficiary: WALLET });
    expect(() =>
      splitsOn([{ percent: "10", kind: "hook", hook: zeroAddress, beneficiary: "" }], 1),
    ).toThrow(/nonzero hook/u);
    expect(
      itemSplitHooks(item([{ percent: "10", kind: "hook", hook: OTHER, beneficiary: "" }])),
    ).toEqual([OTHER]);
    expect(
      buildTierConfigs(
        item([{ percent: "10", kind: "hook", hook: "0x12", beneficiary: "" }]),
        18,
        1,
      ),
    ).toMatch(/hook address/u);
  });

  it("refuses a project row with no project or no token beneficiary", () => {
    const refusal = (split: ReturnType<typeof newDraftItem>["splits"][number]) =>
      buildTierConfigs(item([split]), 18, 1);
    expect(
      refusal({ percent: "10", kind: "project", projectId: "0", beneficiary: WALLET }),
    ).toMatch(/project ID/u);
    expect(refusal({ percent: "10", kind: "project", projectId: "7", beneficiary: "" })).toMatch(
      /receive the project's tokens/u,
    );
    expect(
      refusal({ percent: "10", kind: "project", projectId: "7", beneficiary: zeroAddress }),
    ).toMatch(/nonzero address/u);
    // A wallet address is not a project id, even on one chain.
    expect(
      buildTierConfigs(
        item([
          {
            percent: "10",
            kind: "project",
            projectId: "7",
            beneficiary: WALLET,
            perChain: { 10: OTHER },
          },
        ]),
        18,
        10,
      ),
    ).toMatch(/project ID/u);
  });
});
