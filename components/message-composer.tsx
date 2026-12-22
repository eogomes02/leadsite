"use client";
import { useEffect, useState } from "react";
import { requestMutation } from "@/lib/client/api";

type Preview = { text: string; subject: string; href: string | null; contactAllowed: boolean; blocked: boolean };
export function MessageComposer({ leadId, contactAllowed }: { leadId: string; contactAllowed: boolean }) {
  const [channel, setChannel] = useState("whatsapp");
  const [template, setTemplate] = useState("abordagem");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [preparedLink, setPreparedLink] = useState<string | null>(null);
  useEffect(() => {
    const preferred = new URLSearchParams(window.location.search).get("message");
    if (preferred === "followup_d2" || preferred === "followup_d5") {
      setTemplate(preferred);
      document.getElementById("lead-message")?.scrollIntoView({ block: "start" });
    }
  }, []);
  useEffect(() => {
    let active = true;
    void fetch(`/api/leads/${encodeURIComponent(leadId)}/message?channel=${channel}&template=${template}`).then(async (response) => {
      const data = await response.json() as Preview & { error?: { message: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível carregar a mensagem.");
      if (active) { setPreview(data); setError(""); setPreparedLink(null); }
    }).catch((error: unknown) => { if (active) setError(error instanceof Error ? error.message : "Falha ao preparar mensagem."); });
    return () => { active = false; };
  }, [leadId, channel, template]);
  async function prepare(action: "copy" | "open") {
    setBusy(true); setError(""); setNotice(""); setPreparedLink(null);
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(leadId)}/message`, "POST", { channel, template });
      const data = await response.json() as Preview & { error?: { message: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "A ação de contato foi bloqueada.");
      setPreview(data);
      if (action === "copy") {
        try { await navigator.clipboard.writeText(channel === "email" ? `Assunto: ${data.subject}\n\n${data.text}` : data.text); }
        catch { throw new Error("O navegador bloqueou a área de transferência. A preparação foi registrada; selecione e copie o texto exibido acima. Nenhuma mensagem foi enviada."); }
        setNotice("Mensagem copiada e preparação registrada no histórico.");
      }
      else if (data.href) { setPreparedLink(data.href); window.open(data.href, "_blank", "noopener,noreferrer"); setNotice("Mensagem preparada. Se a janela não abriu, use o link abaixo."); }
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível preparar a mensagem."); } finally { setBusy(false); }
  }
  return <section id="lead-message" className="detail-card message-composer"><div className="detail-card-heading"><div><span className="eyebrow">ABORDAGEM</span><h2>Preparar mensagem</h2></div></div>
    <div className="entry-form"><label className="field-label">Canal da mensagem<select value={channel} onChange={(event) => setChannel(event.currentTarget.value)}><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option></select></label><label className="field-label">Momento do contato<select value={template} onChange={(event) => setTemplate(event.currentTarget.value)}><option value="abordagem">Primeiro contato</option><option value="followup_d2">Follow-up D+2</option><option value="followup_d5">Follow-up D+5</option></select></label></div>
    {preview && <><div className="message-preview">{channel === "email" && <strong>{preview.subject}</strong>}<p>{preview.text}</p></div>{!preview.contactAllowed && <p className="muted-copy">{preview.blocked ? "Não contatar: as ações estão bloqueadas." : "Sem contato disponível neste canal. Considere uma visita presencial e copie o endereço no cartão de contato."}</p>}</>}
    <div className="lead-entry-actions"><button type="button" className="button button-secondary" disabled={busy || !contactAllowed || !preview?.contactAllowed} onClick={() => void prepare("copy")}>Copiar mensagem</button><button type="button" className="button button-primary" disabled={busy || !contactAllowed || !preview?.contactAllowed} onClick={() => void prepare("open")}>{channel === "whatsapp" ? "Abrir no WhatsApp" : "Abrir e-mail"}</button></div>
    {preparedLink && <a className="text-button" href={preparedLink} target="_blank" rel="noopener noreferrer">Abrir mensagem preparada</a>}
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="form-success" role="status">{notice}</p>}
  </section>;
}

