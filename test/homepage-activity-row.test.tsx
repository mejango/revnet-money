import { HomepageActivityFeed } from "@/app/HomepageActivityFeed";
import { readActivityRows } from "@/app/homepageActivityRows";
import { countHomepageRows } from "@/app/homepageRows";
import { TooltipProvider } from "@/components/ui/tooltip";
import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/components/ChainLogo", () => ({ ChainLogo: () => null }));
vi.mock("@/components/IpfsImage", () => ({ IpfsImage: () => null }));
vi.mock("@/components/IssuanceFingerprint", () => ({ IssuanceFingerprint: () => null }));
vi.mock("@/components/ProjectLink", () => ({
  ProjectLink: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/hooks/useInfiniteScroll", () => ({ useInfiniteScroll: () => () => {} }));

const event = {
  id: "1",
  chainId: 8453,
  txHash: "0xabc",
  timestamp: 1_700_000_000,
  project: { projectId: 3, name: "Markee", tokenSymbol: "ETH", decimals: 18 },
  payEvent: {
    id: "1",
    txHash: "0xabc",
    timestamp: 1_700_000_000,
    from: "0x1111111111111111111111111111111111111111",
    beneficiary: "0x1111111111111111111111111111111111111111",
    amount: "30000000000000",
    amountUsd: "0",
    newlyIssuedTokenCount: "1000000000000000000",
    memo: "",
    token: "0x000000000000000000000000000000000000eeee",
    decimals: 18,
    tokenSymbol: "ETH",
  },
} as unknown as ComponentProps<typeof HomepageActivityFeed>["initialEvents"][number];

it("gives the amount a line the relative time does not share", () => {
  render(
    <TooltipProvider>
      <HomepageActivityFeed initialEvents={[event]} initialHasMore={false} />
    </TooltipProvider>,
  );
  const amount = screen.getByText("0.00003 ETH");
  const time = document.querySelector("time");
  expect(time).not.toBeNull();
  // The amount's row: its span, then the group with the in/out tag, then the row.
  expect(amount.parentElement?.parentElement?.contains(time)).toBe(false);
});

it("names a pay's verified roles instead of leading with its beneficiary, and clips none of them", () => {
  // Base's JBRouterTerminal from the rollout snapshot.
  const router = "0xa0b7b55e87c781f47bda8d40f8381cb746eb0e37";
  const routed = {
    ...event,
    payEvent: {
      ...event.payEvent!,
      caller: router,
      beneficiary: "0x2222222222222222222222222222222222222222",
      newlyIssuedTokenCount: "0",
    },
  } as typeof event;
  render(
    <TooltipProvider>
      <HomepageActivityFeed initialEvents={[routed]} initialHasMore={false} />
    </TooltipProvider>,
  );
  const row = screen.getByRole("listitem");
  expect(row).toHaveTextContent("Via Juicebox Router, beneficiary 0x2222...2222, paid in");
  expect(row.textContent).not.toContain("0x1111");
  expect(screen.getByRole("link", { name: "Juicebox Router" })).toHaveAttribute(
    "href",
    expect.stringContaining(`/address/${router}`),
  );
  expect(row.classList.contains("h-28")).toBe(false);
  expect(row.innerHTML).not.toContain("line-clamp");
});

it("says what a bridge send sends and where", () => {
  const send = {
    id: "2",
    chainId: 1,
    txHash: "0xdef",
    timestamp: 1_700_000_000,
    project: { projectId: 3, name: "Markee", tokenSymbol: "ETH", decimals: 18 },
    payEvent: null,
    bridgeToOutboxEvent: {
      txHash: "0xdef",
      timestamp: 1_700_000_000,
      caller: "0x1111111111111111111111111111111111111111",
      peerChainId: 8453,
      projectTokenCount: "100130000000000000000",
      sucker: "0x2222222222222222222222222222222222222222",
    },
  } as unknown as ComponentProps<typeof HomepageActivityFeed>["initialEvents"][number];
  render(
    <TooltipProvider>
      <HomepageActivityFeed initialEvents={[send]} initialHasMore={false} />
    </TooltipProvider>,
  );
  expect(document.body.textContent).toMatch(/sending 100\.13 \S+ to Base/);
});

const created = (chainId: number, projectId: number, suckerGroupId: string, name: string) =>
  ({
    id: `${chainId}:${projectId}`,
    chainId,
    txHash: `0x${chainId}`,
    timestamp: 1_700_000_000,
    project: { projectId, name, suckerGroupId, tokenSymbol: "ETH", decimals: 18 },
    projectCreateEvent: {
      id: `${chainId}:${projectId}`,
      txHash: `0x${chainId}`,
      timestamp: 1_700_000_000,
      from: "0x1111111111111111111111111111111111111111",
      caller: "0x1111111111111111111111111111111111111111",
    },
  }) as unknown as typeof event;

it("folds a revnet created on several chains into one row, and keeps two revnets apart", () => {
  render(
    <TooltipProvider>
      <HomepageActivityFeed
        initialEvents={[
          created(1, 14, "a", "Folded"),
          created(8453, 9, "b", "Other"),
          created(10, 16, "a", "Folded"),
          created(42161, 17, "a", "Folded"),
        ]}
        initialHasMore={false}
      />
    </TooltipProvider>,
  );
  expect(screen.getAllByText("Folded")).toHaveLength(1);
  expect(screen.getAllByText("Other")).toHaveLength(1);
  expect(screen.getAllByText(/View transaction on/).map((label) => label.textContent)).toHaveLength(
    3,
  );
});

it("fills a page with rows as drawn, not with one action repeated per chain", async () => {
  const events = [
    ...[1, 10, 8453, 42161].map((chainId, index) => created(chainId, 14 + index, "a", "Folded")),
    ...[20, 21, 22].map((projectId) => created(1, projectId, `solo-${projectId}`, "Solo")),
  ];
  const read = async (limit: number, offset: number) => events.slice(offset, offset + limit);
  await expect(readActivityRows(read, 3, 0, countHomepageRows)).resolves.toEqual({
    events: events.slice(0, 6),
    hasMore: true,
  });
});
