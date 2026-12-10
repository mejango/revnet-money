"use client";

import { Button } from "@/components/ui/button";
import { useState, type ComponentProps } from "react";
import type { EditMetadataDialog } from "./EditMetadataDialog";

const loadEditor = () => import("./EditMetadataDialog").then((module) => module.EditMetadataDialog);

type Props = Omit<ComponentProps<typeof EditMetadataDialog>, "initiallyOpen">;

export function EditMetadataTrigger({ projects, triggerVariant = "outline" }: Props) {
  const [Editor, setEditor] = useState<typeof EditMetadataDialog>();
  const [status, setStatus] = useState<"ready" | "loading" | "failed">("ready");
  if (Editor) return <Editor projects={projects} triggerVariant={triggerVariant} initiallyOpen />;
  return (
    <>
      <Button
        variant={triggerVariant}
        size="sm"
        disabled={status === "loading"}
        onClick={async () => {
          setStatus("loading");
          try {
            const editor = await loadEditor();
            setEditor(() => editor);
          } catch {
            setStatus("failed");
          }
        }}
      >
        {status === "loading" ? "Opening editor…" : "Edit metadata"}
      </Button>
      {status === "failed" && <p role="alert">The editor could not load. Try again.</p>}
    </>
  );
}
