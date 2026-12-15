const CACHE='besser-leben-v4';
const FILES=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.pathname.startsWith('/api/'))return;e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));});
self.addEventListener('push',e=>{e.waitUntil(self.registration.showNotification('Besser leben',{body:'Sonntag, 9 Uhr: Zeit, dich zu wiegen.',icon:'icon-192.png',badge:'icon-192.png',tag:'wiegen',renotify:true,data:{url:'./#weight'}}));});
self.addEventListener('notificationclick',e=>{e.notification.close();const target=new URL('./#weight',self.registration.scope).href;e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const c of list){if('focus' in c){c.navigate(target).catch(()=>{});return c.focus();}}return clients.openWindow(target);}));});
