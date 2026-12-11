import { OverviewOwnersCard } from "@/app/[slug]/components/v6/overview/OverviewOwnersCard";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  value: {
    token: { data: { symbol: "BAN", decimals: 18 } },
    totalOutstandingTokens: 10n,
    participants: [{ address: "0x1", balance: "10" }],
    totalLabel: "10 BAN",
    isError: false,
    isLoading: false,
  },
}));
vi.mock("@/app/[slug]/components/v6/owners/accounts/useOwnersDistribution", () => ({
  useOwnersDistribution: () => state.value,
}));
vi.mock("@/app/[slug]/owners/components/ParticipantsPieChart", () => ({
  ParticipantsPieChart: () => <div data-testid="pie" />,
}));
vi.mock("@/app/[slug]/ProjectRouteContext", () => ({
  useProjectNavigation: () => (run: () => void) => run(),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "%40design" }),
  useRouter: () => ({ push: vi.fn() }),
}));

const base = { ...state.value };
beforeEach(() => {
  state.value = { ...base };
});

it("shows the owners chart with a link to the Owners tab", () => {
  render(<OverviewOwnersCard />);
  expect(screen.getByTestId("pie")).toBeTruthy();
  expect(screen.getByText("Total: 10 BAN")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View token info" }).getAttribute("href")).toBe(
    "/@design/owners",
  );
});

it("hides itself with no owners or when the read fails", () => {
  state.value = { ...base, participants: [] };
  const empty = render(<OverviewOwnersCard />);
  expect(empty.container.innerHTML).toBe("");
  empty.unmount();
  state.value = { ...base, isError: true };
  expect(render(<OverviewOwnersCard />).container.innerHTML).toBe("");
});
