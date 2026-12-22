"use client";
import { useEffect, useState } from "react";
import { presenceLabels, type PresenceReview } from "@/lib/scoring/presence-review";
export function PresenceHistory({ osmRef, revision }: { osmRef: string; revision: number | undefined }) {
  const [open, setOpen] = useState(false), [items, setItems] = useState<{ id: number; review: PresenceReview }[]>([]), [total, setTotal] = useState(0), [error, setError] = useState<string | null>(null), [loading, setLoading] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); setLoading(true); setError(null);
    void fetch(`/api/osm-local/presence?osmRef=${encodeURIComponent(osmRef)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).then(async response => {
      const body = await response.json(); if (!response.ok) throw new Error(body.error?.message ?? "Não foi possível carregar o histórico.");
      if (!controller.signal.aborted) { setItems(body.items); setTotal(body.total); }
    }).catch(() => { if (!controller.signal.aborted) setError("Não foi possível carregar o histórico. As verificações confirmadas continuam no banco."); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, osmRef, revision, retry]);
  return <details className="triage-history" onToggle={event => setOpen(event.currentTarget.open)}><summary>Histórico de verificações</summary>
    {loading ? <p role="status">Carregando histórico…</p> : error ? <p role="alert">{error} <button className="button button-secondary" onClick={() => setRetry(v=>v+1)}>Tentar carregar histórico</button></p> : <><p>{total ? `${items.length} de ${total} registros (mais recentes).` : "Nenhuma observação registrada."} O histórico começa no estado conhecido ao instalar L4; observações anteriores não registradas não podem ser reconstruídas.</p><ol>{items.map(item => <li key={item.id}>{presenceLabels[item.review.state]} — {new Date(item.review.reviewedAt).toLocaleString("pt-BR")}{item.review.origin === "legacy" ? " · legado" : " · manual"}{item.review.url ? ` · ${item.review.url}` : ""}</li>)}</ol></>}
  </details>;
}

