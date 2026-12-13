"use client";

import { ImageWithFallback } from "@/components/IpfsImage";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { farcasterComposeUrl } from "@/lib/farcaster-compose";
import { type ReactNode, useState } from "react";

type ShareContent =
  | { kind: "item"; title: string; detail: string; image?: string; fallback: string }
  | { kind: "payment"; items: ReactNode }
  /** The card link previews get, with its title in its place when the card cannot load. */
  | { kind: "card"; src: string; title: string };

export function ShareSheet({
  heading,
  content,
  path,
  text,
  onClose,
}: {
  heading: string;
  content: ShareContent;
  path: string;
  text: string;
  onClose: () => void;
}) {
  const url = new URL(path, window.location.origin);
  const copyValue = content.kind === "payment" ? `${text}\n${url.href}` : url.href;
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const [more, setMore] = useState(false);
  const [cardFailed, setCardFailed] = useState(false);

  const post = new URL("https://twitter.com/intent/tweet");
  post.searchParams.set("text", text);
  post.searchParams.set("url", url.href);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg gap-4">
        <DialogTitle className="pr-6 text-xl">{heading}</DialogTitle>
        {content.kind === "payment" ? (
          <>
            <p className="whitespace-pre-wrap wrap-anywhere text-left text-base text-zinc-900">
              {text}
            </p>
            {content.items}
          </>
        ) : content.kind === "card" ? (
          cardFailed ? (
            <p className="border border-melon-200 bg-melon-25 p-5 text-xl font-bold wrap-anywhere text-melon-950">
              {content.title}
            </p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- the 1200 by 630 card social platforms get
            <img
              src={content.src}
              width={1200}
              height={630}
              alt={content.title}
              onError={() => setCardFailed(true)}
              className="aspect-[1200/630] w-full border border-melon-200 bg-melon-25"
            />
          )
        ) : (
          <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center gap-5 border border-melon-200 bg-melon-25 p-5 text-melon-950 sm:gap-7 sm:p-7">
            <div className="min-w-0">
              <div className="flex aspect-square items-center justify-center overflow-hidden bg-melon-100 text-2xl font-medium">
                <ImageWithFallback
                  alt=""
                  src={content.image}
                  fallback={content.fallback}
                  className="h-full w-full object-contain"
                />
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="Revnet" src="/assets/img/revnet-hero.svg" className="mt-4 h-4 max-w-full" />
            </div>
            <div className="min-w-0">
              <p className="line-clamp-4 wrap-anywhere text-xl font-bold leading-tight sm:text-3xl">
                {content.title}
              </p>
              <p className="mt-2 line-clamp-5 wrap-anywhere text-sm leading-snug text-melon-800">
                {content.detail}
              </p>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(copyValue);
                setCopied(true);
              } catch {
                setManual(true);
              }
            }}
          >
            {copied ? "Copied" : content.kind === "payment" ? "Copy post" : "Copy link"}
          </Button>
          <Button asChild variant="outline">
            <a href={post.href} target="_blank" rel="noopener noreferrer">
              Post on X
            </a>
          </Button>
          <Button
            variant="outline"
            aria-expanded={more}
            onClick={async () => {
              if (typeof navigator.share === "function") {
                try {
                  await navigator.share({ text, url: url.href });
                  return;
                } catch (error) {
                  if (error instanceof DOMException && error.name === "AbortError") return;
                }
              }
              setMore(!more);
            }}
          >
            More options
          </Button>
        </div>
        {more ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button asChild variant="ghost">
              <a
                href={farcasterComposeUrl(text, url.href)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Farcaster
              </a>
            </Button>
            <Button asChild variant="ghost">
              <a href={`mailto:?body=${encodeURIComponent(text + "\n" + url.href)}`}>Email</a>
            </Button>
          </div>
        ) : null}
        {manual ? (
          <input
            aria-label="Text to copy"
            readOnly
            value={copyValue}
            onFocus={(event) => event.target.select()}
            className="w-full border p-2 text-sm"
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
