import "./guest.css";
const API_URL=String(window.EM_API_URL||"").trim(); // Set in public/config.js after deploying Apps Script.
const params=new URLSearchParams(location.search);
const id=params.get("id");
const shopId=params.get("shop");
const money=n=>`${Number(n||0).toLocaleString("ru-RU",{maximumFractionDigits:2})} ₽`;
const $=id=>document.getElementById(id);
function date(v){return new Date(v).toLocaleString("ru-RU");}
function render(data,offline=false){
  $("balance").textContent=money(data.guest.balance);
  $("state").textContent=offline?"Показан последний сохранённый баланс · офлайн":"Карта активна";
  $("history").innerHTML="";
  (data.operations||[]).forEach(o=>{
    const row=document.createElement("div");row.className="item";
    const left=document.createElement("div"),title=document.createElement("b"),small=document.createElement("small"),amount=document.createElement("strong");
    title.textContent=o.type==="earn"?"Начисление":o.type==="redeem"?"Списание":"Создание карты";
    small.textContent=date(o.createdAt);
    amount.textContent=(o.type==="earn"?"+":o.type==="redeem"?"−":"")+money(o.amount);
    left.append(title,small);row.append(left,amount);$("history").append(row);
  });
  if(!data.operations?.length)$("history").textContent="Операций пока нет.";
}
async function load(){
  if(!id||!shopId){$("state").textContent="В QR-коде отсутствует номер карты или кофейни.";return;}
  const cacheKey=`em_guest_${shopId}_${id}`;
  if(!API_URL || API_URL.startsWith("__")){
    const cached=localStorage.getItem(cacheKey);
    if(cached){render(JSON.parse(cached),true);return;}
    $("state").textContent="Гостевая страница будет доступна после настройки адреса сервера.";return;
  }
  try{
    const data=await new Promise((resolve,reject)=>{
      const callback=`__em_guest_${Math.random().toString(36).slice(2)}`;
      const script=document.createElement("script");
      const timer=setTimeout(()=>{delete window[callback];script.remove();reject(new Error("timeout"));},25000);
      window[callback]=value=>{clearTimeout(timer);delete window[callback];script.remove();resolve(value);};
      script.onerror=()=>{clearTimeout(timer);delete window[callback];script.remove();reject(new Error("network"));};
      const url=new URL(API_URL);url.searchParams.set("action","guest");url.searchParams.set("id",id);url.searchParams.set("shopId",shopId||"");url.searchParams.set("callback",callback);script.src=url.toString();document.head.appendChild(script);
    });
    if(data.error)throw new Error(data.error);
    localStorage.setItem(cacheKey,JSON.stringify(data));render(data,false);
  }catch(e){
    const cached=localStorage.getItem(cacheKey);
    if(cached)render(JSON.parse(cached),true);
    else $("state").textContent="Нет связи. Баланс ещё не сохранён на этом телефоне.";
  }
}
load();
