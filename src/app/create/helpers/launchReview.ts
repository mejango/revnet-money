import { TIER_UNLIMITED_SUPPLY, tierPriceLabel } from "@/app/[slug]/components/v6/shop/shopLib";
import { chainDisplayName } from "@/app/constants";
import { reservedSplitRecipientLabel } from "@/lib/split-recipient";
import {
  CCIP_SUCKER_DEPLOYER_ADDRESSES,
  ETH_CURRENCY_ID,
  JBChainId,
  NATIVE_TOKEN,
  USD_CURRENCY_ID,
  USDC_ADDRESSES,
} from "@bananapus/nana-sdk-core";
import {
  JB721_RULESET_METADATA_PAUSE_MINT_PENDING_RESERVES,
  REV_METADATA_ALLOW_SUCKER_DEPLOYMENT,
  RULESET_WEIGHT_INHERIT,
} from "@bananapus/nana-sdk-core/v6";
import { formatUnits, zeroAddress, type Address } from "viem";
import { PERMANENTLY_DISABLED_OPERATOR } from "../constants";
import type { RevnetFormData } from "../types";
import type { DeployRevnetRequest } from "./parseDeployData";

export type LaunchReviewRow = { label: string; value: string; lines: string[] };
/** Render the exact call that will be sent to the wallet. Draft fields supply display names only. */
export function launchReview(
  request: DeployRevnetRequest,
  form: RevnetFormData,
  chainId: JBChainId,
  sender: Address,
): LaunchReviewRow[] {
  // The compiler sorts tiers by category; a stable sort of the items names them the same way.
  const category = (index: number) => Number(form.store.items[index].category.trim() || "0");
  const itemOrder = form.store.items
    .map((_, index) => index)
    .sort((a, b) => category(a) - category(b));

  const [, config, contexts, bridges] = request.args;
  const shop = request.args.length === 6 ? request.args[4] : undefined;
  const tokenSymbol = config.description.ticker.replace(/^\$+/, "") || "token";
  const currencyLabel = (currency: number) => {
    if (currency === ETH_CURRENCY_ID) return "ETH";
    if (currency === USD_CURRENCY_ID(6)) return "USD";
    const token = contexts.find((context) => context.currency === currency)?.token;
    return token
      ? `${form.customReserveAsset.symbol || "Token"} (${token})`
      : `currency #${currency}`;
  };
  const rows: LaunchReviewRow[] = [
    {
      label: "Launch",
      value: `${config.description.name} (${tokenSymbol}) on ${chainDisplayName(chainId)}`,
      lines: [
        `Creation fee ${formatUnits(request.value, 18)} ETH`,
        `Metadata ${config.description.uri}`,
      ],
    },
  ];
  const operator = config.operator.toLowerCase();
  rows.push({
    label: "Operator",
    value:
      operator === PERMANENTLY_DISABLED_OPERATOR
        ? "Nobody: switched off for good"
        : operator === sender.toLowerCase()
          ? `${config.operator} (your wallet)`
          : config.operator,
    lines: [],
  });

  rows.push({
    label: "Accepts",
    value: contexts
      .map((context) => {
        const token = context.token.toLowerCase();
        if (token === NATIVE_TOKEN.toLowerCase()) return "ETH";
        // A name is given only to the address this chain's registry lists.
        return USDC_ADDRESSES[chainId]?.toLowerCase() === token
          ? `USDC ${context.token}`
          : `${form.customReserveAsset.symbol || "token"} ${context.token}, ${context.decimals} decimals`;
      })
      .join(" and "),
    lines: [`New ${tokenSymbol} are priced in ${currencyLabel(config.baseCurrency)}.`],
  });

  rows.push({
    label: "Bridges",
    value: bridges.deployerConfigurations.length
      ? "Project tokens can move between chains"
      : "No bridges",
    lines: bridges.deployerConfigurations.map(({ deployer, mappings }) => {
      const peer = Object.entries(CCIP_SUCKER_DEPLOYER_ADDRESSES[6][chainId] ?? {}).find(
        ([, address]) => address?.toLowerCase() === deployer.toLowerCase(),
      );
      const destination = peer ? chainDisplayName(Number(peer[0])) : `bridge ${deployer}`;
      const assets = mappings.map(({ localToken }) =>
        localToken.toLowerCase() === NATIVE_TOKEN.toLowerCase()
          ? "ETH"
          : USDC_ADDRESSES[chainId]?.toLowerCase() === localToken.toLowerCase()
            ? "USDC"
            : localToken,
      );
      return `${destination}: ${assets.length ? `also bridges ${assets.join(" and ")} reserves` : "reserves stay local"}`;
    }),
  });

  config.stageConfigurations.forEach((stage, index) => {
    const start = `Starts at or after ${new Date(Number(stage.startsAtOrAfter) * 1000).toUTCString()}`;
    const duration =
      stage.issuanceCutFrequency % 86_400 === 0
        ? `${stage.issuanceCutFrequency / 86_400} ${stage.issuanceCutFrequency === 86_400 ? "day" : "days"}`
        : `${stage.issuanceCutFrequency} seconds`;
    const cut =
      stage.issuanceCutFrequency > 0 && stage.issuanceCutPercent > 0
        ? `, cut ${formatUnits(BigInt(stage.issuanceCutPercent), 7)}% every ${duration}`
        : ", never cut";
    const lines = [
      ...(stage.extraMetadata & JB721_RULESET_METADATA_PAUSE_MINT_PENDING_RESERVES
        ? ["Reserved shop item mints are paused"]
        : []),
      ...(stage.extraMetadata & REV_METADATA_ALLOW_SUCKER_DEPLOYMENT
        ? ["Bridges can be added later"]
        : []),
      `Ruleset metadata ${stage.extraMetadata}`,
      stage.initialIssuance === RULESET_WEIGHT_INHERIT
        ? `Issuance continues from stage ${index}${cut}`
        : `Issuance: ${formatUnits(stage.initialIssuance, 18)} ${tokenSymbol} per ${currencyLabel(config.baseCurrency)}${cut}`,
      `Cash out tax: ${stage.cashOutTaxRate / 10_000}`,
    ];
    if (stage.splitPercent > 0) {
      lines.push(`Split: ${formatUnits(BigInt(stage.splitPercent), 2)}% of new ${tokenSymbol}`);
      for (const split of stage.splits) {
        const share = formatUnits(BigInt(stage.splitPercent) * BigInt(split.percent), 11);
        lines.push(`${share}% to ${reservedSplitRecipientLabel(split, chainId)}`);
      }
    } else {
      lines.push(`No split: payers receive every new ${tokenSymbol}`);
    }
    // Every chain carries the full list; only this chain's rows mint here.
    const minted = stage.autoIssuances.filter((row) => Number(row.chainId) === Number(chainId));
    if (minted.length === 0) lines.push("No tokens created at stage start on this chain");
    for (const row of minted) {
      lines.push(
        `${formatUnits(row.count, 18)} ${tokenSymbol} created at stage start for ${row.beneficiary}`,
      );
    }
    rows.push({ label: `Stage ${index + 1}`, value: start, lines });
  });

  if (shop) {
    const hook = shop.baseline721HookConfiguration;
    const { tiers, decimals } = hook.tiersConfig;
    const may = [
      [!shop.preventOperatorAdjustingTiers, "add and remove items"],
      [!shop.preventOperatorUpdatingMetadata, "edit item details"],
      [!shop.preventOperatorMinting, "create items for free"],
      [!shop.preventOperatorIncreasingDiscountPercent, "raise discounts"],
    ] as const;
    const allowed = may
      .filter(([on]) => on && operator !== PERMANENTLY_DISABLED_OPERATOR)
      .map(([, what]) => what);
    const refused = may.filter(([on]) => !on).map(([, what]) => what);
    const rules = [
      hook.flags.preventOverspending && "buyers pay exactly the item price",
      hook.flags.noNewTiersWithReserves && "no reserved items later",
      hook.flags.noNewTiersWithVotes && "no items with votes later",
      hook.flags.noNewTiersWithOwnerMinting && "no free-mint items later",
    ].filter((rule): rule is string => !!rule);
    rows.push({
      label: "Shop",
      value: `${hook.name} (${hook.symbol}), ${tiers.length} item${tiers.length === 1 ? "" : "s"}, priced in ${currencyLabel(hook.tiersConfig.currency)}`,
      lines: [
        ...(allowed.length ? [`Operator may ${allowed.join(", ")}`] : []),
        ...(refused.length ? [`Operator may never ${refused.join(", ")}`] : []),
        ...(rules.length ? [`Fixed rules: ${rules.join("; ")}`] : []),
      ],
    });
    tiers.forEach((tier, position) => {
      const item = form.store.items[itemOrder[position]];
      const lines = [
        tier.initialSupply === TIER_UNLIMITED_SUPPLY
          ? "Unlimited supply"
          : `Supply ${tier.initialSupply.toLocaleString("en-US")}`,
      ];
      if (tier.category > 0) lines.push(`Category ${tier.category}`);
      if (item?.uri) lines.push(`Metadata ${item.uri}`);
      if (tier.reserveFrequency > 0) {
        lines.push(`1 reserved for ${tier.reserveBeneficiary} per ${tier.reserveFrequency} sold`);
      }
      if (tier.splitPercent > 0) {
        const ofSale = formatUnits(BigInt(tier.splitPercent), 7);
        lines.push(`${ofSale}% of each sale is split`);
        for (const split of tier.splits) {
          const share = formatUnits(BigInt(tier.splitPercent) * BigInt(split.percent), 16);
          lines.push(`${share}% to ${itemSplitRecipientLabel(split)}`);
        }
      }
      const terms = [
        tier.flags.transfersPausable && "cannot be transferred",
        tier.flags.allowOwnerMint &&
          !shop.preventOperatorMinting &&
          operator !== PERMANENTLY_DISABLED_OPERATOR &&
          "operator can mint it for free",
        (tier.flags.cantBeRemoved ||
          shop.preventOperatorAdjustingTiers ||
          operator === PERMANENTLY_DISABLED_OPERATOR) &&
          "cannot be removed",
        tier.flags.cantBuyWithCredits && "credits not accepted",
        (tier.flags.cantIncreaseDiscountPercent ||
          shop.preventOperatorIncreasingDiscountPercent ||
          operator === PERMANENTLY_DISABLED_OPERATOR) &&
          "discount cannot be raised",
      ].filter((term): term is string => !!term);
      if (terms.length) lines.push(terms.join("; "));
      rows.push({
        label: `Item ${position + 1}${item?.name.trim() ? `: ${item.name.trim()}` : ""}`,
        value: tierPriceLabel(
          tier.price,
          tier.discountPercent,
          decimals,
          currencyLabel(hook.tiersConfig.currency),
        ),
        lines,
      });
    });
  }
  return rows.map((row) => ({
    ...row,
    label: form.chainIds.length > 1 ? `${chainDisplayName(chainId)}: ${row.label}` : row.label,
  }));
}

/**
 * Who an encoded shop split pays. The 721 hook has no caller rule: a split naming nobody
 * leaves its share in the revnet's balance, and the encoder refuses to write one.
 */
function itemSplitRecipientLabel(split: {
  projectId: bigint;
  beneficiary: Address;
  preferAddToBalance: boolean;
  hook: Address;
}): string {
  const named = split.beneficiary.toLowerCase() !== zeroAddress;
  if (split.hook.toLowerCase() !== zeroAddress) {
    return `split hook ${split.hook}${split.projectId ? `, project #${split.projectId}` : ""}${
      named ? `, recipient ${split.beneficiary}` : ""
    }`;
  }
  if (split.projectId) {
    return split.preferAddToBalance
      ? `project #${split.projectId}'s balance`
      : `project #${split.projectId}, its tokens to ${split.beneficiary}`;
  }
  return split.beneficiary;
}
