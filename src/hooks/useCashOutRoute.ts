import type { JBChainId } from "@/lib/nana/types";
import { resolvePaymentTerminal } from "@bananapus/nana-sdk-core/v6";
import type { CashOutRoute } from "@bananapus/nana-sdk-core/v6/cash-out";
import { useQuery } from "@tanstack/react-query";
import { Address, isAddressEqual, PublicClient } from "viem";
import { usePublicClient } from "wagmi";

/**
 * Quote a cash out through `JBMultiTerminal.previewCashOutFrom` — the hook-aware
 * simulation of the real cash-out path — and prepare a slippage-protected route.
 * Pass `route.terminalMinimum` as `minTokensReclaimed` and `route.metadata` as
 * `metadata` in `cashOutTokensOf`; `route.expectedReturn` is the quoted net for
 * display, in the reclaim token's own decimals.
 *
 * Only classify a wallet cash out as disabled when the active ruleset and hook
 * establish that policy. A preview error alone leaves the quote unavailable.
 */
export function useCashOutRoute(params: {
  chainId: JBChainId | undefined;
  projectId: bigint | undefined;
  holder: Address | undefined;
  cashOutCount: bigint | undefined;
  tokenToReclaim: Address | undefined;
  terminal: Address | undefined;
  slippageBps?: bigint;
}) {
  const { chainId, projectId, holder, cashOutCount, tokenToReclaim, terminal, slippageBps } =
    params;

  const publicClient = usePublicClient({ chainId });

  return useQuery<CashOutRoute | "disabled-by-tax">({
    queryKey: [
      "cashOutRoute",
      chainId,
      projectId?.toString(),
      holder,
      cashOutCount?.toString(),
      tokenToReclaim,
      terminal,
      slippageBps?.toString(),
    ],
    enabled:
      !!publicClient && !!chainId && !!projectId && !!holder && !!cashOutCount && !!tokenToReclaim,
    queryFn: async () => {
      // The accounts tab only needs the route reader for a held, maximum-tax position.
      const { getFungibleCashOutAvailability, getHookAwareCashOutQuote } =
        await import("@bananapus/nana-sdk-core/v6/cash-out");
      if (terminal) {
        const availability = await getFungibleCashOutAvailability(publicClient as PublicClient, {
          chainId: chainId as JBChainId,
          projectId: projectId as bigint,
          holder: holder as Address,
          terminal,
        });
        if (availability === "disabled-by-tax") {
          // A canonical deployment can exist without serving this project's reclaim token.
          const primary = await resolvePaymentTerminal(publicClient as PublicClient, {
            chainId: chainId as JBChainId,
            projectId: projectId as bigint,
            token: tokenToReclaim as Address,
          }).catch(() => undefined);
          if (primary && !primary.isRouter && isAddressEqual(primary.address, terminal)) {
            return availability;
          }
        }
      }
      return getHookAwareCashOutQuote(publicClient as PublicClient, {
        chainId: chainId as JBChainId,
        projectId: projectId as bigint,
        holder: holder as Address,
        cashOutCount: cashOutCount as bigint,
        tokenToReclaim: tokenToReclaim as Address,
        terminal,
        slippageBps,
      });
    },
  });
}
