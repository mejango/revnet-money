import { V6PayCard } from "@/app/[slug]/components/v6/pay/V6PayCard";
import { jbMultiTerminalAbi, USDC_ADDRESSES } from "@bananapus/nana-sdk-core";
import {
  build721PayMetadata,
  PAY_QUOTE_FAILED_MESSAGE,
  type PreparedUserPay,
  type UserPayTiers,
} from "@bananapus/nana-sdk-core/v6";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { decodeFunctionData, type Address, type Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A payment's tokens go to the account it was prepared for. When the wallet
// switches accounts with the confirm open, pressing Pay must not send the
// prepared payment from the new account: the new account would pay and the
// old one would receive. It rebuilds the payment for the account now
// connected and says so, and only the next press pays.

const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const HASH = `0x${"ab".repeat(32)}` as Hex;

const mocks = vi.hoisted(() => ({
  address: "0x1111111111111111111111111111111111111111" as string | undefined,
  balances: new Map<string, bigint>(),
  write: vi.fn(),
  simulate: vi.fn(),
  /** The connected account has no code: it can sign a Permit2 allowance. */
  plainWallet: false,
  sign: vi.fn(),
  routeError: null as Error | null,
  terminal: "0x3333333333333333333333333333333333333333",
  projectTokenSymbol: "REV",
  minimumBasis: "buyback" as PreparedUserPay["minimumBasis"],
  minReturned: 99n * 10n ** 19n,
  /** Project tokens every quote issues the beneficiary. */
  beneficiaryTokens: 10n ** 21n,
  simulatedTokens: undefined as bigint | undefined,
  reservedTokens: 0n,
  quoteFailed: false,
  failingCartTierCount: 0,
  routeCalls: 0,
  routeGate: null as Promise<void> | null,
  /** Item checkout quotes: how many were asked for, what holds them, and their own outcome. */
  itemQuoteCalls: 0,
  itemQuoteGate: null as Promise<void> | null,
  itemQuoteFailed: false,
  credits: 0n,
  shop: undefined as unknown,
  /** The live inventory read failed, though the last inventory is still held. */
  shopError: false,
  cartHook: vi.fn(),
  routeType: "multi" as "multi" | "swap",
  shopRouteSupported: true,
  payPaused: false,
  cart: [] as unknown[],
  erc20: false,
  /** The ERC-20 paid with when `erc20` is set: its address, and the ticker it claims. */
  erc20Token: "0x7777777777777777777777777777777777777777" as string,
  erc20Symbol: "TKN",
  /** A Safe app is connected: a batch run is one proposal. */
  safeBatch: false,
  /** How the run of a sent hash ends, as core's would. */
  end: (() => undefined) as (hash: `0x${string}`) => unknown,
  runner: null as null | {
    reset: () => void;
    holdReview: () => () => void;
    run: { mock: { calls: { context?: unknown }[][] } };
    set: (patch: { phase?: string; held?: unknown; error?: string | null }) => void;
    state: { phase: string };
  },
  verifiedPairs: [{ peerChainId: 1, projectId: 7n }] as {
    peerChainId: number;
    projectId: bigint;
  }[],
  suckersVerified: true,
}));

const TKN = "0x7777777777777777777777777777777777777777" as Address;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const SHOP_HOOK = "0x4444444444444444444444444444444444444444" as Address;
const SHOP = {
  hook: SHOP_HOOK,
  idTarget: "0x5555555555555555555555555555555555555555" as Address,
  pricingCurrency: 61166,
  pricingDecimals: 18,
  pricingSymbol: "ETH",
  tiers: [
    {
      id: 1,
      price: 10n ** 17n,
      discountPercent: 0,
      remaining: 10,
      unlimited: true,
      cantBuyWithCredits: false,
      resolvedUri: "",
      encodedIpfsUri: "0x",
    },
  ],
};
const cartOf = (quantity: number) => [
  {
    tierId: 1n,
    quantity,
    price: 10n ** 17n,
    currency: 61166,
    hook: SHOP_HOOK,
    chainId: 1,
    name: "Hat",
  },
];

vi.mock("@bananapus/nana-sdk-core/v6", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@bananapus/nana-sdk-core/v6")>();
  return {
    ...sdk,
    resolvePaymentTerminal: async () => ({ address: mocks.terminal, isRouter: false }),
    prepareUserPay: async (_client: unknown, args: { tiers?: UserPayTiers }) => {
      mocks.itemQuoteCalls += 1;
      if (mocks.itemQuoteGate) await mocks.itemQuoteGate;
      if (args.tiers?.tierIdsToMint.length === mocks.failingCartTierCount)
        throw new Error("Item quote unavailable");
      return {
        preview: { beneficiaryTokenCount: mocks.beneficiaryTokens, reservedTokenCount: 0n },
        metadata: args.tiers ? sdk.build721PayMetadata(args.tiers) : "0x",
        minReturnedTokens: mocks.minReturned,
        minimumBasis: mocks.itemQuoteFailed ? "buyback-fallback" : mocks.minimumBasis,
        quoteFailed: mocks.itemQuoteFailed,
      };
    },
  };
});

const WAGMI_CONFIG = vi.hoisted(() => ({}));
vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  // The pay card reads the connection through the provider's config; a stable stand-in here.
  useConfig: () => WAGMI_CONFIG,
  useAccount: () => ({ address: mocks.address, isConnected: true }),
  // Allowance reads answer zero, and the account has code unless a test says it is a plain
  // wallet: a contract wallet approves the terminal for the exact amount.
  usePublicClient: () => ({
    simulateContract: mocks.simulate,
    readContract: async ({ functionName, args }: { functionName: string; args: unknown[] }) =>
      functionName === "allowance" && args.length === 3 ? [0n, 0, 0] : 0n,
    getBlock: async () => ({ timestamp: 1_700_000_000n }),
    getCode: async () => (mocks.plainWallet ? undefined : "0x60"),
  }),
  // The chain's own receipt read, which a Safe proposal never makes.
  useWaitForTransactionReceipt: () => ({
    data: undefined,
    error: null,
    isError: false,
    isLoading: false,
    isSuccess: false,
  }),
}));
vi.mock("@/components/ButtonWithWallet", () => ({
  ButtonWithWallet: ({
    children,
    loading: _loading,
    targetChainId: _chain,
    connectWalletText: _connect,
    ...props
  }: {
    children: ReactNode;
    loading?: boolean;
    targetChainId?: unknown;
    connectWalletText?: string;
  }) => <button {...props}>{children}</button>,
}));
vi.mock("@/lib/safe-connector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/safe-connector")>()),
  isSafeConnection: () => mocks.safeBatch,
}));
vi.mock("@/hooks/useReviewedAction", async (importOriginal) => {
  const { liveReviewedAction } = await import("./support/reviewed-action");
  const runner = liveReviewedAction(
    mocks.write,
    (hash) => mocks.end(hash) as never,
    mocks.simulate,
    () => mocks.safeBatch,
  );
  mocks.runner = runner as never;
  return {
    ...(await importOriginal<typeof import("@/hooks/useReviewedAction")>()),
    useReviewedAction: runner.hook,
    // Core shows and signs the allowance; the card's part is when it asks and what it sends.
    signPayAuthorization: (...args: unknown[]) => mocks.sign(...args),
  };
});
vi.mock("@/hooks/useTokenBalances", () => ({
  useTokenBalances: () => ({ balances: mocks.balances, isLoading: false }),
}));
vi.mock("@/lib/nana/project", () => ({
  useJBChainId: () => 1,
  useJBTokenContext: () => ({
    token: { data: { symbol: mocks.projectTokenSymbol, decimals: 18 } },
  }),
  useJBProjectMetadataContext: () => ({ metadata: { data: { payDisclosure: "No refunds." } } }),
}));
vi.mock("@/lib/nana/suckers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/nana/suckers")>()),
  useSuckers: () => ({
    data: [{ peerChainId: 1, projectId: 7n }],
    verifiedPairs: mocks.verifiedPairs,
    isVerified: mocks.suckersVerified,
    isError: false,
  }),
}));
vi.mock("@/lib/paymentTerminal", () => ({
  resolveBestV6PayRoute: async () => {
    mocks.routeCalls += 1;
    if (mocks.routeGate) await mocks.routeGate;
    if (mocks.routeError) throw mocks.routeError;
    return {
      minimumBasis: mocks.quoteFailed ? "buyback-fallback" : mocks.minimumBasis,
      quoteFailed: mocks.quoteFailed,
      address: mocks.terminal,
      type: mocks.routeType,
      simulatedTokenCount: mocks.simulatedTokens,
      preview: {
        beneficiaryTokenCount: mocks.beneficiaryTokens,
        reservedTokenCount: mocks.reservedTokens,
      },
      metadata: mocks.minimumBasis === "issuance" ? "0x" : "0x5150",
      minReturnedTokens: mocks.minReturned,
    };
  },
}));
vi.mock("@/providers/SignInContext", () => ({
  useRequestSignIn: () => vi.fn(),
}));
vi.mock("@/app/[slug]/components/PayCard/SelectedSuckerContext", () => ({
  useSelectedSucker: () => ({
    selectedSucker: { peerChainId: 1, projectId: 7n },
    setSelectedSucker: vi.fn(),
  }),
}));
vi.mock("@/app/[slug]/components/v6/ShopCartContext", () => ({
  useShopCart: mocks.cartHook,
}));
vi.mock("@/app/[slug]/components/v6/pay/usePayShop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/[slug]/components/v6/pay/usePayShop")>()),
  usePayShop: () => ({ data: mocks.shop, isError: mocks.shopError }),
  usePayShopCredits: () => ({ data: mocks.credits, isLoading: false }),
  usePayShopRoutes: () => ({
    data: mocks.shop
      ? {
          [`${mocks.erc20 ? mocks.erc20Token.toLowerCase() : "0x000000000000000000000000000000000000eeee"}:false`]:
            {
              supported: mocks.shopRouteSupported,
              pricePerUnit: 10n ** 18n,
            },
        }
      : undefined,
    isLoading: false,
  }),
}));
vi.mock("@/app/[slug]/components/v6/pay/usePaySurface", () => {
  const surfaceOf = (token: string, symbol: string) => ({
    tokens: [{ token, decimals: 18, currency: 61166, symbol, viaRouter: false }],
    rulesetStart: 0,
    get pausePay() {
      return mocks.payPaused;
    },
    terminals: ["0x3333333333333333333333333333333333333333"],
  });
  const eth = surfaceOf("0x000000000000000000000000000000000000EEEe", "ETH");
  // One stable surface per ERC-20 identity, as a settled query returns.
  const erc20 = new Map<string, ReturnType<typeof surfaceOf>>();
  const erc20Surface = () => {
    const key = `${mocks.erc20Token}:${mocks.erc20Symbol}`;
    if (!erc20.has(key)) erc20.set(key, surfaceOf(mocks.erc20Token, mocks.erc20Symbol));
    return erc20.get(key)!;
  };
  return { usePaySurface: () => ({ data: mocks.erc20 ? erc20Surface() : eth, isError: false }) };
});
vi.mock("@/app/[slug]/components/v6/pay/V6PayShopStrip", () => ({ V6PayShopStrip: () => null }));

const queryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => {
  window.localStorage.clear();
  mocks.address = A;
  mocks.balances = new Map([
    ["0x000000000000000000000000000000000000EEEe", 10n ** 20n],
    [TKN, 10n ** 20n],
  ]);
  mocks.routeError = null;
  mocks.terminal = "0x3333333333333333333333333333333333333333";
  mocks.projectTokenSymbol = "REV";
  mocks.minimumBasis = "buyback";
  mocks.minReturned = 99n * 10n ** 19n;
  mocks.beneficiaryTokens = 10n ** 21n;
  mocks.simulatedTokens = undefined;
  mocks.reservedTokens = 0n;
  mocks.quoteFailed = false;
  mocks.failingCartTierCount = 0;
  mocks.routeCalls = 0;
  mocks.routeGate = null;
  mocks.itemQuoteCalls = 0;
  mocks.itemQuoteGate = null;
  mocks.itemQuoteFailed = false;
  mocks.credits = 0n;
  mocks.shop = undefined;
  mocks.shopError = false;
  mocks.cartHook.mockReset().mockImplementation(() => ({
    items: mocks.cart,
    remove: vi.fn(),
    setQuantity: vi.fn(),
  }));
  mocks.routeType = "multi";
  mocks.shopRouteSupported = true;
  mocks.payPaused = false;
  mocks.cart = [];
  mocks.erc20 = false;
  mocks.erc20Token = TKN;
  mocks.erc20Symbol = "TKN";
  mocks.verifiedPairs = [{ peerChainId: 1, projectId: 7n }];
  mocks.suckersVerified = true;
  mocks.end = () => undefined;
  mocks.runner?.reset();
  mocks.plainWallet = false;
  mocks.safeBatch = false;
  mocks.sign.mockReset().mockResolvedValue(`0x${"cd".repeat(65)}`);
  mocks.write.mockReset().mockResolvedValue(HASH);
  mocks.simulate.mockReset().mockResolvedValue({ request: {} });
});

describe("shop suggestions for a typed payment", () => {
  const baseTier = SHOP.tiers[0]!;
  const inventory = {
    ...SHOP,
    suggestionsEnabled: true,
    preventOverspending: false,
    tiers: [
      {
        ...baseTier,
        price: 4n * 10n ** 17n,
        unlimited: false,
        remaining: 2,
        availableForPurchase: 2,
      },
      {
        ...baseTier,
        id: 2,
        price: 2n * 10n ** 17n,
        unlimited: false,
        remaining: 5,
        availableForPurchase: 5,
      },
    ],
  };
  const HEADING = /^(?:Paying could also get you|.+ in shop credits you could put toward these:)$/u;
  const creditOffer = (credit: string) => `${credit} in shop credits you could put toward these:`;
  const ESTIMATE = "Previous estimate, updating";
  const pressed = (name: string) => screen.findByRole("button", { name }, { timeout: 3_000 });
  const offered = (name: string) => screen.queryByRole("button", { name });
  /** Presses each named row's own Add in turn, twice at once when asked. */
  const addRows = async (names: string[], twice = false) => {
    for (const name of names) {
      const add = await pressed(`Add ${name}`);
      act(() => {
        fireEvent.click(add);
        if (twice) fireEvent.click(add);
      });
    }
  };
  const tiersOf = (...tierIdsToMint: bigint[]) =>
    build721PayMetadata({ metadataIdTarget: SHOP.idTarget, tierIdsToMint });
  const reviewed = () => mocks.runner!.run.mock.calls.at(-1)![0]!.context;
  /** Nothing an Add does may reach the wallet, open the review, or change the typed amount. */
  const expectOnlyTheCartChanged = (amount: HTMLElement, typed: string) => {
    expect(amount).toHaveValue(typed);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.simulate).not.toHaveBeenCalled();
  };

  /** 56px square, 64px from 640px, with a 1px neutral border whether or not artwork loaded. */
  const expectArtFrame = (frame: Element) =>
    expect(frame).toHaveClass("size-14", "sm:size-16", "shrink-0", "border", "border-zinc-200");

  /** `typed` null leaves the amount alone, as for a cart picked in the Shop before any typing. */
  async function renderShop(typed: string | null = "1.05") {
    const cart = await vi.importActual<typeof import("@/app/[slug]/components/v6/ShopCartContext")>(
      "@/app/[slug]/components/v6/ShopCartContext",
    );
    mocks.cartHook.mockImplementation(cart.useShopCart);
    const client = queryClient();
    /** Picks an item the way the Shop does, outside any offer. */
    const ShopPick = () => {
      const { add } = cart.useShopCart();
      return (
        <>
          {inventory.tiers.map((tier) => (
            <button
              key={tier.id}
              onClick={() =>
                add({
                  tierId: BigInt(tier.id),
                  quantity: 1,
                  price: tier.price,
                  currency: SHOP.pricingCurrency,
                  hook: SHOP_HOOK,
                  chainId: 1,
                })
              }
            >
              Shop pick #{tier.id}
            </button>
          ))}
        </>
      );
    };
    const view = render(<V6PayCard />, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <cart.ShopCartsProvider>
            <cart.ShopCartProvider scope="project">
              <ShopPick />
              {children}
            </cart.ShopCartProvider>
          </cart.ShopCartsProvider>
        </QueryClientProvider>
      ),
    });
    const amount = screen.getByLabelText("Amount");
    if (typed !== null) fireEvent.change(amount, { target: { value: typed } });
    return { ...view, amount };
  }
  /** The receipt answers what is typed and in the cart now, not an amount still being read. */
  const quoted = () => screen.findByText("You get at least", undefined, { timeout: 3_000 });
  const typeAmount = (amount: HTMLElement, value: string) =>
    fireEvent.change(amount, { target: { value } });
  /** pay(projectId, token, amount, beneficiary, minReturnedTokens, memo, metadata) */
  const payAndRead = async () => {
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    return mocks.write.mock.calls[0]![0] as { value: bigint; data: Hex; args: readonly unknown[] };
  };

  it("shows the full issuance quote before a wallet connects", async () => {
    mocks.address = undefined;
    mocks.projectTokenSymbol = "SOS";
    mocks.minimumBasis = "issuance";
    mocks.beneficiaryTokens = mocks.minReturned = 100n * 10n ** 18n;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    typeAmount(screen.getByLabelText("Amount"), "0.01");
    expect(await screen.findByText("100 SOS", undefined, { timeout: 3_000 })).toBeVisible();
    expect(screen.getByText("You get")).toBeVisible();
    expect(mocks.simulate).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "quotes and signs 100 SOS for 0.01 ETH with poster checkout %s",
    async (poster) => {
      const price = 10n ** 16n;
      const issued = 100n * 10n ** 18n;
      mocks.projectTokenSymbol = "SOS";
      mocks.minimumBasis = "issuance";
      // A funded public call can prove tokens that a direct terminal's preview didn't report.
      // The tier-specific checkout uses its own preview with the tier metadata.
      mocks.beneficiaryTokens = poster ? issued : 0n;
      mocks.simulatedTokens = poster ? undefined : issued;
      mocks.minReturned = issued;
      if (poster) {
        mocks.shop = { ...SHOP, tiers: [{ ...SHOP.tiers[0]!, price }] };
        mocks.cart = [{ ...cartOf(1)[0]!, name: "SOS Poster", price }];
      }
      render(
        <QueryClientProvider client={queryClient()}>
          <V6PayCard />
        </QueryClientProvider>,
      );
      typeAmount(screen.getByLabelText("Amount"), "0.01");
      expect(await screen.findByText("100 SOS", undefined, { timeout: 3_000 })).toBeVisible();
      expect(screen.getByText("You get")).toBeVisible();
      const payment = await payAndRead();
      expect(payment.value).toBe(price);
      const call = decodeFunctionData({ abi: jbMultiTerminalAbi, data: payment.data });
      expect(call.functionName).toBe("pay");
      expect(call.args?.[2]).toBe(price);
      expect(call.args?.[4]).toBe(issued);
      expect(call.args?.[6]).toBe(poster ? tiersOf(1n) : "0x");
      expect(reviewed()).toContainEqual(
        expect.objectContaining({
          label: "You get",
          value: "100 SOS",
          ...(poster ? { lines: ["1 SOS Poster"] } : {}),
        }),
      );
    },
  );

  it("preserves selections made in the Shop while the paid cart's receipt is open", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop("1.05");
    fireEvent.click(await pressed("Add Item #1"));
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const receipt = await screen.findByRole("dialog", { name: "Payment confirmed" });
    fireEvent.click(screen.getByRole("button", { name: "Shop pick #2" }));
    await pressed("Remove one Item #2");
    fireEvent.click(within(receipt).getByRole("button", { name: "Done" }));
    expect(await pressed("Remove one Item #1")).toBeVisible();
    expect(await pressed("Remove one Item #2")).toBeVisible();
    expect(amount).toHaveValue("1.05");
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });

  it("adds each offered tier by its own row, with no bulk action, and signs for the full typed payment and exact tiers", async () => {
    const cid = "bafkreihz5xk2crdko5mllpxbfa443m2o6pmzcmbg5b3uvif6ho4x45z674";
    mocks.shop = {
      ...inventory,
      tiers: inventory.tiers.map((tier) =>
        tier.id === 1
          ? {
              ...tier,
              resolvedUri: `data:application/json,${encodeURIComponent(JSON.stringify({ name: "Print", image: `ipfs://${cid}` }))}`,
            }
          : tier,
      ),
    };
    const pending = deferred<void>();
    mocks.routeGate = pending.promise;
    const { amount } = await renderShop();
    await waitFor(() => expect(mocks.routeCalls).toBeGreaterThan(0));
    expect(screen.queryByText(HEADING)).toBeNull();
    pending.resolve();

    expect(await screen.findByText(HEADING)).toBeVisible();
    expect(screen.queryByText(/Paying this/)).toBeNull();
    const printName = await screen.findByText("2 × Print");
    const print = printName.closest("li")!;
    const art = print.querySelector("img")!;
    expect(art).toHaveAttribute("src", `https://juicebox.center/ipfs/${cid}`);
    expectArtFrame(art.parentElement!);
    fireEvent.error(art);
    expect(printName).toBeVisible();
    expect(within(print).getByText("#1")).toBeVisible();
    // The fallback text sits directly in the same bordered frame.
    expectArtFrame(within(print).getByText("#1"));
    // Every row carries its own visible Add, named for its item.
    const addPrint = within(print).getByRole("button", { name: "Add Print" });
    expect(addPrint).toHaveTextContent(/^Add$/);
    const other = () => screen.getByText("1 × Item #2").closest("li")!;
    expect(within(other()).getByRole("button", { name: "Add Item #2" })).toBeVisible();
    // The rows' own Adds are the only way in: nothing adds the whole offer at once.
    expect(offered("Add all")).toBeNull();
    // Nothing is selected yet: the hook keeps the whole payment as new shop credit.
    expect(screen.getByText("You get at least")).toBeVisible();
    expect(screen.getByText(creditOffer("1.05 ETH"))).toBeVisible();
    expect(screen.queryByText("Paying could also get you")).toBeNull();
    expect(screen.queryByText(/of shop credits/)).toBeNull();
    expect(screen.queryByText(/Additional project payment|becomes shop credit/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove one/ })).toBeNull();
    expect(screen.queryByText("and", { exact: true })).toBeNull();
    fireEvent.click(addPrint);

    // Only that tier's whole offered quantity is in the cart; the other row is still offered.
    await pressed("Remove one Print");
    // The selected row frames the same artwork, and its fallback, at the same size.
    const cartArt = screen.getByText("Print").closest("p")!.parentElement!.previousElementSibling!;
    expectArtFrame(cartArt);
    const cartImage = cartArt.querySelector("img")!;
    expect(cartImage).toHaveAttribute("src", `https://juicebox.center/ipfs/${cid}`);
    fireEvent.error(cartImage);
    expect(within(cartArt as HTMLElement).getByText("#1")).toBeVisible();
    expectArtFrame(cartArt);
    // Selected rows sit directly under You get: no box around the list, no rule above its totals.
    const cartList = cartArt.parentElement!.parentElement!;
    expect(cartList).toHaveClass("space-y-3");
    expect(cartList.nextElementSibling).toHaveTextContent("2 items");
    for (const part of [cartList.parentElement!, cartList, cartList.nextElementSibling!]) {
      expect(part.className).not.toMatch(/\bborder|\bbg-/);
    }
    expect(screen.queryByText("2 × Print")).toBeNull();
    expect(offered("Add Print")).toBeNull();
    expect(within(other()).getByRole("button", { name: "Add Item #2" })).toBeVisible();
    // The credit is what the selected cart leaves, never what adding the offer would leave.
    const credit = await screen.findByText(creditOffer("0.25 ETH"));
    const tokenAmount = screen.getByText("You get at least").nextElementSibling!;
    const and = screen.getByText("and", { exact: true });
    const before = (first: Element, second: Element) =>
      expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    before(tokenAmount, and);
    before(and, cartList);
    before(cartList, credit);
    before(credit, within(other()).getByRole("button", { name: "Add Item #2" }));
    expect(screen.queryByText(/Additional project payment|becomes shop credit/)).toBeNull();
    expectOnlyTheCartChanged(amount, "1.05");

    fireEvent.click(screen.getByRole("button", { name: "Add Item #2" }));
    await screen.findByText("0.05 ETH of shop credits");
    expect(screen.queryByText(/Additional project payment|becomes shop credit/)).toBeNull();
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(offered("Add Item #2")).toBeNull();
    expectOnlyTheCartChanged(amount, "1.05");

    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const call = mocks.write.mock.calls[0]![0];
    expect(reviewed()).toContainEqual(
      expect.objectContaining({ label: "Additional project payment", value: "0.05 ETH" }),
    );
    expect(call.value).toBe(105n * 10n ** 16n);
    expect(call.args[2]).toBe(call.value);
    // Each row added its own tier's offered quantity, once.
    expect(call.args[6]).toBe(tiersOf(1n, 1n, 2n));
  });

  it("shows every eligible tier with its own Add, without a disclosure or a bulk action", async () => {
    mocks.shop = {
      ...inventory,
      tiers: Array.from({ length: 4 }, (_, i) => ({
        ...inventory.tiers[0]!,
        id: i + 1,
        price: 2n * 10n ** 17n,
        remaining: 1,
        availableForPurchase: 1,
      })),
    };
    await renderShop();
    await pressed("Add Item #1");
    for (const id of [1, 2, 3, 4]) expect(offered(`Add Item #${id}`)).toBeVisible();
    expect(offered("Add all")).toBeNull();
    expect(screen.getByText(HEADING).parentElement?.querySelector("details")).toBeNull();
  });

  it("pays for one accepted row alone, with the remainder of that cart", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop();
    fireEvent.click(await pressed("Add Item #2"));
    await screen.findByText(creditOffer("0.85 ETH"));
    expect(screen.getByText("2 × Item #1")).toBeVisible();
    expect(offered("Add Item #1")).toBeVisible();
    expectOnlyTheCartChanged(amount, "1.05");

    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const call = mocks.write.mock.calls[0]![0];
    expect(reviewed()).toContainEqual(
      expect.objectContaining({ label: "Additional project payment", value: "0.85 ETH" }),
    );
    expect(call.value).toBe(105n * 10n ** 16n);
    expect(call.args[2]).toBe(call.value);
    expect(call.args[6]).toBe(tiersOf(2n));
  });

  it("shows each row's live unit price in the shop's currency, before and after Add", async () => {
    // A quarter off 0.4; two fit the payment. The shop prices in USDC while the payer pays ETH.
    const discounted = { ...inventory.tiers[0]!, discountPercent: 50 };
    const single = { ...inventory.tiers[1]!, remaining: 1, availableForPurchase: 1 };
    const priced = { ...inventory, pricingCurrency: 12345, pricingSymbol: "USDC" };
    mocks.shop = { ...priced, tiers: [discounted, single] };
    const { rerender } = await renderShop();

    const offeredRow = (await screen.findByText("2 × Item #1")).closest("li")!;
    // One unit's price rather than the line's 0.6, marked "each" only above one.
    const offeredPrice = within(offeredRow).getByText("0.3 USDC each");
    // Smaller and muted under the name.
    expect(offeredPrice).toHaveClass("text-xs", "text-zinc-500");
    expect(offeredPrice.previousElementSibling).toHaveTextContent("2 × Item #1");
    const offeredSingle = screen.getByText("1 × Item #2").closest("li")!;
    expect(within(offeredSingle).getByText("0.2 USDC")).toBeVisible();
    expect(screen.queryByText(/0\.6 USDC/)).toBeNull();

    fireEvent.click(within(offeredRow).getByRole("button", { name: "Add Item #1" }));
    const selectedRow = async (id: number) =>
      (await pressed(`Remove one Item #${id}`)).parentElement!.previousElementSibling!;
    const selectedPrice = within((await selectedRow(1)) as HTMLElement).getByText("0.3 USDC each");
    expect(selectedPrice).toHaveClass("text-xs", "text-zinc-500");
    expect(selectedPrice.previousElementSibling).toHaveTextContent(/^Item #1$/);
    fireEvent.click(within(offeredSingle).getByRole("button", { name: "Add Item #2" }));
    expect(await selectedRow(2)).toHaveTextContent(/^Item #20\.2 USDC$/);

    // The discount ends: the row follows the current tier, not the price it was added at.
    mocks.shop = { ...priced, tiers: [{ ...discounted, discountPercent: 0 }, single] };
    rerender(<V6PayCard />);
    expect(await selectedRow(1)).toHaveTextContent(/^Item #10\.4 USDC each$/);

    // A failed inventory read, then a tier gone from it, each leave the name alone.
    mocks.shopError = true;
    rerender(<V6PayCard />);
    expect(await selectedRow(1)).toHaveTextContent(/^Item #1$/);
    mocks.shopError = false;
    mocks.shop = { ...priced, tiers: [single] };
    rerender(<V6PayCard />);
    expect(await selectedRow(1)).toHaveTextContent(/^Item #1$/);
    expect(await selectedRow(2)).toHaveTextContent(/^Item #20\.2 USDC$/);
  });

  it("adds each row once however often its Add is pressed", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop();
    await addRows(["Item #1", "Item #2"], true);
    await screen.findByText("0.05 ETH of shop credits");
    expect(screen.queryByText(HEADING)).toBeNull();
    expectOnlyTheCartChanged(amount, "1.05");

    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(mocks.write.mock.calls[0]![0].args[6]).toBe(tiersOf(1n, 1n, 2n));
  });

  it("offers nothing more once a new amount or less stock no longer covers the accepted row", async () => {
    mocks.shop = inventory;
    const { amount, rerender } = await renderShop();
    fireEvent.click(await pressed("Add Item #1"));
    await pressed("Add Item #2");

    // 0.8 buys exactly the two already in the cart: nothing is left to offer.
    fireEvent.change(amount, { target: { value: "0.8" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(offered("Add Item #2")).toBeNull();

    // One of the two is bought by someone else: the cart is held for the payer to change.
    fireEvent.change(amount, { target: { value: "1.05" } });
    await pressed("Add Item #2");
    const [first, second] = inventory.tiers;
    mocks.shop = {
      ...inventory,
      tiers: [{ ...first!, remaining: 1, availableForPurchase: 1 }, second!],
    };
    rerender(<V6PayCard />);
    await screen.findByText(/no longer available in this quantity/);
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(offered("Add Item #2")).toBeNull();
    expect(pay).toBeDisabled();
    expectOnlyTheCartChanged(amount, "1.05");
  });

  it("keeps the rest of an exact-payment offer addable while refusing to pay for a part of it", async () => {
    mocks.shop = { ...inventory, preventOverspending: true };
    mocks.failingCartTierCount = 2;
    const { amount } = await renderShop("1");
    const addFirst = await pressed("Add Item #1");
    // An exact-payment shop keeps no excess, with or without items.
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    fireEvent.click(addFirst);
    await screen.findByText(/couldn.t check what you will receive/i);
    expect(screen.getByText(/requires an exact payment/)).toBeVisible();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    const pay = screen.getByRole("button", { name: "Pay" });
    expect(pay).toBeDisabled();
    fireEvent.click(pay);
    expect(offered("Add Item #2")).toBeVisible();
    expectOnlyTheCartChanged(amount, "1");

    fireEvent.click(screen.getByRole("button", { name: "Add Item #2" }));
    await waitFor(() => expect(pay).toBeEnabled());
    expect(screen.queryByText(/requires an exact payment/)).toBeNull();
    expect(
      screen.queryByText(/of shop credits|in shop credit|Additional project payment/u),
    ).toBeNull();
    expectOnlyTheCartChanged(amount, "1");
    fireEvent.click(pay);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const call = mocks.write.mock.calls[0]![0];
    expect(call.value).toBe(10n ** 18n);
    expect(call.args[2]).toBe(call.value);
    expect(call.args[6]).toBe(tiersOf(1n, 1n, 2n));
  });

  it("withholds remaining suggestions when a partial cart's quote fails at a shop allowing extra payment", async () => {
    mocks.shop = inventory;
    mocks.failingCartTierCount = 2;
    const { amount } = await renderShop();
    fireEvent.click(await pressed("Add Item #1"));
    await screen.findByText(/couldn.t check what you will receive/i);
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(offered("Add Item #2")).toBeNull();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    expectOnlyTheCartChanged(amount, "1.05");
  });

  it("keeps the typed amount when the first item is picked by hand", async () => {
    const { amount, rerender } = await renderShop("0.45");
    // Inventory can finish after the payer has typed but before they select anything.
    mocks.shop = inventory;
    rerender(<V6PayCard />);
    await pressed("Add Item #1");
    fireEvent.click(screen.getByRole("button", { name: "Shop pick #2" }));
    await pressed("Remove one Item #2");
    expect(await screen.findByText("1 × Item #2")).toBeVisible();
    expectOnlyTheCartChanged(amount, "0.45");
  });

  it("lets a cart built by hand set its own total until the payer types an amount, then offers what the rest covers", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop(null);
    fireEvent.click(screen.getByRole("button", { name: "Shop pick #2" }));
    // Nothing typed: the cart owns the amount, follows its quantities, and leaves nothing to offer.
    await waitFor(() => expect(amount).toHaveValue("0.2"));
    fireEvent.click(await pressed("Add one Item #2"));
    await waitFor(() => expect(amount).toHaveValue("0.4"));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #2" }));
    await waitFor(() => expect(amount).toHaveValue("0.2"));
    await quoted();
    expect(screen.queryByText(HEADING)).toBeNull();
    // The payment equals the cart's cost: no credit is earned.
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();

    // 0.45 with an empty cart would buy one Item #1. The held Item #2 stays, and the rest buys
    // one more of it.
    typeAmount(amount, "0.45");
    expect(await screen.findByText("1 × Item #2", undefined, { timeout: 3_000 })).toBeVisible();
    expect(screen.getByText(HEADING)).toBeVisible();
    expect(offered("Add Item #1")).toBeNull();
    await screen.findByText(creditOffer("0.25 ETH"), undefined, { timeout: 3_000 });

    typeAmount(amount, "0.85");
    expect(await screen.findByText("1 × Item #1", undefined, { timeout: 3_000 })).toBeVisible();
    expect(screen.getByText("1 × Item #2")).toBeVisible();
    await screen.findByText(creditOffer("0.65 ETH"), undefined, { timeout: 3_000 });
    fireEvent.click(screen.getByRole("button", { name: "Add Item #1" }));
    await screen.findByText(creditOffer("0.25 ETH"));
    expect(offered("Add Item #1")).toBeNull();
    expect(offered("Add Item #2")).toBeVisible();
    expectOnlyTheCartChanged(amount, "0.85");

    const call = await payAndRead();
    expect(reviewed()).toContainEqual(
      expect.objectContaining({ label: "Additional project payment", value: "0.25 ETH" }),
    );
    expect(call.value).toBe(85n * 10n ** 16n);
    expect(call.args[2]).toBe(call.value);
    expect(call.args[6]).toBe(tiersOf(2n, 1n));
  });

  it("offers extras again after an accepted tier is removed and after the amount changes over kept items", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop();
    await addRows(["Item #1", "Item #2"]);
    await screen.findByText("0.05 ETH of shop credits");
    expect(screen.queryByText(HEADING)).toBeNull();

    // The removed tier's share of the typed amount is on offer again; the amount is untouched.
    // Each removal raises the credit by that item's price once the smaller cart is quoted.
    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #2" }));
    expect(await screen.findByText("1 × Item #2")).toBeVisible();
    expect(offered("Add Item #1")).toBeNull();
    await screen.findByText(creditOffer("0.25 ETH"));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #1" }));
    expect(await screen.findByText("1 × Item #1")).toBeVisible();
    expect(screen.getByText("1 × Item #2")).toBeVisible();
    await screen.findByText(creditOffer("0.65 ETH"));
    expectOnlyTheCartChanged(amount, "1.05");

    // A larger payment keeps the one held, then spends what is left on the stock that remains.
    typeAmount(amount, "2");
    expect(await screen.findByText("5 × Item #2", undefined, { timeout: 3_000 })).toBeVisible();
    expect(screen.getByText("1 × Item #1")).toBeVisible();
    await addRows(["Item #1", "Item #2"], true);
    await screen.findByText("0.2 ETH of shop credits");
    expect(screen.queryByText(HEADING)).toBeNull();
    expectOnlyTheCartChanged(amount, "2");

    const call = await payAndRead();
    expect(reviewed()).toContainEqual(
      expect.objectContaining({ label: "Additional project payment", value: "0.2 ETH" }),
    );
    expect(call.value).toBe(2n * 10n ** 18n);
    expect(call.args[2]).toBe(call.value);
    // Each tier holds its offered total once, however often its row was pressed.
    expect(call.args[6]).toBe(tiersOf(1n, 1n, 2n, 2n, 2n, 2n, 2n));
  });

  it("counts shop credit toward kept items and extras, and stops a payment the credit cannot stretch", async () => {
    mocks.shop = inventory;
    mocks.credits = 2n * 10n ** 17n;
    const { amount } = await renderShop("0.85");
    // 0.85 and 0.2 of credit cover both of Item #1 and one Item #2.
    const addFirst = await pressed("Add Item #1");
    // The 0.2 already held is not new: only the payment itself is.
    expect(screen.getByText(creditOffer("0.85 ETH"))).toBeVisible();
    fireEvent.click(addFirst);
    // 0.85 fresh against the cart's full 0.8, not against the 0.6 left after the credit applied.
    await screen.findByText(creditOffer("0.05 ETH"));
    expect(screen.queryByText(creditOffer("0.25 ETH"))).toBeNull();
    expect(screen.getByText("Shop credit applied")).toBeVisible();
    expect(screen.getByText("1 × Item #2")).toBeVisible();

    // 0.5 and the credit fall short of the 0.8 in the cart: nothing more, and nothing to pay.
    typeAmount(amount, "0.5");
    await screen.findByText(/cost more than the payment amount/, undefined, { timeout: 3_000 });
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();

    // 0.6 and the credit pay for the cart exactly.
    typeAmount(amount, "0.6");
    const call = await payAndRead();
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(
      screen.queryByText(/of shop credits|in shop credit|Additional project payment/u),
    ).toBeNull();
    expect(call.value).toBe(6n * 10n ** 17n);
    expect(call.args[6]).toBe(tiersOf(1n, 1n));
  });

  it("offers an exact-payment shop's kept cart only extras that land on the exact total", async () => {
    mocks.shop = { ...inventory, preventOverspending: true };
    const { amount } = await renderShop("1");
    await addRows(["Item #1", "Item #2"]);
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #2" }));
    await screen.findByText(/requires an exact payment/);
    expect(offered("Add Item #2")).toBeVisible();
    expect(pay).toBeDisabled();

    // 0.1 over the kept items buys nothing, so no extras could make 0.9 exact.
    typeAmount(amount, "0.9");
    await quoted();
    expect(screen.getByText(/requires an exact payment/)).toBeVisible();
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(pay).toBeDisabled();

    typeAmount(amount, "0.8");
    const call = await payAndRead();
    expect(screen.queryByText(/requires an exact payment/)).toBeNull();
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(call.value).toBe(8n * 10n ** 17n);
    expect(call.args[6]).toBe(tiersOf(1n, 1n));
  });

  it("keeps the last quote as a labelled estimate while a changed cart is quoted, and signs only the fresh minimum", async () => {
    mocks.shop = inventory;
    const { amount } = await renderShop();
    const add = await pressed("Add Item #1");
    expect(screen.getByText("You get at least")).toBeVisible();
    expect(screen.getByText("990 REV")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByText(creditOffer("1.05 ETH"))).toBeVisible();

    // The cart's own quote is held: the hook can change what the same payment returns.
    const cartQuote = deferred<void>();
    mocks.itemQuoteGate = cartQuote.promise;
    fireEvent.click(add);
    await waitFor(() => expect(mocks.itemQuoteCalls).toBeGreaterThan(0));
    expect(screen.getByText(ESTIMATE)).toBeVisible();
    expect(screen.getByText("990 REV")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("You get at least")).toBeNull();
    // An estimate promises no credit: neither the empty cart's nor the changed cart's.
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    expect(screen.queryByRole("status", { name: "Calculating token return" })).toBeNull();
    const pay = screen.getByRole("button", { name: "Pay" });
    expect(pay).toBeDisabled();
    fireEvent.click(pay);
    expectOnlyTheCartChanged(amount, "1.05");

    mocks.minReturned = 5n * 10n ** 20n;
    cartQuote.resolve();
    expect(await screen.findByText("500 REV")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByText("You get at least")).toBeVisible();
    expect(screen.getByText(creditOffer("0.25 ETH"))).toBeVisible();
    expect(screen.queryByText(ESTIMATE)).toBeNull();
    expect(screen.queryByText("990 REV")).toBeNull();

    // Another amount is another payment: its last quote is no estimate for it.
    const amountQuote = deferred<void>();
    mocks.itemQuoteGate = amountQuote.promise;
    const asked = mocks.itemQuoteCalls;
    typeAmount(amount, "1.1");
    await waitFor(() => expect(mocks.itemQuoteCalls).toBeGreaterThan(asked), { timeout: 3_000 });
    expect(screen.queryByText(ESTIMATE)).toBeNull();
    expect(screen.queryByText("You get at least")).toBeNull();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    expect(screen.queryByText("500 REV")).toBeNull();
    expect(screen.getByRole("status", { name: "Calculating token return" })).toBeInTheDocument();
    expect(pay).toBeDisabled();

    mocks.minReturned = 6n * 10n ** 20n;
    amountQuote.resolve();
    await screen.findByText("600 REV");
    const call = await payAndRead();
    expect(call.value).toBe(11n * 10n ** 17n);
    expect(call.args[2]).toBe(call.value);
    expect(call.args[4]).toBe(6n * 10n ** 20n);
    expect(call.args[6]).toBe(tiersOf(1n, 1n));
  });

  it("drops the estimate when the changed cart's quote fails", async () => {
    mocks.shop = inventory;
    mocks.failingCartTierCount = 3;
    const { amount } = await renderShop();
    fireEvent.click(await pressed("Add Item #1"));
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());

    const cartQuote = deferred<void>();
    mocks.itemQuoteGate = cartQuote.promise;
    fireEvent.click(screen.getByRole("button", { name: "Add Item #2" }));
    expect(await screen.findByText(ESTIMATE)).toBeVisible();
    expect(screen.getByText("990 REV")).toBeVisible();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    cartQuote.resolve();
    await screen.findByText(/couldn.t check what you will receive/i);
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    expect(screen.queryByText(ESTIMATE)).toBeNull();
    expect(screen.queryByText("You get at least")).toBeNull();
    expect(screen.queryByText("990 REV")).toBeNull();
    expect(pay).toBeDisabled();
    expectOnlyTheCartChanged(amount, "1.05");
  });

  it("shows no estimate from a quote that failed to price the payment", async () => {
    mocks.shop = inventory;
    mocks.itemQuoteFailed = true;
    await renderShop();
    fireEvent.click(await pressed("Add Item #1"));
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });
    // A quote that could not price the payment is no evidence of what the hook will keep.
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();

    mocks.itemQuoteGate = new Promise(() => {});
    const asked = mocks.itemQuoteCalls;
    fireEvent.click(screen.getByRole("button", { name: "Remove one Item #1" }));
    await waitFor(() => expect(mocks.itemQuoteCalls).toBeGreaterThan(asked));
    expect(screen.queryByText(ESTIMATE)).toBeNull();
    expect(screen.queryByText("990 REV")).toBeNull();
    expect(screen.getByRole("status", { name: "Calculating token return" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
  });

  it("preserves the typed payment when a selected item gets more expensive and when the last item is removed", async () => {
    const one = { ...inventory.tiers[0]!, remaining: 1, availableForPurchase: 1 };
    mocks.shop = { ...inventory, tiers: [one] };
    const { amount, rerender } = await renderShop();
    // A one-row offer has that row's Add and nothing else.
    const add = await pressed("Add Item #1");
    expect(screen.getAllByRole("button", { name: /^Add Item #/ })).toHaveLength(1);
    expect(offered("Add all")).toBeNull();
    fireEvent.click(add);
    const remove = await screen.findByRole("button", { name: /Remove one/ });
    mocks.shop = { ...inventory, tiers: [{ ...one, price: 2n * 10n ** 18n }] };
    rerender(<V6PayCard />);
    expect(amount).toHaveValue("1.05");
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Remove one/ })).toBeNull());
    expect(amount).toHaveValue("1.05");
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("stops a reviewed part of the offer if NFT minting switches off before signing", async () => {
    mocks.shop = inventory;
    const { rerender } = await renderShop();
    const runs = mocks.runner!.run.mock.calls.length;
    fireEvent.click(await pressed("Add Item #1"));
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled());
    const release = mocks.runner!.holdReview();
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");
    // The review is of the accepted row alone, with that cart's remainder.
    await waitFor(() => expect(mocks.runner!.run.mock.calls.length).toBeGreaterThan(runs));
    expect(reviewed()).toContainEqual(
      expect.objectContaining({ label: "Additional project payment", value: "0.25 ETH" }),
    );
    mocks.shop = { ...inventory, suggestionsEnabled: false };
    rerender(<V6PayCard />);
    release();
    await within(confirm).findByText(/item checkout on this route is unavailable/i);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("keeps the exact credit in the offer, then in the cart receipt, when the payment issues no tokens", async () => {
    mocks.shop = inventory;
    mocks.beneficiaryTokens = 0n;
    mocks.minReturned = 0n;
    const typed = "0.200000000000000001";
    const { amount } = await renderShop(typed);
    // No rounding up to another amount or down to none.
    expect(
      await screen.findByText(creditOffer(`${typed} ETH`), undefined, {
        timeout: 3_000,
      }),
    ).toBeVisible();
    expect(screen.queryByText("You get")).toBeNull();
    expect(screen.queryByText("You get at least")).toBeNull();
    expect(screen.queryByText(/REV$/)).toBeNull();

    fireEvent.click(await pressed("Add Item #2"));
    await screen.findByText("0.000000000000000001 ETH of shop credits");
    expect(screen.getByText("You get")).toBeVisible();
    expect(screen.queryByText("and", { exact: true })).toBeNull();
    expectOnlyTheCartChanged(amount, typed);

    const call = await payAndRead();
    expect(call.value).toBe(2n * 10n ** 17n + 1n);
    expect(call.args[2]).toBe(call.value);
    expect(call.args[4]).toBe(0n);
    expect(call.args[6]).toBe(tiersOf(2n));
  });

  it("promises credits for this chain's USDC by address, and none for a token that only carries the ticker", async () => {
    mocks.shop = { ...inventory, pricingSymbol: "USDC" };
    mocks.erc20 = true;
    mocks.erc20Symbol = "USDC";
    // The terminal credits what an arbitrary ERC-20 actually delivers, which can be less than typed.
    const impostor = await renderShop();
    await screen.findByText("Paying could also get you");
    expect(screen.getByText("990 REV")).toBeVisible();
    expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    impostor.unmount();
    window.localStorage.clear();

    mocks.erc20Token = USDC_ADDRESSES[1];
    mocks.balances = new Map([[mocks.erc20Token, 10n ** 20n]]);
    await renderShop();
    expect(await screen.findByText(creditOffer("1.05 USDC"))).toBeVisible();
  });

  it.each(["disabled", "unknown", "unsupported currency", "router", "paused"] as const)(
    "withholds suggestions and credits when checkout is %s",
    async (condition) => {
      mocks.shop =
        condition === "disabled"
          ? { ...inventory, suggestionsEnabled: false }
          : condition === "unknown"
            ? { ...inventory, preventOverspending: null }
            : inventory;
      mocks.shopRouteSupported = condition !== "unsupported currency";
      mocks.payPaused = condition === "paused";
      mocks.routeType = condition === "router" ? "swap" : "multi";
      await renderShop();
      await screen.findByText("990 REV");
      expect(screen.queryByText(HEADING)).toBeNull();
      expect(offered("Add Item #1")).toBeNull();
      expect(screen.queryByText(/(?:of shop credits|in shop credit)/u)).toBeNull();
    },
  );
});

describe("the wallet balance under the amount", () => {
  it("shows a failed balance read as unavailable, never 0, and claims no shortfall", async () => {
    mocks.balances = new Map([[TKN, 10n ** 20n]]);
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    expect(await screen.findByText("Balance unavailable")).toBeTruthy();
    expect(screen.queryByText(/^Balance: 0$/)).toBeNull();
    expect(screen.queryByText(/not enough|insufficient/i)).toBeNull();
  });
});

describe("a payment to a sucker peer", () => {
  it("wallet-action:pay stays off for a pair the on-chain sucker registry does not list", async () => {
    // The selected pair (1, 7) came from the indexer seed; the registry read lists project 8.
    mocks.verifiedPairs = [{ peerChainId: 1, projectId: 8n }];
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(/project listed here isn.t linked onchain/);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const pay = screen.getByRole("button", { name: "Pay" });
    expect(pay).toBeDisabled();
    fireEvent.click(pay);
    expect(screen.queryByRole("dialog", { name: "Confirm payment" })).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("wallet-action:pay keeps one confirmation: a pending registry read is only the button's loading state", async () => {
    mocks.verifiedPairs = [];
    mocks.suckersVerified = false;
    const client = queryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await new Promise((resolve) => setTimeout(resolve, 600));
    // Pending: no message, no extra step, just a busy Pay.
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    expect(screen.queryByText(/belongs to this project|isn.t linked/)).toBeNull();

    // The read lands: the same single press and single confirm pay, as on the home chain.
    mocks.verifiedPairs = [{ peerChainId: 1, projectId: 7n }];
    mocks.suckersVerified = true;
    view.rerender(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});

describe("a payment bound to the account it was prepared for", () => {
  it("wallet-action:pay rebuilds the payment for a newly connected account instead of paying the old one's tokens from it", async () => {
    const client = queryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    const release = mocks.runner!.holdReview();
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    // The wallet switches accounts while the payment's review is open.
    mocks.address = B;
    view.rerender(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    release();

    await within(confirm).findByText("The payment changed. Review it again.");
    expect(mocks.write).not.toHaveBeenCalled();

    // Rebuilt for B: the next review pays from B, to B.
    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const payment = mocks.write.mock.calls[0]![0] as {
      chainId: number;
      account: Address;
      functionName: string;
      args: readonly unknown[];
    };
    expect(payment.functionName).toBe("pay");
    expect(payment.account).toBe(B);
    // The payment names its chain; the reviewed write switches the wallet to it.
    expect(payment).toMatchObject({ chainId: 1 });
    // pay(projectId, token, amount, beneficiary, minReturnedTokens, memo, metadata)
    expect(payment.args[3]).toBe(B);
    // The terminal is paid with exactly the prepared buyback metadata and minimum.
    expect(payment.args[4]).toBe(99n * 10n ** 19n);
    expect(payment.args[6]).toBe("0x5150");
    expect(mocks.simulate).toHaveBeenCalledWith(expect.objectContaining({ account: B }));
  });

  it("blocks the payment when the pay preparation fails, and lets it through once a retry succeeds", async () => {
    mocks.routeError = new Error("buyback hookOf read failed");
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(/Couldn.t check what you will receive/, undefined, { timeout: 3_000 });
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    expect(mocks.write).not.toHaveBeenCalled();

    mocks.routeError = null;
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "2" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Pay" })).toBeEnabled(), {
      timeout: 3_000,
    });
  });

  it("does not prepare from the old quote when the confirm's refetch fails", async () => {
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    // The card holds a good quote; the confirm's refetch of it fails.
    mocks.routeError = new Error("buyback hookOf read failed");
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText(/Couldn.t verify what this payment returns/);
    expect(within(confirm).queryByText("You get at least")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.simulate).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("rebuilds a ready payment whose route moved to another terminal, and never sends the old one", async () => {
    const client = queryClient();
    render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    const release = mocks.runner!.holdReview();
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    const moved = "0x6666666666666666666666666666666666666666";
    mocks.terminal = moved;
    await client.invalidateQueries({ queryKey: ["v6PayPreview"] });
    release();
    await within(confirm).findByText("The payment changed. Review it again.");
    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(mocks.write.mock.calls[0]![0]).toMatchObject({ address: moved });
  });

  it("rebuilds a ready item checkout when the cart changes, and never sends the old items", async () => {
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    const client = queryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    expect(screen.queryByText("Amount due")).toBeNull();
    const release = mocks.runner!.holdReview();
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    mocks.cart = cartOf(2);
    view.rerender(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    release();
    await within(confirm).findByText("The payment changed. Review it again.");
    await within(confirm).findByText("2 Hat");
    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const payment = mocks.write.mock.calls[0]![0] as { args: readonly unknown[] };
    // pay(projectId, token, amount, beneficiary, minReturnedTokens, memo, metadata)
    expect(payment.args[2]).toBe(2n * 10n ** 17n);
    expect(payment.args[6]).toBe(
      build721PayMetadata({
        metadataIdTarget: SHOP.idTarget,
        tierIdsToMint: [1n, 1n],
      }),
    );
  });

  it("shows only the enforced project-token minimum in the pay card", async () => {
    mocks.reservedTokens = 10n ** 18n;
    mocks.minReturned = 5n * 10n ** 20n;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText("500 REV", undefined, { timeout: 3_000 });
    expect(screen.getByText("You get at least")).toBeInTheDocument();
    expect(screen.queryByText("1,000 REV")).toBeNull();
    expect(screen.queryByText("At least 500 REV")).toBeNull();
    expect(screen.queryByText(/Other recipients get/i)).toBeNull();
  });

  it("says when the minimum is only the mint rate, and shows progress instead while the quote is read again", async () => {
    mocks.quoteFailed = true;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });

    const gate = deferred<void>();
    mocks.routeGate = gate.promise;
    mocks.quoteFailed = false;
    const calls = mocks.routeCalls;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Refreshing…");
    expect(mocks.routeCalls).toBeGreaterThan(calls);
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    gate.resolve();
    await waitFor(() => expect(screen.queryByText("Refreshing…")).toBeNull());
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();
  });

  it("shows a new amount's failed quote while the last amount's retry is still reading", async () => {
    mocks.quoteFailed = true;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });

    const gate = deferred<void>();
    mocks.routeGate = gate.promise;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Refreshing…");

    mocks.routeGate = null;
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "2" } });
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Refreshing…")).toBeNull();

    // Retrying the new amount keeps its progress when the last amount's retry settles first.
    const second = deferred<void>();
    mocks.routeGate = second.promise;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Refreshing…");
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText("Refreshing…")).toBeInTheDocument();
    second.resolve();
  });

  it("hides the failed-quote line as soon as the amount changes, until that amount's quote arrives", async () => {
    mocks.quoteFailed = true;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });

    const gate = deferred<void>();
    mocks.routeGate = gate.promise;
    const calls = mocks.routeCalls;
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "2" } });
    // Gone while the new amount is debounced...
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();
    // ...and while its quote loads behind the last amount's.
    await waitFor(() => expect(mocks.routeCalls).toBeGreaterThan(calls), { timeout: 3_000 });
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();

    gate.resolve();
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });
  });

  it("keeps the failed-quote line through a background refetch the payer did not ask for", async () => {
    mocks.quoteFailed = true;
    const client = queryClient();
    render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await screen.findByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false }, { timeout: 3_000 });

    const gate = deferred<void>();
    mocks.routeGate = gate.promise;
    const calls = mocks.routeCalls;
    void client.refetchQueries({ queryKey: ["v6PayPreview"] });
    await waitFor(() => expect(mocks.routeCalls).toBeGreaterThan(calls));
    expect(screen.getByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Refreshing…")).toBeNull();
    gate.resolve();
  });

  it("discloses a failed quote found at submit in the review, bound to the minimum it signs, and not on the card once sent", async () => {
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();

    // The card looked healthy; the quote read again at submit could not read the pool.
    mocks.quoteFailed = true;
    mocks.minReturned = 7n * 10n ** 20n;
    // A failed attempt's error stands alone; the quote line does not come back beside it.
    mocks.simulate.mockRejectedValueOnce(new Error("Simulation failed"));
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(mocks.runner!.run.mock.calls).toHaveLength(1));
    // Said in the review, beside the minimum it signs.
    expect(mocks.runner!.run.mock.calls[0]![0].context).toContainEqual({
      label: "You get at least",
      value: "700 REV",
      note: PAY_QUOTE_FAILED_MESSAGE,
    });
    await waitFor(() => expect(confirm.querySelector(".text-red-700")).not.toBeNull());
    expect(within(confirm).queryByText(PAY_QUOTE_FAILED_MESSAGE)).toBeNull();
    fireEvent.click(within(confirm).getByRole("button", { name: "Pay" }));

    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    const payment = mocks.write.mock.calls[0]![0] as { args: readonly unknown[] };
    expect(payment.args[4]).toBe(7n * 10n ** 20n);
    await within(confirm).findByText("Your payment went through.");
    expect(screen.queryByText(PAY_QUOTE_FAILED_MESSAGE, { exact: false })).toBeNull();
  });

  it("does not send a ready payment after its quote refresh fails", async () => {
    const client = queryClient();
    render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    mocks.routeError = new Error("buyback hookOf read failed");
    await client.invalidateQueries({ queryKey: ["v6PayPreview"] });
    await within(confirm).findByText(/Couldn.t verify what this payment returns/);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("stops a payment whose route moves to another terminal while it is being simulated", async () => {
    const simulation = deferred<{ request: object }>();
    mocks.simulate.mockReturnValueOnce(simulation.promise);
    const client = queryClient();
    render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(1));

    const moved = "0x6666666666666666666666666666666666666666";
    mocks.terminal = moved;
    await client.invalidateQueries({ queryKey: ["v6PayPreview"] });
    simulation.resolve({ request: {} });

    await within(confirm).findByText("The payment changed. Review it again.");
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(mocks.write.mock.calls[0]![0]).toMatchObject({ address: moved });
  });

  it("stops an ERC-20 item checkout whose cart changes while its approval is pending", async () => {
    mocks.erc20 = true;
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    const approval = deferred<Hex>();
    mocks.write.mockReturnValueOnce(approval.promise);
    const client = queryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("Approve TKN access");
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    // The terminal being paid is the spender, for exactly the payment amount.
    expect(mocks.write.mock.calls[0]![0]).toMatchObject({
      address: TKN,
      functionName: "approve",
      args: [mocks.terminal, 10n ** 17n],
    });

    mocks.cart = cartOf(2);
    view.rerender(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    approval.resolve(HASH);

    await within(confirm).findByText("The payment changed. Review it again.");
    expect(mocks.write).toHaveBeenCalledTimes(1);
    await within(confirm).findByText("2 Hat");
    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(3));
    expect(mocks.write.mock.calls[1]![0]).toMatchObject({
      functionName: "approve",
      args: [mocks.terminal, 2n * 10n ** 17n],
    });
    const payment = mocks.write.mock.calls[2]![0] as { args: readonly unknown[]; value: bigint };
    expect(payment.args[1]).toBe(TKN);
    expect(payment.args[2]).toBe(2n * 10n ** 17n);
    expect(payment.args[6]).toBe(
      build721PayMetadata({
        metadataIdTarget: SHOP.idTarget,
        tierIdsToMint: [1n, 1n],
      }),
    );
    expect(payment.value).toBe(0n);
  });

  it("sends the token approval again after one that reverted, never the payment alone", async () => {
    mocks.erc20 = true;
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    let sends = 0;
    mocks.end = () =>
      ++sends === 1 ? { phase: "failed", error: "The approval reverted." } : undefined;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("Approve TKN access");
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));

    fireEvent.click(await within(confirm).findByRole("button", { name: "Pay" }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(3));
    expect(mocks.write.mock.calls[1]![0]).toMatchObject({ functionName: "approve" });
  });

  it("has a plain wallet sign the exact payment first, approve Permit2 once, then pay with the signature", async () => {
    mocks.erc20 = true;
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    mocks.plainWallet = true;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("Authorize the payment (free signature)");
    await within(confirm).findByText("Let Permit2 move your TKN (one time)");
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));

    // One signature, for the terminal alone, asked for before anything is sent.
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    const [, authorization, account] = mocks.sign.mock.calls[0]!;
    expect(account).toBe(A);
    expect(authorization).toMatchObject({ spender: mocks.terminal, token: TKN, nonce: 0 });
    expect(mocks.sign.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.write.mock.invocationCallOrder[0]!,
    );
    expect(mocks.write.mock.calls[0]![0]).toMatchObject({
      functionName: "approve",
      args: ["0x000000000022D473030F116dDEE9F6B43aC78BA3", 2n ** 256n - 1n],
    });
    const payment = mocks.write.mock.calls[1]![0] as { functionName: string; args: unknown[] };
    expect(payment.functionName).toBe("pay");
    // The payment's metadata carries the signed allowance for exactly its amount.
    expect(String(payment.args.at(-1))).toContain("cd".repeat(65));
    expect(authorization.amount).toBe(payment.args[2]);
  });

  it("sends nothing when the payer declines the signature", async () => {
    mocks.erc20 = true;
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    mocks.plainWallet = true;
    mocks.sign.mockRejectedValue(new Error("User rejected the request."));
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
    await within(confirm).findByRole("button", { name: "Pay" });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("returns to the payment, not its success, once the Safe runs the token approval it proposed", async () => {
    mocks.erc20 = true;
    mocks.shop = SHOP;
    mocks.cart = cartOf(1);
    mocks.end = () => ({ phase: "proposed" });
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("Approve TKN access");
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
    expect(mocks.write.mock.calls[0]![0]).toMatchObject({ functionName: "approve" });

    // The Safe runs the approval after the run ended: core goes idle with the approval settled,
    // and the payment is still to send.
    act(() => mocks.runner!.set({ phase: "idle", held: null, settledStep: 0 } as never));
    await within(confirm).findByText(
      "Your Safe approved the token. Review the payment again to send it.",
    );
    await within(confirm).findByRole("button", { name: "Pay" });
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });

  it("proposes the token approval and the payment to a Safe as one batch, and takes its success", async () => {
    mocks.erc20 = true;
    mocks.safeBatch = true;
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText(/The payment is proposed in Safe/);
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(
      (mocks.write.mock.calls[0]![0] as { batch: { functionName: string }[] }).batch.map(
        (call) => call.functionName,
      ),
    ).toEqual(["approve", "pay"]);
    // The batch is held under the payment's own key, so another payment to the revnet waits on it.
    const [approve, payment] = (mocks.write.mock.calls[0]![0] as { batch: { intent: string }[] })
      .batch;
    expect(approve!.intent).toBe(payment!.intent);

    // The Safe runs the batch: the payment is done, with nothing left to review.
    act(() => mocks.runner!.set({ phase: "done", held: null }));
    await waitFor(() => expect(screen.getByLabelText("Amount")).toHaveValue(""));
    expect(
      screen.queryByText("Your Safe approved the token. Review the payment again to send it."),
    ).toBeNull();
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });

  it("says to check an identical payment's unconfirmed Safe proposal in Safe instead of reporting it proposed", async () => {
    // The hold refuses the payment: its identical Safe proposal's result can't be confirmed.
    mocks.end = () => ({
      phase: "failed",
      error: "Check this proposal in your Safe before sending it again.",
    });
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    await within(confirm).findByText("Check this proposal in your Safe before sending it again.");
    expect(within(confirm).queryByText(/The payment is proposed in Safe/)).toBeNull();
    expect(within(confirm).getByRole("button", { name: "Pay" })).toBeEnabled();
  });

  it("returns from the payment's own Safe proposal to the payment, with its line, once that proposal's result can't be confirmed", async () => {
    const line =
      "This Safe transaction's result can't be confirmed here. Check it in Safe before retrying.";
    mocks.end = () => ({ phase: "proposed", held: { line, exit: true } });
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    await within(confirm).findByText(line);
    expect(within(confirm).queryByText(/The payment is proposed in Safe/)).toBeNull();
    expect(within(confirm).getByRole("button", { name: "Pay" })).toBeEnabled();
  });

  it("holds the payment on its own pending Safe proposal, and returns only once its hold offers the exit", async () => {
    const awaiting = "Waiting for your Safe's approvals: 1 of 2.";
    mocks.end = () => ({ phase: "proposed", held: { line: awaiting, exit: false } });
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    await within(confirm).findByText(/The payment is proposed in Safe/);
    // A new approvals line leaves the payment held.
    act(() =>
      mocks.runner!.set({
        held: {
          phase: "awaiting",
          line: "Waiting for your Safe's approvals: 2 of 3.",
          exit: false,
        },
      }),
    );
    expect(within(confirm).getByText(/The payment is proposed in Safe/)).toBeTruthy();
    expect(within(confirm).queryByRole("button", { name: "Pay" })).toBeNull();

    // Its result can't be confirmed while the dialog is open: the hold offers its exit.
    const unconfirmed =
      "This Safe transaction's result can't be confirmed here. Check it in Safe before retrying.";
    act(() => mocks.runner!.set({ held: { phase: "held", line: unconfirmed, exit: true } }));
    await within(confirm).findByText(unconfirmed);
    expect(within(confirm).queryByText(/The payment is proposed in Safe/)).toBeNull();
  });

  it("keeps following its own Safe proposal after Close and track status, and clears the paid amount once the Safe runs it", async () => {
    mocks.end = () => ({
      phase: "proposed",
      held: { line: "Waiting for your Safe's approvals: 1 of 2.", exit: false },
    });
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText(/The payment is proposed in Safe/);

    fireEvent.click(within(confirm).getByRole("button", { name: "Close and track status" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Confirm payment" })).toBeNull(),
    );
    // Not dismissed: core's dismiss of a proposal would detach the card from it.
    expect(mocks.runner!.state.phase).toBe("proposed");
    // The Safe runs it: the card, still following it, takes its success.
    act(() => mocks.runner!.set({ phase: "done", held: null }));
    await waitFor(() => expect(screen.getByLabelText("Amount")).toHaveValue(""));
  });

  it("keeps the typed payment, and claims nothing of it, when the run ends on an earlier payment's success", async () => {
    // Core closes the run on a success already held under this intent: nothing is submitted.
    (
      mocks.runner!.run as unknown as { mockImplementationOnce: (run: () => unknown) => void }
    ).mockImplementationOnce(async () => ({ status: "done", hashes: [], receipts: [] }));
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);

    const done = await screen.findByRole("dialog", { name: "Payment confirmed" });
    await within(done).findByText("Your payment went through.");
    // Not this payment's amount, and no transaction of its own to link.
    expect(within(done).queryByText(/sent on|paid on/)).toBeNull();
    expect(within(done).queryByRole("link")).toBeNull();
    fireEvent.click(within(done).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("Amount")).toHaveValue("1");
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("names its own confirmed payment's project and sent amount when its logs prove nothing", async () => {
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);

    const done = await screen.findByRole("dialog", { name: "Payment confirmed" });
    // No name the page can vouch for, and a terminal that is not the protocol's own.
    await within(done).findByText("Project #7");
    expect(within(done).getByText(/sent on/)).toHaveTextContent("1 ETH sent on");
    within(done).getByText("Your payment went through.");
    expect(within(done).queryByText("Tokens received")).toBeNull();
    expect(within(done).getByRole("link", { name: "View transaction" })).toHaveAttribute(
      "href",
      expect.stringContaining(HASH),
    );
    fireEvent.click(within(done).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByLabelText("Amount")).toHaveValue(""));
  });

  it("holds the payment when the wallet disconnects with its review open", async () => {
    const client = queryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    const release = mocks.runner!.holdReview();
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");

    // The progress cannot connect a wallet, so without one its recovery stays shut.
    mocks.address = undefined;
    view.rerender(
      <QueryClientProvider client={client}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    release();
    const again = await within(confirm).findByRole("button", { name: /again/ });
    expect(again).toBeDisabled();
    fireEvent.click(again);
    expect(mocks.write).not.toHaveBeenCalled();
  });
});

describe("the payment's intent", () => {
  it("is the project and beneficiary alone, so a checkout an emptied cart turned into a pay is the same intent", async () => {
    const { payIntent } = await import("@bananapus/nana-sdk-core/review");
    render(
      <QueryClientProvider client={queryClient()}>
        <V6PayCard />
      </QueryClientProvider>,
    );
    // The cart is empty (inventory emptied it): this is a pay.
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    const pay = screen.getByRole("button", { name: "Pay" });
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(pay);
    const confirm = await screen.findByRole("dialog", { name: "Confirm payment" });
    await within(confirm).findByText("You get at least");
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));

    // The checkout it was, with a lost reply, had the same intent.
    expect(mocks.write.mock.calls[0]![0].intent).toBe(
      payIntent({ chainId: 1, project: 7n, beneficiary: A }),
    );
  });
});
