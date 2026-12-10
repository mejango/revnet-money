"use client";

import { RichPreview } from "@/app/[slug]/about/components/RichPreview";
import { pinFile } from "@/components/IpfsFileUploader";
import { getFormValue, useFormContext } from "@/lib/forms";
import { ipfsUri } from "@/lib/ipfs";
import { applyMarkdown, type MarkdownTool } from "@/lib/markdown-edit";
import { useCallback, useState } from "react";
import { FieldGroup } from "./Fields";

const TOOLS: [MarkdownTool, string, string, string][] = [
  ["bold", "Bold", "B", "font-bold"],
  ["italic", "Italic", "I", "italic"],
  ["code", "Code", "</>", "font-mono"],
  ["heading", "Heading", "H", "font-semibold"],
  ["link", "Link", "Link", ""],
  ["list", "List", "List", ""],
];
const CHIP =
  "border-2 border-melon-300 px-2 py-0.5 text-sm hover:border-melon-400 disabled:opacity-50";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

type EditorElement = HTMLInputElement | HTMLTextAreaElement;

/**
 * A markdown textarea FieldGroup. Image files dropped or pasted into it are
 * pinned through the app's IPFS route and inserted at the cursor as markdown
 * image links in the stored `ipfs://` format. Formatting buttons write markdown
 * at the selection, and Preview shows it as the revnet's page will.
 */
export function MarkdownFieldGroup({ groupClassName, ...props }: Parameters<typeof FieldGroup>[0]) {
  const { setFieldValue, values } = useFormContext();
  const [preview, setPreview] = useState(false);
  const [uploadCount, setUploadCount] = useState(0);
  const [uploadFailed, setUploadFailed] = useState(false);
  const name = props.name;
  const value = String(getFormValue(values, name) ?? "");

  const apply = (tool: MarkdownTool) => {
    const element = document.getElementById(String(props.id)) as HTMLTextAreaElement | null;
    if (!element) return;
    const edit = applyMarkdown(value, element.selectionStart, element.selectionEnd, tool);
    // Writing a new value scrolls a long textarea to its end; keep the writer where they were.
    const scrollTop = element.scrollTop;
    setFieldValue(name, edit.value);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(edit.start, edit.end);
      element.scrollTop = scrollTop;
    });
  };

  const insertImages = useCallback(
    async (element: EditorElement, files: File[]) => {
      setUploadFailed(false);
      for (const file of files) {
        setUploadCount((count) => count + 1);
        try {
          const { Hash } = await pinFile(file);
          const alt =
            file.name
              .replace(/\.[^.]+$/u, "")
              .replace(/[[\]()\\]/gu, "")
              .trim() || "image";
          const snippet = `![${alt}](${ipfsUri(Hash)})`;
          const value = element.value;
          const start = element.selectionStart ?? value.length;
          const end = element.selectionEnd ?? start;
          setFieldValue(name, `${value.slice(0, start)}${snippet}${value.slice(end)}`);
          const caret = start + snippet.length;
          requestAnimationFrame(() => element.setSelectionRange(caret, caret));
        } catch {
          setUploadFailed(true);
        } finally {
          setUploadCount((count) => count - 1);
        }
      }
    },
    [name, setFieldValue],
  );

  const onDragOver = useCallback((event: React.DragEvent<EditorElement>) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent<EditorElement>) => {
      const images = Array.from(event.dataTransfer.files).filter((file) =>
        IMAGE_TYPES.has(file.type),
      );
      if (event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      void insertImages(event.currentTarget, images);
    },
    [insertImages],
  );

  const onPaste = useCallback(
    (event: React.ClipboardEvent<EditorElement>) => {
      const images = Array.from(event.clipboardData.files).filter((file) =>
        IMAGE_TYPES.has(file.type),
      );
      if (images.length === 0) return;
      event.preventDefault();
      void insertImages(event.currentTarget, images);
    },
    [insertImages],
  );

  return (
    <div className={groupClassName}>
      <FieldGroup
        {...props}
        description={
          <>
            {props.description}
            <span className="mt-2 flex flex-wrap gap-1.5">
              {(["Write", "Preview"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={preview === (mode === "Preview")}
                  onClick={() => setPreview(mode === "Preview")}
                  className={`${CHIP} ${preview === (mode === "Preview") ? "bg-melon-100" : ""}`}
                >
                  {mode}
                </button>
              ))}
              {preview ? null : (
                <span className="ml-auto flex flex-wrap gap-1.5">
                  {TOOLS.map(([tool, label, text, style]) => (
                    <button
                      key={tool}
                      type="button"
                      aria-label={label}
                      title={label}
                      disabled={props.disabled}
                      onClick={() => apply(tool)}
                      className={`${CHIP} min-w-[2rem] ${style}`}
                    >
                      {text}
                    </button>
                  ))}
                </span>
              )}
            </span>
          </>
        }
        className={preview ? "hidden" : undefined}
        component="textarea"
        onDragOver={onDragOver}
        onDrop={onDrop}
        onPaste={onPaste}
      />
      {preview ? (
        <div className="min-h-[5rem] border-2 border-melon-300 bg-melon-25 px-3 py-1.5 text-md">
          {value.trim() ? <RichPreview source={value} /> : "Nothing to preview."}
        </div>
      ) : null}
      {uploadCount > 0 && <p className="mt-1 text-sm text-zinc-500">Uploading image...</p>}
      {uploadFailed && <p className="mt-1 text-sm text-red-500">Image upload failed, try again.</p>}
    </div>
  );
}
