import { chainDisplayName } from "@/app/constants";
import { ChainLogo } from "@/components/ChainLogo";
import EtherscanLink from "@/components/EtherscanLink";
import { JB_CHAINS, type JBChainId } from "@bananapus/nana-sdk-core";

/** One action's chains as overlapped logos, the first on top, each linking its own transaction. */
export function TxChainLogos({
  chains,
  size = 18,
}: {
  chains: { chainId: JBChainId; txHash: string }[];
  size?: number;
}) {
  return (
    <span className="isolate inline-flex items-center">
      {chains.map((entry, index) => (
        <span
          key={entry.chainId}
          className="relative -ml-1.5 inline-flex first:ml-0"
          style={{ zIndex: chains.length - index }}
        >
          <EtherscanLink
            type="tx"
            value={entry.txHash}
            chain={JB_CHAINS[entry.chainId].chain}
            className="inline-flex items-center justify-center rounded-full hover:opacity-70"
          >
            <span className="sr-only">View transaction on {chainDisplayName(entry.chainId)}</span>
            <ChainLogo chainId={entry.chainId} width={size} height={size} />
          </EtherscanLink>
        </span>
      ))}
    </span>
  );
}
