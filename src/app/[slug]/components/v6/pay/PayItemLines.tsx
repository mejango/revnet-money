import { ImageWithFallback } from "@/components/IpfsImage";

/** A review row's `lines`, each beside its item's artwork. The SDK carries the extra field to the review untouched; it is display only. */
export type ItemArtRow = { lineImages?: readonly (string | null)[] };

/** Bought items, one per line beside its artwork, under the value they come with. */
export function PayItemLines({
  lines,
  images,
}: {
  lines: readonly string[];
  images: readonly (string | null | undefined)[];
}) {
  return (
    <span className="mt-1.5 flex flex-col gap-1.5 font-normal">
      {lines.map((line, index) => (
        <span key={index} className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-zinc-200 bg-white"
          >
            <ImageWithFallback
              src={images[index] ?? undefined}
              alt=""
              className="size-full object-contain"
              fallback={null}
            />
          </span>
          <span className="min-w-0 wrap-anywhere">{line}</span>
        </span>
      ))}
    </span>
  );
}
