import QRCode from "qrcode";
import { BrowserMultiFormatReader } from "@zxing/browser";
import {
  commitOperation, getGuest, putGuest, addOperation, getOperations, getPending,
  markSynced, getConfig, setConfig, putOperation, getAllGuests
} from "./store.js";
import "./style.css";

const $ = id => document.getElementById(id);
const money = n => `${Number(n || 0).toLocaleString("ru-RU",{maximumFractionDigits:2})} ₽`;
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
let config=null, currentGuest=null, scanner=null, scanControls=null, syncBusy=false;

const shopNames={"EM-01":"Кофейня №1","EM-02":"Кофейня №2","EM-03":"Кофейня №3","EM-04":"Кофейня №4"};

function jsonp(url){
  return new Promise((resolve,reject)=>{
    const callback=`__em_jsonp_${uid().replaceAll("-","")}`;
    const script=document.createElement("script");
    const timer=setTimeout(()=>{cleanup();reject(new Error("Тайм-аут ответа сервера"));},30000);
    function cleanup(){clearTimeout(timer);delete window[callback];script.remove();}
    window[callback]=data=>{cleanup();resolve(data);};
    script.onerror=()=>{cleanup();reject(new Error("Не удалось получить ответ сервера"));};
    const target=new URL(url);target.searchParams.set("callback",callback);
    script.src=target.toString();document.head.appendChild(script);
  });
}

const toast = msg => {
  $("toast").textContent=msg;
  $("toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer=setTimeout(()=>$("toast").classList.remove("show"),2800);
};
const fmtDate = value => new Date(value).toLocaleString("ru-RU");

async function init(){
  config=await getConfig();
  $("saveSetup").onclick=saveSetup;
  $("editSetup").onclick=()=>{$("setup").hidden=false;$("workspace").hidden=true;};
  document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
  $("createGuest").onclick=createGuest;
  $("findGuest").onclick=()=>openGuest($("guestCode").value.trim());
  $("scanBtn").onclick=startScan;
  $("earnBtn").onclick=()=>openAmountDialog("earn");
  $("redeemBtn").onclick=()=>openAmountDialog("redeem");
  $("confirmAmount").onclick=confirmOperation;
  $("downloadQR").onclick=downloadQR;
  $("copyCode").onclick=()=>navigator.clipboard.writeText($("newGuestCode").textContent).then(()=>toast("Код скопирован"));
  $("exportCsv").onclick=exportCsv;
  $("saveSync").onclick=saveSync;
  $("syncNow").onclick=syncNow;
  document.querySelectorAll("[data-amount]").forEach(b=>b.onclick=()=>{$("amountInput").value=b.dataset.amount;});
  window.addEventListener("online",()=>{updateNetwork();syncNow(true);});
  window.addEventListener("offline",updateNetwork);
  updateNetwork();

  if("serviceWorker" in navigator){
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(err=>console.warn("SW",err));
  }
  if(config?.shopId)showWorkspace();
  if(config?.apiUrl && navigator.onLine)syncNow(true);
  window.setInterval(()=>{if(document.visibilityState==="visible")syncNow(true);},60000);
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&navigator.onLine)syncNow(true);});
}
function updateNetwork(){
  const online=navigator.onLine;
  $("onlineDot").className=online?"online":"offline";
  $("networkStatus").textContent=online?"Интернет доступен":"Офлайн-режим";
}
function showWorkspace(){
  $("setup").hidden=true;$("workspace").hidden=false;
  $("pointLabel").textContent=`${shopNames[config.shopId]||config.shopId} · ${config.deviceName}`;
  $("shopId").value=config.shopId;
  $("deviceName").value=config.deviceName||"";
  $("staffName").value=config.staffName||"";
  $("apiUrl").value=config.apiUrl||"";
  $("apiKey").value=config.apiKey||"";
  refreshStats();
}
async function saveSetup(){
  const shopId=$("shopId").value,deviceName=$("deviceName").value.trim();
  if(!deviceName){toast("Укажи название телефона");return;}
  if(config?.shopId && config.shopId!==shopId){
    toast("Номер точки нельзя менять после регистрации телефона. Для другой точки используй отдельное устройство.");
    $("shopId").value=config.shopId;return;
  }
  config={...(config||{}),shopId,deviceName,staffName:$("staffName").value.trim(),deviceId:config?.deviceId||uid()};
  await setConfig(config);showWorkspace();toast("Настройки сохранены");
}
function showTab(name){
  document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name));
  document.querySelectorAll(".tabpage").forEach(p=>p.hidden=p.id!==`tab-${name}`);
  if(name==="history")renderAllHistory();
  if(name==="sync")refreshStats();
}
async function createGuest(){
  const id=uid(),createdAt=now();
  const guest={id,createdAt,createdShop:config.shopId,balance:0,lastUpdated:createdAt,synced:false};
  const op={id:uid(),guestId:id,shopId:config.shopId,deviceId:config.deviceId,staff:config.staffName||config.deviceName,type:"create",amount:0,purchaseAmount:0,createdAt,synced:false};
  await commitOperation(guest,op);
  $("newGuestResult").hidden=false;
  $("newGuestCode").textContent=id;
  const guestUrl=new URL(`${import.meta.env.BASE_URL}guest.html`,location.origin);
  guestUrl.searchParams.set("id",id);
  guestUrl.searchParams.set("shop",config.shopId);
  await QRCode.toCanvas($("qrCanvas"),guestUrl.toString(),{width:240,margin:2,color:{dark:"#18251f",light:"#ffffff"}});
  $("guestLink").textContent=guestUrl.toString();
  $("guestLink").href=guestUrl.toString();
  refreshStats();
}
function downloadQR(){
  const a=document.createElement("a");
  a.download=`espresso-man-${$("newGuestCode").textContent.slice(0,8)}.png`;
  a.href=$("qrCanvas").toDataURL("image/png");a.click();
}
async function openGuest(raw){
  let id=String(raw||"").trim();
  if(id.startsWith("EMLOYALTY:"))id=id.slice("EMLOYALTY:".length);
  else if(/^https?:\/\//i.test(id)){
    try{id=new URL(id).searchParams.get("id")||"";}catch{id="";}
  }
  if(!id){toast("В QR-коде не найден ID гостя");return;}
  // Refresh the shared ledger before displaying a known card so the barista
  // does not operate on a stale balance while online.
  if(navigator.onLine && config?.apiUrl && !syncBusy) await syncNow(true);
  let guest=await getGuest(id);
  if(!guest && navigator.onLine && config?.apiUrl && !syncBusy){
    await syncNow(true);guest=await getGuest(id);
  }
  if(!guest){
    toast("Карта не найдена. Сначала синхронизируй базу.");return;
  }
  currentGuest=guest;
  $("guestCard").hidden=false;
  $("guestTitle").textContent=`Гость ${id.slice(0,8).toUpperCase()}`;
  $("balance").textContent=money(guest.balance);
  $("guestSyncState").textContent=guest.synced===false?"Есть локальные изменения":"Синхронизировано";
  await renderGuestHistory(id);
}
async function startScan(){
  if(!navigator.mediaDevices?.getUserMedia){toast("Камера доступна только в HTTPS-браузере");return;}
  try{
    scanner ||= new BrowserMultiFormatReader();
    $("scanner").hidden=false;
    scanControls=await scanner.decodeFromVideoDevice(undefined,$("scanner"),async result=>{
      if(result){const text=result.getText();stopScan();$("guestCode").value=text;await openGuest(text);}
    });
  }catch(e){toast("Не удалось открыть камеру. Разреши доступ к камере в браузере.");}
}
function stopScan(){try{scanControls?.stop();}catch{}$("scanner").hidden=true;}
function openAmountDialog(mode){
  if(!currentGuest){toast("Сначала выбери гостя");return;}
  $("amountInput").value="";$("redeemInput").value="";
  $("redeemOptions").hidden=mode!=="redeem";
  $("dialogTitle").textContent=mode==="earn"?"Начисление бонусов":"Списание бонусов";
  $("dialogDescription").textContent=mode==="earn"?"Введи полную сумму оплаченной покупки. Начислим 5%.":"Введи стоимость напитка и сумму бонусов для списания.";
  $("redeemLimit").textContent=`Баланс: ${money(currentGuest.balance)}. Максимум: 50% стоимости напитка.`;
  $("amountDialog").dataset.mode=mode;
  $("amountDialog").showModal();
}
async function confirmOperation(){
 if(syncBusy || $("confirmAmount").disabled)return;
 $("confirmAmount").disabled=true; try {
  const mode=$("amountDialog").dataset.mode,purchase=Number($("amountInput").value);
  if(!Number.isFinite(purchase)||purchase<=0||purchase>100000||Math.abs(purchase*100-Math.round(purchase*100))>0.00001){toast("Укажи корректную сумму");return;}
  let type,amount;
  if(mode==="earn"){type="earn";amount=Math.ceil(Math.round(purchase*100)/20)/100;}
  else{
    type="redeem";amount=Number($("redeemInput").value);
    const max=Math.min(Number(currentGuest.balance),Math.floor(Math.round(purchase*100)/2)/100);
    if(!Number.isFinite(amount)||amount<=0||amount>max+0.000001||Math.abs(amount*100-Math.round(amount*100))>0.00001){toast(`Максимум списания: ${money(max)}`);return;}
  }
  const createdAt=now();
  const op={id:uid(),guestId:currentGuest.id,shopId:config.shopId,deviceId:config.deviceId,staff:config.staffName||config.deviceName,type,amount:Math.round(amount*100)/100,purchaseAmount:purchase,createdAt,synced:false};
  const next=Number(currentGuest.balance)+(type==="earn"?amount:-amount);
  currentGuest={...currentGuest,balance:Math.round(next*100)/100,lastUpdated:createdAt,synced:false};
  await commitOperation(currentGuest,op);
  $("amountDialog").close();$("balance").textContent=money(currentGuest.balance);
  $("guestSyncState").textContent="Есть локальные изменения";
  await renderGuestHistory(currentGuest.id);await refreshStats();
  toast(type==="earn"?`Начислено ${money(amount)}`:`Списано ${money(amount)}`);
  if(navigator.onLine)setTimeout(()=>syncNow(true),0);
 }catch(e){toast("Операция не сохранена: "+e.message);currentGuest=await getGuest(currentGuest.id);}finally{$("confirmAmount").disabled=false;}
}
function operationHTML(o){
  const label=o.rejected?"Отклонено: "+escapeHTML(o.rejected):o.type==="earn"?"Начисление":o.type==="redeem"?"Списание":o.type==="create"?"Создание карты":"Операция";
  const sign=o.type==="earn"?"+":o.type==="redeem"?"−":"";
  return `<div class="record"><div><strong>${label}</strong><small>${fmtDate(o.createdAt)} · ${o.shopId} · ${escapeHTML(o.staff||"Бариста")}</small></div><b class="${o.type}">${sign}${money(o.amount)}</b></div>`;
}
function escapeHTML(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function renderGuestHistory(id){
  const ops=(await getOperations()).filter(o=>o.guestId===id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,15);
  $("guestHistory").innerHTML=ops.length?ops.map(operationHTML).join(""):'<p class="muted">Операций пока нет.</p>';
}
async function renderAllHistory(){
  const ops=(await getOperations()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  $("allHistory").innerHTML=ops.length?ops.map(operationHTML).join(""):'<p class="muted">Операций пока нет.</p>';
}
async function refreshStats(){
  const ops=await getOperations(),pending=ops.filter(o=>!o.synced);
  $("pendingCount").textContent=pending.length;$("totalCount").textContent=ops.length;
}
async function saveSync(){
  const u=$("apiUrl").value.trim(); if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u)){toast("Некорректный адрес сервера");return;}
  config={...config,apiUrl:$("apiUrl").value.trim().replace(/\/$/,""),apiKey:$("apiKey").value.trim()};
  await setConfig(config);toast("Параметры синхронизации сохранены");
}
async function readProof(){const slot=Math.floor(Date.now()/60000);const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(config.apiKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(`read:${config.shopId}:${config.deviceId}:${slot}`));return Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,"0")).join("");}
async function syncNow(silent=false){
  if($("confirmAmount").disabled||syncBusy||!config?.apiUrl||!config?.apiKey||!navigator.onLine)return;
  syncBusy=true;
  if(!silent)$("syncMessage").textContent="Синхронизация…";
  try{
    const pending=await getPending();
    if(pending.length){
      // Apps Script ContentService has limited CORS support. A simple no-cors
      // POST sends the payload; JSONP below confirms which operation IDs arrived.
      await fetch(config.apiUrl,{method:"POST",mode:"no-cors",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({key:config.apiKey,shopId:config.shopId,deviceId:config.deviceId,operations:pending})});
    }
    const shared=await jsonp(`${config.apiUrl}?proof=${encodeURIComponent(await readProof())}&action=all&deviceId=${encodeURIComponent(config.deviceId)}&shopId=${encodeURIComponent(config.shopId)}`);
    if(shared.error)throw new Error(shared.error);
    const sharedIds=new Set((shared.operations||[]).map(o=>o.id));
    await markSynced((await getPending()).filter(o=>sharedIds.has(o.id)).map(o=>o.id));
    for(const op of shared.operations||[])await putOperation({...op,synced:true});
    for(const r of shared.rejected||[]){const o=(await getOperations()).find(x=>x.id===r.id);if(o&&!o.synced)await putOperation({...o,synced:true,rejected:r.reason});}
    const localOps=(await getOperations()).filter(o=>!o.rejected);
    for(const g of shared.guests||[]){
      const ledger=localOps.filter(o=>o.guestId===g.id);
      const localPending=ledger.some(o=>!o.synced);
      const balance=ledger.reduce((sum,o)=>sum+(o.type==="earn"?Number(o.amount||0):o.type==="redeem"?-Number(o.amount||0):0),0);
      await putGuest({...g,balance:Math.round(balance*100)/100,synced:!localPending});
    }
    $("syncMessage").textContent=`Обновлено. Операций в общей базе: ${(shared.operations||[]).length}.`;
    await refreshStats();
    if(!silent)toast("Общая база синхронизирована");
    if(currentGuest){const updated=await getGuest(currentGuest.id);if(updated){currentGuest=updated;$("balance").textContent=money(updated.balance);$("guestSyncState").textContent=updated.synced===false?"Есть локальные изменения":"Синхронизировано";await renderGuestHistory(updated.id);}}
  }catch(e){$("syncMessage").textContent=`Синхронизация не выполнена: ${e.message}`;if(!silent)toast("Ошибка синхронизации");}
  finally{syncBusy=false;}
}
async function exportCsv(){
  const ops=await getOperations();
  const rows=[["Дата","Точка","Устройство","Бариста","ID гостя","Тип","Сумма","Покупка","Синхронизировано"],...ops.map(o=>[o.createdAt,o.shopId,o.deviceId,o.staff,o.guestId,o.type,o.amount,o.purchaseAmount,o.synced?"Да":"Нет"])];
  const csv=rows.map(r=>r.map(v=>`"${String(v??"").replaceAll('"','""')}"`).join(";")).join("\r\n");
  const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download="espresso-man-operations.csv";a.click();URL.revokeObjectURL(url);
}
init();
