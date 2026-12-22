import { notFound } from "next/navigation";
import { SectionPage } from "@/components/section-page";

const sections = new Set([
  "buscar", "leads", "funil", "hoje", "propostas", "sites", "painel", "ajustes",
]);

export default async function SectionRoute({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.has(section)) notFound();
  return <SectionPage section={section} />;
}

