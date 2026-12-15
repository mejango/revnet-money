import { chainDisplayName } from "@/app/constants";
import { ChainLogo } from "@/components/ChainLogo";
import { ExternalLink } from "@/components/ExternalLink";
import { etherscanLink } from "@/lib/utils";
import type { JBChainId } from "@bananapus/nana-sdk-core";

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
          {/* The chain is given, so this needs no project or wallet context: the home feed has neither. */}
          <ExternalLink
            className="inline-flex items-center justify-center rounded-full hover:underline hover:opacity-70"
            href={etherscanLink(entry.txHash, { type: "tx", chainId: entry.chainId })}
          >
            <span className="sr-only">View transaction on {chainDisplayName(entry.chainId)}</span>
            <ChainLogo chainId={entry.chainId} width={size} height={size} />
          </ExternalLink>
        </span>
      ))}
    </span>
  );
}
