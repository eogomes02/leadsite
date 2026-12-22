import { z } from "zod";

export const messageKinds = ["no_site", "social_only", "site_issues", "followup_d2", "followup_d5"] as const;
export type MessageKind = typeof messageKinds[number];
const allowed = new Set(["nome_negocio", "cidade", "motivos", "nome_agencia", "link_demo"]);
export function validTemplate(value: string) {
  const tokens = [...value.matchAll(/\{([^{}]*)\}/g)];
  return tokens.every((match) => allowed.has(match[1]!)) && !/[{}]/.test(value.replace(/\{[^{}]*\}/g, ""));
}
const text = z.string().trim().min(1).max(5000).refine(validTemplate, "Use apenas as variáveis disponíveis: nome_negocio, cidade, motivos, nome_agencia e link_demo.");
export const messageTemplatesSchema = z.record(z.enum(messageKinds), z.object({ short: text, subject: text, email: text }).strict());
export type MessageTemplates = z.infer<typeof messageTemplatesSchema>;
export const optOut = "Se não quiser receber mais mensagens, é só responder 'SAIR' que eu removo seu contato.";
const initial = {
  no_site: "Olá, equipe {nome_negocio}! Sou da {nome_agencia}. Nos dados públicos disponíveis, não encontrei um site próprio. Posso apresentar uma proposta de página com informações e contato do negócio?",
  social_only: "Olá, equipe {nome_negocio}! Sou da {nome_agencia}. A presença digital encontrada aponta para uma rede social. Posso apresentar uma proposta de página própria com seus serviços e contato?",
  site_issues: "Olá, equipe {nome_negocio}! Sou da {nome_agencia}. Na verificação disponível: {motivos}. Posso mostrar uma proposta de melhorias para o site?",
  followup_d2: "Olá, equipe {nome_negocio}! Aqui é da {nome_agencia}. Estou retomando a proposta de uma página para o negócio. Faz sentido conversar sobre isso?",
  followup_d5: "Olá, equipe {nome_negocio}! Aqui é da {nome_agencia}. Este é meu último lembrete sobre a proposta do site. Se fizer sentido no futuro, fico à disposição.",
};
export const defaultMessageTemplates = Object.fromEntries(messageKinds.map((kind) => [kind, { short: `${initial[kind]}\nJá montei uma prévia: {link_demo}`, subject: "Uma proposta de site para {nome_negocio}", email: `${initial[kind]}\nJá montei uma prévia: {link_demo}\nPodemos combinar uma conversa breve?` }])) as MessageTemplates;

export function renderMessage(template: string, values: Record<string, string>, demoUrl: string | null) {
  const lines = template.split(/\r?\n/).filter((line) => demoUrl || (!line.includes("{link_demo}") && !/já montei uma prévia/i.test(line)));
  return lines.join("\n").replace(/\{([^{}]+)\}/g, (_token, name: string) => name === "link_demo" ? demoUrl ?? "" : values[name] ?? "").trim();
}
export function messageBody(template: string, values: Record<string, string>, demoUrl: string | null) {
  const rendered = renderMessage(template, values, demoUrl);
  return rendered.includes(optOut) ? rendered : `${rendered}\n\n${optOut}`;
}

