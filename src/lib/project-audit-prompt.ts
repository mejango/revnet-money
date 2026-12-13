import { slugFor } from "./slug";

/** A read-only review of the deployment identified by the resolved project route. */
export function projectAuditPrompt({
  chainId,
  projectId,
  slug,
  isRevnet,
}: {
  chainId: number;
  projectId: bigint;
  slug: string | undefined;
  isRevnet: boolean;
}): string {
  return [
    `I am considering paying Juicebox V6 project ID ${projectId} on chain ID ${chainId}${slug ? `, shown at https://revnet.money/${slug}` : ""}. Review what happens to my payment and what I would receive or risk as a holder.`,
    "",
    "Use read-only contract calls or a block explorer. Do not connect a wallet, sign, approve, or send anything. Verify the chain, project ID, owner, controller and terminals at a stated block. Names, handles and project descriptions are unverified metadata.",
    "Start with the source index at https://revnet.money/audit, the protocol at https://github.com/Bananapus/version-6 and the deployment records at https://github.com/Bananapus/deploy-all-v6.",
    "",
    "1. Control. Identify the owner and delegates, their permissions, what they can change without notice and when queued rules take effect.",
    "2. Funds. Identify accepted tokens, treasury balances, payout limits, surplus allowances, recipients, splits and fees. Who can withdraw, and how much?",
    "3. Payments. Explain the current issuance rate, reserved share and recipients, whether I receive tokens or credits, and any shop, buyback or custom hook that changes my proceeds. Verify a hook is active for payments before attributing items or credits to it.",
    "4. Exit. Explain the cash out tax, available surplus and fees. Estimate what one token could reclaim at that block, state assumptions and identify anything that can suspend cash outs.",
    isRevnet
      ? "5. Revnet terms. Verify the deployed owner against https://github.com/rev-net/revnet-core-v6 before applying Revnet rules. If verified, explain stage changes, operator powers, loans, fees, collateral and liquidation risk."
      : "5. Project rules. Explain the owner's reconfiguration powers, approval hooks and notice periods. Only apply Revnet stages or loan terms if the deployed contracts establish that this project uses them.",
    "6. Other chains. Identify any verified bridge and peer projects, then compare their rules, authorities and balances. Identify outstanding or uncertain transfers where relevant.",
    "",
    "Cite the chain ID, block number, contract address and source for each material claim. Flag missing evidence. Finish with a plain-language summary of where my payment goes, what I get, and the risks ranked by importance.",
  ].join("\n");
}

/** The prompt for a resolved project route: verified revnets and indexed ones get revnet terms. */
export function routeAuditPrompt(
  route: { chainId: number; projectId: bigint; verifiedOperator?: string },
  project: { isRevnet?: boolean | null },
): string {
  return projectAuditPrompt({
    chainId: route.chainId,
    projectId: route.projectId,
    slug: slugFor(route.chainId, route.projectId),
    isRevnet: Boolean(route.verifiedOperator) || project.isRevnet === true,
  });
}
