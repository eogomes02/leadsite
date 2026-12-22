"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Compass,
  FileText, Moon, Settings2, Sparkles, Sun, UsersRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTheme } from "@/components/theme-provider";
import { AccessGate } from "@/components/access-gate";

const navigation: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/buscar", label: "Buscar", icon: Compass },
  { href: "/leads", label: "Leads", icon: UsersRound },
  { href: "/funil", label: "Funil", icon: ChartNoAxesCombined },
  { href: "/hoje", label: "Hoje", icon: CalendarDays },
  { href: "/propostas", label: "Propostas", icon: FileText },
  { href: "/sites", label: "Sites", icon: Sparkles },
  { href: "/painel", label: "Painel", icon: Activity },
  { href: "/ajustes", label: "Ajustes", icon: Settings2 },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link className="brand" href="/" aria-label="LeadSite, início">
          <span className="brand-mark"><BriefcaseBusiness size={18} strokeWidth={2.1} /></span>
          <span className="brand-copy"><strong>LeadSite</strong><small>PROSPECÇÃO LOCAL</small></span>
        </Link>
        <div className="sidebar-label">ESPAÇO DE TRABALHO</div>
        <nav className="side-navigation" aria-label="Navegação principal">
          {navigation.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(href + "/") || (href === "/painel" && pathname === "/");
            return (
              <Link className={`nav-link${active ? " active" : ""}`} href={href} key={href} aria-current={active ? "page" : undefined}>
                <Icon aria-hidden="true" size={18} strokeWidth={1.8} />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <span className="local-indicator" />
          <span>Executando neste computador</span>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark"><BriefcaseBusiness size={16} /></span>LeadSite</div>
          <div className="breadcrumb"><span>LeadSite</span><span className="breadcrumb-slash">/</span><strong>{pageLabel(pathname)}</strong></div>
          <button className="icon-button theme-button" type="button" onClick={toggleTheme} aria-label="Alternar aparência" title={`Tema ${theme === "light" ? "claro" : "escuro"}`}>
            {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
          </button>
        </header>
        <main className="main-content"><AccessGate>{children}</AccessGate></main>
      </div>

      <nav className="mobile-navigation" aria-label="Navegação móvel">
        {navigation.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + "/") || (href === "/painel" && pathname === "/");
          return <Link key={href} href={href} aria-label={label} aria-current={active ? "page" : undefined} className={active ? "mobile-link active" : "mobile-link"}><Icon size={19} strokeWidth={1.8} /></Link>;
        })}
      </nav>
    </div>
  );
}

function pageLabel(pathname: string) {
  const active = navigation.find(({ href }) => href === pathname || pathname.startsWith(href + "/"));
  return active?.label ?? "Visão geral";
}

