import type { LeadScore } from "@/lib/scoring/score-lead";
import type { CategoryId, GeoResult, RawBusiness } from "@/lib/providers/contracts";

export type ScoredBusiness = RawBusiness & LeadScore;
export type { CategoryId, GeoResult };

export const categoryLabels: Record<CategoryId, string> = {
  restaurante: "Restaurantes",
  saude: "Saúde",
  juridico: "Jurídico",
  beleza: "Beleza",
  fitness: "Academias",
  automotivo: "Automotivo",
  pet: "Pet",
  varejo: "Varejo",
  alimentos: "Alimentos",
  servicos: "Serviços",
  outros: "Outros",
};

