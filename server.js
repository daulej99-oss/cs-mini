// CS Mini — сервер для онлайн-игры (все против всех). Node.js + ws.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 12, RESPAWN_MS = 3000;
const HTML = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
// урон и скорострельность проверяет сервер
const W = { awp: { dmg: 115, rate: 1.4, hs: 3 }, ak: { dmg: 36, rate: .1, hs: 3.8 }, m4: { dmg: 33, rate: .085, hs: 3.8 }, pistol: { dmg: 28, rate: .2, hs: 3.8 } };

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') { res.end('ok'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(HTML);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });

const rooms = new Map(); // имя комнаты -> Map(id -> игрок)
let nextId = 1;
const num = (v, lim) => { v = +v; return Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0; };
const send = (p, o) => { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); };
const others = (p) => [...rooms.get(p.room).values()].filter(q => q !== p);
const state = (p) => ({ t: 'st', id: p.id, x: p.x, z: p.z, y: p.y, yaw: p.yaw, a: p.a, hp: p.hp, n: p.name, k: p.k, d: p.d });
const bcastState = (p) => others(p).forEach(q => send(q, state(p)));
const sendMe = (p) => send(p, { t: 'me', hp: p.hp, a: p.a, k: p.k, d: p.d });

wss.on('connection', (ws) => {
  let p = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const now = Date.now();

    if (m.t === 'join' && !p) {
      const name = String(m.name || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 14) || 'Игрок';
      const room = String(m.room || 'main').toLowerCase().replace(/[^a-z0-9а-яё_-]/g, '').slice(0, 16) || 'main';
      if (!rooms.has(room)) rooms.set(room, new Map());
      const R = rooms.get(room);
      if (R.size >= MAX_PLAYERS) { send({ ws }, { t: 'full' }); ws.close(); return; }
      p = { ws, id: String(nextId++), name, room, x: 0, z: 0, y: 0, yaw: 0, hp: 100, a: 1, k: 0, d: 0, lastShot: {}, lastHit: {}, lastSt: 0 };
      R.set(p.id, p);
      send(p, { t: 'welcome', id: p.id });
      others(p).forEach(q => send(p, state(q)));
      return;
    }
    if (!p) return;

    if (m.t === 'st') {
      if (now - p.lastSt < 30) return; // не чаще ~30/с
      p.lastSt = now;
      p.x = num(m.x, 60); p.z = num(m.z, 60); p.y = num(m.y, 20); p.yaw = num(m.yaw, 10);
      bcastState(p);
    } else if (m.t === 'shot') {
      const w = W[m.k]; if (!w || !p.a) return;
      if (now - (p.lastShot[m.k] || 0) < w.rate * 700) return;
      p.lastShot[m.k] = now;
      others(p).forEach(q => send(q, { t: 'shot', id: p.id, k: m.k }));
    } else if (m.t === 'hit') {
      const w = W[m.k], v = rooms.get(p.room).get(String(m.to));
      if (!w || !v || v === p || !p.a || !v.a) return;
      if (now - (p.lastHit[m.k] || 0) < w.rate * 700) return;
      p.lastHit[m.k] = now;
      const dmg = Math.max(0, Math.min(+m.d || 0, w.dmg * w.hs));
      v.hp -= dmg;
      if (v.hp <= 0) {
        v.hp = 0; v.a = 0; p.k++; v.d++;
        sendMe(p);
        rooms.get(p.room).forEach(q => send(q, { t: 'kill', by: p.id, to: v.id, bn: p.name, vn: v.name }));
        bcastState(v);
        setTimeout(() => {
          if (v.ws.readyState === 1 && rooms.get(v.room) && rooms.get(v.room).get(v.id) === v) { v.hp = 100; v.a = 1; sendMe(v); bcastState(v); }
        }, RESPAWN_MS);
      }
      sendMe(v);
    }
  });

  ws.on('close', () => {
    if (!p) return;
    const R = rooms.get(p.room);
    if (R) { R.delete(p.id); R.forEach(q => send(q, { t: 'leave', id: p.id })); if (!R.size) rooms.delete(p.room); }
  });
});

setInterval(() => { wss.clients.forEach(ws => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); }); }, 30000);
server.listen(PORT, () => console.log('CS Mini server on :' + PORT));
