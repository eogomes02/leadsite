import type { WebsiteType } from "./types";

const socialDomains = [
  "facebook.com", "fb.com", "instagram.com", "linktr.ee", "linktree", "linktree.com",
  "wa.me", "api.whatsapp.com", "tiktok.com", "youtube.com", "twitter.com", "x.com",
  "bio.link", "beacons.ai", "taplink.cc", "ifood.com.br", "linkedin.com",
] as const;

export function classifyWebsiteSource(website: string | null | undefined, socials: Record<string, unknown> = {}): WebsiteType {
  const normalizedWebsite = website?.trim() ?? "";
  if (!normalizedWebsite && hasSocialData(socials)) return "social";
  if (!normalizedWebsite) return "none";
  return isSocialWebsite(normalizedWebsite) ? "social" : "site";
}

export function isSocialWebsite(website: string): boolean {
  const value = website.trim();
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : "https://" + value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (socialDomains.some((domain) => host === domain || host.endsWith("." + domain))) return true;
  const path = url.pathname.toLowerCase();
  return ((host === "google.com" || host.endsWith(".google.com")) && /^\/maps(?:\/|$)/.test(path))
    || ((host === "goo.gl" || host.endsWith(".goo.gl")) && /^\/maps(?:\/|$)/.test(path));
}

function hasSocialData(socials: Record<string, unknown>): boolean {
  return Object.values(socials).some((value) => typeof value === "string" && value.trim().length > 0);
}

