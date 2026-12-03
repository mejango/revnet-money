"use client";

import { TransactionReviewProvider } from "@/components/TransactionReviewProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { retryUnlessRateLimited } from "@/lib/bendystraw/retry";
import { IS_DETERMINISTIC_BROWSER } from "@/lib/browserEnvironment";
import { installQueryPersistence } from "@/lib/query-persist";
import { watchSafeWalletPeer } from "@/lib/safe-connector";
import { transactionActivitySnapshot, useTransactionActivities } from "@/lib/transaction-activity";
import { wagmiConfig } from "@/lib/wagmiConfig";
import { SignInContext } from "@/providers/SignInContext";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { WagmiProvider } from "wagmi";

const SignInSheet = React.lazy(() => import("@/providers/SignInSheet"));
const HeldRowFollowers = React.lazy(() =>
  import("@/components/HeldRowFollowers").then((module) => ({ default: module.HeldRowFollowers })),
);

function createQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        retry: retryUnlessRateLimited,
        refetchOnWindowFocus: false,
      },
    },
  });
  return client;
}

export function AppSpecificProviders({ children }: { children: React.ReactNode }) {
  // Per render tree, never module scope: on the server one shared client would
  // hand one visitor's fetched data to the next request.
  const [queryClient] = React.useState(createQueryClient);

  // Let the document load before restoring last session's display values. Each
  // consumer still needs its own hydration snapshot: streamed Suspense children
  // can hydrate after window load, and the server did not render these values.
  React.useEffect(() => {
    let teardown: (() => void) | undefined;
    const restore = () => {
      teardown = installQueryPersistence(queryClient);
    };
    if (document.readyState === "complete") restore();
    else window.addEventListener("load", restore, { once: true });
    return () => {
      window.removeEventListener("load", restore);
      teardown?.();
    };
  }, [queryClient]);

  // Safe{Wallet} over WalletConnect is a Safe, and only its live session says so.
  React.useEffect(() => watchSafeWalletPeer(wagmiConfig), []);

  // Every page load follows the paid Relayr bundles and Safe proposals the
  // transaction journal still has in flight (HeldRowFollowers follows held proposals).
  // The journal is empty for most visitors, so the write machinery loads only for one
  // that has rows.
  React.useEffect(() => {
    if (transactionActivitySnapshot().length === 0) return;
    void import("@/hooks/useReviewedRelayr").then((module) => module.resumePendingRelayrBundles());
    void import("@/lib/held-rows").then((module) => module.resumeSafeProposalTracking(wagmiConfig));
  }, []);
  const journaled = useTransactionActivities().length > 0;

  const [signInOpen, setSignInOpen] = React.useState(false);
  const requestSignIn = React.useCallback(() => {
    if (!IS_DETERMINISTIC_BROWSER) setSignInOpen(true);
  }, []);
  const closeSignIn = React.useCallback(() => setSignInOpen(false), []);

  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount>
      <QueryClientProvider client={queryClient}>
        <SignInContext.Provider value={requestSignIn}>
          <TooltipProvider delayDuration={200} skipDelayDuration={100}>
            <TransactionReviewProvider>{children}</TransactionReviewProvider>
          </TooltipProvider>
          {journaled ? (
            <React.Suspense fallback={null}>
              <HeldRowFollowers />
            </React.Suspense>
          ) : null}
          {signInOpen ? (
            <React.Suspense fallback={null}>
              <SignInSheet onClose={closeSignIn} />
            </React.Suspense>
          ) : null}
        </SignInContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
