const DB_NAME="espresso-man-loyalty",DB_VERSION=1;
let dbPromise;
function openDB(){
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME,DB_VERSION);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains("guests"))db.createObjectStore("guests",{keyPath:"id"});
      if(!db.objectStoreNames.contains("operations")){const s=db.createObjectStore("operations",{keyPath:"id"});s.createIndex("guestId","guestId");s.createIndex("synced","synced");}
      if(!db.objectStoreNames.contains("config"))db.createObjectStore("config",{keyPath:"key"});
    };
    req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();dbPromise=null;};resolve(req.result);};req.onerror=()=>{dbPromise=null;reject(req.error);};
  });
  return dbPromise;
}
function request(store,mode,fn){return openDB().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction(store,mode);const req=fn(tx.objectStore(store));tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);req.onerror=()=>reject(req.error);}));}
export const getAllGuests=()=>request("guests","readonly",s=>s.getAll());
export const getGuest=id=>request("guests","readonly",s=>s.get(id));
export const putGuest=g=>request("guests","readwrite",s=>s.put(g));
export const addOperation=o=>request("operations","readwrite",s=>s.put(o));
export const putOperation=o=>request("operations","readwrite",s=>s.put(o));
export const getOperations=()=>request("operations","readonly",s=>s.getAll());
export const getPending=async()=>(await getOperations()).filter(o=>!o.synced).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||(a.type==="create"?-1:b.type==="create"?1:0));
export async function markSynced(ids){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("operations","readwrite"),s=tx.objectStore("operations");
    ids.forEach(id=>{const r=s.get(id);r.onsuccess=()=>{if(r.result)s.put({...r.result,synced:true});};});
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });
}
export async function getConfig(){const v=await request("config","readonly",s=>s.get("main"));return v?.value||null;}
export const setConfig=v=>request("config","readwrite",s=>s.put({key:"main",value:v}));

export async function commitOperation(guest,op){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(["guests","operations"],"readwrite");tx.objectStore("guests").put(guest);tx.objectStore("operations").add(op);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}

// Apply server acknowledgement and balances as one local transaction.
export async function applyShared(shared){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(["operations","guests"],"readwrite"),ops=tx.objectStore("operations"),guests=tx.objectStore("guests");tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);const req=ops.getAll();req.onsuccess=()=>{const map=new Map(req.result.map(o=>[o.id,o]));for(const o of shared.operations||[])map.set(o.id,{...o,synced:true});for(const r of shared.rejected||[]){const o=map.get(r.id);if(o&&!o.synced)map.set(r.id,{...o,synced:true,rejected:r.reason});}const totals=new Map(),pending=new Set();for(const o of map.values()){ops.put(o);if(o.rejected)continue;totals.set(o.guestId,(totals.get(o.guestId)||0)+(o.type==="earn"?Math.round(o.amount*100):o.type==="redeem"?-Math.round(o.amount*100):0));if(!o.synced)pending.add(o.guestId);}for(const g of shared.guests||[])guests.put({...g,balance:(totals.get(g.id)||0)/100,synced:!pending.has(g.id)});};});}
