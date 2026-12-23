"use client";

import { useState } from "react";
import { TierMedia } from "./shopLib";

type MediaKind = "image" | "video" | "audio" | "other";

function mediaKind(media: TierMedia | undefined, url: string): MediaKind {
  const mime = media?.mediaType?.toLowerCase() ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  const path = (url.split(/[?#]/, 1)[0] ?? "").toLowerCase();
  if (/\.(png|jpe?g|gif|webp|avif|svg)$/.test(path) || url.startsWith("data:image/"))
    return "image";
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(path)) return "video";
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(path)) return "audio";
  // An extension-less URL from the `image` field is an image — IPFS gateway
  // URLs carry no extension (website/ tierMediaKind parity).
  return url === media?.image ? "image" : "other";
}

/** A tier's media (image/video/audio), with a "#id" placeholder fallback. */
export function TierMediaPreview({
  media,
  tierId,
  alt,
  detail = false,
}: {
  media: TierMedia | undefined;
  tierId: number;
  alt: string;
  /** Larger, interactive rendering for the detail modal. */
  detail?: boolean;
}) {
  const source = media?.animationUrl || media?.image || "";
  const [failedSource, setFailedSource] = useState<string | null>(null);

  if (!source) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-zinc-100 text-sm text-zinc-500">
        #{tierId}
      </div>
    );
  }

  if (failedSource === source) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-100 text-center text-xs text-zinc-600">
        <span>Preview unavailable</span>
        <button
          type="button"
          aria-label={`Retry media for ${alt}`}
          onClick={() => setFailedSource(null)}
          className="relative z-10 rounded-sm px-1 font-medium underline underline-offset-2"
        >
          Try again
        </button>
      </div>
    );
  }

  const kind = mediaKind(media, source);

  if (kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={source}
        alt={alt}
        loading={detail ? "eager" : "lazy"}
        decoding="async"
        onError={() => setFailedSource(source)}
        className={detail ? "max-h-[34rem] w-full object-contain" : "h-full w-full object-contain"}
      />
    );
  }

  if (kind === "video") {
    return (
      <video
        src={source}
        poster={media?.animationUrl && media?.image ? media.image : undefined}
        aria-label={alt}
        controls={detail}
        muted={!detail}
        loop={!detail}
        autoPlay={!detail}
        playsInline
        preload={detail ? "metadata" : "none"}
        onError={() => setFailedSource(source)}
        className={detail ? "max-h-[34rem] w-full object-contain" : "h-full w-full object-contain"}
      />
    );
  }

  if (kind === "audio" && detail) {
    return (
      <audio
        src={source}
        controls
        preload="none"
        aria-label={alt}
        className="w-full"
        onError={() => setFailedSource(source)}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-100 text-xs text-zinc-500">
      <span aria-hidden="true" className="text-2xl">
        {kind === "audio" ? "♪" : "↗"}
      </span>
      {detail && /^https:\/\//i.test(source) ? (
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
        >
          Open media
        </a>
      ) : (
        <span>{kind === "audio" ? "Audio" : "Media"}</span>
      )}
    </div>
  );
}
