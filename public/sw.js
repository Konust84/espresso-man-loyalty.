const CACHE="espresso-man-rc2";
const scope=self.registration.scope;
const files=/* PRECACHE */ [];
const CORE=[scope,...new Set([...files,"index.html","guest.html","logo.jpg","config.js","icon.svg","manifest.webmanifest"].map(f=>new URL(f,scope).href))];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith("espresso-man-")&&k!==CACHE)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener("fetch",e=>{const r=e.request,u=new URL(r.url);if(r.method!=="GET"||!u.href.startsWith(scope))return;e.respondWith((async()=>{const c=await caches.open(CACHE);if(r.mode==="navigate"){try{return await fetch(r);}catch{return (await c.match(new URL(u.pathname.endsWith("guest.html")?"guest.html":"index.html",scope).href))||Response.error();}}const hit=await c.match(r);if(hit)return hit;const res=await fetch(r);if(res.ok)await c.put(r,res.clone());return res;})());});
