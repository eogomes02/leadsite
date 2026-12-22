"use client";
import { useEffect, useState } from "react";
import { requestMutation } from "@/lib/client/api";
import type { SalesConfig } from "@/lib/proposals/config";
import { messageBody, messageKinds, renderMessage, type MessageKind } from "@/lib/proposals/messages";

const labels: Record<MessageKind, string> = { no_site: "Nenhum site identificado na verificação", social_only: "Redes sociais observadas", site_issues: "Site próprio / diagnóstico", followup_d2: "Follow-up D+2", followup_d5: "Follow-up D+5" };
export function SalesSettingsPanel({ agencyName }: { agencyName: string }) {
  const [config, setConfig] = useState<SalesConfig | null>(null);
  const [kind, setKind] = useState<MessageKind>("no_site");
  const [key, setKey] = useState("");
  const [configured, setConfigured] = useState(false);
  const [clear, setClear] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void fetch("/api/sales/settings").then(async (response) => {
    if (!response.ok) throw new Error("Não foi possível carregar os preços e modelos.");
    const data = await response.json() as { config: SalesConfig; pixConfigured: boolean }; setConfig(data.config); setConfigured(data.pixConfigured);
  }).catch((error: unknown) => setError(error instanceof Error ? error.message : "Não foi possível carregar as vendas.")); }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/sales/settings", "PUT", { config, pixKey: key, clearPix: clear });
      const data = await response.json() as { config?: SalesConfig; pixConfigured?: boolean; error?: { message: string } };
      if (!response.ok || !data.config) throw new Error(data.error?.message ?? "Confira os dados de vendas.");
      setConfig(data.config); setConfigured(Boolean(data.pixConfigured)); setKey(""); setClear(false); setNotice("Preços, Pix e modelos salvos neste computador.");
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível salvar."); } finally { setBusy(false); }
  }
  if (!config) return <section className="settings-card"><h2>Preços e mensagens</h2><p>{error || "Carregando configurações de vendas…"}</p></section>;
  const template = config.messages[kind];
  const previewValues = { nome_negocio: "seu negócio", cidade: "sua cidade", motivos: "os sinais reais do diagnóstico", nome_agencia: agencyName || "sua agência" };
  const preview = messageBody(template.short, previewValues, null);
  function updateTemplate(field: "short" | "email" | "subject", value: string) { setConfig((current) => current ? { ...current, messages: { ...current.messages, [kind]: { ...current.messages[kind], [field]: value } } } : current); }
  return <section className="settings-card sales-settings"><h2>Preços, Pix e mensagens</h2><p className="muted-copy">Os preços iniciais são apenas um ponto de partida. Ajuste-os à sua oferta antes de criar uma proposta.</p>
    <form onSubmit={(event) => void save(event)}>
      <div className="price-catalog">{config.catalog.map((item, index) => <label className="field-label" key={index}>{item.name} (R$){item.billing === "monthly" ? " / mês" : item.billing === "annual" ? " / ano" : ""}<input type="number" min="0" max="1000000" step="0.01" value={item.unitCents / 100} onChange={(event) => { const cents = Math.round(Number(event.currentTarget.value) * 100); setConfig({ ...config, catalog: config.catalog.map((row, i) => i === index ? { ...row, unitCents: cents } : row) }); }} /></label>)}</div>
      <div className="settings-divider" /><h3>Recebimento por Pix</h3><p className="muted-copy">Opcional. A proposta exibe o Pix da implantação. Confira os dados antes de compartilhar.</p>
      <div className="entry-form"><label className="field-label">Tipo de chave Pix<select value={config.pix.type} onChange={(event) => setConfig({ ...config, pix: { ...config.pix, type: event.currentTarget.value as SalesConfig["pix"]["type"] } })}>{[["cpf", "CPF"], ["cnpj", "CNPJ"], ["email", "E-mail"], ["phone", "Telefone +55"], ["random", "Aleatória"]].map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
        <label className="field-label">Chave Pix<input aria-label="Chave Pix" value={key} onChange={(event) => setKey(event.currentTarget.value)} autoComplete="off" maxLength={100} /><small>{configured ? "Chave salva. Deixe vazio para manter." : "Nenhuma chave configurada."}</small></label>
        <label className="field-label">Nome do recebedor<input value={config.pix.receiver} maxLength={100} onChange={(event) => setConfig({ ...config, pix: { ...config.pix, receiver: event.currentTarget.value } })} /></label>
        <label className="field-label">Cidade do recebedor<input value={config.pix.city} maxLength={100} onChange={(event) => setConfig({ ...config, pix: { ...config.pix, city: event.currentTarget.value } })} /></label>
      </div>{configured && <label className="toggle-row"><span>Remover a chave Pix salva</span><input type="checkbox" checked={clear} onChange={(event) => setClear(event.currentTarget.checked)} /></label>}
      <div className="settings-divider" /><h3>Modelos de mensagem</h3><p className="muted-copy">Variáveis: {"{nome_negocio}, {cidade}, {motivos}, {nome_agencia}, {link_demo}"}. Mantenha a frase da prévia em uma linha com {"{link_demo}"}; ela só aparece com um endereço público salvo no site. O aviso de saída é sempre incluído.</p>
      <label className="field-label">Situação do modelo<select value={kind} onChange={(event) => setKind(event.currentTarget.value as MessageKind)}>{messageKinds.map((value) => <option value={value} key={value}>{labels[value]}</option>)}</select></label>
      <div className="sales-template-fields"><label className="field-label">Modelo curto para WhatsApp<textarea rows={5} value={template.short} onChange={(event) => updateTemplate("short", event.currentTarget.value)} /></label><label className="field-label">Assunto do e-mail<input value={template.subject} onChange={(event) => updateTemplate("subject", event.currentTarget.value)} /></label><label className="field-label">Modelo de e-mail<textarea rows={6} value={template.email} onChange={(event) => updateTemplate("email", event.currentTarget.value)} /></label></div>
      <details className="message-preview"><summary>Pré-visualização com rótulos ilustrativos</summary><h4>WhatsApp</h4><p>{preview}</p><h4>E-mail</h4><strong>{renderMessage(template.subject, previewValues, null)}</strong><p>{messageBody(template.email, previewValues, null)}</p></details>
      {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="form-success" role="status">{notice}</p>}
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar preços e modelos"}</button>
    </form>
  </section>;
}

