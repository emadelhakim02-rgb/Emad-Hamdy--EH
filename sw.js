/* ================= عامل الخدمة (Service Worker) =================
   • يحفظ صفحة البرنامج نفسها على الجهاز حتى يفتح البرنامج بدون إنترنت إطلاقاً.
   • الشبكة أولاً: عند وجود اتصال تأتي أحدث نسخة من البرنامج دائماً.
   • عند انقطاع الإنترنت: يفتح البرنامج من النسخة المحفوظة، والبيانات أصلًا محفوظة
     على الجهاز (IndexedDB + نسخة احتياطية) وتُرفع تلقائياً فور عودة الاتصال.
   • طلبات الـ API لا تُحفظ أبداً — المزامنة تبقى مباشرة مع السيرفر. */
const CACHE = 'hakim-central-v1';
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request('/', { cache: 'reload' }))).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    try{
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
      await self.clients.claim();
    }catch(err){}
  })());
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let u; try{ u = new URL(req.url); }catch(err){ return; }
  if (u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/') || u.pathname === '/health' || u.pathname === '/sw.js') return;   /* شبكة فقط */
  if (req.mode === 'navigate' || u.pathname === '/' || u.pathname.endsWith('.html')){
    e.respondWith((async () => {
      try{
        const r = await fetch(req);
        if (r && r.ok){ try{ const c = await caches.open(CACHE); await c.put('/', r.clone()); }catch(err){} }
        return r;
      }catch(err){
        try{
          const c = await caches.open(CACHE);
          const hit = (await c.match('/')) || (await c.match(req));
          if (hit) return hit;
        }catch(err2){}
        return new Response('<html dir="rtl"><body style="font-family:Tahoma;text-align:center;padding:40px"><h2>لا يوجد اتصال بالإنترنت</h2><p>افتح البرنامج مرة واحدة وأنت متصل ليُحفظ على جهازك.</p></body></html>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
  }
});
