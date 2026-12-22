"use client";
import { useEffect, useState } from "react";
import { requestMutation } from "@/lib/client/api";
import type { GoogleSettings } from "@/lib/providers/google/settings";
import type { googleUsage } from "@/lib/providers/google/budget";

export type GoogleStatus = { settings: GoogleSettings; keyConfigured: boolean; usage: ReturnType<typeof googleUsage> };
export function GoogleUsageSummary({ usage }: { usage: GoogleStatus["usage"] }) {
  return <div className="google-usage"><div><span>Mês {usage.month}</span><strong>{usage.monthUsed} / {usage.monthlyLimit}</strong><small>{usage.monthRemaining} requisições restantes</small></div><div><span>Dia {usage.day}</span><strong>{usage.dayUsed} / {usage.dailyLimit}</strong><small>{usage.dayRemaining} requisições restantes</small></div><p>Contagem local · {usage.timeZone}. Tentativas com erro também contam. O uso de outras aplicações na sua conta Google não aparece aqui.</p></div>;
}
export function GoogleSettingsPanel() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { void fetch("/api/google/settings", { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error("Não foi possível carregar a configuração Google.");
    setStatus(await response.json() as GoogleStatus);
  }).catch((error: unknown) => setError(error instanceof Error ? error.message : "Falha ao carregar Google Places.")); }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/google/settings", "PUT", { settings: status!.settings, apiKey: key, clearKey: clear });
      const data = await response.json() as GoogleStatus & { error?: { message: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "Confira a chave e as configurações Google.");
      setStatus(data); setKey(""); setClear(false); setNotice("Configuração Google salva. Nenhuma chamada ao Google foi feita.");
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível salvar."); } finally { setBusy(false); }
  }
  return <section className="settings-card google-settings"><h2>Google Places — opcional</h2><p className="muted-copy">As consultas usam sua chave e podem gerar custo na sua conta Google. Os tetos abaixo limitam tentativas deste app; não garantem gratuidade nem limitam gastos de outras aplicações.</p>
    {status ? <form onSubmit={(event) => void save(event)}><GoogleUsageSummary usage={status.usage} />
      <label className="toggle-row"><span><strong>Ativar Google Places</strong><small>Desligado por padrão. A busca sempre pede confirmação.</small></span><input aria-label="Ativar Google Places" type="checkbox" checked={status.settings.enabled} onChange={(event) => setStatus({ ...status, settings: { ...status.settings, enabled: event.currentTarget.checked } })} /></label>
      <label className="field-label">Chave da API Google<input aria-label="Chave da API Google" type="password" autoComplete="new-password" maxLength={200} value={key} onChange={(event) => setKey(event.currentTarget.value)} /><small>{status.keyConfigured ? "Chave cifrada salva. Deixe vazio para manter." : "Nenhuma chave configurada."} Restrinja-a à Places API (New) e, quando possível, ao IP de saída do servidor no Google Cloud.</small></label>
      {status.keyConfigured && <label className="toggle-row"><span>Remover a chave Google salva</span><input type="checkbox" checked={clear} onChange={(event) => setClear(event.currentTarget.checked)} /></label>}
      <div className="google-config-grid"><label className="field-label">Teto mensal de requisições<input type="number" min="0" max="100000" required value={status.settings.monthlyLimit} onChange={(event) => setStatus({ ...status, settings: { ...status.settings, monthlyLimit: Number(event.currentTarget.value) } })} /></label><label className="field-label">Teto diário de requisições<input type="number" min="0" max="10000" required value={status.settings.dailyLimit} onChange={(event) => setStatus({ ...status, settings: { ...status.settings, dailyLimit: Number(event.currentTarget.value) } })} /></label></div>
      <p className="muted-copy">O Google exige termos e política de privacidade públicos do aplicativo que incorporem suas condições. Informe páginas reais, públicas e acessíveis, publicadas em HTTPS. URLs fictícias não bastam; confira o conteúdo antes de ativar o provedor. A consulta exibe apenas uma página, com até 20 resultados temporários, fora do mapa e do CRM.</p>
      <label className="field-label">URL pública dos termos do aplicativo<input type="url" required={status.settings.enabled} pattern="https://.*" value={status.settings.termsUrl} maxLength={2000} onChange={(event) => setStatus({ ...status, settings: { ...status.settings, termsUrl: event.currentTarget.value } })} /></label>
      <label className="field-label">URL pública da política de privacidade<input type="url" required={status.settings.enabled} pattern="https://.*" value={status.settings.privacyUrl} maxLength={2000} onChange={(event) => setStatus({ ...status, settings: { ...status.settings, privacyUrl: event.currentTarget.value } })} /></label>
      <p className="muted-copy">SKU usado: Text Search Pro. Telefone, site, avaliações e fotos não são solicitados. <a href="https://developers.google.com/maps/billing-and-pricing/pricing" target="_blank" rel="noopener noreferrer">Preços oficiais</a> · <a href="https://developers.google.com/maps/documentation/places/web-service/policies" target="_blank" rel="noopener noreferrer">Política de uso e armazenamento</a></p>
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar configuração Google"}</button>
    </form> : <p className="muted-copy">Carregando configuração local…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="form-success" role="status">{notice}</p>}
  </section>;
}

