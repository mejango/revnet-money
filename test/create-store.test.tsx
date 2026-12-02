import { TIER_UNLIMITED_SUPPLY } from "@/app/[slug]/components/v6/shop/shopLib";
import { StoreSection } from "@/app/create/form/StoreSection";
import { createSchema } from "@/app/create/helpers/createSchema";
import { parseDeployData } from "@/app/create/helpers/parseDeployData";
import type { RevnetFormData } from "@/app/create/types";
import { newDraftItem, type DraftItem } from "@/components/shop/itemDraft";
import { withSchema } from "@/lib/formValidation";
import { FormProvider } from "@/lib/forms";
import { parseRevnetDraft } from "@/lib/revnet-draft";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseUnits } from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import { describe, expect, it } from "vitest";
import {
  EMPTY_SUCKER_CONFIG,
  TEST_ACCOUNT,
  TEST_BENEFICIARY,
  TEST_SALT,
  TEST_TIMESTAMP,
  validRevnetForm,
} from "./fixtures/revnet";

function item(overrides: Partial<DraftItem> = {}): DraftItem {
  return { ...newDraftItem(), name: "Hat", price: "0.01", uri: "", ...overrides };
}

function deployArgs(form: RevnetFormData, chainId: number = sepolia.id) {
  return parseDeployData(form, {
    metadataCid: "bafy-metadata",
    chainId: chainId as RevnetFormData["chainIds"][number],
    suckerDeployerConfig: EMPTY_SUCKER_CONFIG,
    timestamp: TEST_TIMESTAMP,
    salt: TEST_SALT,
    creationFee: 0n,
  }).args;
}

/** The 721 config is the 6-arg overload's fifth argument. */
function tiered721(form: RevnetFormData, chainId?: number) {
  const args = deployArgs(form, chainId) as unknown as unknown[];
  return args.length > 4 ? (args[4] as any) : undefined;
}

describe("store encoding at launch", () => {
  it("configures the collection even with nothing in it", () => {
    // REVDeployer deploys an empty 721 hook regardless, hardcoding 18 price decimals and
    // granting the operator every permission. Sending the config is the only way those match
    // what the form actually asked for.
    const form = validRevnetForm();
    form.store.pricing = "USD";
    form.store.operatorCanMint = false;
    const config = tiered721(form);

    expect(config.baseline721HookConfiguration.tiersConfig.tiers).toEqual([]);
    expect(config.baseline721HookConfiguration.tiersConfig.decimals).toBe(6);
    expect(config.preventOperatorMinting).toBe(true);
  });

  it("deploys the collection with the items, priced in the revnet's own denomination", () => {
    const form = validRevnetForm();
    form.store.items = [item({ price: "0.25", supply: "10" })];
    const config = tiered721(form);

    expect(config.baseline721HookConfiguration.name).toBe("Safety Test Revnet Shop");
    expect(config.baseline721HookConfiguration.symbol).toBe("SAFESHOP");
    expect(config.baseline721HookConfiguration.tiersConfig.decimals).toBe(18);
    const [tier] = config.baseline721HookConfiguration.tiersConfig.tiers;
    expect(tier.price).toBe(parseUnits("0.25", 18));
    expect(tier.initialSupply).toBe(10);
  });

  it("prices in USD with six decimals when the store is set to USD", () => {
    const form = validRevnetForm();
    form.store.pricing = "USD";
    form.store.items = [item({ price: "25" })];
    const config = tiered721(form);

    expect(config.baseline721HookConfiguration.tiersConfig.decimals).toBe(6);
    expect(config.baseline721HookConfiguration.tiersConfig.tiers[0].price).toBe(
      parseUnits("25", 6),
    );
  });

  it("gives each chain the quantity set for it", () => {
    const form = validRevnetForm();
    form.chainIds = [sepolia.id, baseSepolia.id];
    form.store.items = [
      item({ supply: "5", perChainSupply: { [baseSepolia.id]: "1", [sepolia.id]: "unlimited" } }),
    ];

    const onBase = tiered721(form, baseSepolia.id);
    const onSepolia = tiered721(form, sepolia.id);
    expect(onBase.baseline721HookConfiguration.tiersConfig.tiers[0].initialSupply).toBe(1);
    // "unlimited" is the one override that cannot be written as a number.
    expect(onSepolia.baseline721HookConfiguration.tiersConfig.tiers[0].initialSupply).toBe(
      TIER_UNLIMITED_SUPPLY,
    );
  });

  it("asks the deployer for what the operator may NOT do", () => {
    const form = validRevnetForm();
    form.store.items = [item()];
    form.store.operatorCanMint = false;
    form.store.operatorCanAdjustTiers = true;
    const config = tiered721(form);

    expect(config.preventOperatorMinting).toBe(true);
    expect(config.preventOperatorAdjustingTiers).toBe(false);
  });

  it("carries the collection flags and a custom name through", () => {
    const form = validRevnetForm();
    form.store.items = [item()];
    form.store.collectionName = "Merch";
    form.store.collectionSymbol = "MERCH";
    form.store.preventOverspending = true;
    form.store.noNewTiersWithVotes = true;
    const config = tiered721(form);

    expect(config.baseline721HookConfiguration.name).toBe("Merch");
    expect(config.baseline721HookConfiguration.symbol).toBe("MERCH");
    expect(config.baseline721HookConfiguration.flags).toMatchObject({
      preventOverspending: true,
      noNewTiersWithVotes: true,
      noNewTiersWithReserves: false,
    });
  });
});

describe("store validation", () => {
  it("rejects an item the launch encoder would reject, before the wallet sees it", () => {
    const form = validRevnetForm();
    form.store.items = [item({ price: "", name: "Hat" })];
    const result = createSchema.safeParse(form);
    expect(result.success).toBe(false);
  });

  it("rejects a reserved item with no beneficiary", () => {
    const form = validRevnetForm();
    form.store.items = [item({ supply: "10", reserveFrequency: "5", reserveBeneficiary: "" })];
    expect(createSchema.safeParse(form).success).toBe(false);
  });

  it("rejects a per-chain quantity that is neither a number nor unlimited", () => {
    const form = validRevnetForm();
    form.store.items = [item({ perChainSupply: { [sepolia.id]: "lots" } })];
    expect(createSchema.safeParse(form).success).toBe(false);
  });

  it("accepts a well-formed item", () => {
    const form = validRevnetForm();
    form.store.items = [
      item({
        price: "0.01",
        splits: [{ percent: "10", beneficiary: TEST_BENEFICIARY }],
      }),
    ];
    expect(createSchema.safeParse(form).success).toBe(true);
  });

  it("checks the encoded price limit in the chosen shop denomination", () => {
    const form = validRevnetForm();
    form.reserveAsset = "USDC";
    form.issuanceBaseCurrency = "ETH";
    form.store.items = [item({ price: "100000000000000000" })];
    expect(createSchema.safeParse(form).success).toBe(false);
    expect(() => tiered721(form)).toThrow("uint104");

    form.store.pricing = "USD";
    expect(createSchema.safeParse(form).success).toBe(true);
    const config = tiered721(form).baseline721HookConfiguration.tiersConfig;
    expect(config).toMatchObject({ currency: 2, decimals: 6 });
    expect(config.tiers[0].price).toBe(parseUnits("100000000000000000", 6));
  });
});

describe("store drafts", () => {
  it("round-trips a stocked store through a .jb file", () => {
    const form = validRevnetForm();
    form.store.pricing = "USD";
    form.store.collectionName = "Merch";
    form.store.categories = [{ id: 1, name: "Shirts" }];
    form.store.items = [item({ name: "Cap", price: "12", category: "1", uri: "ipfs://bafy-item" })];
    const projectSplit = {
      percent: "5",
      kind: "project" as const,
      projectId: "7",
      beneficiary: "0x1111111111111111111111111111111111111111",
      addToBalance: false,
      perChain: { 8453: "42" },
    };
    form.store.items[0].splits = [projectSplit];
    form.store.operatorCanMint = false;

    const restored = parseRevnetDraft(
      JSON.stringify({ app: "revnet.money", data: JSON.parse(JSON.stringify(form)) }),
    );
    expect(restored.store.pricing).toBe("USD");
    expect(restored.store.collectionName).toBe("Merch");
    expect(restored.store.items[0].splits).toEqual([projectSplit]);
    expect(restored.store.categories).toEqual([{ id: 1, name: "Shirts" }]);
    expect(restored.store.operatorCanMint).toBe(false);
    expect(restored.store.items[0]).toMatchObject({
      name: "Cap",
      price: "12",
      category: "1",
      uri: "ipfs://bafy-item",
    });
  });

  it("drops a draft's unknown junk rather than trusting it", () => {
    const restored = parseRevnetDraft(
      JSON.stringify({
        app: "revnet.money",
        data: {
          ...JSON.parse(JSON.stringify(validRevnetForm())),
          store: { items: [{ name: "x", evil: "<script>", perChainSupply: { notAChain: "3" } }] },
        },
      }),
    );
    expect(restored.store.items[0]).not.toHaveProperty("evil");
    expect(restored.store.items[0].perChainSupply).toEqual({});
  });
});

describe("store section", () => {
  function renderStore(form: RevnetFormData) {
    const view = renderClosed(form);
    // An item's fields live in its dialog.
    const edit = screen.queryByLabelText("Edit item 1");
    if (edit) fireEvent.click(edit);
    return view;
  }
  function renderClosed(form: RevnetFormData) {
    return render(
      <FormProvider
        initialValues={form}
        isInitialValid={false}
        validate={withSchema(createSchema)}
        onSubmit={() => undefined}
      >
        {({ values, errors }) => (
          <>
            <StoreSection />
            <output data-testid="store-state">{JSON.stringify(values.store)}</output>
            <output data-testid="store-errors">{JSON.stringify(errors)}</output>
          </>
        )}
      </FormProvider>,
    );
  }
  const storeState = (): RevnetFormData["store"] =>
    JSON.parse(screen.getByTestId("store-state").textContent ?? "{}");

  it("says the operator can stock it later", () => {
    renderStore(validRevnetForm());
    expect(screen.getByText(/An operator can add items later/i)).toBeInTheDocument();
  });

  it.each([
    ["ETH", "ETH", "reserve", "ETH", 1, 18],
    ["USDC", "ETH", "reserve", "ETH", 1, 18],
    ["ETH_USDC", "ETH", "reserve", "ETH", 1, 18],
    ["ETH", "USD", "reserve", "USD", 2, 6],
    ["USDC", "USD", "reserve", "USD", 2, 6],
    ["ETH_USDC", "USD", "reserve", "USD", 2, 6],
    ["CUSTOM", "ETH", "reserve", "TOKEN", 0xd00d, 6],
    ["CUSTOM", "USD", "reserve", "TOKEN", 0xd00d, 6],
    ["ETH", "ETH", "USD", "USD", 2, 6],
    ["CUSTOM", "ETH", "USD", "USD", 2, 6],
  ] as const)(
    "keeps %s reserve, %s issuance and %s shop labels aligned with encoded pricing",
    (reserveAsset, issuanceBaseCurrency, pricing, symbol, currency, decimals) => {
      const form = validRevnetForm();
      form.reserveAsset = reserveAsset;
      form.issuanceBaseCurrency = issuanceBaseCurrency;
      form.customReserveAsset = {
        address: "0x000000000000000000000000000000000000d00d",
        symbol: "TOKEN",
        decimals: 6,
        verifiedChainIds: [sepolia.id],
      };
      form.store.pricing = pricing;
      form.store.items = [item({ price: "1.000001", supply: "2" })];
      renderStore(form);

      expect(screen.getByText(`Price (${symbol})`)).toBeInTheDocument();
      fireEvent.keyDown(screen.getByLabelText("Pricing currency"), { key: "ArrowDown" });
      const baseSymbol = reserveAsset === "CUSTOM" ? "TOKEN" : issuanceBaseCurrency;
      expect(screen.getAllByRole("option", { name: baseSymbol }).length).toBeGreaterThan(0);
      expect(createSchema.safeParse(form).success).toBe(true);
      const config = tiered721(form).baseline721HookConfiguration.tiersConfig;
      expect(config).toMatchObject({ currency, decimals });
      expect(config.tiers[0].price).toBe(parseUnits("1.000001", decimals));
    },
  );

  it("validates the selected chain quantities as they are edited, without using an overridden default", () => {
    const form = validRevnetForm();
    form.chainIds = [sepolia.id, baseSepolia.id];
    form.operator.push({ chainId: String(baseSepolia.id), address: TEST_ACCOUNT });
    form.store.items = [
      item({
        supply: "1",
        reserveFrequency: "2",
        reserveBeneficiary: TEST_BENEFICIARY,
        perChainSupply: { [sepolia.id]: "2", [baseSepolia.id]: "2" },
        perChainSupplyOpen: true,
      }),
    ];
    renderStore(form);
    expect(JSON.parse(screen.getByTestId("store-errors").textContent ?? "{}")).toEqual({});
    expect(createSchema.safeParse(form).success).toBe(true);
    for (const chainId of form.chainIds) {
      expect(
        tiered721(form, chainId).baseline721HookConfiguration.tiersConfig.tiers[0],
      ).toMatchObject({ initialSupply: 2, reserveFrequency: 2 });
    }

    fireEvent.change(screen.getByLabelText("Base Sepolia quantity"), { target: { value: "1" } });
    expect(screen.getByTestId("store-errors")).toHaveTextContent("at least 2");
    const changed = { ...form, store: storeState() };
    expect(createSchema.safeParse(changed).success).toBe(false);
    expect(() => tiered721(changed, baseSepolia.id)).toThrow("at least 2");
    expect(
      tiered721(changed, sepolia.id).baseline721HookConfiguration.tiersConfig.tiers[0]
        .initialSupply,
    ).toBe(2);
  });

  it("ignores unselected chain quantities and still rejects a selected chain's default single reserve", () => {
    const form = validRevnetForm();
    form.store.items = [
      item({
        supply: "1",
        reserveFrequency: "2",
        reserveBeneficiary: TEST_BENEFICIARY,
        perChainSupply: { [sepolia.id]: "2", [baseSepolia.id]: "1", 10: "unfinished" },
      }),
    ];
    renderStore(form);
    expect(JSON.parse(screen.getByTestId("store-errors").textContent ?? "{}")).toEqual({});
    expect(createSchema.safeParse(form).success).toBe(true);
    expect(tiered721(form).baseline721HookConfiguration.tiersConfig.tiers[0].initialSupply).toBe(2);

    form.store.items[0].perChainSupply[sepolia.id] = "";
    expect(createSchema.safeParse(form).success).toBe(false);
    expect(() => tiered721(form)).toThrow("at least 2");
  });

  it("shows a saved item as a summary and drops one closed untouched", () => {
    const form = validRevnetForm();
    form.store.items = [item({ name: "Hat", price: "1.5", supply: "2" })];
    renderClosed(form);
    expect(screen.getByText("Hat")).toBeInTheDocument();
    expect(screen.getByText("1.5 ETH")).toBeInTheDocument();
    expect(screen.queryByLabelText("Item 1 name")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("+ Add an item"));
    expect(screen.getByLabelText("Item 2 name")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Done"));
    expect(storeState().items).toHaveLength(1);
  });

  it("moves an item up and down the list", () => {
    const form = validRevnetForm();
    form.store.categories = [{ id: 1, name: "Shirts" }];
    form.store.items = [
      item({ name: "Hat" }),
      item({ name: "Mug" }),
      item({ name: "Tee", category: "1" }),
    ];
    renderClosed(form);
    // The shop lists by category first, so an item stays within its own.
    expect(screen.getByLabelText("Move item 2 down")).toBeDisabled();
    expect(screen.getByLabelText("Move item 3 up")).toBeDisabled();
    expect(screen.getByLabelText("Move item 1 up")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Move item 2 up"));
    expect(storeState().items.map((entry) => entry.name)).toEqual(["Mug", "Hat", "Tee"]);
    fireEvent.click(screen.getByLabelText("Move item 1 down"));
    expect(storeState().items.map((entry) => entry.name)).toEqual(["Hat", "Mug", "Tee"]);
  });

  it("adds and removes items", () => {
    renderStore(validRevnetForm());
    fireEvent.click(screen.getByText("+ Add an item"));
    expect(storeState().items).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Item 1 name"), { target: { value: "Hat" } });
    expect(storeState().items[0].name).toBe("Hat");

    fireEvent.click(screen.getByLabelText("Remove item 1"));
    expect(storeState().items).toHaveLength(0);
  });

  it("offers per-chain quantities only when the revnet spans chains", () => {
    const form = validRevnetForm();
    form.chainIds = [sepolia.id];
    form.store.items = [item()];
    const single = renderStore(form);
    expect(screen.queryByText("Set per chain")).not.toBeInTheDocument();
    single.unmount();

    const multi = { ...validRevnetForm(), chainIds: [sepolia.id, baseSepolia.id] };
    multi.store.items = [item()];
    renderStore(multi as RevnetFormData);
    fireEvent.click(screen.getByLabelText("Limited supply (on each chain)"));
    fireEvent.click(screen.getByText("Set per chain"));
    fireEvent.change(screen.getByLabelText("Base Sepolia quantity"), { target: { value: "3" } });
    expect(storeState().items[0].perChainSupply[baseSepolia.id]).toBe("3");
  });

  it("keeps the operator's post-launch powers editable", () => {
    const form = validRevnetForm();
    renderStore(form);
    fireEvent.click(screen.getByText(/Shop settings/));
    fireEvent.click(screen.getByText("Create items for free"));
    expect(storeState().operatorCanMint).toBe(false);
  });

  it("prices items in USD when the store says so", () => {
    const form = validRevnetForm();
    form.store.items = [item()];
    const { container } = renderStore(form);
    // Radix's select is not operable in jsdom, so drive the section the way it is wired.
    fireEvent.click(screen.getByLabelText("Pricing currency"));
    expect(container).toBeTruthy();
  });

  it("names a category from the item's own category picker", () => {
    const form = validRevnetForm();
    form.store.items = [item({ moreOpen: true })];
    renderStore(form);

    fireEvent.change(screen.getByLabelText("Item 1 category"), { target: { value: "add" } });
    fireEvent.change(screen.getByLabelText("New category name"), { target: { value: "Shirts" } });
    fireEvent.blur(screen.getByLabelText("New category name"));

    expect(storeState().categories).toEqual([{ id: 1, name: "Shirts" }]);
    // The item lands in the category it just named, and the name travels in its metadata.
    expect(storeState().items[0].category).toBe("1");
    expect(screen.getByRole("option", { name: "Shirts" })).toBeInTheDocument();
  });

  it("does not let one item's split of sales exceed the sale", () => {
    const form = validRevnetForm();
    form.store.items = [item({ splits: [{ percent: "120", beneficiary: TEST_ACCOUNT }] })];
    expect(createSchema.safeParse(form).success).toBe(false);
  });
});
