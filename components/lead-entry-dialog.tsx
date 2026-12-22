"use client";

import { useState } from "react";
import { Check, FileUp, Plus, X } from "lucide-react";
import { requestMutation } from "@/lib/client/api";
import { categoryLabels, type CategoryId } from "./search-types";

const fields = [
  ["name", "Nome", true], ["category", "Categoria", false], ["street", "Rua", false], ["houseNumber", "Número", false],
  ["suburb", "Bairro", false], ["city", "Cidade", false], ["postcode", "CEP", false], ["phone", "Telefone", false],
  ["whatsapp", "WhatsApp", false], ["email", "E-mail", false], ["website", "Site", false], ["facebook", "Facebook", false],
  ["instagram", "Instagram", false], ["openingHours", "Horário", false], ["notes", "Observações", false],
] as const;
type CsvMapping = Partial<Record<(typeof fields)[number][0], string>>;
type Preview = { headers: string[]; rows: string[][]; suggestedMapping: CsvMapping; encoding: string; delimiter: string };

export function LeadEntryActions({ onSaved }: { onSaved: () => void }) {
  const [mode, setMode] = useState<"manual" | "csv" | null>(null);
  return <>
    <div className="lead-entry-actions"><button className="button button-primary" type="button" onClick={() => setMode("manual")}><Plus size={16} />Adicionar lead</button><button className="button button-secondary" type="button" onClick={() => setMode("csv")}><FileUp size={16} />Importar CSV</button><a className="button button-secondary" href="/api/export/leads.csv">Exportar CSV</a></div>
    {mode === "manual" ? <ManualLeadDialog onClose={() => setMode(null)} onSaved={() => { setMode(null); onSaved(); }} /> : null}
    {mode === "csv" ? <CsvImportDialog onClose={() => setMode(null)} onSaved={onSaved} /> : null}
  </>;
}

export function ManualLeadDialog({ onClose, onSaved, independent = false }: { onClose: () => void; onSaved: () => void; independent?:boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    const payload = Object.fromEntries([...data.entries()].map(([key, value]) => [key, String(value).trim()]));
    try {
      const response = await requestMutation("/api/leads/manual", "POST", payload);
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível cadastrar o lead.");
      onSaved();
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : "Não foi possível cadastrar o lead."); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" role="presentation"><section className="entry-dialog" role="dialog" aria-modal="true" aria-labelledby="manual-lead-title"><header><div><span className="eyebrow">CADASTRO MANUAL</span><h2 id="manual-lead-title">Adicionar lead</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="Fechar"><X size={17} /></button></header>
    {independent && <p className="muted-copy">Formulário vazio. Digite somente dados obtidos de forma independente, diretamente do negócio ou do site dele. Não copie nomes, contatos, endereços ou outros conteúdos do Google. Nenhum dado do resultado foi transferido.</p>}
    <form autoComplete={independent ? "off" : undefined} onSubmit={submit} className="entry-form"><div className="entry-form-grid">
      <label className="field-label">Nome do negócio<input name="name" required maxLength={500} /></label>
      <label className="field-label">Categoria<select name="category" defaultValue="outros">{(Object.entries(categoryLabels) as [CategoryId, string][]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {fields.slice(2).map(([name, label]) => name === "notes" ? <label className="field-label entry-wide" key={name}>{label}<textarea name={name} rows={3} maxLength={5000} /></label> : <label className="field-label" key={name}>{label}<input name={name} maxLength={name === "website" ? 2048 : 1000} /></label>)}
    </div>{error ? <p className="form-error" role="alert">{error}</p> : null}<footer><button className="button button-secondary" type="button" onClick={onClose}>Cancelar</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Salvando…" : <><Check size={15} />Salvar lead</>}</button></footer></form>
  </section></div>;
}

function CsvImportDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<CsvMapping>({});
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function previewFile(selected: File | null) {
    setFile(selected); setPreview(null); setReport(""); setError(""); if (!selected) return;
    const form = new FormData(); form.set("file", selected); form.set("mode", "preview"); setBusy(true);
    try {
      const response = await requestMutation("/api/leads/import", "POST", form);
      const result = await response.json() as Preview & { error?: { message?: string } };
      if (!response.ok || !result.headers) throw new Error(result.error?.message ?? "Não foi possível ler o arquivo.");
      setPreview(result); setMapping(result.suggestedMapping);
    } catch (previewError) { setError(previewError instanceof Error ? previewError.message : "Não foi possível ler o arquivo."); }
    finally { setBusy(false); }
  }
  async function importRows() {
    if (!file) return;
    if (!mapping.name) { setError("Mapeie a coluna do nome do negócio."); return; }
    const form = new FormData(); form.set("file", file); form.set("mode", "import"); form.set("mapping", JSON.stringify(mapping)); setBusy(true); setError("");
    try {
      const response = await requestMutation("/api/leads/import", "POST", form);
      const result = await response.json() as { imported?: number; duplicates?: number; invalid?: { line: number; reason: string }[]; error?: { message?: string } };
      if (!response.ok || result.imported === undefined) throw new Error(result.error?.message ?? "Não foi possível importar o arquivo.");
      setReport(`${result.imported} importados · ${result.duplicates ?? 0} duplicados · ${result.invalid?.length ?? 0} inválidos`);
      onSaved();
    } catch (importError) { setError(importError instanceof Error ? importError.message : "Não foi possível importar o arquivo."); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" role="presentation"><section className="entry-dialog csv-dialog" role="dialog" aria-modal="true" aria-labelledby="csv-import-title"><header><div><span className="eyebrow">IMPORTAÇÃO LOCAL</span><h2 id="csv-import-title">Importar CSV</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="Fechar"><X size={17} /></button></header>
    <label className="field-label">Arquivo CSV<input type="file" accept=".csv,text/csv" onChange={(event) => void previewFile(event.currentTarget.files?.[0] ?? null)} /></label>
    {busy ? <p className="inline-note" role="status">Lendo o arquivo…</p> : null}
    {preview ? <><p className="field-hint">{preview.rows.length} primeiras linhas · {preview.encoding.toUpperCase()} · separador {preview.delimiter === ";" ? "ponto e vírgula" : "vírgula"}</p><div className="csv-mapping-grid">{fields.map(([key, label]) => <label className="field-label" key={key}>{label}{key === "category" || key === "notes" ? " (opcional)" : ""}<select value={mapping[key] ?? ""} onChange={(event) => setMapping((current) => ({ ...current, [key]: event.currentTarget.value || undefined }))}><option value="">Não importar</option>{preview.headers.map((header) => <option value={header} key={header}>{header}</option>)}</select></label>)}</div><div className="csv-preview-table"><table><thead><tr>{preview.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{preview.rows.slice(0, 5).map((row, index) => <tr key={index}>{preview.headers.map((header, cellIndex) => <td key={`${index}-${header}`}>{row[cellIndex]}</td>)}</tr>)}</tbody></table></div></> : null}
    {error ? <p className="form-error" role="alert">{error}</p> : null}{report ? <p className="settings-feedback" role="status">{report}</p> : null}<footer><button className="button button-secondary" type="button" onClick={onClose}>Fechar</button><button className="button button-primary" type="button" onClick={() => void importRows()} disabled={!preview || busy}>{busy ? "Importando…" : "Importar negócios"}</button></footer>
  </section></div>;
}

