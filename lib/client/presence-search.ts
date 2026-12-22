export function presenceSearchUrl(name: string, city?: string | null, suburb?: string | null) {
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", [name, suburb, city, "site oficial"].filter(Boolean).join(" "));
  return url.href;
}

