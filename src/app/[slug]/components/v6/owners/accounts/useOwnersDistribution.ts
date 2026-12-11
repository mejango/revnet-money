"use client";

import { useCompleteParticipants } from "@/hooks/useCompleteBendystrawLists";
import { useTotalOutstandingTokens } from "@/hooks/useTotalOutstandingTokens";
import { ProjectOperation, useBendystrawQuery } from "@/lib/bendystraw";
import { useJBChainId, useJBContractContext, useJBTokenContext } from "@/lib/nana/project";
import { prettyNumber } from "@/lib/number";
import { formatTokenSymbol } from "@/lib/utils";
import { formatUnits } from "@bananapus/nana-sdk-core";
import { aggregateParticipants } from "./participantsAggregate";

/** Every holder across the sucker group, aggregated per account, with the token and its total. */
export function useOwnersDistribution() {
  const chainId = useJBChainId();
  const { projectId } = useJBContractContext();
  const { token } = useJBTokenContext();
  const totalOutstandingTokens = useTotalOutstandingTokens();

  const project = useBendystrawQuery(ProjectOperation, {
    projectId: Number(projectId),
    chainId: Number(chainId),
    version: 6,
  });
  const suckerGroupId = project.data?.project?.suckerGroupId;

  const participantsQuery = useCompleteParticipants(
    {
      suckerGroupId,
      balance_gt: "0",
    },
    Number(chainId),
    !!suckerGroupId,
  );

  const participants = aggregateParticipants(participantsQuery.data);
  const totalLabel = token?.data
    ? `${prettyNumber(
        formatUnits(totalOutstandingTokens, token.data.decimals, { fractionDigits: 1 }),
      )} ${formatTokenSymbol(token.data.symbol)}`
    : null;

  return {
    token,
    totalOutstandingTokens,
    participants,
    totalLabel,
    isError: participantsQuery.isError,
    isLoading: project.isLoading || participantsQuery.isLoading,
  };
}
