import { classifyWebsiteSource } from "@/lib/analysis/website-classification";
import type { ScoreLeadInput } from "./score-lead";
import { presenceLabels, type LeadEvidence } from "./presence-review";
export function buildLeadEvidence(input: ScoreLeadInput): LeadEvidence {
  const evidence: LeadEvidence = { confirmed: [], reported: [], missing: [], pending: [] }, review = input.presenceReview;
  if (review && review.state !== "unverified") evidence.confirmed.push(`Observação manual: ${presenceLabels[review.state]} (${new Date(review.reviewedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })})`);
  else if (input.websiteConfirmed) evidence.confirmed.push("Site confirmado manualmente em registro anterior");
  else evidence.pending.push("Conferir presença de site próprio; fonte incompleta não é confirmação de ausência");
  const websiteType = classifyWebsiteSource(input.website, input.socials);
  if (websiteType === "none") evidence.missing.push("Website não informado na fonte");
  else evidence.reported.push(review?.url && input.website === review.url ? "URL registrada pelo usuário na verificação manual" : websiteType === "social" ? "Rede social informada; exclusividade não comprovada pela fonte" : "Website informado na fonte; atividade/qualidade não garantidas");
  for (const [label, value] of [["Telefone", input.phone || input.whatsapp], ["E-mail", input.email], ["Horários", input.openingHours], ["Endereço completo", input.street && input.houseNumber]]) {
    if (value) evidence.reported.push(`${label} informado na fonte`); else evidence.missing.push(`${label} não informado na fonte`);
  }
  if (input.analysis?.websiteType === "site") {
    if (input.analysis.status === "inconclusive") evidence.pending.push("Análise inconclusiva: verificar manualmente, sem afirmar site fora do ar");
    else if (["reachable", "broken"].includes(input.analysis.status)) evidence.confirmed.push(`Análise técnica: ${input.analysis.message} (${new Date(input.analysis.analyzedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })})`);
  } else if (websiteType === "site" || review?.state === "own_site" || input.websiteConfirmed) evidence.pending.push("Analisar a URL: site encontrado não significa site ruim ou bom");
  if (review && ["social_only", "not_identified"].includes(review.state)) {
    evidence.pending.push("Pesquisa pontual não prova que um site inexiste; revisar se surgirem novos dados");
    if (websiteType === "site") evidence.pending.push("Conferir conflito: a fonte possui URL e o registro manual não identificou site próprio");
  }
  return evidence;
}

