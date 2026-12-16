const CACHE='besser-leben-v11';
const FILES=['./','index.html','praytimes.js','manifest.webmanifest','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.pathname.startsWith('/api/'))return;e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));});

function pad(n){return String(n).padStart(2,'0');}
function dayKey(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
function waterState(){return new Promise(res=>{try{const rq=indexedDB.open('besser-leben',1);rq.onupgradeneeded=()=>rq.result.createObjectStore('kv');rq.onerror=()=>res(null);rq.onsuccess=()=>{try{const g=rq.result.transaction('kv').objectStore('kv').get('water');g.onsuccess=()=>{res(g.result||null);rq.result.close();};g.onerror=()=>res(null);}catch(e){res(null);}};}catch(e){res(null);}});}
async function pushType(){
  try{const sub=await self.registration.pushManager.getSubscription();if(!sub)return null;
    const r=await fetch('/api/msg',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})});
    return (await r.json()).type||null;}catch(e){return null;}
}
const CHECK=[[12,0.4],[16,0.65],[20,0.9]];
async function handlePush(){
  let type=await pushType();
  const now=new Date();
  if(!type) type=(now.getDay()===0&&now.getHours()===9)?'weigh':'water';
  if(/^prayer/.test(type)){
    const p=type.split('|'), test=p[0]==='prayer-test';
    return self.registration.showNotification('Besser leben · Gebet',{body:(test?'Test: ':'')+'In 15 Minuten: '+(p[1]||'Gebet')+' ('+(p[2]||'')+') um '+(p[3]||'')+' Uhr.',icon:'icon-192.png',badge:'icon-192.png',tag:'gebet',renotify:true,data:{url:'./#prayer'}});
  }
  const test=/-test$/.test(type); type=type.replace(/-test$/,'');
  if(type==='weigh'){
    return self.registration.showNotification('Besser leben',{body:(test?'Test: ':'')+'Sonntag, 9 Uhr: Zeit, dich zu wiegen.',icon:'icon-192.png',badge:'icon-192.png',tag:'wiegen',renotify:true,data:{url:'./#weight'}});
  }
  const st=await waterState();
  const goal=(st&&st.goal)||10, cnt=(st&&st.day===dayKey(now))?st.count:0;
  let exp=0; CHECK.forEach(c=>{if(now.getHours()>=c[0])exp=Math.ceil(goal*c[1]);});
  if(test||cnt<exp){
    const rest=goal-cnt;
    const body=(test?'Test: ':'')+'Du hast heute erst '+cnt+' von '+goal+' Gläsern Wasser getrunken. '+(rest>0?'Zeit für ein Glas!':'');
    return self.registration.showNotification('Besser leben · Wasser',{body:body.trim(),icon:'icon-192.png',badge:'icon-192.png',tag:'wasser',renotify:true,data:{url:'./#water'}});
  }
  // Im Plan: Android verlangt trotzdem eine Anzeige – still anzeigen und sofort wieder schließen.
  await self.registration.showNotification('Besser leben',{body:'Trinkziel im Plan.',tag:'wasser-ok',silent:true,icon:'icon-192.png'});
  const list=await self.registration.getNotifications({tag:'wasser-ok'}); list.forEach(n=>n.close());
}
self.addEventListener('push',e=>{e.waitUntil(handlePush());});
self.addEventListener('notificationclick',e=>{e.notification.close();const hash=(e.notification.data&&e.notification.data.url||'./').split('#')[1]||'';const target=new URL('./'+(hash?'#'+hash:''),self.registration.scope).href;e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const c of list){if('focus' in c){c.navigate(target).catch(()=>{});return c.focus();}}return clients.openWindow(target);}));});
