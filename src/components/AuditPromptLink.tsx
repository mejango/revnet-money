"use client";

import { useCopy } from "@/hooks/useCopy";
import { REVNET_AUDIT_PROMPT } from "@/lib/audit-prompt";

export function AuditPromptLink({ className }: { className?: string }) {
  const { state, copy } = useCopy();

  return (
    <p className={className}>
      100% open source,{" "}
      <button
        type="button"
        // The 44px tap target comes from padding cancelled by negative margins,
        // so a wrapped link keeps the paragraph's own line spacing.
        className="-my-3 inline-block py-3 underline underline-offset-2 hover:text-zinc-900"
        onClick={() => copy(REVNET_AUDIT_PROMPT)}
      >
        {state === "copied"
          ? "AI prompt copied to clipboard"
          : state === "failed"
            ? "Couldn’t copy"
            : "audit or create with your AI"}
      </button>
      .
    </p>
  );
}
