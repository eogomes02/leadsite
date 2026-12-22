import type { SiteInput } from "./spec";
export function completeness(input: SiteInput) {
  const items = [
    { id: "name", label: "Nome do negócio", points: 10, complete: Boolean(input.name) },
    { id: "city", label: "Cidade", points: 10, complete: Boolean(input.city) },
    { id: "contact", label: "Canal de contato", points: 10, complete: Boolean(input.phone || input.whatsapp || input.email) },
    { id: "niche", label: "Nicho e direção visual", points: 10, complete: Boolean(input.niche) },
    { id: "photos", label: "Adicione fotos reais com texto alternativo", points: 15, complete: input.gallery.length > 0 },
    { id: "descriptions", label: "Descreva os serviços oferecidos", points: 15, complete: input.services.length > 0 && input.services.every((item) => Boolean(item.description)) },
    { id: "hours", label: "Informe os horários de atendimento", points: 10, complete: Boolean(input.openingHours) },
    { id: "socials", label: "Inclua as redes sociais do negócio", points: 10, complete: input.socials.length > 0 },
    { id: "about", label: "Conte sobre o negócio com fatos reais", points: 10, complete: Boolean(input.about) },
  ];
  return { percent: items.reduce((sum, item) => sum + (item.complete ? item.points : 0), 0), items };
}

