import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { findProposal, type ProposalContent } from "./proposal-handler";

export function genericContract(content: ProposalContent, setupCents: number, monthlyCents: number) {
  const money = (value: number) => (value / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return `CONTRATO DE PRESTAÇÃO DE SERVIÇOS\n\nPartes: ${content.agency.name} (prestadora) e ${content.business.name} (contratante). Qualificação e representantes serão conferidos pelas partes antes da assinatura.\n\n1. Objeto\n${content.solution}\n\n2. Entregáveis\n${content.deliverables}\n\n3. Prazo\n${content.deadline}\nO prazo começa após aceite e recebimento dos materiais necessários. Alterações de escopo devem ser acordadas por escrito.\n\n4. Valor e pagamento\nImplantação: ${money(setupCents)}. Mensalidade: ${money(monthlyCents)}.\n${content.conditions}\n\n5. Domínio e código\nO domínio deverá ser registrado em nome da contratante. Após quitação, o código produzido especificamente para o projeto será entregue à contratante, respeitadas as licenças de componentes de terceiros.\n\n6. Manutenção\nA manutenção abrange apenas os serviços expressamente descritos na proposta. Novos conteúdos, funcionalidades e serviços adicionais dependem de orçamento e aceite.\n\n7. Cancelamento\nAs partes devem registrar o pedido por escrito e conciliar os serviços efetivamente executados, valores pagos e materiais a entregar. A condição final de cancelamento deve ser revisada e acordada antes da assinatura.\n\n8. Proteção de dados\nCada parte tratará somente os dados necessários ao serviço, com acesso restrito e finalidade definida, observando a LGPD. Uso de dados e serviços de terceiros exige definição das responsabilidades entre as partes.\n\n9. Aceite e foro\n${content.acceptance}\nForo: ${content.agency.city ? `comarca de ${content.agency.city}, sujeita à confirmação pelas partes e às regras legais aplicáveis` : "a definir pelas partes antes da assinatura, observadas as regras legais aplicáveis"}.\n\nAs partes devem preencher local, data e identificação de seus representantes antes de assinar.\n\nPrestadora: ____________________\nContratante: ____________________`;
}

export function createContractHandler(getDb: () => Promise<AppDatabase> = getDatabase) {
  return async (request: Request, context: { params: Promise<{ id: string }> }) => {
    try {
      const input = await parseJsonBody(request, z.object({ text: z.string().trim().min(100).max(30_000).optional() }).strict());
      const db = await getDb();
      const proposal = findProposal(db, (await context.params).id);
      if (proposal.status !== "aceita") throw new ApiError(409, "proposal_not_accepted", "Registre o aceite da proposta antes de gerar o contrato.");
      const existing = db.native.prepare("SELECT id, rendered_text FROM contracts WHERE proposal_id = ? ORDER BY created_at DESC LIMIT 1").get(proposal.id) as { id: string; rendered_text: string } | undefined;
      const text = input.text ?? existing?.rendered_text ?? genericContract(JSON.parse(proposal.items_json) as ProposalContent, proposal.total_setup_cents, proposal.monthly_cents);
      const id = existing?.id ?? randomUUID();
      db.native.transaction(() => {
        if (existing) db.native.prepare("UPDATE contracts SET rendered_text = ? WHERE id = ?").run(text, id);
        else db.native.prepare("INSERT INTO contracts (id, lead_id, proposal_id, rendered_text, status, created_at) VALUES (?, ?, ?, ?, 'rascunho', ?)").run(id, proposal.lead_id, proposal.id, text, Date.now());
        db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'contrato_preparado', ?, ?)").run(randomUUID(), proposal.lead_id, JSON.stringify({ proposalId: proposal.id }), Date.now());
      })();
      return Response.json({ id, text }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(400, "invalid_contract", "Confira o texto do contrato e os dados da proposta.");
    }
  };
}

