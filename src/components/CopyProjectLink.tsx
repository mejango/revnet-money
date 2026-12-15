"use client";

import { LinkIcon } from "@/components/ui/icons";
import { useCopy } from "@/hooks/useCopy";

/** The project header's share link: a full-size tap area around a small icon, which briefly says whether the copy worked. */
export function CopyProjectLink({ path }: { path: string }) {
  const { state, copy } = useCopy();
  return (
    <button
      type="button"
      aria-label={state === "idle" ? "Share" : undefined}
      title="Share"
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap text-xs text-teal-700 hover:text-teal-900 active:opacity-50"
      onClick={() => copy(`${window.location.origin}${path}`)}
    >
      <span aria-live="polite">
        {state === "copied" ? (
          "Copied"
        ) : state === "failed" ? (
          "Couldn’t copy"
        ) : (
          <LinkIcon className="size-4" />
        )}
      </span>
    </button>
  );
}
