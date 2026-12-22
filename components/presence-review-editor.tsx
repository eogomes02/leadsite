"use client";
import { useEffect, useId, useRef, useState } from "react";
import { presenceLabels, type PresenceReview, type PresenceReviewInput, type PresenceState } from "@/lib/scoring/presence-review";
import { presenceSearchUrl } from "@/lib/client/presence-search";
export function PresenceReviewEditor({ name, city, suburb, review, busy, onSave }: { name: string; city: string | null; suburb: string | null; review?: PresenceReview | null | undefined; busy: boolean; onSave: (value: PresenceReviewInput) => Promise<void> }) {
  const form = useRef<HTMLDetailsElement>(null);
  const id = useId(), [state, setState] = useState<PresenceState>(review?.state ?? "unverified"), [url, setUrl] = useState(review?.url ?? ""), [error, setError] = useState<string | null>(null);
  useEffect(() => { setState(review?.state ?? "unverified"); setUrl(review?.url ?? ""); setError(null); }, [review]);
  async function save() { setError(null); try { await onSave({ state, url: state === "own_site" && url.trim() ? url.trim() : null }); if (form.current) form.current.open = false; } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível registrar a verificação."); } }
  return <div className="presence-review-editor"><a href={presenceSearchUrl(name, city, suburb)} target="_blank" rel="noopener noreferrer">Conferir presença online ↗</a>
    {review ? <small>{review.state === "unverified" ? "Marcado como não verificado" : presenceLabels[review.state]} em {new Date(review.reviewedAt).toLocaleString("pt-BR")}{review.origin === "legacy" && " · registro anterior, sem URL confirmada"}</small> : <small>Ainda não verificado</small>}
    {review?.url && <a href={review.url} target="_blank" rel="noopener noreferrer">Abrir URL registrada ↗</a>}
    <details ref={form} className="presence-review-form"><summary>Registrar / editar verificação</summary>
      <p>Abrir o Google não confirma nada. Confira os resultados e registre sua observação; o app não faz raspagem.</p>
      <label htmlFor={id}>Resultado da verificação</label><select id={id} value={state} disabled={busy} onChange={(e) => setState(e.currentTarget.value as PresenceState)}>{Object.entries(presenceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      {state === "own_site" && <label>URL do site encontrado (opcional)<input type="url" value={url} maxLength={2048} disabled={busy} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://" /></label>}
      <button className="button button-secondary" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Registrando…" : "Registrar verificação"}</button>
      <small>“Nenhum site identificado” descreve uma pesquisa pontual, não prova que um site inexiste.</small>{error && <p className="form-error" role="alert">{error}</p>}
    </details>
  </div>;
}

