export const SITE_CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; script-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
export function siteCsp(mapEnabled: boolean) { return mapEnabled ? SITE_CSP.replace("script-src 'none'", "script-src 'self'; frame-src https://www.google.com") : SITE_CSP; }

