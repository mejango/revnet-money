import { mapActivityEvents } from "@/app/[slug]/components/ActivityFeed/mapActivityEvents";
import { payRoles } from "@/app/[slug]/components/ActivityFeed/payRoles";
import { payContext } from "@/app/[slug]/components/v6/pay/payContext";
import { encodeShopSplits } from "@/components/shop/itemDraft";
import {
  COMMUNITY_CATEGORY,
  communityItemAuthor,
  communityItemContribution,
  communityItemPaidCopies,
  communityItemsScope,
  communitySwitchable,
  CROPTOP_DEFAULT_MEMO,
  CT_PUBLISHER,
  rankCommunityTiers,
  splitCommunityTiers,
} from "@/lib/community-items";
import {
  buildCommunityCriteriaRequest,
  buildPostItemRequest,
  buildPublisherGrantRequest,
  combineCommunityRules,
  quotePost,
  readCommunityStatus,
  readPostedTierId,
  snapshotCommunitySettingsPreconditions,
} from "@/lib/community-items-calls";
import { ctPublisherAbi } from "@/lib/ct-publisher-abi";
import { jbPermissionsAbi, NATIVE_TOKEN } from "@bananapus/nana-sdk-core";
import {
  decodePermissionBitmap,
  encodePermissionBitmap,
  JBPermissionIdsV6,
} from "@bananapus/nana-sdk-core/v6";
import { decodeFunctionData, encodeFunctionData, zeroAddress, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";

const hook = "0x1111111111111111111111111111111111111111" as const;
const poster = "0x2222222222222222222222222222222222222222" as const;
const owner = "0x3333333333333333333333333333333333333333" as const;
const terminal = "0x4444444444444444444444444444444444444444" as const;
const prices = "0x5555555555555555555555555555555555555555" as const;
const uri = `0x${"ab".repeat(32)}` as const;

function quoteClient(ratio = 0n) {
  return {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === "primaryTerminalOf") return terminal;
      if (functionName === "accountingContextForTokenOf") {
        return { token: NATIVE_TOKEN, decimals: 18, currency: 61166 };
      }
      if (functionName === "PRICES") return prices;
      if (functionName === "pricePerUnitOf") return ratio;
      throw new Error(`unexpected read ${functionName}`);
    },
  } as unknown as PublicClient;
}

describe("community items", () => {
  it("keeps own items in order and ranks community items by net campaign contribution", () => {
    const own1 = {
      id: 1,
      category: 0,
      price: 10n ** 16n,
      initial: 10,
      remaining: 9,
      splitPercent: 0,
    };
    const own2 = {
      id: 3,
      category: 4,
      price: 10n ** 16n,
      initial: 10,
      remaining: 10,
      splitPercent: 0,
    };
    const highGrossHighSplit = {
      id: 2,
      category: COMMUNITY_CATEGORY,
      price: 10n ** 17n,
      initial: 20,
      remaining: 10,
      splitPercent: 500_000_000,
    };
    const topContributorSoldOut = {
      id: 4,
      category: COMMUNITY_CATEGORY,
      price: 10n ** 17n,
      initial: 8,
      remaining: 0,
      splitPercent: 0,
    };
    const discounted = {
      id: 5,
      category: COMMUNITY_CATEGORY,
      price: 10n ** 17n,
      initial: 10,
      remaining: 5,
      splitPercent: 0,
      discountPercent: 100,
    };
    const reservedTie = {
      id: 6,
      category: COMMUNITY_CATEGORY,
      price: 10n ** 17n,
      initial: 10,
      remaining: 4,
      splitPercent: 500_000_000,
      reservesMinted: 1,
    };
    const moreCopiesTie = {
      id: 7,
      category: COMMUNITY_CATEGORY,
      price: 25n * 10n ** 15n,
      initial: 20,
      remaining: 10,
      splitPercent: 0,
    };

    expect(communityItemPaidCopies(reservedTie)).toBe(5);
    expect(communityItemContribution(topContributorSoldOut)).toBe(8n * 10n ** 17n);
    expect(communityItemContribution(highGrossHighSplit)).toBe(5n * 10n ** 17n);
    expect(communityItemContribution(discounted)).toBe(25n * 10n ** 16n);
    // Matches JB721TiersHookLib per-copy rounding for discounts and splits.
    expect(
      communityItemContribution({
        id: 8,
        category: COMMUNITY_CATEGORY,
        price: 3n,
        initial: 1,
        remaining: 0,
        splitPercent: 0,
        discountPercent: 100,
      }),
    ).toBe(2n);
    expect(
      communityItemContribution({
        id: 9,
        category: COMMUNITY_CATEGORY,
        price: 1n,
        initial: 2,
        remaining: 0,
        splitPercent: 500_000_000,
      }),
    ).toBe(2n);

    const split = splitCommunityTiers([
      own1,
      highGrossHighSplit,
      own2,
      topContributorSoldOut,
      discounted,
      reservedTie,
      moreCopiesTie,
    ]);
    expect(split.own.map((tier) => tier.id)).toEqual([1, 3]);
    expect(split.community.map((tier) => tier.id)).toEqual([4, 2, 7, 5, 6]);
    expect(rankCommunityTiers([reservedTie, discounted, moreCopiesTie]).map((t) => t.id)).toEqual([
      7, 5, 6,
    ]);
  });

  it("prices an ETH shop and USD-feed shop with Croptop fee and overspend rules", async () => {
    const ethQuote = await quotePost(quoteClient(), {
      chainId: 8453,
      projectId: 8n,
      hook,
      price: 10n ** 16n,
      pricing: { currency: 1, decimals: 18 },
      preventOverspending: false,
    });
    expect(ethQuote).toEqual({
      price: 10n ** 16n,
      fee: 5n * 10n ** 14n,
      value: 10n ** 16n + 5n * 10n ** 14n,
    });

    const usdArgs = {
      chainId: 8453 as const,
      projectId: 8n,
      hook,
      price: 2n * 10n ** 18n,
      pricing: { currency: 2, decimals: 18 },
    };
    const buffered = await quotePost(quoteClient(5n * 10n ** 14n), {
      ...usdArgs,
      preventOverspending: false,
    });
    expect(buffered.value).toBe(10n ** 15n + 5n * 10n ** 13n + 10n ** 13n);
    const exact = await quotePost(quoteClient(5n * 10n ** 14n), {
      ...usdArgs,
      preventOverspending: true,
    });
    expect(exact.value).toBe(10n ** 15n + 5n * 10n ** 13n);
  });

  it("wallet-action:community-items encodes mintFrom, configurePostingCriteriaFor, and publisher grants", async () => {
    expect(communityItemsScope(1, 13n)).toBe("revnet:community-items:1:13");

    const post = buildPostItemRequest({
      chainId: 8453,
      hook,
      poster,
      encodedIpfsUri: uri,
      price: 10n ** 16n,
      supply: 5,
      splitPct: 25,
      value: 123n,
    });
    expect(post.address).toBe(CT_PUBLISHER);
    expect(post.value).toBe(123n);
    const decodedPost = decodeFunctionData({ abi: ctPublisherAbi, data: encodeFunctionData(post) });
    expect(decodedPost.functionName).toBe("mintFrom");
    if (decodedPost.functionName !== "mintFrom") throw new Error("expected mintFrom");
    expect(decodedPost.args[1][0]).toMatchObject({
      encodedIpfsUri: uri,
      totalSupply: 5,
      price: 10n ** 16n,
      category: COMMUNITY_CATEGORY,
      splitPercent: 250_000_000,
    });
    expect(decodedPost.args[1][0].splits).toEqual([
      {
        percent: 1_000_000_000,
        projectId: 0n,
        beneficiary: poster,
        preferAddToBalance: false,
        lockedUntil: 2 ** 48 - 1,
        hook: zeroAddress,
      },
    ]);

    const criteria = buildCommunityCriteriaRequest({
      chainId: 8453,
      hook,
      open: true,
      minimumPrice: 7n,
      maximumSplitPct: 50,
    });
    const decodedCriteria = decodeFunctionData({
      abi: ctPublisherAbi,
      data: encodeFunctionData(criteria),
    });
    expect(decodedCriteria.functionName).toBe("configurePostingCriteriaFor");
    expect(decodedCriteria.args[0][0]).toMatchObject({
      hook,
      category: COMMUNITY_CATEGORY,
      minimumPrice: 7n,
      minimumTotalSupply: 1,
      maximumTotalSupply: 0,
      maximumSplitPercent: 500_000_000,
      allowedAddresses: [],
    });

    const existing = encodePermissionBitmap([JBPermissionIdsV6.MINT_721]);
    const permClient = {
      readContract: async ({
        functionName,
        abi,
        args,
      }: {
        functionName: string;
        abi: unknown;
        args: readonly unknown[];
      }) => {
        expect([functionName, abi, args]).toEqual([
          "permissionsOf",
          jbPermissionsAbi,
          [CT_PUBLISHER, owner, 8n],
        ]);
        return existing;
      },
    } as unknown as PublicClient;
    const grant = await buildPublisherGrantRequest(permClient, {
      chainId: 8453,
      owner,
      projectId: 8n,
    });
    const [, data] = grant.args as unknown as [
      string,
      { operator: string; projectId: bigint; permissionIds: number[] },
    ];
    expect(data.operator).toBe(CT_PUBLISHER);
    expect(data.permissionIds).toEqual(
      decodePermissionBitmap(
        encodePermissionBitmap([JBPermissionIdsV6.ADJUST_721_TIERS, JBPermissionIdsV6.MINT_721]),
      ),
    );
  });

  it("enforces revnet and operator authority rules and ignores removed duplicate tiers", async () => {
    const operator = "0x6666666666666666666666666666666666666666" as const;
    const store = "0x7777777777777777777777777777777777777777" as const;
    const statusClient = (publisherAllowed: boolean, operatorPerms: number[]) =>
      ({
        readContract: async ({
          functionName,
          args,
        }: {
          functionName: string;
          args?: readonly unknown[];
        }) => {
          if (functionName === "owner") return owner;
          if (functionName === "allowanceFor") return [1n, 0n, 0n, 500_000_000n, []] as const;
          if (functionName === "hasPermissions") {
            const [who, , , ids] = args as [string, string, bigint, bigint[]];
            if (who.toLowerCase() === CT_PUBLISHER.toLowerCase()) return publisherAllowed;
            const requested = ids.map(Number);
            return (
              operatorPerms.includes(JBPermissionIdsV6.ROOT) ||
              requested.every((id) => operatorPerms.includes(id))
            );
          }
          throw new Error(`unexpected ${functionName}`);
        },
      }) as unknown as PublicClient;

    // Revnet without launch-time publisher grant cannot be turned on, even by ROOT.
    const revnetNoGrant = await readCommunityStatus(statusClient(false, [JBPermissionIdsV6.ROOT]), {
      chainId: 1,
      projectId: 13n,
      hook,
      viewer: operator,
    });
    expect(communitySwitchable(revnetNoGrant, true)).toBe(false);
    expect(communitySwitchable(revnetNoGrant, false)).toBe(true);

    // Revnet launched with publisher grant lets an ADJUST_721_TIERS operator manage settings.
    const revnetGranted = await readCommunityStatus(
      statusClient(true, [JBPermissionIdsV6.ADJUST_721_TIERS]),
      { chainId: 1, projectId: 13n, hook, viewer: operator },
    );
    expect(communitySwitchable(revnetGranted, true)).toBe(true);

    // Removed or URI-edited tiers do not block a fresh post.
    const dupClient = (tierId: bigint, removed: boolean, encodedIpfsUri: `0x${string}`) =>
      ({
        readContract: async ({ functionName }: { functionName: string }) => {
          if (functionName === "tierIdForEncodedIpfsUriOf") return tierId;
          if (functionName === "STORE") return store;
          if (functionName === "isTierRemoved") return removed;
          if (functionName === "tierOf") return { id: Number(tierId), encodedIpfsUri };
          throw new Error(`unexpected ${functionName}`);
        },
      }) as unknown as PublicClient;
    expect(await readPostedTierId(dupClient(9n, true, uri), hook, uri)).toBe(0n);
    expect(await readPostedTierId(dupClient(9n, false, `0x${"cd".repeat(32)}`), hook, uri)).toBe(
      0n,
    );
    expect(await readPostedTierId(dupClient(9n, false, uri), hook, uri)).toBe(9n);
  });

  it("discloses Poster share in buyer review and cleans up Croptop feed rows", () => {
    const rows = payContext(
      {
        mode: "pay",
        amount: 10n ** 16n,
        token: { symbol: "ETH", decimals: 18 },
        chainId: 1,
        minReturned: 100n * 10n ** 18n,
        expectedTokens: 100n * 10n ** 18n,
        minimumBasis: "issuance",
        quoteFailed: false,
        cartRows: [
          {
            quantity: 1,
            name: "Sunset Poster",
            category: COMMUNITY_CATEGORY,
            splitPercent: 250_000_000,
          },
        ],
        memo: "",
        account: poster,
        projectNotice: "",
      },
      "REV",
    );
    expect(rows.find((row) => row.label === "Poster share")?.value).toBe(
      "25% of the sale goes to the item's split recipient",
    );

    const mapped = mapActivityEvents(
      [
        {
          id: "evt-1",
          chainId: 1,
          timestamp: 1_700_000_000,
          payEvent: {
            txHash: `0x${"1".repeat(64)}`,
            timestamp: 1_700_000_000,
            amount: (5n * 10n ** 15n).toString(),
            amountUsd: (15n * 10n ** 18n).toString(),
            newlyIssuedTokenCount: (100n * 10n ** 18n).toString(),
            beneficiary: poster,
            caller: CT_PUBLISHER,
            from: poster,
            memo: CROPTOP_DEFAULT_MEMO,
            token: NATIVE_TOKEN,
            decimals: 18,
            tokenSymbol: "ETH",
            feeFromProject: 0,
            distributionFromProjectId: 0,
          },
        } as never,
      ],
      () => ({ tokenSymbol: "ETH", decimals: 18 }),
    );
    expect(mapped[0].memo).toBeUndefined();
    expect(payRoles(mapped[0]).row).toEqual(["Tokens to ", { address: poster }]);

    expect(
      combineCommunityRules([
        {
          minimumPrice: 5n * 10n ** 15n,
          minimumTotalSupply: 2,
          maximumTotalSupply: 100,
          maximumSplitPercent: 500_000_000,
        },
        {
          minimumPrice: 10n ** 16n,
          minimumTotalSupply: 5,
          maximumTotalSupply: 50,
          maximumSplitPercent: 250_000_000,
        },
      ]),
    ).toEqual({
      minimumPrice: 10n ** 16n,
      minimumTotalSupply: 5,
      maximumTotalSupply: 50,
      maximumSplitPercent: 250_000_000,
      supplyConflict: false,
    });
    expect(
      combineCommunityRules([
        {
          minimumPrice: 0n,
          minimumTotalSupply: 20,
          maximumTotalSupply: 100,
          maximumSplitPercent: 500_000_000,
        },
        {
          minimumPrice: 0n,
          minimumTotalSupply: 1,
          maximumTotalSupply: 10,
          maximumSplitPercent: 500_000_000,
        },
      ]).supplyConflict,
    ).toBe(true);
  });

  it("encodes full multi-recipient project and address splits with per-chain project ID overrides for mintFrom", () => {
    const projectSplits = [
      {
        percent: "15",
        kind: "address" as const,
        beneficiary: poster,
      },
      {
        percent: "25",
        kind: "project" as const,
        projectId: "1",
        beneficiary: owner,
        perChain: { 8453: "77" },
      },
    ];
    expect(encodeShopSplits(projectSplits, 1, 30)).toContain("at most 30%");
    const ethEncoded = encodeShopSplits(projectSplits, 1, 50);
    const baseEncoded = encodeShopSplits(projectSplits, 8453, 50);
    expect(typeof ethEncoded).toBe("object");
    expect(typeof baseEncoded).toBe("object");
    if (typeof ethEncoded === "string" || typeof baseEncoded === "string") return;

    expect(ethEncoded.splitPercent).toBe(400_000_000);
    expect(ethEncoded.splits.reduce((s, r) => s + r.percent, 0)).toBe(1_000_000_000);
    expect(ethEncoded.splits[1]).toMatchObject({
      projectId: 1n,
      beneficiary: owner,
      preferAddToBalance: false,
    });
    expect(baseEncoded.splits[1]).toMatchObject({
      projectId: 77n,
      beneficiary: owner,
      preferAddToBalance: false,
    });

    const req = buildPostItemRequest({
      chainId: 8453,
      hook,
      poster,
      encodedIpfsUri: uri,
      price: 5n * 10n ** 15n,
      supply: 10,
      splitPercent: baseEncoded.splitPercent,
      splits: baseEncoded.splits,
      value: 525n * 10n ** 13n,
    });
    const decoded = decodeFunctionData({ abi: ctPublisherAbi, data: encodeFunctionData(req) });
    expect(decoded.functionName).toBe("mintFrom");
    if (decoded.functionName !== "mintFrom") throw new Error("unexpected function");
    expect(decoded.args[1][0].splitPercent).toBe(400_000_000);
    expect(decoded.args[1][0].splits[1].projectId).toBe(77n);
  });

  it("snapshots the owner, rules and publisher row a settings write depends on", async () => {
    const asked: { to: string; data: string }[] = [];
    const client = {
      call: async (request: { to: string; data: string }) => {
        asked.push(request);
        // The first read is the revnet's active shop: answer with the hook under review.
        return {
          data: asked.length === 1 ? `0x${hook.slice(2).padStart(64, "0")}` : `0x0${asked.length}`,
        };
      },
    } as unknown as PublicClient;
    const conditions = await snapshotCommunitySettingsPreconditions(client, {
      chainId: 8453,
      projectId: 13n,
      hook,
      owner,
    });
    expect(conditions.owner.address).toBe(hook);
    expect(conditions.rules.address).toBe(CT_PUBLISHER);
    expect(conditions.rules.data).toBe(
      encodeFunctionData({
        abi: ctPublisherAbi,
        functionName: "allowanceFor",
        args: [hook, BigInt(COMMUNITY_CATEGORY)],
      }),
    );
    expect(conditions.permissions.data).toBe(
      encodeFunctionData({
        abi: jbPermissionsAbi,
        functionName: "permissionsOf",
        args: [CT_PUBLISHER, owner, 13n],
      }),
    );
    // Each condition keeps the exact bytes its own read returned.
    for (const condition of [conditions.owner, conditions.rules, conditions.permissions]) {
      const index = asked.findIndex((request) => request.data === condition.data);
      expect(condition.expected).toBe(`0x0${index + 1}`);
    }
    expect(BigInt(conditions.active.expected)).toBe(BigInt(hook));
    // A revnet whose active shop is another hook is refused before anything is built.
    const replaced = {
      call: async () => ({ data: `0x${"9".repeat(40).padStart(64, "0")}` }),
    } as unknown as PublicClient;
    await expect(
      snapshotCommunitySettingsPreconditions(replaced, {
        chainId: 8453,
        projectId: 13n,
        hook,
        owner,
      }),
    ).rejects.toThrow("The live shop changed");
  });
});

describe("communityItemAuthor", () => {
  const HOOK = "0x62d31e021649e0bd229df1699a6a7058e0cfb705";
  const AUTHOR = "823b92d6a4b2aed4b15675c7917c9f922ea8adad";
  const word = (hex: string) => hex.padStart(64, "0");
  // Mainnet 0x7b58…6399: relayed, so the sender is a relayer and only this log names who added the item.
  const log = {
    address: CT_PUBLISHER.toLowerCase(),
    topics: [
      "0x5aaf5ac36e1f6782fd36df62c9e8e9e222d60ffbbb1e72a55615f8b5c5524c73",
      `0x${word("d")}`,
      `0x${word(HOOK.slice(2))}`,
      `0x${word(AUTHOR)}`,
    ],
    data: `0x${[word("eeee"), word(AUTHOR), word("c0"), word("1"), word("2"), word(AUTHOR), word("1")].join("")}`,
  };

  it("reads the publisher's logged caller for the collection", () => {
    expect(communityItemAuthor([{ ...log, address: HOOK }, log], HOOK)).toBe(
      "0x823b92d6a4b2AED4b15675c7917c9f922ea8ADAD",
    );
  });

  it.each([
    ["another collection", [log], `0x${"11".repeat(20)}`],
    ["another contract", [{ ...log, address: HOOK }], HOOK],
    ["another event", [{ ...log, topics: [`0x${word("1")}`, ...log.topics.slice(1)] }], HOOK],
    ["cut-off data", [{ ...log, data: log.data.slice(0, 2 + 5 * 64 + 10) }], HOOK],
    [
      "two callers in one transaction",
      [
        log,
        { ...log, data: log.data.replace(new RegExp(`${AUTHOR}(?=0{63}1$)`), "11".repeat(20)) },
      ],
      HOOK,
    ],
    ["no logs", [], HOOK],
  ])("names no one for %s", (_name, logs, hook) => {
    expect(communityItemAuthor(logs, hook)).toBeUndefined();
  });
});
