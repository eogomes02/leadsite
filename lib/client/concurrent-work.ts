export async function mapConcurrent<T>(items: T[], concurrency: number, work: (item:T,index:number)=>Promise<void>, signal: AbortSignal) {
 let cursor=0;
 async function worker() { while(!signal.aborted && cursor<items.length) { const index=cursor++; await work(items[index]!,index); } }
 await Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),items.length)},worker));
}

