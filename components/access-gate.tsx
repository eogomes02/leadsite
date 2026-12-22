"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import type { AppSettings } from "@/lib/db/settings-store";
import { requestMutation, updateThemePreference } from "@/lib/client/api";

type SettingsResponse = { settings: AppSettings; pinEnabled: boolean; demoMode?: boolean };
type AccessMode = "loading" | "setup" | "pin" | "ready" | "error";

export function AccessGate({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<AccessMode>("loading");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [step, setStep] = useState(0);
  const [profile, setProfile] = useState({ agencyName: "", agencyWhatsapp: "", agencyEmail: "", agencyCity: "", nominatimContact: "" });
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadSettings();
  }, []);

  async function loadSettings() {
    try {
      const status = await fetch("/api/pin", { cache: "no-store" });
      if (!status.ok) throw new Error("Não foi possível consultar o bloqueio local.");
      const access = await status.json() as { pinEnabled: boolean; unlocked: boolean };
      if (access.pinEnabled && !access.unlocked) { setMode("pin"); return; }
      const response = await fetch("/api/settings", { cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível carregar as preferências locais.");
      const result = await response.json() as SettingsResponse;
      setDemoMode(Boolean(result.demoMode));
      setSettings(result.settings);
      setProfile({
        agencyName: result.settings.agencyName,
        agencyWhatsapp: result.settings.agencyWhatsapp,
        agencyEmail: result.settings.agencyEmail,
        agencyCity: result.settings.agencyCity,
        nominatimContact: result.settings.nominatimContact,
      });
      updateThemePreference(result.settings.theme);
      setMode(!result.settings.onboardingComplete ? "setup" : "ready");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível abrir o LeadSite.");
      setMode("error");
    }
  }

  async function finishSetup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    if (step < 2) { setStep((current) => current + 1); return; }
    setBusy(true);
    setMessage("");
    try {
      const nextSettings: AppSettings = { ...settings, ...profile, onboardingComplete: true };
      const response = await requestMutation("/api/settings", "PUT", nextSettings);
      if (!response.ok) throw new Error("Não foi possível salvar o perfil. Confira os dados e tente novamente.");
      setSettings(nextSettings);
      setMode("ready");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível salvar as preferências.");
    } finally { setBusy(false); }
  }

  async function unlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await requestMutation("/api/pin", "POST", { action: "verify", pin });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível validar o PIN.");
      await loadSettings();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "PIN incorreto.");
      setPin("");
    } finally { setBusy(false); }
  }

  if (mode === "ready") return <>{demoMode && <aside className="inline-note" role="note">DEMONSTRAÇÃO · Dados fictícios, sem contatos reais. Banco separado do CRM principal.</aside>}{children}</>;
  if (mode === "loading") return <div className="access-overlay" role="status"><span className="loading-pip" />Abrindo seu espaço local…</div>;

  return (
    <div className="access-overlay">
      <div className="access-dialog" role="dialog" aria-modal="true" aria-labelledby="access-title" ref={dialogRef} onKeyDown={trapTab}>
        {mode === "setup" && settings ? (
          <form onSubmit={finishSetup}>
            <div className="wizard-brand"><span className="brand-mark"><ShieldCheck size={18} /></span>Primeiro acesso</div>
            <div className="wizard-progress" aria-label={`Etapa ${step + 1} de 3`}><span style={{ width: `${((step + 1) / 3) * 100}%` }} /></div>
            <span className="eyebrow">ETAPA {step + 1} DE 3</span>
            {step === 0 ? <>
              <h1 id="access-title">Conte um pouco sobre sua agência</h1>
              <p>Esses dados ficam somente neste computador e podem ser alterados em Ajustes.</p>
              <label className="field-label">Nome da agência<input required autoFocus maxLength={100} value={profile.agencyName} onChange={(event) => updateProfile("agencyName", event.target.value)} /></label>
              <div className="field-row">
                <label className="field-label">Cidade<input maxLength={100} value={profile.agencyCity} onChange={(event) => updateProfile("agencyCity", event.target.value)} /></label>
                <label className="field-label">WhatsApp<input inputMode="tel" maxLength={30} placeholder="DDD + número" value={profile.agencyWhatsapp} onChange={(event) => updateProfile("agencyWhatsapp", event.target.value)} /></label>
              </div>
              <label className="field-label">E-mail público (opcional)<input type="email" value={profile.agencyEmail} onChange={(event) => updateProfile("agencyEmail", event.target.value)} /></label>
            </> : step === 1 ? <>
              <h1 id="access-title">Contato para o OpenStreetMap</h1>
              <p>O Nominatim exige um User-Agent identificado. Sem e-mail, você ainda pode buscar usando latitude e longitude.</p>
              <label className="field-label">E-mail de contato para as consultas<input type="email" autoFocus value={profile.nominatimContact} onChange={(event) => updateProfile("nominatimContact", event.target.value)} /></label>
              <div className="inline-note"><ShieldCheck size={16} /> A busca por texto ficará disponível após informar um e-mail válido.</div>
            </> : <>
              <div className="wizard-illustration"><Sparkles size={23} /></div>
              <h1 id="access-title">Pronto para começar</h1>
              <p>Você pode usar o LeadSite sem IA. Nenhum dado será enviado a um provedor de IA; essa configuração é opcional e aparecerá mais adiante.</p>
              <div className="inline-note"><LockKeyhole size={16} /> Seus dados e chaves permanecem neste computador. Os dados de negócios vêm do OpenStreetMap; você é responsável pela finalidade e base legal do contato. Identifique-se, fale com moderação, ofereça uma forma de saída e não envie mensagens em massa.</div>
            </>}
            {message && <p className="form-error" role="alert">{message}</p>}
            <div className="wizard-actions">
              {step > 0 && <button className="button button-secondary" type="button" onClick={() => setStep((current) => current - 1)}><ArrowLeft size={16} /> Voltar</button>}
              <button className="button button-primary" type="submit" disabled={busy}>
                {busy ? "Salvando…" : step === 2 ? "Concluir e abrir o painel" : <>Continuar <ArrowRight size={16} /></>}
              </button>
            </div>
          </form>
        ) : mode === "pin" ? (
          <form onSubmit={unlock}>
            <div className="wizard-illustration"><LockKeyhole size={23} /></div>
            <h1 id="access-title">LeadSite bloqueado</h1>
            <p>Digite seu PIN para continuar. A espera aumenta após tentativas incorretas.</p>
            <label className="field-label">PIN<input autoFocus inputMode="numeric" maxLength={8} pattern="[0-9]{4,8}" required type="password" value={pin} onChange={(event) => setPin(event.target.value)} /></label>
            {message && <p className="form-error" role="alert">{message}</p>}
            <button className="button button-primary button-wide" type="submit" disabled={busy}>{busy ? "Verificando…" : "Desbloquear"}</button>
          </form>
        ) : (
          <div>
            <div className="wizard-illustration"><ShieldCheck size={23} /></div>
            <h1 id="access-title">Não foi possível abrir as preferências</h1>
            <p>{message}</p>
            <button className="button button-primary" type="button" onClick={() => { setMode("loading"); void loadSettings(); }}>Tentar novamente</button>
          </div>
        )}
      </div>
    </div>
  );

  function updateProfile(key: keyof typeof profile, value: string) {
    setProfile((current) => ({ ...current, [key]: value }));
  }

  function trapTab(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const elements = dialogRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])");
    if (!elements?.length) return;
    const first = elements[0];
    const last = elements[elements.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
}

