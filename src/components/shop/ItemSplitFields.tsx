"use client";

import { chainDisplayName } from "@/app/constants";
import { ChainLogo } from "@/components/ChainLogo";
import type { DraftSplit } from "@/components/shop/itemDraft";
import { Input } from "@/components/ui/input";
import { type JBChainId } from "@bananapus/nana-sdk-core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

const projectIdOf = (value: string) => Number(value.trim().replace("#", ""));

/** The name of the project a row pays on each chain, so a wrong id is seen before launch. */
function ProjectNames({ split, chains }: { split: DraftSplit; chains: JBChainId[] }) {
  const refs = chains
    .map((chain) => ({
      chain,
      id: projectIdOf(split.perChain?.[chain]?.trim() || split.projectId || ""),
    }))
    .filter((ref) => Number.isSafeInteger(ref.id) && ref.id > 0);
  const names = useQuery({
    queryKey: ["shop-split-project-names", refs],
    enabled: refs.length > 0,
    staleTime: 5 * 60_000,
    queryFn: () =>
      Promise.all(
        refs.map(async (ref) => {
          const response = await fetch(
            `/api/project-name?chainId=${ref.chain}&projectId=${ref.id}&kind=project`,
            { signal: AbortSignal.timeout(10_000) },
          );
          const json = (await response.json()) as { found?: boolean; name?: string | null };
          return json.found ? json.name || `Project #${ref.id}` : null;
        }),
      ),
  });
  if (refs.length === 0 || !names.data) return null;
  return (
    <p className="text-xs text-zinc-500">
      {refs.map((ref, index) => (
        <span key={ref.chain} className="mr-3 inline-block">
          {chains.length > 1 ? `${chainDisplayName(ref.chain)}: ` : ""}
          {names.data[index] ?? <span className="text-red-600">no project #{ref.id}</span>}
        </span>
      ))}
    </p>
  );
}

function SplitRow({
  split,
  index,
  chains,
  disabled,
  onChange,
  onRemove,
}: {
  split: DraftSplit;
  index: number;
  chains: JBChainId[];
  disabled: boolean;
  onChange: (patch: Partial<DraftSplit>) => void;
  onRemove: () => void;
}) {
  const project = split.kind === "project";
  const overridden = Object.values(split.perChain ?? {}).some((value) => value.trim());
  const [perChainOpen, setPerChainOpen] = useState(overridden);
  const recipient = project ? "project ID" : "beneficiary";

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[5.5rem_auto_minmax(0,1fr)_auto] gap-2">
        <Input
          aria-label={`Split ${index + 1} percent`}
          value={split.percent}
          onChange={(e) => onChange({ percent: e.target.value })}
          placeholder="%"
          inputMode="decimal"
          disabled={disabled}
          className="h-10 bg-white"
        />
        <select
          aria-label={`Split ${index + 1} recipient type`}
          value={project ? "project" : "address"}
          onChange={(e) =>
            // The two kinds read `beneficiary` and `perChain` differently, so neither carries over.
            onChange({
              kind: e.target.value as DraftSplit["kind"],
              beneficiary: "",
              projectId: "",
              perChain: {},
            })
          }
          disabled={disabled}
          className="h-10 border border-zinc-300 bg-white pl-3 pr-9 text-sm"
        >
          <option value="address">Wallet</option>
          <option value="project">Project</option>
        </select>
        {project ? (
          <Input
            aria-label={`Split ${index + 1} project ID`}
            value={split.projectId ?? ""}
            onChange={(e) => onChange({ projectId: e.target.value })}
            placeholder="Project ID"
            inputMode="numeric"
            disabled={disabled}
            className="h-10 bg-white"
          />
        ) : (
          <Input
            aria-label={`Split ${index + 1} beneficiary`}
            value={split.beneficiary}
            onChange={(e) => onChange({ beneficiary: e.target.value })}
            placeholder="0x… beneficiary"
            disabled={disabled}
            className="h-10 bg-white font-mono text-xs"
          />
        )}
        <button
          type="button"
          aria-label={`Remove split ${index + 1}`}
          onClick={onRemove}
          disabled={disabled}
          className="px-2 text-zinc-500 hover:text-zinc-900"
        >
          ×
        </button>
      </div>
      {project ? (
        <Input
          aria-label={`Split ${index + 1} token beneficiary`}
          value={split.beneficiary}
          onChange={(e) => onChange({ beneficiary: e.target.value })}
          placeholder="0x… receives that project's tokens"
          disabled={disabled}
          className="h-10 bg-white font-mono text-xs"
        />
      ) : null}
      {chains.length > 1 ? (
        <>
          <button
            type="button"
            onClick={() => {
              if (perChainOpen) onChange({ perChain: {} });
              setPerChainOpen(!perChainOpen);
            }}
            disabled={disabled}
            aria-expanded={perChainOpen}
            className="text-xs font-medium text-blue-600 hover:text-blue-800"
          >
            {perChainOpen ? "Same on every chain" : "Set per chain"}
          </button>
          {perChainOpen
            ? chains.map((chain) => (
                <div key={chain} className="flex items-center gap-2">
                  <span className="flex w-36 shrink-0 items-center gap-2 text-xs text-zinc-500">
                    <ChainLogo chainId={chain} width={18} height={18} />
                    {chainDisplayName(chain)}
                  </span>
                  <Input
                    aria-label={`Split ${index + 1} ${recipient} on ${chainDisplayName(chain)}`}
                    value={split.perChain?.[chain] ?? ""}
                    onChange={(e) =>
                      onChange({ perChain: { ...split.perChain, [chain]: e.target.value } })
                    }
                    // Blank falls back to the recipient above.
                    placeholder={(project ? split.projectId : split.beneficiary) || recipient}
                    disabled={disabled}
                    className={`h-10 bg-white ${project ? "" : "font-mono text-xs"}`}
                  />
                </div>
              ))
            : null}
        </>
      ) : null}
      {project ? <ProjectNames split={split} chains={chains} /> : null}
    </div>
  );
}

/** The recipients of one item's sales: wallets, or projects that are paid and issue tokens. */
export function ItemSplitFields({
  splits,
  chains,
  disabled,
  onChange,
}: {
  splits: DraftSplit[];
  /** The chains the item is going to. More than one lets a recipient differ by chain. */
  chains: JBChainId[];
  disabled: boolean;
  onChange: (splits: DraftSplit[]) => void;
}) {
  return (
    <>
      {splits.length > 0 ? (
        <div className="mt-2 space-y-3">
          {splits.map((split, index) => (
            <SplitRow
              key={index}
              split={split}
              index={index}
              chains={chains}
              disabled={disabled}
              onChange={(patch) =>
                onChange(splits.map((row, i) => (i === index ? { ...row, ...patch } : row)))
              }
              onRemove={() => onChange(splits.filter((_, i) => i !== index))}
            />
          ))}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => onChange([...splits, { percent: "", beneficiary: "" }])}
        disabled={disabled}
        className="mt-2 border border-dashed border-zinc-400 bg-white px-3 py-2 text-xs font-medium"
      >
        + Add a recipient
      </button>
    </>
  );
}
