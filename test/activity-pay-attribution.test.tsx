import { ActivityItemRow } from "@/app/[slug]/components/ActivityFeed/ActivityItem";
import {
  groupSameTxEvents,
  mapActivityEvents,
  type ActivityEventItem,
} from "@/app/[slug]/components/ActivityFeed/mapActivityEvents";
import { displayedAddresses } from "@/app/[slug]/components/ActivityFeed/payRoles";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The real ProfileAvatar and explorer link render: only their context is stubbed.
vi.mock("@/components/ProfilesContext", () => ({ useProfile: () => null }));
vi.mock("@/lib/nana/project", async (original) => ({
  ...(await original<object>()),
  useJBChainId: () => 1,
  useChain: () => undefined,
}));

const alice = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const bob = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const carol = "0xcccccccccccccccccccccccccccccccccccccccc";
const contract = "0xdddddddddddddddddddddddddddddddddddddddd";
const zero = "0x0000000000000000000000000000000000000000";
// Ethereum's JBRouterTerminal from the rollout snapshot, in another letter case.
const router = "0xA0B7B55E87C781F47BDA8D40F8381CB746EB0E37";
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const shared = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

const emptyEvents = {
  payEvent: null,
  cashOutTokensEvent: null,
  addToBalanceEvent: null,
  mintTokensEvent: null,
  manualMintTokensEvent: null,
  autoIssueEvent: null,
  deployErc20Event: null,
  projectCreateEvent: null,
  projectTransferEvent: null,
  operatorPermissionsSetEvent: null,
  rulesetQueuedEvent: null,
  swapEvent: null,
  buybackPoolEvent: null,
};
const base = { chainId: 1, timestamp: 1_700_000_000, txHash: "0xaaa", ...emptyEvents };

type Pay = NonNullable<ActivityEventItem["payEvent"]>;
function pay(overrides: Partial<Pay> = {}, id = "pay-1"): ActivityEventItem {
  return {
    ...base,
    id,
    payEvent: {
      id: `${id}-event`,
      amount: "2000000",
      beneficiary: bob,
      memo: "gm",
      timestamp: base.timestamp,
      feeFromProject: null,
      newlyIssuedTokenCount: "3000000000000000000",
      from: alice,
      txHash: base.txHash,
      amountUsd: "0",
      caller: alice,
      distributionFromProjectId: null,
      projectId: 3,
      project: null,
      ...overrides,
    },
  };
}

function renderRow(items: ActivityEventItem[]) {
  const rows = groupSameTxEvents(
    mapActivityEvents(items, () => ({ tokenSymbol: "USDC", decimals: 6 })),
  );
  expect(rows).toHaveLength(1);
  return render(
    <ActivityItemRow
      event={rows[0]}
      projectTokenSymbol="REV"
      project={{ chainId: 1, projectId: 3n }}
    />,
  ).container;
}

/** What the row's share sheet hands to the native share sheet, with the row's own link. */
async function nativeShareText(): Promise<string> {
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", { configurable: true, value: share });
  fireEvent.click(screen.getByRole("button", { name: /^Share / }));
  fireEvent.click(await screen.findByRole("button", { name: "More options" }));
  expect(share).toHaveBeenCalledTimes(1);
  expect(share.mock.calls[0][0].url).toBe(`${window.location.origin}/eth:3?activity=1:0xaaa`);
  cleanup();
  return share.mock.calls[0][0].text;
}

afterEach(() => {
  delete (navigator as { share?: unknown }).share;
  vi.restoreAllMocks();
});

describe("pay attribution", () => {
  it("names the payer and the token recipient on one line, with profile links, and shares the same", async () => {
    const container = renderRow([pay()]);
    expect(container).toHaveTextContent(`Paid by ${short(alice)}, tokens to ${short(bob)}`);
    expect(container.textContent).not.toContain(String.fromCharCode(0xb7));
    expect(screen.queryByText("from", { exact: true })).not.toBeInTheDocument();
    for (const account of [alice, bob]) {
      expect(screen.getByRole("link", { name: short(account) })).toHaveAttribute(
        "href",
        expect.stringContaining(account),
      );
    }
    expect(await nativeShareText()).toBe(
      `⏩ 2 USDC, bought 3 REV from issuance\nPaid by ${shared(alice)}, tokens to ${shared(bob)}\nMemo “gm”`,
    );
  });

  it("says only who paid for a same-wallet pay, comparing addresses in any case, in the composer fallback too", async () => {
    const upper = alice.toUpperCase().replace("0X", "0x");
    const container = renderRow([pay({ from: upper, beneficiary: upper })]);
    expect(container).toHaveTextContent(`Paid by ${short(alice)}`);
    expect(container.textContent).not.toMatch(/tokens to|beneficiary/i);

    fireEvent.click(screen.getByRole("button", { name: /^Share / }));
    fireEvent.click(await screen.findByRole("button", { name: "More options" }));
    const composer = new URL(screen.getByRole("link", { name: "Farcaster" }).getAttribute("href")!);
    expect(composer.origin + composer.pathname).toBe("https://farcaster.xyz/~/compose");
    expect(composer.searchParams.get("text")).toBe(
      `⏩ 2 USDC, bought 3 REV from issuance\nPaid by ${shared(alice)}\nMemo “gm”`,
    );
  });

  it("names a known router for its own chain only, linked to its real address, never the transaction sender", async () => {
    const container = renderRow([pay({ caller: router })]);
    expect(container).toHaveTextContent(`Via Juicebox Router, tokens to ${short(bob)}`);
    expect(screen.getByRole("link", { name: "Juicebox Router" })).toHaveAttribute(
      "href",
      expect.stringMatching(new RegExp(router, "i")),
    );
    expect(container.textContent).not.toContain(short(alice));
    expect(container.textContent).not.toContain("Paid");
    expect(await nativeShareText()).toBe(
      `⏩ 2 USDC, bought 3 REV from issuance\nVia Juicebox Router, tokens to ${shared(bob)}\nMemo “gm”`,
    );
    // The same address on a chain with no rollout record is just an unknown caller.
    const [elsewhere] = mapActivityEvents([{ ...pay({ caller: router }), chainId: 999 }], () => ({
      tokenSymbol: "USDC",
      decimals: 6,
    }));
    expect(elsewhere.attribution?.lead).toEqual({ kind: "via", address: router });
  });

  it("stays neutral when the caller is not the sender and its role is unknown", () => {
    const container = renderRow([pay({ caller: contract })]);
    expect(container).toHaveTextContent(`Via ${short(contract)}, tokens to ${short(bob)}`);
    expect(container.textContent).not.toContain("Paid");
    expect(container.textContent).not.toContain(short(alice));
    cleanup();
    // An unproven caller is not the payer, so its being the recipient hides nothing.
    const own = renderRow([pay({ caller: contract, beneficiary: contract })]);
    expect(own).toHaveTextContent(`Via ${short(contract)}, tokens to ${short(contract)}`);
  });

  it("invents no payer when the caller is missing, zero or malformed", async () => {
    for (const caller of ["", zero, "0x1234"]) {
      const container = renderRow([pay({ caller })]);
      expect(container).toHaveTextContent(`Tokens to ${short(bob)}`);
      expect(container.textContent).not.toMatch(/Paid|Via|0xaaaa/);
      cleanup();
    }
    // With no recipient either, the row keeps its amount and says nothing about people.
    const container = renderRow([pay({ caller: "", from: "", beneficiary: zero })]);
    expect(container.textContent).not.toMatch(/Paid|Tokens to|0x0000\.\.\./);
    expect(screen.queryByText("from", { exact: true })).not.toBeInTheDocument();
    expect(container).toHaveTextContent("2 USDC");
    expect(await nativeShareText()).toBe(`⏩ 2 USDC, bought 3 REV from issuance\nMemo “gm”`);
  });

  it("labels the transaction sender as the actor for an aggregate payout", () => {
    const container = renderRow([
      {
        ...base,
        id: "payout",
        sendPayoutsEvent: {
          ...base,
          from: alice,
          caller: contract,
          amount: "2000000",
          amountPaidOut: "2000000",
          amountPaidOutUsd: "0",
        },
      },
    ]);
    expect(container).toHaveTextContent(`by ${short(alice)}`);
    expect(container).toHaveTextContent("sent payouts");
    expect(container).not.toHaveTextContent(`to ${short(alice)}`);
  });

  it("attributes a fee or payout to its project, whoever called the terminal", () => {
    const fee = renderRow([pay({ feeFromProject: 7 })]);
    expect(fee).toHaveTextContent(`Fee from project #7, tokens to ${short(bob)}`);
    expect(fee.textContent).not.toContain(short(alice));
    cleanup();
    const payout = renderRow([pay({ distributionFromProjectId: 9, feeFromProject: 0 })]);
    expect(payout).toHaveTextContent(`Payout from project #9, tokens to ${short(bob)}`);
  });

  it("does not claim tokens reached the beneficiary of a pay that issued none", async () => {
    const container = renderRow([pay({ newlyIssuedTokenCount: "0" })]);
    expect(container).toHaveTextContent(`Paid by ${short(alice)}, beneficiary ${short(bob)}`);
    expect(container.textContent).not.toContain("tokens to");
    expect(await nativeShareText()).toBe(
      `⏩ 2 USDC, paid in\nPaid by ${shared(alice)}, beneficiary ${shared(bob)}\nMemo “gm”`,
    );
  });

  it("counts a positive issuance that formats to zero", () => {
    const container = renderRow([pay({ newlyIssuedTokenCount: "1" })]);
    expect(container).toHaveTextContent(`Paid by ${short(alice)}, tokens to ${short(bob)}`);
  });

  it("does not read a same-transaction swap or someone else's mint as the beneficiary's tokens", () => {
    const container = renderRow([
      pay({ newlyIssuedTokenCount: "0" }),
      {
        ...base,
        id: "swap-1",
        swapEvent: {
          txHash: base.txHash,
          timestamp: base.timestamp,
          direction: "buy",
          terminalTokenAmount: "2000000",
          projectTokenAmount: "5000000000000000000",
          caller: contract,
          from: alice,
        },
      } as ActivityEventItem,
      {
        ...base,
        id: "mint-1",
        mintTokensEvent: {
          id: "mint-1-event",
          txHash: base.txHash,
          timestamp: base.timestamp,
          from: alice,
          caller: contract,
          beneficiary: carol,
          beneficiaryTokenCount: "3000000000000000000",
          memo: null,
        },
      } as ActivityEventItem,
    ]);
    expect(container).toHaveTextContent(`Paid by ${short(alice)}, beneficiary ${short(bob)}`);
    expect(container.textContent).not.toContain("tokens to");
    expect(container).toHaveTextContent("bought 5 REV via the buyback pool");
    expect(container).toHaveTextContent("received 3 REV after the 40% split");
  });

  it("names a grouped payment's shared funder once and each recipient once", async () => {
    const container = renderRow([
      pay({ caller: contract, beneficiary: bob }, "pay-1"),
      pay({ caller: contract, beneficiary: carol, memo: "" }, "pay-2"),
    ]);
    expect(container).toHaveTextContent(`Via ${short(contract)}`);
    expect(container.textContent).not.toMatch(/tokens to|Paid/);
    expect(screen.getAllByRole("link", { name: short(contract) })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: short(bob) })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: short(carol) })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: short(alice) })).not.toBeInTheDocument();
    expect(await nativeShareText()).toBe(
      `⏩ 4 USDC, ${shared(bob)} got 3 REV and ${shared(carol)} got 3 REV\nVia ${shared(contract)}\nMemo “gm”`,
    );
  });

  it("keeps each payment's funder beside its recipient when grouped funders differ", async () => {
    const container = renderRow([
      pay({ beneficiary: bob }, "pay-1"),
      pay({ caller: contract, beneficiary: carol, newlyIssuedTokenCount: "0" }, "pay-2"),
    ]);
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent(`${short(bob)} got 3 REV, paid by ${short(alice)}`);
    expect(second).toHaveTextContent(
      `paid in, beneficiary ${short(carol)}, via ${short(contract)}`,
    );
    // No one funder leads the row or the shared memo.
    expect(container.textContent).not.toMatch(/Paid by|Via |tokens to/);
    expect(await nativeShareText()).toBe(
      `⏩ 4 USDC, ${shared(bob)} got 3 REV, paid by ${shared(alice)} and paid in, beneficiary ${shared(carol)}, via ${shared(contract)}\nMemo “gm”`,
    );
  });

  it("does not hand another action's memo to the payment's funder", async () => {
    renderRow([
      pay({ memo: "" }),
      {
        ...base,
        id: "add-1",
        addToBalanceEvent: {
          txHash: base.txHash,
          timestamp: base.timestamp,
          from: carol,
          amount: "1000000",
          amountUsd: "0",
          memo: "gm",
        },
      } as ActivityEventItem,
    ]);
    expect(await nativeShareText()).toBe(
      `⏩ 2 USDC, bought 3 REV from issuance and added to balance\nPaid by ${shared(alice)}, tokens to ${shared(bob)}\nMemo “gm”`,
    );
  });

  it("warms profiles for every named account once, and not for a router", () => {
    const rows = groupSameTxEvents(
      mapActivityEvents(
        [
          pay({ beneficiary: bob }, "pay-1"),
          pay({ caller: contract, beneficiary: carol }, "pay-2"),
          {
            ...pay({ caller: router, beneficiary: bob, txHash: "0xbbb" }, "pay-3"),
            txHash: "0xbbb",
          },
        ],
        () => ({ tokenSymbol: "USDC", decimals: 6 }),
      ),
    );
    expect(displayedAddresses(rows).sort()).toEqual([alice, bob, carol, contract]);
  });

  it("keeps another action's actor and adds the roles of a pay folded under it", async () => {
    const container = renderRow([
      pay(),
      {
        ...base,
        id: "create-1",
        projectCreateEvent: { txHash: base.txHash, timestamp: base.timestamp, from: carol },
      } as ActivityEventItem,
    ]);
    expect(screen.getByText("by", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: short(carol) })).toBeInTheDocument();
    expect(container).toHaveTextContent(`Paid by ${short(alice)}, tokens to ${short(bob)}`);
    expect(await nativeShareText()).toBe(
      `⏩ 2 USDC, created the project and bought 3 REV from issuance\nPaid by ${shared(alice)}, tokens to ${shared(bob)}\nMemo “gm”`,
    );
  });
});
