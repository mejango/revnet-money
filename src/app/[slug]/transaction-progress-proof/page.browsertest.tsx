"use client";

import { SelectedSuckerProvider } from "@/app/[slug]/components/PayCard/SelectedSuckerContext";
import {
  V6PayConfirmDialog,
  type PreparedV6Pay,
} from "@/app/[slug]/components/v6/pay/V6PayConfirmDialog";
import { DEFAULT_FORM_DATA } from "@/app/create/constants";
import { DeploySection } from "@/app/create/form/DeploySection";
import { ReviewOpenContext } from "@/components/ui/reviewOpen";
import type { RelayrSigningProgress } from "@/hooks/useReviewedRelayr";
import { FormProvider } from "@/lib/forms";
import type { JBChainId } from "@/lib/nana/types";
import { useState } from "react";
import { zeroAddress, type Address, type Hex } from "viem";
import { createConfig, http, WagmiProvider } from "wagmi";
import { connect } from "wagmi/actions";
import { mainnet } from "wagmi/chains";
import { mock } from "wagmi/connectors/mock";

const destinations: JBChainId[] = [1, 10, 8453, 42161];
const hash = `0x${"ab".repeat(32)}` as Hex;

// This browser-only connector never opens a real wallet or submits anything.
const account = `0x${"42".repeat(20)}` as Address;
const wallet = createConfig({
  chains: [mainnet],
  connectors: [mock({ accounts: [account] })],
  transports: { [mainnet.id]: http("/api/rpc/1") },
  storage: null,
  ssr: true,
});

const prepared: PreparedV6Pay = {
  identity: "browser-pay",
  account,
  projectNotice: "",
  mode: "pay",
  chainId: 1,
  token: { token: zeroAddress, decimals: 18, symbol: "ETH", currency: 1, viaRouter: false },
  amount: 10n ** 18n,
  memo: "",
  terminal: zeroAddress,
  expectedTokens: 100n * 10n ** 18n,
  reservedTokens: 0n,
  minReturned: 0n,
  minimumBasis: null,
  quoteFailed: false,
  needsApproval: false,
  tokenApprovalComplete: false,
  tokenApproval: null,
  authorization: null,
  cartRows: [],
  request: { address: zeroAddress, abi: [], functionName: "pay", args: [], value: 10n ** 18n },
  calldata: "0x",
};

export default function TransactionProgressProof() {
  const [connected, setConnected] = useState(false);
  const [open, setOpen] = useState(false);
  const [inspected, setInspected] = useState(false);
  const [signing, setSigning] = useState<RelayrSigningProgress>();

  return (
    <WagmiProvider config={wallet} reconnectOnMount={false}>
      <ReviewOpenContext.Provider value={null}>
        <SelectedSuckerProvider>
          <button onClick={() => setOpen(true)}>Track submitted payment</button>
          <button onClick={() => setInspected(true)}>Inspect activity</button>
          {inspected && <p>Activity opened</p>}
          <V6PayConfirmDialog
            open={open}
            onOpenChange={setOpen}
            phase="pending"
            mode="pay"
            error={null}
            prepared={prepared}
            projectTokenSymbol="REV"
            txHash={hash}
            onConfirm={() => {
              throw new Error("A pending payment attempted another send");
            }}
            onDone={() => {}}
          />
        </SelectedSuckerProvider>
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
              await connect(wallet, { connector: wallet.connectors[0]! });
              setConnected(true);
            }}
          >
            Connect fixture wallet
          </button>
        )}
      </ReviewOpenContext.Provider>
    </WagmiProvider>
  );
}
