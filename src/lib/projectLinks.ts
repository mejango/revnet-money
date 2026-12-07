import { JBProjectMetadata } from "@bananapus/nana-sdk-core";

const linkFields = ["twitter", "telegram", "discord", "infoUri", "farcaster", "x"] as const;
type LinkField = (typeof linkFields)[number];

export interface ProjectLink {
  type: LinkField;
  label: string;
  url: string;
}

export function getProjectLinks(metadata?: JBProjectMetadata | null): ProjectLink[] {
  if (!metadata) return [];

  return Object.entries(metadata)
    .filter(([field]) => linkFields.includes(field as LinkField))
    .filter(([, value]) => value && value.toString().trim() !== "")
    .map(([field, value]) => formatLink(field, value.toString()))
    .filter(Boolean) as ProjectLink[];
}

function formatLink(type: string, value: string): ProjectLink | null {
  switch (type) {
    case "twitter":
    case "x": {
      const url = formatHandleOrHttpsUrl(value, "https://x.com/");
      return url ? { label: "X", url, type } : null;
    }
    case "telegram": {
      const url = formatHttpsUrl(value);
      return url ? { label: "Telegram", url, type } : null;
    }
    case "discord": {
      const url = formatHttpsUrl(value);
      return url ? { label: "Discord", url, type } : null;
    }
    case "infoUri": {
      const url = formatHttpsUrl(value);
      return url ? { label: "Website", url, type } : null;
    }
    case "farcaster": {
      const url = formatHandleOrHttpsUrl(value, "https://farcaster.xyz/");
      return url ? { label: "Farcaster", url, type } : null;
    }
    default:
      return null;
  }
}

function formatHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.startsWith("//")) return null;
  // Reject explicit non-HTTPS schemes (http:, javascript:, data:, custom:, etc.).
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) return null;
  const candidate = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return parsed.href.replace(/\/$/, "");
  } catch {
    return null;
  }
}

function formatHandleOrHttpsUrl(raw: string, base: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) {
    return formatHttpsUrl(trimmed);
  }
  const handle = trimmed.replace(/^@/, "");
  if (!handle || handle.startsWith("/") || handle.includes("..")) return null;
  return `${base}${handle}`;
}
