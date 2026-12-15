"use client";

import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/useCopy";

export function CopyButton({ value }: { value: string }) {
  const { state, copy } = useCopy();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-6 px-2 text-[11px]"
      onClick={() => copy(value)}
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy" : "Copy"}
    </Button>
  );
}
