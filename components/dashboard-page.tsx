"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, CalendarClock, Flame, Gauge, Wallet } from "lucide-react";

type DashboardData = {
  probableConfirmation?: {total:number;evaluated:number;noSiteIdentified:number;ownSite:number;socialOnly:number;inconclusive:number;pending:number;rate:number|null};
  savedLeads: number; revenueClosedCents: number; mrrCents: number; monthlyGoalCents: number; hotUncontacted: number;
  contactsThisWeek: number; responseRate: number; closeRate: number; openProposalCents: number; openProposalCount: number; mrrAtRiskCents: number;
  funnel: Record<string, number>; upcomingTasks: { id: string; title: string; dueAt: number; leadName: string }[];
  renewalsNext30Days: { id: string; name: string; renewalDate: string; mrrCents: number; paymentStatus: string }[];
  chart: { month: string; totalCents: number }[];
};
const funnelStages = [["novo", "Novo"], ["contatado", "Contatado"], ["respondeu", "Respondeu"], ["proposta", "Proposta"], ["fechado", "Fechado"], ["perdido", "Perdido"]] as const;

export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const result = await response.json() as DashboardData & { error?: { message?: string } };
      if (!response.ok || !result.chart) throw new Error(result.error?.message ?? "Não foi possível carregar o painel.");
      setData(result);
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar o painel."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="section-page"><span className="eyebrow">VISÃO GERAL</span><h1>Painel</h1><p className="form-error" role="alert">{error}</p><button className="button button-secondary" type="button" onClick={() => void load()}>Tentar novamente</button></div>;
  if (!data) return <div className="section-page" role="status" aria-busy="true"><span className="eyebrow">VISÃO GERAL</span><h1>Painel</h1><p className="muted-copy">Carregando indicadores locais…</p></div>;

  const progress = data.monthlyGoalCents > 0 ? Math.min(100, Math.round(data.revenueClosedCents / data.monthlyGoalCents * 100)) : null;
  return <div className="section-page crm-work-page dashboard-page">
    <div className="page-title-row"><div><span className="eyebrow">VISÃO GERAL</span><h1>Painel</h1><p className="page-subtitle">Receita e atividade do seu CRM local.</p></div><span className="lead-total-pill">{new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date())}</span></div>
    {!data.savedLeads ? <section className="empty-state-card dashboard-empty"><div className="empty-icon"><Gauge size={22} /></div><h2>Faça sua primeira busca</h2><p>Encontre negócios na sua região e salve os que deseja acompanhar.</p><Link className="button button-primary" href="/buscar">Buscar negócios<ArrowUpRight size={15} /></Link></section> : null}
    <div className="dashboard-metrics">
      <Metric icon={<Gauge size={18} />} label="Leads salvos" value={String(data.savedLeads)} />
      <Metric icon={<Wallet size={18} />} label="Fechado no mês" value={formatCurrency(data.revenueClosedCents)} />
      <Metric icon={<Gauge size={18} />} label="Receita recorrente (MRR)" value={formatCurrency(data.mrrCents)} />
      <Metric icon={<Flame size={18} />} label="Leads quentes sem contato" value={String(data.hotUncontacted)} />
      <Metric icon={<CalendarClock size={18} />} label="Contatos nesta semana" value={String(data.contactsThisWeek)} />
      <Metric icon={<ArrowUpRight size={18} />} label="Taxa de resposta · fechamento" value={`${data.responseRate}% · ${data.closeRate}%`} />
      <Metric icon={<Wallet size={18} />} label={`${data.openProposalCount} propostas abertas`} value={formatCurrency(data.openProposalCents)} />
      <Metric icon={<Flame size={18} />} label="MRR em risco" value={formatCurrency(data.mrrAtRiskCents)} />
    </div>
    {progress !== null ? <section className="goal-card"><div><span>Meta mensal</span><strong>{formatCurrency(data.revenueClosedCents)} de {formatCurrency(data.monthlyGoalCents)}</strong></div><progress value={progress} max="100" aria-label={`Meta mensal: ${progress}%`} /><small>{progress}% da meta configurada em Ajustes</small></section> : <p className="muted-copy">Configure sua meta de receita em Ajustes para acompanhar o progresso do mês.</p>}
    {data.probableConfirmation && <section className="dashboard-card probable-confirmation" aria-label="Taxa de confirmação dos prováveis"><h2>Taxa de confirmação dos prováveis</h2><strong>{data.probableConfirmation.rate === null ? "Ainda sem base verificada" : `${data.probableConfirmation.rate}%`}</strong><p>{data.probableConfirmation.noSiteIdentified} sem site próprio identificado em {data.probableConfirmation.evaluated} {data.probableConfirmation.evaluated === 1 ? "verificação humana conclusiva" : "verificações humanas conclusivas"} posteriores à seleção ({data.probableConfirmation.socialOnly} apenas com redes sociais). {data.probableConfirmation.ownSite} com site encontrado.</p><p>{data.probableConfirmation.total} registros OSM selecionados desde a implantação · {data.probableConfirmation.pending} pendentes, incluindo {data.probableConfirmation.inconclusive} inconclusivos/conflitos. Inclui temporários e salvos; não são empresas únicas.</p><p>estimativa baseada em dados do OSM; confirme antes de abordar. A taxa usa a observação manual mais recente; pesquisa pontual não prova inexistência de site. Sem amostra conclusiva não se exibe 0%.</p></section>}
    <div className="dashboard-grid">
      <section className="dashboard-card"><header><div><span className="eyebrow">ÚLTIMOS 6 MESES</span><h2>Receita fechada</h2></div></header><RevenueChart values={data.chart} /></section>
      <section className="dashboard-card"><header><div><span className="eyebrow">CONVERSÃO</span><h2>Funil</h2></div><Link href="/funil" aria-label="Abrir funil"><ArrowUpRight size={17} /></Link></header><ul className="funnel-summary">{funnelStages.map(([key, label]) => <li key={key}><span>{label}</span><strong>{data.funnel[key] ?? 0}</strong></li>)}</ul></section>
      <section className="dashboard-card dashboard-followups"><header><div><span className="eyebrow">PRÓXIMOS PASSOS</span><h2>Follow-ups e renovações</h2></div><Link href="/hoje" aria-label="Abrir tarefas"><ArrowUpRight size={17} /></Link></header>{data.upcomingTasks.length ? <ul>{data.upcomingTasks.map((task) => <li key={task.id}><CalendarClock size={15} /><span><strong>{task.leadName}</strong><small>{task.title} · {new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(task.dueAt)}</small></span></li>)}</ul> : <p className="muted-copy">Nenhuma tarefa futura aberta.</p>}</section>
      <section className="dashboard-card dashboard-followups"><header><div><span className="eyebrow">PRÓXIMOS 30 DIAS</span><h2>Renovações</h2></div></header>{data.renewalsNext30Days.length ? <ul>{data.renewalsNext30Days.map((renewal) => <li key={renewal.id}><CalendarClock size={15} /><span><strong>{renewal.name}</strong><small>{new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(`${renewal.renewalDate}T12:00:00`))} · MRR {formatCurrency(renewal.mrrCents)}{renewal.paymentStatus === "atrasado" ? " · pagamento atrasado" : ""}</small></span></li>)}</ul> : <p className="muted-copy">Nenhuma renovação nos próximos 30 dias.</p>}</section>
    </div>
  </div>;
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) { return <article className="dashboard-metric"><span>{icon}</span><small>{label}</small><strong>{value}</strong></article>; }
function RevenueChart({ values }: { values: DashboardData["chart"] }) {
  const maximum = Math.max(...values.map((item) => item.totalCents), 1);
  return <svg className="revenue-chart" viewBox="0 0 600 210" role="img" aria-label={`Receita mensal: ${values.map((item) => `${item.month} ${formatCurrency(item.totalCents)}`).join(", ")}`}>
    {values.map((item, index) => { const x = 26 + index * 96; const height = Math.max(item.totalCents ? 8 : 2, item.totalCents / maximum * 145); return <g key={`${item.month}-${index}`}><rect x={x} y={164 - height} width="42" height={height} rx="7" /><text x={x + 21} y="190" textAnchor="middle">{item.month}</text></g>; })}
  </svg>;
}
function formatCurrency(value: number) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100); }

