"use client";

import { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, Download, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { requestMutation } from "@/lib/client/api";

type Suppression = { id: string; type: "telefone" | "nome" | "osm_ref"; value: string; reason: string; createdAt: number };
type Backup = { id: string; createdAt: string };

export function CrmSettingsPanel() {
  const [items, setItems] = useState<Suppression[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [type, setType] = useState<Suppression["type"]>("telefone");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [suppressionResponse, backupResponse] = await Promise.all([fetch("/api/suppression", { cache: "no-store" }), fetch("/api/backup", { cache: "no-store" })]);
      const [suppressionData, backupData] = await Promise.all([suppressionResponse.json(), backupResponse.json()]) as [{ items?: Suppression[] }, { items?: Backup[] }];
      if (suppressionResponse.ok) setItems(suppressionData.items ?? []);
      if (backupResponse.ok) setBackups(backupData.items ?? []);
    } catch { setError("Não foi possível carregar os controles de CRM."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function addSuppression(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/suppression", "POST", { type, value, reason });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível adicionar o bloqueio.");
      setValue(""); setReason(""); setNotice("Registro adicionado à lista Não contatar."); await load();
    } catch (addError) { setError(addError instanceof Error ? addError.message : "Não foi possível adicionar o bloqueio."); }
    finally { setBusy(false); }
  }

  async function remove(item: Suppression) {
    if (!window.confirm(`Remover “${item.value}” da lista Não contatar?`)) return;
    const response = await requestMutation(`/api/suppression/${encodeURIComponent(item.id)}`, "DELETE");
    if (!response.ok) { setError("Não foi possível remover o bloqueio."); return; }
    setItems((current) => current.filter((row) => row.id !== item.id));
  }

  async function runBackup(action: "create" | "restore", backupId?: string) {
    if (action === "restore" && !window.confirm("Restaurar este backup substituirá o banco e a pasta de sites atuais. Continuar?")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/backup", "POST", action === "restore" ? { action, backupId } : { action });
      const result = await response.json() as { backup?: Backup; error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível concluir a operação.");
      setNotice(action === "create" ? `Backup criado: ${result.backup?.id ?? "concluído"}.` : "Backup restaurado; a página será recarregada.");
      if (action === "restore") window.setTimeout(() => window.location.reload(), 700);
      else await load();
    } catch (backupError) { setError(backupError instanceof Error ? backupError.message : "Não foi possível concluir a operação."); }
    finally { setBusy(false); }
  }

  async function importSuppression(file: File | undefined) {
    if (!file) return;
    const form = new FormData(); form.set("file", file); setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/suppression/import", "POST", form);
      const result = await response.json() as { imported?: number; duplicates?: number; invalid?: unknown[]; error?: { message?: string } };
      if (!response.ok || result.imported === undefined) throw new Error(result.error?.message ?? "Não foi possível importar a lista.");
      setNotice(`${result.imported} registros importados · ${result.duplicates ?? 0} duplicados · ${result.invalid?.length ?? 0} inválidos.`); await load();
    } catch (importError) { setError(importError instanceof Error ? importError.message : "Não foi possível importar a lista."); }
    finally { setBusy(false); }
  }

  return <>
    <section className="settings-card suppression-settings"><div className="settings-card-heading"><div><h2>Lista Não contatar</h2><p>Correspondências por telefone, nome ou referência OSM bloqueiam as ações de contato.</p></div><ShieldAlert size={19} /></div>
      <form className="suppression-add-form" onSubmit={addSuppression}><label className="field-label">Tipo<select value={type} onChange={(event) => setType(event.currentTarget.value as Suppression["type"])}><option value="telefone">Telefone</option><option value="nome">Nome</option><option value="osm_ref">Referência OSM</option></select></label><label className="field-label">Valor<input required maxLength={500} value={value} onChange={(event) => setValue(event.currentTarget.value)} /></label><label className="field-label">Motivo<input maxLength={500} value={reason} onChange={(event) => setReason(event.currentTarget.value)} /></label><button className="button button-primary" type="submit" disabled={busy}><Plus size={15} />Adicionar</button></form>
      <div className="suppression-toolbar"><a className="button button-secondary" href="/api/suppression/export.csv"><Download size={15} />Exportar lista</a><label className="button button-secondary suppression-upload">Importar lista<input type="file" accept=".csv,text/csv" onChange={(event) => void importSuppression(event.currentTarget.files?.[0])} /></label></div>
      {items.length ? <ul className="suppression-list">{items.map((item) => <li key={item.id}><span><strong>{item.value}</strong><small>{item.type} · {item.reason || "Sem motivo informado"}</small></span><button className="icon-button" type="button" aria-label={`Remover ${item.value}`} onClick={() => void remove(item)}><Trash2 size={15} /></button></li>)}</ul> : <p className="muted-copy">A lista está vazia.</p>}
    </section>
    <section className="settings-card backup-settings"><div className="settings-card-heading"><div><h2>Backup e restauração</h2><p>Cópia local consistente do banco e dos sites gerados.</p></div><ArchiveRestore size={19} /></div><button className="button button-primary" type="button" disabled={busy} onClick={() => void runBackup("create")}>Criar backup agora</button><p className="field-hint">O arquivo <code>data/.secret</code> não entra no backup. Chaves de API cifradas precisarão ser digitadas novamente se esse segredo for perdido.</p>
      {backups.length ? <ul className="backup-list">{backups.map((backup) => <li key={backup.id}><span><strong>{backup.id}</strong><small>Banco e pasta de sites</small></span><button className="button button-secondary" type="button" disabled={busy} onClick={() => void runBackup("restore", backup.id)}>Restaurar</button></li>)}</ul> : <p className="muted-copy">Nenhum backup encontrado.</p>}
    </section>
    {error ? <p className="form-error" role="alert">{error}</p> : null}{notice ? <p className="settings-feedback" role="status">{notice}</p> : null}
  </>;
}

