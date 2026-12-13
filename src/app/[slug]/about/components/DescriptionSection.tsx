"use client";

import { PermissionStatus } from "@/components/PermissionStatus";
import { useUserPermissions } from "@/hooks/useUserPermissions";
import type { Project } from "@/lib/bendystraw/types";
import { useJBProjectMetadataContext } from "@/lib/nana/project";
import { getProjectLinks } from "@/lib/projectLinks";
import { EditMetadataTrigger } from "./EditMetadataTrigger";
import { ProjectLinks } from "./ProjectLinks";
import { RichPreview } from "./RichPreview";

interface Props {
  projects: Array<Pick<Project, "projectId" | "token" | "chainId">>;
}

export function DescriptionSection({ projects }: Props) {
  const { metadata } = useJBProjectMetadataContext();
  const permissions = useUserPermissions();
  const { hasPermission } = permissions;

  const { description } = metadata?.data ?? {};
  const canEditMetadata = hasPermission("SET_PROJECT_URI");

  const links = getProjectLinks(metadata?.data);

  return (
    <div className="max-w-screen-sm space-y-4">
      {description ? (
        <div className="text-gray-600 text-base">
          <RichPreview source={description} />
        </div>
      ) : links.length ? null : (
        <p className="text-base text-zinc-500">Nothing written yet</p>
      )}
      {links.length > 0 && <ProjectLinks links={links} />}
      {canEditMetadata ? (
        <EditMetadataTrigger projects={projects} />
      ) : (
        <PermissionStatus {...permissions} />
      )}
    </div>
  );
}
