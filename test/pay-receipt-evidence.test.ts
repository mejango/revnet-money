import {
  confirmedPayOutcomes,
  type PayReceiptScope,
} from "@/app/[slug]/components/v6/pay/payReceiptEvidence";
import { rolloutAddress } from "@/lib/protocol-rollout";
import {
  jb721TiersHookAbi,
  JBCoreContracts,
  jbMultiTerminalAbi,
  jbTokensAbi,
  jbV6ContractAddress,
} from "@bananapus/nana-sdk-core";
import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  zeroAddress,
  type Abi,
  type AbiEvent,
  type Address,
  type TransactionReceipt,
} from "viem";
import { describe, expect, it } from "vitest";

const CHAIN = 1;
const PROJECT = 4n;
const TERMINAL = jbV6ContractAddress[JBCoreContracts.JBMultiTerminal][CHAIN] as Address;
const LEDGER = jbV6ContractAddress[JBCoreContracts.JBTokens][CHAIN] as Address;
const PAYER = "0x2222222222222222222222222222222222222222" as Address;
const CONTROLLER = "0x3333333333333333333333333333333333333333" as Address;
const SHOP = "0x4444444444444444444444444444444444444444" as Address;
const FRIEND = "0x5555555555555555555555555555555555555555" as Address;
const SPOOF = "0x6666666666666666666666666666666666666666" as Address;
const POOL = "0x7777777777777777777777777777777777777777" as Address;
const TOKEN = "0x8888888888888888888888888888888888888888" as Address;
const BUYBACK = "0x9999999999999999999999999999999999999999" as Address;
const NATIVE = "0x000000000000000000000000000000000000EEEe" as Address;
const ROUTER = rolloutAddress("JBRouterTerminal", CHAIN)!;
const REGISTRY = rolloutAddress("JBRouterTerminalRegistry", CHAIN)!;
const ETH = 10n ** 18n;

const scope: PayReceiptScope = {
  projectId: PROJECT,
  terminal: TERMINAL,
  payer: PAYER,
  beneficiary: PAYER,
  shopHook: SHOP,
  projectToken: TOKEN,
  chainId: CHAIN,
};

type Args = Record<string, unknown>;

/** A log as the pinned ABI encodes it. A name the ABI doesn't have fails here, not silently. */
function event(abi: Abi, address: Address, name: string, args: Args) {
  const item = abi.find((entry) => entry.type === "event" && entry.name === name) as AbiEvent;
  if (!item) throw new Error(`The pinned ABI has no ${name} event.`);
  for (const input of item.inputs) {
    if (!(input.name! in args)) throw new Error(`${name} fixture is missing "${input.name}".`);
  }
  const unindexed = item.inputs.filter((input) => !input.indexed);
  return {
    address,
    topics: encodeEventTopics({ abi: [item], eventName: name, args }),
    data: encodeAbiParameters(
      unindexed,
      unindexed.map((input) => args[input.name!]),
    ),
  };
}

const PAY: Args = {
  rulesetId: 1n,
  rulesetCycleNumber: 1n,
  projectId: PROJECT,
  payer: PAYER,
  beneficiary: PAYER,
  amount: ETH,
  newlyIssuedTokenCount: 0n,
  memo: "",
  metadata: "0x",
  caller: PAYER,
};
const pay = (over: Args = {}, emitter = TERMINAL) =>
  event(jbMultiTerminalAbi, emitter, "Pay", { ...PAY, ...over });

type Span = { hook: Address; logs?: unknown[]; context?: Args; caller?: Address };

/** The terminal's record that it finished calling one pay hook for the payment `of`. */
const close = (of: Args, { hook, context, caller }: Span) =>
  event(jbMultiTerminalAbi, TERMINAL, "HookAfterRecordPay", {
    hook,
    context: {
      payer: of.payer,
      projectId: of.projectId,
      rulesetId: of.rulesetId,
      amount: { token: NATIVE, decimals: 18, currency: 1, value: of.amount },
      forwardedAmount: { token: NATIVE, decimals: 18, currency: 1, value: 0n },
      weight: 0n,
      newlyIssuedTokenCount: of.newlyIssuedTokenCount,
      beneficiary: of.beneficiary,
      hookMetadata: "0x",
      payerMetadata: of.metadata,
      ...context,
    },
    specificationAmount: 0n,
    caller: caller ?? of.caller,
  });

/** A payment as the terminal logs it: its Pay, then each hook's logs closed by that hook's record. */
const paid = (over: Args = {}, ...spans: Span[]) => {
  const of = { ...PAY, ...over };
  return [pay(over), ...spans.flatMap((span) => [...(span.logs ?? []), close(of, span)])];
};
const shop = (...logs: unknown[]): Span => ({ hook: SHOP, logs });
const buyback = (...logs: unknown[]): Span => ({ hook: BUYBACK, logs });

const ledger = (name: string, count: bigint, over: Args = {}, emitter = LEDGER) =>
  event(jbTokensAbi, emitter, name, {
    holder: PAYER,
    projectId: PROJECT,
    count,
    tokensWereClaimed: true,
    creditBalance: 0n,
    tokenBalance: 0n,
    recipient: FRIEND,
    beneficiary: PAYER,
    caller: CONTROLLER,
    ...over,
  });
const transfer = (from: Address, to: Address, value: bigint, emitter = TOKEN) =>
  event(erc20Abi, emitter, "Transfer", { from, to, value });
const item = (tierId: bigint, over: Args = {}, emitter = SHOP) =>
  event(jb721TiersHookAbi, emitter, "Mint", {
    tokenId: tierId * 1_000_000_000n + 1n,
    tierId,
    beneficiary: PAYER,
    totalAmountPaid: ETH,
    caller: TERMINAL,
    ...over,
  });
const credit = (name: "AddPayCredits" | "UsePayCredits", amount: bigint, over: Args = {}) =>
  event(jb721TiersHookAbi, SHOP, name, {
    amount,
    newTotalCredits: amount,
    account: PAYER,
    caller: TERMINAL,
    ...over,
  });

const outcomes = (
  logs: unknown[],
  over: Partial<PayReceiptScope> = {},
  status: TransactionReceipt["status"] = "success",
) =>
  confirmedPayOutcomes(
    {
      status,
      logs: logs.map((log, logIndex) => ({ logIndex, removed: false, ...(log as object) })),
    } as unknown as Pick<TransactionReceipt, "status" | "logs">,
    { ...scope, ...over },
  );

describe("confirmed payment receipt evidence", () => {
  it("reads the paid amount, tokens, items per tier and new credit of a direct payment", () => {
    expect(
      outcomes(
        paid(
          { newlyIssuedTokenCount: 900n },
          shop(
            item(1n),
            item(1n, { tokenId: 1_000_000_002n }),
            item(2n),
            credit("AddPayCredits", 5n),
          ),
        ),
      ),
    ).toEqual({
      beneficiary: PAYER,
      paid: ETH,
      currency: { token: NATIVE, decimals: 18 },
      tokens: 900n,
      mints: [
        { tierId: 1n, quantity: 2 },
        { tierId: 2n, quantity: 1 },
      ],
      credits: 5n,
    });
  });

  it("reads a payment for someone else as that beneficiary's", () => {
    const logs = paid(
      { beneficiary: FRIEND, newlyIssuedTokenCount: 900n },
      shop(item(1n, { beneficiary: FRIEND })),
    );
    expect(outcomes(logs, { beneficiary: FRIEND })).toMatchObject({
      beneficiary: FRIEND,
      tokens: 900n,
      mints: [{ tierId: 1n, quantity: 1 }],
    });
    expect(outcomes(logs)).toBeNull();
  });

  describe("project tokens", () => {
    const tokens = (...logs: unknown[]) => outcomes(logs)?.tokens;

    it("takes the terminal's count for a payment that ran no hook, with no other log", () => {
      expect(tokens(pay({ newlyIssuedTokenCount: 900n }))).toBe(900n);
      expect(outcomes([pay()], { projectToken: undefined })?.tokens).toBe(0n);
    });

    // The shape of a real Base payment: no issuance, the buyback hook's swap output transferred to
    // the beneficiary, and the shop crediting the remainder.
    it("reads a zero-issuance buyback's ERC-20 transfer and the shop's credit", () => {
      const bought = 17_879809783858258549n;
      expect(
        outcomes(
          paid(
            {},
            buyback(transfer(POOL, BUYBACK, bought), transfer(BUYBACK, PAYER, bought)),
            shop(credit("AddPayCredits", 614030443669543n)),
          ),
        ),
      ).toEqual({
        beneficiary: PAYER,
        paid: ETH,
        currency: { token: NATIVE, decimals: 18 },
        tokens: bought,
        mints: [],
        credits: 614030443669543n,
      });
    });

    it("counts a buyback's burn and remint once, on top of the terminal's issuance", () => {
      expect(
        tokens(
          ...paid(
            { newlyIssuedTokenCount: 400n },
            buyback(
              transfer(POOL, BUYBACK, 700n),
              ledger("Burn", 700n, { holder: BUYBACK }),
              transfer(BUYBACK, zeroAddress, 700n),
              ledger("Mint", 700n),
              transfer(zeroAddress, PAYER, 700n),
            ),
          ),
        ),
      ).toBe(1100n);
    });

    it("nets credit transfers, burns and transfers out, and counts a claim as no change", () => {
      const net = (...logs: unknown[]) =>
        tokens(...paid({ newlyIssuedTokenCount: 100n }, buyback(...logs)));
      expect(net(ledger("ClaimTokens", 40n), transfer(zeroAddress, PAYER, 40n))).toBe(100n);
      expect(net(ledger("ClaimTokens", 40n, { beneficiary: FRIEND }))).toBe(60n);
      expect(net(ledger("TransferCredits", 30n, { holder: FRIEND, recipient: PAYER }))).toBe(130n);
      expect(net(ledger("TransferCredits", 30n))).toBe(70n);
      expect(net(ledger("Burn", 30n), transfer(PAYER, zeroAddress, 30n))).toBe(70n);
      expect(net(transfer(PAYER, FRIEND, 30n))).toBe(70n);
      expect(net(transfer(PAYER, FRIEND, 130n))).toBeNull();
    });

    it("ignores movements outside a hook span, other holders, projects and tokens", () => {
      expect(
        tokens(
          // The terminal's own mint precedes the Pay whose count already holds it.
          ledger("Mint", 900n),
          transfer(zeroAddress, PAYER, 900n),
          ...paid(
            { newlyIssuedTokenCount: 900n },
            buyback(
              ledger("Mint", 70n, { holder: FRIEND }),
              ledger("Mint", 80n, { projectId: 5n }),
              ledger("Mint", 90n, {}, SPOOF),
              transfer(POOL, FRIEND, 60n),
              transfer(POOL, PAYER, 50n, SPOOF),
            ),
          ),
          ledger("Mint", 20n),
          transfer(POOL, PAYER, 10n),
        ),
      ).toBe(900n);
    });

    it("omits the total, keeping the rest, when a hook ran and the ERC-20 is unknown", () => {
      const logs = paid(
        { newlyIssuedTokenCount: 900n },
        shop(item(1n), transfer(BUYBACK, PAYER, 5n)),
      );
      for (const projectToken of [undefined, zeroAddress]) {
        expect(outcomes(logs, { projectToken })).toEqual({
          beneficiary: PAYER,
          paid: ETH,
          currency: { token: NATIVE, decimals: 18 },
          tokens: projectToken === undefined ? null : 900n,
          mints: [{ tierId: 1n, quantity: 1 }],
          credits: 0n,
        });
      }
    });
  });

  describe("shop items and credits", () => {
    it("leaves out reserve mints, other beneficiaries' items and other collections", () => {
      const reserve = event(jb721TiersHookAbi, SHOP, "MintReservedNft", {
        tokenId: 3_000_000_001n,
        tierId: 3n,
        beneficiary: PAYER,
        caller: FRIEND,
      });
      expect(
        outcomes(
          paid({}, shop(item(1n), reserve, item(2n, { beneficiary: FRIEND }), item(4n, {}, SPOOF))),
        )?.mints,
      ).toEqual([{ tierId: 1n, quantity: 1 }]);
    });

    it("counts the shop's events only inside its own hook span", () => {
      expect(
        outcomes([
          item(1n),
          credit("AddPayCredits", 9n),
          ...paid(
            {},
            buyback(item(2n), credit("AddPayCredits", 9n)),
            shop(item(3n)),
            // Another hook's span, even one naming itself the emitter, is not the shop's.
            { hook: SPOOF, logs: [item(4n), item(5n, {}, SPOOF)] },
          ),
          item(6n),
          credit("AddPayCredits", 9n),
        ]),
      ).toMatchObject({ mints: [{ tierId: 3n, quantity: 1 }], credits: 0n });
    });

    it("reports only a positive net of credits added over credits used", () => {
      const net = (...logs: unknown[]) => outcomes(paid({}, shop(...logs)))?.credits;
      expect(net(credit("AddPayCredits", 9n), credit("UsePayCredits", 4n))).toBe(5n);
      expect(net(credit("UsePayCredits", 4n))).toBe(0n);
      expect(net(credit("AddPayCredits", 9n, { account: FRIEND }))).toBe(0n);
    });

    it("reads nothing from a collection the scope doesn't name", () => {
      expect(
        outcomes(paid({}, shop(item(1n), credit("AddPayCredits", 9n))), { shopHook: undefined }),
      ).toMatchObject({ mints: [], credits: 0n });
    });

    it("refuses shop outcomes in its span that the terminal did not cause", () => {
      expect(outcomes(paid({}, shop(item(1n), item(2n, { caller: SPOOF }))))).toBeNull();
      expect(outcomes(paid({}, shop(credit("AddPayCredits", 9n, { caller: SPOOF }))))).toBeNull();
    });
  });

  describe("attribution", () => {
    const direct = paid({ newlyIssuedTokenCount: 900n }, shop(item(1n)));

    it("refuses a reverted transaction and a receipt holding a removed log", () => {
      expect(outcomes(direct)).not.toBeNull();
      expect(outcomes(direct, {}, "reverted")).toBeNull();
      expect(outcomes([...direct, { ...transfer(POOL, FRIEND, 1n), removed: true }])).toBeNull();
      expect(
        outcomes(direct.map((log) => ({ ...(log as object), logIndex: undefined }))),
      ).toBeNull();
    });

    it("refuses a receipt without the canonical terminal's own Pay event", () => {
      // An approval or a Safe proposal carries no Pay at all.
      expect(outcomes([])).toBeNull();
      expect(outcomes([ledger("Mint", 900n), transfer(zeroAddress, PAYER, 900n)])).toBeNull();
      expect(outcomes([pay({ newlyIssuedTokenCount: 900n }, SPOOF)])).toBeNull();
      // A terminal other than the canonical one is not read, whatever it logged.
      expect(outcomes([pay({}, SPOOF)], { terminal: SPOOF })).toBeNull();
    });

    it("refuses another project's, payer's, caller's or beneficiary's payment", () => {
      expect(outcomes([pay({ projectId: 5n })])).toBeNull();
      expect(outcomes([pay({ payer: FRIEND })])).toBeNull();
      expect(outcomes([pay({ caller: FRIEND })])).toBeNull();
      expect(outcomes([pay({ payer: FRIEND, caller: FRIEND })])).toBeNull();
      expect(outcomes([pay({ beneficiary: FRIEND })])).toBeNull();
    });

    it("refuses a transaction holding a second payment, to this project or any other", () => {
      expect(outcomes([...direct, ...direct])).toBeNull();
      expect(outcomes([...direct, pay({ beneficiary: FRIEND })])).toBeNull();
      expect(outcomes([...direct, pay({ projectId: 1n, amount: 7n })])).toBeNull();
      expect(outcomes([pay({ projectId: 1n, amount: 7n }), ...direct])).toBeNull();
    });

    it("refuses the whole receipt when a hook record is not this payment's", () => {
      const of = { ...PAY, newlyIssuedTokenCount: 900n };
      const stray = (span: Partial<Span>) => close(of, { hook: BUYBACK, ...span });
      for (const record of [
        stray({ context: { projectId: 5n } }),
        stray({ context: { beneficiary: FRIEND } }),
        stray({ context: { payer: FRIEND } }),
        stray({ context: { rulesetId: 2n } }),
        stray({ context: { newlyIssuedTokenCount: 1n } }),
        stray({ context: { payerMetadata: "0x01" } }),
        stray({
          context: { amount: { token: NATIVE, decimals: 18, currency: 1, value: 1n } },
        }),
        stray({ caller: FRIEND }),
      ]) {
        expect(outcomes([...direct, transfer(POOL, PAYER, 5n), record])).toBeNull();
      }
      // A matching record after the shop's simply closes one more span.
      expect(outcomes([...direct, transfer(POOL, PAYER, 5n), stray({})])).toMatchObject({
        tokens: 905n,
        mints: [{ tierId: 1n, quantity: 1 }],
      });
      // One ahead of the Pay closes a payment this receipt does not show.
      expect(outcomes([stray({}), ...direct])).toBeNull();
    });

    it("matches the memo and metadata actually sent when the scope gives them", () => {
      const logs = paid({ memo: "gm", metadata: "0xAB" });
      expect(outcomes(logs)).not.toBeNull();
      expect(outcomes(logs, { memo: "gm", metadata: "0xab" })).not.toBeNull();
      expect(outcomes(logs, { memo: "" })).toBeNull();
      expect(outcomes(logs, { metadata: "0x" })).toBeNull();
    });

    it("accepts a routed payment only when recognized router entries paid and called", () => {
      const routed = paid({ payer: ROUTER, caller: ROUTER, newlyIssuedTokenCount: 900n });
      expect(outcomes(routed, { paymentRouter: REGISTRY })).toMatchObject({
        beneficiary: PAYER,
        tokens: 900n,
      });
      // The router's payment is not a direct one, and a direct payer is not a router.
      expect(outcomes(routed)).toBeNull();
      expect(outcomes(direct, { paymentRouter: REGISTRY })).toBeNull();
      expect(outcomes(routed, { paymentRouter: SPOOF })).toBeNull();
      expect(outcomes([pay({ payer: ROUTER })], { paymentRouter: REGISTRY })).toBeNull();
      // A scope whose entry is the terminal itself is a direct payment.
      expect(outcomes(direct, { paymentRouter: TERMINAL })).toMatchObject({ tokens: 900n });
    });
  });
});
