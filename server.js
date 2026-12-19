'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = +process.env.PORT || 3000, ADMIN_KEY = process.env.ADMIN_KEY || '', DATA_DIR = process.env.DATA_DIR || __dirname;
const SWIRL = process.env.SWIRL !== undefined && process.env.SWIRL !== "" ? +process.env.SWIRL : 0;   // bölününce parçaların kısa süreli dönme hızı (rad/sn, hızla söner); 0 = kapalı
const W = 16000, NR = 79, FUN_ROOM = 78, GSZ_ROOM = 79, ROUND = 3600e3, DT = 0.05, START = 60, CAP = 220000, MAXC = +process.env.MAXC || 25;
const SPEEDK = +process.env.SPEED || 1;   // hücre hız çarpanı (Render ortam değişkeni SPEED; boşsa 1)
const GOLD_START = 50e6, GOLD_CAP = +process.env.GOLD_CAP || 4000000, GOLD_COST = 200, HIDE_COST = 250000, ADMIN_DIA = 10000, GOLD_GROW = 1.03, GOLD_SOFT = +process.env.GOLD_SOFT || 800000, GOLD_DECAY = +process.env.GOLD_DECAY || 0.998;   // GOLD_DECAY: GOLD_CAP üstünde Gold basılı tutulursa her tick kütle bu oranda düşer (Ugarz gibi);   // kayıt Gold'u, Gold ile ulaşılabilecek en yüksek kütle, tick başına Gold maliyeti, galibiyet gizleme ücreti
const SHOUT_COST = +process.env.SHOUT_COST || 5000000, SHOUT_CD = 20e3;   // Haykır: tüm odalara duyuru ücreti (Gold) ve bekleme süresi
const ROOM_PRIZE = +process.env.ROOM_PRIZE || 25000000, PRIZE_MIN_PL = 2;   // tur kazananına Gold ödülü; ödül için turun sonunda odada en az PRIZE_MIN_PL gerçek oyuncu hayatta olmalı (tek başına sömürmeyi önler)
const PRIZE_WINDOW = +process.env.PRIZE_WINDOW || 60;   // turun son kaç saniyesinde basılan Gold ödül havuzuna eklenir (videodaki "Basılan gold ödüle ekleniyor 00:41")
const RK_MIN = 1000, RK_DAY_DIA = 1500, RK_WEEK_DIA = [7500, 5000, 2500, 2000, 1500];   // sıralama: en az 1.000 skorlu galibiyet sayılır; gün birincisine 1.500, hafta ilk 5'e 7.500/5.000/2.500/2.000/1.500 elmas
const RK_DAY0 = 19.5 * 3600e3, RK_WK0 = 4 * 86400e3 + 19.5 * 3600e3, RK_PAY_DELAY = 3 * 60e3;   // gün/hafta sınırı: Türkiye saatiyle 22:30 (UTC 19:30); hafta Pazartesi 22:30'da başlar
const ROOMS_ON = process.env.ROOMS_ALWAYS !== '0';   // odalar oyuncu olmasa da açık kalır, botlar oyunda olur (kapatmak için Render'da ROOMS_ALWAYS=0)
const BOT_FARM = process.env.BOT_FARM !== '0';   // botlar da diken kasar (kapatmak için Render'da BOT_FARM=0)
const BOT_BONUS = +process.env.BOT_BONUS || 300, BOT_FARM_MAX = +process.env.BOT_FARM_MAX || 190000;   // botun doğurduğu her diken için aldığı skor (oyuncudan düşük)
const THORN_BONUS = +process.env.THORN_BONUS || 800, THORN_MAX = +process.env.THORN_MAX || 90;   // Diken kasma: yem atarak çoğalttığın her yeni diken sana THORN_BONUS skor verir (GSZ-1 ve Kaos Arenası hariç)
const FOOD_N = 3000, FOOD_M = 2, THORN_M = 150, THORN_N = 24, EJ_M = 16, EJ_COST = 18;
const FOOD_FULL = +process.env.FOOD_FULL || 0, gk = m => FOOD_FULL ? Math.max(0, 1 - m / FOOD_FULL) : 1;   // Agar: yem kazancı sabit (FOOD_FULL=0 kapalı); büyük hücreyi artık orantılı erime sınırlar
const SCORE_DECAY = (process.env.SCORE_DECAY !== undefined && process.env.SCORE_DECAY !== '' ? +process.env.SCORE_DECAY : 0.002) * DT;   // Agar: saniyede %0,2 erime (her parça, kütleyle orantılı)   // yem kazancı kütle büyüdükçe azalır, FOOD_FULL'da sıfırlanır: büyük hücre yemle büyüyemez, erime onu küçültür
const hy = (a, b) => Math.sqrt(a * a + b * b);   // Math.hypot'tan çok daha hızlı
const R = m => 4 * Math.sqrt(m), rnd = (a, b) => a + Math.random() * (b - a), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const mergeT = m => Math.min(+process.env.MERGE_MAX || 60000, 30000 + m * 23.3);   // Agar: 30 sn + kütlenin %2,33'ü kadar sn (üst sınır 60 sn)
let uid = 0, pid = 0;
const BOTS = Math.max(0, Math.min(10, process.env.BOTS === undefined ? 4 : (parseInt(process.env.BOTS) || 0)));   // bot sayısı: varsayılan 0 (kapalı). Açmak için Render'da BOTS=8 gibi ekle

// ---------- kalıcı veri ----------
const DB_FILE = path.join(DATA_DIR, 'data.json');
let db = { acc: {}, tok: {}, hall: {}, best: {}, recent: [], bans: [], golds: [], skins: {}, nextPid: 750, cbans: [], mods: [], modlog: [] };   // nextPid: bir sonraki profil kodu (750'den başlar)
try { Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch { }
for (const k of ['cbans', 'mods', 'modlog']) if (!Array.isArray(db[k])) db[k] = [];
let dirty = false; const save = () => { dirty = true; };

// ---------- Neon (Postgres) ----------
const { Pool } = require('pg');
const DATABASE_URL = process.env.DATABASE_URL || '';
const pool = DATABASE_URL ? new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 3 }) : null;
if (pool) pool.on('error', e => console.error('neon havuz hatası', e.message));
let flushing = false;
async function flush() {
  if (!dirty || flushing) return; dirty = false;
  if (pool) {   // tüm veri Neon'daki kv tablosuna tek satır (jsonb) olarak yazılır
    flushing = true;
    try { await pool.query("INSERT INTO kv (k, v, updated_at) VALUES ('db', $1::jsonb, now()) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = now()", [JSON.stringify(db)]); }
    catch (e) { dirty = true; console.error('neon kayıt hatası', e.message); }
    flushing = false; return;
  }
  flushing = true;
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); const t = DB_FILE + '.tmp'; await fs.promises.writeFile(t, JSON.stringify(db)); await fs.promises.rename(t, DB_FILE); } catch (e) { dirty = true; console.error('kayıt hatası', e.message); }
  flushing = false;
}
setInterval(flush, 3000);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { for (let i = 0; i < 30 && flushing; i++) await new Promise(r => setTimeout(r, 100)); await flush(); process.exit(0); });
process.on('uncaughtException', e => console.error('hata', e));
const hall = n => db.hall[n] || (db.hall[n] = {});
// Oda rekoru: daha yüksek skor alır; AYNI skoru (örn. tavan 5.500.000) yeni vuran da rekoru devralır. Aynı oyuncu tekrar tekrar devralamaz (p.rs).
const recBeats = (h, p, t) => !h.top || t > h.top.score || (t === h.top.score && p.rs !== t && !((p.email && h.top.email === p.email) || (!p.email && !h.top.email && h.top.name === p.name)));
const hskin = p => p.skin || '';
function worldRec() {   // TEK dünya rekoru: en yüksek skor. Eşit skorlarda (örn. tavan 5.500.000) en eski kayıt (en uzun süredir duran) sayılır, o da eşitse küçük oda no.
  let mx = 0; for (const n in db.hall) { const t = db.hall[n].top; if (t && t.score > mx) mx = t.score; }
  if (!mx) return null;
  const at = (n, t) => { const a = t.email && db.acc[t.email], r = a && a.recs && a.recs[n]; return r && r.at ? r.at : Infinity; };
  let b = null;
  for (const n in db.hall) { const t = db.hall[n].top; if (!t || t.score !== mx) continue; const c = { ...t, room: +n, _at: at(n, t) }; if (!b || c._at < b._at || (c._at === b._at && c.room < b.room)) b = c; }
  if (b) delete b._at;
  return b;
}
const isWorldRoom = n => { const w = worldRec(); return !!(w && w.room === n); };
const isWorldHolder = e => { const w = worldRec(); return !!(w && e && w.email === e); };
function restoreHall() {   // Onur Tablosunda rekoru olmayan odalar için, hesaplarda kayıtlı en yüksek rekoru geri yükler (rekorlar silinmez)
  const best = {};
  for (const e in db.acc) for (const [rm, v] of Object.entries(db.acc[e].recs || {})) { const b = best[rm]; if (!b || v.score > b.v.score || (v.score === b.v.score && v.at > b.v.at)) best[rm] = { e, v }; }
  let ch = 0;
  for (const rm in best) { const h = hall(rm), { e, v } = best[rm]; if (!h.top || h.top.score < v.score) { h.top = { name: db.acc[e].name || v.name, score: v.score, skin: '', email: e }; ch = 1; } }
  if (ch) save();
}

// ---------- profil, galibiyet kaydı, resimli skin ----------
const SKIN_DIR = path.join(DATA_DIR, 'skins');
async function initDb() {
  if (!pool) { console.log('DATABASE_URL yok: veri data.json dosyasına yazılır (kalıcı değil)'); return; }
  await pool.query('CREATE TABLE IF NOT EXISTS kv (k text PRIMARY KEY, v jsonb NOT NULL, updated_at timestamptz DEFAULT now())');
  await pool.query('CREATE TABLE IF NOT EXISTS skin_files (id text PRIMARY KEY, ext text NOT NULL, data bytea NOT NULL)');
  const r = await pool.query("SELECT v FROM kv WHERE k = 'db'");
  if (r.rows.length) Object.assign(db, r.rows[0].v); else dirty = true;   // ilk çalıştırma: eldeki veri (varsa data.json) Neon'a yazılır
  fs.mkdirSync(SKIN_DIR, { recursive: true });
  for (const x of (await pool.query('SELECT id, ext, data FROM skin_files')).rows) fs.writeFileSync(path.join(SKIN_DIR, x.id + '.' + x.ext), x.data);   // skin dosyalarını diske geri yükle
  console.log('Neon bağlı. Hesap sayısı:', Object.keys(db.acc).length);
}
const IMG_TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const newId = () => crypto.randomBytes(5).toString('hex');
const isNum = p => /^\d+$/.test(p || '');
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'mehmetkaya82844@gmail.com').trim().toLowerCase();   // bu hesabın profil kodu her zaman 1
function pidOf(e) {   // profil kodu: yönetici 1, diğerleri 750, 751, 752 ... (kayıt sırasına göre)
  const a = db.acc[e]; if (!a) return '';
  if (ADMIN_EMAIL && e === ADMIN_EMAIL && a.pid !== '1') {
    if (a.pid && !a.opid) a.opid = a.pid;
    if (a.pid === String(db.nextPid - 1)) db.nextPid--;   // az önce alınmış numarayı geri ver
    a.pid = '1'; save(); return '1';
  }
  if (!isNum(a.pid)) { if (a.pid) a.opid = a.pid; do { a.pid = String(db.nextPid++); } while (pidTaken(a.pid, e)); save(); }   // eski rastgele kod opid olarak kalır, eski linkler çalışmaya devam eder
  return a.pid;
}
function migratePids() {   // kodu olmayan / eski tip kodlu hesaplara sırayla numara ver
  if (!(db.nextPid >= 750)) db.nextPid = 750;
  if (ADMIN_EMAIL && db.acc[ADMIN_EMAIL]) pidOf(ADMIN_EMAIL);   // önce yönetici hesabı
  const old = Object.keys(db.acc).filter(e => !isNum(db.acc[e].pid)).sort((a, b) => (db.acc[a].at || 0) - (db.acc[b].at || 0));
  for (const e of old) pidOf(e);
}
const pidTaken = (p, except) => Object.keys(db.acc).some(k => k !== except && (db.acc[k].pid === p || db.acc[k].opid === p));
function emailByPid(pid) { for (const e in db.acc) if (db.acc[e].pid === pid || db.acc[e].opid === pid) return e; return null; }
const NAME_COST = 1000000, NM = () => db.names || (db.names = {});   // satın alınan isimler: küçük harf isim -> hesap e-postası
function nameOwner(n) {   // ismin sahibi (satın alan ya da o isimle kayıtlı hesap); yoksa undefined
  const k = String(n || '').toLowerCase(); if (!k) return undefined;
  if (NM()[k]) return NM()[k];
  for (const e in db.acc) if (String(db.acc[e].name || '').toLowerCase() === k) return e;
  return undefined;
}
const nameFree = (n, email, adm) => adm || !nameOwner(n) || nameOwner(n) === email;
const pidByName = n => { const k = String(n || '').toLowerCase(); if (!k) return undefined; for (const e in db.acc) { const a = db.acc[e]; if (String(a.name || '').toLowerCase() === k && !a.hide) return pidOf(e); } return undefined; };
function addWin(p, room, score) {   // tur kazananını hesabının profiline yazar (misafir/bot/yönetici yazılmaz)
  if (p.isBot || !p.email || !db.acc[p.email]) return;
  const a = db.acc[p.email]; pidOf(p.email);
  a.wins = a.wins || []; a.wins.unshift({ room, score, at: Date.now() });
  rkAdd(p.email, a, score, Date.now(), p.skin || '');
}
// ---------- Sıralama (haftalık / günlük galibiyet yarışı) ----------
const dayIdx = t => Math.floor((t - RK_DAY0) / 86400e3), weekIdx = t => Math.floor((t - RK_WK0) / (7 * 86400e3));
const dayStart = k => k * 86400e3 + RK_DAY0, weekStart = k => k * 7 * 86400e3 + RK_WK0;
function RK() {
  if (db.rk) return db.rk;
  const now = Date.now(); db.rk = { d: {}, w: {}, pd: dayIdx(now) - 1, pw: weekIdx(now) - 1 };   // ilk kurulumda geçmiş dönemler için ödeme yapılmaz
  for (const e in db.acc) for (const x of db.acc[e].wins || []) if (x.score >= RK_MIN && x.at > weekStart(weekIdx(now) - 1)) rkAdd(e, db.acc[e], x.score, x.at, '');   // mevcut galibiyetlerden doldur
  return db.rk;
}
function rkAdd(e, a, score, at, skin) {
  if (score < RK_MIN || e === ADMIN_EMAIL) return;
  const R_ = RK();
  for (const [o, k] of [[R_.d, dayIdx(at)], [R_.w, weekIdx(at)]]) {
    const m = o[k] || (o[k] = {}), x = m[e] || (m[e] = { n: 0, s: 0 });
    x.n++; x.s += score; x.name = a.name; if (skin) x.skin = skin;
  }
  save();
}
function rkTop(m, lim) {   // galibiyet sayısı, eşitlikte toplam skor yüksek olan öne geçer
  return Object.entries(m || {}).filter(([e]) => db.acc[e] && !db.acc[e].ban).map(([e, x]) => ({ e, name: db.acc[e].name || x.name, skin: x.skin || '', pid: pidOf(e), n: x.n, s: x.s }))
    .sort((a, b) => b.n - a.n || b.s - a.s).slice(0, lim);
}
const rkOut = (L_, withDia) => L_.map((x, i) => ({ rank: i + 1, name: x.name, skin: x.skin, pid: x.pid, n: x.n, s: x.s, diff: i ? x.n - L_[0].n : 0, dia: withDia(i) }));
function rkPay() {   // biten gün/hafta birincilerine elmas ekler (dönem bittikten birkaç dk sonra)
  const R_ = RK(), now = Date.now(); let ch = 0;
  while (dayStart(R_.pd + 2) + RK_PAY_DELAY <= now) {
    R_.pd++; const w = rkTop(R_.d[R_.pd], 1)[0];
    if (w) { db.acc[w.e].dia = (db.acc[w.e].dia || 0) + RK_DAY_DIA; ch = 1; }
  }
  while (weekStart(R_.pw + 2) + RK_PAY_DELAY <= now) {
    R_.pw++; rkTop(R_.w[R_.pw], 5).forEach((w, i) => { db.acc[w.e].dia = (db.acc[w.e].dia || 0) + RK_WEEK_DIA[i]; ch = 1; });
  }
  for (const k in R_.d) if (+k < dayIdx(now) - 45) { delete R_.d[k]; ch = 1; }
  for (const k in R_.w) if (+k < weekIdx(now) - 12) { delete R_.w[k]; ch = 1; }
  if (ch) save();
}
setInterval(() => { try { rkPay(); } catch (e) { console.error('sıralama', e); } }, 60000);
function skinFor(raw, email) {      // 'u:<id>' sadece sahibi kullanabilir ve onaylı olmalı
  raw = String(raw || '').trim();
  if (email && raw && !raw.startsWith('u:')) {   // skin adını yazınca: sadece kendi onaylı skinin eşleşirse resimli skin olur
    const k = raw.toLowerCase(), s = Object.values(db.skins).find(x => x.email === email && x.status === 'ok' && String(x.name).toLowerCase() === k);
    if (s) return 'u:' + s.id;
  }
  if (raw && !raw.startsWith('u:')) { const k = raw.toLowerCase(), s = Object.values(db.skins).find(x => x.pub && x.status === 'ok' && String(x.name).toLowerCase() === k); if (s) return 'u:' + s.id; }   // herkese açık fotoğraf skini: adını yazan herkes kullanır (misafir dahil)
  if (raw.length > 4 && !raw.startsWith('u:')) return '';
  if (raw.startsWith('u:')) { const s = db.skins[raw.slice(2)]; return s && s.status === 'ok' && (s.pub || (email && s.email === email)) ? 'u:' + s.id : ''; }   // pub: yönetici yükledi, herkes kullanabilir
  return raw.slice(0, 4);
}
function sniff(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return '';
}
function skinUpload(t, b) {
  if (MAIL_ON && !t.a.ver) return { err: 'Skin yüklemek için e-postanı doğrulamış olmalısın.' };
  const mine = Object.values(db.skins).filter(s => s.email === t.e);
  if (mine.filter(s => s.status === 'pending').length >= 3) return { err: 'Onay bekleyen 3 skinin var. Onaylanmasını bekle.' };
  if (mine.length >= 12) return { err: 'En fazla 12 skin tutabilirsin. Birini sil.' };
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.img || ''));
  if (!m) return { err: 'Geçersiz resim.' };
  const buf = Buffer.from(m[1], 'base64'), ext = sniff(buf);
  if (!ext || buf.length > 400000) return { err: 'Resim geçersiz veya çok büyük.' };
  const name = String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Skin', id = newId();
  try { fs.mkdirSync(SKIN_DIR, { recursive: true }); fs.writeFileSync(path.join(SKIN_DIR, id + '.' + ext), buf); if (pool) pool.query('INSERT INTO skin_files (id, ext, data) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [id, ext, buf]).catch(e => console.error('skin neon hatası', e.message)); } catch { return { err: 'Kaydedilemedi.' }; }
  db.skins[id] = { id, email: t.e, name, ext, status: 'pending', at: Date.now() }; save();
  return { ok: 1 };
}
function skinPubUpload(b) {   // yöneticinin yüklediği herkese açık fotoğraf skini: onay beklemez, limit yok
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.img || ''));
  if (!m) return { err: 'Geçersiz resim.' };
  const buf = Buffer.from(m[1], 'base64'), ext = sniff(buf);
  if (!ext || buf.length > 400000) return { err: 'Resim geçersiz veya çok büyük.' };
  if (Object.values(db.skins).filter(s => s.pub).length >= 300) return { err: 'En fazla 300 fotoğraf skini olabilir.' };
  const name = String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Skin', id = newId();
  try { fs.mkdirSync(SKIN_DIR, { recursive: true }); fs.writeFileSync(path.join(SKIN_DIR, id + '.' + ext), buf); if (pool) pool.query('INSERT INTO skin_files (id, ext, data) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [id, ext, buf]).catch(e => console.error('skin neon hatası', e.message)); } catch { return { err: 'Kaydedilemedi.' }; }
  db.skins[id] = { id, email: '', name, ext, status: 'ok', pub: 1, at: Date.now() }; save();
  return { ok: 1, id };
}
function skinFile(s) { try { fs.unlinkSync(path.join(SKIN_DIR, s.id + '.' + s.ext)); } catch { } if (pool) pool.query('DELETE FROM skin_files WHERE id = $1', [s.id]).catch(() => { }); }
function skinRemove(id) { const s = db.skins[id]; if (!s) return; skinFile(s); delete db.skins[id]; save(); }
function skinAdminList() {
  const all = Object.values(db.skins).filter(s => !s.pub).sort((a, b) => b.at - a.at), f = s => ({ id: s.id, name: s.name, email: s.email, at: s.at });
  return { pend: all.filter(s => s.status === 'pending').reverse().map(f), ok: all.filter(s => s.status === 'ok').slice(0, 30).map(f) };
}


// ---------- e-posta (Brevo) ----------
const BREVO_KEY = process.env.BREVO_KEY || '', MAIL_FROM = process.env.MAIL_FROM || '', BREVO_URL = process.env.BREVO_URL || 'https://api.brevo.com/v3/smtp/email';
const MAIL_ON = !!(BREVO_KEY && MAIL_FROM);   // anahtar yoksa eski sistem (doğrulamasız kayıt) çalışır
const pend = {}, rst = {};                      // bellekte bekleyen kayıt / şifre sıfırlama kodları
async function sendMail(to, subject, html) {
  try {
    const r = await fetch(BREVO_URL, { method: 'POST', headers: { 'api-key': BREVO_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ sender: { name: 'Diken Arena', email: MAIL_FROM }, to: [{ email: to }], subject, htmlContent: html }) });
    if (!r.ok) { console.error('mail hatası', r.status, (await r.text()).slice(0, 200)); return false; }
    return true;
  } catch (e) { console.error('mail hatası', e.message); return false; }
}
const mailBody = (code, what) => '<div style="font-family:Arial,sans-serif"><h2>Diken Arena</h2><p>' + what + '</p><p style="font-size:32px;letter-spacing:6px"><b>' + code + '</b></p><p>Kod 10 dakika geçerli. Bunu sen istemediysen bu maili yok say.</p></div>';
const newCode = () => String(crypto.randomInt(100000, 1000000));
setInterval(() => { const n = Date.now(); for (const o of [pend, rst]) for (const k in o) if (o[k].exp < n) delete o[k]; }, 60000);

// ---------- hesaplar ----------
const hp = (p, s) => crypto.scryptSync(p, s, 32).toString('hex');
const okMail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 60;
const fails = {};
function newTok(email) { const t = crypto.randomBytes(24).toString('hex'); db.tok[t] = email; save(); return t; }
async function authApi(p, b, ip) {
  const email = String(b.email || '').trim().toLowerCase(), pass = String(b.pass || '');
  const f = fails[ip] || (fails[ip] = { n: 0, t: Date.now() });
  if (Date.now() - f.t > 600000) { f.n = 0; f.t = Date.now(); }
  if (f.n >= 10) return { err: 'Çok fazla deneme. Biraz bekle.' };
  if (p === '/api/adminlogin') {   // admin linkiyle (?admin=ANAHTAR) gelince doğrudan yönetici hesabına (ADMIN_EMAIL) giriş yapılır
    const k = String(b.key || '');
    const ok = !!ADMIN_KEY && k.length === ADMIN_KEY.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ADMIN_KEY));
    if (!ok) { f.n++; return { err: 'Anahtar hatalı.' }; }
    if (!db.acc[ADMIN_EMAIL]) return { err: 'Yönetici hesabı (' + ADMIN_EMAIL + ') henüz kayıtlı değil. Önce bu e-postayla kayıt ol.' };
    return { token: newTok(ADMIN_EMAIL), email: ADMIN_EMAIL, name: db.acc[ADMIN_EMAIL].name };
  }
  if (p === '/api/register') {
    if (!okMail(email)) return { err: 'Geçerli bir e-posta yaz.' };
    if (pass.length < 4 || pass.length > 60) return { err: 'Parola en az 4 karakter olmalı.' };
    if (db.acc[email]) return { err: 'Bu e-posta zaten kayıtlı.' };
    const name = String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 14) || email.split('@')[0].slice(0, 14);
    const salt = crypto.randomBytes(8).toString('hex');
    if (!MAIL_ON) { db.acc[email] = { salt, h: hp(pass, salt), name, at: Date.now() }; pidOf(email); save(); return { token: newTok(email), email, name }; }
    const old = pend[email]; if (old && Date.now() - old.at < 60000) return { err: 'Yeni kod için 1 dakika bekle.' };
    const code = newCode(); f.n++;
    pend[email] = { salt, h: hp(pass, salt), name, code, at: Date.now(), exp: Date.now() + 600000, n: 0 };
    if (!await sendMail(email, 'Diken Arena doğrulama kodu', mailBody(code, 'Kayıt için doğrulama kodun:'))) { delete pend[email]; return { err: 'Mail gönderilemedi. Adresi kontrol edip tekrar dene.' }; }
    return { need: 'verify', email };
  }
  if (p === '/api/verify') {
    const q = pend[email];
    if (!q || q.exp < Date.now()) return { err: 'Kodun süresi doldu. Baştan kayıt ol.' };
    if (++q.n > 5) { delete pend[email]; return { err: 'Çok fazla yanlış kod. Baştan kayıt ol.' }; }
    if (q.code !== String(b.code || '').trim()) { f.n++; return { err: 'Kod hatalı.' }; }
    delete pend[email];
    if (db.acc[email]) return { err: 'Bu e-posta zaten kayıtlı.' };
    db.acc[email] = { salt: q.salt, h: q.h, name: q.name, ver: 1, at: Date.now() }; pidOf(email); save();
    return { token: newTok(email), email, name: q.name };
  }
  if (p === '/api/forgot') {
    if (!MAIL_ON) return { err: 'E-posta sistemi kapalı.' };
    if (!okMail(email)) return { err: 'Geçerli bir e-posta yaz.' };
    const old = rst[email];
    if (db.acc[email] && !(old && Date.now() - old.at < 60000)) {
      const code = newCode(); f.n++;
      rst[email] = { code, at: Date.now(), exp: Date.now() + 600000, n: 0 };
      await sendMail(email, 'Diken Arena şifre sıfırlama', mailBody(code, 'Şifre sıfırlama kodun:'));
    }
    return { ok: 1 };   // hesap var mı yok mu belli etmez
  }
  if (p === '/api/reset') {
    const q = rst[email], np = String(b.np || ''), a2 = db.acc[email];
    if (!q || !a2 || q.exp < Date.now()) return { err: 'Kodun süresi doldu. Yeniden kod iste.' };
    if (++q.n > 5) { delete rst[email]; return { err: 'Çok fazla yanlış kod. Yeniden kod iste.' }; }
    if (q.code !== String(b.code || '').trim()) { f.n++; return { err: 'Kod hatalı.' }; }
    if (np.length < 4 || np.length > 60) return { err: 'Yeni parola en az 4 karakter olmalı.' };
    a2.salt = crypto.randomBytes(8).toString('hex'); a2.h = hp(np, a2.salt);
    for (const t of Object.keys(db.tok)) if (db.tok[t] === email) delete db.tok[t];
    delete rst[email]; save(); return { ok: 1 };
  }
  const a = db.acc[email];
  if (!a || hp(pass, a.salt) !== a.h) { f.n++; return { err: 'E-posta veya parola hatalı.' }; }
  if (p === '/api/login') return { token: newTok(email), email, name: a.name };
  if (p === '/api/passwd') {
    const np = String(b.np || '');
    if (np.length < 4 || np.length > 60) return { err: 'Yeni parola en az 4 karakter olmalı.' };
    a.salt = crypto.randomBytes(8).toString('hex'); a.h = hp(np, a.salt);
    for (const t of Object.keys(db.tok)) if (db.tok[t] === email) delete db.tok[t];
    save(); return { ok: 1 };
  }
  return { err: 'Bilinmeyen istek.' };
}

// ---------- odalar ----------
const rooms = [null];
// Oda süreleri kademeli: FFA-77 saat başından ~47 sn sonra, FFA-76 ~94 sn sonra ... FFA-1 saat başında biter; sonra hep 60 dk'lık turlarla devam eder.
// Onur Tablosunda süre FFA-1'den FFA-77'ye doğru çok kalandan az kalana AZALIR (altta az, üstte çok).
const nextEnd = (n, from) => { const ph = Math.round((NR - n + 1) * ROUND / NR) % ROUND; let t = from - (from % ROUND) + ph; if (t < from) t += ROUND; return t; };
for (let n = 1; n <= NR; n++) rooms.push({ n, endsAt: nextEnd(n, Date.now() + 1000), ps: new Set(), chat: [], world: null, fun: n === FUN_ROOM, gsz: n === GSZ_ROOM });
const tot = p => { let t = 0; for (const c of p.cells) t += c.m; return t; };
function goldBal(e) { const a = db.acc[e]; if (!a) return 0; if (a.gold === undefined) { a.gold = GOLD_START; save(); } return a.gold; }   // her hesaba 50M Gold (eski hesaplara ilk bakışta verilir)
const vipGold = p => !!(p.adm || p.goldT || (p.email && db.golds.includes(p.email)));   // sınırsız ve bedava
const isGold = p => vipGold(p) || (p.email && goldBal(p.email) > 0);
const snd = (ws, o) => {
  if (ws.readyState !== 1) return;
  if (typeof o === 'object' && o.t === 's' && ws.bufferedAmount > 131072) return;   // istemci yetişemiyorsa eski kareyi atla
  ws.send(typeof o === 'string' ? o : JSON.stringify(o));
};
const bc = (r, o) => { const s = JSON.stringify(o); for (const q of r.ps) snd(q.ws, s); };
const mkFood = () => ({ x: rnd(20, W - 20), y: rnd(20, W - 20), h: rnd(0, 360) | 0 });
const mkThorn = (x, y) => ({ id: ++uid, x: x ?? rnd(200, W - 200), y: y ?? rnd(200, W - 200), vx: 0, vy: 0, n: 0 });
const mkCell = (x, y, m) => ({ id: ++uid, x, y, m, vx: 0, vy: 0, mg: 0, dead: false });
function activate(r) {
  if (r.world) return;
  const w = r.world = { food: [], pel: [], thorn: [], bots: [], tk: 0, lb: [], lead: null };
  for (let i = 0; i < FOOD_N; i++) w.food.push(mkFood());
  for (let i = 0; i < THORN_N; i++) w.thorn.push(mkThorn());
}
// Doğuş skoru: hesaptaki (gizlenmemiş) galibiyet sayısı kadar (1 galibiyet = 1 skor, en az 60, en çok 220.000). Misafir/bot 60 ile doğar.
const spawnMass = p => { if (p.isBot || !p.email || !db.acc[p.email]) return START; return Math.max(START, Math.min(CAP, (db.acc[p.email].wins || []).filter(x => !x.hid).length)); };
function spawn(p) {
  const sm = spawnMass(p); p.sm = sm;
  p.alive = true; p.cells = [mkCell(rnd(300, W - 300), rnd(300, W - 300), sm)];
  p.tx = p.cells[0].x; p.ty = p.cells[0].y; p.best = sm; p.goldAt = 0;
}
function record(p) {
  if (rooms[p.room] && rooms[p.room].fun) { p.best = START; p.gs = 0; return; }   // Eğlence FFA: rekor/sıralamaya yazılmaz
  if (p.isBot || !p.best || p.best <= (p.sm || START)) { p.best = START; p.gs = 0; return; }
  const k = p.name.toLowerCase(), b = db.best[k], sc = Math.round(p.best);
  if (!b || sc > b.best) {
    db.best[k] = { name: p.name, team: p.team, best: sc, skin: p.skin || '' };   // skin: rekor sahibinin skini sayfalarda gösterilir
    if (sc >= 300) { db.recent.unshift({ room: p.room, name: p.name, at: Date.now(), score: sc, gold: Math.round(p.gs || 0) }); db.recent.length = Math.min(db.recent.length, 100); }
    save();
  }
  p.best = START; p.gs = 0;
}
function noteRec(p, room, score) {   // oda rekorunu kıran girişli oyuncunun hesabına yazılır (rekor sonradan kırılsa da profilde kalır)
  if (p.isBot || !p.email || !db.acc[p.email]) return;
  const ac = db.acc[p.email]; ac.recs = ac.recs || {};
  const o = ac.recs[room]; if (!o || score >= o.score) ac.recs[room] = { score, name: p.name, at: Date.now() };
}
// ---------- Rekor alım satımı / devri (Sayfam) ----------
const clean2 = (x, n) => String(x || '').replace(/[<>]/g, '').trim().slice(0, n);
function parseAmt(v) {   // 1500, 10k, 2m, 1.5b
  const m = /^(\d+(?:[.,]\d+)?)\s*([kmb])?$/i.exec(String(v == null ? '' : v).trim().replace(/\s/g, '')); if (!m) return 0;
  let x = m[1]; if (m[2]) x = x.replace(',', '.'); else x = x.replace(/[.,]/g, '');
  return Math.floor(+x * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1));
}
function spendHide(t, cost) {   // önce bonus, yetmezse Gold'dan
  const bo = Math.min(t.a.bonus || 0, cost), rem = cost - bo;
  if (rem > 0 && goldBal(t.e) < rem) return 'Yeterli bonus/Gold yok (' + cost.toLocaleString('tr-TR') + ' gerekir).';
  t.a.bonus = (t.a.bonus || 0) - bo; if (rem > 0) t.a.gold -= rem; return '';
}
const RM = () => db.recmk || (db.recmk = {});   // oda no -> { seller: e-posta, price: Gold, to: alıcı e-posta ('' = herkese açık), at }
const recHeld = (room, e) => { const h = db.hall[room]; return !!(h && h.top && h.top.email === e && h.top.score > 0); };   // rekor şu an bu hesapta mı
function recOffer(room) { const o = RM()[room]; if (o && !recHeld(room, o.seller)) { delete RM()[room]; save(); return null; } return o || null; }   // rekor kırıldıysa ilan düşer
function recMove(room, from, to, price) {   // rekoru (Onur Tablosu + profil) yeni sahibine geçirir
  const h = db.hall[room], A = db.acc[from], B = db.acc[to], sc = h.top.score;
  db.recsales = db.recsales || []; db.recsales.unshift({ room, score: sc, from: A.name, fpid: pidOf(from), to: B.name, tpid: pidOf(to), price: price || 0, at: Date.now() }); db.recsales.length = Math.min(db.recsales.length, 50);   // herkese açık alım satım / devir geçmişi
  h.top = { name: B.name, score: sc, skin: '', email: to };
  if (A.recs) delete A.recs[room];
  B.recs = B.recs || {}; B.recs[room] = { score: sc, name: B.name, at: Date.now() };
  delete RM()[room]; save();
}
function recAct(t, act, b) {
  if (act === 'skin') {   // Rekor skini: rekoru elinde tutan, KENDİ rekoruna kayıtlı skinlerinden birini koyar ('' = oyundaki skin). Rekor el değiştirirse/kırılırsa skin sıfırlanır.
    const rm = parseInt(b.room); if (!(rm >= 1 && rm <= NR)) return { err: 'Geçersiz oda.' };
    if (!recHeld(rm, t.e)) return { err: 'Bu odanın rekoru sende değil.' };
    const wr0 = worldRec(); if (!wr0 || wr0.room !== rm) return { err: 'Skin yalnızca dünya rekoruna konabilir.' };
    const id = String(b.id || ''), top = db.hall[rm].top;
    if (id) { const sk = db.skins[id]; if (!sk || sk.email !== t.e || sk.status !== 'ok') return { err: 'Bu skin senin değil ya da onaylı değil.' }; top.rskin = 'u:' + id; } else delete top.rskin;
    save(); return { ok: 1 };
  }
  const room = parseInt(b.room), N = Math.floor;
  if (!(room >= 1 && room <= NR)) return { err: 'Geçersiz oda.' };
  if (act === 'buy') {
    const o = recOffer(room); if (!o) return { err: 'Bu rekor artık satılık değil.' };
    if (o.seller === t.e) return { err: 'Kendi rekorunu satın alamazsın.' };
    if (o.to && o.to !== t.e) return { err: 'Bu ilan başka bir oyuncuya özel.' };
    if (goldBal(t.e) < o.price) return { err: 'Yeterli Gold yok (' + o.price.toLocaleString('tr-TR') + ' gerekir).' };
    goldBal(o.seller); t.a.gold -= o.price; db.acc[o.seller].gold += o.price; recMove(room, o.seller, t.e, o.price);
    return { ok: 1 };
  }
  if (!recHeld(room, t.e)) return { err: 'Bu odanın rekoru sende değil.' };
  if (act === 'cancel') { delete RM()[room]; save(); return { ok: 1 }; }
  if (act === 'reset') {   // rekoru elinde tutan, isterse rekorunu sıfırlar: Onur Tablosu'ndan, profilinden ve Son Rekorlar listesinden silinir
    const h = db.hall[room];
    if (h && h.top) { const tp = h.top; db.recs = (db.recs || []).filter(x => !(x.room === room && x.name === tp.name && x.score === tp.score)); delete h.top; if (!h.win) delete db.hall[room]; }
    if (t.a.recs) delete t.a.recs[room];
    delete RM()[room]; save(); return { ok: 1 };
  }
  const to = b.to ? emailByPid(String(b.to).trim()) : '';
  if (b.to && !to) return { err: 'Bu profil koduyla oyuncu bulunamadı.' };
  if (to === t.e) return { err: 'Rekoru kendine veremezsin.' };
  if (act === 'give') { if (!to) return { err: 'Devredilecek oyuncunun profil kodunu yaz.' }; recMove(room, t.e, to, 0); return { ok: 1 }; }
  if (act === 'sell') {
    const price = N(+b.price); if (!(price >= 1 && price <= 1e12)) return { err: 'Geçerli bir Gold fiyatı yaz.' };
    RM()[room] = { seller: t.e, price, to: to || '', at: Date.now() }; save(); return { ok: 1 };
  }
  return { err: 'Geçersiz işlem.' };
}
function syncHallSkin(p) {   // oyuncu skinini değiştirince elindeki rekor/galibiyet kayıtlarındaki skin de güncellenir (Onur Tablosu'ndaki üst skin)
  if (!p.email) return; let ch = false;
  for (const k in db.hall) for (const kind of ['top', 'win']) { const x = db.hall[k][kind]; if (x && x.email === p.email && x.skin !== hskin(p)) { x.skin = hskin(p); ch = true; } }
  if (ch) save();
}
function die(p) {
  if (!p.alive) return;
  p.alive = false; p.cells = [];
  if (p.isBot) p.wake = Date.now() + 3000; else { record(p); snd(p.ws, { t: 'dead' }); }
}
function leave(p) {
  if (!p) return;
  const r = rooms[p.room]; record(p); p.alive = false; p.cells = [];
  r.ps.delete(p); if (!r.ps.size && (r.gsz || !ROOMS_ON)) r.world = null;   // oda boşalsa da kapanmaz (GSZ-1 hariç): botlar oyunda kalır
}
const evict = p => { leave(p); if (p.ws.p === p) p.ws.p = null; };
function endRound(r) {
  const nw = Date.now(); r.endsAt = nw >= r.endsAt ? nextEnd(r.n, nw + ROUND / 2) : nw + ROUND;   // süre doğal bittiyse kademeli sıraya dön; yönetici erken bitirdiyse 60 dk
  if (!r.world) return;
  let top = null, tt = 0;
  for (const p of r.ps) if (p.alive) { const t = tot(p); if (t > tt) { tt = t; top = p; } }
  const rank = []; for (const p of r.ps) if (p.alive) rank.push([p.name, Math.round(tot(p)), p.email ? pidOf(p.email) : undefined]);
  rank.sort((a, b) => b[1] - a[1]);
  if (r.fun) {   // Eğlence FFA: kazanan duyurulur ama Onur Tablosu / galibiyet / ödül yazılmaz
    if (rank.length) bc(r, { t: 'top5', r: r.n, l: rank.slice(0, 5) });
    bc(r, { t: 'chatx', x: '🌋 Kaos turu bitti!' + (top ? ' Kazanan: ' + top.name : '') + ' Yeni tur başlıyor!' });
    r.prize = ROOM_PRIZE;
    for (const p of r.ps) { record(p); if (p.alive) spawn(p); }
    for (const b of r.world.bots) spawn(b);
    r.world.pel.length = 0; r.world.food.length = 0; r.world.thorn.length = 0;
    return;
  }
  let ws = Math.round(tt);   // kazananın turu aldığı skor (rekor da bu tur kırıldıysa rekorla aynı sayı olur)
  { const h = hall(r.n);
    if (top && tt > (top.sm || START) && recBeats(h, top, Math.round(tt))) { h.top = { name: top.name, score: Math.round(tt), skin: hskin(top), email: top.email || '' }; top.rs = Math.round(tt); h.fresh = true; noteRec(top, r.n, Math.round(tt)); }
    if (h.fresh && h.top) {   // bu turda oda rekoru kırıldı: ana sayfada 2,3 dk göster + herkese duyur
      db.recs = db.recs || []; db.recs.unshift({ room: r.n, name: h.top.name, score: h.top.score, at: Date.now() }); db.recs.length = Math.min(db.recs.length, 20);
     
      save();
    }
    if (top && h.fresh && h.top && ((top.email && h.top.email === top.email) || (!top.email && !h.top.email && h.top.name === top.name))) ws = Math.max(ws, h.top.score);   // kazanan aynı turda rekor kırdıysa kazanan skoru = rekor skoru
    h.fresh = false; }
  if (rank.length) { if (top && rank[0][0] === top.name) rank[0][1] = ws; bc(r, { t: 'top5', r: r.n, l: rank.slice(0, 5) }); }   // süre bitince ilk 5 kişi herkese gösterilir (birincinin skoru = kazanan skoru)
  if (top && top.fx && top.fx.win) bc(r, { t: 'wfx', k: top.fx.win, n: top.name, s: ws, r: r.n });   // galibiyet efekti
  if (top) { hall(r.n).win = { name: top.name, score: ws, skin: hskin(top), email: top.email || '' }; addWin(top, r.n, ws); save(); bc(r, { t: 'chatx', x: '🏆 Tur bitti! Kazanan: ' + top.name });
    const humans = [...r.ps].filter(q => q.alive && !q.spec).length;
    if (top.email && db.acc[top.email] && tt > (top.sm || START) && (humans >= PRIZE_MIN_PL || top.adm)) {   // yönetici tek başına bile ödül alır (deneme için)   // Ödül: kazanan giriş yapmış oyuncu ise hesabına eklenir
      const pz = r.prize || ROOM_PRIZE; const pa = db.acc[top.email]; pa.bonus = (pa.bonus || 0) + pz; save();   // ödül BONUS Gold olarak yazılır; Sayfam'dan "Bonus goldları topla" ile Gold'a çevrilir
      bc(r, { t: 'chatx', x: '💰 ' + top.name + ' ' + pz.toLocaleString('tr-TR') + ' Bonus Gold ödül kazandı!' });
    } }
  else bc(r, { t: 'chatx', x: '⏱ Tur yenilendi.' });
  r.prize = ROOM_PRIZE;   // yeni tur: havuz başlangıç değerine döner
  for (const p of r.ps) { record(p); if (p.alive) spawn(p); }
  for (const b of r.world.bots) spawn(b);
  r.world.pel.length = 0; r.world.food.length = 0; r.world.thorn.length = 0;
}

// ---------- oyun mekaniği ----------
let FEED_OFF = false;
function split(p, ax, ay) {
  if (p.fz) return;
  const now = Date.now(), aim = typeof ax === 'number' && typeof ay === 'number' && isFinite(ax) && isFinite(ay);   // nişan imleci: bölme yönü istemciden gelir
  p.sw = now;   // bölünce parçalar kısa süre döner
  const tx = aim ? clamp(ax, 0, W) : p.tx, ty = aim ? clamp(ay, 0, W) : p.ty;
  // imleç parçaların üstündeyse (ya da hiç kıpırdamadıysa) yön sıfır çıkıp parçalar yerinde kalıyordu: ortak yön kullan
  let gx = 0, gy = 0, gm = 0, gr = 0;
  for (const c of p.cells) { gx += c.x * c.m; gy += c.y * c.m; gm += c.m; const rc = R(c.m); if (rc > gr) gr = rc; }
  if (gm) { gx /= gm; gy /= gm; }
  const cdx = tx - gx, cdy = ty - gy, cdd = hy(cdx, cdy);
  let common = null;
  if (cdd > gr * .5 + 20) p.ld = [cdx / cdd, cdy / cdd];
  else { if (!p.ld) { const an = Math.random() * 6.283; p.ld = [Math.cos(an), Math.sin(an)]; } common = p.ld; }
  for (const c of [...p.cells]) {
    if (p.cells.length >= MAXC) break;
    if (c.m < 40) continue;
    const dx = tx - c.x, dy = ty - c.y, d = hy(dx, dy) || 1, h = c.m / 2;
    c.m = h; const n = mkCell(c.x, c.y, h); const sv = (R(h) * 1.6 + 120) * 4; n.vd = .8;   // Agar: fırlama mesafesi parça yarıçapıyla büyür (~2,4 yarıçap + 300)
    if (common) { n.vx = common[0] * sv; n.vy = common[1] * sv; } else { n.vx = dx / d * sv; n.vy = dy / d * sv; }
    c.mg = n.mg = now + mergeT(h); p.cells.push(n);
  }
}
function eject(p) {
  if (p.fz || p.nf || FEED_OFF || rooms[p.room].nf) return;
  const now = Date.now(); if (now - p.ejAt < 80) return; p.ejAt = now;
  const w = rooms[p.room].world; if (!w) return;
  for (const c of p.cells) {
    if (c.m < 40 || w.pel.length > 1500) continue;
    const dx = p.tx - c.x, dy = p.ty - c.y, d = hy(dx, dy) || 1, r = R(c.m);
    c.m -= EJ_COST;
    const ev = 620 + r * 1.0;   // büyük hücrede yem de uzağa gider
    w.pel.push({ x: c.x + dx / d * r, y: c.y + dy / d * r, vx: dx / d * ev + rnd(-30, 30), vy: dy / d * ev + rnd(-30, 30), age: 0, h: p.hue | 0, o: p });
  }
}
function explode(p, c, now) {
  const k = Math.min(MAXC - p.cells.length, 15);   // Agar: dikene çarpınca boş yer kadar (en çok 16 parça) patlar if (k <= 0) return;
  const part = c.m / (k + 1); c.m = part; c.mg = now + mergeT(part);
  for (let i = 0; i < k; i++) {
    const a = 6.283 * i / k + rnd(0, .6), n = mkCell(c.x, c.y, part);
    const ev = 650 + R(part) * 1.5; n.vx = Math.cos(a) * ev; n.vy = Math.sin(a) * ev; n.mg = now + mergeT(part); p.cells.push(n);
  }
}
function autoSplit(p, c, now) {   // 220K sınırı: parça sınıra gelince otomatik ikiye bölünür
  if (p.cells.length >= MAXC) { c.m = CAP; return; }
  const h = c.m / 2, a = rnd(0, 6.283); c.m = h;
  const n = mkCell(c.x, c.y, h); const ev = 700 + R(h) * 1.5; n.vx = Math.cos(a) * ev; n.vy = Math.sin(a) * ev;
  c.mg = n.mg = now + mergeT(h); p.cells.push(n);
}
const BN = ['Kaplan', 'Şimşek', 'Boran', 'Yıldız', 'Deniz', 'Pamuk', 'Tilki', 'Karaca', 'Fırtına', 'Zeybek', 'Bulut', 'Çınar', 'Mavi', 'Ateş', 'Gölge', 'Rüzgar', 'Aslan', 'Efe', 'Duman', 'Poyraz'];
function mkBot(r) {
  const b = { id: 'b' + (++pid), isBot: true, room: r.n, farm: BOT_FARM && !r.fun && !r.gsz, name: BN[Math.random() * BN.length | 0], hue: rnd(0, 360) | 0, skin: '', cells: [], alive: false, tx: 0, ty: 0, wake: 0, best: START, goldAt: 0 };
  spawn(b); r.world.bots.push(b);
}
function think(b, all, w) {
  b.feed = null;
  if (!b.cells.length) return;
  let bx = 0, by = 0, bm = 0, top = 0;
  for (const c of b.cells) { bx += c.x * c.m; by += c.y * c.m; bm += c.m; if (c.m > top) top = c.m; }
  bx /= bm; by /= bm;
  const rr = R(top); let fx = 0, fy = 0, threat = false, prey = null, pd = 1e9;
  for (const q of all) {
    if (q === b) continue;
    for (const c of q.cells) {
      const dx = c.x - bx, dy = c.y - by, d = hy(dx, dy) || 1;
      if (c.m > top * 1.25 && d < rr + R(c.m) + 400) { fx -= dx / d; fy -= dy / d; threat = true; }
      else if (top > c.m * 1.3 && d < pd && d < 900) { pd = d; prey = c; }
    }
  }
  if (threat) { const l = hy(fx, fy) || 1; b.tx = clamp(bx + fx / l * 700, 0, W); b.ty = clamp(by + fy / l * 700, 0, W); return; }
  if (prey) {
    b.tx = prey.x; b.ty = prey.y;
    if (top > prey.m * 2.6 && pd < rr * 3.5 && Math.random() < .12) split(b);
    return;
  }
  if (b.farm && bm >= (b.F && (b.F.k > 0 || b.F.mid) ? 70 : 190) && bm < BOT_FARM_MAX && w.thorn.length < THORN_MAX) {   // başlamak için 190, yem verirken 70 yeter (7 yem ~126 kütle; diken çoğalınca 300 geri gelir)   // DİKEN ZİNCİRİ + MERKEZ: yem ver -> diken çoğalsın -> zinciri uzat -> kümenin ortasına gir, parçalar içeriden beslesin
    const F = b.F || (b.F = { t: null, a: null, n: 0, mid: false, tc: 0, k: 0 });
    if (w.thorn.length < F.tc) F.tc = w.thorn.length;
    let kx = 0, ky = 0, kn = 0;   // bota yakın dikenlerin merkezi (küme)
    for (const t of w.thorn) if (hy(t.x - bx, t.y - by) < 1000) { kx += t.x; ky += t.y; kn++; }
    if (F.mid && kn < 1) { F.mid = false; F.n = 0; F.t = null; F.a = null; F.k = 0; }
    if (!F.mid && bm >= 500 && (F.n >= 2 || b.cells.length >= 4) && kn >= 1) F.mid = true;   // 2 çoğalma yaptıysa (ya da zaten parçalandıysa): dikeni ortaya al
    if (F.mid) {   // ORTAYA ALMA: bot çok parçaya bölünür, bütün parçalar dikenin etrafına toplanıp AYNI ANDA yem atar -> diken hızla çoğalır
      let T = F.t && w.thorn.includes(F.t) ? F.t : null;
      if (!T) { let td = 1e9; for (const q of w.thorn) { const d = hy(q.x - bx, q.y - by); if (d < td) { td = d; T = q; } } F.t = T; }
      if (!T) { F.mid = false; return; }
      const td = hy(T.x - bx, T.y - by), want = Math.min(MAXC, Math.max(1, (bm / 200) | 0)), now = Date.now();
      b.tx = T.x; b.ty = T.y;   // bütün parçalar dikene doğru toplanır
      if (td < 900 && b.cells.length < want && now - (F.sp || 0) > 1500) { F.sp = now; split(b, T.x, T.y); }   // kütle yettiği kadar parçaya böl
      if (td < 420 + rr) b.feed = T;   // parçalar dikenin etrafına yaklaşınca hepsi birlikte yem atar
      if (w.thorn.length > F.tc) { F.t = null; F.n++; F.tc = w.thorn.length; }   // yeni diken çıkınca en yakın dikene geç
      return;
    }
    let t = F.t && w.thorn.includes(F.t) ? F.t : null;
    if (!t) {   // yeni zincir: en yakın dikeni seç, zincir yönü harita ortasına doğru
      let td = 1600;
      for (const q of w.thorn) { const d = hy(q.x - bx, q.y - by); if (d < td) { td = d; t = q; } }
      if (!t) { F.t = null; }
      else { F.t = t; F.a = Math.atan2(W / 2 - t.y, W / 2 - t.x) + rnd(-.4, .4); F.n = 0; F.k = 0; F.tc = w.thorn.length; }
    } else if (w.thorn.length > F.tc) {   // diken çoğaldı: zincirin ucundaki (yönde en ileri) yeni dikene geç
      const ca = Math.cos(F.a), sa = Math.sin(F.a); let nb = null, bp = 40;
      for (const q of w.thorn) { if (q === t) continue; const dx = q.x - t.x, dy = q.y - t.y; if (hy(dx, dy) > 700) continue; const pj = dx * ca + dy * sa; if (pj > bp) { bp = pj; nb = q; } }
      F.n++; F.k = 0; F.tc = w.thorn.length;   // her çoğalma zincire sayılır
      if (nb) F.t = t = nb;   // yönde en ileri diken = zincirin ucu
    }
    if (t) {
      let ca = Math.cos(F.a), sa = Math.sin(F.a);
      if (t.x + ca * 700 < 150 || t.x + ca * 700 > W - 150 || t.y + sa * 700 < 150 || t.y + sa * 700 > W - 150) { F.a = Math.atan2(W / 2 - t.y, W / 2 - t.x); ca = Math.cos(F.a); sa = Math.sin(F.a); }   // duvara dayandıysa yönü içeri çevir
      const st = rr + 100, sx = clamp(t.x - ca * st, 0, W), sy = clamp(t.y - sa * st, 0, W);   // dikenin yön tersindeki duruş noktası
      const rx = bx - t.x, ry = by - t.y, proj = rx * ca + ry * sa;
      if (hy(bx - sx, by - sy) < 110) {
        b.feed = t;
        if (++F.k > 70) { F.t = null; F.k = 0; }   // uzun süre çoğalmadıysa zinciri bırak
      } else if (proj > -st * .5 && hy(rx, ry) < rr + 500) {   // dikenin önündeyiz: üstünden geçip patlatmamak için yandan dolan
        const px = -sa, py = ca, side = (rx * px + ry * py) >= 0 ? 1 : -1;
        b.tx = clamp(t.x - ca * st + px * side * (rr + 200), 0, W); b.ty = clamp(t.y - sa * st + py * side * (rr + 200), 0, W);
      } else { b.tx = sx; b.ty = sy; }
      return;
    }
  }
  let best = null, bd = 600;
  for (const f of w.food) { const d = Math.abs(f.x - bx) + Math.abs(f.y - by); if (d < bd) { bd = d; best = f; } }
  if (best) { b.tx = best.x; b.ty = best.y; return; }
  if (hy(b.tx - bx, b.ty - by) < 80 || Math.random() < .08) { b.tx = rnd(100, W - 100); b.ty = rnd(100, W - 100); }
}

function tickRoom(r) {
  const now = Date.now(), w = r.world; w.tk++;
  if (now >= r.endsAt) endRound(r);
  const base = db.botN == null ? BOTS : db.botN; let want = Math.max(0, base - (r.n % 2 ? 0 : 1));   // tek odalara 'base', çift odalara 'base-1' bot (4 ise 4/3)
  if (r.fun) want = 6;   // Kaos Arenası hiç ıssız kalmasın
  if (r.gsz) want = 0;   // GSZ-1: bot yok, saf oyuncu savaşı
  while (w.bots.length < want) mkBot(r);
  while (w.bots.length > want) w.bots.pop();
  for (const b of w.bots) if (!b.alive && now >= b.wake) spawn(b);
  const all = [];
  for (const p of r.ps) if (p.alive) all.push(p);
  for (const b of w.bots) if (b.alive) all.push(b);
  if (w.tk % 6 === 0) for (const b of w.bots) if (b.alive) think(b, all, w);
  if (w.tk % 3 === 0) for (const b of w.bots) if (b.alive && b.feed) {   // beslenen dikene yem at (hareketsiz dur)
    const t = b.feed;
    if (!w.thorn.includes(t) || w.thorn.length >= THORN_MAX || tot(b) < 70) { b.feed = null; continue; }
    let cx = 0, cy = 0, cm = 0; for (const c of b.cells) { cx += c.x * c.m; cy += c.y * c.m; cm += c.m; } cx /= cm; cy /= cm;
    b.tx = t.x; b.ty = t.y; eject(b); if (!(b.F && b.F.mid)) { b.tx = cx; b.ty = cy; }
  }

  // hareket, gold, çürüme
  for (const p of all) {
    let gold = !p.isBot && !r.gsz && now - p.goldAt < 350, gf = GOLD_GROW;
    if (gold && vipGold(p)) p.gs = (p.gs || 0) + GOLD_COST;   // admin/VIP bedava basar ama Son Rekorlar'daki "Harcanan Gold" için yine de sayılır
    if (gold && !vipGold(p)) {   // normal oyuncu: Gold bakiyesinden düşer
      if (!p.email || goldBal(p.email) < GOLD_COST) gold = false;
      else {
        db.acc[p.email].gold -= GOLD_COST; p.gs = (p.gs || 0) + GOLD_COST; save();   // basılan Gold artık ödül havuzuna eklenmez
        const t = tot(p);   // GOLD_CAP'ten sonra büyüme yavaşça sönümlenir ve erime çarpanı (GOLD_DECAY) ile birleşir: yükselirken aynı anda düşer, ~4,6M civarında dengelenir
        if (t > GOLD_CAP) { const x = Math.min(1, (t - GOLD_CAP) / GOLD_SOFT); gf = (1 + (GOLD_GROW - 1) * (1 - x) * (1 - x)) * GOLD_DECAY; }
      }
    }
    let ccx = 0, ccy = 0, ctm = 0; const swK = p.sw ? Math.max(0, 1 - (now - p.sw) / 2500) : 0, swirl = false;   // Agarz: çok parçalıyken parçalar ağırlık merkezi etrafında döner
    if (swirl) { for (const c of p.cells) { ccx += c.x * c.m; ccy += c.y * c.m; ctm += c.m; } ccx /= ctm; ccy /= ctm; }
    for (const c of p.cells) {
      if (swirl) { const rx = c.x - ccx, ry = c.y - ccy, rd = hy(rx, ry); if (rd > 1) { const k = SWIRL * swK * DT * Math.min(1, rd / R(c.m)); c.x = clamp(c.x - ry * k, 0, W); c.y = clamp(c.y + rx * k, 0, W); } }
      if (gold) c.m *= (vipGold(p) ? 1.068 : gf);   // admin/VIP Gold ~3 kat hızlı büyür, sınırı yok
      else if (c.m > START) c.m *= p.isBot && c.m > 9000 ? .999 : 1 - SCORE_DECAY;   // Agar erimesi: kütleyle orantılı, başlangıç skorunun altına inmez
      if (p.fz) { c.vx = c.vy = 0; continue; }
      const dx = p.tx - c.x, dy = p.ty - c.y, d = hy(dx, dy) || 1;
      const sp = Math.max(Math.pow(c.m, -.2) * 620, 190 * Math.pow(c.m / 1000, -.05)) * SPEEDK * Math.min(1, d / (R(c.m) * .25 + 30));   // büyük parçalar çok yavaşlamasın: alt sınır ~190 (1.000 kütle) → ~165 (17.000) → ~134 (1.000.000)
      c.x = clamp(c.x + dx / d * sp * DT + c.vx * DT, 0, W); c.y = clamp(c.y + dy / d * sp * DT + c.vy * DT, 0, W);
      { const vd = c.vd || .88; c.vx *= vd; c.vy *= vd; if (c.vd && hy(c.vx, c.vy) < 20) c.vd = 0; }
    }
    // kendi parçaları: birleşme / itme
    const cs = p.cells;
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j]; if (a.dead || b.dead) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = hy(dx, dy) || .01, ra = R(a.m), rb = R(b.m);
      if (d >= ra + rb) continue;
      if (now >= a.mg && now >= b.mg) {
        if (a.m + b.m < CAP && d < Math.max(ra, rb) * .75) { const big = a.m >= b.m ? a : b, sm = big === a ? b : a; big.m += sm.m; sm.dead = true; }
      } else {
        const o = (ra + rb - d) * .5, nx = dx / d, ny = dy / d, t = a.m + b.m;
        a.x -= nx * o * b.m / t; a.y -= ny * o * b.m / t; b.x += nx * o * a.m / t; b.y += ny * o * a.m / t;
      }
    }
    p.cells = cs.filter(c => !c.dead);
  }

  // başkalarını yeme
  const cl = []; for (const p of all) for (const c of p.cells) cl.push({ c, p });
  for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) {
    const A = cl[i], B = cl[j]; if (A.p === B.p || A.c.dead || B.c.dead) continue;
    const big = A.c.m > B.c.m ? A : B, sm = big === A ? B : A;
    if (big.c.m < sm.c.m * 1.25) continue;
    { const rb = R(big.c.m); if (Math.abs(A.c.x - B.c.x) > rb || Math.abs(A.c.y - B.c.y) > rb) continue; }
    if (hy(A.c.x - B.c.x, A.c.y - B.c.y) < R(big.c.m) - R(sm.c.m) * .45) { big.c.m += sm.c.m; sm.c.dead = true; }
  }

  // yem, fırlatılan yem, diken
  const food = w.food;
  for (const { c, p } of cl) {
    if (c.dead) continue; const r2 = R(c.m);
    for (let i = food.length - 1; i >= 0; i--) {
      const f = food[i];
      if (Math.abs(f.x - c.x) < r2 && Math.abs(f.y - c.y) < r2 && hy(f.x - c.x, f.y - c.y) < r2) { c.m += FOOD_M * gk(c.m); food[i] = food[food.length - 1]; food.pop(); }
    }
  }
  for (let i = w.pel.length - 1; i >= 0; i--) {
    const q = w.pel[i]; q.x = clamp(q.x + q.vx * DT, 0, W); q.y = clamp(q.y + q.vy * DT, 0, W); q.vx *= .9; q.vy *= .9; q.age++;
    let used = false;
    for (const t of w.thorn) {
      if (hy(t.x - q.x, t.y - q.y) < R(THORN_M) + 8) {
        used = true;
        if (++t.n >= 7) {
          t.n = 0;
          if (w.thorn.length < ((r.gsz || r.fun) ? 40 : THORN_MAX)) { let dx = q.vx, dy = q.vy, d = hy(dx, dy); if (d < 1) { dx = rnd(-1, 1); dy = rnd(-1, 1); d = hy(dx, dy) || 1; } const nt = mkThorn(t.x, t.y); nt.vx = dx / d * 900; nt.vy = dy / d * 900; w.thorn.push(nt);
            if (!r.gsz && !r.fun && q.o && q.o.alive && q.o.cells.length) { const bc = bigCell(q.o); const bn = q.o.isBot ? BOT_BONUS : THORN_BONUS; bc.m = Math.min(CAP, bc.m + bn); if (!q.o.isBot) q.o.tb = (q.o.tb || 0) + bn; }   // diken kasma ödülü
          }
        }
        break;
      }
    }
    if (!used && q.age >= 6) for (const { c } of cl) {
      if (c.dead) continue;
      if (hy(c.x - q.x, c.y - q.y) < R(c.m)) { c.m += EJ_M * gk(c.m); used = true; break; }
    }
    if (used) { w.pel[i] = w.pel[w.pel.length - 1]; w.pel.pop(); }
  }
  for (const t of w.thorn) if (t.vx || t.vy) {
    t.x = clamp(t.x + t.vx * DT, 60, W - 60); t.y = clamp(t.y + t.vy * DT, 60, W - 60); t.vx *= .88; t.vy *= .88;
    if (hy(t.vx, t.vy) < 8) t.vx = t.vy = 0;
  }
  for (let i = w.thorn.length - 1; i >= 0; i--) {
    const t = w.thorn[i];
    for (const p of all) {
      let hit = false;
      for (const c of [...p.cells]) {
        if (c.dead || c.m < THORN_M * 1.15) continue;
        if (hy(c.x - t.x, c.y - t.y) < R(c.m) - R(THORN_M) * .3) { explode(p, c, now); hit = true; break; }
      }
      if (hit) { w.thorn.splice(i, 1); break; }
    }
  }
  let add = 0; while (food.length < FOOD_N && add++ < 60) food.push(mkFood());
  while (w.thorn.length < THORN_N) w.thorn.push(mkThorn());

  // 220K sınırı + ölümler
  for (const p of all) {
    p.cells = p.cells.filter(c => !c.dead);
    for (const c of [...p.cells]) if (c.m >= CAP) autoSplit(p, c, now);
    if (!p.cells.length) die(p);
    else if (!p.isBot) { const t = tot(p); if (t > p.best) p.best = t; }
  }
  // canlı rekor (oda en yüksek skoru)
  if (w.tk % 20 === 0 && !r.fun) for (const p of r.ps) if (p.alive) {
    const t = Math.round(tot(p)), h = hall(r.n);
    if (t > (p.sm || START) && recBeats(h, p, t)) { h.top = { name: p.name, score: t, skin: hskin(p), email: p.email || '' }; p.rs = t; h.fresh = true; noteRec(p, r.n, t); save(); }
  }
  if (w.tk % 60 === 0) for (const p of r.ps) if (p.tb) { snd(p.ws, { t: 'ann', x: '🌵 Diken kasma +' + p.tb.toLocaleString('tr-TR') }); p.tb = 0; }
  snapshots(r, all, now);
}

function snapshots(r, all, now) {
  const w = r.world;
  if (w.tk % 8 === 1) {
    const arr = all.map(p => [p, tot(p)]).sort((a, b) => b[1] - a[1]).slice(0, 18);
    w.lb = arr.map(a => [a[0].id, a[0].name, (a[0].fx && a[0].fx.lbc) || 0, (a[0].fx && a[0].fx.lbf) || 0]); w.lead = arr[0] ? arr[0][0] : null;
  }
  if (r.ps.size > 4 && (w.tk & 1)) return;   // kalabalık odada her 2 tickte bir gönder: CPU ve bant genişliği yarıya iner
  const tm = Math.max(0, Math.round((r.endsAt - now) / 1000)), win = hall(r.n).win || null, lr = db.recs && db.recs[0], rc = lr && Date.now() - lr.at < 20000 ? { r: lr.room, n: lr.name, s: lr.score } : undefined; let n = 0, sp = 0; for (const q of r.ps) q.spec ? sp++ : n++;
  const cen = new Map(); for (const q of all) { if (!q.cells.length) continue; let ax = 0, ay = 0, am = 0; for (const c of q.cells) { ax += c.x * c.m; ay += c.y * c.m; am += c.m; } if (am) cen.set(q, [Math.round(ax / am), Math.round(ay / am)]); }
  for (const p of r.ps) {
    const fq = p.spec && !p.alive && p.fo ? all.find(q => String(q.id) === p.fo && q.alive && q.cells.length) : null;   // izleyicinin seçtiği oyuncu
    const src = p.alive ? p : (p.spec ? (fq || (w.lead && w.lead.alive ? w.lead : null)) : null);
    if (!src && !p.spec) continue;
    let sx = 0, sy = 0, T = 0;
    if (src) for (const c of src.cells) { sx += c.x * c.m; sy += c.y * c.m; T += c.m; }
    if (T) { sx /= T; sy /= T; } else { sx = W / 2; sy = W / 2; }
    const V = Math.min(W, Math.max(1400, 12 * R(T || START))), Vx = p.vw ? Math.min(W, p.vw * 1.25 + 300) : V, Vy = p.vh ? Math.min(W, p.vh * 1.25 + 300) : V, x0 = sx - Vx, x1 = sx + Vx, y0 = sy - Vy, y1 = sy + Vy;
    const mm = [];
    if (p.alive) { const m0 = cen.get(p); if (m0) mm.push([m0[0], m0[1], 1]); const tn = (p.team || '').toLowerCase();
      if (tn) for (const q of all) { if (q === p || !q.alive || (q.team || '').toLowerCase() !== tn) continue; const m1 = cen.get(q); if (m1) mm.push([m1[0], m1[1], 0]); } }
    const e = [];
    for (const q of all) {
      let cs = null;
      for (const c of q.cells) if (c.x > x0 && c.x < x1 && c.y > y0 && c.y < y1) (cs || (cs = [])).push([c.id, Math.round(c.x), Math.round(c.y), Math.round(c.m)]);
      if (cs) e.push([q.id, q.name, q.hue, cs, q.skin, q.fx && (q.fx.ring || q.fx.hat) ? { r: q.fx.ring, h: q.fx.hat } : 0]);
    }
    const f = [], pl = [], s = [];
    for (const o of w.food) if (o.x > x0 && o.x < x1 && o.y > y0 && o.y < y1) f.push([o.x | 0, o.y | 0, o.h]);
    for (const o of w.pel) if (o.x > x0 && o.x < x1 && o.y > y0 && o.y < y1) pl.push([o.x | 0, o.y | 0, o.h | 0]);
    for (const o of w.thorn) s.push([o.id, o.x | 0, o.y | 0]);
    snd(p.ws, { t: 's', fo: fq ? fq.id : undefined, e, mm, f, p: pl, s, lb: w.lb, r: r.n, tm, w: win, rc, n, sp, pz: r.prize || ROOM_PRIZE, zn: r.zn, pw: -1, gb: r.gsz ? undefined : vipGold(p) ? -1 : (p.email ? Math.round(goldBal(p.email)) : undefined) });
  }
}

setInterval(() => {
  const now = Date.now();
  for (let n = 1; n <= NR; n++) {
    const r = rooms[n];
    if (!r.world && ROOMS_ON && !r.gsz) activate(r);   // her oda hep açık: oyuncu yokken de botlar oynar
    if (r.world) { try { tickRoom(r); if (r.fun) funMode(r, now); } catch (e) { console.error('tick', e); } }
    else if (now >= r.endsAt) r.endsAt = nextEnd(n, now + ROUND / 2);
  }
}, DT * 1000);

// ---------- sohbet ----------
// ---------- chat yasağı / moderatör ----------
const isMod = e => !!e && (e === ADMIN_EMAIL || db.mods.includes(e));
const chatBanOf = (email, ip) => { const now = Date.now(); return db.cbans.find(b => b.until > now && (email ? b.k === 'a:' + email : b.k === 'i:' + ip)); };
const leftTxt = ms => { const m = Math.ceil(ms / 60000); if (m < 60) return m + ' dk'; const h = Math.floor(m / 60); if (h < 24) return h + ' sa ' + (m % 60) + ' dk'; return Math.floor(h / 24) + ' gün ' + (h % 24) + ' sa'; };
function chatBlocked(p) {   // chat yasaklıysa oyuncuya bildirir ve true döner (yönetici muaf)
  if (p.adm) return false;
  const b = chatBanOf(p.email, p.ws && p.ws.ip); if (!b) return false;
  snd(p.ws, { t: 'chatx', x: banTxt(b.until - Date.now()) + (b.reason ? ' (' + b.reason + ')' : '') }); return true;
}
const banTxt = ms => { const m = Math.max(1, Math.ceil(ms / 60000)), d = Math.round(m / 1440); return (m >= 1440 && Math.abs(m - d * 1440) < 90 ? d + ' gün' : leftTxt(ms)) + ' chat banınız var'; };   // örn. "3 gün chat banınız var"
const cbTxtOf = p => { const b = p.adm ? null : chatBanOf(p.email, p.ws && p.ws.ip); return b ? banTxt(b.until - Date.now()) : ''; };
function shout(p, x) {   // Haykır: 5M Gold ile tüm odalara görünen mesaj (yönetici/VIP bedava)
  x = String(x || '').replace(/[<>]/g, '').trim().slice(0, 100); if (!x) return;
  if (p.mu) return snd(p.ws, { t: 'chatx', x: 'Susturuldun.' });
  if (chatBlocked(p)) return;
  if (!p.email) return snd(p.ws, { t: 'chatx', x: 'Haykırmak için giriş yapmalısın.' });
  const now = Date.now(); if (now - (p.shAt || 0) < SHOUT_CD) return snd(p.ws, { t: 'chatx', x: 'Biraz bekle, tekrar haykırabilirsin.' });
  if (!vipGold(p)) {
    if (goldBal(p.email) < SHOUT_COST) return snd(p.ws, { t: 'chatx', x: 'Haykırmak için ' + SHOUT_COST.toLocaleString('tr-TR') + ' Gold gerekir.' });
    db.acc[p.email].gold -= SHOUT_COST; save();
  }
  p.shAt = now;
  const sa = JSON.stringify({ t: 'shout', n: p.name, x, a: p.adm, pid: p.email ? pidOf(p.email) : undefined });
  for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) snd(q.ws, sa);
}
function chat(p, x, mode) {   // mode: all (herkes, oda) | team (aynı odada aynı takım) | klan (tüm odalarda aynı takım)
  x = String(x || '').trim().slice(0, 120); if (!x) return;
  if (p.mu) { snd(p.ws, { t: 'chatx', x: 'Susturuldun.' }); return; }
  if (chatBlocked(p)) return;
  const now = Date.now(); if (now - (p.lc || 0) < 800) return; p.lc = now;
  const o = { n: p.name, x, a: p.adm, c: (p.fx && p.fx.chatc) || undefined, pid: p.email ? pidOf(p.email) : undefined, at: now, i: p.id };
  if (mode === 'team' || mode === 'klan') {
    const tm = (p.team || '').toLowerCase();
    if (!tm) return snd(p.ws, { t: 'chatx', x: 'Takım/Klan sohbeti için girişte Takım alanına bir isim yazmalısın.' });
    const msg = JSON.stringify({ t: 'chat', ...o, k: mode === 'team' ? 't' : 'k' });
    for (let n = mode === 'team' ? p.room : 1; n <= (mode === 'team' ? p.room : NR); n++) for (const q of rooms[n].ps) if ((q.team || '').toLowerCase() === tm) snd(q.ws, msg);
    return;
  }
  const r = rooms[p.room];
  r.chat.push(o); if (r.chat.length > 40) r.chat.shift(); bc(r, { t: 'chat', ...o });
}

// ---------- katılma ----------
function guestName(r) {   // ismi olmayan misafire odadaki kişi sayısına göre rastgele numara: Diken Arena 7
  const used = new Set([...r.ps].map(q => q.name)), hi = Math.max(9, r.ps.size * 3 + 9);
  for (let i = 0; i < 40; i++) { const n = 'Diken Arena ' + (1 + Math.floor(Math.random() * hi)); if (!used.has(n)) return n; }
  return 'Diken Arena ' + (r.ps.size + 1);
}
function join(ws, m) {
  leave(ws.p); ws.p = null;
  const te = m.token && db.tok[m.token], email = te && db.acc[te] ? te : '';
  if (db.bans.some(b => (email && b.k === 'a:' + email) || b.k === 'i:' + ws.ip)) { snd(ws, { t: 'banned', x: 'Bu hesap veya IP yasaklı.' }); ws.close(); return; }
  const n = clamp(parseInt(m.room) || 1, 1, NR), r = rooms[n];
  const clean = (s, l) => String(s || '').replace(/[<>]/g, '').trim().slice(0, l);
  let wantName = clean(m.name, 14), nameTaken = false;
  if (wantName && !nameFree(wantName, email, isAK(m.key, email))) { wantName = ''; nameTaken = true; }   // başkasına ait isim
  const p = {
    id: 'p' + (++pid), ws, name: wantName || (email && db.acc[email].name) || guestName(r), team: clean(m.team, 12), skin: skinFor(m.skin, email),
    hue: rnd(0, 360) | 0, room: n, cells: [], alive: false, spec: !!m.spec, email, adm: isAK(m.key, email),
    mod: !!email && email !== ADMIN_EMAIL && db.mods.includes(email) && !isAK(m.key, email),
    goldT: false, mu: false, tx: 0, ty: 0, best: START, goldAt: 0, ejAt: 0, lc: 0, fx: fxOf(email ? db.acc[email] : null)
  };
  if (email && wantName) { const a = db.acc[email], nl = (a.names = a.names || []); if (!nl.some(x => x.toLowerCase() === p.name.toLowerCase())) { nl.unshift(p.name); if (nl.length > 12) nl.length = 12; save(); } }
  ws.p = p; syncHallSkin(p); activate(r); r.ps.add(p); if (!p.spec) spawn(p);
  if (!p.spec && p.fx.enter) bc(r, { t: 'efx', id: p.id, k: p.fx.enter, n: p.name });
  if (nameTaken) snd(ws, { t: 'chatx', x: 'Bu isim başkasına ait, farklı bir isimle girdin. İsim satın alarak kendi ismini ayırabilirsin.' });
  snd(ws, { t: 'init', id: p.id, spec: p.spec, gold: isGold(p), admin: p.adm, mod: !!p.mod, pz: r.prize || ROOM_PRIZE, chat: r.chat.slice(-20), cb: cbTxtOf(p) });
  if (r.gsz) snd(ws, { t: 'chatx', x: '⚔ GSZ-1: Gold basma yok, bot yok. Yem ve dikenle büyü, rakiplerini ye! Turu en büyük bitiren galibiyet kazanır.' });
  if (r.fun) snd(ws, { t: 'chatx', x: '🌋 Kaos Arenası! Mini oyunlar sırayla döner: Kral Tepesi, Bomba Avı, Daralan Halka. Buradaki skorlar rekora yazılmaz, rahatça eğlen!' });
}

// ---------- yönetim ----------
const findP = id => { for (let n = 1; n <= NR; n++) for (const p of rooms[n].ps) if (p.id === id) return p; return null; };
function adminData() {
  const now = Date.now(), players = [];
  for (let n = 1; n <= NR; n++) for (const p of rooms[n].ps) players.push({ id: p.id, name: p.name, email: p.email, room: n, m: Math.round(tot(p)), gold: isGold(p), mu: p.mu, fz: !!p.fz, nf: !!p.nf, adm: p.adm, spec: p.spec });
  players.sort((a, b) => b.m - a.m);
  return {
    t: 'adm', skp: skinAdminList().pend.length, sk: skinAdminList(), players, rooms: rooms.filter(r => r && r.world).length, bans: db.bans, cbans: db.cbans.filter(c => c.until > now).map(c => ({ k: c.k, l: c.l, pid: c.pid || '', left: c.until - now })), mods: db.mods.filter(e => db.acc[e]).map(e => ({ pid: pidOf(e), name: db.acc[e].name || '' })), golds: db.golds, hall: db.hall, fo: FEED_OFF,
    bn: db.botN == null ? BOTS : db.botN,
    rl: rooms.slice(1).map(r => ({ n: r.n, c: r.ps.size, nf: !!r.nf, l: Math.max(0, Math.round((r.endsAt - now) / 1000)) }))
  };
}
function modData() {   // moderatöre sınırlı görünüm: oyuncu listesi (e-postasız) + chat yasakları
  const now = Date.now(), players = [];
  for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) players.push({ id: q.id, name: q.name, email: '', room: n, m: Math.round(tot(q)), adm: !!(q.adm || q.mod || isMod(q.email)), spec: q.spec });
  players.sort((a, b) => b.m - a.m);
  return { t: 'adm', mod: true, skp: 0, sk: { pend: [], ok: [] }, players, rooms: 0, bans: [], mods: [], golds: [], hall: {}, fo: false, rl: [], cbans: db.cbans.filter(c => c.until > now).map(c => ({ k: c.k, l: c.l, pid: c.pid || '', left: c.until - now })) };
}
function setGoldMail(e, on) {
  const i = db.golds.indexOf(e); if (on && i < 0) db.golds.push(e); if (!on && i >= 0) db.golds.splice(i, 1); save();
  for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) if (q.email === e) snd(q.ws, { t: 'goldok', on: isGold(q) });
}
function setScore(f, n) {
  n = clamp(Math.round(n) || 0, 10, CAP * .9 * MAXC); const k = Math.ceil(n / (CAP * .9)), b = f.cells[0], now = Date.now();
  f.cells = []; for (let i = 0; i < k; i++) { const c = mkCell(clamp(b.x + rnd(-40, 40), 0, W), clamp(b.y + rnd(-40, 40), 0, W), n / k); c.mg = now + mergeT(n / k); f.cells.push(c); }
}
// ---------- eğlence (yönetici) ----------
const FUN_WFX = ['gold', 'fw', 'bolt', 'fire', 'neon', 'gal', 'dia'];
const pickOf = a => a[Math.floor(Math.random() * a.length)];
const funAll = r => [...r.ps, ...(r.world ? r.world.bots : [])].filter(q => q.alive && !q.adm && !q.spec && q.cells.length);
const funAnn = (r, x) => bc(r, { t: 'ann', x: String(x).slice(0, 100) });
const bigCell = q => q.cells.reduce((x, y) => x.m > y.m ? x : y);
const FUN_WHEEL = ['food', 'thorn', 'fling', 'scatter', 'swap', 'boom', 'statue', 'melt', 'lottery'];
// ---------- 🌋 Kaos Arenası (son oda): dönen mini oyun modları ----------
const FM = [
  { k: 'hill', n: '👑 Kral Tepesi', d: 100, t: 'Yeşil halkanın içinde kal, hızla büyü! Halka 30 sn\'de bir yer değiştirir.' },
  { k: 'bomb', n: '💣 Bomba Avı', d: 90, t: 'Bombayı taşıyana dokun, bombayı ona geçir! 15 sn sonra patlar.' },
  { k: 'ring', n: '☠ Daralan Halka', d: 100, t: 'Halka daralıyor! Dışarıda 6 sn kalan elenir.' }
];
function funMode(r, now) {
  const w = r.world, f = r.fm || (r.fm = { i: -1, cur: null, until: now + 12000, brk: true });
  const pl = [...r.ps, ...w.bots].filter(q => q.alive && !q.spec && q.cells.length);
  const ctr = q => { let x = 0, y = 0, m = 0; for (const c of q.cells) { x += c.x * c.m; y += c.y * c.m; m += c.m; } return [x / m, y / m]; };
  if (now >= f.until) {
    if (!f.brk) {   // mod bitti: en büyük duyurulur, kısa mola
      const top = pl.length ? pl.reduce((x, y) => tot(x) > tot(y) ? x : y) : null;
      funAnn(r, '🏁 ' + f.cur.n + ' bitti!' + (top ? ' En büyük: ' + top.name : ''));
      for (const q of pl) { q.zt = 0; }
      f.brk = true; f.cur = null; f.bh = null; f.until = now + 10000;
    } else {   // sıradaki mod başlar
      f.i = (f.i + 1) % FM.length; f.cur = FM[f.i]; f.brk = false; f.start = now; f.until = now + f.cur.d * 1000; f.bh = null; f.bn = now + 2000;
      f.zx = rnd(2500, W - 2500); f.zy = rnd(2500, W - 2500);
      if (f.cur.k === 'hill') { f.zr = 900; f.mv = now + 30000; }
      if (f.cur.k === 'ring') { f.zr = 7500; }
      funAnn(r, f.cur.n + ' başladı! ' + f.cur.t);
    }
  }
  const left = Math.max(0, Math.round((f.until - now) / 1000));
  if (f.brk) { r.zn = { brk: 1, l: left, nx: FM[(f.i + 1) % FM.length].n }; return; }
  const k = f.cur.k, zn = r.zn = { k, n: f.cur.n, l: left };
  if (k === 'hill') {
    if (now >= f.mv) { f.zx = rnd(1500, W - 1500); f.zy = rnd(1500, W - 1500); f.mv = now + 30000; funAnn(r, '👑 Tepe yer değiştirdi!'); }
    for (const q of pl) for (const c of q.cells) if (hy(c.x - f.zx, c.y - f.zy) < f.zr) c.m = Math.min(CAP, c.m * 1.0006);
    zn.x = f.zx; zn.y = f.zy; zn.r = f.zr; zn.c = '#3dff5a';
  } else if (k === 'ring') {
    const e = Math.min(1, (now - f.start) / (f.cur.d * 1000));
    f.zr = 7500 + (700 - 7500) * e;
    for (const q of pl) {
      const [cx, cy] = ctr(q), out = hy(cx - f.zx, cy - f.zy) > f.zr;
      if (out) {
        q.zt = (q.zt || 0) + DT; for (const c of q.cells) c.m = Math.max(START, c.m * .997);
        if (q.isBot) { q.tx = f.zx; q.ty = f.zy; }
        if (q.zt >= 6) { q.zt = 0; funAnn(r, '☠ ' + q.name + ' halkada elendi!'); die(q); }
      } else q.zt = Math.max(0, (q.zt || 0) - DT * 3);
    }
    zn.x = f.zx; zn.y = f.zy; zn.r = Math.round(f.zr); zn.c = '#ff4040'; zn.o = 1;   // o: halkanın DIŞI tehlikeli
  } else if (k === 'bomb') {
    if ((!f.bh || !f.bh.alive) && pl.length >= 2 && now >= f.bn) {
      f.bh = pickOf(pl); f.bt = now + 15000; f.bp = now; funAnn(r, '💣 ' + f.bh.name + ' bombayı aldı! 15 sn içinde birine dokunup geçir!');
    }
    if (f.bh && f.bh.alive) {
      const h = f.bh;
      for (const q of pl) {
        if (q === h || now - f.bp < 1200) continue;
        if (h.cells.some(a => q.cells.some(b => hy(a.x - b.x, a.y - b.y) < R(a.m) + R(b.m) * .8))) { f.bh = q; f.bp = now; funAnn(r, '💣 Bomba ' + h.name + ' → ' + q.name + '!'); break; }
      }
      if (now >= f.bt) {
        const hh = f.bh; explode(hh, bigCell(hh), now); for (const c of hh.cells) c.m = Math.max(START, c.m * .6);
        funAnn(r, '💥 ' + hh.name + ' bombayla patladı!'); f.bh = null; f.bn = now + 3000;
      } else { zn.b = f.bh.id; zn.bn = f.bh.name; zn.bl = Math.max(0, Math.round((f.bt - now) / 1000)); }
    }
  }
}
function fun(p, a) {
  const n = clamp(parseInt(a.room) || p.room, 1, NR), r = rooms[n], w = r.world, now = Date.now();
  if (!w) return 'FFA-' + n + ' şu an boş.';
  const ps = funAll(r), hum = ps.filter(q => !q.isBot), par = a.n;
  switch (a.k) {
    case 'food': {
      if (!ps.length) { for (let i = 0; i < 300; i++) w.food.push(mkFood()); }
      else for (const q of ps) { const c = bigCell(q); for (let i = 0; i < 40; i++) w.food.push({ x: clamp(c.x + rnd(-700, 700), 20, W - 20), y: clamp(c.y + rnd(-700, 700), 20, W - 20), h: rnd(0, 360) | 0 }); }
      funAnn(r, '🍕 YEM YAĞMURU! Herkes doysun!'); return 'FFA-' + n + ': yem yağmuru.';
    }
    case 'thorn': {
      for (let i = 0; i < 14; i++) w.thorn.push(mkThorn());
      funAnn(r, '🌵 DİKEN YAĞMURU! Dikkat edin!'); return 'FFA-' + n + ': +14 diken.';
    }
    case 'fling': {
      for (const q of ps) { const an = rnd(0, 6.283); for (const c of q.cells) { c.vx = Math.cos(an) * 1800; c.vy = Math.sin(an) * 1800; } }
      funAnn(r, '🚀 FIRLATMA! Herkes bir yöne uçtu!'); return ps.length + ' oyuncu fırlatıldı.';
    }
    case 'scatter': {
      for (const q of ps) { const bx = rnd(300, W - 300), by = rnd(300, W - 300); for (const c of q.cells) { c.x = clamp(bx + rnd(-40, 40), 0, W); c.y = clamp(by + rnd(-40, 40), 0, W); } q.tx = bx; q.ty = by; }
      funAnn(r, '🌀 IŞINLANMA! Herkes rastgele bir yere düştü!'); return ps.length + ' oyuncu ışınlandı.';
    }
    case 'swap': {
      if (ps.length < 2) return 'Takas için en az 2 oyuncu lazım.';
      const i = Math.floor(Math.random() * ps.length); let j = Math.floor(Math.random() * (ps.length - 1)); if (j >= i) j++;
      const A = ps[i], B = ps[j], ta = tot(A), tb = tot(B); setScore(A, tb); setScore(B, ta);
      funAnn(r, '🔁 ' + A.name + ' ↔ ' + B.name + ' skorlarını takas etti!'); return A.name + ' ↔ ' + B.name;
    }
    case 'lottery': {
      if (!hum.length) return 'Piyango için odada oyuncu yok.';
      const q = pickOf(hum), v = clamp(parseInt(par) || 100000, 1000, 1e6); bigCell(q).m += v;
      funAnn(r, '🎰 PİYANGO! ' + q.name + ' +' + v.toLocaleString('tr-TR') + ' kazandı!'); return 'Piyango: ' + q.name;
    }
    case 'statue': {
      const secs = clamp(parseInt(par) || 6, 3, 15), fr = ps.filter(q => !q.fz);
      for (const q of fr) q.fz = true;
      funAnn(r, '🗿 HEYKEL OYUNU! ' + secs + ' sn kıpırdama!');
      setTimeout(() => { for (const q of fr) q.fz = false; funAnn(r, '🏃 Hareket serbest!'); }, secs * 1000);
      return fr.length + ' oyuncu ' + secs + ' sn donduruldu.';
    }
    case 'boom': {
      for (const q of ps) explode(q, bigCell(q), now);
      funAnn(r, '💥 BÜYÜK PATLAMA! Herkes parçalandı!'); return ps.length + ' oyuncu patladı.';
    }
    case 'melt': {
      for (const q of ps) for (const c of q.cells) c.m = Math.max(START, c.m * .5);
      funAnn(r, '🫠 ERİME! Herkes yarıya indi!'); return 'Herkes yarıya indi.';
    }
    case 'gift': {
      const v = clamp(parseInt(par) || 5000, 100, 1e5); for (const q of ps) bigCell(q).m += v;
      funAnn(r, '🎁 HEDİYE! Herkese +' + v.toLocaleString('tr-TR') + ' skor!'); return ps.length + ' oyuncuya hediye.';
    }
    case 'diarain': {
      const v = clamp(parseInt(par) || 50, 1, 1000); let c = 0;
      for (const q of hum) if (q.email && db.acc[q.email]) { db.acc[q.email].dia = (db.acc[q.email].dia || 0) + v; c++; }
      if (c) save(); funAnn(r, '💎 ELMAS YAĞMURU! Giriş yapanlara +' + v + ' elmas!'); return c + ' hesaba +' + v + ' elmas.';
    }
    case 'king': {
      if (!ps.length) return 'Odada oyuncu yok.';
      const top = ps.reduce((x, y) => tot(x) > tot(y) ? x : y);
      funAnn(r, '👑 KRAL: ' + top.name + ' (' + Math.round(tot(top)).toLocaleString('tr-TR') + ') — AVLAYIN!'); return 'Kral: ' + top.name;
    }
    case 'roulette': {
      if (!hum.length) return 'Rulet için odada oyuncu yok.';
      const q = pickOf(hum); funAnn(r, '🎯 RULET: ' + q.name + ' seçildi... 3 sn!');
      setTimeout(() => { if (q.alive) { die(q); funAnn(r, '💀 ' + q.name + ' elendi!'); } else funAnn(r, '😮 ' + q.name + ' kaçtı!'); }, 3000);
      return 'Rulet: ' + q.name;
    }
    case 'fx': {
      const k = FUN_WFX.includes(par) ? par : pickOf(FUN_WFX), top = ps.length ? Math.round(tot(ps.reduce((x, y) => tot(x) > tot(y) ? x : y))) : 0;
      bc(r, { t: 'wfx', k, n: '🎆 Gösteri Zamanı', s: top, r: n }); return 'Efekt: ' + k;
    }
    case 'coin': funAnn(r, '🪙 ' + pickOf(['YAZI', 'TURA']) + '!'); return '';
    case 'dice': funAnn(r, '🎲 Zar: ' + (1 + Math.floor(Math.random() * 6)) + '!'); return '';
    case 'wheel': {
      const k = pickOf(FUN_WHEEL); funAnn(r, '🎡 ÇILGIN ÇARK: ' + k.toUpperCase() + '!');
      return 'Çark: ' + k + ' — ' + fun(p, { room: n, k });
    }
  }
  return '';
}
const fmtS = n => n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'K' : String(n);
function admin(p, a) {
  const f = a.id ? findP(a.id) : null, now = Date.now(), rn = clamp(parseInt(a.room) || 1, 1, NR);
  const tgt = f && !f.adm; let msg = '';
  switch (a.a) {
    case 'grow': if (tgt && f.alive) { const c = f.cells.reduce((x, y) => x.m > y.m ? x : y); c.m += clamp(+a.n || 0, 0, 1e6); } break;
    case 'setscore': if (tgt && f.alive) setScore(f, +a.n); break;
    case 'gold':
      if (a.email) { const e = String(a.email).trim().toLowerCase(); if (e) setGoldMail(e, !!a.on); }
      else if (tgt) { if (f.email) setGoldMail(f.email, !!a.on); else { f.goldT = !!a.on; snd(f.ws, { t: 'goldok', on: isGold(f) }); } }
      break;
    case 'mute': if (tgt) f.mu = !f.mu; break;
    case 'freeze': if (tgt) { f.fz = !f.fz; snd(f.ws, { t: 'ann', x: f.fz ? 'Yönetici seni dondurdu.' : 'Dondurma kaldırıldı.' }); } break;
    case 'nofeed': if (tgt) { f.nf = !f.nf; snd(f.ws, { t: 'ann', x: f.nf ? 'Yönetici yem atmanı kapattı.' : 'Yem atma tekrar açıldı.' }); } break;
    case 'feedall': FEED_OFF = !FEED_OFF; for (let n = 1; n <= NR; n++) bc(rooms[n], { t: 'ann', x: FEED_OFF ? 'Yem atma tüm odalarda kapatıldı.' : 'Yem atma açıldı.' }); break;
    case 'feedroom': rooms[rn].nf = !rooms[rn].nf; bc(rooms[rn], { t: 'ann', x: rooms[rn].nf ? 'Bu odada yem atma kapatıldı.' : 'Bu odada yem atma açıldı.' }); break;
    case 'kill': if (tgt) die(f); break;
    case 'kick': if (tgt) { snd(f.ws, { t: 'kick', x: 'Yönetici seni odadan attı.' }); evict(f); } break;
    case 'ban':
      if (tgt) {
        const byAcc = a.how === 'acc' && f.email, k = byAcc ? 'a:' + f.email : 'i:' + f.ws.ip;
        if (!db.bans.some(b => b.k === k)) db.bans.push({ k, l: byAcc ? f.email : f.name + ' (IP)', at: now }); save();
        snd(f.ws, { t: 'banned', x: 'Yönetici seni banladı.' }); const ws = f.ws; evict(f); ws.close();
      } break;
    case 'unban': db.bans = db.bans.filter(b => b.k !== a.k); save(); break;
    case 'announce': { const s = JSON.stringify({ t: 'ann', x: String(a.x || '').slice(0, 100) }); for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) snd(q.ws, s); } break;
    case 'clrchat': { const r = rooms[p.room]; r.chat.length = 0; bc(r, { t: 'chatclr' }); } break;
    case 'hset': {
      const k = a.kind === 'top' ? 'top' : 'win', name = String(a.name || '').replace(/[<>]/g, '').trim().slice(0, 20);
      if (name) {
        const sc = Math.max(0, parseInt(a.score) || 0), prev = hall(rn)[k] || {}, ln = name.toLowerCase();
        let em = prev.email && String(prev.name || '').toLowerCase() === ln ? prev.email : '';   // aynı isim düzenleniyorsa hesap bağlantısı korunur
        if (!em) { const o = nameOwner(name); if (o && db.acc[o]) em = o; }
        hall(rn)[k] = { name, score: sc, skin: em && prev.email === em ? prev.skin || '' : '', email: em, ...(prev.rskin && prev.email === em ? { rskin: prev.rskin } : {}) };
        if (k === 'top') {   // hesabın rekor kaydı da aynı skora çekilir (profil sayfası eski rekoru göstermesin)
          for (const e in db.acc) if (db.acc[e].recs && db.acc[e].recs[rn] && e !== em) delete db.acc[e].recs[rn];
          if (em && sc > 0) { const ac = db.acc[em]; ac.recs = ac.recs || {}; ac.recs[rn] = { score: sc, name, at: (ac.recs[rn] && ac.recs[rn].at) || Date.now() }; }
        }
        save();
      }
    } break;
    case 'recgive': {   // olmayan (ya da mevcut) oda rekorunu profil koduyla bir oyuncuya ver: Onur Tablosu + oyuncunun sayfası
      const e = emailByPid(String(a.pid || '').trim().replace(/^#/, '')), ac = e && db.acc[e];
      if (!ac) { msg = 'Bu profil koduyla oyuncu bulunamadı.'; break; }
      const lo = Math.round(+a.score), hi = a.score2 === '' || a.score2 == null ? lo : Math.round(+a.score2);
      if (!(lo >= 1 && lo <= 1e9 && hi >= lo && hi <= 1e9)) { msg = 'Skor geçersiz (en yüksek, en düşükten küçük olamaz).'; break; }
      const sc = lo + Math.floor(Math.random() * (hi - lo + 1)), nm = ac.name || e.split('@')[0];
      for (const k in db.acc) if (db.acc[k].recs && db.acc[k].recs[rn]) delete db.acc[k].recs[rn];
      hall(rn).top = { name: nm, score: sc, skin: '', email: e };
      ac.recs = ac.recs || {}; ac.recs[rn] = { score: sc, name: nm, at: Date.now() };
      delete RM()[rn]; db.modlog.unshift({ at: now, by: 'Yönetici', act: 'rekor verildi FFA-' + rn + ' · ' + sc.toLocaleString('tr-TR'), tg: nm + ' (' + pidOf(e) + ')' }); db.modlog.length = Math.min(db.modlog.length, 200); save();
      msg = 'FFA-' + rn + ' rekoru ' + nm + ' (#' + pidOf(e) + ') hesabına verildi: ' + sc.toLocaleString('tr-TR');
    } break;
    case 'hdel': { const h = db.hall[rn]; if (h) { if (a.kind === 'top' && h.top && h.top.email && db.acc[h.top.email] && db.acc[h.top.email].recs) delete db.acc[h.top.email].recs[rn]; delete h[a.kind === 'top' ? 'top' : 'win']; if (!h.win && !h.top) delete db.hall[rn]; save(); } } break;
    case 'hclr': db.hall = {}; for (const e in db.acc) delete db.acc[e].recs; save(); break;
    // oda süreleri
    case 'rreset': rooms[rn].endsAt = now + ROUND; break;
    case 'radd': rooms[rn].endsAt = Math.max(now + 3000, rooms[rn].endsAt + clamp(+a.min || 0, -60, 600) * 60000); break;
    case 'rend': { const r = rooms[rn]; if (r.world) endRound(r); else r.endsAt = now + ROUND; } break;
    case 'dia': {
      const e = String(a.email || '').trim().toLowerCase(), ac = db.acc[e];
      if (!ac) msg = 'Bu e-posta ile hesap bulunamadı.';
      else { ac.dia = Math.max(0, (ac.dia || 0) + clamp(parseInt(a.n) || 0, -1e6, 1e6)); save(); msg = 'Elmas · ' + e + ' yeni bakiye: ' + ac.dia; }
    } break;
    case 'skinok': { const k = db.skins[a.id]; if (k && k.status === 'pending') { k.status = 'ok'; save(); msg = 'Skin onaylandı.'; } } break;
    case 'skinno': { const k = db.skins[a.id]; if (k && k.status !== 'no') { k.status = 'no'; skinFile(k); save(); msg = 'Skin reddedildi/kaldırıldı.'; } } break;
    case 'goldamt': { const e = String(a.email || '').trim().toLowerCase(), ac = db.acc[e]; if (!ac) msg = 'Bu e-posta ile hesap bulunamadı.'; else { goldBal(e); ac.gold = Math.max(0, ac.gold + clamp(Math.round(+a.n) || 0, -1e12, 1e12)); save(); msg = 'Gold · ' + e + ' yeni bakiye: ' + Math.round(ac.gold).toLocaleString('tr-TR'); } } break;
    case 'winadd': {   // galibiyet ekle: oyuncuya (seçili/e-posta) belirli skor aralığında N galibiyet
      const e = a.pid ? (emailByPid(String(a.pid).trim().replace(/^#/, '')) || '') : String((f && f.email) || ''), ac = db.acc[e];
      if (!ac) { msg = a.pid ? 'Bu profil koduyla oyuncu bulunamadı.' : 'Bu oyuncu misafir; galibiyet eklenmez.'; break; }
      const lo = Math.round(+a.lo), cnt = clamp(Math.round(+a.n) || 100, 1, 100000); let hi = Math.round(+a.hi || +a.lo);
      hi = Math.min(hi, 5499999);   // 5.500.000 ve üstü asla verilmez
      if (!(lo >= 1 && hi >= lo)) { msg = 'Skor aralığı geçersiz.'; break; }
      ac.wins = ac.wins || []; const have = new Set(ac.wins.map(w => w.at));
      for (let i = 0; i < cnt; i++) { let at = now - i * 60000; while (have.has(at)) at--; have.add(at); ac.wins.push({ room: 1 + Math.floor(Math.random() * NR), score: lo + Math.floor(Math.random() * (hi - lo + 1)), at }); }
      ac.wins.sort((x, y) => y.at - x.at); save();
      msg = '+' + cnt + ' galibiyet · ' + (ac.name || e) + ' (' + fmtS(lo) + (hi > lo ? '–' + fmtS(hi) : '') + ') · toplam ' + ac.wins.length;
    } break;
    case 'winreset': {   // profil koduyla oyuncunun tüm galibiyetlerini sıfırla
      const e = a.pid ? (emailByPid(String(a.pid).trim().replace(/^#/, '')) || '') : String((f && f.email) || ''), ac = db.acc[e];
      if (!ac) { msg = 'Bu profil koduyla oyuncu bulunamadı.'; break; }
      const old = (ac.wins || []).length; ac.wins = []; save();
      msg = 'Galibiyetler sıfırlandı · ' + (ac.name || e) + ' (' + old + ' silindi)';
    } break;
    case 'cban': {   // chat yasağı (varsayılan 3 gün = 72 saat)
      let e = '', ip = '', nm = '';
      if (a.pid) { e = emailByPid(String(a.pid).trim().replace(/^#/, '')) || ''; if (!e) { msg = 'Bu profil koduyla oyuncu bulunamadı.'; break; } nm = db.acc[e].name || e; }
      else if (tgt) { if (!p.adm && (f.mod || isMod(f.email))) { msg = 'Moderatöre/yetkiliye chat yasağı atamazsın.'; break; } e = f.email || ''; ip = f.ws.ip; nm = f.name; }
      else { msg = 'Oyuncu seçilmedi.'; break; }
      if (e === ADMIN_EMAIL) { msg = 'Yöneticiye chat yasağı atılamaz.'; break; }
      const hours = clamp(+a.hours || 72, 1, 24 * 365), until = now + hours * 3600e3, k = e ? 'a:' + e : 'i:' + ip, reason = String(a.reason || '').replace(/[<>]/g, '').trim().slice(0, 80);
      db.cbans = db.cbans.filter(c => c.k !== k);
      db.cbans.push({ k, l: nm || 'Misafir', pid: e ? pidOf(e) : '', until, at: now, by: p.adm ? 'Yönetici' : 'Mod · ' + p.name, reason }); save();
      for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) if (e ? q.email === e : (q.ws.ip === ip && !q.email)) { snd(q.ws, { t: 'chatx', x: banTxt(until - now) + (reason ? ' (' + reason + ')' : '') }); snd(q.ws, { t: 'cbs', x: banTxt(until - now) }); }
      msg = 'Chat yasağı: ' + nm + ' · ' + (hours >= 24 ? Math.round(hours / 24 * 10) / 10 + ' gün' : hours + ' sa');
    } break;
    case 'cunban': {
      const c = db.cbans.find(y => y.k === a.k); db.cbans = db.cbans.filter(y => y.k !== a.k); save();
      if (c && c.k.startsWith('a:')) for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) if (q.email === c.k.slice(2)) snd(q.ws, { t: 'cbs', x: '' });
      msg = 'Chat yasağı kaldırıldı.';
    } break;
    case 'addmod': case 'delmod': {   // profil koduyla moderatör ekle / çıkar (mod sadece chat yasağı atabilir)
      const e = emailByPid(String(a.pid || '').trim().replace(/^#/, ''));
      if (!e) { msg = 'Bu profil koduyla oyuncu bulunamadı.'; break; }
      if (e === ADMIN_EMAIL) { msg = 'Bu hesap zaten yönetici.'; break; }
      const nm = (db.acc[e].name || '') + ' (' + pidOf(e) + ')';
      if (a.a === 'addmod') { if (!db.mods.includes(e)) db.mods.push(e); msg = 'Moderatör eklendi: ' + nm; }
      else { db.mods = db.mods.filter(y => y !== e); msg = 'Moderatörlük kaldırıldı: ' + nm; }
      db.modlog.unshift({ at: now, by: 'Yönetici', act: a.a === 'addmod' ? 'moderatör eklendi' : 'moderatör çıkarıldı', tg: nm }); db.modlog.length = Math.min(db.modlog.length, 200); save();
    } break;
    case 'setpid': {   // profil kodunu değiştir: eski kod boşa çıkar, başkasına verilebilir
      const e = emailByPid(String(a.pid || '').trim().replace(/^#/, '')), np = String(a.newpid || '').trim().replace(/^#/, '');
      if (!e) { msg = 'Bu profil koduyla oyuncu bulunamadı.'; break; }
      if (e === ADMIN_EMAIL) { msg = 'Yöneticinin kodu her zaman 1 olarak kalır.'; break; }
      if (!/^[1-9]\d{0,3}$/.test(np) || +np > 5000) { msg = 'Yeni kod 1 ile 5000 arasında bir sayı olmalı.'; break; }
      if (np === '1') { msg = '1 numaralı kod yöneticiye ayrılmış.'; break; }
      if (pidTaken(np, e)) { msg = np + ' kodu başka bir oyuncuda.'; break; }
      const ac = db.acc[e], old = pidOf(e); ac.pid = np; if (ac.opid === np) delete ac.opid;
      db.modlog.unshift({ at: now, by: 'Yönetici', act: 'profil kodu değişti ' + old + ' → ' + np, tg: ac.name || '' }); db.modlog.length = Math.min(db.modlog.length, 200); save();
      msg = 'Kod değişti: ' + (ac.name || '') + ' ' + old + ' → ' + np + ' (' + old + ' artık boşta)';
    } break;
    case 'fun': msg = fun(p, a) || ''; break;
    case 'pfling': if (tgt && f.alive) { const an = rnd(0, 6.283); for (const c of f.cells) { c.vx = Math.cos(an) * 2200; c.vy = Math.sin(an) * 2200; } } break;
    case 'ptp': if (tgt && f.alive) { const bx = rnd(300, W - 300), by = rnd(300, W - 300); for (const c of f.cells) { c.x = clamp(bx + rnd(-40, 40), 0, W); c.y = clamp(by + rnd(-40, 40), 0, W); } f.tx = bx; f.ty = by; } break;
    case 'pboom': if (tgt && f.alive) explode(f, bigCell(f), now); break;
    case 'botn': if (p.adm) { db.botN = clamp(parseInt(a.n) || 0, 0, 10); save(); msg = db.botN ? 'Bot sayısı: tek FFA ' + db.botN + ', çift FFA ' + Math.max(0, db.botN - 1) : 'Botlar kapatıldı.'; } break;
    case 'rall': for (let n = 1; n <= NR; n++) rooms[n].endsAt = nextEnd(n, now + 1000); break;   // tüm odaları kademeli sıraya al
  }
  snd(p.ws, { ...(p.adm ? adminData() : modData()), msg });
}

// ---------- mesajlar ----------
function onMsg(ws, m) {
  if (m.t === 'ping') return snd(ws, { t: 'pong', a: m.a });
  if (m.t === 'join') return join(ws, m);
  const p = ws.p; if (!p) return;
  switch (m.t) {
    case 'follow': if (p.spec) p.fo = String(m.id || '').slice(0, 24); break;   // izleyici: takip edilecek oyuncu (boş = lider)
    case 'in': if (m.vw > 0 && m.vh > 0) { p.vw = Math.min(W, Math.max(600, +m.vw || 0)); p.vh = Math.min(W, Math.max(600, +m.vh || 0)); }   // istemcinin gerçek görüş alanı: sadece ekrandaki şeyler gönderilir (kasmayı azaltır)
      if (p.alive) { p.tx = clamp(+m.x || 0, 0, W); p.ty = clamp(+m.y || 0, 0, W); } break;
    case 'split': if (p.alive) split(p, typeof m.x === 'number' ? m.x : undefined, typeof m.y === 'number' ? m.y : undefined); break;
    case 'ej': if (p.alive && m.on) eject(p); break;
    case 'gold': if (p.alive && isGold(p)) p.goldAt = m.on ? Date.now() : 0; break;   // parmak çekilince anında durur   // basılı tutma sinyali 350ms içinde yenilenmezse büyüme durur
    case 'prof': {   // oyundayken isim/skin değiştir
      const now = Date.now(); if (now - (p.pfAt || 0) < 1000) break; p.pfAt = now;
      const nm = String(m.name || '').replace(/[<>]/g, '').trim().slice(0, 14);
      if (nm && nameFree(nm, p.email, p.adm)) p.name = nm; else if (nm) snd(p.ws, { t: 'chatx', x: 'Bu isim başkasına ait.' });
      p.skin = skinFor(m.skin, p.email); syncHallSkin(p);
      break;
    }
    case 'chat': chat(p, m.x, m.m); break;
    case 'shout': shout(p, m.x); break;
    case 'team': { const t = String(m.team || '').replace(/[<>]/g, '').trim().slice(0, 12); p.team = t; snd(p.ws, { t: 'chatx', x: t ? 'Takımın: ' + t + ' (aynı adı yazan arkadaşların Takım sohbetinde seni görür)' : 'Takımdan çıktın.' }); } break;
    case 'adm': if (p.adm) admin(p, m); else if (p.mod && ['list', 'cban', 'cunban'].includes(m.a)) { if (m.a === 'cban') { delete m.email; delete m.pid; m.hours = Math.min(+m.hours || 72, 72); } admin(p, m); } break;
  }
}

// ---------- DİKEN PAZARI ----------
const COL = [['Mavi', '#4a8cff'], ['Kırmızı', '#ff4a3d'], ['Mor', '#a75cff'], ['Yeşil', '#3dff5a'], ['Turuncu', '#ff9b2e'], ['Sarı', '#ffe94a'], ['Turkuaz', '#2fe6c8'], ['Pembe', '#ff5fa8'], ['Beyaz', '#ffffff']];
const FONTS = [['Pacifico', "'Pacifico',cursive"], ['Orbitron', "'Orbitron',sans-serif"], ['Lobster', "'Lobster',cursive"], ['Bangers', "'Bangers',cursive"], ['Cinzel', "'Cinzel',serif"], ['Russo One', "'Russo One',sans-serif"], ['Permanent Marker', "'Permanent Marker',cursive"], ['VT323', "'VT323',monospace"]];
const HATS = [['Altın Taç', '👑'], ['Silindir Şapka', '🎩'], ['Mezuniyet Şapkası', '🎓'], ['Noel Şapkası', '🎅'], ['Kasket', '🧢'], ['Hasır Şapka', '👒'], ['Kovboy Şapkası', '🤠'], ['Güvenlik Kaskı', '⛑️'], ['Asker Kaskı', '🪖'], ['Elmas', '💎']];
const CATS = [['win', 'Galibiyet Efekti'], ['enter', 'Odaya Giriş'], ['chatc', 'Chat Rengi'], ['lbc', 'Sağ Üst Rengi'], ['lbf', 'Sağ Üst Fontu'], ['ring', 'Hücre Çerçevesi'], ['hat', 'Şapkalar']];
const CAT = [];
const addItem = (cat, i, name, desc, v, p, ch) => CAT.push({ id: cat + i, cat, name, desc, v, p, ch: ch ? 1 : undefined });   // ch: yalnız kasadan çıkar, satılmaz
COL.forEach((c, i) => addItem('chatc', i, 'Chat ' + c[0] + ' Neon', 'Chat içinde ' + c[0].toLowerCase() + ' renk.', c[1], [250, 500, 1000]));
COL.forEach((c, i) => addItem('lbc', i, 'Sağ Üst ' + c[0] + ' Neon', 'Sağ üst sıralamada adın ' + c[0].toLowerCase() + ' görünür.', c[1], [250, 500, 1000]));
FONTS.forEach((f, i) => addItem('lbf', i, 'Sağ Üst ' + f[0], 'Sağ üst sıralamada adın bu yazı tipinde görünür.', f[1], [250, 500, 2000]));
COL.slice(0, 8).concat([['Altın', '#ffd23f']]).forEach((c, i) => addItem('ring', i, c[0] + ' Çerçeve', 'Hücrenin çevresinde ' + c[0].toLowerCase() + ' çerçeve.', c[1], [500, 1000, 2500]));
addItem('ring', 99, 'Gökkuşağı Çerçeve', 'Renk değiştiren çerçeve.', 'rainbow', [750, 1500, 3500]);
HATS.forEach((h, i) => addItem('hat', i, h[0], 'Hücrenin üstünde ' + h[1] + ' görünür.', h[1], [500, 1000, 2500]));
[['Altın Taç', 'gold', 'Ekrana altın taç iner, altın konfeti yağar. Üst yazı parlayan altın harflerle gelir.'], ['Havai Fişek', 'fw', 'Ekranın her yerinde havai fişekler patlar. Üst yazı renk değiştirerek gelir.'], ['Şimşek', 'bolt', 'Şimşekler çakar, ekran bir an aydınlanır. Üst yazı elektrik mavisi titreyerek gelir.'], ['Cehennem Ateşi', 'fire', 'Alttan alevler ve kıvılcımlar yükselir. Üst yazı ateş gibi yanarak gelir.'], ['Neon Gece', 'neon', 'Neon ışıklar ekranı sarar. Üst yazı neon pembe-mor parlar.'], ['Galaksi', 'gal', 'Yıldızlar kayar, ekran uzaya döner. Üst yazı mor-mavi parlar.'], ['Elmas Yağmuru', 'dia', 'Ekrana elmaslar yağar. Üst yazı buz mavisi parlar.']]
  .forEach((x, i) => addItem('win', i, x[0], x[2], x[1], [750, 1500, 3500]));
[['Halkalı Giriş', 'ring:#5b8cff', 'Odaya girince renkli halkalar açılır.'], ['Havai Fişek Giriş', 'burst:rainbow', 'Odaya girince havai fişek patlar.'], ['Patlamalı Giriş', 'blast:#ff9b2e', 'Odaya girince kısa bir patlama efekti.'], ['Şimşek Giriş', 'emoji:⚡', 'Odaya girince şimşek çakar.'], ['Portal Giriş', 'ring:#a75cff', 'Odaya portal halkasıyla giriş.'], ['Kuyruklu Yıldız', 'emoji:☄️', 'Odaya kuyruklu yıldız iziyle giriş.'], ['Kalpli Giriş', 'emoji:💖', 'Odaya girince kalpler yükselir.'], ['Duman Halkası', 'ring:#aab2c5', 'Odaya duman halkasıyla giriş.']]
  .forEach((x, i) => addItem('enter', i, x[0], x[2], x[1], [500, 1000, 2500]));
[['Neon Taç', 'crown', 'Hücrenin içinde dönen gökkuşağı neon halka, isminin iki yanında altın taçlar.', [1000, 2000, 5000]], ['Siber Plaka', 'cyber', 'İsminin arkasında oklu neon plaka, altta akan hız çizgileri.', [500, 1000, 2500]], ['Kalp Ritmi', 'heart', 'Hücrenin içinde nabız gibi atan neon kalp, isminin yanında küçük kalpler.', [500, 1000, 2500]], ['Zafer Defnesi', 'laurel', 'Altın defne dalları, isminin arkasında altın plaka ve parlayan yıldız.', [750, 1500, 3500]], ['Ejder Alevi', 'flame', 'Hücrenin kenarında yanan mor-turuncu alev halkası, isminin yanında alevler.', [750, 1500, 3500]], ['Melek Kanatları', 'wings', 'Mavi-pembe neon halka parçaları, isminin yanında çırpan neon kanatlar.', [500, 1000, 2500]], ['Buz Tacı', 'ice', 'Hücrenin kenarında buz kristalleri ve kırağı, isminin yanında kar taneleri.', [1000, 2000, 5000]], ['Kara Delik', 'hole', 'Hücrenin kenarında dönen ateşli girdap ve kararan olay ufku.', [1000, 2000, 5000]]]
  .forEach((x, i) => addItem('ring', 100 + i, x[0], x[2], x[1], x[3] || [500, 1000, 2500]));
const ITEM = Object.fromEntries(CAT.map(i => [i.id, i]));
const PLAN = { '7': [0, 7 * 864e5], '30': [1, 30 * 864e5], 'U': [2, 0] };
const accOf = t => { const e = db.tok[t]; return e && db.acc[e] ? { e, a: db.acc[e] } : null; };
function inv(a) {
  a.inv = (a.inv || []).filter(x => !x.exp || x.exp > Date.now()); a.eq = a.eq || {};
  for (const k of Object.keys(a.eq)) if (!a.inv.some(x => x.id === a.eq[k])) delete a.eq[k];
  return a;
}
const isAK = (k, e) => !!ADMIN_KEY && k === ADMIN_KEY && !!e && e === ADMIN_EMAIL;   // yönetici: hem anahtar hem admin hesabıyla giriş şart
const shopState = (a, adm) => { inv(a); return { dia: adm ? ADMIN_DIA : (a.dia || 0), inv: a.inv, eq: a.eq }; };
function fxOf(a) { const f = {}; if (!a) return f; inv(a); for (const k in a.eq) { const it = ITEM[a.eq[k]]; if (it) f[k] = it.v; } return f; }
function buy(a, id, pl, adm) {
  const it = ITEM[id], pp = PLAN[pl]; if (!it || !pp) return { err: 'Ürün bulunamadı.' };
  inv(a); const price = it.p[pp[0]];
  if (!adm && (a.dia || 0) < price) return { err: 'Yeterli elmasın yok.' };
  const cur = a.inv.find(x => x.id === id);
  if (cur && !cur.exp) return { err: 'Bu ürüne zaten sınırsız sahipsin.' };
  if (!adm) a.dia -= price;   // yönetici için pazar bedava
  if (!cur) a.inv.push({ id, exp: pl === 'U' ? 0 : Date.now() + pp[1] }); else cur.exp = pl === 'U' ? 0 : cur.exp + pp[1];
  save(); return { ok: 1, ...shopState(a, adm) };
}
function equip(e, a, slot, id, adm) {
  inv(a);
  if (id) { const it = ITEM[id]; if (!it || it.cat !== slot || !a.inv.some(x => x.id === id)) return { err: 'Bu ürüne sahip değilsin.' }; a.eq[slot] = id; }
  else delete a.eq[slot];
  save(); const f = fxOf(a);
  for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) if (q.email === e) q.fx = f;
  return { ok: 1, ...shopState(a, adm) };
}

// ---------- HTTP ----------
const readBody = (req, lim = 5000) => new Promise(res => { let s = ''; req.on('data', d => { s += d; if (s.length > lim) req.destroy(); }); req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch { res({}); } }); req.on('error', () => res({})); });
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const J = (o, c = 200) => { res.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (p === '/healthz') return res.end('ok');
  if (p === '/' || p === '/index.html') return fs.readFile(path.join(__dirname, 'index.html'), (e, d) => { if (e) { res.writeHead(500); return res.end('index.html yok'); } res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d); });
  const PG = { '/halloffame': 'halloffame.html', '/bestplayers': 'bestplayers.html', '/lastrecords': 'lastrecords.html', '/skinyukle': 'skin.html', '/fotoskin': 'fotoskin.html', '/rekorpazari': 'rekorpazari.html', '/kskins': 'kskins.html', '/home_bt': 'bonus.html', '/tr/home_bt': 'bonus.html', '/rekormar': 'rekorpazari.html', '/siralama': 'siralama.html', '/bestclans': 'bestclans.html' }[p];
  if (PG) return fs.readFile(path.join(__dirname, PG), (e, d) => { if (e) { res.writeHead(500); return res.end(PG + ' yok'); } res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d); });
  if (p === '/market' || p === '/market.html') return fs.readFile(path.join(__dirname, 'market.html'), (e, d) => { if (e) { res.writeHead(500); return res.end('market.html yok'); } res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d); });
  if (/^\/(?:p|tr\/home)\/([0-9a-f]{10}|\d{1,18})$/.test(p)) return fs.readFile(path.join(__dirname, 'profile.html'), (e, d) => { if (e) { res.writeHead(500); return res.end('profile.html yok'); } res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d); });
  const mp = /^\/api\/profile\/([0-9a-f]{10}|\d{1,18})$/.exec(p);
  if (mp) {
    const e = emailByPid(mp[1]); if (!e) return J({ err: 'Profil bulunamadı.' }, 404);
    const a = db.acc[e], t = accOf(u.searchParams.get('token')), own = !!(t && t.e === e), all = a.wins || [];
    const wins = (own ? all : all.filter(x => !x.hid)).slice(0, 1000).map(x => ({ room: x.room, score: x.score, at: x.at, hid: x.hid ? 1 : 0 }));
    if (a.hide && !own) return J({ err: 'Kullanıcı Gizli' }, 404);   // sahibi sayfasını gizlemiş
    let rank = 1; for (const k in db.acc) if (k !== e && (db.acc[k].wins || []).filter(x => !x.hid).length > all.filter(x => !x.hid).length) rank++;
    const sk = Object.values(db.skins).filter(s => s.email === e), ok = sk.filter(s => s.status === 'ok');
    return J({ name: a.name, own, rank, n: all.filter(x => !x.hid).length, best: wins.reduce((m, x) => Math.max(m, x.score), 0), wins, recs: Object.entries(a.recs || {}).map(([r, v]) => { const held = recHeld(+r, e), o = held ? recOffer(+r) : null, ok = o && (own || !o.to || (t && o.to === t.e)); return { room: +r, score: v.score, name: v.name, at: v.at, held: own ? held : undefined, world: held && isWorldRoom(+r), rskin: held && isWorldRoom(+r) && db.hall[+r].top.rskin ? db.hall[+r].top.rskin.slice(2) : '', offer: ok ? { price: o.price, priv: !!o.to, mine: own } : null }; }).sort((x, y) => y.score - x.score).slice(0, 24), skins: own ? ok.map(s => ({ id: s.id, name: s.name })) : [], rskin: own && a.rskin ? a.rskin.slice(2) : '', wrec: own && isWorldHolder(e), pend: own ? sk.filter(s => s.status === 'pending').length : 0, ...(own ? { gold: Math.round(goldBal(e)), bonus: Math.round(a.bonus || 0), favs: a.favs || [], hcnt: [1, 2, 3, 4, 5].map(m => all.filter(x => !x.hid && x.score < m * 1e6).length), names: a.names || [], hideCost: HIDE_COST, nameCost: NAME_COST } : {}) });
  }
  if (p === '/api/name/mine') { const t = accOf(u.searchParams.get('token')); if (!t) return J({ err: 'Giriş yapmalısın.' }); return J({ owned: t.a.owned || [], gold: Math.round(goldBal(t.e)), cost: NAME_COST }); }
  if (req.method === 'POST' && p === '/api/name/buy') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const nm = String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 14);
    if (nm.length < 1) return J({ err: 'İsim yaz.' });
    if (/^diken arena/i.test(nm)) return J({ err: 'Bu isim ayrılmış.' });
    const ow = nameOwner(nm);
    if (ow === t.e) return J({ err: 'Bu isim zaten senin.' });
    if (ow) return J({ err: 'Bu isim başkasına ait.' });
    const free = db.golds.includes(t.e) || isAK(b.key, t.e);
    if (!free) { if (goldBal(t.e) < NAME_COST) return J({ err: 'Yeterli Gold yok (1.000.000 gerekir).' }); t.a.gold -= NAME_COST; }
    NM()[nm.toLowerCase()] = t.e; (t.a.owned = t.a.owned || []).unshift(nm);
    t.a.names = t.a.names || []; if (!t.a.names.some(x => x.toLowerCase() === nm.toLowerCase())) t.a.names.unshift(nm);
    save(); return J({ ok: 1, gold: Math.round(goldBal(t.e)), owned: t.a.owned });
  }
  // ---- Moderatör paneli: chat yasağı ----
  if (p.startsWith('/api/mod/')) {
    const b = req.method === 'POST' ? await readBody(req) : {}, tk = req.method === 'POST' ? b.token : u.searchParams.get('token'), x = accOf(tk);
    if (!x || !isMod(x.e)) return J({ err: 'Yetkin yok.' }, 403);
    const isAdm = x.e === ADMIN_EMAIL, maxH = isAdm ? 24 * 365 : 72, now = Date.now(), who = (x.a.name || '') + ' (' + pidOf(x.e) + ')';
    db.cbans = db.cbans.filter(c => c.until > now);
    const log = (act, tg) => { db.modlog.unshift({ at: now, by: who, act, tg }); db.modlog.length = Math.min(db.modlog.length, 200); };
    if (p === '/api/mod/data') {
      const players = [], chat = [];
      for (let n = 1; n <= NR; n++) {
        for (const q of rooms[n].ps) players.push({ id: q.id, name: q.name, pid: q.email ? pidOf(q.email) : '', room: n, guest: !q.email, staff: !!(q.adm || isMod(q.email)), cb: !!chatBanOf(q.email, q.ws && q.ws.ip) });
        for (const o of rooms[n].chat) chat.push({ room: n, name: o.n, pid: o.pid || '', id: o.i || '', x: o.x, at: o.at || 0 });
      }
      chat.sort((a, c) => c.at - a.at);
      return J({
        now, role: isAdm ? 'admin' : 'mod', maxH, players: players.slice(0, 300), chat: chat.slice(0, 80),
        bans: db.cbans.map(c => ({ k: c.k, name: c.l, pid: c.pid || '', until: c.until, at: c.at, by: c.by, reason: c.reason || '' })).sort((a, c) => a.until - c.until),
        mods: isAdm ? db.mods.filter(e => db.acc[e]).map(e => ({ pid: pidOf(e), name: db.acc[e].name || '' })) : undefined,
        log: db.modlog.slice(0, 60)
      });
    }
    if (p === '/api/mod/ban' && req.method === 'POST') {
      let email = '', ip = '', name = '';
      if (b.pid) { email = emailByPid(String(b.pid).trim().replace(/^#/, '')) || ''; if (!email) return J({ err: 'Bu profil koduyla oyuncu bulunamadı.' }); name = db.acc[email].name || ''; }
      else if (b.id) { const f = findP(String(b.id)); if (!f) return J({ err: 'Oyuncu artık çevrimiçi değil. Profil koduyla dene.' }); email = f.email || ''; ip = f.ws.ip; name = f.name; if (f.adm) return J({ err: 'Yöneticiye chat yasağı atılamaz.' }); }
      else return J({ err: 'Oyuncu seçilmedi.' });
      if (email === ADMIN_EMAIL) return J({ err: 'Yöneticiye chat yasağı atılamaz.' });
      if (email && isMod(email) && !isAdm) return J({ err: 'Moderatöre chat yasağı atamazsın.' });
      const h = +b.hours; if (!(h > 0)) return J({ err: 'Süre seç.' });
      const hours = Math.min(h, maxH), reason = String(b.reason || '').replace(/[<>]/g, '').trim().slice(0, 80), k = email ? 'a:' + email : 'i:' + ip, until = now + hours * 3600e3;
      db.cbans = db.cbans.filter(c => c.k !== k);
      db.cbans.push({ k, l: name || (email ? email : 'Misafir'), pid: email ? pidOf(email) : '', until, at: now, by: who, reason });
      log('chat yasağı ' + (hours >= 24 ? Math.round(hours / 24 * 10) / 10 + ' gün' : hours + ' sa') + (reason ? ' · ' + reason : ''), name + (email ? ' (' + pidOf(email) + ')' : ' (misafir)'));
      save();
      for (let n = 1; n <= NR; n++) for (const q of rooms[n].ps) if (email ? q.email === email : q.ws.ip === ip && !q.email) { snd(q.ws, { t: 'chatx', x: banTxt(until - now) + (reason ? ' (' + reason + ')' : '') }); snd(q.ws, { t: 'cbs', x: banTxt(until - now) }); }
      return J({ ok: 1, hours });
    }
    if (p === '/api/mod/unban' && req.method === 'POST') {
      const c = db.cbans.find(y => y.k === b.k); if (!c) return J({ err: 'Yasak bulunamadı.' });
      db.cbans = db.cbans.filter(y => y.k !== b.k); log('chat yasağı kaldırıldı', c.l + (c.pid ? ' (' + c.pid + ')' : '')); save(); return J({ ok: 1 });
    }
    if ((p === '/api/mod/addmod' || p === '/api/mod/delmod') && req.method === 'POST') {
      if (!isAdm) return J({ err: 'Sadece yönetici moderatör ekleyip çıkarabilir.' }, 403);
      const e = emailByPid(String(b.pid || '').trim().replace(/^#/, '')); if (!e) return J({ err: 'Bu profil koduyla oyuncu bulunamadı.' });
      if (e === ADMIN_EMAIL) return J({ err: 'Bu hesap zaten yönetici.' });
      if (p === '/api/mod/addmod') { if (!db.mods.includes(e)) db.mods.push(e); log('moderatör eklendi', (db.acc[e].name || '') + ' (' + pidOf(e) + ')'); }
      else { db.mods = db.mods.filter(y => y !== e); log('moderatör çıkarıldı', (db.acc[e].name || '') + ' (' + pidOf(e) + ')'); }
      save(); return J({ ok: 1 });
    }
    if ((p === '/api/mod/setpid' || p === '/api/mod/givewin') && req.method === 'POST') {
      if (!isAdm) return J({ err: 'Sadece yönetici yapabilir.' }, 403);
      const e = emailByPid(String(b.pid || '').trim().replace(/^#/, '')); if (!e) return J({ err: 'Bu profil koduyla oyuncu bulunamadı.' });
      const a = db.acc[e];
      if (p === '/api/mod/setpid') {
        const np = String(b.newpid || '').trim().replace(/^#/, '');
        if (e === ADMIN_EMAIL) return J({ err: 'Yöneticinin kodu her zaman 1 olarak kalır.' });
        if (!/^[1-9]\d{0,3}$/.test(np) || +np > 5000) return J({ err: 'Yeni kod 1 ile 5000 arasında bir sayı olmalı.' });
        if (np === '1') return J({ err: '1 numaralı kod yöneticiye ayrılmış.' });
        if (pidTaken(np, e)) return J({ err: np + ' kodu başka bir oyuncuda.' });
        const old = pidOf(e); a.pid = np; if (a.opid === np) delete a.opid;
        log('profil kodu değişti ' + old + ' → ' + np, a.name || ''); save();
        return J({ ok: 1, old, pid: np });
      }
      const lo = Math.round(+b.score), hi = b.score2 === '' || b.score2 == null ? lo : Math.round(+b.score2), cnt = Math.round(+b.count || 1), rr = parseInt(b.room);
      if (!(lo >= 1 && lo <= 1e9 && hi >= 1 && hi <= 1e9)) return J({ err: 'Skor 1 ile 1.000.000.000 arasında olmalı.' });
      if (hi < lo) return J({ err: 'En yüksek skor, en düşükten küçük olamaz.' });
      if (!(cnt >= 1 && cnt <= 100000)) return J({ err: 'Adet 1-100.000 arasında olmalı.' });
      a.wins = a.wins || []; const have = new Set(a.wins.map(w => w.at)), rnds = [];
      for (let i = 0; i < cnt; i++) {   // her galibiyet 1 dk arayla; skor lo-hi arası rastgele (lo=hi ise sabit); oda boşsa karışık
        let at = now - i * 60000; while (have.has(at)) at--; have.add(at);
        const sc = lo + Math.floor(Math.random() * (hi - lo + 1)), room = rr >= 1 ? clamp(rr, 1, NR) : 1 + Math.floor(Math.random() * NR);
        a.wins.push({ room, score: sc, at }); rnds.push(sc);
      }
      a.wins.sort((x, y) => y.at - x.at);
      const sc = lo, room = rr >= 1 ? 'FFA-' + clamp(rr, 1, NR) : 'karışık oda';
      log('galibiyet verildi ' + cnt + ' adet · ' + (lo === hi ? lo.toLocaleString('tr-TR') : lo.toLocaleString('tr-TR') + '–' + hi.toLocaleString('tr-TR')) + ' · ' + room, (a.name || '') + ' (' + pidOf(e) + ')'); save();
      return J({ ok: 1, n: a.wins.length });
    }
    return J({ err: 'Bilinmeyen işlem.' }, 404);
  }
  if (req.method === 'POST' && (p === '/api/win/hide' || p === '/api/name/del')) {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    if (p === '/api/name/del') { t.a.names = (t.a.names || []).filter(x => x !== b.name); save(); return J({ ok: 1 }); }
    const w = (t.a.wins || []).find(x => x.at === b.at); if (!w) return J({ err: 'Galibiyet bulunamadı.' });
    if (b.on && !w.hid) { const er = spendHide(t, HIDE_COST); if (er) return J({ err: er }); w.hid = 1; }
    else if (!b.on) delete w.hid;
    save(); return J({ ok: 1, gold: Math.round(goldBal(t.e)), bonus: Math.round(t.a.bonus || 0) });
  }
  if (req.method === 'POST' && (p === '/api/win/hidebulk' || p === '/api/win/showall')) {   // toplu gizle (skor eşiğinin altındakiler) / hepsini göster
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    if (p === '/api/win/showall') { let n = 0; for (const w of t.a.wins || []) if (w.hid) { delete w.hid; n++; } save(); return J({ ok: 1, n }); }
    const below = Math.round(+b.below); if (![1e6, 2e6, 3e6, 4e6, 5e6].includes(below)) return J({ err: 'Geçersiz eşik.' });
    const ws = (t.a.wins || []).filter(w => !w.hid && w.score < below); if (!ws.length) return J({ err: 'Gizlenecek galibiyet yok.' });
    const er = spendHide(t, ws.length * HIDE_COST); if (er) return J({ err: er });
    for (const w of ws) w.hid = 1; save(); return J({ ok: 1, n: ws.length, total: ws.length * HIDE_COST, gold: Math.round(goldBal(t.e)), bonus: Math.round(t.a.bonus || 0) });
  }
  // ---- Bonus Gold: ödüller buraya yazılır; topla -> Gold; kullanıcı koduna transfer ----
  if (req.method === 'POST' && p === '/api/bonus/collect') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const n = Math.floor(t.a.bonus || 0); if (n < 1) return J({ err: 'Toplanacak bonus yok.' });
    goldBal(t.e); t.a.gold += n; t.a.bonus = 0; save(); return J({ ok: 1, n, gold: Math.round(t.a.gold), bonus: 0 });
  }
  if (req.method === 'POST' && p === '/api/bonus/fromgold') {   // Gold'u bonus Gold'a çevir (1 Gold = 1 bonus)
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const bal = Math.floor(goldBal(t.e)), n = b.all ? bal : Math.floor(+b.n);
    if (!(n >= 1)) return J({ err: 'Geçerli bir miktar gir.' });
    if (n > bal) return J({ err: 'Yeterli Gold yok.' });
    t.a.gold -= n; t.a.bonus = (t.a.bonus || 0) + n; save();
    return J({ ok: 1, n, gold: Math.round(t.a.gold), bonus: Math.round(t.a.bonus) });
  }
  if (p === '/api/bonus/list') {
    const t = accOf(u.searchParams.get('token')); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const me = String(pidOf(t.e));
    return J({ gold: Math.round(goldBal(t.e)), bonus: Math.round(t.a.bonus || 0), me, txs: (db.bonusTx || []).filter(x => x.f === me || x.t === me).slice(0, 50) });
  }
  if (req.method === 'POST' && p === '/api/bonus/send') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const n = parseAmt(b.amount); if (!(n >= 500)) return J({ err: 'En az 500 gönderilebilir.' }); if (n > 1e13) return J({ err: 'Tutar çok büyük.' });
    const to = emailByPid(String(b.to || '').trim().replace(/^#/, '')); if (!to || !db.acc[to]) return J({ err: 'Bu kullanıcı no ile oyuncu bulunamadı.' });
    if (to === t.e) return J({ err: 'Kendine gönderemezsin.' });
    const adm = t.e === ADMIN_EMAIL;   // yönetici sınırsız (bakiyeden düşmez)
    if (!adm) { if ((t.a.bonus || 0) < n) return J({ err: 'Yeterli bonus yok.' }); t.a.bonus -= n; }
    db.acc[to].bonus = (db.acc[to].bonus || 0) + n;
    db.bonusTx = db.bonusTx || []; db.bonusTx.unshift({ f: String(pidOf(t.e)), t: String(pidOf(to)), amt: n, note: clean2(b.note, 60), at: Date.now() }); db.bonusTx.length = Math.min(db.bonusTx.length, 500);
    save(); return J({ ok: 1, bonus: Math.round(t.a.bonus || 0) });
  }
  // ---- Kayıtlı isimler: en üste al / favori ----
  if (req.method === 'POST' && (p === '/api/name/up' || p === '/api/name/fav')) {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const nm = String(b.name || ''), l = t.a.names || []; if (!l.includes(nm)) return J({ err: 'İsim bulunamadı.' });
    if (p === '/api/name/up') t.a.names = [nm, ...l.filter(x => x !== nm)];
    else { const f = (t.a.favs || []).filter(x => x !== nm); if (b.on) f.unshift(nm); t.a.favs = f; }
    save(); return J({ ok: 1 });
  }
  // ---- Takip, mesaj, sayfa gizleme ----
  const MS = () => db.msgs || (db.msgs = []), clean = (x, n) => String(x || '').replace(/[<>]/g, '').trim().slice(0, n);
  const who = e => ({ name: db.acc[e].name, pid: pidOf(e) });
  const vis = (m, e) => (m.to === e && !m.dto) || (m.from === e && !m.dfrom);   // silme sadece kendi tarafında olur
  const convsOf = e => {   // her kişiyle tek konuşma
    const mp = {};
    for (const m of MS()) { if (!vis(m, e)) continue; const o = m.to === e ? m.from : m.to; if (!db.acc[o]) continue; const c = mp[o] || (mp[o] = { o, at: 0, unread: 0 }); if (m.at > c.at) c.at = m.at; if (m.to === e && !m.read) c.unread++; }
    return Object.values(mp).sort((a, b) => b.at - a.at);
  };
  const followersOf = e => Object.keys(db.acc).filter(k => (db.acc[k].following || []).includes(e));
  if (p === '/api/social') {
    const e = emailByPid(u.searchParams.get('pid') || ''); if (!e) return J({ err: 'Profil bulunamadı.' }, 404);
    const a = db.acc[e], t = accOf(u.searchParams.get('token')), own = !!(t && t.e === e), hid = !!a.hide && !own;
    return J({ name: a.name, own, login: !!t, ...(own ? (() => { const cb = chatBanOf(e, ''); return cb ? { cbLeft: cb.until - Date.now(), cbTxt: banTxt(cb.until - Date.now()) } : {}; })() : {}), hidden: a.hide ? 1 : 0, followers: hid ? 0 : followersOf(e).length, following: hid ? 0 : (a.following || []).length, isFollowing: !!(t && (t.a.following || []).includes(e)), unread: own ? convsOf(e).filter(c => c.unread).length : 0, old: own ? convsOf(e).filter(c => !c.unread).length : 0 });
  }
  if (p === '/api/social/list') {
    const e = emailByPid(u.searchParams.get('pid') || ''); if (!e) return J({ list: [] });
    const t = accOf(u.searchParams.get('token')); if (db.acc[e].hide && !(t && t.e === e)) return J({ list: [] });
    const ls = u.searchParams.get('kind') === 'following' ? (db.acc[e].following || []) : followersOf(e);
    return J({ list: ls.filter(k => db.acc[k]).slice(0, 300).map(who) });
  }
  if (req.method === 'POST' && p === '/api/follow') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const e = emailByPid(String(b.pid || '')); if (!e || !db.acc[e]) return J({ err: 'Profil bulunamadı.' });
    if (e === t.e) return J({ err: 'Kendini takip edemezsin.' });
    const f = t.a.following = t.a.following || [], i = f.indexOf(e);
    if (b.on && i < 0) { if (f.length >= 500) return J({ err: 'En fazla 500 kişi takip edebilirsin.' }); f.push(e); }
    else if (!b.on && i >= 0) f.splice(i, 1);
    save(); return J({ ok: 1, isFollowing: f.includes(e), followers: followersOf(e).length });
  }
  if (req.method === 'POST' && p === '/api/page/hide') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    if (b.on) t.a.hide = 1; else delete t.a.hide;
    save(); return J({ ok: 1, hidden: t.a.hide ? 1 : 0 });
  }
  if (req.method === 'POST' && p === '/api/msg/send') {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Mesaj göndermek için giriş yapmalısın.' });
    const e = emailByPid(String(b.pid || '')); if (!e || !db.acc[e]) return J({ err: 'Kullanıcı bulunamadı.' });
    if (e === t.e) return J({ err: 'Kendine mesaj gönderemezsin.' });
    const tx = clean(b.text, 300); if (!tx) return J({ err: 'Mesaj boş olamaz.' });
    const now = Date.now(); if (now - (t.a.lastMsg || 0) < 3000) return J({ err: 'Çok hızlı, biraz bekle.' });
    t.a.lastMsg = now;
    const box = MS().filter(m => m.to === e); if (box.length >= 150) { const old = box[0]; db.msgs = MS().filter(m => m !== old); }
    MS().push({ id: now.toString(36) + Math.random().toString(36).slice(2, 6), from: t.e, to: e, text: tx, at: now, read: 0 });
    save(); return J({ ok: 1 });
  }
  if (p === '/api/msg/convs') {
    const t = accOf(u.searchParams.get('token')); if (!t) return J({ err: 'Giriş yapmalısın.' });
    return J({ convs: convsOf(t.e).map(c => ({ ...who(c.o), at: c.at, unread: c.unread })) });
  }
  if (p === '/api/msg/thread') {
    const t = accOf(u.searchParams.get('token')); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const o = emailByPid(String(u.searchParams.get('pid') || '')); if (!o || !db.acc[o]) return J({ err: 'Kullanıcı bulunamadı.' });
    let ch = false; const l = MS().filter(m => ((m.from === t.e && m.to === o) || (m.from === o && m.to === t.e)) && vis(m, t.e)).sort((a, b) => a.at - b.at);
    for (const m of l) if (m.to === t.e && !m.read) { m.read = 1; ch = true; }
    if (ch) save();
    return J({ ...who(o), msgs: l.slice(-200).map(m => ({ id: m.id, mine: m.from === t.e ? 1 : 0, text: m.text, at: m.at })) });
  }
  if (req.method === 'POST' && (p === '/api/msg/del' || p === '/api/msg/delconv')) {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    const o = p === '/api/msg/delconv' ? emailByPid(String(b.pid || '')) : null;
    for (const m of MS()) {
      if (m.from !== t.e && m.to !== t.e) continue;
      if (p === '/api/msg/del' ? m.id !== b.id : !(o && (m.from === o || m.to === o))) continue;
      if (m.from === t.e) m.dfrom = 1; if (m.to === t.e) m.dto = 1;
    }
    db.msgs = MS().filter(m => !(m.dfrom && m.dto));
    save(); return J({ ok: 1 });
  }
  const mi = /^\/api\/skin\/img\/([0-9a-f]{10})$/.exec(p);
  if (mi) {   // onaylı skin herkese açık; bekleyen skin sadece sahibine ve yöneticiye
    const s = db.skins[mi[1]], k = u.searchParams.get('key'), t = accOf(u.searchParams.get('token'));
    const may = s && s.status !== 'no' && (s.status === 'ok' || (ADMIN_KEY && k === ADMIN_KEY) || (t && t.e === s.email));
    if (!may) { res.writeHead(404); return res.end('yok'); }
    res.writeHead(200, { 'Content-Type': IMG_TYPE[s.ext], 'Cache-Control': s.status === 'ok' ? 'public, max-age=86400' : 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    const st = fs.createReadStream(path.join(SKIN_DIR, s.id + '.' + s.ext)); st.on('error', () => res.end()); return st.pipe(res);
  }
  if (p === '/api/skin/pub') return J({ skins: Object.values(db.skins).filter(s => s.pub && s.status === 'ok').sort((a, b) => b.at - a.at).map(s => ({ id: s.id, name: s.name })) });   // herkese açık liste
  if (req.method === 'POST' && (p === '/api/skin/pubup' || p === '/api/skin/pubdel')) {   // sadece yönetici hesabı
    const b = await readBody(req, 700000), t = accOf(b.token);
    if (!t || t.e !== ADMIN_EMAIL) return J({ err: 'Yetkin yok.' }, 403);
    if (p === '/api/skin/pubdel') { const s = db.skins[b.id]; if (s && s.pub) skinRemove(s.id); return J({ ok: 1 }); }
    return J(skinPubUpload(b));
  }
  if (p === '/api/skin/mine') {
    const t = accOf(u.searchParams.get('token')); if (!t) return J({ skins: [] });
    return J({ skins: Object.values(db.skins).filter(s => s.email === t.e).sort((a, b) => b.at - a.at).map(s => ({ id: s.id, name: s.name, status: s.status })) });
  }
  if (req.method === 'POST' && (p === '/api/skin/upload' || p === '/api/skin/del')) {
    const b = await readBody(req, 700000), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    if (p === '/api/skin/del') { const s = db.skins[b.id]; if (s && s.email === t.e) skinRemove(s.id); return J({ ok: 1 }); }
    if (t.e !== ADMIN_EMAIL) return J({ err: 'Skin yüklemeyi sadece yönetici yapabilir.' });   // oyuncular skin yükleyemez; herkese açık skinler /fotoskin üzerinden
    return J(skinUpload(t, b));
  }
  if (p === '/api/ranking') {
    const now = Date.now(), R_ = RK(), dk = dayIdx(now), wk = weekIdx(now);
    const dl = rkTop(R_.d[dk], 30), wl = rkTop(R_.w[wk], 30), pd = rkTop(R_.d[dk - 1], 1)[0];
    const days = [], weeks = [];
    for (let k = dk - 1; k > dk - 15; k--) { const w = rkTop(R_.d[k], 1)[0]; if (w) days.push({ from: dayStart(k), to: dayStart(k + 1), name: w.name, skin: w.skin, pid: w.pid, n: w.n, paid: k <= R_.pd ? RK_DAY_DIA : 0 }); }
    for (let k = wk - 1; k > wk - 9; k--) { const t = rkTop(R_.w[k], 5); if (t.length) weeks.push({ from: weekStart(k), to: weekStart(k + 1), top: rkOut(t, i => k <= R_.pw ? RK_WEEK_DIA[i] : 0) }); }
    return J({ now, minScore: RK_MIN, dayFrom: dayStart(dk), dayTo: dayStart(dk + 1), weekFrom: weekStart(wk), weekTo: weekStart(wk + 1),
      dayPrize: RK_DAY_DIA, weekPrize: RK_WEEK_DIA, day: rkOut(dl, i => i ? 0 : RK_DAY_DIA), week: rkOut(wl, i => RK_WEEK_DIA[i] || 0),
      prevDay: pd ? { name: pd.name, skin: pd.skin, pid: pd.pid, n: pd.n, from: dayStart(dk - 1), to: dayStart(dk) } : null, days, weeks });
  }
  if (p === '/api/rec/market') {
    const t = accOf(u.searchParams.get('token')), out = [];
    for (const room in RM()) { const o = recOffer(+room); if (!o || (o.to && !(t && (t.e === o.to || t.e === o.seller)))) continue; const w0 = worldRec(), sa = db.acc[o.seller], sk = (w0 && w0.room === +room && db.hall[room].top.rskin) || (w0 && w0.room === +room && w0.email === o.seller && sa && sa.rskin) || db.hall[room].top.skin || '';
      out.push({ room: +room, score: db.hall[room].top.score, name: db.hall[room].top.name, skin: sk, price: o.price, priv: !!o.to, seller: pidOf(o.seller), mine: !!(t && t.e === o.seller) }); }
    const w = worldRec(), wa = w && w.email && db.acc[w.email];   // dünya rekoru + sahibinin seçtiği skin herkese görünür
    return J({ offers: out.sort((a, b) => a.price - b.price), world: w ? { room: w.room, score: w.score, name: w.name, pid: w.email ? pidOf(w.email) : pidByName(w.name), skin: w.rskin || (wa && wa.rskin) || w.skin || '' } : null, hist: (db.recsales || []).filter(x => x.price > 0).slice(0, 30) });
  }
  if (req.method === 'POST' && /^\/api\/rec\/(sell|give|cancel|buy|skin|reset)$/.test(p)) {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    return J(recAct(t, p.slice(9), b));
  }
  if (p === '/api/rooms') return J({ rooms: rooms.slice(1).map(r => ({ n: r.n, c: r.ps.size })) });
  if (p === '/api/me') { const e = db.tok[u.searchParams.get('token')]; return J(e && db.acc[e] ? { email: e, name: db.acc[e].name, pid: pidOf(e), gold: Math.round(goldBal(e)), mod: isMod(e), adm: e === ADMIN_EMAIL } : { err: 'yok' }); }
  if (p === '/api/recs') { const now = Date.now(); return J({ recs: (db.recs || []).filter(x => now - x.at < 138000).slice(0, 3).map(x => ({ ...x, left: Math.round((138000 - (now - x.at)) / 1000) })) }); }
  if (p === '/api/hall') {
    const now = Date.now(); let best = null;
    const wp0 = x => x ? { ...x, email: undefined, pid: x.pid || (x.email && db.acc[x.email] ? pidOf(x.email) : pidByName(x.name)) } : null;
    const wr1 = worldRec();
    const rows = rooms.slice(1).filter(r => !r.fun).map(r => {
      const h = hall(r.n), ld = r.world && r.world.lb[0] ? r.world.lb[0][1] : '';
      const wp = wp0;
      const wh = h.win && h.win.email && db.acc[h.win.email] && (db.acc[h.win.email].wins || []).some(x => x.hid && x.room === r.n && x.score === h.win.score);   // gizlenen galibiyet Onur Tablosunda görünmesin
      return { n: r.n, w: wh ? null : wp(h.win), t: h.top ? { ...wp(h.top), skin: (wr1 && wr1.room === r.n && h.top.rskin) || h.top.skin } : null, l: Math.max(0, Math.round((r.endsAt - now) / 1000)), c: r.ps.size, ld };
    });
    const wr = worldRec();   // dünya rekoru sahibi üstteki skini Sayfam'dan seçebilir
    if (wr) { const wh = hall(wr.room).top, ba = wh.email && db.acc[wh.email]; best = { ...wp0(wh), room: wr.room }; if (wh.rskin) best.skin = wh.rskin; else if (ba && ba.rskin) best.skin = ba.rskin; }
    return J({ best, rows });
  }
  if (p === '/api/stats') {
    const players = Object.values(db.best).sort((a, b) => b.best - a.best).slice(0, 100).map(x => ({ ...x, pid: pidByName(x.name) })), tm = {};
    for (const x of players) if (x.team) { const t = tm[x.team] || (tm[x.team] = { team: x.team, n: 0, score: 0 }); t.n++; t.score += x.best; }
    return J({ players, teams: Object.values(tm).sort((a, b) => b.score - a.score).slice(0, 30), recent: db.recent.slice(0, 100).map(x => ({ ...x, pid: pidByName(x.name) })), top: players[0] || null });
  }
  if (p === '/api/shop') { const t = accOf(u.searchParams.get('token')); return J({ cats: CATS, items: CAT, ...(t ? shopState(t.a, isAK(u.searchParams.get('key'), t.e)) : { login: false }) }); }
  if (req.method === 'POST' && (p === '/api/buy' || p === '/api/equip')) {
    const b = await readBody(req), t = accOf(b.token); if (!t) return J({ err: 'Giriş yapmalısın.' });
    return J(p === '/api/buy' ? buy(t.a, b.id, b.plan, isAK(b.key, t.e)) : equip(t.e, t.a, b.slot, b.id, isAK(b.key, t.e)));
  }
  if (req.method === 'POST' && ['/api/login', '/api/adminlogin', '/api/register', '/api/passwd', '/api/verify', '/api/forgot', '/api/reset'].includes(p)) return J(await authApi(p, await readBody(req), ip));
  res.writeHead(404); res.end('yok');
});
const wss = new WebSocketServer({ server, maxPayload: 4096, perMessageDeflate: false });
wss.on('connection', (ws, req) => {
  try { ws._socket.setNoDelay(true); } catch { }   // Nagle kapalı: paketler beklemeden gider, ping düşer
  ws.ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); ws.p = null;
  ws.on('message', d => { let m; try { m = JSON.parse(d); } catch { return; } if (m && typeof m === 'object') { try { onMsg(ws, m); } catch (e) { console.error('msg', e); } } });
  ws.on('close', () => { leave(ws.p); ws.p = null; });
  ws.on('error', () => { });
});
initDb().then(() => {
  migratePids(); restoreHall();
  server.listen(PORT, '0.0.0.0', () => console.log('Diken Arena :' + PORT + (ADMIN_KEY ? '' : ' (ADMIN_KEY tanımlı değil!)') + (MAIL_ON ? ' [e-posta açık]' : ' [e-posta kapalı: BREVO_KEY/MAIL_FROM yok]')));
}).catch(e => { console.error('Neon başlatılamadı, çıkılıyor:', e.message); process.exit(1); });
