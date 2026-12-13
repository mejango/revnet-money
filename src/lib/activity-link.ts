import { slugFor } from "./slug";

/** A feed row is one transaction on one chain: `activity=<chainId>:<txHash>`. */
export function parseActivityLink(value: unknown) {
  const match = typeof value === "string" ? /^([1-9]\d{0,9}):(0x[\da-f]{64})$/iu.exec(value) : null;
  return match ? { chainId: Number(match[1]), txHash: match[2].toLowerCase() } : null;
}

export function activityQuery(chainId: number, txHash: string) {
  return `activity=${chainId}:${txHash.toLowerCase()}`;
}

/** The project page, which opens the row over whichever tab shows. */
export function activityPath(
  projectChainId: number,
  projectId: bigint | number,
  chainId: number,
  txHash: string,
): string {
  const slug = slugFor(projectChainId, projectId);
  if (!slug) throw new Error("Unknown project chain.");
  return `/${slug}?${activityQuery(chainId, txHash)}`;
}
