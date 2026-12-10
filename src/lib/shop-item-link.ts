import { isAddress, zeroAddress, type Address } from "viem";
import { slugFor } from "./slug";

/** The tier store exposes a uint32 id. Ignore malformed and ambiguous query values. */
export function parseShopItemId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/u.test(value)) return null;
  const id = Number(value);
  return id <= 0xffffffff ? id : null;
}

export function parseShopItemHook(value: unknown): Address | null {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) return null;
  return value.toLowerCase() === zeroAddress ? null : (value.toLowerCase() as Address);
}

export function shopItemQuery(tierId: number, hook: string) {
  return `item=${tierId}&hook=${hook.toLowerCase()}`;
}

export function shopItemPath(
  chainId: number,
  projectId: bigint | number,
  tierId: number,
  hook: string,
): string {
  const slug = slugFor(chainId, projectId);
  if (!slug) throw new Error("Unknown shop chain.");
  return `/${slug}/shop?${shopItemQuery(tierId, hook)}`;
}
