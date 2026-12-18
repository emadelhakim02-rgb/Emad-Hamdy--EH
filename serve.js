#!/usr/bin/env node
/* ============================================================
   سنترال الحكيم — سيرفر الاستضافة + المزامنة التلقائية بين الأجهزة
   ------------------------------------------------------------
   التشغيل:   node serve.js [رقم-المنفذ]
              (أو ضع PORT في متغير بيئة على أي استضافة: render/railway/vps…)

   السيرفر يقدّم:
     • البرنامج نفسه (hakim-central.html) لكل الأجهزة التي تفتح الرابط
     • المزامنة التلقائية — بدون أي إدخال يدوي في البرنامج:
         GET   /api/health              فحص وجود سيرفر المزامنة
         GET   /api/sync?shop=main      قراءة نسخة المحل الحالية
         POST  /api/sync                إنشاء النسخة الأولى (Rev 1)
         PATCH /api/sync?shop=main&rev=N  رفع تعديل بشرط أن السحابة ما زالت Rev N
                                        (وإلا 409 = «تغيّرت» فيعيد البرنامج الدمج تلقائياً)
         GET   /api/events?shop=main    بث فوري (SSE): أي جهاز يرفع → الباقي يُبلَّغ في نفس اللحظة
     • البيانات تُحفظ في data/sync-db.json بجانب السيرفر (تبقى بعد إعادة التشغيل)

   كل جهاز يفتح نفس الرابط (ونفس ?shop= إن أردت أكثر من محل) → يشترك في نفس البيانات
   تلقائياً: لا Supabase ولا مفاتيح ولا روابط يدوية.
   ============================================================ */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = parseInt(process.argv[2], 10) || parseInt(process.env.PORT, 10) || 8080;
const FILE = path.join(__dirname, 'hakim-central.html');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'sync-db.json');
const MAX_BODY = 12 * 1024 * 1024;

/* ---------- مخزن البيانات (ملف JSON واحد) ---------- */
let db = { v: 1, shops: {} };
try {
  if (fs.existsSync(DB_FILE)) {
    const j = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (j && typeof j === 'object') db = j;
  }
} catch (e) { console.error('تحذير: تعذر قراءة ملف البيانات — سيُبدأ فارغاً:', e.message); }
if (!db.shops || typeof db.shops !== 'object') db.shops = {};

let saveT = null;
function saveNow(){
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) { console.error('تعذر حفظ البيانات:', e.message); }
}
function saveSoon(){ if (saveT) return; saveT = setTimeout(() => { saveT = null; saveNow(); }, 200); }

process.on('SIGINT', () => { saveNow(); process.exit(0); });
process.on('SIGTERM', () => { saveNow(); process.exit(0); });
process.on('exit', () => { try { saveNow(); } catch (e) {} });

function lanIPs(){
  const out = [];
  try{
    const ifs = os.networkInterfaces();
    Object.keys(ifs).forEach(name => (ifs[name] || []).forEach(a => {
      if (a && a.family === 'IPv4' && !a.internal) out.push(a.address);
    }));
  }catch(e){}
  return out;
}

/* ---------- أدوات HTTP ---------- */
function json(res, code, obj){
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': b.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS'
  });
  res.end(b);
}
function rowOf(s){ return { shop_id: s.shop_id, rev: s.rev, device: s.device || '', updated_at: s.updated_at || '', state: s.state }; }
function validState(st){ return !!(st && typeof st === 'object' && !Array.isArray(st) && Array.isArray(st.users)); }
function readBody(req){
  return new Promise((resolve, reject) => {
    const chunks = []; let len = 0;
    req.on('data', c => { len += c.length; if (len > MAX_BODY){ reject(new Error('too_big')); try{ req.destroy(); }catch(e){} return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ---------- البث الفوري (SSE) ---------- */
const sseByShop = new Map();
function sseAdd(shop, res){
  let set = sseByShop.get(shop);
  if (!set){ set = new Set(); sseByShop.set(shop, set); }
  set.add(res);
}
function ssePush(shop, ev, data){
  const set = sseByShop.get(shop); if (!set) return;
  const msg = 'event: ' + ev + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for (const res of Array.from(set)){
    try { res.write(msg); } catch (e) { set.delete(res); }
  }
}
setInterval(() => {
  for (const set of sseByShop.values()) for (const res of Array.from(set)){
    try { res.write(': ping\n\n'); } catch (e) { set.delete(res); }
  }
}, 20000).unref();

/* ---------- واجهة المزامنة ---------- */
async function handleApi(req, res, u){
  const p = u.pathname;
  if (p === '/api/health'){
    return json(res, 200, { ok: true, app: 'hakim-central', sync: true, v: 1, shops: Object.keys(db.shops).length, time: new Date().toISOString() });
  }
  if (p === '/api/events'){
    const shop = String(u.searchParams.get('shop') || 'main').slice(0, 60) || 'main';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*'
    });
    res.write('retry: 2000\n\n');
    const cur = db.shops[shop];
    if (cur) res.write('event: rev\ndata: ' + JSON.stringify({ rev: cur.rev, device: cur.device || '' }) + '\n\n');
    sseAdd(shop, res);
    req.on('close', () => { const set = sseByShop.get(shop); if (set) set.delete(res); });
    return;
  }
  if (p === '/api/sync'){
    const m = req.method || 'GET';
    if (m === 'OPTIONS'){ res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS' }); return res.end(); }
    if (m === 'GET'){
      const shop = String(u.searchParams.get('shop') || '').slice(0, 60);
      const s = db.shops[shop];
      if (!s) return json(res, 200, { found: false });
      return json(res, 200, { found: true, row: rowOf(s) });
    }
    if (m === 'POST'){
      let body = null;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: 'bad_json' }); }
      const shop = String((body && body.shop_id) || u.searchParams.get('shop') || '').slice(0, 60);
      if (!shop || !validState(body && body.state)) return json(res, 400, { error: 'bad_request' });
      if (db.shops[shop]) return json(res, 409, { error: 'exists', rev: db.shops[shop].rev });
      const row = { shop_id: shop, rev: 1, device: String(body.device || ''), updated_at: new Date().toISOString(), state: body.state };
      db.shops[shop] = row; saveSoon();
      ssePush(shop, 'rev', { rev: 1, device: row.device });
      return json(res, 201, { ok: true, row: rowOf(row) });
    }
    if (m === 'PATCH'){
      const shop = String(u.searchParams.get('shop') || '').slice(0, 60);
      const expected = parseInt(u.searchParams.get('rev') || '-1', 10);
      let body = null;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: 'bad_json' }); }
      const cur = db.shops[shop];
      if (!cur) return json(res, 404, { error: 'not_found' });
      if (!validState(body && body.state)) return json(res, 400, { error: 'bad_request' });
      if (cur.rev !== expected) return json(res, 409, { error: 'conflict', rev: cur.rev });
      cur.rev = cur.rev + 1;
      cur.device = String(body.device || '');
      cur.updated_at = new Date().toISOString();
      cur.state = body.state;
      saveSoon();
      ssePush(shop, 'rev', { rev: cur.rev, device: cur.device });
      return json(res, 200, { ok: true, row: rowOf(cur) });
    }
    return json(res, 405, { error: 'method' });
  }
  return json(res, 404, { error: 'not_found' });
}

/* ---------- السيرفر ---------- */
const server = http.createServer((req, res) => {
  try{
    const u = new URL(req.url || '/', 'http://localhost');
    if (u.pathname === '/health'){ res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('ok'); return; }
    if (u.pathname.startsWith('/api/')){ handleApi(req, res, u).catch(e => { try{ json(res, 500, { error: (e && e.message) || String(e) }); }catch(_){} }); return; }
    if (u.pathname === '/favicon.ico'){ res.writeHead(204); res.end(); return; }
    if (u.pathname === '/sw.js'){
      let sw;
      try{ sw = fs.readFileSync(path.join(__dirname, 'sw.js')); }
      catch(e){ res.writeHead(404, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end('// sw missing'); return; }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': sw.length, 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
      res.end(sw); return;
    }
    let body;
    try{ body = fs.readFileSync(FILE); }
    catch(e){ res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('hakim-central.html not found next to serve.js'); return; }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  }catch(e){
    try{ res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('server error'); }catch(_){}
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  const shops = Object.keys(db.shops);
  console.log('سنترال الحكيم يعمل الآن — المزامنة التلقائية مفعّلة:');
  console.log('  على هذا الجهاز:   http://localhost:' + PORT + '/');
  ips.forEach(ip => console.log('  من أجهزة نفس الشبكة: http://' + ip + ':' + PORT + '/'));
  console.log('  كل جهاز يفتح نفس الرابط → نفس البيانات تلقائياً (بدون أي إعداد).');
  console.log('  محلات محفوظة على السيرفر: ' + (shops.length ? shops.join(', ') : 'لا يوجد بعد — أول جهاز يفتح الرابط ينشئها'));
  console.log('  (اضغط Ctrl+C لإيقاف السيرفر — البيانات محفوظة في data/sync-db.json)');
});
