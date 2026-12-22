import { Compass, ContactRound, FileText, Gauge, Kanban, Settings2, Sparkles, Sun } from "lucide-react";
import { SettingsPage } from "@/components/settings-page";
import { LeadListPage } from "@/components/lead-list-page";
import { SearchPage } from "@/components/search-page";
import { FunnelPage } from "@/components/funnel-page";
import { TodayPage } from "@/components/today-page";
import { DashboardPage } from "@/components/dashboard-page";
import { ProposalsPage } from "@/components/proposals-page";
import { SiteEnginePage } from "@/components/site-engine-page";

const sections = {
  buscar: { title: "Buscar negócios", eyebrow: "PROSPECÇÃO", icon: Compass, milestone: "M2" },
  leads: { title: "Leads", eyebrow: "SEUS CONTATOS", icon: ContactRound, milestone: "M4" },
  funil: { title: "Funil", eyebrow: "ACOMPANHAMENTO", icon: Kanban, milestone: "M5" },
  hoje: { title: "Hoje", eyebrow: "PRÓXIMAS TAREFAS", icon: Sun, milestone: "M5" },
  propostas: { title: "Propostas", eyebrow: "VENDAS", icon: FileText, milestone: "M6" },
  sites: { title: "Sites", eyebrow: "ESTÚDIO", icon: Sparkles, milestone: "M7" },
  painel: { title: "Painel", eyebrow: "VISÃO GERAL", icon: Gauge, milestone: "M5" },
  ajustes: { title: "Ajustes", eyebrow: "PREFERÊNCIAS", icon: Settings2, milestone: "M1" },
} as const;

export function SectionPage({ section }: { section: string }) {
  if (section === "ajustes") return <SettingsPage />;
  if (section === "buscar") return <SearchPage />;
  if (section === "leads") return <LeadListPage />;
  if (section === "funil") return <FunnelPage />;
  if (section === "hoje") return <TodayPage />;
  if (section === "painel") return <DashboardPage />;
  if (section === "propostas") return <ProposalsPage />;
  if (section === "sites") return <SiteEnginePage />;
  const content = sections[section as keyof typeof sections];
  const Icon = content.icon;

  return (
    <div className="section-page">
      <div className="page-title-row">
        <div>
          <span className="eyebrow">{content.eyebrow}</span>
          <h1>{content.title}</h1>
        </div>
      </div>
      <section className="empty-state-card">
        <div className="empty-icon"><Icon size={23} strokeWidth={1.7} /></div>
        <span className="milestone-tag">MARCO {content.milestone}</span>
        <h2>Esta área está sendo preparada</h2>
        <p>O espaço já está integrado à navegação. Os recursos desta tela entram no marco indicado.</p>
      </section>
    </div>
  );
}

