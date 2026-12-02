import { chainDisplayName } from "@/app/constants";
import type { Address, PublicClient } from "viem";

/**
 * Why split hooks named by address can't be saved, or null. A call to an address with no
 * code reverts outside the payer's try/catch, so one such row stops every sale or
 * reserved-token distribution it is part of. Throws when a chain can't be read.
 */
export async function splitHookProblem(
  hooks: readonly Address[],
  chainIds: readonly number[],
  clientOf: (chainId: number) => Pick<PublicClient, "getCode">,
): Promise<string | null> {
  const distinct = [...new Set(hooks.map((hook) => hook.toLowerCase() as Address))];
  const missing = (
    await Promise.all(
      distinct.flatMap((hook) =>
        chainIds.map(async (chainId) => {
          const code = await clientOf(chainId).getCode({ address: hook });
          return !code || code === "0x"
            ? `${hook.slice(0, 6)}…${hook.slice(-4)} on ${chainDisplayName(chainId)}`
            : null;
        }),
      ),
    )
  ).filter(Boolean);
  return missing.length
    ? `No hook contract at ${missing.join(", ")}. A hook recipient must be deployed on every chain it is used on.`
    : null;
}
