import { useCashOutRoute } from "@/hooks/useCashOutRoute";
import { netCashOutValue } from "@/lib/feeHelpers";
import { decodeRulesetMetadata } from "@/lib/utils";
import {
  getJBContractAddress,
  getProjectTerminalStore,
  JBChainId,
  JBCoreContracts,
  jbMultiTerminalAbi,
  jbRulesetsAbi,
  jbTerminalStoreAbi,
  MAX_CASH_OUT_TAX_RATE,
} from "@bananapus/nana-sdk-core";
import {
  cashOutCountAfterRevnetFee,
  revnetCashOutFeeApplies,
  revnetCashOutFeeTerminalExists,
} from "@bananapus/nana-sdk-core/v6";
import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";
import { usePublicClient, useReadContract } from "wagmi";

export function useReclaimableSurplus(params: {
  chainId: JBChainId | undefined;
  projectId: bigint | undefined;
  tokenAmount: bigint | undefined;
  holder: Address | undefined;
  decimals: number;
  currencyId: number;
  /** The accounting-context (terminal) token, needed for feeFreeSurplusOf. */
  token: Address | undefined;
  /**
   * Whether this project is a revnet. Only a revnet has REVOwner as its cash-out data hook,
   * and only REVOwner charges the revnet fee — a plain project never pays it. Undefined
   * while the project row is still loading, which suppresses the fee rather than guessing.
   */
  isRevnet: boolean | undefined;
}) {
  const { chainId, projectId, tokenAmount, decimals, currencyId, token, holder, isRevnet } = params;

  // The protocol charges the 2.5% fee on the whole reclaim when the current
  // ruleset's cash-out tax is nonzero, and only up to feeFreeSurplusOf when
  // the tax is zero (JBMultiTerminal._cashOutTokensOf). Read first: the revnet
  // fee below is gated on the same tax rate.
  const { data: currentRuleset } = useReadContract({
    abi: jbRulesetsAbi,
    address: chainId ? getJBContractAddress(JBCoreContracts.JBRulesets, 6, chainId) : undefined,
    functionName: "currentOf",
    chainId,
    args: projectId ? [projectId] : undefined,
  });
  const cashOutTaxRate = currentRuleset
    ? decodeRulesetMetadata(currentRuleset.metadata).cashOutTaxRate.value
    : undefined;

  // The store ignores hook overrides. The maximum tax needs the actual wallet
  // and terminal quote to tell an exemption from a disabled cash out.
  const maximumTax = cashOutTaxRate === BigInt(MAX_CASH_OUT_TAX_RATE);
  const terminal = chainId
    ? getJBContractAddress(JBCoreContracts.JBMultiTerminal, 6, chainId)
    : undefined;
  const { data: walletQuote, isError: walletQuoteFailed } = useCashOutRoute({
    chainId,
    projectId,
    holder,
    cashOutCount: maximumTax ? tokenAmount : undefined,
    terminal,
    tokenToReclaim: token,
  });
  const disabledByTax = !walletQuoteFailed && walletQuote === "disabled-by-tax";
  /**
   * The revnet fee takes 2.5% of the TOKEN COUNT before the bonding-curve reclaim — but only
   * on a revnet, and only when the cash-out tax is nonzero: "Zero-tax ordinary cash-outs do
   * not add the revnet fee hook" (REVOwner.sol:303). Applying it unconditionally quoted every
   * zero-tax revnet, and every plain project, 2.5% low.
   */
  const client = usePublicClient({ chainId });
  // REVOwner also skips its fee when the fee revnet has no terminal for this token. Until that
  // is read, the fee is assumed.
  const { data: feeTerminalExists } = useQuery({
    queryKey: ["revnetFeeTerminal", chainId, token],
    enabled: !!client && !!chainId && !!token && isRevnet === true,
    staleTime: 5 * 60_000,
    queryFn: () =>
      revnetCashOutFeeTerminalExists(client as PublicClient, { chainId: chainId!, token: token! }),
  });
  // Undefined inputs mean "still loading": the fee is left out rather than guessed.
  const chargesRevFee =
    isRevnet === true &&
    revnetCashOutFeeApplies({ cashOutTaxRate, feeTerminalExists: feeTerminalExists ?? true }) ===
      true;
  const feeableTokenAmount =
    tokenAmount === undefined ? undefined : cashOutCountAfterRevnetFee(tokenAmount, chargesRevFee);

  const storeArgs =
    !maximumTax && projectId && feeableTokenAmount !== undefined && cashOutTaxRate !== undefined
      ? ([projectId, feeableTokenAmount, [], [], BigInt(decimals), BigInt(currencyId)] as const)
      : undefined;
  const { data: raw } = useReadContract({
    abi: jbTerminalStoreAbi,
    address: chainId ? getProjectTerminalStore(chainId, 6) : undefined,
    functionName: "currentReclaimableSurplusOf",
    chainId,
    args: storeArgs,
    query: { enabled: !!storeArgs },
  });

  const { data: feeFreeSurplus } = useReadContract({
    abi: jbMultiTerminalAbi,
    address: terminal,
    functionName: "feeFreeSurplusOf",
    chainId,
    args: projectId && token ? [projectId, token] : undefined,
    query: { enabled: cashOutTaxRate === 0n && !!token },
  });

  const afterFees =
    raw !== undefined && cashOutTaxRate !== undefined
      ? cashOutTaxRate !== 0n
        ? netCashOutValue({ reclaimAmount: raw, cashOutTaxRate, feeFreeSurplus: 0n })
        : feeFreeSurplus !== undefined
          ? netCashOutValue({ reclaimAmount: raw, cashOutTaxRate, feeFreeSurplus })
          : undefined
      : undefined;

  const walletReclaim = walletQuoteFailed
    ? undefined
    : walletQuote === "disabled-by-tax"
      ? 0n
      : walletQuote?.expectedReturn;
  return { data: maximumTax ? walletReclaim : afterFees, disabledByTax };
}
