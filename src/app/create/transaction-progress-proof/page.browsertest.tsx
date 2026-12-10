"use client";

import { DEFAULT_FORM_DATA } from "@/app/create/constants";
import { DeploySection } from "@/app/create/form/DeploySection";
import { ReviewOpenContext } from "@/components/ui/reviewOpen";
import type { RelayrSigningProgress } from "@/hooks/useReviewedRelayr";
import { FormProvider } from "@/lib/forms";
import type { JBChainId } from "@/lib/nana/types";
import { useState } from "react";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { connect } from "wagmi/actions";
import { mock } from "wagmi/connectors/mock";

const destinations: JBChainId[] = [1, 10, 8453, 42161];

// This browser-only connector never opens a real wallet or submits anything.
const account = `0x${"42".repeat(20)}` as Address;
export default function CreateProgressProof() {
  const wallet = useConfig();
  const [connected, setConnected] = useState(false);
  const [inspected, setInspected] = useState(false);
  const [signing, setSigning] = useState<RelayrSigningProgress>();

  return (
    <ReviewOpenContext.Provider value={null}>
      <button onClick={() => setInspected(true)}>Inspect activity</button>
      {inspected && <p>Activity opened</p>}
      {connected ? (
        <FormProvider
          initialValues={{ ...DEFAULT_FORM_DATA, name: "Browser revnet", chainIds: destinations }}
          onSubmit={async () => {
            for (const [index, chainId] of destinations.entries()) {
              const step = { index, chainId, total: destinations.length };
              setSigning({ ...step, phase: "signing" });
              await new Promise<void>((resolve) =>
                window.addEventListener("proof-wallet-signature", () => resolve(), {
                  once: true,
                }),
              );
              setSigning({ ...step, phase: "signed" });
            }
          }}
        >
          <DeploySection signing={signing} />
        </FormProvider>
      ) : (
        <button
          onClick={async () => {
            await connect(wallet, { connector: mock({ accounts: [account] }) });
            setConnected(true);
          }}
        >
          Connect fixture wallet
        </button>
      )}
    </ReviewOpenContext.Provider>
  );
}
