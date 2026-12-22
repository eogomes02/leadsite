"use client";
import { useEffect, useRef, useState } from "react";
import { catalogStatusSchema, type CatalogStatus } from "@/lib/osm-local/job-model";
import type { Region } from "@/lib/osm-local/model";
import { requestMutation } from "@/lib/client/api";
export function useLocalCatalog(region: Region) {
  const [data, setData] = useState<CatalogStatus | null>(null), [error, setError] = useState<string | null>(null), [loading, setLoading] = useState(true), [acting, setActing] = useState(false), [revision, setRevision] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined; setLoading(true); setData(null); setError(null);
    async function poll() {
      try {
        const response = await fetch(`/api/osm-local?region=${encodeURIComponent(region)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
        if (!response.ok) throw new Error("Não foi possível ler o catálogo. Desbloqueie o app ou atualize o status.");
        const value = catalogStatusSchema.parse(await response.json()); if (controller.signal.aborted) return;
        setData(value); setError(null); if (value.active) timer = setTimeout(() => { void poll(); }, 1000);
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Não foi possível atualizar o catálogo."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void poll(); return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [region, revision]);
  useEffect(() => () => active.current?.abort(), []);
  async function action(action: "install" | "resume" | "restart" | "cancel") {
    active.current?.abort(); const controller = new AbortController(); active.current = controller; setActing(true); setError(null);
    try {
      const response = await requestMutation("/api/osm-local", "POST", { region, action }, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Não foi possível executar esta ação.");
      if (!controller.signal.aborted) setRevision((v) => v + 1);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Não foi possível preparar a região."); }
    finally { if (active.current === controller) setActing(false); }
  }
  return { data, error, loading, acting, action, refresh: () => setRevision((v) => v + 1) };
}

