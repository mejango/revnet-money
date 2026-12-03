import { usdPriceOrFaceValue } from "@/app/[slug]/components/Header/TvlDatum";
import { payTokenLabels, pickedTokenIndex } from "@/app/[slug]/components/v6/pay/payCardLayout";
import { discountUnitsOf, tierPriceLabel } from "@/app/[slug]/components/v6/shop/shopLib";
import { changeSplitsSchema } from "@/app/[slug]/owners/components/changeSplitsSchema";
import { prepareArgs } from "@/app/[slug]/owners/components/hooks/useSetSplitGroups";
import { launchReview } from "@/app/create/helpers/launchReview";
import { parseDeployData } from "@/app/create/helpers/parseDeployData";
import { stageSchema } from "@/app/create/helpers/stageSchema";
import type { SplitDraft } from "@/app/create/types";
import { buildTierConfigs, draftPriceLabel, newDraftItem } from "@/components/shop/itemDraft";
import { readJbDraftFile, writeJbDraftFile } from "@/lib/jb-draft";
import { exceedsDecimals } from "@/lib/number";
import { parseRevnetDraft } from "@/lib/revnet-draft";
import {
  isCallerSplit,
  reservedSplitRecipientLabel,
  splitRowError,
  stageSplitRecipient,
} from "@/lib/split-recipient";
import type { V6PayTokenOption } from "@/lib/v6/pay";
import { JBChainId, NATIVE_TOKEN, USDC_ADDRESSES } from "@bananapus/nana-sdk-core";
import { zeroAddress, type Address } from "viem";
import { base, mainnet, sepolia } from "viem/chains";
import { describe, expect, it } from "vitest";
import {
  EMPTY_SUCKER_CONFIG,
  TEST_ACCOUNT,
  TEST_BENEFICIARY,
  TEST_SALT,
  TEST_TIMESTAMP,
  validRevnetForm,
} from "./fixtures/revnet";

const WALLET = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const caller: SplitDraft = { percentage: "10", defaultBeneficiary: "", kind: "caller" };
const wallet = (overrides: Partial<SplitDraft> = {}): SplitDraft => ({
  percentage: "10",
  defaultBeneficiary: WALLET,
  ...overrides,
});

describe("the distribution caller is chosen, never implied", () => {
  it("encodes zero only for the caller row", () => {
    expect(splitRowError(caller)).toBeNull();
    expect(stageSplitRecipient(caller, 1)).toEqual({
      projectId: 0n,
      beneficiary: zeroAddress,
      hook: zeroAddress,
    });
  });

  it("refuses a wallet row that is blank or zero, in its default or any override", () => {
    expect(splitRowError(wallet({ defaultBeneficiary: "" }))).toMatch(/required/u);
    expect(splitRowError(wallet({ defaultBeneficiary: zeroAddress }))).toMatch(/nonzero/u);
    const overridden = wallet({ beneficiary: [{ chainId: 8453, address: zeroAddress }] });
    expect(splitRowError(overridden)).toMatch(/nonzero/u);
    expect(() => stageSplitRecipient(overridden, 8453)).toThrow(/nonzero/u);
    expect(stageSplitRecipient(wallet(), 1).beneficiary).toBe(WALLET);
  });

  it("lets one chain choose the caller, or a wallet, against the row's default", () => {
    const callerOnBase = wallet({ beneficiary: [{ chainId: 8453, address: "", caller: true }] });
    expect(splitRowError(callerOnBase)).toBeNull();
    expect(stageSplitRecipient(callerOnBase, 8453).beneficiary).toBe(zeroAddress);
    expect(stageSplitRecipient(callerOnBase, 1).beneficiary).toBe(WALLET);
    const walletOnBase = {
      ...caller,
      beneficiary: [{ chainId: 8453 as JBChainId, address: OTHER }],
    };
    expect(stageSplitRecipient(walletOnBase, 8453).beneficiary).toBe(OTHER);
    expect(stageSplitRecipient(walletOnBase, 1).beneficiary).toBe(zeroAddress);
  });

  it("holds the create form's stage to the same rule", () => {
    const stage = (splits: SplitDraft[]) => ({ ...validRevnetForm().stages[0], splits });
    expect(stageSchema.safeParse(stage([caller])).success).toBe(true);
    expect(
      stageSchema.safeParse(stage([wallet({ defaultBeneficiary: zeroAddress })])).success,
    ).toBe(false);
  });

  it("reads a caller back from both draft formats, and from a draft that predates the choice", () => {
    const form = validRevnetForm();
    form.stages[0].splits = [caller, wallet()];
    const jb = readJbDraftFile(writeJbDraftFile(form)).stages[0].splits;
    expect(jb[0].kind).toBe("caller");
    expect(jb[1]).toMatchObject({ defaultBeneficiary: WALLET });
    expect(jb[1].kind).not.toBe("caller");

    const browser = (splits: SplitDraft[]) => {
      const data = validRevnetForm();
      data.stages[0].splits = splits;
      return parseRevnetDraft(JSON.stringify({ app: "revnet.money", data })).stages[0].splits;
    };
    expect(browser([caller])[0].kind).toBe("caller");
    // An old draft's zero-address wallet row always encoded the caller: it stays one, by name.
    expect(browser([wallet({ defaultBeneficiary: zeroAddress })])[0]).toMatchObject({
      kind: "caller",
      defaultBeneficiary: "",
    });
  });

  it("tells a stored caller split from a routed split with no beneficiary", () => {
    expect(isCallerSplit({ beneficiary: zeroAddress, hook: zeroAddress, projectId: 0n })).toBe(
      true,
    );
    expect(isCallerSplit({ beneficiary: zeroAddress, hook: OTHER, projectId: 0n })).toBe(false);
    expect(isCallerSplit({ beneficiary: zeroAddress, projectId: 7n })).toBe(false);
    expect(isCallerSplit({ beneficiary: WALLET })).toBe(false);
    const plain = { projectId: 0n, hook: zeroAddress as Address };
    expect(reservedSplitRecipientLabel({ ...plain, beneficiary: zeroAddress }, 1)).toBe(
      "the distribution caller",
    );
    expect(reservedSplitRecipientLabel({ ...plain, beneficiary: WALLET }, 1)).toBe(WALLET);
  });

  it("saves a live caller row as zero, keeps its lock, and refuses a zero wallet row", () => {
    const chain = (splits: Parameters<typeof prepareArgs>[0]["splits"]) => ({
      chainId: 8453 as JBChainId,
      projectId: 3n,
      rulesetId: 1n,
      selected: true,
      splits,
    });
    const [split] = prepareArgs(
      chain([{ percentage: "100", beneficiary: "", kind: "caller", lockedUntil: 2_000_000_000 }]),
    )[2][0].splits;
    expect(split).toMatchObject({
      beneficiary: zeroAddress,
      hook: zeroAddress,
      projectId: 0n,
      lockedUntil: 2_000_000_000,
    });
    expect(() => prepareArgs(chain([{ percentage: "100", beneficiary: zeroAddress }]))).toThrow(
      /nonzero/u,
    );
    expect(() => prepareArgs(chain([{ percentage: "100", beneficiary: "" }]))).toThrow(/nonzero/u);

    const valid = (splits: Record<string, unknown>[]) =>
      changeSplitsSchema.safeParse({ chains: [{ chainId: 8453, selected: true, splits }] }).success;
    expect(valid([{ percentage: "100", beneficiary: "", kind: "caller" }])).toBe(true);
    expect(valid([{ percentage: "100", beneficiary: zeroAddress }])).toBe(false);
    expect(valid([{ percentage: "100", beneficiary: WALLET }])).toBe(true);
  });

  it("never lets a shop split name nobody: the 721 hook has no caller rule", () => {
    const item = (beneficiary: string) => ({
      ...newDraftItem(),
      price: "1",
      splits: [{ percent: "10", beneficiary }],
    });
    expect(buildTierConfigs([item(zeroAddress)], 18)).toMatch(/nonzero beneficiary/u);
    expect(typeof buildTierConfigs([item(WALLET)], 18)).not.toBe("string");
  });
});

describe("amounts and discounts are sent as typed or not at all", () => {
  it("spots digits a token cannot hold, and lets trailing zeros pass", () => {
    expect(exceedsDecimals("1.0000005", 6)).toBe(true);
    expect(exceedsDecimals("1.0000010", 6)).toBe(false);
    expect(exceedsDecimals("1.000000000000000000", 6)).toBe(false);
    expect(exceedsDecimals("5", 0)).toBe(false);
    expect(exceedsDecimals("5.1", 0)).toBe(true);
  });

  it("takes a discount only in half-point steps from 0 to 100", () => {
    expect(discountUnitsOf("12.5")).toBe(25);
    expect(discountUnitsOf("12.50")).toBe(25);
    expect(discountUnitsOf("100")).toBe(200);
    expect(discountUnitsOf("0")).toBe(0);
    for (const refused of ["12.3", "12.25", "100.5", "-1", "", "1e1", "abc"]) {
      expect(discountUnitsOf(refused)).toBeNull();
    }
    const item = { ...newDraftItem(), price: "5", discountPct: "12.3" };
    expect(buildTierConfigs([item], 6)).toMatch(/steps of 0\.5/u);
  });

  it("shows what a buyer pays, and calls a free item free", () => {
    expect(tierPriceLabel(5_000_000n, 0, 6, "USD")).toBe("5 USD");
    expect(tierPriceLabel(5_000_000n, 40, 6, "USD")).toBe("4 USD (20% off 5 USD)");
    expect(tierPriceLabel(5_000_000n, 200, 6, "USD")).toBe("Free (100% off 5 USD)");
    expect(tierPriceLabel(0n, 0, 6, "USD")).toBe("Free");
    const draft = { price: "5", discountPct: "20" };
    expect(draftPriceLabel(draft, 6, "USD")).toBe("4 USD (20% off 5 USD)");
    expect(draftPriceLabel(draft, 18, "ETH", "0")).toBe("Free");
    // Text the encoder refuses is shown as typed, not parsed into another number.
    expect(draftPriceLabel({ price: "1.0000005", discountPct: "" }, 6, "USD")).toBe(
      "1.0000005 USD",
    );
  });
});

describe("a pay token is an address on a chain, not a ticker", () => {
  const option = (token: string, symbol: string, viaRouter = false) =>
    ({ token, symbol, viaRouter }) as unknown as V6PayTokenOption;
  const usdc = (chainId: number) => USDC_ADDRESSES[chainId as JBChainId];

  it("finds the same address on its chain and only a verified same asset on another", () => {
    const picked = {
      chainId: mainnet.id,
      token: usdc(mainnet.id),
      viaRouter: false,
      symbol: "USDC",
    };
    const onBase = [
      option(NATIVE_TOKEN, "ETH"),
      option(OTHER, "USDC"),
      option(usdc(base.id), "USDC"),
    ];
    expect(pickedTokenIndex(onBase, base.id, picked)).toBe(2);
    // A token that only shares the ticker is not the pick.
    expect(pickedTokenIndex(onBase.slice(0, 2), base.id, picked)).toBe(-1);
    expect(pickedTokenIndex([option(OTHER, "USDC")], mainnet.id, picked)).toBe(-1);
    // A direct payment is never re-found as its router entry.
    expect(pickedTokenIndex([option(usdc(mainnet.id), "USDC", true)], mainnet.id, picked)).toBe(-1);
    const native = { chainId: mainnet.id, token: NATIVE_TOKEN, viaRouter: false, symbol: "ETH" };
    expect(pickedTokenIndex(onBase, base.id, native)).toBe(0);
    expect(pickedTokenIndex([option(NATIVE_TOKEN, "ETH")], sepolia.id, native)).toBe(-1);
    expect(pickedTokenIndex([option(usdc(sepolia.id), "USDC")], sepolia.id, picked)).toBe(-1);
    // A custom token has no verified twin on another chain, even at the same address.
    const custom = { chainId: mainnet.id, token: OTHER, viaRouter: false, symbol: "USDC" };
    expect(pickedTokenIndex(onBase, base.id, custom)).toBe(-1);
  });

  it("labels tokens that share a ticker with their address", () => {
    const labels = payTokenLabels([
      option(NATIVE_TOKEN, "ETH"),
      option(OTHER, "USDC"),
      option(usdc(base.id), "usdc"),
    ]);
    expect(labels[0]).toBe("ETH");
    expect(labels[1]).toBe(`USDC (${OTHER})`);
    expect(labels[2]).not.toBe(labels[1]);
  });

  it("values a token at a dollar only when it is that chain's canonical USDC", () => {
    expect(usdPriceOrFaceValue(3n, mainnet.id, OTHER)).toBe(3n);
    expect(usdPriceOrFaceValue(null, mainnet.id, usdc(mainnet.id))).toBe(10n ** 18n);
    expect(usdPriceOrFaceValue(0n, base.id, usdc(base.id))).toBe(10n ** 18n);
    expect(usdPriceOrFaceValue(null, mainnet.id, OTHER)).toBeNull();
    // Another chain's USDC address proves nothing here.
    expect(usdPriceOrFaceValue(0n, mainnet.id, usdc(base.id))).toBeNull();
  });
});

describe("launch review", () => {
  it("reads each chain's terms back from the request that chain signs", () => {
    const form = validRevnetForm();
    form.chainIds = [sepolia.id, 84532 as JBChainId];
    form.stages[0].splits = [
      {
        percentage: "20",
        defaultBeneficiary: WALLET,
        beneficiary: [{ chainId: 84532, address: OTHER }],
      },
      { percentage: "5", defaultBeneficiary: "", kind: "caller" },
    ];
    form.store.items = [
      { ...newDraftItem(), name: "Hat", price: "5", discountPct: "20", supply: "10" },
    ];

    const chains = form.chainIds.map((chainId) => {
      const request = parseDeployData(form, {
        chainId,
        sender: TEST_ACCOUNT,
        salt: TEST_SALT,
        metadataCid: "bafy-pinned",
        timestamp: TEST_TIMESTAMP,
        creationFee: BigInt(chainId),
        suckerDeployerConfig: EMPTY_SUCKER_CONFIG,
      });
      return launchReview(request, form, chainId, TEST_ACCOUNT);
    });
    const row = (chain: number, label: string) =>
      chains[chain].find((r) => r.label.endsWith(`: ${label}`))!;

    expect(row(0, "Operator").value).toBe(`${TEST_ACCOUNT} (your wallet)`);
    expect(row(0, "Accepts").value).toBe("ETH");

    const sepoliaStage = row(0, "Stage 1").lines;
    const baseStage = row(1, "Stage 1").lines;
    expect(sepoliaStage).toContain("Split: 25% of new SAFE");
    expect(sepoliaStage).toContain(`20% to ${WALLET}`);
    // The override is what the second chain signs, so it is what that chain's review says.
    expect(baseStage).toContain(`20% to ${OTHER}`);
    expect(baseStage).not.toContain(`20% to ${WALLET}`);
    for (const lines of [sepoliaStage, baseStage]) {
      expect(lines).toContain("5% to the distribution caller");
      // A 0 to 1 value, never a percentage.
      expect(lines).toContain("Cash out tax: 0.2");
    }
    // The fixture mints on Sepolia only.
    expect(sepoliaStage).toContain(`25 SAFE created at stage start for ${TEST_BENEFICIARY}`);
    expect(baseStage).toContain("No tokens created at stage start on this chain");

    const hat = row(1, "Item 1: Hat");
    expect(hat.value).toBe("4 ETH (20% off 5 ETH)");
    expect(hat.lines).toContain("Supply 10");

    expect(chains[0].find((r) => r.label === "Sepolia: Launch")?.lines).toContain(
      "Creation fee 0.000000000011155111 ETH",
    );
    expect(row(0, "Stage 1").value).toContain(
      new Date((TEST_TIMESTAMP + 600) * 1000).toUTCString(),
    );
  });
});
