"use client";
import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { requestMutation } from "@/lib/client/api";
import type { ProposalContent, ProposalRecord } from "@/lib/proposals/proposal-handler";

type Detail = { proposal: Omit<ProposalRecord, "items_json"> & { content: ProposalContent }; qr: string | null; contract: { id: string; rendered_text: string } | null };
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export function ProposalView({ id }: { id: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [contract, setContract] = useState("");
  const [printContract, setPrintContract] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(`/api/proposals/${encodeURIComponent(id)}`, { cache: "no-store" });
    const data = await response.json() as Detail & { error?: { message: string } };
    if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível carregar a proposta.");
    setDetail(data); setContract(data.contract?.rendered_text ?? "");
  }, [id]);
  useEffect(() => { void load().catch((error: unknown) => setError(error instanceof Error ? error.message : "Proposta indisponível.")); }, [load]);
  async function updateStatus(status: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation(`/api/proposals/${encodeURIComponent(id)}`, "PATCH", { status });
      const data = await response.json() as { error?: { message: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível atualizar a proposta.");
      await load(); setNotice(status === "aceita" ? "Aceite registrado. O lead foi fechado com os valores desta proposta." : "Status da proposta atualizado.");
    } catch (error) { setError(error instanceof Error ? error.message : "Falha ao atualizar proposta."); } finally { setBusy(false); }
  }
  async function saveContract() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation(`/api/proposals/${encodeURIComponent(id)}/contract`, "POST", contract ? { text: contract } : {});
      const data = await response.json() as { text?: string; error?: { message: string } };
      if (!response.ok || !data.text) throw new Error(data.error?.message ?? "Não foi possível preparar o contrato.");
      setContract(data.text); await load(); setNotice("Contrato salvo. Revise o texto antes de imprimir.");
    } catch (error) { setError(error instanceof Error ? error.message : "Falha ao salvar contrato."); } finally { setBusy(false); }
  }
  async function copyPix() {
    try { await navigator.clipboard.writeText(detail!.proposal.content.pixPayload!); setNotice("Pix Copia e Cola copiado."); }
    catch { setError("Não foi possível copiar. Selecione e copie o código exibido."); }
  }
  function print(contractMode: boolean) { setPrintContract(contractMode); requestAnimationFrame(() => requestAnimationFrame(() => window.print())); }
  if (!detail) return <div className="section-page"><h1>Proposta</h1><p role={error ? "alert" : "status"}>{error || "Carregando proposta…"}</p></div>;
  const { proposal, qr } = detail;
  const content = proposal.content;
  const final = ["aceita", "recusada"].includes(proposal.status);
  return <div className={`section-page proposal-print-page${printContract ? " print-contract" : ""}`}>
    <div className="no-print proposal-actions"><Link href="/propostas" className="text-button">← Voltar para Propostas</Link><div className="lead-entry-actions"><button className="button button-primary" type="button" onClick={() => print(false)}>Imprimir / salvar PDF</button><Link className="button button-secondary" href={`/propostas?copy=${id}`}>Criar nova versão</Link><Link className="button button-secondary" href={`/leads/${proposal.lead_id}`}>Abrir lead</Link></div>
      {!final && <div className="lead-entry-actions"><button className="button button-secondary" disabled={busy || proposal.status === "enviada"} onClick={() => void updateStatus("enviada")} type="button">Marcar como enviada</button><button className="button button-secondary" disabled={busy} onClick={() => void updateStatus("aceita")} type="button">Registrar aceite</button><button className="text-button" disabled={busy} onClick={() => void updateStatus("recusada")} type="button">Marcar como recusada</button></div>}
      <p className="muted-copy">Nenhuma mensagem é enviada ao mudar o status. Registre “enviada” ou “aceita” depois da confirmação real.</p>
      {error && <p role="alert" className="form-error">{error}</p>}{notice && <p role="status" className="form-success">{notice}</p>}
    </div>
    <article className="proposal-document"><header className="proposal-document-header"><div><span className="document-label">PROPOSTA COMERCIAL</span><h1>{content.agency.name}</h1><p>{[content.agency.email, content.agency.whatsapp, content.agency.city].filter(Boolean).join(" · ")}</p></div><div className="document-version">Versão {proposal.version}<br />{proposal.status}<br /><small>Validade: {formatDate(proposal.valid_until)}</small></div></header>
      <section><span className="document-label">PREPARADA PARA</span><h2>{content.business.name}</h2>{content.business.address && <p>{content.business.address}</p>}{content.business.email && <p>{content.business.email}</p>}</section>
      <section><h2>O que encontramos</h2>{content.diagnosis.length ? <ul>{content.diagnosis.map((reason, index) => <li key={index}>{reason}</li>)}</ul> : <p>O diagnóstico será alinhado com o negócio antes da execução.</p>}<p className="document-note">Sinais observados nos dados disponíveis; confirme as informações antes de executar o projeto.</p></section>
      <section><h2>Solução proposta</h2><p>{content.solution}</p></section><section><h2>Entregáveis</h2><p>{content.deliverables}</p></section><section><h2>Prazo</h2><p>{content.deadline}</p></section>
      <section><h2>Investimento</h2><div className="document-items">{content.items.map((item, index) => <div key={index}><span><strong>{item.name}</strong><small>{item.quantity} × {money(item.unitCents)} · {item.billing === "monthly" ? "mensal" : item.billing === "annual" ? "primeiro ano; renovação anual" : "implantação"}{item.discountBps ? ` · desconto ${item.discountBps / 100}% (${money(item.discountCents)})` : ""}</small></span><b>{money(item.totalCents)}</b></div>)}</div><div className="document-total"><div><span>Implantação e primeiro período anual</span><strong>{money(proposal.total_setup_cents)}</strong></div><div><span>Mensalidade</span><strong>{money(proposal.monthly_cents)}</strong></div></div></section>
      <section><h2>Condições de pagamento</h2><p>{content.conditions}</p></section><section><h2>Validade e aceite</h2><p>Esta versão é válida até {formatDate(proposal.valid_until)}.</p><p>{content.acceptance}</p></section>
      {content.pixPayload && qr && <section className="proposal-pix"><div><h2>Pix da implantação</h2><p>Valor: {money(proposal.total_setup_cents)}. Confira o recebedor no aplicativo do seu banco antes de confirmar.</p><strong>Pix Copia e Cola</strong><p className="pix-code" tabIndex={0}>{content.pixPayload}</p><button className="button button-secondary no-print" type="button" onClick={() => void copyPix()}>Copiar Pix</button></div><Image src={qr} width={200} height={200} unoptimized alt="QR Code Pix para o valor de implantação desta proposta" /></section>}
      <footer>Proposta {proposal.id} · versão {proposal.version} · {new Date(proposal.created_at).toLocaleDateString("pt-BR")}</footer>
    </article>
    {proposal.status === "aceita" && <section className="detail-card no-print contract-editor"><h2>Contrato de prestação de serviços</h2><p className="muted-copy">Modelo genérico; não substitui revisão por advogado.</p>{contract && <label className="field-label">Texto do contrato<textarea rows={18} maxLength={30000} value={contract} onChange={(event) => setContract(event.currentTarget.value)} /></label>}<div className="lead-entry-actions"><button className="button button-secondary" disabled={busy} type="button" onClick={() => void saveContract()}>{contract ? "Salvar contrato" : "Gerar contrato simples"}</button>{contract && <button className="button button-primary" type="button" disabled={busy || contract !== detail.contract?.rendered_text} onClick={() => print(true)}>Imprimir contrato</button>}</div></section>}
    {contract && <article className="contract-document"><h1>Contrato de prestação de serviços</h1><p className="contract-warning">Modelo genérico; não substitui revisão por advogado.</p><div>{contract}</div></article>}
  </div>;
}
function formatDate(value: string) { return new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR"); }

