"use client";
import type { RelayrPostBundleResponse } from "@/lib/nana/types";
import { PayAndDeploy } from "../buttons/PayAndDeploy";
import type { QuotedStageStart } from "../helpers/staleQuote";
import { useCreateForm } from "./useCreateForm";

interface Props {
  relayrResponse: RelayrPostBundleResponse;
  reset: () => void;
  quotedStageStart?: QuotedStageStart;
  rebuildStaleQuote?: (stale: RelayrPostBundleResponse) => Promise<RelayrPostBundleResponse>;
}

export function QuoteResponse(props: Props) {
  const { relayrResponse, reset, quotedStageStart, rebuildStaleQuote } = props;
  const { revnetTokenSymbol } = useCreateForm();

  return (
    <div className="flex flex-col items-start md:col-span-2 md:col-start-2">
      <div className="mt-4">
        <PayAndDeploy
          relayrResponse={relayrResponse}
          revnetTokenSymbol={revnetTokenSymbol}
          key={relayrResponse.bundle_uuid}
          reset={reset}
          quotedStageStart={quotedStageStart}
          rebuildStaleQuote={rebuildStaleQuote}
        />
      </div>
    </div>
  );
}
