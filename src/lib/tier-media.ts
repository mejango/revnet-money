import { decodeEncodedIpfsUriCandidates } from "@bananapus/nana-sdk-core";
import { zeroHash } from "viem";
import { chainRevert } from "./contract-revert";
import { ipfsUriToAppUrl } from "./ipfs";
import { parseTierMetadataJson, tierDisplayMetadata, type TierDisplayMetadata } from "./v6/pay";

/** The tier fields the media resolution chain needs (shop tab AND pay strip). */
export interface TierMediaSource {
  id: number;
  resolvedUri: string;
  encodedIpfsUri: `0x${string}`;
}

/** Missing metadata stays empty; failed reads remain retryable without blocking inventory. */
export async function resolveTierMedia(
  tier: TierMediaSource,
  readResolvedUri?: () => Promise<string>,
  fetchMedia: typeof fetch = fetch,
): Promise<TierDisplayMetadata> {
  const resolved = tier.resolvedUri ? parseTierMetadataJson(tier.resolvedUri) : null;
  if (resolved && Object.keys(resolved).length > 0) return tierDisplayMetadata(resolved);

  // A digest can address bare artwork with no name, so a shop's resolver answers first. Only a
  // revert means it has nothing for this tier; a failed read stays retryable.
  if (readResolvedUri) {
    const uri = await readResolvedUri().catch((error: unknown) => {
      if (chainRevert(error)) return "";
      throw new Error("Item details could not be loaded. Try again.");
    });
    const read = uri ? parseTierMetadataJson(uri) : null;
    if (read && Object.keys(read).length > 0) return tierDisplayMetadata(read);
  }

  if (!tier.encodedIpfsUri || tier.encodedIpfsUri === zeroHash) return {};
  const candidates = decodeEncodedIpfsUriCandidates(tier.encodedIpfsUri);
  if (!candidates) return {};
  // Metadata JSON must cross the same-origin boundary: public gateways and the
  // CID cache do not consistently send browser CORS headers. The bounded app
  // route owns the cache/path-gateway fallbacks for each immutable candidate.
  for (const url of candidates
    .map(ipfsUriToAppUrl)
    .filter((candidate): candidate is string => Boolean(candidate))) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      const res = await fetchMedia(url, { signal: controller.signal }).finally(() =>
        clearTimeout(timer),
      );
      if (!res.ok) continue;
      const contentType = res.headers?.get("content-type")?.toLowerCase() ?? "";
      if (/^(?:image|audio|video)\//u.test(contentType)) {
        return tierDisplayMetadata({
          image: url,
          mediaType: contentType.split(";", 1)[0],
        });
      }
      try {
        const json = (await res.json()) as unknown;
        return json && typeof json === "object"
          ? tierDisplayMetadata(json as Record<string, unknown>)
          : {};
      } catch {
        // Some gateways serve extension-less media as an octet stream. Once
        // JSON parsing rules it out, let the preview treat the immutable URL
        // as the tier's direct artwork.
        if (contentType === "application/octet-stream") {
          return tierDisplayMetadata({ image: url });
        }
      }
    } catch {
      // Try the next gateway.
    }
  }
  throw new Error("Item details could not be loaded. Try again.");
}
