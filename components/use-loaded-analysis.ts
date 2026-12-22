"use client";
import { useEffect,useRef,useState } from "react";
import { requestMutation } from "@/lib/client/api";
import { mapConcurrent } from "@/lib/client/concurrent-work";
import type { ScoredBusiness } from "./search-types";
import type { LeadScore } from "@/lib/scoring/score-lead";
export function useLoadedAnalysis(payload:(item:ScoredBusiness)=>unknown,update:(ref:string,score:LeadScore)=>void) {
 const singles=useRef(new Set<AbortController>()); const current=useRef<AbortController|null>(null);const [progress,setProgress]=useState<{total:number;done:number;failed:number;running:boolean}|null>(null);
 useEffect(()=>{const activeSingles=singles.current; const leave=()=>{current.current?.abort();for(const c of activeSingles)c.abort();};window.addEventListener("pagehide",leave);return()=>{leave();window.removeEventListener("pagehide",leave);};},[]);
 async function one(item:ScoredBusiness,signal:AbortSignal) {
  const response=await requestMutation("/api/osm-local/analyze","POST",{business:payload(item)},{signal});const body=await response.json();if(!response.ok)throw new Error(body.error?.message ?? "Não foi possível analisar o site.");if(!signal.aborted)update(item.osmRef,body.score);
 }
 async function single(item:ScoredBusiness) {const c=new AbortController();singles.current.add(c);try{await one(item,AbortSignal.any([c.signal,AbortSignal.timeout(15_000)]));}finally{singles.current.delete(c);}}
 async function start(items:ScoredBusiness[]) {
  current.current?.abort();const controller=new AbortController();current.current=controller;setProgress({total:items.length,done:0,failed:0,running:true});
  await mapConcurrent(items,4,async item=>{let failed=false;try{await one(item,AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]));}catch{failed=!controller.signal.aborted;}if(!controller.signal.aborted)setProgress(v=>v?{...v,done:v.done+1,failed:v.failed+Number(failed)}:v);},controller.signal);
  if(current.current===controller)setProgress(v=>v?{...v,running:false}:v);
 }
 return {single,start,progress,reset:()=>{current.current?.abort();current.current=null;for(const c of singles.current)c.abort();setProgress(null);},cancel:()=>{current.current?.abort();for(const c of singles.current)c.abort();}};
}

