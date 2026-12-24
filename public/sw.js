const CACHE="espresso-man-rc1";
const scope=self.registration.scope;
const CORE=[scope,scope+"index.html",scope+"manifest.webmanifest",scope+"icon.svg",scope+"guest.html",scope+"logo.jpg",scope+"config.js"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith("espresso-man-")&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET")return;
  const url=new URL(event.request.url);
  if(url.origin!==location.origin)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE),cached=await cache.match(event.request);
    if(cached)return cached;
    try{const response=await fetch(event.request);if(response.ok)cache.put(event.request,response.clone());return response;}
    catch(e){if(event.request.mode==="navigate")return cache.match(scope+"index.html");throw e;}
  })());
});