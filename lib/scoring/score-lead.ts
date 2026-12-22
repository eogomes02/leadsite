import { buildLeadEvidence } from "./score-evidence";
import { presenceReviewSchema, type PresenceReview, type LeadEvidence } from "./presence-review";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";
import { classifyWebsiteSource } from "@/lib/analysis/website-classification";
import type { WebsiteAnalysis } from "@/lib/analysis/types";

const categoryDemand: Record<string, number> = {
  restaurante: 10,
  saude: 10,
  juridico: 10,
  beleza: 9,
  fitness: 8,
  automotivo: 8,
  pet: 8,
  varejo: 6,
  alimentos: 5,
  servicos: 6,
  outros: 4,
};

export type ScoreLeadInput = {
  category: string;
  website?: string | null;
  websiteConfirmed?: boolean;
  presenceReview?: PresenceReview | null;
  socials?: Record<string, unknown>;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  street?: string | null;
  houseNumber?: string | null;
  openingHours?: string | null;
  analysis?: WebsiteAnalysis | null;
};

export type LeadScore = {
  need: number;
  reach: number;
  opportunity: number;
  tier: "Quente" | "Morno" | "Frio" | "Não analisado" | "Verificar";
  estimated: boolean;
  reasons: string[];
  evidence?: LeadEvidence;
  policyVersion?: 2;
};

export function scoreLead(input: ScoreLeadInput): LeadScore {
  const demand = categoryDemand[input.category] ?? 4;
  const parsedReview = presenceReviewSchema.safeParse(input.presenceReview);
  const review = parsedReview.success ? parsedReview.data : null;
  const reviewed = Boolean(review && review.state !== "unverified");
  const websiteType = review?.state === "own_site" || input.websiteConfirmed ? "site" : input.analysis?.websiteType ?? classifyWebsiteSource(input.website, input.socials);
  const analysis = input.analysis && input.analysis.websiteType === websiteType ? input.analysis : null;
  const reasons: string[] = [];
  if (input.websiteConfirmed || review?.state === "own_site") reasons.push("Site confirmado manualmente");
  let presence: number;
  let penalties = 0;
  let estimated = false;
  let tier: LeadScore["tier"] | undefined;
  let provisionalNeed: number | null = null;

  if (review?.state === "not_found") {
    presence = 0; provisionalNeed = demand; estimated = true; tier = "Verificar";
    reasons.push("Negócio não encontrado na verificação; conferir identidade e localização");
  } else if (reviewed && ["social_only", "not_identified"].includes(review!.state) && websiteType === "site") {
    presence = 0; provisionalNeed = demand; estimated = true; tier = "Verificar";
    reasons.push("Conflito entre URL informada e verificação manual");
  } else if (websiteType !== "site" && !reviewed) {
    presence = 0; provisionalNeed = demand; estimated = true; tier = "Não analisado";
    reasons.push(websiteType === "social" ? "Rede social informada; site próprio não verificado" : "Website não informado na fonte");
    reasons.push("Presença online ainda não verificada");
  } else if (websiteType === "none" || websiteType === "social") {
    presence = review?.state === "social_only" || websiteType === "social" ? 68 : 80;
    estimated = true;
    reasons.push(presence === 68 ? "Na verificação: apenas redes sociais" : "Nenhum site identificado na verificação");
    reasons.push("Verificação pontual não comprova inexistência de site");
  } else if (!analysis || analysis.status === "inconclusive") {
    presence = 0;
    provisionalNeed = demand;
    estimated = true;
    tier = analysis?.status === "inconclusive" ? "Verificar" : "Não analisado";
    reasons.push(analysis?.status === "inconclusive" ? "Verificar site manualmente" : "Site ainda não analisado");
  } else if (analysis.status === "broken") {
    presence = 72;
    reasons.push("Site fora do ar");
  } else if (analysis.status === "reachable" && analysis.signals) {
    presence = 0;
    const signals = analysis.signals;
    if (!signals.https) { penalties += 8; reasons.push("Site sem HTTPS"); }
    if (!signals.viewport) { penalties += 12; reasons.push("Não funciona bem no celular"); }
    if (signals.slow) { penalties += 8; reasons.push("Site lento"); }
    if (signals.outdated) { penalties += 8; reasons.push("Site desatualizado"); }
    if (signals.weakMeta) { penalties += 4; reasons.push("Metadados fracos"); }
    if (signals.noContactCta) reasons.push("Sem contato fácil no site");
  } else {
    presence = 0;
    provisionalNeed = demand;
    estimated = true;
    tier = "Verificar";
    reasons.push("Verificar site manualmente");
  }

  const need = provisionalNeed ?? Math.min(100, presence + penalties + demand);
  const reach = calculateReach(input, reasons);
  const opportunity = Math.floor((need * (100 + reach)) / 200);
  tier ??= need >= 70 ? "Quente" : need >= 35 ? "Morno" : "Frio";
  return { need, reach, opportunity, tier, estimated, reasons: [...new Set(reasons)], evidence: buildLeadEvidence({ ...input, presenceReview: review }), policyVersion: 2 };
}

export function demandForCategory(category: string): number {
  return categoryDemand[category] ?? 4;
}

function calculateReach(input: ScoreLeadInput, reasons: string[]): number {
  const phone = normalizedBrazilianPhone(input.phone);
  const whatsapp = normalizedBrazilianPhone(input.whatsapp);
  let reach = phone || whatsapp ? 40 : 0;
  if ((phone && looksLikeBrazilianMobile(phone)) || (whatsapp && looksLikeBrazilianMobile(whatsapp)) || Boolean(input.whatsapp?.trim())) {
    reach += 30;
    reasons.push("WhatsApp provável");
  } else if (phone || whatsapp) {
    reasons.push("Tem telefone válido");
  }
  if (input.openingHours?.trim()) { reach += 10; reasons.push("Tem horário informado"); }
  if (input.street?.trim() && input.houseNumber?.trim()) { reach += 10; reasons.push("Endereço completo"); }
  if (isValidEmail(input.email)) { reach += 10; reasons.push("Tem e-mail"); }
  return Math.min(100, reach);
}

export function normalizedBrazilianPhone(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const phone = parsePhoneNumberFromString(value, "BR");
    return phone?.country === "BR" && phone.isValid() ? phone.number : null;
  } catch {
    return null;
  }
}

function looksLikeBrazilianMobile(e164: string): boolean {
  const phone = parsePhoneNumberFromString(e164, "BR");
  const national = phone?.nationalNumber ?? "";
  return /^\d{2}9\d{8}$/.test(national);
}

function isValidEmail(value: string | null | undefined): boolean {
  return Boolean(value && z.email().safeParse(value.trim()).success);
}

