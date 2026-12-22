"use client";
import { useEffect,useRef,useState } from "react";
import type { ScoredBusiness } from "./search-types";
import type { PresenceReviewInput } from "@/lib/scoring/presence-review";
import { presenceSearchUrl } from "@/lib/client/presence-search";
export function RapidReview({item,busy,onConfirm,onAnalyze,onDone,onSkip,onUndo}: {item:ScoredBusiness;busy:boolean;onConfirm:(value:PresenceReviewInput)=>Promise<void>;onAnalyze:()=>Promise<void>;onDone:()=>void;onSkip:()=>void;onUndo?: (()=>void)|undefined}) {
 const [showUrl,setShowUrl]=useState(false),[url,setUrl]=useState(""),[error,setError]=useState<string|null>(null),[working,setWorking]=useState(false);const input=useRef<HTMLInputElement>(null);
 const disabled=busy||working;
 useEffect(()=>{setShowUrl(false);setUrl(item.presenceReview?.url ?? item.crmWebsite ?? item.knownWebsite ?? item.website ?? "");setError(null);},[item.osmRef]);
 async function confirm(state:PresenceReviewInput["state"],website:string|null=null){if(disabled)return;setWorking(true);setError(null);let registered=false;try{await onConfirm({state,url:website});registered=true;if(state==="own_site")await onAnalyze();onDone();}catch(e){setError((registered?"Verificação registrada. Falha na análise: ":"")+(e instanceof Error?e.message:"Não foi possível confirmar. Reconsulte o histórico antes de repetir."));}finally{setWorking(false);}}
 function own(){setShowUrl(true);setTimeout(()=>input.current?.focus(),0);}
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||disabled)return;const el=e.target as HTMLElement;if(el.closest("input,textarea,select,[contenteditable=true]"))return;
 const actions:Record<string,()=>void>={"1":()=>void confirm("not_identified"),"2":()=>void confirm("social_only"),"3":own,"4":()=>void confirm("not_found"),"n":onSkip,"z":()=>onUndo?.()};if(actions[e.key.toLowerCase()]){e.preventDefault();actions[e.key.toLowerCase()]!();}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);});
 return <section className="rapid-review" aria-label="Verificação rápida"><h3>Registrar e avançar</h3><a href={presenceSearchUrl(item.name,item.city,item.suburb)} target="_blank" rel="noopener noreferrer">Pesquisar nome, bairro e cidade no Google ↗</a><p>Registre apenas o que verificou. “Sem site” descreve uma pesquisa pontual, sem comprovar inexistência. Pular não grava observação. Atalhos: 1, 2, 3, 4, N; Z desfaz a última verificação fora dos campos de texto.</p>
 <div className="rapid-actions"><button type="button" className="button button-secondary" disabled={disabled} onClick={()=>void confirm("not_identified")}>1 · Sem site</button><button type="button" className="button button-secondary" disabled={disabled} onClick={()=>void confirm("social_only")}>2 · Só rede social</button><button type="button" className="button button-secondary" disabled={disabled} onClick={own}>3 · Tem site</button><button type="button" className="button button-secondary" disabled={disabled} onClick={()=>void confirm("not_found")}>4 · Não encontrado</button><button type="button" className="button button-secondary" disabled={disabled} onClick={onSkip}>N · Pular</button></div>
 {showUrl && <form onSubmit={e=>{e.preventDefault();void confirm("own_site",url);}}><label>URL encontrada<input ref={input} type="url" required maxLength={2048} value={url} onChange={e=>setUrl(e.target.value)} disabled={disabled}/></label><button className="button button-primary" disabled={disabled}>Confirmar, analisar e avançar</button></form>}
 {working&&<p role="status">Registrando e verificando…</p>}{error&&<p role="alert" className="form-error">{error}</p>}</section>;
}

