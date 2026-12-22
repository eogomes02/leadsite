import { parsePhoneNumberFromString } from "libphonenumber-js";
import type { SiteSpec } from "./spec";
export function displayPhone(value: string) { const phone = parsePhoneNumberFromString(value); return phone?.country === "BR" ? phone.formatNational() : phone?.formatInternational() ?? value; }
export function capitalize(value: string) { return value.slice(0, 1).toLocaleUpperCase("pt-BR") + value.slice(1); }
export function directions(spec: SiteSpec) { const c = spec.contact; return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(c.latitude !== undefined ? `${c.latitude},${c.longitude}` : `${c.address}, ${spec.meta.city}`)}`; }

