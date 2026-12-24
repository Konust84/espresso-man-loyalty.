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
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);req.onerror=()=>reject(req.error);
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
export const getPending=async()=>(await getOperations()).filter(o=>!o.synced);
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
