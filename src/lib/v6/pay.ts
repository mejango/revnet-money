import { chainRevert } from "@/lib/contract-revert";
import { commaNumber } from "@/lib/number";
import { jbRouterTerminalRegistryAbi, NATIVE_TOKEN } from "@bananapus/nana-sdk-core";
import {
  parseTierMetadataJson,
  tierDisplayMetadata as sdkTierDisplayMetadata,
  tierMediaAssetUrl as sdkTierMediaAssetUrl,
  tierMediaImageUrl as sdkTierMediaImageUrl,
  TIER_UNLIMITED_SUPPLY,
  tokenCurrencyId,
  type TierMetadata,
} from "@bananapus/nana-sdk-core/v6";
import { Address, formatUnits, PublicClient } from "viem";

/** The v6 pay card's modes: mint tokens, or top up the balance minting nothing. */
export type V6PayMode = "pay" | "addbalance";

/** A token the pay card can pay with, resolved on-chain per selected chain. */
export interface V6PayTokenOption {
  token: Address;
  decimals: number;
  /** Accounting-context currency id (`uint32(uint160(token))` for router tokens). */
  currency: number;
  symbol: string;
  /**
   * True when the token is NOT accepted directly and is paid through the
   * JBRouterTerminalRegistry (which swaps it into the accounting token).
   */
  viaRouter: boolean;
}

/**
 * A stable identity for a pay token — the same token can appear both directly
 * AND via-router, so the key must include the route (website/ fund-loss fix).
 */
export function payTokenKey(t: Pick<V6PayTokenOption, "token" | "viaRouter">): string {
  return `${t.token.toLowerCase()}:${t.viaRouter}`;
}

export function isNativePayToken(address: string): boolean {
  return address.toLowerCase() === NATIVE_TOKEN.toLowerCase();
}

/** Accounting-context currency id for a token (`uint32(uint160(token))`). */
export function payTokenCurrencyId(token: Address): number {
  return tokenCurrencyId(token);
}

const ROUTER_PROBE_BENEFICIARY: Address = "0x0000000000000000000000000000000000000001";

/** A fresh route probe; the payment surface query owns freshness and retries. */
export async function routerPayRouteWorks(
  client: PublicClient,
  projectId: bigint,
  registry: Address,
  token: Address,
  decimals: number,
): Promise<boolean> {
  try {
    const [ruleset] = await client.readContract({
      address: registry,
      abi: jbRouterTerminalRegistryAbi,
      functionName: "previewPayFor",
      args: [projectId, token, 10n ** BigInt(decimals), ROUTER_PROBE_BENEFICIARY, "0x"],
    });
    return Number(ruleset.id) !== 0;
  } catch (error) {
    if (chainRevert(error)) return false;
    throw error;
  }
}

export { parseTierMetadataJson, TIER_UNLIMITED_SUPPLY };
export type TierDisplayMetadata = TierMetadata;

import { isSafeInlineSvgMarkup } from "@/lib/safe-data-image";

const APP_IPFS_GATEWAY = "https://juicebox.center/ipfs/";
const SAFE_DATA_MEDIA_PREFIX =
  /^data:(?:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)[;,]/i;

function decodeSvgDataUri(uri: string): string | null {
  const match = /^data:image\/svg\+xml([^,]*),([\s\S]*)$/i.exec(uri);
  if (!match) return null;
  try {
    if (match[1].toLowerCase().split(";").includes("base64")) {
      const binary = atob(match[2].replace(/\s+/g, ""));
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}

function allowSafeTierMediaUrl(resolved: string | undefined): string | undefined {
  if (!resolved) return undefined;
  const trimmed = resolved.trim();
  if (!trimmed) return undefined;
  if (/^data:/i.test(trimmed)) {
    if (SAFE_DATA_MEDIA_PREFIX.test(trimmed)) return trimmed;
    const svg = decodeSvgDataUri(trimmed);
    return svg !== null && isSafeInlineSvgMarkup(svg) ? trimmed : undefined;
  }
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The one tier-media resolution chain (shop tab AND pay strip): pick the
 * shared fields, then normalize `image`/`animation_url` into URLs an <img>
 * can actually load (SVG-wrapper unwrapping + IPFS gateway routing).
 */
export function tierDisplayMetadata(json: Record<string, unknown>): TierDisplayMetadata {
  const resolved = sdkTierDisplayMetadata(json, APP_IPFS_GATEWAY);
  return {
    ...resolved,
    image: allowSafeTierMediaUrl(resolved.image),
    animationUrl: allowSafeTierMediaUrl(resolved.animationUrl),
  };
}

/**
 * Make a tier media URL loadable from the browser. IPFS-addressed URLs —
 * ipfs:// URIs AND ones hot-linked to somebody else's gateway host (Banny
 * resolver SVGs point at bannyverse.infura-ipfs.io) — are re-routed through
 * Juicebox Center's open gateway: the CID path is immutable, so it serves the same
 * bytes without depending on a third-party host staying up (juicy-vision/
 * website parity; public gateways 504 on cold DHT lookups for these CIDs).
 */
export function tierMediaAssetUrl(value: unknown): string | undefined {
  return allowSafeTierMediaUrl(sdkTierMediaAssetUrl(value, APP_IPFS_GATEWAY));
}

/**
 * Make a metadata image renderable in an <img>. Resolvers sometimes return an
 * SVG data URI that merely wraps an external `<image href="…">` (Banny
 * accessories) — browsers block external loads inside an <img> data URI, so
 * pull the href out and load the bitmap directly (through the gateway, see
 * tierMediaAssetUrl). Self-contained SVGs pass through untouched.
 */
export function tierMediaImageUrl(image: unknown): string | undefined {
  return allowSafeTierMediaUrl(sdkTierMediaImageUrl(image, APP_IPFS_GATEWAY));
}

/** The longest payment note these forms send. */
export const MEMO_MAX_LENGTH = 256;

/** "3d 4h" / "2h 10m" / "5m" countdown label for a ruleset that hasn't started. */
export function formatStartCountdown(secs: number): string {
  if (secs <= 0) return "moments";
  const d = Math.floor(secs / 86400);
  if (d >= 1) return `${d}d ${Math.floor((secs % 86400) / 3600)}h`;
  const h = Math.floor(secs / 3600);
  if (h >= 1) return `${h}h ${Math.floor((secs % 3600) / 60)}m`;
  return `${Math.max(1, Math.floor(secs / 60))}m`;
}

/** Localized token-amount label with sensible fraction digits for the pay card. */
export function formatPayAmount(value: bigint, decimals: number): string {
  const num = Number(formatUnits(value, decimals));
  if (!Number.isFinite(num)) return formatUnits(value, decimals);
  return num.toLocaleString("en-US", {
    maximumFractionDigits: num !== 0 && num < 1 ? 6 : 4,
  });
}

/** The minimum project-token return. Drop excess places without overstating the contract floor. */
export function formatPayMinimum(value: bigint): string {
  const digits = value < 10n ** 18n ? 6 : 4;
  const truncated = value / 10n ** BigInt(18 - digits);
  return commaNumber(truncated === 0n ? formatUnits(value, 18) : formatUnits(truncated, digits));
}
