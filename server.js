/* Pulse Chat server — без зависимостей. Запуск: node server.js  (нужен Node 18+)
   PORT=8787 по умолчанию. Данные хранятся в data.json рядом со скриптом.
   Если рядом лежит index.html (приложение), сервер отдаёт его по адресу "/". */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 8787, FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
let db = { users: {}, dir: {}, inbox: {}, coll: {}, bans: {}, market: {} };
const ADMIN = 'matveivv6';   // единственный администратор (по юзернейму)
try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* первый запуск */ }
let dirty = false;
setInterval(() => { if (dirty) { dirty = false; fs.writeFile(FILE, JSON.stringify(db), () => {}); } }, 1500);
const mark = () => { dirty = true; };

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  res.end(JSON.stringify(obj));
};
const body = req => new Promise(resolve => {
  let b = ''; req.on('data', c => { b += c; if (b.length > 2e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
});
const BADGES = ['staff', 'plus', 'early', 'collector', 'nft', 'gifter', 'rich', 'ny'];
const cleanPub = (u, p) => {   // публичные данные профиля: только известные рамки и значки, значок команды — только админу
  p = p && typeof p === 'object' ? p : {};
  p.frame = String(p.frame || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 20);
  p.badges = (Array.isArray(p.badges) ? p.badges : []).filter(x => BADGES.includes(x) && (x !== 'staff' || String(u.user).toLowerCase() === ADMIN)).slice(0, 3);
  if (String(u.user).toLowerCase() === ADMIN && !p.badges.includes('staff')) p.badges.unshift('staff');
  delete p.avatar; return p;
};
const denied = b => ({ error: db.bans[b.id] ? 'banned' : 'auth', reason: (db.bans[b.id] || {}).reason || '' });
const isAdmin = u => !!u && String(u.user).toLowerCase() === ADMIN;
const ckey = h => String(h).toLowerCase();
const normH = raw => {
  let h = String(raw || '').trim();
  if (/^\+?[\d\s]+$/.test(h)) { const d = h.replace(/\D/g, ''); if (!d.startsWith('888') || d.length < 7 || d.length > 15) return null; return '+888 ' + d.slice(3).replace(/(\d{4})(?=\d)/g, '$1 ').trim(); }
  h = h.replace(/^@/, ''); return /^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(h) ? '@' + h : null;
};
const collList = () => Object.values(db.coll).map(c => { const o = db.users[c.uid] || {}; return { ...c, on: o.name, ou: o.user }; });
const findUser = ref => { ref = String(ref || '').trim().replace(/^@/, '').toLowerCase(); return Object.values(db.users).find(u => String(u.id) === ref || String(u.user).toLowerCase() === ref); };
const freeName = u => { let n = 'user' + u.id; while (Object.values(db.users).some(x => x.id !== u.id && String(x.user).toLowerCase() === n.toLowerCase())) n += 'x'; return n; };
/* передать хэндл: если он чей-то основной юзернейм, тому человеку выдаётся новый */
function assign(h, toUser, price, sale) {
  const key = ckey(h), old = db.coll[key];
  const prim = h[0] === '@' ? Object.values(db.users).find(u => String(u.user).toLowerCase() === h.slice(1).toLowerCase() && u.id !== toUser.id) : null;
  if (prim) { const nn = freeName(prim); prim.user = nn; push(prim.id, { k: 'sys', op: 'rename', user: nn, text: 'Ваш юзернейм ' + h + ' забрал администратор. Новый: @' + nn }); }
  const hist = old ? (old.hist || []).concat([{ uid: old.uid, price: old.price, date: old.date }]) : [];
  if (old && old.uid !== toUser.id) push(old.uid, { k: 'sys', op: 'lost', text: 'Администратор забрал у вас ' + h });
  db.coll[key] = { h, uid: toUser.id, price: price || 0, date: Date.now(), hist, ...(sale > 0 ? { sale } : {}) };
  if (h[0] === '@' && String(toUser.user).toLowerCase() !== h.slice(1).toLowerCase()) { /* основной ник не меняем автоматически */ }
}
const pub = u => ({ id: u.id, name: u.name, user: u.user, pub: u.pub || {} });
const authed = b => { const u = db.users[b.id]; return u && u.secret === b.secret && !db.bans[b.id] ? u : null; };
const push = (id, m) => { const q = (db.inbox[id] ||= []); q.push(m); if (q.length > 500) q.splice(0, q.length - 500); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname, q = url.searchParams;
  if (req.method === 'OPTIONS') return send(res, 204, {});
  try {
    if (p === '/api/ping') return send(res, 200, { ok: true });

    if (p === '/api/register' && req.method === 'POST') {
      const b = await body(req); if (!b.id || !b.secret || !b.user) return send(res, 400, { error: 'bad' });
      if (db.bans[b.id]) return send(res, 403, denied(b));
      const old = db.users[b.id]; if (old && old.secret !== b.secret) return send(res, 403, { error: 'id_taken' });
      const low = String(b.user).toLowerCase();
      if (Object.values(db.users).some(u => u.id !== b.id && String(u.user).toLowerCase() === low)) return send(res, 409, { error: 'username_taken' });
      const own = db.coll[ckey('@' + low)]; if (own && own.uid !== b.id) return send(res, 409, { error: 'collectible' });
      const keepAv = old ? old.avatar : '';
      db.users[b.id] = { id: b.id, secret: b.secret, name: String(b.name || b.user).slice(0, 60), user: String(b.user).slice(0, 40), pub: {}, avatar: keepAv, ts: Date.now() };
      const nu = db.users[b.id];
      if (typeof b.avatar === 'string') nu.avatar = (b.avatar.startsWith('data:image/') && b.avatar.length < 250000) ? b.avatar : '';
      nu.pub = cleanPub(nu, b.pub); nu.pub.avh = nu.avatar ? crypto.createHash('md5').update(nu.avatar).digest('hex').slice(0, 10) : '';
      mark(); return send(res, 200, { ok: true });
    }
    if (p === '/api/users') {
      const s = String(q.get('q') || '').toLowerCase().replace(/^@/, '');
      const list = Object.values(db.users).filter(u => !db.bans[u.id] && (!s || `${u.name} ${u.user} ${u.id}`.toLowerCase().includes(s))).slice(0, 30).map(pub);
      return send(res, 200, { users: list });
    }
    if (p === '/api/avatar') { const u = db.users[q.get('id')]; return send(res, 200, { avatar: u && !db.bans[u.id] ? u.avatar || '' : '' }); }
    if (p === '/api/market') {
      return send(res, 200, { market: Object.values(db.market).filter(l => db.users[l.seller] && !db.bans[l.seller]).map(l => ({ ...l, sn: db.users[l.seller].name, su: db.users[l.seller].user })) });
    }
    if (p.startsWith('/api/market/') && req.method === 'POST') {
      const b = await body(req), me = authed(b); if (!me) return send(res, 403, denied(b));
      const act = p.slice(12), l = db.market[b.lid];
      if (act === 'list') {
        const price = Math.floor(+b.price), sid = +b.sid, uid = +b.uid; if (!(price > 0 && price <= 1e9) || !Number.isFinite(sid) || !Number.isFinite(uid) || !b.lid || l) return send(res, 400, { error: 'bad' });
        if (Object.values(db.market).filter(x => x.seller === me.id).length >= 50) return send(res, 400, { error: 'limit' });
        const look = b.look && typeof b.look === 'object' ? JSON.parse(JSON.stringify(b.look).slice(0, 400)) : {};
        db.market[String(b.lid)] = { id: String(b.lid), seller: me.id, sid, uid, look, price, at: Date.now() }; mark(); return send(res, 200, { ok: true });
      }
      if (act === 'cancel') { if (!l || l.seller !== me.id) return send(res, 409, { error: 'gone' }); delete db.market[b.lid]; mark(); return send(res, 200, { ok: true }); }
      if (act === 'buy') {
        if (!l) return send(res, 409, { error: 'sold' }); if (l.seller === me.id) return send(res, 409, { error: 'own' });
        delete db.market[b.lid];
        push(l.seller, { k: 'nftsold', lid: l.id, price: l.price, sid: l.sid, uid: l.uid, look: l.look, bid: me.id, buyer: me.user, bname: me.name });
        mark(); return send(res, 200, { ok: true, item: { sid: l.sid, uid: l.uid, look: l.look, price: l.price, from: (db.users[l.seller] || {}).name || null } });
      }
      return send(res, 404, { error: 'not_found' });
    }
    if (p === '/api/sync') {
      const ids = String(q.get('ids') || '').split(',').slice(0, 100);
      return send(res, 200, { users: ids.map(i => db.users[i]).filter(u => u && !db.bans[u.id]).map(pub) });
    }
    if (p === '/api/username') {
      const un = String(q.get('u') || '').toLowerCase().replace(/^@/, ''), me = String(q.get('id') || '');
      const taken = Object.values(db.users).some(x => String(x.user).toLowerCase() === un && String(x.id) !== me) || (db.coll['@' + un] && String(db.coll['@' + un].uid) !== me);
      return send(res, 200, { free: !taken });
    }
    if (p === '/api/bans') {
      const ib = { id: q.get('id'), secret: q.get('secret') }, me = authed(ib); if (!me || !isAdmin(me)) return send(res, 403, denied(ib));
      return send(res, 200, { bans: Object.entries(db.bans).map(([id, v]) => ({ id, reason: v.reason, at: v.at, name: (db.users[id] || {}).name, user: (db.users[id] || {}).user })) });
    }
    if ((p === '/api/ban' || p === '/api/unban') && req.method === 'POST') {
      const b = await body(req), me = authed(b); if (!me || !isAdmin(me)) return send(res, 403, denied(b));
      const t = findUser(b.target) || (db.users[b.target] ? db.users[b.target] : null), tid = t ? t.id : String(b.target || '').trim();
      if (!tid || (t && isAdmin(t))) return send(res, 400, { error: 'badtarget' });
      if (p === '/api/ban') { db.bans[tid] = { reason: String(b.reason || '').slice(0, 200), at: Date.now() }; delete db.inbox[tid]; } else delete db.bans[tid];
      mark(); return send(res, 200, { ok: true });
    }
    if (p === '/api/user') { const u = db.users[q.get('id')]; return u ? send(res, 200, { user: pub(u) }) : send(res, 404, { error: 'none' }); }

    if (p === '/api/send' && req.method === 'POST') {
      const b = await body(req), me = authed(b); if (!me) return send(res, 403, denied(b));
      const m = b.msg || {}, base = { ...m, from: me.id, name: me.name, user: me.user };
      if (b.gid) {
        const d = db.dir[b.gid]; if (!d || !d.members.includes(me.id)) return send(res, 404, { error: 'nogroup' });
        d.members.filter(id => id !== me.id && !db.bans[id]).forEach(id => push(id, { ...base, k: 'grp', gid: b.gid }));
      } else if (db.users[b.to] && !db.bans[b.to]) push(b.to, { ...base, k: ['gift', 'read', 'typing', 'op', 'pay'].includes(m.k) ? m.k : 'dm' });
      else return send(res, 404, { error: 'nouser' });
      mark(); return send(res, 200, { ok: true });
    }
    if (p === '/api/inbox') {
      const ib = { id: q.get('id'), secret: q.get('secret') }, me = authed(ib); if (!me) return send(res, 403, denied(ib));
      const items = db.inbox[me.id] || []; if (items.length) { db.inbox[me.id] = []; mark(); }
      return send(res, 200, { items });
    }

    if (p === '/api/coll') return send(res, 200, { coll: collList() });
    if (p.startsWith('/api/coll/') && req.method === 'POST') {
      const b = await body(req), me = authed(b); if (!me) return send(res, 403, denied(b));
      const act = p.slice(10), h = normH(b.h); if (!h) return send(res, 400, { error: 'badh' });
      const key = ckey(h), c = db.coll[key];
      if (act === 'buy') {
        if (!c || !(c.sale > 0)) return send(res, 409, { error: 'sold' });
        if (c.uid === me.id) return send(res, 409, { error: 'own' });
        const seller = c.uid, price = c.sale;
        c.hist = (c.hist || []).concat([{ uid: c.uid, price: c.price, date: c.date }]); c.uid = me.id; c.price = price; c.date = Date.now(); delete c.sale;
        push(seller, { k: 'sale', h, price, buyer: me.user });
        mark(); return send(res, 200, { ok: true, coll: collList() });
      }
      if (act === 'list') {
        if (!c || c.uid !== me.id) return send(res, 403, { error: 'notyours' });
        const pr = Math.floor(+b.price); if (pr > 0) c.sale = pr; else delete c.sale;
        mark(); return send(res, 200, { ok: true, coll: collList() });
      }
      if (!isAdmin(me)) return send(res, 403, { error: 'forbidden' });
      if (act === 'grant') {
        const to = b.to ? findUser(b.to) : me; if (!to) return send(res, 404, { error: 'nouser' });
        assign(h, to, Math.floor(+b.price) || 0, Math.floor(+b.sale) || 0); mark(); return send(res, 200, { ok: true, coll: collList() });
      }
      if (act === 'take') { assign(h, me, 0, 0); mark(); return send(res, 200, { ok: true, coll: collList() }); }
      return send(res, 404, { error: 'not_found' });
    }
    if (p === '/api/dir' && req.method === 'POST') {
      const b = await body(req), me = authed(b); if (!me || !b.gid) return send(res, 403, denied(b));
      if (!db.dir[b.gid]) db.dir[b.gid] = { gid: b.gid, type: b.type === 'channel' ? 'channel' : 'group', name: String(b.name || '').slice(0, 80), owner: me.id, ownerName: me.name, members: [me.id] };
      mark(); return send(res, 200, { ok: true });
    }
    if (p === '/api/dir') {
      const s = String(q.get('q') || '').toLowerCase(), t = q.get('type');
      return send(res, 200, { dir: Object.values(db.dir).filter(d => (!t || d.type === t) && d.name.toLowerCase().includes(s)).slice(0, 100) });
    }
    if (p === '/api/dir/join' && req.method === 'POST') {
      const b = await body(req), me = authed(b), d = db.dir[b.gid]; if (!me || !d) return send(res, 404, { error: 'none' });
      if (!d.members.includes(me.id)) d.members.push(me.id);
      mark(); return send(res, 200, { ok: true, entry: d });
    }

    // приложение как статика (index.html рядом с server.js)
    if (p === '/' || p === '/index.html') {
      const f = path.join(__dirname, 'index.html');
      if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return fs.createReadStream(f).pipe(res); }
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) { send(res, 500, { error: 'server' }); }
}).listen(PORT, () => console.log('Pulse Chat server: http://localhost:' + PORT));

/* Самопинг, чтобы бесплатный Render не усыплял сервис (RENDER_EXTERNAL_URL задаёт сам Render) */
const SELF = process.env.RENDER_EXTERNAL_URL;
if (SELF) setInterval(() => fetch(SELF + '/api/ping').catch(() => {}), 10 * 60 * 1000);
