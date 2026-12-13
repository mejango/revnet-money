"use client";

import { CopyAuditPrompt } from "@/components/CopyAuditPrompt";
import { DescriptionSection } from "../../../about/components/DescriptionSection";
import { ProjectItem } from "../shared";
import { useShopCart } from "../ShopCartContext";
import { OtherInfoPanel } from "./OtherInfoPanel";
import { OverviewOwnersCard } from "./OverviewOwnersCard";

/**
 * website/-parity Overview tab for V6 projects (renderAboutSection): the
 * about card (rich description, social links, Edit CTA for SET_PROJECT_URI
 * holders — all wired by DescriptionSection) and the "Other info" panel
 * (per-chain project IDs + operator).
 */
export function V6OverviewTab({
  projects,
  auditPrompt,
}: {
  projects: ProjectItem[];
  auditPrompt: string;
}) {
  const { setPreviewSlot } = useShopCart();
  return (
    <div className="flex flex-col min-w-0 gap-8">
      <OverviewOwnersCard />
      <div ref={setPreviewSlot} className="min-w-0 empty:hidden" />
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-zinc-700">About</h3>
          <CopyAuditPrompt key={auditPrompt} prompt={auditPrompt} />
        </div>
        <DescriptionSection projects={projects} />
        <div className="max-w-screen-sm"></div>
      </div>

      <OtherInfoPanel projects={projects} />
    </div>
  );
}
