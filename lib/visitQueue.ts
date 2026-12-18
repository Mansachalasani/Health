import {supabase} from './supabase'

// Only new entries are queued. Edits require a fresh online authorization check.
type Pending = {id:string; owner:string; iv:Uint8Array; cipher:ArrayBuffer; key:CryptoKey}
async function store<T>(mode:IDBTransactionMode,operation:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('healthbridge-offline',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('pending',{keyPath:'id'})
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('pending',mode)
      const req=operation(tx.objectStore('pending'))
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}
export async function queueVisit(owner:string,visit:object){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const id=crypto.randomUUID()
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(owner)},key,
    new TextEncoder().encode(JSON.stringify({...visit,id})))
  await store('readwrite',s=>s.add({id,owner,key,iv,cipher}))
  window.dispatchEvent(new Event('hb-pending'))
}
let running=false
export async function syncVisits(owner:string){
  if(running||!navigator.onLine)return
  running=true
  try{
    const items:Pending[]=await store('readonly',s=>s.getAll())
    for(const row of items.filter(r=>r.owner===owner)){
      const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(row.iv),additionalData:new TextEncoder().encode(owner)},row.key,row.cipher)
      const visit=JSON.parse(new TextDecoder().decode(clear))
      if((await supabase.auth.getSession()).data.session?.user.id!==owner)return
      const {error}=await supabase.from('visits').upsert(visit,{onConflict:'id',ignoreDuplicates:true})
      if(error)throw error
      await store('readwrite',s=>s.delete(row.id))
      window.dispatchEvent(new Event('hb-synced'))
    }
  }finally{running=false}
}
