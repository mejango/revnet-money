"use client";

import { WalletIcon } from "@/components/BrandMarks";
import { ViewAsForm } from "@/components/ViewAsForm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { offerableWallets } from "@/lib/wallet-list";
import {
  inAppBrowser,
  mobileWalletLinks,
  systemBrowserUrl,
  walletConnectLinks,
  walletDappUrl,
} from "@/lib/walletLinks";
import { useMobileWallet } from "@bananapus/nana-sdk-core/review/react";
import { useEffect, useMemo, useState } from "react";
import { useConnect, useConnectors } from "wagmi";

/**
 * Every way in: the wallets this browser announces, WalletConnect for one on
 * another device, and a handoff into a wallet app's own browser on a phone.
 */
export default function SignInSheet({ onClose }: { onClose: () => void }) {
  const allConnectors = useConnectors();
  const { connectAsync } = useConnect();
  const mobileWallet = useMobileWallet();
  const connectors = useMemo(() => offerableWallets(allConnectors), [allConnectors]);
  const [error, setError] = useState<string | null>(null);
  const [viewAsOpen, setViewAsOpen] = useState(false);
  const [pairingQr, setPairingQr] = useState<string | null>(null);
  const [pairingUri, setPairingUri] = useState<string | null>(null);
  // Phones get one link per wallet; a QR on the same screen can't be scanned.
  const phone = mobileWallet !== "not-mobile";
  const [inApp] = useState(() =>
    typeof navigator === "undefined" ? null : inAppBrowser(navigator.userAgent),
  );

  // WalletConnect runs with its own modal suppressed, so the pairing URI
  // arrives as a connector message and this sheet is what shows it.
  useEffect(() => {
    const wc = connectors.find((connector) => connector.id === "walletConnect");
    if (!wc) return;
    let live = true;
    const onMessage = ({ type, data }: { type: string; data?: unknown }) => {
      if (type !== "display_uri" || typeof data !== "string") return;
      setPairingUri(data);
      void import("qrcode")
        .then((qr) => qr.toDataURL(data, { margin: 1, width: 320, errorCorrectionLevel: "M" }))
        .then((url) => {
          if (live) setPairingQr(url);
        })
        .catch(() => {
          // The link below still works without it.
        });
    };
    wc.emitter.on("message", onMessage);
    return () => {
      live = false;
      wc.emitter.off("message", onMessage);
    };
  }, [connectors]);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Sign in</DialogTitle>
        </DialogHeader>

        {inApp ? <InAppNotice app={inApp} /> : null}

        {pairingUri && phone ? (
          <div className="border border-zinc-200 bg-white p-3">
            <p className="text-xs text-zinc-600">Open in your wallet app:</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {walletConnectLinks(pairingUri).map((link) => (
                <a
                  key={link.name}
                  href={link.url}
                  className="flex h-10 items-center border border-melon-300 bg-melon-25 px-3 text-xs text-zinc-900 no-underline hover:bg-melon-100"
                >
                  {link.name}
                </a>
              ))}
            </div>
          </div>
        ) : pairingUri ? (
          <div className="border border-zinc-200 bg-white p-3 text-center">
            <p className="text-xs text-zinc-600">
              Scan with your wallet app, or open it on this device.
            </p>
            {pairingQr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={pairingQr}
                alt="WalletConnect pairing QR code"
                className="mx-auto mt-2 h-40 w-40"
              />
            ) : null}
            <a
              href={pairingUri}
              className="mt-2 flex h-10 items-center justify-center bg-melon-500 text-sm font-medium text-melon-950 no-underline hover:bg-melon-600"
            >
              Open in wallet app
            </a>
          </div>
        ) : null}

        {/* The list's height is reserved: EIP-6963 wallets announce themselves
            over the first few hundred milliseconds. */}
        <div className="flex min-h-11 flex-col gap-1.5">
          {connectors.map((connector) => (
            <Button
              key={connector.id}
              type="button"
              variant="secondary"
              className="h-11 w-full justify-start gap-3 px-4"
              onClick={() => {
                setError(null);
                connectAsync({ connector })
                  .then(onClose)
                  .catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  );
              }}
            >
              <WalletIcon id={connector.id} icon={connector.icon} className="h-5 w-5 shrink-0" />
              {connector.name}
            </Button>
          ))}
        </div>

        {/* A phone browser with no injected wallet can still get there, but
            only by reopening the page inside the wallet's own browser. */}
        {mobileWallet === "handoff" && typeof window !== "undefined" ? (
          <div>
            <p className="mb-2 text-xs text-zinc-500">Open in a wallet app</p>
            <div className="flex flex-wrap gap-1.5">
              {mobileWalletLinks(window.location.href).map((link) => (
                <a
                  key={link.name}
                  href={link.url}
                  className="flex h-10 items-center border border-melon-300 bg-melon-25 px-3 text-xs text-zinc-900 no-underline hover:bg-melon-100"
                >
                  {link.name}
                </a>
              ))}
              {typeof navigator.share === "function" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="h-10 px-3 text-xs"
                  onClick={() => {
                    void navigator
                      .share({ title: document.title, url: walletDappUrl(window.location.href) })
                      .catch((cause) => {
                        if (cause instanceof Error && cause.name === "AbortError") return;
                        console.error("Wallet handoff share failed:", cause);
                      });
                  }}
                >
                  Other…
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {error ? <p className="text-xs text-red-600">{error}</p> : null}

        {/* Looking without signing in. Folded away by default: it answers a
            different question from the ways in above. */}
        <div className="border-t border-zinc-200 pt-3">
          <button
            type="button"
            onClick={() => setViewAsOpen((open) => !open)}
            aria-expanded={viewAsOpen}
            className="text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-900"
          >
            View as…
          </button>
          {viewAsOpen ? (
            <>
              <p className="mt-1.5 text-xs text-zinc-500">
                You can browse the site as if you were a different account.
              </p>
              <ViewAsForm onDone={onClose} />
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Built-in app browsers block wallet links and pop-ups: send people to their
 * own browser, where every way in works.
 */
function InAppNotice({ app }: { app: string }) {
  const [copied, setCopied] = useState(false);
  const href = typeof window === "undefined" ? "" : window.location.href;
  const open =
    typeof navigator === "undefined" ? null : systemBrowserUrl(href, navigator.userAgent);
  return (
    <div className="border border-zinc-200 bg-zinc-50 p-3">
      <p className="text-xs text-zinc-600">
        You&apos;re in {app}&apos;s browser. Wallets connect more reliably in Safari or Chrome.
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {open ? (
          <a
            href={open}
            className="flex h-10 items-center bg-melon-500 px-3 text-xs font-medium text-melon-950 no-underline hover:bg-melon-600"
          >
            Open in browser
          </a>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          className="h-10 px-3 text-xs"
          onClick={() => {
            void navigator.clipboard?.writeText(href).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
    </div>
  );
}
