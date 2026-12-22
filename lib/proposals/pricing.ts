import { z } from "zod";

export const proposalItemSchema = z.object({
  name: z.string().trim().min(1).max(150),
  billing: z.enum(["setup", "monthly", "annual"]),
  unitCents: z.number().int().min(0).max(100_000_000),
  quantity: z.number().int().min(1).max(100),
  discountBps: z.number().int().min(0).max(10_000),
}).strict();
export type ProposalItem = z.infer<typeof proposalItemSchema>;
export function suggestedSetupCents(catalog: ProposalItem[], category: string, website: string | null) {
  const index = ["saude", "juridico"].includes(category) || (website && !/instagram\.com|facebook\.com|fb\.com|tiktok\.com/i.test(website)) ? 1 : 0;
  return catalog[index]?.unitCents ?? 0;
}
export function calculateTotals(input: ProposalItem[]) {
  const items = z.array(proposalItemSchema).min(1).max(50).parse(input).map((item) => {
    const grossCents = item.unitCents * item.quantity;
    const discountCents = Math.floor((grossCents * item.discountBps + 5_000) / 10_000);
    return { ...item, grossCents, discountCents, totalCents: grossCents - discountCents };
  });
  const totalSetupCents = items.filter((item) => item.billing !== "monthly").reduce((sum, item) => sum + item.totalCents, 0);
  const monthlyCents = items.filter((item) => item.billing === "monthly").reduce((sum, item) => sum + item.totalCents, 0);
  if (totalSetupCents > 10_000_000_000 || monthlyCents > 10_000_000_000) throw new Error("O total da proposta excede o limite permitido.");
  return { items, totalSetupCents, monthlyCents };
}

export function proposalValidity(now: number, days = 7) {
  z.number().int().min(1).max(90).parse(days);
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export const starterCatalog: ProposalItem[] = [
  { name: "Landing page", unitCents: 160_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "Site de 4 a 6 páginas", unitCents: 320_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "Manutenção e hospedagem", unitCents: 14_990, billing: "monthly", quantity: 1, discountBps: 0 },
  { name: "Domínio — primeiro ano e renovação anual", unitCents: 8_000, billing: "annual", quantity: 1, discountBps: 0 },
  { name: "Logo simples", unitCents: 40_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "Fotos otimizadas", unitCents: 15_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "SEO local", unitCents: 45_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "Perfil da Empresa no Google", unitCents: 18_000, billing: "setup", quantity: 1, discountBps: 0 },
  { name: "Página extra", unitCents: 30_000, billing: "setup", quantity: 1, discountBps: 0 },
];

