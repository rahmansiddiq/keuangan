/* Keuangan Rumah — PWA, data lokal + backup Google Drive */
{
const KEY = 'keuanganRumah.v1';
const BACKUP_NAME = 'KeuanganRumah_backup.json';
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email profile';
const COLORS = ['#ff5c8a','#3aa0ff','#f2a516','#2bb673','#9b6bff','#ff8a3d','#13b5b1','#e85d9a','#6c8ebf','#c0a062','#7d8a99','#4cc38a'];

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const rp = n => (n < 0 ? '-' : '') + 'Rp' + Math.round(Math.abs(n)).toLocaleString('id-ID');
const rpShort = n => { const a = Math.abs(n); return (n<0?'-':'') + (a>=1e9 ? (a/1e9).toFixed(1).replace('.0','')+' M' : a>=1e6 ? (a/1e6).toFixed(1).replace('.0','')+' jt' : a>=1e3 ? Math.round(a/1e3)+' rb' : a); };
const pad = n => String(n).padStart(2,'0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const ym = s => s.slice(0,7);
const BULAN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const HARI = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
const ymLabel = k => { const [y,m] = k.split('-'); return BULAN[+m-1] + ' ' + y; };
const dayLabel = s => { const [y,m,d] = s.split('-').map(Number); const dt = new Date(y,m-1,d); return `${HARI[dt.getDay()]}, ${d} ${BULAN[m-1].slice(0,3)} ${y}`; };
const parseAmt = s => Number(String(s).replace(/[^\d]/g,'')) || 0;

/* ---------- data ---------- */
function seed() {
  const cat = (name, type, i) => ({ id: `c-${type}-${i}`, name, type, color: COLORS[i % COLORS.length], upd: 0 });
  const outs = ['Makan & Belanja Dapur','Listrik','Air (PDAM)','Internet & Pulsa','Transportasi & BBM','Pendidikan Anak','Kesehatan','Cicilan','Rumah Tangga','Hiburan','Sedekah & Zakat','Lain-lain'];
  const ins = ['Gaji','Proyek / Fee','Bonus','Lain-lain'];
  return {
    version: 1,
    accounts: [
      { id: 'a-tunai', name: 'Tunai', initial: 0, upd: 0 },
      { id: 'a-bank', name: 'Rekening Bank', initial: 0, upd: 0 },
      { id: 'a-ewallet', name: 'E-wallet', initial: 0, upd: 0 }
    ],
    categories: [...outs.map((n,i)=>cat(n,'out',i)), ...ins.map((n,i)=>({ ...cat(n,'in',i), color: COLORS[(i+3) % COLORS.length] }))],
    tx: [], goals: [], saves: [], budgets: {}, budgetUpd: {}, deleted: {},
    settings: { clientId: '', apiKey: '', fileId: '', role: '', autoBackup: true, lastBackup: null, user: null },
    updatedAt: Date.now()
  };
}
let S;
try { S = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { S = seed(); }
S.settings = Object.assign({ clientId:'', apiKey:'', fileId:'', role:'', autoBackup:true, lastBackup:null, user:null }, S.settings);
S.budgetUpd ||= {}; S.deleted ||= {}; S.goals ||= []; S.saves ||= [];
for (const k of ['accounts','categories','tx','goals','saves']) for (const x of S[k]) if (x.upd == null) x.upd = x.created || 1;
const me = () => S.settings.user?.email || '';
const meName = () => (S.settings.user?.given_name || S.settings.user?.name || '').split(' ')[0];
const stamp = o => { o.upd = Date.now(); return o; };
const tomb = id => { S.deleted[id] = Date.now(); };

/* ---------- penggabungan dua buku kas (per item, yang terbaru menang) ---------- */
const COLL = ['accounts','categories','tx','goals','saves'];
const DATA_KEYS = [...COLL,'budgets','budgetUpd','deleted'];
function mergeData(a, b) {
  const out = {}, del = { ...(a.deleted||{}) };
  for (const [k, v] of Object.entries(b.deleted||{})) del[k] = Math.max(del[k]||0, v);
  for (const k of COLL) {
    const m = new Map();
    for (const x of [...(a[k]||[]), ...(b[k]||[])]) { const o = m.get(x.id); if (!o || (x.upd||0) > (o.upd||0)) m.set(x.id, x); }
    out[k] = [...m.values()].filter(x => !(del[x.id] >= (x.upd||0))).sort((x,y) => x.id < y.id ? -1 : 1);
  }
  out.budgets = {}; out.budgetUpd = {};
  for (const id of new Set([...Object.keys(a.budgets||{}), ...Object.keys(b.budgets||{})])) {
    const ua = a.budgetUpd?.[id]||0, ub = b.budgetUpd?.[id]||0, src = ub > ua ? b : a;
    if (src.budgets?.[id] != null) out.budgets[id] = src.budgets[id];
    out.budgetUpd[id] = Math.max(ua, ub);
  }
  out.deleted = del;
  return out;
}
const dataStr = o => JSON.stringify(DATA_KEYS.map(k => o[k] || null));
function save(skipBackup) {
  S.updatedAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Gagal menyimpan: memori penuh'); }
  if (!skipBackup && S.settings.autoBackup) scheduleBackup();
}
const acc = id => S.accounts.find(a => a.id === id);
const cat = id => S.categories.find(c => c.id === id);

/* ---------- toast + undo ---------- */
let toastT, undoFn;
function toast(msg, undo) {
  $('#toastMsg').textContent = msg; undoFn = undo;
  $('#toastAct').hidden = !undo; $('#toast').classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => $('#toast').classList.remove('on'), undo ? 5000 : 2600);
}
$('#toastAct').onclick = () => { if (undoFn) { undoFn(); undoFn = null; } $('#toast').classList.remove('on'); };

/* ---------- perhitungan ---------- */
function balances() {
  const b = {}; S.accounts.forEach(a => b[a.id] = Number(a.initial) || 0);
  for (const t of S.tx) {
    if (t.type === 'in') b[t.accountId] = (b[t.accountId]||0) + t.amount;
    else if (t.type === 'out') b[t.accountId] = (b[t.accountId]||0) - t.amount;
    else { b[t.accountId] = (b[t.accountId]||0) - t.amount; b[t.toAccountId] = (b[t.toAccountId]||0) + t.amount; }
  }
  for (const v of S.saves) if (v.accountId && v.accountId in b) b[v.accountId] -= v.amount; // setor = keluar dari dompet, tarik (negatif) = kembali
  return b;
}
function monthSum(k) {
  let i = 0, o = 0; const byCat = {};
  for (const t of S.tx) if (ym(t.date) === k) {
    if (t.type === 'in') i += t.amount;
    if (t.type === 'out') { o += t.amount; byCat[t.categoryId] = (byCat[t.categoryId]||0) + t.amount; }
  }
  return { i, o, byCat };
}

/* ---------- navigasi ---------- */
let cur = today().slice(0,7);
const shiftMonth = (k, d) => { let [y,m] = k.split('-').map(Number); m += d; while (m<1){m+=12;y--} while(m>12){m-=12;y++} return `${y}-${pad(m)}`; };
$$('[data-m]').forEach(b => b.onclick = () => { cur = shiftMonth(cur, +b.dataset.m); render(); kick(); });
const TITLES = { home:'Keuangan Rumah', tx:'Transaksi', rekap:'Rekap Cash Flow', bud:'Anggaran', goals:'Tabungan', more:'Akun & Pengaturan' };
const NAVOF = { bud:'rekap' };
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const timers = new WeakMap();
function flash(el, cls, ms) { // pasang kelas animasi sebentar, lalu lepas agar render ulang tidak beranimasi lagi
  if (!el || reduce.matches) return;
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  clearTimeout(timers.get(el)); timers.set(el, setTimeout(() => el.classList.remove(cls), ms));
}
function stagger(root) { (root || document).querySelectorAll('.stg').forEach(g => [...g.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 12)))); }
function kick(v) { const el = $('#v-' + (v || view)); stagger(el); flash(el, 'anim', 1600); }
const shown = new Map(), live = new Map();
function countUp(el, to) {
  const key = el.id || el.dataset.k || el; const from = shown.get(key) ?? 0; shown.set(key, to); live.set(key, to);
  if (reduce.matches || from === to || !el.isConnected) { el.textContent = rp(to); return; }
  const t0 = performance.now(), dur = 700, ease = x => 1 - (1 - x) ** 3;
  const step = now => { const k = Math.min(1, (now - t0) / dur); el.textContent = rp(from + (to - from) * ease(k)); if (k < 1 && live.get(key) === to && el.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function go(v) {
  if (!TITLES[v]) v = 'home';
  const changed = v !== view;
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'v-'+v));
  $$('.nav [data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === (NAVOF[v] || v)));
  setTitle(v); window.scrollTo(0,0);
  if (changed) { flash($('#v-'+v), 'enter', 900); kick(v); if (v === 'rekap') drawRekap(); if (v === 'home') drawFlow(); }
  if (location.hash !== '#'+v) history.replaceState(null,'','#'+v);
}
$$('.nav [data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
$('#fab').onclick = () => openTx();
let view = 'home';
function setTitle(v) {
  view = v; const h = new Date().getHours();
  const sapa = h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam';
  $('#greet').textContent = v === 'home' ? sapa + ',' : '';
  $('#title').textContent = v === 'home' ? (meName() || 'Keuangan Rumah') : TITLES[v];
}
document.addEventListener('click', e => {
  const n = e.target.closest('[data-new]');
  if (n) { openTx(); const b = $(`#seg [data-t="${n.dataset.new}"]`); if (b) b.click(); return; }
  const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
});
$('#fTabs').onclick = e => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  $$('#fTabs button').forEach(x => x.classList.toggle('on', x === b));
  $('#fType').value = b.dataset.f; renderTx();
};
$('#avatarBtn').onclick = () => go('more');

/* ---------- render ---------- */
function txRow(t) {
  const c = cat(t.categoryId), a = acc(t.accountId), to = acc(t.toAccountId);
  const name = t.type === 'tf' ? 'Transfer' : (c ? c.name : 'Tanpa kategori');
  const sub = (t.type === 'tf' ? `${a?.name||'?'} → ${to?.name||'?'}` : (a?.name||'') + (t.note ? ' · ' + t.note : '')) + (S.settings.fileId && t.by && t.by !== me() && t.byName ? ' · oleh ' + t.byName : '');
  const col = t.type === 'tf' ? '#6c8ebf' : (c?.color || '#7d8a99');
  const sign = t.type === 'in' ? '+' : t.type === 'out' ? '−' : '';
  return `<div class="tx" data-id="${esc(t.id)}"><div class="ic" style="background:${esc(col)}1f;color:${esc(col)}">${esc(name.slice(0,1).toUpperCase())}</div>
    <div class="t"><b>${esc(name)}</b><small>${esc(sub)}</small></div><div class="a ${t.type} num">${sign}${esc(rp(t.amount))}</div></div>`;
}
const sorted = () => [...S.tx].sort((a,b) => b.date.localeCompare(a.date) || b.created - a.created);

function renderHome() {
  const b = balances(), m = monthSum(cur);
  $('#monthLbl').textContent = ymLabel(cur);
  countUp($('#totBal'), Object.values(b).reduce((s,x)=>s+x,0));
  countUp($('#mIn'), m.i); countUp($('#mOut'), m.o);
  renderHomeGoals();
  $('#accList').innerHTML = S.accounts.map(a => `<div class="card"><span class="muted">${esc(a.name)}</span><b class="num">${esc(rp(b[a.id]||0))}</b></div>`).join('');
  // donut
  const ent = Object.entries(m.byCat).sort((x,y)=>y[1]-x[1]);
  const tot = ent.reduce((s,e)=>s+e[1],0);
  let svg = `<circle cx="75" cy="75" r="56" fill="none" stroke="var(--line)" stroke-width="22"/>`, off = 0;
  const C = 2*Math.PI*56;
  for (const [id,v] of ent) { const len = v/tot*100; svg += `<circle class="seg-d" pathLength="100" cx="75" cy="75" r="56" fill="none" stroke="${esc(cat(id)?.color||'#7d8a99')}" stroke-width="22" stroke-dasharray="${len} ${100-len}" stroke-dashoffset="${-off}" transform="rotate(-90 75 75)"/>`; off += len; }
  svg += `<text x="75" y="72" text-anchor="middle" font-size="12" fill="var(--mute)">Total</text><text x="75" y="90" text-anchor="middle" font-size="15" font-weight="700" fill="var(--ink)">${esc(rpShort(tot))}</text>`;
  $('#donut').innerHTML = svg;
  $('#legend').innerHTML = ent.length ? ent.slice(0,7).map(([id,v]) => `<div><i style="background:${esc(cat(id)?.color)}"></i><span>${esc(cat(id)?.name||'?')}</span><b class="num">${Math.round(v/tot*100)}%</b></div>`).join('') : '<div class="muted">Belum ada pengeluaran bulan ini.</div>';
  const rec = sorted().slice(0,6);
  $('#recent').innerHTML = rec.length ? rec.map(txRow).join('') : '<div class="empty">Belum ada transaksi. Ketuk tombol + untuk mencatat yang pertama.</div>';
  drawFlow();
}
const flow = $('#flow');
function drawFlow() {
  const W = flow.clientWidth, H = flow.clientHeight; if (!W) return;
  const ks = []; for (let i=5;i>=0;i--) ks.push(shiftMonth(cur,-i));
  const d = ks.map(k => monthSum(k));
  const max = Math.max(1, ...d.map(x => Math.max(x.i,x.o)));
  const gw = W/6, bw = Math.min(14, gw/4), base = H-22;
  let s = '';
  d.forEach((x,i) => {
    const cx = gw*i + gw/2, hi = x.i/max*(base-8), ho = x.o/max*(base-8);
    s += `<rect class="grow" style="--i:${i}" x="${cx-bw-1}" y="${base-hi}" width="${bw}" height="${hi}" rx="3" fill="var(--pri)" opacity="${ks[i]===cur?1:.55}"/>`;
    s += `<rect class="grow" style="--i:${i}" x="${cx+1}" y="${base-ho}" width="${bw}" height="${ho}" rx="3" fill="var(--out)" opacity="${ks[i]===cur?1:.45}"/>`;
    s += `<text x="${cx}" y="${H-4}" text-anchor="middle" font-size="11" fill="${ks[i]===cur?'var(--ink)':'var(--mute)'}" font-weight="${ks[i]===cur?700:400}">${BULAN[+ks[i].slice(5)-1].slice(0,3)}</text>`;
  });
  flow.innerHTML = s;
}
const flowRO = new ResizeObserver(drawFlow); flowRO.observe(flow);

function renderTx() {
  const q = $('#q').value.trim().toLowerCase(), ft = $('#fType').value;
  const list = sorted().filter(t => (!ft || t.type === ft) && (!q || [(cat(t.categoryId)?.name||''), t.note||'', acc(t.accountId)?.name||''].join(' ').toLowerCase().includes(q)));
  if (!list.length) { $('#txList').innerHTML = '<div class="empty">Tidak ada transaksi yang cocok.</div>'; return; }
  const groups = {}; list.slice(0,400).forEach(t => (groups[t.date] ||= []).push(t));
  $('#txList').innerHTML = Object.entries(groups).map(([d, ts]) => {
    const net = ts.reduce((s,t)=> s + (t.type==='in'?t.amount: t.type==='out'?-t.amount:0), 0);
    return `<div class="day"><span>${esc(dayLabel(d))}</span><span class="num">${esc(rp(net))}</span></div><div class="card" style="padding:0 16px;margin:0">${ts.map(txRow).join('')}</div>`;
  }).join('');
}
$('#q').oninput = renderTx; $('#fType').onchange = renderTx;
document.addEventListener('click', e => { const r = e.target.closest('.tx'); if (r) openTx(S.tx.find(t => t.id === r.dataset.id)); });

function renderBud() {
  const m = monthSum(cur);
  const outs = S.categories.filter(c=>c.type==='out');
  const totLim = outs.reduce((s,c)=>s+(Number(S.budgets[c.id])||0),0), totUsed = outs.reduce((s,c)=>s+(Number(S.budgets[c.id])?(m.byCat[c.id]||0):0),0);
  const tp = totLim ? Math.min(100, totUsed/totLim*100) : 0;
  $('#budSum').innerHTML = `<small>Anggaran ${esc(ymLabel(cur))}</small><b class="num">${esc(rp(totLim))}</b><div class="bar"><i style="width:${tp}%"></i></div><div class="row"><span class="sp num">Terpakai ${esc(rp(totUsed))}</span><span class="num">${totLim ? (totUsed<=totLim ? 'Sisa '+esc(rp(totLim-totUsed)) : 'Lebih '+esc(rp(totUsed-totLim))) : 'Belum ada batas'}</span></div>`;
  $('#budList').innerHTML = '' + S.categories.filter(c=>c.type==='out').map(c => {
    const lim = Number(S.budgets[c.id])||0, used = m.byCat[c.id]||0, p = lim ? used/lim : 0;
    const cls = p > 1 ? 'over' : p >= .8 ? 'warn' : '';
    return `<div class="bud"><div class="row"><b class="sp">${esc(c.name)}</b><input inputmode="numeric" data-bud="${esc(c.id)}" value="${lim ? lim.toLocaleString('id-ID') : ''}" placeholder="Batas" aria-label="Batas ${esc(c.name)}"></div>
      <div class="row muted"><span class="sp num">Terpakai ${esc(rp(used))}</span><span class="num">${lim ? (used<=lim ? 'Sisa '+esc(rp(lim-used)) : 'Lebih '+esc(rp(used-lim))) : ''}</span></div>
      ${lim ? `<div class="bar"><i class="${cls}" style="width:${Math.min(100,p*100)}%"></i></div>` : ''}</div>`;
  }).join('');
}
document.addEventListener('change', e => {
  const i = e.target.closest('[data-bud]'); if (!i) return;
  const v = parseAmt(i.value); S.budgets[i.dataset.bud] = v; S.budgetUpd[i.dataset.bud] = Date.now();
  save(); renderBud();
});

function renderMore() {
  const u = S.settings.user, g = gReady();
  $('#gState').innerHTML = u
    ? `<div class="row"><b>${esc(u.name||u.email)}</b><span class="muted">${esc(u.email||'')}</span></div><div class="muted">Sinkron terakhir: ${S.settings.lastBackup > 1 ? esc(new Date(S.settings.lastBackup).toLocaleString('id-ID')) : 'belum pernah'}</div>`
    : S.settings.role === 'member' ? `<p style="margin:0"><b>Undangan dari ${esc(S.settings.inviter || 'pasangan')}.</b> <span class="muted">Ketuk Masuk dengan Google memakai email yang diundang. Jika diminta, pilih file KeuanganRumah_backup.json.</span></p>`
    : `<p class="muted" style="margin:0">Masuk dengan akun Google untuk menyimpan buku kas di Google Drive dan berbagi dengan pasangan.${S.settings.clientId ? '' : ' Isi Google Client ID di bawah terlebih dahulu.'}</p>`;
  $('#gLogin').hidden = !!u; $('#gLogout').hidden = !u; $('#gBackup').hidden = !u;
  const owner = S.settings.role !== 'member', shared = owner && (S.settings.partners||[]).length;
  $('#shareCard').hidden = !u;
  $('#shareOwner').hidden = !owner; $('#shareMember').hidden = owner;
  $('#shareMember').innerHTML = `<p style="margin:0">Anda tergabung di buku kas bersama ${esc(S.settings.inviter ? 'milik ' + S.settings.inviter : '')}. Catatan dari kedua HP digabung otomatis.</p>`;
  $('#partnerList').innerHTML = (S.settings.partners||[]).map(e => `<div class="mrow"><span>${esc(e)}</span><span class="muted">bisa mengedit</span></div>`).join('');
  $('#invBox').hidden = !shared; if (shared) $('#invLink').value = inviteLink();
  $('#apiKey').value = S.settings.apiKey || '';
  $('#gLogin').disabled = !S.settings.clientId || (!g && !useRedirect());
  $('#autoBk').checked = !!S.settings.autoBackup;
  $('#clientId').value = S.settings.clientId;
  const pic = u?.picture ? `<img alt="" src="${esc(u.picture)}" referrerpolicy="no-referrer">` : esc((u?.name||u?.email||'K').slice(0,1).toUpperCase());
  $('#profAv').innerHTML = pic; $('#profName').textContent = u ? (u.name || u.email) : 'Keuangan Rumah';
  $('#profMail').textContent = u ? (u.email || '') : 'Belum masuk akun Google';
  if (view === 'home') setTitle('home');
  const av = $('#avatarBtn');
  av.innerHTML = u?.picture ? `<img alt="" src="${esc(u.picture)}" referrerpolicy="no-referrer">` : esc((u?.name||u?.email||'?').slice(0,1).toUpperCase());
  $('#accMgr').innerHTML = S.accounts.map(a => `<div class="mrow"><span>${esc(a.name)}</span><span class="muted num">Awal ${esc(rp(a.initial||0))}</span><button class="btn" data-ea="${esc(a.id)}">Ubah</button></div>`).join('');
  $('#catMgr').innerHTML = S.categories.map(c => `<div class="mrow"><i style="background:${esc(c.color)}"></i><span>${esc(c.name)}</span><span class="muted">${c.type==='in'?'Masuk':'Keluar'}</span><button class="btn" data-ec="${esc(c.id)}">Ubah</button></div>`).join('');
}
/* ---------- REKAP CASH FLOW ---------- */
let rYear = +today().slice(0,4), rAcc = '', rType = '', rOpen = '';
$$('[data-y]').forEach(b => b.onclick = () => { rYear += +b.dataset.y; rOpen = ''; renderRekap(); kick('rekap'); });
$('#rAcc').onclick = e => { const b = e.target.closest('[data-ra]'); if (!b) return; rAcc = b.dataset.ra; rOpen = ''; renderRekap(); kick('rekap'); };
$('#rType').onclick = e => { const b = e.target.closest('[data-rt]'); if (!b) return; rType = b.dataset.rt; $$('#rType button').forEach(x => x.classList.toggle('on', x === b)); renderRekap(); kick('rekap'); };
// angka per bulan untuk satu tahun, mengikuti filter dompet
function rekapData() {
  const months = Array.from({ length: 12 }, (_, i) => ({ k: `${rYear}-${pad(i+1)}`, i: 0, o: 0, mv: 0, cin: {}, cout: {} }));
  const idx = k => (k.slice(0,4) == rYear ? +k.slice(5,7) - 1 : -1);
  const inAcc = id => !rAcc || id === rAcc;
  let open = S.accounts.filter(a => inAcc(a.id)).reduce((s, a) => s + (Number(a.initial) || 0), 0); // saldo sebelum tahun ini
  const startK = `${rYear}-01`;
  const add = (k, field, v, catId) => {
    if (k < startK) { open += field === 'o' ? -v : v; return; }
    const m = months[idx(k)]; if (!m) return;
    if (field === 'o') { m.o += v; if (catId) m.cout[catId] = (m.cout[catId] || 0) + v; }
    else if (field === 'i') { m.i += v; if (catId) m.cin[catId] = (m.cin[catId] || 0) + v; }
    else m.mv += v;
  };
  for (const t of S.tx) {
    const k = ym(t.date);
    if (t.type === 'in' && inAcc(t.accountId)) add(k, 'i', t.amount, t.categoryId);
    else if (t.type === 'out' && inAcc(t.accountId)) add(k, 'o', t.amount, t.categoryId);
    else if (t.type === 'tf' && rAcc) { if (t.accountId === rAcc) add(k, 'mv', -t.amount); if (t.toAccountId === rAcc) add(k, 'mv', t.amount); }
  }
  for (const v of S.saves) if (v.accountId && inAcc(v.accountId)) add(ym(v.date), 'mv', -v.amount);
  let bal = open; const nowK = today().slice(0,7);
  for (const m of months) { bal += m.i - m.o + m.mv; m.net = m.i - m.o; m.bal = m.k <= nowK ? bal : null; m.has = m.i || m.o || m.mv; }
  return { months, open };
}
function renderRekap() {
  $('#yearLbl').textContent = 'Tahun ' + rYear;
  const accs = [{ id: '', name: 'Semua dompet' }, ...S.accounts];
  if (rAcc && !acc(rAcc)) rAcc = '';
  $('#rAcc').innerHTML = accs.map(a => `<button data-ra="${esc(a.id)}" class="${a.id === rAcc ? 'on' : ''}">${esc(a.name)}</button>`).join('');
  const { months } = rekapData(), nowK = today().slice(0,7);
  const tot = months.reduce((s, m) => ({ i: s.i + m.i, o: s.o + m.o, mv: s.mv + m.mv }), { i: 0, o: 0, mv: 0 });
  const active = months.filter(m => m.has && m.k <= nowK).length || 1;
  const lastBal = [...months].reverse().find(m => m.bal != null)?.bal;
  const accName = rAcc ? acc(rAcc)?.name : 'semua dompet';
  const cards = [];
  if (rType !== 'out') cards.push(['Total pemasukan', tot.i, 'pos']);
  if (rType !== 'in') cards.push(['Total pengeluaran', tot.o, 'neg']);
  if (!rType) cards.unshift(['Selisih (masuk − keluar) ' + rYear, tot.i - tot.o, 'net']);
  if (rType === 'in') cards.push(['Rata-rata per bulan', tot.i / active, '']);
  if (rType === 'out') cards.push(['Rata-rata per bulan', tot.o / active, '']);
  if (!rType) cards.push([lastBal != null ? 'Saldo akhir ' + accName : 'Rata-rata keluar / bulan', lastBal != null ? lastBal : tot.o / active, 'wide']);
  $('#rSum').innerHTML = cards.map(([l, v, c], i) => `<div class="card ${c === 'net' || c === 'wide' ? c : ''}"><small>${esc(l)}</small><b class="num" data-k="rs${i}" data-cu="${v}">${esc(rp(shown.get('rs' + i) ?? 0))}</b></div>`).join('');
  $$('#rSum [data-cu]').forEach(el => countUp(el, +el.dataset.cu));
  $('#rKeys').innerHTML = (rType !== 'out' ? '<span><i style="background:var(--pri)"></i>Masuk</span>' : '') + (rType !== 'in' ? '<span><i style="background:var(--out)"></i>Keluar</span>' : '') + (!rType ? '<span><i style="background:#f2a516;border-radius:50%"></i>Saldo</span>' : '');
  $('#rChartTtl').textContent = rType === 'in' ? 'Pemasukan per bulan' : rType === 'out' ? 'Pengeluaran per bulan' : 'Masuk & keluar per bulan';
  // tabel
  const showMv = months.some(m => m.mv);
  const head = `<thead><tr><th>Bulan</th>${rType !== 'out' ? '<th>Masuk</th>' : ''}${rType !== 'in' ? '<th>Keluar</th>' : ''}${!rType ? '<th>Selisih</th>' : ''}${showMv && !rType ? '<th class="hs">Pindah dana</th>' : ''}${!rType ? '<th class="hs">Saldo akhir</th>' : ''}</tr></thead>`;
  const cell = (v, cls) => `<td class="num ${cls || ''}">${v ? esc(rpShortFull(v)) : '–'}</td>`;
  const colN = 1 + (rType !== 'out') + (rType !== 'in') + (!rType) + (showMv && !rType) + (!rType);
  const body = months.map(m => {
    const lbl = BULAN[+m.k.slice(5) - 1];
    let row = `<tr class="m ${m.k === nowK ? 'cur' : ''} ${m.has ? '' : 'empty'}" data-mk="${m.k}"><td>${esc(lbl)}</td>`;
    if (rType !== 'out') row += cell(m.i, 'pos');
    if (rType !== 'in') row += cell(m.o, 'neg');
    if (!rType) row += `<td class="num ${m.net > 0 ? 'pos' : m.net < 0 ? 'neg' : ''}">${m.net ? esc(rpShortFull(m.net)) : '–'}</td>`;
    if (showMv && !rType) row += `<td class="num hs">${m.mv ? esc(rpShortFull(m.mv)) : '–'}</td>`;
    if (!rType) row += `<td class="num hs">${m.bal != null ? esc(rpShortFull(m.bal)) : '–'}</td>`;
    row += '</tr>';
    return row;
  }).join('');
  const foot = `<tfoot><tr><td>Total</td>${rType !== 'out' ? `<td class="num pos">${esc(rpShortFull(tot.i))}</td>` : ''}${rType !== 'in' ? `<td class="num neg">${esc(rpShortFull(tot.o))}</td>` : ''}${!rType ? `<td class="num">${esc(rpShortFull(tot.i - tot.o))}</td>` : ''}${showMv && !rType ? `<td class="num hs">${esc(rpShortFull(tot.mv))}</td>` : ''}${!rType ? `<td class="hs"></td>` : ''}</tr></tfoot>`;
  $('#rTable').innerHTML = head + '<tbody>' + body + '</tbody>' + foot;
  // rincian kategori setahun
  const yIn = {}, yOut = {};
  for (const m of months) { for (const [c, v] of Object.entries(m.cin)) yIn[c] = (yIn[c] || 0) + v; for (const [c, v] of Object.entries(m.cout)) yOut[c] = (yOut[c] || 0) + v; }
  const block = (ttl, obj) => { const e = Object.entries(obj).sort((a, b) => b[1] - a[1]); if (!e.length) return ''; const mx = e[0][1];
    return `<h2>${esc(ttl)}</h2><div class="card stg" style="padding:8px 16px">${e.map(([c, v]) => `<div class="bud" style="padding:10px 0"><div class="row"><span class="sp" style="font-weight:600">${esc(cat(c)?.name || 'Tanpa kategori')}</span><b class="num">${esc(rp(v))}</b></div><div class="bar"><i style="width:${v / mx * 100}%;background:${esc(cat(c)?.color || 'var(--pri)')}"></i></div></div>`).join('')}</div>`; };
  $('#rCats').innerHTML = (rType !== 'in' ? block('Pengeluaran per kategori ' + rYear, yOut) : '') + (rType !== 'out' ? block('Pemasukan per kategori ' + rYear, yIn) : '');
  stagger($('#v-rekap'));
  drawRekap();
}
const rpShortFull = n => (n < 0 ? '-' : '') + Math.round(Math.abs(n)).toLocaleString('id-ID');
function catBreak(m) {
  const part = (ttl, obj) => { const e = Object.entries(obj).sort((a, b) => b[1] - a[1]); if (!e.length) return '';
    return `<div class="muted" style="font-weight:700;margin:6px 0 2px">${ttl}</div>` + e.map(([c, v]) => `<div class="catrow"><i style="background:${esc(cat(c)?.color || '#7d8a99')}"></i><span>${esc(cat(c)?.name || 'Tanpa kategori')}</span><b class="num">${esc(rp(v))}</b></div>`).join(''); };
  const html = (rType !== 'out' ? part('Pemasukan', m.cin) : '') + (rType !== 'in' ? part('Pengeluaran', m.cout) : '');
  return html || '<div class="muted">Tidak ada transaksi di bulan ini.</div>';
}
$('#rTable').onclick = e => { const r = e.target.closest('tr.m'); if (r) openLedger(r.dataset.mk); };

/* ---------- MUTASI per bulan (gaya mobile banking) ---------- */
// Semua gerakan uang dengan tanda +/− untuk dompet terpilih, berurutan, untuk menghitung saldo berjalan.
function ledgerEntries() {
  const inAcc = id => !rAcc || id === rAcc, E = [];
  for (const t of S.tx) {
    const base = { date: t.date, created: t.created || 0, ref: t, kind: 'tx' };
    if (t.type === 'in' && inAcc(t.accountId)) E.push({ ...base, d: t.amount, flow: 'in' });
    else if (t.type === 'out' && inAcc(t.accountId)) E.push({ ...base, d: -t.amount, flow: 'out' });
    else if (t.type === 'tf') {
      if (!rAcc) E.push({ ...base, d: 0, flow: 'tf' });                // antar dompet: total tidak berubah
      else if (t.accountId === rAcc) E.push({ ...base, d: -t.amount, flow: 'out', tf: true });
      else if (t.toAccountId === rAcc) E.push({ ...base, d: t.amount, flow: 'in', tf: true });
    }
  }
  for (const v of S.saves) if (v.accountId && inAcc(v.accountId))
    E.push({ date: v.date, created: v.created || 0, ref: v, kind: 'save', d: -v.amount, flow: v.amount > 0 ? 'out' : 'in' });
  return E.sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
}
function ledgerMonth(k) {
  let bal = S.accounts.filter(a => !rAcc || a.id === rAcc).reduce((s, a) => s + (Number(a.initial) || 0), 0);
  const rows = [];
  for (const e of ledgerEntries()) {
    const mk = ym(e.date);
    if (mk > k) break;
    if (mk < k) { bal += e.d; continue; }
    if (!rows.length) rows.open = bal;
    bal += e.d; rows.push({ ...e, bal });
  }
  if (rows.open == null) rows.open = bal;
  rows.close = bal;
  return rows;
}
function ledgerRow(e) {
  let title, sub, ic, col, sign = e.d > 0 ? '+' : e.d < 0 ? '−' : '', amt = Math.abs(e.d) || e.ref.amount;
  if (e.kind === 'save') {
    const g = goalById(e.ref.goalId);
    title = (e.ref.amount > 0 ? 'Setor tabungan ' : 'Tarik tabungan ') + (g ? g.name : '');
    sub = [acc(e.ref.accountId)?.name, e.ref.note].filter(Boolean).join(' · ');
    col = g?.color || '#12805a'; ic = gIcon(g?.icon, col);
  } else if (e.ref.type === 'tf') {
    const a = acc(e.ref.accountId)?.name || '?', b = acc(e.ref.toAccountId)?.name || '?';
    title = e.tf ? (e.d > 0 ? 'Transfer masuk dari ' + a : 'Transfer keluar ke ' + b) : 'Transfer ' + a + ' → ' + b;
    sub = e.ref.note || 'Antar dompet'; col = '#4f6fa8'; ic = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8h14l-4-4M20 16H6l4 4"/></svg>';
  } else {
    const c = cat(e.ref.categoryId);
    title = c ? c.name : 'Tanpa kategori';
    sub = [!rAcc ? acc(e.ref.accountId)?.name : '', e.ref.note, S.settings.fileId && e.ref.by && e.ref.by !== me() && e.ref.byName ? 'oleh ' + e.ref.byName : ''].filter(Boolean).join(' · ');
    col = c?.color || '#7d8a99'; ic = esc(title.slice(0, 1).toUpperCase());
  }
  const cls = e.flow === 'tf' ? 'tf' : e.d > 0 ? 'in' : 'out';
  return `<div class="lg" ${e.kind === 'tx' ? `data-lt="${esc(e.ref.id)}"` : ''}>
    <div class="ic" style="background:${esc(col)}1f;color:${esc(col)}">${ic}</div>
    <div class="t"><b>${esc(title)}</b><small>${esc(sub || (e.d > 0 ? 'Pemasukan' : 'Pengeluaran'))}</small></div>
    <div class="r"><span class="a ${cls} num">${sign}${esc(rp(amt))}</span><small class="num">Saldo ${esc(rp(e.bal))}</small></div></div>`;
}
let lgMonth = '', lgType = '';
function openLedger(k, t) {
  lgMonth = k; lgType = t ?? rType;
  const rows = ledgerMonth(k);
  const masuk = rows.filter(e => e.d > 0).reduce((s, e) => s + e.d, 0), keluar = -rows.filter(e => e.d < 0).reduce((s, e) => s + e.d, 0);
  const shown = rows.filter(e => !lgType || (lgType === 'in' ? e.d > 0 : e.d < 0)).reverse();   // terbaru di atas
  const groups = {}; shown.forEach(e => (groups[e.date] ||= []).push(e));
  const accName = rAcc ? acc(rAcc)?.name : 'Semua dompet';
  const m = rekapMonthCats(k);
  openSheet(`<div class="lghead">
      <button class="iconbtn" id="lgPrev" aria-label="Bulan sebelumnya">‹</button>
      <div class="sp"><h3 id="shTitle">Mutasi ${esc(ymLabel(k))}</h3><div class="muted">${esc(accName)}</div></div>
      <button class="iconbtn" id="lgNext" aria-label="Bulan berikutnya">›</button></div>
    <div class="lgsum">
      <div><small>Saldo awal</small><b class="num">${esc(rp(rows.open))}</b></div>
      <div><small>Saldo akhir</small><b class="num">${esc(rp(rows.close))}</b></div>
      <div class="in"><small>Uang masuk</small><b class="num">+${esc(rp(masuk))}</b></div>
      <div class="out"><small>Uang keluar</small><b class="num">−${esc(rp(keluar))}</b></div>
    </div>
    <div class="pills" id="lgTabs" style="margin:12px 0 4px"><button data-lg="" class="${!lgType ? 'on' : ''}">Semua</button><button data-lg="in" class="${lgType === 'in' ? 'on' : ''}">Masuk</button><button data-lg="out" class="${lgType === 'out' ? 'on' : ''}">Keluar</button></div>
    <div class="lglist stg">${shown.length ? Object.entries(groups).map(([d, es]) => `<div class="day"><span>${esc(dayLabel(d))}</span></div>` + es.map(ledgerRow).join('')).join('') : '<div class="empty">Tidak ada transaksi di bulan ini.</div>'}</div>
    ${m ? `<details class="lgcat"><summary>Ringkasan per kategori</summary>${m}</details>` : ''}
    <div class="row" style="margin-top:14px"><button class="btn" id="lgCsv">Export CSV</button><span class="sp"></span><button class="btn pri" id="cancel">Tutup</button></div>`);
  sheet.classList.add('full');
  stagger(sheet); flash(sheet, 'anim', 1200);
  $('#cancel').onclick = closeSheet;
  $('#lgPrev').onclick = () => openLedger(shiftMonth(k, -1), lgType);
  $('#lgNext').onclick = () => openLedger(shiftMonth(k, 1), lgType);
  $('#lgTabs').onclick = e => { const b = e.target.closest('[data-lg]'); if (b) openLedger(k, b.dataset.lg); };
  sheet.querySelectorAll('[data-lt]').forEach(r => r.onclick = () => { const t = S.tx.find(x => x.id === r.dataset.lt); if (t) { sheet.classList.remove('full'); openTx(t); } });
  $('#lgCsv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const out = [['Tanggal', 'Keterangan', 'Dompet', 'Catatan', 'Masuk', 'Keluar', 'Saldo']].concat(rows.map(e => {
      const r = e.ref, name = e.kind === 'save' ? (r.amount > 0 ? 'Setor tabungan ' : 'Tarik tabungan ') + (goalById(r.goalId)?.name || '') : r.type === 'tf' ? 'Transfer ' + (acc(r.accountId)?.name || '') + ' -> ' + (acc(r.toAccountId)?.name || '') : (cat(r.categoryId)?.name || '');
      return [r.date, name, acc(r.accountId)?.name || '', r.note || '', e.d > 0 ? e.d : '', e.d < 0 ? -e.d : '', e.bal];
    }));
    out.splice(1, 0, ['', 'Saldo awal', '', '', '', '', rows.open]);
    download(`mutasi-${k}${rAcc ? '-' + (acc(rAcc)?.name || '') : ''}.csv`, '\ufeff' + out.map(r => r.map(q).join(';')).join('\r\n'), 'text/csv');
  };
}
function rekapMonthCats(k) {
  const cin = {}, cout = {};
  for (const t of S.tx) if (ym(t.date) === k && (!rAcc || t.accountId === rAcc)) {
    if (t.type === 'in') cin[t.categoryId] = (cin[t.categoryId] || 0) + t.amount;
    if (t.type === 'out') cout[t.categoryId] = (cout[t.categoryId] || 0) + t.amount;
  }
  const html = catBreak({ cin, cout });
  return Object.keys(cin).length || Object.keys(cout).length ? html : '';
}
const rChart = $('#rChart');
function drawRekap() {
  const W = rChart.clientWidth, H = rChart.clientHeight; if (!W) return;
  const { months } = rekapData(), nowK = today().slice(0,7);
  const showI = rType !== 'out', showO = rType !== 'in', showB = !rType;
  const max = Math.max(1, ...months.map(m => Math.max(showI ? m.i : 0, showO ? m.o : 0)));
  const base = H - 22, top = 10, gw = W / 12, n = (showI && showO) ? 2 : 1, bw = Math.max(4, Math.min(14, gw / (n + 1.6)));
  let s = '';
  for (let g = 0; g <= 3; g++) { const y = top + (base - top) * g / 3; s += `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-dasharray="${g === 3 ? '' : '3 4'}"/>`; }
  months.forEach((m, i) => {
    const cx = gw * i + gw / 2, isCur = m.k === nowK;
    let x = cx - (n * bw + (n - 1) * 2) / 2;
    const bar = (v, col) => { const h = v / max * (base - top); s += `<rect class="grow" style="--i:${i}" x="${x}" y="${base - h}" width="${bw}" height="${Math.max(h, 0)}" rx="3" fill="${col}" opacity="${isCur || m.k < nowK ? 1 : .35}"/>`; x += bw + 2; };
    if (showI) bar(m.i, 'var(--pri)'); if (showO) bar(m.o, 'var(--out)');
    const lab = W < 420 ? BULAN[i].slice(0, 1) : BULAN[i].slice(0, 3);
    s += `<text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="11" fill="${isCur ? 'var(--ink)' : 'var(--mute)'}" font-weight="${isCur ? 700 : 400}">${lab}</text>`;
  });
  if (showB) {
    const pts = months.map((m, i) => m.bal == null ? null : [gw * i + gw / 2, m.bal]).filter(Boolean);
    if (pts.length > 1) {
      const lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1])), span = hi - lo || 1;
      const xy = pts.map(([x, v]) => [x, top + 6 + (1 - (v - lo) / span) * (base - top - 20)]);
      const d = xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
      s += `<path class="seg-d" pathLength="100" d="${d}" fill="none" stroke="#f2a516" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="100 0"/>`;
      s += xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="var(--card)" stroke="#f2a516" stroke-width="2"/>`).join('');
    }
  }
  rChart.innerHTML = s;
}
const rRO = new ResizeObserver(drawRekap); rRO.observe(rChart);
$('#rCsv').onclick = () => {
  const { months } = rekapData();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Bulan', 'Pemasukan', 'Pengeluaran', 'Selisih', 'Pindah dana', 'Saldo akhir']].concat(months.map(m => [ymLabel(m.k), m.i, m.o, m.net, m.mv, m.bal ?? '']));
  download(`rekap-cashflow-${rYear}${rAcc ? '-' + (acc(rAcc)?.name || '') : ''}.csv`, '\ufeff' + rows.map(r => r.map(q).join(';')).join('\r\n'), 'text/csv');
};

/* ---------- TABUNGAN (target menabung) ---------- */
const GICON = { // [nama, ikon]
  motor:   ['Motor', '<circle cx="5.5" cy="16.5" r="3"/><circle cx="18.5" cy="16.5" r="3"/><path d="M8.5 16.5h5l3-6h-3.5M5.5 16.5l3-5h5M15 7h2.5l1 3.5"/>'],
  mobil:   ['Mobil', '<path d="M3 16v-3l2.2-5a2 2 0 0 1 1.8-1.2h10a2 2 0 0 1 1.8 1.2L21 13v3"/><path d="M3 13h18M5 16h1M18 16h1"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/><path d="M9.5 17h5"/>'],
  rumah:   ['Rumah', '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'],
  ibadah:  ['Umroh/Haji', '<path d="M4 8l8-4 8 4v9l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v9M4 11.5l8 4 8-4"/>'],
  sekolah: ['Pendidikan', '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/>'],
  liburan: ['Liburan', '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>'],
  darurat: ['Dana darurat', '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'],
  gadget:  ['Gadget', '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'],
  nikah:   ['Pernikahan', '<circle cx="9" cy="14" r="5"/><circle cx="15" cy="14" r="5"/><path d="M10 4l2 2 2-2"/>'],
  lain:    ['Lainnya', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>']
};
const gIcon = (k, col) => `<svg viewBox="0 0 24 24" fill="none" stroke="${col || 'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${(GICON[k] || GICON.lain)[1]}</svg>`;
const GCOL = ['#12805a', '#3aa0ff', '#f2a516', '#9b6bff', '#ff5c8a', '#13b5b1', '#ff8a3d', '#6c8ebf'];
const goalById = id => S.goals.find(g => g.id === id);
function gStat(g) {
  const saved = S.saves.filter(v => v.goalId === g.id).reduce((s, v) => s + v.amount, 0);
  const target = Number(g.target) || 0, p = target ? Math.max(0, Math.min(1, saved / target)) : 0, left = Math.max(0, target - saved);
  let monthsLeft = null, perMonth = null;
  if (g.deadline) { const [y, m] = g.deadline.split('-').map(Number), n = new Date(); monthsLeft = (y - n.getFullYear()) * 12 + (m - 1 - n.getMonth()) + 1; perMonth = left / Math.max(1, monthsLeft); }
  return { saved, target, p, left, monthsLeft, perMonth, done: target > 0 && saved >= target };
}
function ringSvg(g, st, size) {
  const r = size === 'sm' ? 21 : 32, w = size === 'sm' ? 6 : 8, c = 2 * Math.PI * r, box = (r + w / 2) * 2;
  return `<svg viewBox="0 0 ${box} ${box}"><circle cx="${box / 2}" cy="${box / 2}" r="${r}" fill="none" stroke="var(--mint)" stroke-width="${w}"/><circle class="ringv" style="--c:${c.toFixed(1)}" cx="${box / 2}" cy="${box / 2}" r="${r}" fill="none" stroke="${esc(g.color || 'var(--pri)')}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - st.p)).toFixed(1)}"/></svg>`;
}
function goalCard(g, mini) {
  const st = gStat(g), col = g.color || 'var(--pri)';
  const meta = st.done ? 'Target tercapai' : g.deadline ? (st.monthsLeft > 0 ? `Sisa ${st.monthsLeft} bulan · perlu ${rp(st.perMonth)}/bulan` : `Lewat target waktu · kurang ${rp(st.left)}`) : `Kurang ${rp(st.left)}`;
  return `<div class="goal ${st.done ? 'done' : ''}" data-goal="${esc(g.id)}">
    <span class="pct">${Math.round(st.p * 100)}%</span>
    <div class="rw">${ringSvg(g, st, mini ? 'sm' : '')}<div class="gi" style="color:${esc(col)}">${gIcon(g.icon, col)}</div></div>
    <div><h3>${esc(g.name)}</h3><div class="amt2 num">${esc(rp(st.saved))} <span>/ ${esc(rpShort(st.target))}</span></div><div class="meta">${esc(meta)}</div></div>
    <div class="acts"><button class="btn pri" data-gsave="${esc(g.id)}">Setor</button><button class="btn" data-gtake="${esc(g.id)}">Tarik</button></div>
  </div>`;
}
const EMPTY_ART = `<svg viewBox="0 0 120 90" aria-hidden="true"><ellipse cx="60" cy="84" rx="38" ry="4" fill="var(--line)"/><rect x="40" y="6" width="40" height="11" rx="4" fill="var(--pri)"/><path d="M44 17v5c-7 3-11 9-11 16v34a10 10 0 0 0 10 10h34a10 10 0 0 0 10-10V38c0-7-4-13-11-16v-5" fill="var(--mint)" stroke="var(--pri)" stroke-width="2.5" stroke-linejoin="round"/><path d="M38 40c4-6 9-9 16-10" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".7"/><g stroke="#c98a07" stroke-width="1.5"><ellipse cx="52" cy="72" rx="9" ry="4" fill="#f2a516"/><ellipse cx="68" cy="69" rx="9" ry="4" fill="#f6b93b"/><ellipse cx="59" cy="63" rx="9" ry="4" fill="#f2a516"/></g><circle cx="88" cy="20" r="7" fill="#f2a516" stroke="#c98a07" stroke-width="1.5"/><path d="M88 17v6" stroke="#c98a07" stroke-width="1.5"/></svg>`;
function renderGoals() {
  const st = S.goals.map(gStat), saved = st.reduce((s, x) => s + x.saved, 0), target = st.reduce((s, x) => s + x.target, 0), done = st.filter(x => x.done).length;
  $('#gSum').innerHTML = `<small>Total tabungan</small><b class="num" id="gTot"></b><div class="muted2">${S.goals.length ? `dari target ${esc(rp(target))} · ${S.goals.length} target, ${done} tercapai` : 'Belum ada target. Buat target pertama Anda.'}</div><div class="gbar"><i style="width:${target ? Math.min(100, saved / target * 100) : 0}%"></i></div>`;
  countUp($('#gTot'), saved);
  const list = [...S.goals].sort((a, b) => (gStat(a).done - gStat(b).done) || (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  $('#goalList').innerHTML = list.length ? list.map(g => goalCard(g)).join('')
    : `<div class="card gempty">${EMPTY_ART}<b>Mulai menabung untuk impian</b><span class="muted">Motor, mobil, rumah, umroh, atau dana darurat. Tetapkan target dan pantau progresnya.</span></div>`;
  stagger($('#v-goals'));
}
function renderHomeGoals() {
  const box = $('#homeGoals'); if (!box) return;
  box.className = S.goals.length ? 'gmini stg' : 'stg';
  box.innerHTML = S.goals.length ? [...S.goals].sort((a, b) => gStat(a).done - gStat(b).done).slice(0, 6).map(g => goalCard(g, true)).join('')
    : `<div class="card row" style="margin:0"><span class="sp muted">Buat target menabung untuk motor, mobil, atau lainnya.</span><button class="btn pri" data-go="goals">Mulai</button></div>`;
}
document.addEventListener('click', e => {
  const s1 = e.target.closest('[data-gsave]'); if (s1) { e.stopPropagation(); return openSave(goalById(s1.dataset.gsave), 1); }
  const s2 = e.target.closest('[data-gtake]'); if (s2) { e.stopPropagation(); return openSave(goalById(s2.dataset.gtake), -1); }
  const g = e.target.closest('[data-goal]'); if (g) openGoalDetail(goalById(g.dataset.goal));
}, true);
$('#addGoal').onclick = () => openGoal();

function openGoal(g) {
  const ed = !!g; g = g || { name: '', icon: 'motor', target: 0, deadline: '', color: GCOL[S.goals.length % GCOL.length] };
  let icon = g.icon, col = g.color;
  openSheet(`<h3 id="shTitle">${ed ? 'Ubah target tabungan' : 'Target tabungan baru'}</h3>
    <div class="fld"><span>Untuk apa?</span><div class="icopick" id="gIco">${Object.entries(GICON).map(([k, [lbl]]) => `<button type="button" data-ico="${k}" class="${k === icon ? 'on' : ''}" aria-label="${lbl}">${gIcon(k)}<span>${({ ibadah:'Umroh', sekolah:'Sekolah', darurat:'Darurat', nikah:'Nikah' })[k] || lbl}</span></button>`).join('')}</div></div>
    <label class="fld"><span>Nama target</span><input id="gN" value="${esc(g.name)}" placeholder="Misal: Motor NMAX, DP mobil"></label>
    <label class="fld"><span>Jumlah target</span><input class="amt num" id="gT" inputmode="numeric" placeholder="Rp0" value="${g.target ? 'Rp' + Number(g.target).toLocaleString('id-ID') : ''}" style="font-size:26px;margin:0"></label>
    <label class="fld"><span>Target tercapai pada (opsional)</span><input type="month" id="gD" value="${esc(g.deadline || '')}" min="${today().slice(0, 7)}"></label>
    <div class="fld"><span>Warna</span><div class="cats" id="gC">${GCOL.map(x => `<button type="button" class="chip" data-col="${x}" aria-label="Warna" style="width:40px;background:${x};${x === col ? 'outline:3px solid var(--ink)' : ''}"></button>`).join('')}</div></div>
    <div class="row" style="margin-top:16px">${ed ? '<button class="btn danger" id="del">Hapus</button>' : ''}<span class="sp"></span><button class="btn" id="cancel">Batal</button><button class="btn pri" id="ok">Simpan</button></div>`);
  const nameIn = $('#gN');
  $('#gIco').onclick = e => { const b = e.target.closest('[data-ico]'); if (!b) return;
    const prevLbl = GICON[icon][0]; icon = b.dataset.ico; $$('#gIco button').forEach(x => x.classList.toggle('on', x === b));
    if (!nameIn.value.trim() || nameIn.value === prevLbl) nameIn.value = GICON[icon][0]; };
  $('#gC').onclick = e => { const b = e.target.closest('[data-col]'); if (!b) return; col = b.dataset.col; $$('#gC .chip').forEach(x => x.style.outline = x.dataset.col === col ? '3px solid var(--ink)' : ''); };
  const t = $('#gT'); t.oninput = () => { const v = parseAmt(t.value); t.value = v ? 'Rp' + v.toLocaleString('id-ID') : ''; };
  $('#cancel').onclick = closeSheet;
  $('#ok').onclick = () => {
    const name = nameIn.value.trim() || GICON[icon][0], target = parseAmt(t.value);
    if (!target) { toast('Isi jumlah target'); t.focus(); return; }
    const rec = { name, icon, target, deadline: $('#gD').value || '', color: col };
    if (ed) stamp(Object.assign(g, rec)); else S.goals.push(stamp({ id: uid(), created: Date.now(), by: me(), ...rec }));
    save(); closeSheet(); render(); kick('goals'); toast(ed ? 'Target diperbarui' : 'Target "' + name + '" dibuat');
  };
  if (ed) $('#del').onclick = () => {
    const st = gStat(g), oldG = JSON.parse(JSON.stringify(g)), oldS = S.saves.filter(v => v.goalId === g.id);
    S.goals = S.goals.filter(x => x.id !== g.id); tomb(g.id);
    S.saves = S.saves.filter(v => v.goalId !== g.id); oldS.forEach(v => tomb(v.id));
    save(); closeSheet(); render();
    toast(st.saved ? `Target dihapus, ${rp(st.saved)} kembali ke dompet asal` : 'Target dihapus', () => {
      delete S.deleted[oldG.id]; S.goals.push(stamp(oldG)); oldS.forEach(v => { delete S.deleted[v.id]; S.saves.push(stamp(v)); }); save(); render(); });
  };
}
function openSave(g, dir) {
  if (!g) return;
  const st = gStat(g), take = dir < 0;
  if (take && st.saved <= 0) return toast('Belum ada saldo di tabungan ini');
  const lastAcc = S.saves.filter(v => v.goalId === g.id && v.accountId).slice(-1)[0]?.accountId;
  const opts = `<option value="">${take ? 'Tidak masuk ke dompet (hanya catat)' : 'Tidak dipotong dari dompet (hanya catat)'}</option>` + S.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === (lastAcc ?? S.accounts[1]?.id) ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const suggest = !take && st.perMonth ? Math.ceil(st.perMonth / 1000) * 1000 : 0;
  openSheet(`<h3 id="shTitle">${take ? 'Tarik dari' : 'Setor ke'} ${esc(g.name)}</h3>
    <div class="row muted"><span class="sp">Terkumpul ${esc(rp(st.saved))} dari ${esc(rp(st.target))}</span></div>
    <input class="amt num" id="sA" inputmode="numeric" placeholder="Rp0" aria-label="Jumlah">
    ${suggest ? `<div class="cats"><button type="button" class="chip" data-sg="${suggest}">Sesuai rencana ${esc(rp(suggest))}</button>${st.left > 0 ? `<button type="button" class="chip" data-sg="${st.left}">Lunasi ${esc(rpShort(st.left))}</button>` : ''}</div>` : take ? `<div class="cats"><button type="button" class="chip" data-sg="${st.saved}">Semua ${esc(rp(st.saved))}</button></div>` : ''}
    <div class="two-f"><label class="fld"><span>${take ? 'Masuk ke dompet' : 'Diambil dari dompet'}</span><select id="sAcc">${opts}</select></label>
    <label class="fld"><span>Tanggal</span><input type="date" id="sD" value="${today()}"></label></div>
    <label class="fld"><span>Catatan</span><input id="sN" placeholder="${take ? 'Misal: bayar DP' : 'Misal: sisihkan gaji'}"></label>
    <div class="row" style="margin-top:16px"><span class="sp"></span><button class="btn" id="cancel">Batal</button><button class="btn pri" id="ok">${take ? 'Tarik' : 'Setor'}</button></div>`);
  const a = $('#sA'); a.oninput = () => { const v = parseAmt(a.value); a.value = v ? 'Rp' + v.toLocaleString('id-ID') : ''; };
  sheet.querySelectorAll('[data-sg]').forEach(b => b.onclick = () => { a.value = 'Rp' + (+b.dataset.sg).toLocaleString('id-ID'); });
  setTimeout(() => a.focus(), 300);
  $('#cancel').onclick = closeSheet;
  $('#ok').onclick = () => {
    let v = parseAmt(a.value); if (!v) { toast('Isi jumlahnya dulu'); a.focus(); return; }
    if (take && v > st.saved) { toast('Melebihi saldo tabungan (' + rp(st.saved) + ')'); return; }
    const wasDone = st.done;
    S.saves.push(stamp({ id: uid(), goalId: g.id, amount: take ? -v : v, accountId: $('#sAcc').value, date: $('#sD').value || today(), note: $('#sN').value.trim(), by: me(), byName: meName(), created: Date.now() }));
    save(); closeSheet(); render(); kick();
    const now = gStat(g);
    if (!wasDone && now.done) { confetti(); toast('Selamat! Target "' + g.name + '" tercapai'); }
    else toast(take ? 'Penarikan dicatat' : 'Setoran ' + rp(v) + ' tersimpan · ' + Math.round(now.p * 100) + '%');
  };
}
function openGoalDetail(g) {
  if (!g) return;
  const st = gStat(g), col = g.color || 'var(--pri)';
  const hist = S.saves.filter(v => v.goalId === g.id).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  openSheet(`<div class="row" style="gap:14px;margin-bottom:6px"><div class="goal" style="all:unset;display:block"><div class="rw" style="position:relative;width:76px;height:76px">${ringSvg(g, st)}<div class="gi" style="position:absolute;inset:0;display:grid;place-items:center;color:${esc(col)}">${gIcon(g.icon, col)}</div></div></div>
      <div class="sp"><h3 id="shTitle" style="margin:0">${esc(g.name)}</h3><div class="muted">${Math.round(st.p * 100)}% · ${esc(rp(st.saved))} dari ${esc(rp(st.target))}</div>${g.deadline ? `<div class="muted">Target ${esc(ymLabel(g.deadline))}${st.done ? '' : st.monthsLeft > 0 ? ` · perlu ${esc(rp(st.perMonth))}/bulan` : ' · sudah lewat'}</div>` : ''}</div></div>
    <div class="row" style="margin:10px 0"><button class="btn pri" data-gsave="${esc(g.id)}">Setor</button><button class="btn" data-gtake="${esc(g.id)}">Tarik</button><span class="sp"></span><button class="btn" id="gEdit">Ubah</button></div>
    <div class="muted" style="font-weight:700;margin-top:8px">Riwayat</div>
    <div class="hist">${hist.length ? hist.map(v => `<div class="tx" data-sv="${esc(v.id)}"><div class="ic" style="background:${v.amount > 0 ? 'var(--mint);color:var(--pri)' : '#d6424a1f;color:var(--out)'}">${v.amount > 0 ? '+' : '−'}</div><div class="t"><b>${v.amount > 0 ? 'Setor' : 'Tarik'}${v.note ? ' · ' + esc(v.note) : ''}</b><small>${esc(dayLabel(v.date))}${v.accountId ? ' · ' + esc(acc(v.accountId)?.name || '') : ' · hanya catat'}${v.byName && v.by !== me() ? ' · oleh ' + esc(v.byName) : ''}</small></div><div class="a ${v.amount > 0 ? 'in' : 'out'} num">${esc(rp(Math.abs(v.amount)))}</div></div>`).join('') : '<div class="empty">Belum ada setoran.</div>'}</div>
    ${hist.length ? '<p class="muted">Ketuk riwayat untuk menghapusnya.</p>' : ''}
    <div class="row" style="margin-top:12px"><span class="sp"></span><button class="btn" id="cancel">Tutup</button></div>`);
  $('#cancel').onclick = closeSheet;
  $('#gEdit').onclick = () => openGoal(g);
  sheet.querySelectorAll('[data-sv]').forEach(r => r.onclick = e => {
    e.stopPropagation();
    const v = S.saves.find(x => x.id === r.dataset.sv); if (!v) return;
    S.saves = S.saves.filter(x => x.id !== v.id); tomb(v.id); save(); render(); openGoalDetail(g);
    toast('Riwayat dihapus', () => { delete S.deleted[v.id]; S.saves.push(stamp(v)); save(); render(); openGoalDetail(g); });
  });
}
function confetti() {
  if (reduce.matches) return;
  const c = $('#confetti'), x = c.getContext('2d'), dpr = devicePixelRatio || 1;
  c.hidden = false; c.width = innerWidth * dpr; c.height = innerHeight * dpr; x.scale(dpr, dpr);
  const cols = ['#12805a', '#7fd3a8', '#f2a516', '#ff5c8a', '#3aa0ff', '#ffffff'];
  const P = Array.from({ length: 140 }, () => ({ x: innerWidth / 2 + (Math.random() - .5) * 80, y: innerHeight * .45, vx: (Math.random() - .5) * 14, vy: -Math.random() * 15 - 5, r: Math.random() * 6 + 4, a: Math.random() * 6, va: (Math.random() - .5) * .4, c: cols[(Math.random() * cols.length) | 0] }));
  const t0 = performance.now();
  const frame = now => {
    const t = now - t0; x.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of P) { p.vy += .45; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.globalAlpha = Math.max(0, 1 - t / 2600); x.fillStyle = p.c; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore(); }
    if (t < 2600) requestAnimationFrame(frame); else { c.hidden = true; x.setTransform(1, 0, 0, 1, 0, 0); }
  };
  requestAnimationFrame(frame);
}

function render() {
  for (const f of [renderHome, renderTx, renderBud, renderRekap, renderGoals, renderMore]) {
    try { f(); } catch (e) { console.error(f.name, e); toast('Ada bagian yang gagal tampil (' + f.name + '). Tutup lalu buka ulang aplikasi.'); }
  }
}

/* ---------- sheet: transaksi ---------- */
const sheet = $('#sheet'), scrim = $('#scrim');
function openSheet(html) { sheet.classList.remove('full'); sheet.innerHTML = html; sheet.scrollTop = 0; sheet.classList.add('on'); scrim.classList.add('on'); document.body.classList.add('sheet-open'); }
function closeSheet() { sheet.classList.remove('on', 'full'); scrim.classList.remove('on'); document.body.classList.remove('sheet-open'); }
scrim.onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
const accOpts = sel => S.accounts.map(a => `<option value="${esc(a.id)}" ${a.id===sel?'selected':''}>${esc(a.name)}</option>`).join('');

function openTx(t) {
  const ed = !!t;
  t = t || { type:'out', amount:0, date:today(), accountId:S.accounts[0]?.id, toAccountId:S.accounts[1]?.id, categoryId:null, note:'' };
  let type = t.type, catId = t.categoryId;
  openSheet(`<h3 id="shTitle">${ed?'Ubah transaksi':'Catat transaksi'}</h3>
    <div class="seg" id="seg"><button data-t="out">Pengeluaran</button><button data-t="in">Pemasukan</button><button data-t="tf">Transfer</button></div>
    <input class="amt num" id="fAmt" inputmode="numeric" placeholder="Rp0" value="${t.amount ? 'Rp'+t.amount.toLocaleString('id-ID') : ''}" aria-label="Jumlah">
    <div class="fld" id="catWrap"><span>Kategori</span><div class="cats" id="cats"></div></div>
    <div class="two-f"><label class="fld"><span id="accLbl">Dari dompet</span><select id="fAcc">${accOpts(t.accountId)}</select></label>
    <label class="fld" id="toWrap"><span>Ke dompet</span><select id="fTo">${accOpts(t.toAccountId)}</select></label>
    <label class="fld" id="dateWrap"><span>Tanggal</span><input type="date" id="fDate" value="${esc(t.date)}"></label></div>
    <label class="fld" id="dateWrap2"><span>Catatan</span><input id="fNote" value="${esc(t.note||'')}" placeholder="Misal: belanja mingguan"></label>
    <div class="row" style="margin-top:16px">${ed?'<button class="btn danger" id="del">Hapus</button>':''}<span class="sp"></span><button class="btn" id="cancel">Batal</button><button class="btn pri" id="ok">Simpan</button></div>`);
  const sync = () => {
    $$('#seg button').forEach(b => b.classList.toggle('on', b.dataset.t === type));
    $('#catWrap').hidden = type === 'tf'; $('#toWrap').hidden = type !== 'tf';
    $('#accLbl').textContent = type === 'in' ? 'Masuk ke dompet' : 'Dari dompet';
    const cs = S.categories.filter(c => c.type === (type==='in'?'in':'out'));
    if (!cs.find(c => c.id === catId)) catId = null;
    $('#cats').innerHTML = cs.map(c => `<button type="button" class="chip ${c.id===catId?'on':''}" data-c="${esc(c.id)}" style="${c.id===catId?`background:${esc(c.color)};border-color:${esc(c.color)}`:''}">${esc(c.name)}</button>`).join('');
  };
  sync();
  $('#seg').onclick = e => { const b = e.target.closest('button'); if (b) { type = b.dataset.t; sync(); } };
  $('#cats').onclick = e => { const b = e.target.closest('[data-c]'); if (b) { catId = b.dataset.c; sync(); } };
  const amt = $('#fAmt');
  amt.oninput = () => { const v = parseAmt(amt.value); amt.value = v ? 'Rp' + v.toLocaleString('id-ID') : ''; };
  if (!ed) setTimeout(() => amt.focus(), 250);
  $('#cancel').onclick = closeSheet;
  $('#ok').onclick = () => {
    const amount = parseAmt(amt.value);
    if (!amount) { toast('Isi jumlahnya dulu'); amt.focus(); return; }
    if (type !== 'tf' && !catId) { toast('Pilih kategori'); return; }
    if (type === 'tf' && $('#fAcc').value === $('#fTo').value) { toast('Dompet asal dan tujuan harus berbeda'); return; }
    const rec = { id: ed ? t.id : uid(), created: ed ? t.created : Date.now(), type, amount, date: $('#fDate').value || today(),
      accountId: $('#fAcc').value, toAccountId: type==='tf' ? $('#fTo').value : null, categoryId: type==='tf' ? null : catId, note: $('#fNote').value.trim(),
      by: ed ? (t.by || me()) : me(), byName: ed ? (t.byName || meName()) : meName(), upd: Date.now() };
    if (ed) S.tx[S.tx.findIndex(x => x.id === t.id)] = rec; else S.tx.push(rec);
    save(); closeSheet(); render(); toast(ed ? 'Transaksi diperbarui' : 'Transaksi tersimpan');
  };
  if (ed) $('#del').onclick = () => {
    const i = S.tx.findIndex(x => x.id === t.id), old = S.tx[i];
    S.tx.splice(i,1); tomb(old.id); save(); closeSheet(); render();
    toast('Transaksi dihapus', () => { delete S.deleted[old.id]; S.tx.push(stamp(old)); save(); render(); });
  };
}

/* ---------- sheet: dompet & kategori ---------- */
function openAcc(a) {
  const ed = !!a; a = a || { name:'', initial:0 };
  openSheet(`<h3 id="shTitle">${ed?'Ubah dompet':'Dompet baru'}</h3>
    <label class="fld"><span>Nama</span><input id="aN" value="${esc(a.name)}" placeholder="Misal: BCA, GoPay, Celengan"></label>
    <label class="fld"><span>Saldo awal</span><input id="aI" inputmode="numeric" value="${a.initial ? a.initial.toLocaleString('id-ID') : ''}" placeholder="0"></label>
    <div class="row" style="margin-top:16px">${ed?'<button class="btn danger" id="del">Hapus</button>':''}<span class="sp"></span><button class="btn" id="cancel">Batal</button><button class="btn pri" id="ok">Simpan</button></div>`);
  $('#cancel').onclick = closeSheet;
  $('#ok').onclick = () => { const n = $('#aN').value.trim(); if (!n) return toast('Isi nama dompet');
    if (ed) stamp(Object.assign(a, { name:n, initial:parseAmt($('#aI').value) })); else S.accounts.push(stamp({ id:uid(), name:n, initial:parseAmt($('#aI').value) }));
    save(); closeSheet(); render(); };
  if (ed) $('#del').onclick = () => {
    if (S.tx.some(t => t.accountId === a.id || t.toAccountId === a.id) || S.saves.some(v => v.accountId === a.id)) return toast('Dompet masih dipakai transaksi atau setoran tabungan');
    if (S.accounts.length < 2) return toast('Minimal harus ada satu dompet');
    S.accounts = S.accounts.filter(x => x.id !== a.id); tomb(a.id); save(); closeSheet(); render(); };
}
function openCat(c) {
  const ed = !!c; c = c || { name:'', type:'out', color: COLORS[S.categories.length % COLORS.length] };
  openSheet(`<h3 id="shTitle">${ed?'Ubah kategori':'Kategori baru'}</h3>
    <label class="fld"><span>Nama</span><input id="cN" value="${esc(c.name)}"></label>
    <label class="fld"><span>Jenis</span><select id="cT"><option value="out" ${c.type==='out'?'selected':''}>Pengeluaran</option><option value="in" ${c.type==='in'?'selected':''}>Pemasukan</option></select></label>
    <div class="fld"><span>Warna</span><div class="cats" id="cC">${COLORS.map(x => `<button type="button" class="chip" data-col="${x}" aria-label="Warna ${x}" style="width:40px;background:${x};${x===c.color?'outline:3px solid var(--ink)':''}"></button>`).join('')}</div></div>
    <div class="row" style="margin-top:16px">${ed?'<button class="btn danger" id="del">Hapus</button>':''}<span class="sp"></span><button class="btn" id="cancel">Batal</button><button class="btn pri" id="ok">Simpan</button></div>`);
  let col = c.color;
  $('#cC').onclick = e => { const b = e.target.closest('[data-col]'); if (!b) return; col = b.dataset.col; $$('#cC .chip').forEach(x => x.style.outline = x.dataset.col===col ? '3px solid var(--ink)' : ''); };
  $('#cancel').onclick = closeSheet;
  $('#ok').onclick = () => { const n = $('#cN').value.trim(); if (!n) return toast('Isi nama kategori');
    if (ed) stamp(Object.assign(c, { name:n, type:$('#cT').value, color:col })); else S.categories.push(stamp({ id:uid(), name:n, type:$('#cT').value, color:col }));
    save(); closeSheet(); render(); };
  if (ed) $('#del').onclick = () => {
    if (S.tx.some(t => t.categoryId === c.id)) return toast('Kategori masih dipakai transaksi');
    S.categories = S.categories.filter(x => x.id !== c.id); tomb(c.id); save(); closeSheet(); render(); };
}
$('#addAcc').onclick = () => openAcc();
$('#addCat').onclick = () => openCat();
document.addEventListener('click', e => {
  const a = e.target.closest('[data-ea]'); if (a) openAcc(acc(a.dataset.ea));
  const c = e.target.closest('[data-ec]'); if (c) openCat(cat(c.dataset.ec));
});

/* ---------- export / import ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href:url, download:name }); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$('#expCsv').onclick = () => {
  const q = v => `"${String(v ?? '').replace(/"/g,'""')}"`;
  const rows = [['Tanggal','Jenis','Kategori','Dompet','Ke Dompet','Jumlah','Catatan']].concat(sorted().map(t => [t.date, {in:'Pemasukan',out:'Pengeluaran',tf:'Transfer'}[t.type], cat(t.categoryId)?.name||'', acc(t.accountId)?.name||'', acc(t.toAccountId)?.name||'', t.amount, t.note||'']));
  download(`keuangan-rumah-${today()}.csv`, '﻿' + rows.map(r => r.map(q).join(';')).join('\r\n'), 'text/csv');
};
const exportable = () => { const c = { version: 2, app: 'KeuanganRumah' }; for (const k of DATA_KEYS) c[k] = S[k]; return JSON.parse(JSON.stringify(c)); };
$('#expJson').onclick = () => download(`keuangan-rumah-${today()}.json`, JSON.stringify(exportable(), null, 1), 'application/json');
function checkData(d) { if (!d || !Array.isArray(d.tx) || !Array.isArray(d.accounts)) throw new Error('Format file tidak dikenali'); return d; }
function applyMerge(d) { Object.assign(S, mergeData(S, checkData(d))); }
function applyReplace(d) { checkData(d); const z = seed(); for (const k of DATA_KEYS) S[k] = d[k] ?? z[k]; }
$('#impJson').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const old = JSON.stringify(S); applyMerge(JSON.parse(await f.text())); save(); render();
    toast(`Import digabung: ${S.tx.length} transaksi`, () => { S = JSON.parse(old); save(); render(); });
  } catch (err) { toast('Gagal import: ' + err.message); }
  e.target.value = '';
};
$('#wipe').onclick = () => {
  const old = JSON.stringify(S), keep = S.settings; S = seed(); S.settings = { ...keep, fileId: '', role: '' }; save(true); render();
  toast('Data di HP ini direset dan dilepas dari buku kas bersama', () => { S = JSON.parse(old); save(true); render(); });
};

/* ---------- Google login + Drive ---------- */
let token = null, tokenExp = 0, tokenClient = null, pendingAfterToken = null;
const TOKKEY = 'kr.tok';
try { const t = JSON.parse(localStorage.getItem(TOKKEY)); if (t && t.exp > Date.now()) { token = t.v; tokenExp = t.exp; } } catch {}
const gReady = () => !!(window.google && google.accounts && google.accounts.oauth2);
// Di Android / aplikasi terpasang, popup Google tidak bisa kembali ke aplikasi → pakai redirect
const useRedirect = () => /Android|iPhone|iPad/i.test(navigator.userAgent) || matchMedia('(display-mode: standalone)').matches;
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
const ACTIONS = { login: () => syncNow(false, 'Berhasil masuk'), sync: () => syncNow(), join: () => syncNow(false, 'Bergabung ke buku kas bersama'), share: () => shareNow() };
async function gotToken(accessToken, expiresIn) {
  token = accessToken; tokenExp = Date.now() + (Number(expiresIn || 3600) - 60) * 1000;
  try { localStorage.setItem(TOKKEY, JSON.stringify({ v: token, exp: tokenExp })); } catch {}
  if (!S.settings.user) { try { S.settings.user = await (await gFetch('https://www.googleapis.com/oauth2/v3/userinfo')).json(); save(true); } catch {} }
  renderMore();
}
function initGoogle() {
  if (!gReady() || !S.settings.clientId) return false;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: S.settings.clientId.trim(), scope: SCOPE,
    callback: async r => {
      if (r.error) { toast('Login dibatalkan'); pendingAfterToken = null; return; }
      await gotToken(r.access_token, r.expires_in);
      const f = pendingAfterToken; pendingAfterToken = null; if (f) ACTIONS[f]();
    }
  });
  return true;
}
function withToken(action, interactive) {
  if (token && tokenExp > Date.now()) return ACTIONS[action]();
  if (!S.settings.clientId) { if (interactive) toast('Isi Google Client ID dulu'); return; }
  if (!interactive) return;
  if (useRedirect()) {
    const st = uid();
    try { sessionStorage.setItem('kr.oauth', JSON.stringify({ st, action })); localStorage.setItem('kr.oauth', JSON.stringify({ st, action })); } catch {}
    const q = new URLSearchParams({ client_id: S.settings.clientId.trim(), redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state: st, prompt: S.settings.user ? 'select_account' : 'consent' });
    if (S.settings.user?.email) q.set('login_hint', S.settings.user.email);
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
    return;
  }
  if (!tokenClient && !initGoogle()) { toast('Layanan Google belum termuat, coba lagi'); return; }
  pendingAfterToken = action;
  const o = { prompt: S.settings.user ? '' : 'consent' }; if (S.settings.user?.email) o.login_hint = S.settings.user.email;
  tokenClient.requestAccessToken(o);
}
// tangkap hasil redirect dari Google (#access_token=... atau #error=...)
function handleRedirect() {
  const h = location.hash.slice(1); if (!/(^|&)(access_token|error)=/.test(h)) return false;
  const p = new URLSearchParams(h); history.replaceState(null, '', location.pathname + '#more');
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem('kr.oauth') || localStorage.getItem('kr.oauth')); } catch {}
  sessionStorage.removeItem('kr.oauth'); localStorage.removeItem('kr.oauth');
  if (p.get('error')) { toast('Login dibatalkan (' + p.get('error') + ')'); return true; }
  if (!saved || saved.st !== p.get('state')) { toast('Login ditolak: sesi tidak cocok, coba lagi'); return true; }
  gotToken(p.get('access_token'), p.get('expires_in')).then(() => ACTIONS[saved.action] && ACTIONS[saved.action]());
  return true;
}
async function gFetch(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + token, ...(opt.headers||{}) } });
  if (r.status === 401) { token = null; localStorage.removeItem(TOKKEY); throw new Error('Sesi Google habis, silakan masuk lagi'); }
  if (!r.ok) { const e = new Error('Drive: ' + r.status + ' ' + (await r.text()).slice(0,120)); e.status = r.status; throw e; }
  return r;
}
async function findBackup() {
  const q = encodeURIComponent(`name='${BACKUP_NAME}' and trashed=false`);
  const j = await (await gFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id,modifiedTime)`)).json();
  return j.files?.[0];
}
let busy = false;
const DRIVE = 'https://www.googleapis.com/drive/v3/files', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
async function uploadBook(id, body) {
  if (id) { await gFetch(`${UPLOAD}/${id}?uploadType=media`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body }); return id; }
  const b = 'kr' + uid(), meta = JSON.stringify({ name: BACKUP_NAME, mimeType: 'application/json', description: 'Buku kas bersama aplikasi Keuangan Rumah' });
  const r = await gFetch(`${UPLOAD}?uploadType=multipart&fields=id`, { method:'POST', headers:{'Content-Type':`multipart/related; boundary=${b}`},
    body: `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--` });
  return (await r.json()).id;
}
async function readBook(id) { return (await gFetch(`${DRIVE}/${id}?alt=media`)).json(); }

/* Sinkron: ambil buku kas di Drive → gabung dengan data HP → unggah hasil gabungan */
async function syncNow(quiet, okMsg) {
  if (busy) return; busy = true; setSync('Menyinkronkan…');
  try {
    if (!S.settings.user) { S.settings.user = await (await gFetch('https://www.googleapis.com/oauth2/v3/userinfo')).json(); save(true); }
    let id = S.settings.fileId, remote = null;
    if (!id && S.settings.role !== 'member') id = (await findBackup())?.id || '';
    if (id) {
      try { remote = await readBook(id); }
      catch (e) {
        if (e.status !== 403 && e.status !== 404) throw e;
        if (S.settings.role === 'member') {          // belum diberi akses lewat Picker
          setSync('Pilih file buku kas…');
          const picked = await pickFile(id);
          if (!picked) { setSync(''); toast('Pilih file KeuanganRumah_backup.json untuk bergabung'); busy = false; return; }
          id = picked; remote = await readBook(id);
        } else id = '';                              // file pemilik terhapus → buat baru
      }
    }
    if (remote) {
      checkData(remote);
      const firstJoin = S.settings.role === 'member' && S.settings.joined !== id && !S.tx.length; // HP baru tanpa catatan → ambil buku kas apa adanya
      if (firstJoin) applyReplace(remote); else applyMerge(remote);
    }
    if (!remote || dataStr(S) !== dataStr(mergeData(remote, remote))) id = await uploadBook(id, JSON.stringify(exportable()));
    S.settings.fileId = id; S.settings.lastBackup = Date.now(); if (S.settings.role === 'member') S.settings.joined = id;
    save(true); render(); setSync('Tersinkron');
    if (!quiet) toast(okMsg || 'Tersinkron dengan Google Drive');
  } catch (e) { setSync('Sinkron gagal'); if (!quiet || !/Sesi Google habis/.test(e.message)) toast(e.message); }
  busy = false;
}
let bkT;
function scheduleBackup() {
  if (!S.settings.user) return;
  setSync('Belum tersinkron');
  clearTimeout(bkT); bkT = setTimeout(autoSync, 4000);
}
function autoSync() { if (S.settings.user && token && tokenExp > Date.now() && navigator.onLine && !document.hidden) syncNow(true); }

/* Berbagi: beri akses edit ke email pasangan + buat link undangan */
async function shareNow() {
  const email = $('#shareEmail').value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Isi email pasangan dengan benar');
  if (!S.settings.apiKey) return toast('Isi Google API Key dulu (lihat panduan)');
  if (!S.settings.fileId) await syncNow(true);
  if (!S.settings.fileId) return toast('Belum bisa membuat buku kas di Drive');
  try {
    await gFetch(`${DRIVE}/${S.settings.fileId}/permissions?sendNotificationEmail=true&emailMessage=${encodeURIComponent('Buku kas Keuangan Rumah kita. Buka link undangan dari ' + (meName() || 'saya') + ' di HP untuk bergabung.')}`,
      { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ role:'writer', type:'user', emailAddress: email }) });
    S.settings.role = 'owner'; S.settings.partners = [...new Set([...(S.settings.partners||[]), email])]; save(true); renderMore();
    toast('Akses diberikan ke ' + email + '. Kirim link undangan ke HP-nya.');
  } catch (e) { toast(e.message); }
}
const b64u = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64u = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g,'+').replace(/_/g,'/')))));
const inviteLink = () => redirectUri() + '#join=' + b64u({ c: S.settings.clientId, k: S.settings.apiKey, f: S.settings.fileId, n: meName() });
function handleJoin() {
  const m = location.hash.match(/^#join=([\w-]+)/); if (!m) return false;
  history.replaceState(null, '', location.pathname + '#more');
  try {
    const d = unb64u(m[1]); if (!d.c || !d.f) throw 0;
    Object.assign(S.settings, { clientId: d.c, apiKey: d.k || S.settings.apiKey, fileId: d.f, role: 'member', inviter: d.n || '' });
    tokenClient = null; save(true); renderMore();
    toast('Undangan dari ' + (d.n || 'pasangan') + ' diterima. Ketuk "Masuk dengan Google" untuk bergabung.');
  } catch { toast('Link undangan tidak valid'); }
  return true;
}

/* Google Picker: memberi aplikasi akses ke file yang dibagikan pasangan (izin drive.file) */
let pickerLoad;
function loadPicker() {
  return pickerLoad ||= new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = 'https://apis.google.com/js/api.js';
    sc.onload = () => gapi.load('picker', { callback: res, onerror: rej }); sc.onerror = () => { pickerLoad = null; rej(new Error('Google Picker gagal dimuat')); };
    document.head.appendChild(sc);
  });
}
async function pickFile(fileId) {
  if (!S.settings.apiKey) throw new Error('API Key belum diisi. Minta link undangan baru.');
  await loadPicker();
  return new Promise(res => {
    const P = google.picker, view = new P.DocsView(P.ViewId.DOCS).setMode(P.DocsViewMode.LIST).setIncludeFolders(false);
    if (fileId && view.setFileIds) view.setFileIds(fileId); else view.setQuery(BACKUP_NAME);
    new P.PickerBuilder().addView(view).setOAuthToken(token).setDeveloperKey(S.settings.apiKey).setAppId(S.settings.clientId.split('-')[0])
      .setTitle('Pilih buku kas bersama (KeuanganRumah_backup.json)').setSize(Math.min(innerWidth - 20, 1051), Math.min(innerHeight - 40, 650))
      .setCallback(d => { if (d.action === P.Action.PICKED) res(d.docs[0].id); else if (d.action === P.Action.CANCEL) res(null); })
      .build().setVisible(true);
  });
}
function setSync(t) { $('#syncLbl').textContent = t; }

$('#saveCid').onclick = () => { S.settings.clientId = $('#clientId').value.replace(/\s+/g,''); S.settings.apiKey = $('#apiKey').value.replace(/\s+/g,''); tokenClient = null; save(true); initGoogle(); renderMore(); toast('Pengaturan Google disimpan'); };
$('#gLogin').onclick = () => withToken('login', true);
$('#gBackup').onclick = () => withToken('sync', true);
$('#shareBtn').onclick = () => withToken('share', true);
$('#copyInv').onclick = async () => { try { await navigator.clipboard.writeText(inviteLink()); toast('Link undangan disalin'); } catch { $('#invLink').select(); toast('Salin link secara manual'); } };
$('#sendInv').onclick = async () => { const url = inviteLink(); if (navigator.share) { try { await navigator.share({ title: 'Undangan Keuangan Rumah', text: 'Gabung ke buku kas Keuangan Rumah kita:', url }); } catch {} } else { location.href = 'https://wa.me/?text=' + encodeURIComponent('Gabung ke buku kas Keuangan Rumah kita: ' + url); } };
$('#gLogout').onclick = () => {
  if (token && gReady()) google.accounts.oauth2.revoke(token, () => {});
  token = null; localStorage.removeItem(TOKKEY); S.settings.user = null; save(true); renderMore(); setSync(''); toast('Keluar dari akun Google. Data di HP tetap ada.');
};
$('#autoBk').onchange = e => { S.settings.autoBackup = e.target.checked; save(true); };
window.addEventListener('online', autoSync);
document.addEventListener('visibilitychange', autoSync);
setInterval(autoSync, 60000);
// tunggu skrip Google termuat
let tries = 0; const gi = setInterval(() => { if (gReady() || ++tries > 40) { clearInterval(gi); initGoogle(); renderMore(); } }, 250);

/* ---------- mulai ---------- */
setTitle('home');
render();
handleJoin();
const wasRedirect = handleRedirect();
if (!wasRedirect) setTimeout(autoSync, 800);
const h = location.hash.slice(1); if (TITLES[h] && h !== 'home') go(h); else { flash($('#v-home'), 'enter', 900); kick('home'); }
if (S.settings.user && S.settings.lastBackup < S.updatedAt) setSync('Belum tersinkron');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
