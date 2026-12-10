"use client";

import { SelectedSuckerProvider } from "@/app/[slug]/components/PayCard/SelectedSuckerContext";
import {
  V6PayConfirmDialog,
  type PreparedV6Pay,
} from "@/app/[slug]/components/v6/pay/V6PayConfirmDialog";
import { ReviewOpenContext } from "@/components/ui/reviewOpen";
import { useState } from "react";
import { zeroAddress, type Address, type Hex } from "viem";
const hash = `0x${"ab".repeat(32)}` as Hex;

const account = `0x${"42".repeat(20)}` as Address;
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
  const [open, setOpen] = useState(false);
  const [inspected, setInspected] = useState(false);

  return (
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
    </ReviewOpenContext.Provider>
  );
}
