import { PROBABLE_WARNING } from "@/lib/scoring/probable";
export function ProbableBadge({ saved = false }: { saved?: boolean }) {
  return <span className="probable-notice"><span className="probable-badge">{saved ? "A verificar · provável" : "Provável, conferir"}</span><small>{PROBABLE_WARNING}</small></span>;
}

