"use client";
import { GoogleSettingsPanel } from "./google-settings-panel";
import { SalesSettingsPanel } from "./sales-settings-panel";

import { useEffect, useState } from "react";
import { Check, Download, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import type { AppSettings } from "@/lib/db/settings-store";
import { requestMutation, updateThemePreference } from "@/lib/client/api";
import { SourceStatusPanel } from "@/components/source-status";
import { CrmSettingsPanel } from "@/components/crm-settings-panel";

type SettingsResponse = { settings: AppSettings; pinEnabled: boolean };
type ChromiumStatus = "not-installed" | "installing" | "installed" | "failed";

const emptySettings: AppSettings = {
  agencyName: "", agencyWhatsapp: "", agencyEmail: "", agencyCity: "",
  nominatimContact: "", followupsEnabled: true, followupD2Days: 2, followupD5Days: 5,
  monthlyGoalCents: 0, theme: "auto", onboardingComplete: false,
};

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings>(emptySettings);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [chromiumStatus, setChromiumStatus] = useState<ChromiumStatus>("not-installed");

  useEffect(() => {
    void loadSettings();
    void loadChromiumStatus();
  }, []);

  useEffect(() => {
    if (chromiumStatus !== "installing") return;
    const timer = window.setInterval(() => { void loadChromiumStatus(); }, 2500);
    return () => window.clearInterval(timer);
  }, [chromiumStatus]);

  async function loadSettings() {
    setError("");
    try {
      const response = await fetch("/api/settings", { cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível carregar as preferências.");
      const result = await response.json() as SettingsResponse;
      setSettings(result.settings);
      setPinEnabled(result.pinEnabled);
      updateThemePreference(result.settings.theme);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar as preferências.");
    } finally { setLoading(false); }
  }

  async function loadChromiumStatus() {
    try {
      const response = await fetch("/api/system/chromium", { cache: "no-store" });
      if (response.ok) {
        const result = await response.json() as { status: ChromiumStatus };
        setChromiumStatus(result.status);
      }
    } catch { setChromiumStatus("failed"); }
  }

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestMutation("/api/settings", "PUT", settings);
      const result = await response.json() as { settings?: AppSettings; error?: { message?: string } };
      if (!response.ok || !result.settings) throw new Error(result.error?.message ?? "Não foi possível salvar as preferências.");
      setSettings(result.settings);
      updateThemePreference(result.settings.theme);
      setNotice("Preferências salvas neste computador.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Não foi possível salvar as preferências.");
    } finally { setBusy(false); }
  }

  async function updatePin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const payload = pinEnabled ? { action: "disable", pin: currentPin } : { action: "enable", pin, confirmation };
    try {
      const response = await requestMutation("/api/pin", "POST", payload);
      const result = await response.json() as { pinEnabled?: boolean; error?: { message?: string } };
      if (!response.ok || result.pinEnabled === undefined) throw new Error(result.error?.message ?? "Não foi possível atualizar o PIN.");
      setPinEnabled(result.pinEnabled);
      setPin("");
      setConfirmation("");
      setCurrentPin("");
      setNotice(result.pinEnabled ? "Bloqueio por PIN ativado." : "Bloqueio por PIN desativado.");
    } catch (pinError) {
      setError(pinError instanceof Error ? pinError.message : "Não foi possível atualizar o PIN.");
    } finally { setBusy(false); }
  }

  async function installChromium() {
    setBusy(true);
    setError("");
    try {
      const response = await requestMutation("/api/system/chromium", "POST", { install: true });
      const result = await response.json() as { status?: ChromiumStatus; error?: { message?: string } };
      if (!response.ok || !result.status) throw new Error(result.error?.message ?? "Não foi possível iniciar a instalação.");
      setChromiumStatus(result.status);
      setNotice("A instalação do Chromium começou. Esta janela pode levar alguns minutos.");
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : "Não foi possível instalar o Chromium.");
    } finally { setBusy(false); }
  }

  if (loading) return <div className="section-page"><span className="eyebrow">PREFERÊNCIAS</span><h1>Ajustes</h1><div className="inline-note"><LoaderCircle className="spin" size={16} /> Carregando configurações locais…</div></div>;
  if (error && !settings.onboardingComplete) return <div className="section-page"><span className="eyebrow">PREFERÊNCIAS</span><h1>Ajustes</h1><p className="form-error" role="alert">{error}</p><button className="button button-secondary" type="button" onClick={() => void loadSettings()}>Tentar novamente</button></div>;

  return (
    <div className="section-page settings-page">
      <div className="page-title-row"><div><span className="eyebrow">PREFERÊNCIAS LOCAIS</span><h1>Ajustes</h1></div></div>
      <form onSubmit={saveSettings} className="settings-card">
        <div className="settings-card-heading"><div><h2>Perfil da agência</h2><p>Usado nas telas e nos materiais que você criar.</p></div><span className="settings-icon"><ShieldCheck size={19} /></span></div>
        <div className="settings-form-grid">
          <label className="field-label">Nome da agência<input maxLength={100} required value={settings.agencyName} onChange={(event) => setSettings({ ...settings, agencyName: event.target.value })} /></label>
          <label className="field-label">Cidade<input maxLength={100} value={settings.agencyCity} onChange={(event) => setSettings({ ...settings, agencyCity: event.target.value })} /></label>
          <label className="field-label">WhatsApp<input inputMode="tel" maxLength={30} value={settings.agencyWhatsapp} onChange={(event) => setSettings({ ...settings, agencyWhatsapp: event.target.value })} /></label>
          <label className="field-label">E-mail público<input type="email" value={settings.agencyEmail} onChange={(event) => setSettings({ ...settings, agencyEmail: event.target.value })} /></label>
        </div>
        <div className="settings-divider" />
        <label className="field-label">E-mail de contato do Nominatim<input type="email" value={settings.nominatimContact} onChange={(event) => setSettings({ ...settings, nominatimContact: event.target.value })} /></label>
        <p className="field-hint">A busca por texto exige este contato para identificar o aplicativo. Você também pode buscar por latitude e longitude sem preencher o campo.</p>
        <label className="field-label theme-select">Aparência<select aria-label="Aparência" value={settings.theme} onChange={(event) => setSettings({ ...settings, theme: event.target.value as AppSettings["theme"] })}><option value="auto">Automática</option><option value="light">Clara</option><option value="dark">Escura</option></select></label>
        <div className="settings-divider" />
        <div className="settings-card-heading"><div><h2>CRM e acompanhamento</h2><p>Configure lembretes e sua meta mensal de receita fechada.</p></div></div>
        <label className="toggle-row"><span><strong>Follow-ups automáticos</strong><small>Criar tarefas quando um lead passar para Contatado.</small></span><input type="checkbox" checked={settings.followupsEnabled} onChange={(event) => setSettings({ ...settings, followupsEnabled: event.target.checked })} /></label>
        <div className="settings-form-grid followup-grid">
          <label className="field-label">Primeiro follow-up (dias)<input type="number" min="1" max="30" value={settings.followupD2Days} onChange={(event) => setSettings({ ...settings, followupD2Days: Number(event.target.value) })} /></label>
          <label className="field-label">Segundo follow-up (dias)<input type="number" min="2" max="60" value={settings.followupD5Days} onChange={(event) => setSettings({ ...settings, followupD5Days: Number(event.target.value) })} /></label>
        </div>
        <label className="field-label goal-setting-field">Meta mensal (R$)<input type="number" min="0" max="1000000" step="0.01" value={settings.monthlyGoalCents / 100} onChange={(event) => setSettings({ ...settings, monthlyGoalCents: Math.round(Number(event.target.value) * 100) })} /></label>
        <div className="settings-actions"><span className="settings-feedback" role="status">{notice}</span><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Salvando…" : <><Check size={16} /> Salvar ajustes</>}</button></div>
      </form>

      <section className="settings-card">
        <div className="settings-card-heading"><div><h2>Bloqueio por PIN</h2><p>Protege a interface quando alguém abrir o aplicativo.</p></div><span className="settings-icon"><LockKeyhole size={19} /></span></div>
        <form onSubmit={updatePin} className="pin-form">
          {pinEnabled ? <>
            <label className="field-label">PIN atual<input required inputMode="numeric" maxLength={8} pattern="[0-9]{4,8}" type="password" value={currentPin} onChange={(event) => setCurrentPin(event.target.value)} /></label>
            <button className="button button-secondary" type="submit" disabled={busy}>{busy ? "Salvando…" : "Desativar PIN"}</button>
          </> : <>
            <label className="field-label">Novo PIN<input required inputMode="numeric" maxLength={8} minLength={4} pattern="[0-9]{4,8}" type="password" value={pin} onChange={(event) => setPin(event.target.value)} /></label>
            <label className="field-label">Confirme o PIN<input required inputMode="numeric" maxLength={8} minLength={4} pattern="[0-9]{4,8}" type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
            <button className="button button-secondary" type="submit" disabled={busy}>{busy ? "Salvando…" : "Ativar bloqueio"}</button>
          </>}
        </form>
        <p className="field-hint">Após erros, o tempo de espera aumenta automaticamente. O PIN é armazenado como hash scrypt e nunca pode ser recuperado.</p>
      </section>

      <section className="settings-card quality-card">
        <div className="settings-card-heading"><div><h2>Verificador de qualidade</h2><p>O Chromium permite executar checagens completas no Estúdio.</p></div><span className="settings-icon"><Download size={19} /></span></div>
        <div className="quality-status" role="status"><span className={`quality-dot ${chromiumStatus}`} />{chromiumLabel(chromiumStatus)}</div>
        <button className="button button-secondary" type="button" onClick={() => void installChromium()} disabled={busy || chromiumStatus === "installed" || chromiumStatus === "installing"}>
          {chromiumStatus === "installing" ? <><LoaderCircle className="spin" size={16} /> Instalando…</> : chromiumStatus === "installed" ? <><Check size={16} /> Verificador instalado</> : "Instalar verificador de qualidade"}
        </button>
        <p className="field-hint">Sem Chromium, o Estúdio usa as verificações internas e marca Lighthouse como não verificado.</p>
      </section>

      <SourceStatusPanel />
      <GoogleSettingsPanel />
      <SalesSettingsPanel agencyName={settings.agencyName} />

      <CrmSettingsPanel />

      <section className="privacy-note"><ShieldCheck size={17} /><p>Os dados ficam neste computador. Informações de negócios vêm de fontes públicas do OpenStreetMap; você é responsável pela finalidade e base legal do contato. Identifique-se, fale com moderação, ofereça saída e evite envio em massa. Consultas ao OpenStreetMap e análises de sites enviam apenas as requisições necessárias. Nenhuma mensagem é enviada automaticamente.</p></section>
      {error && <p className="form-error settings-error" role="alert">{error}</p>}
    </div>
  );
}

function chromiumLabel(status: ChromiumStatus) {
  if (status === "installed") return "Chromium instalado; as checagens completas estão disponíveis.";
  if (status === "installing") return "Instalação em andamento. O Estúdio continuará com verificações internas até terminar.";
  if (status === "failed") return "A instalação não terminou. Você pode tentar novamente.";
  return "Não instalado. O Estúdio usará o substituto interno.";
}

