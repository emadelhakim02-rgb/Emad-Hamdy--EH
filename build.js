/* بناء ملف HTML واحد مستقل: hakim-central.html */
const fs = require('fs');
const path = require('path');
const dir = __dirname, src = path.join(dir, 'src');
const order = ['a_core.js','b_ui.js','c1_master.js','c2_master.js','d1_billing.js','d2_billing.js','e1_ops.js','e2_ops.js','e3_settings.js','f1_reports.js','f2_dashboard.js','g_cloud.js','h_hosted.js','i_synccheck.js','z_boot.js'];
const css = fs.readFileSync(path.join(src, 'style.css'), 'utf8');
let js = '';
for (const f of order){
  const p = path.join(src, f);
  if (!fs.existsSync(p)) { console.error('MISSING', f); process.exit(1); }
  js += '\n/* ================= ' + f + ' ================= */\n' + fs.readFileSync(p, 'utf8') + '\n';
}
if (/<\/script/i.test(js)) { console.error('JS contains </script — fix it'); process.exit(1); }
if (/<\/style/i.test(css)) { console.error('CSS contains </style — fix it'); process.exit(1); }
let html = fs.readFileSync(path.join(src, 'shell_top.html'), 'utf8');
html = html.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
fs.writeFileSync(path.join(dir, 'hakim-central.html'), html, 'utf8');
/* نسخة جاهزة للنشر على رابط: مجلد deploy/ فيه index.html — ارفعه كما هو (Netlify Drop / Cloudflare Pages / GitHub Pages) */
try{
  const dep = path.join(dir, 'deploy');
  if (!fs.existsSync(dep)) fs.mkdirSync(dep);
  fs.writeFileSync(path.join(dep, 'index.html'), html, 'utf8');
}catch(e){ console.error('deploy copy skipped:', e.message); }
console.log('BUILT hakim-central.html', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB', '| JS lines:', js.split('\n').length, '| + deploy/index.html');
