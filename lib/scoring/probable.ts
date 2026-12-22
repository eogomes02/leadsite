import type { RawBusiness } from "../providers/contracts";
import type { PresenceReview } from "./presence-review";
import { demandForCategory, normalizedBrazilianPhone } from "./score-lead";
import { probablePublicBody } from "./public-body";
import { parsePhoneNumberFromString } from "libphonenumber-js";

export const PROBABLE_WARNING = "estimativa baseada em dados do OSM; confirme antes de abordar";
export type ProbableMark = { selectedAt: number };
const genericWords = new Set("a o as os e de da do das dos um uma em no na para com sem nome nao informado informada desconhecido desconhecida estabelecimento negocio empresa comercio comercial loja local bairro restaurante restaurantes bar bares lanchonete lanchonetes pizzaria padaria cafeteria cafe hamburgueria sorveteria quiosque clinica consultorio medico medica odontologico odontologica dentista saude salao beleza barbearia cabeleireiro cabeleireira estetica academia fitness musculacao oficina mecanica automotivo pet petshop shop veterinaria veterinario advocacia advogado advogada escritorio juridico servico servicos profissional profissionais geral municipal publico publica unidade centro consultoria".split(" "));
export function isGenericBusinessName(value: string) {
  const words = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().split(/\s+/);
  return !words.some(word => word.length >= 2 && !/^\d+$/.test(word) && !genericWords.has(word));
}
export function isProbable(item: RawBusiness): boolean {
  let whatsapp = false;
  try { whatsapp = Boolean(item.whatsapp?.trim() && parsePhoneNumberFromString(item.whatsapp,"BR")?.isValid()); } catch { /* Número desconhecido não é contato válido. */ }
  return item.source === "osm" && !item.website?.trim() && !item.crmWebsite?.trim() && !item.knownWebsite?.trim() && !item.crmHasSocials && !item.facebook?.trim() && !item.instagram?.trim()
    && (!item.presenceReview || item.presenceReview.state === "unverified") && !item.websiteConfirmedAt
    && Boolean(normalizedBrazilianPhone(item.phone) || whatsapp)
    && demandForCategory(item.category) >= 8 && !item.probablePublicBody && !probablePublicBody(item.name,{})
    && !item.possibleDuplicates?.length && !isGenericBusinessName(item.name);
}
export function orderProbablesFirst<T extends RawBusiness>(items: T[]): T[] {
  return [...items].sort((a,b) => Number(isProbable(b))-Number(isProbable(a)));
}
export function isConclusiveProbableReview(review: PresenceReview | null | undefined, selectedAt: number) {
  return Boolean(review?.origin === "manual" && review.reviewedAt >= selectedAt && ["own_site","social_only","not_identified"].includes(review.state));
}
export function needsProbableReview(mark: ProbableMark | null | undefined, review: PresenceReview | null | undefined) {
  return Boolean(mark && !isConclusiveProbableReview(review,mark.selectedAt));
}

