import type { LeadEvidence as Evidence } from "@/lib/scoring/presence-review";
export function LeadEvidence({ evidence, reasons }: { evidence?: Evidence | undefined; reasons: string[] }) {
  return <details className="lead-evidence"><summary>Motivos e evidências da classificação</summary>{evidence ? <>
    {([["Observações confirmadas", evidence.confirmed], ["Informado na fonte", evidence.reported], ["Informações ausentes", evidence.missing], ["Verificações pendentes", evidence.pending]] as const).map(([label, items]) => <section key={label}><strong>{label}</strong>{items.length ? <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p>Nenhum registro nesta categoria.</p>}</section>)}
    <section><strong>Fatores usados no cálculo</strong><ul>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></section>
    <p>Nota estimada não confirma ausência de site. Telefone informado não confirma atividade ou autorização para contato.</p>
  </> : <ul>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}</details>;
}

