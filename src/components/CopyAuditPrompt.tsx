"use client";

import { useEffect, useState } from "react";

/** Copies the project's audit prompt; styled like a section's "See all" link. */
export function CopyAuditPrompt({ prompt }: { prompt: string }) {
  const [label, setLabel] = useState("Copy audit prompt");

  useEffect(() => {
    if (label === "Copy audit prompt") return;
    const timer = setTimeout(() => setLabel("Copy audit prompt"), 2000);
    return () => clearTimeout(timer);
  }, [label]);

  return (
    <button
      type="button"
      className="min-h-11 shrink-0 whitespace-nowrap text-sm underline underline-offset-2"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(prompt);
          setLabel("Copied");
        } catch {
          setLabel("Couldn’t copy");
        }
      }}
    >
      <span aria-live="polite">{label}</span>
    </button>
  );
}
