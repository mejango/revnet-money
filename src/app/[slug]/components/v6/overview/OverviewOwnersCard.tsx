"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { decodeProjectRouteSlug } from "@/lib/slug";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ParticipantsPieChart } from "../../../owners/components/ParticipantsPieChart";
import { useProjectNavigation } from "../../../ProjectRouteContext";
import { useOwnersDistribution } from "../owners/accounts/useOwnersDistribution";

/** The owners chart from the Owners tab, with a link there. Hidden when there is nothing to show. */
export function OverviewOwnersCard() {
  const { token, totalOutstandingTokens, participants, totalLabel, isError, isLoading } =
    useOwnersDistribution();
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const navigate = useProjectNavigation();
  if (isError || (!isLoading && participants.length === 0)) return null;
  const ownersHref = `/${decodeProjectRouteSlug(slug) ?? slug}/owners`;

  return (
    <section aria-label="Owners">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-base font-semibold text-zinc-700">Owners</h3>
        <Link
          href={ownersHref}
          prefetch={false}
          onNavigate={(event) => {
            event.preventDefault();
            navigate(() => router.push(ownersHref, { scroll: false }), ownersHref);
          }}
          className="text-sm underline underline-offset-2"
        >
          View token info
        </Link>
      </div>
      {isLoading ? (
        <Skeleton className="mx-auto aspect-square w-full max-w-[220px] rounded-full" />
      ) : (
        <>
          <ParticipantsPieChart
            participants={participants}
            totalSupply={totalOutstandingTokens}
            token={token?.data}
            showOwnerCount
          />
          {totalLabel ? (
            <p className="-mt-4 text-center text-sm text-melon-700">Total: {totalLabel}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
