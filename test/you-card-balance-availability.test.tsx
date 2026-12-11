import { V6YouCard } from "@/app/[slug]/components/v6/owners/accounts/V6YouCard";
import { getJBContractAddress, JBCoreContracts } from "@bananapus/nana-sdk-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  balances: {} as Record<string, unknown>,
  policy: vi.fn(),
  primary: vi.fn(),
  preview: vi.fn(),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/hooks/useViewedAccount", () => ({
  useViewedAccount: () => ({ address: "0x1111111111111111111111111111111111111111" }),
}));
vi.mock("@/lib/nana/project", () => ({
  useJBChainId: () => 8453,
  useJBContractContext: () => ({
    projectId: 3n,
    contractAddress: () => "0x2222222222222222222222222222222222222222",
    contracts: { primaryNativeTerminal: { data: undefined } },
  }),
  useJBTokenContext: () => ({ token: { data: { symbol: "$REV", decimals: 18 } } }),
}));
vi.mock("@/lib/nana/suckers", () => ({ useSuckersUserTokenBalance: () => state.balances }));
vi.mock("@/lib/bendystraw", () => ({
  useBendystrawQuery: () => ({}),
  ProjectOperation: {},
  SuckerGroupOperation: {},
}));
vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useAccount: () => ({}),
  usePublicClient: () => ({}),
  useReadContract: ({ functionName }: { functionName: string }) =>
    functionName === "currentOf" ? { data: { metadata: 10_000n << 20n } } : {},
  useReadContracts: () => ({
    data: [
      {
        result: [
          { token: "0x000000000000000000000000000000000000EEEe", currency: 61166, decimals: 18 },
        ],
      },
    ],
  }),
}));
vi.mock("@/app/[slug]/components/v6/owners/market/AmmCard", () => ({
  CellKey: ({ children }: { children: string }) => <span>{children}</span>,
  STACKED_CELL: "",
  STACKED_ROW: "",
  AddLiquidityForm: () => null,
  LiquidityManager: () => null,
}));

vi.mock("@bananapus/nana-sdk-core/v6", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bananapus/nana-sdk-core/v6")>()),
  resolvePaymentTerminal: state.primary,
}));
vi.mock("@bananapus/nana-sdk-core/v6/cash-out", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bananapus/nana-sdk-core/v6/cash-out")>()),
  getFungibleCashOutAvailability: state.policy,
  getHookAwareCashOutQuote: state.preview,
}));

beforeEach(() => {
  state.primary.mockReset().mockResolvedValue({
    address: getJBContractAddress(JBCoreContracts.JBMultiTerminal, 6, 8453),
    isRouter: false,
  });
  state.policy.mockReset();
  state.preview.mockReset();

  state.balances = { data: [], isLoading: false, isError: false, isComplete: true };
});

function show() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <V6YouCard projects={[]} />
    </QueryClientProvider>,
  );
}

it("does not claim the wallet holds nothing after a balance read fails", () => {
  state.balances = { data: [], isLoading: false, isError: true };
  show();
  expect(screen.getByText("Balances unavailable.")).toBeVisible();
  expect(screen.queryByText(/You don't hold/)).not.toBeInTheDocument();
});

it("still reports genuinely empty confirmed holdings", () => {
  show();
  expect(screen.getByText("You don't hold any REV yet.")).toBeVisible();
});

it("keeps unresolved balances distinct from confirmed empty holdings", () => {
  state.balances = { data: [], isLoading: false, isError: false, isComplete: false };
  show();
  expect(screen.getByText("Balances unavailable.")).toBeVisible();
  expect(screen.queryByText(/You don't hold/)).not.toBeInTheDocument();
});

function heldBalance() {
  state.balances = {
    data: [{ chainId: 8453, projectId: 3n, balance: { value: 2n * 10n ** 18n } }],
    isComplete: true,
  };
}

it("shows the holding and explains a confirmed wallet restriction on its chain", async () => {
  heldBalance();
  state.policy.mockResolvedValue("disabled-by-tax");
  show();
  expect(await screen.findByText("Disabled by cash out tax")).toBeVisible();
  expect(screen.getByText("2 REV")).toBeVisible();
  expect(state.policy).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      holder: "0x1111111111111111111111111111111111111111",
      projectId: 3n,
      chainId: 8453,
    }),
  );
  expect(state.preview).not.toHaveBeenCalled();
});

it("renders an exempt holder’s actual preview under a maximum-tax ruleset", async () => {
  heldBalance();
  state.policy.mockResolvedValue("use-preview");
  state.preview.mockResolvedValue({ expectedReturn: 2n * 10n ** 18n });
  show();
  expect(await screen.findByText("2 ETH")).toBeVisible();
  expect(screen.queryByText("Disabled by cash out tax")).not.toBeInTheDocument();
});

it("keeps the balance visible when the policy is unknown and the terminal preview fails", async () => {
  heldBalance();
  state.policy.mockResolvedValue("use-preview");
  state.preview.mockRejectedValue(new Error("RPC unavailable"));
  show();
  await waitFor(() => expect(state.preview).toHaveBeenCalled());
  expect(screen.getByText("2 REV")).toBeVisible();
  expect(screen.queryByText("Disabled by cash out tax")).not.toBeInTheDocument();
});

it.each(["custom", "unreadable", "fallback"])(
  "uses the terminal preview for a %s primary",
  async (kind) => {
    heldBalance();
    state.policy.mockResolvedValue("disabled-by-tax");
    if (kind === "unreadable") state.primary.mockRejectedValue(new Error("RPC error"));
    else
      state.primary.mockResolvedValue({
        address: "0x3333333333333333333333333333333333333333",
        isRouter: kind === "fallback",
      });
    state.preview.mockRejectedValue(new Error("No quote"));
    show();
    await waitFor(() => expect(state.preview).toHaveBeenCalled());
    expect(screen.queryByText("Disabled by cash out tax")).not.toBeInTheDocument();
    expect(screen.getByText("2 REV")).toBeVisible();
  },
);
