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
    tx: [], budgets: {}, budgetUpd: {}, deleted: {},
    settings: { clientId: '', apiKey: '', fileId: '', role: '', autoBackup: true, lastBackup: null, user: null },
    updatedAt: Date.now()
  };
}
let S;
try { S = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { S = seed(); }
S.settings = Object.assign({ clientId:'', apiKey:'', fileId:'', role:'', autoBackup:true, lastBackup:null, user:null }, S.settings);
S.budgetUpd ||= {}; S.deleted ||= {};
for (const k of ['accounts','categories','tx']) for (const x of S[k]) if (x.upd == null) x.upd = x.created || 1;
const me = () => S.settings.user?.email || '';
const meName = () => (S.settings.user?.given_name || S.settings.user?.name || '').split(' ')[0];
const stamp = o => { o.upd = Date.now(); return o; };
const tomb = id => { S.deleted[id] = Date.now(); };

/* ---------- penggabungan dua buku kas (per item, yang terbaru menang) ---------- */
const DATA_KEYS = ['accounts','categories','tx','budgets','budgetUpd','deleted'];
function mergeData(a, b) {
  const out = {}, del = { ...(a.deleted||{}) };
  for (const [k, v] of Object.entries(b.deleted||{})) del[k] = Math.max(del[k]||0, v);
  for (const k of ['accounts','categories','tx']) {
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
$$('[data-m]').forEach(b => b.onclick = () => { cur = shiftMonth(cur, +b.dataset.m); render(); });
const TITLES = { home:'Keuangan Rumah', tx:'Transaksi', bud:'Anggaran', more:'Akun & Pengaturan' };
function go(v) {
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'v-'+v));
  $$('.nav [data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === v));
  setTitle(v); window.scrollTo(0,0);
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
  $('#totBal').textContent = rp(Object.values(b).reduce((s,x)=>s+x,0));
  $('#mIn').textContent = rp(m.i); $('#mOut').textContent = rp(m.o);
  $('#accList').innerHTML = S.accounts.map(a => `<div class="card"><span class="muted">${esc(a.name)}</span><b class="num">${esc(rp(b[a.id]||0))}</b></div>`).join('');
  // donut
  const ent = Object.entries(m.byCat).sort((x,y)=>y[1]-x[1]);
  const tot = ent.reduce((s,e)=>s+e[1],0);
  let svg = `<circle cx="75" cy="75" r="56" fill="none" stroke="var(--line)" stroke-width="22"/>`, off = 0;
  const C = 2*Math.PI*56;
  for (const [id,v] of ent) { const len = v/tot*C; svg += `<circle cx="75" cy="75" r="56" fill="none" stroke="${esc(cat(id)?.color||'#7d8a99')}" stroke-width="22" stroke-dasharray="${len} ${C-len}" stroke-dashoffset="${-off}" transform="rotate(-90 75 75)"/>`; off += len; }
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
    s += `<rect x="${cx-bw-1}" y="${base-hi}" width="${bw}" height="${hi}" rx="3" fill="var(--pri)" opacity="${ks[i]===cur?1:.55}"/>`;
    s += `<rect x="${cx+1}" y="${base-ho}" width="${bw}" height="${ho}" rx="3" fill="var(--out)" opacity="${ks[i]===cur?1:.45}"/>`;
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
function render() { renderHome(); renderTx(); renderBud(); renderMore(); }

/* ---------- sheet: transaksi ---------- */
const sheet = $('#sheet'), scrim = $('#scrim');
function openSheet(html) { sheet.innerHTML = html; sheet.classList.add('on'); scrim.classList.add('on'); }
function closeSheet() { sheet.classList.remove('on'); scrim.classList.remove('on'); }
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
    if (S.tx.some(t => t.accountId === a.id || t.toAccountId === a.id)) return toast('Dompet masih dipakai transaksi');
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
const h = location.hash.slice(1); if (TITLES[h]) go(h);
if (S.settings.user && S.settings.lastBackup < S.updatedAt) setSync('Belum tersinkron');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
