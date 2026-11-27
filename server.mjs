import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const playWindow = 3000, resultTime = 2000, idleLimit = 18000;
const maxPlayers = 20, seats = 3, matchRounds = 3;
const players = new Map();
let match = null;
let lastMatch = null;
let tournament = null;
const chat = [];
const chatLifetime = 5000;
let chatRevision = 0;
const assets = new Map(Object.entries({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/game.js': ['game.js', 'text/javascript; charset=utf-8'],
  '/online.js': ['online.js', 'text/javascript; charset=utf-8'],
  '/chat.js': ['chat.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png'],
  '/mega.png': ['mega.png', 'image/png'],
  '/manifest.json': ['manifest.json', 'application/manifest+json'],
}).map(([url, [file, type]]) => [url, {type, body: readFileSync(new URL('./public/' + file, import.meta.url))}]));

function newAttempt(start) {
  match.phase = 'choice';
  match.start = start;
  match.end = start + playWindow;
  match.attempt++;
  match.hands = new Map();
  match.result = null;
}

function uniqueWinner(hands) {
  const made = [...hands.entries()];
  if (!made.length) return null;
  if (made.length === 1) return made[0][0];
  // Rock beats scissors, scissors beats paper, paper beats rock.
  const winners = made.filter(([id, hand]) => made.every(([other, move]) =>
    id === other || hand === move || (move - hand + 3) % 3 === 1));
  return winners.length === 1 ? winners[0][0] : null;
}

function finishMatch(winner) {
  lastMatch = { winner: winner?.name ?? null, score: match.entries.map(p => ({name: p.name, points: p.points})) };
  for (const entry of match.entries) {
    const player = players.get(entry.token);
    if (player && player.token !== winner?.token) player.eliminated = true;
  }
  match = null;
}

function removeExpiredChat(now) {
  while (chat.length && chat[0].expires <= now) {
    chat.shift();
    chatRevision++;
  }
}

function replyChat(res, now) {
  json(res, 200, { revision:chatRevision, messages:chat.map(m => ({
    name:m.name, text:m.text, remaining:m.expires-now,
  })) });
}

function update(now) {
  removeExpiredChat(now);
  for (const [token, p] of players) {
    if (now - p.seen > idleLimit) players.delete(token);
  }
  if (match && match.entries.every(p => !players.has(p.token))) finishMatch(null);
  if (match?.phase === 'choice' && (now >= match.end || match.hands.size === match.entries.length)) {
    const winner = uniqueWinner(match.hands);
    if (winner) {
      match.entries.find(p => p.token === winner).points++;
      match.decided++;
    }
    match.result = {
      winner: match.entries.find(p => p.token === winner)?.name ?? null,
      hands: match.entries.map(p => ({ name: p.name, hand: match.hands.get(p.token) ?? null })),
    };
    match.phase = 'result';
    match.next = Math.min(now, match.end) + resultTime;
  }
  if (match?.phase === 'result' && now >= match.next) {
    const ranked = [...match.entries].sort((a, b) => b.points - a.points);
    if (match.decided >= matchRounds && ranked[0].points > ranked[1].points) finishMatch(ranked[0]);
    else newAttempt(match.next);
  }
  const eligible = [...players.values()].filter(p => !p.eliminated && !p.spectator);
  if (!match && tournament && !tournament.finished && eligible.length <= 1) {
    tournament = { finished:true, winner:eligible[0]?.name ?? null };
  }
  if (!match && !tournament?.finished) {
    const needed = tournament ? Math.min(seats, eligible.length) : seats;
    const waiting = eligible.filter(p => p.readyAt !== null)
      .sort((a, b) => a.readyAt - b.readyAt).slice(0, needed);
    if (needed >= 2 && waiting.length === needed) {
      tournament ??= { finished:false, winner:null };
      match = { entries: waiting.map(p => ({ token:p.token, name:p.name, points:0 })), attempt:0, decided:0 };
      for (const p of waiting) p.readyAt = null;
      newAttempt(now + 1000);
    }
  }
}

function state(token, now) {
  return {
    now, capacity:maxPlayers, self:players.get(token).name, lastMatch, tournament,
    needed:tournament ? Math.min(seats, [...players.values()].filter(p => !p.eliminated && !p.spectator).length) : seats,
    players:[...players.values()].map(p => ({
      name:p.name, ready:p.readyAt !== null, eliminated:p.eliminated, spectator:p.spectator,
      playing:match?.entries.some(entry => entry.token === p.token) ?? false,
    })),
    match:match && {
      phase:match.phase, start:match.start, end:match.end, attempt:match.attempt,
      round:Math.min(matchRounds, match.decided + Number(!match.result?.winner)),
      extra:match.decided >= matchRounds && match.entries.every(p => p.points === match.entries[0].points),
      players:match.entries.map(({ token:id, name, points }) => ({ name, points, locked:match.hands.has(id) })),
      playing:match.entries.some(p => p.token === token),
      locked:match.hands.has(token),
      result:match.result,
    },
  };
}

function json(res, status, object) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(object));
}

async function parse(req) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 2048) throw Error('Запрос слишком большой');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const entry = assets.get(req.url);
  if (entry && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(200, {'Content-Type':entry.type,'Cache-Control':'no-cache'});
    res.end(req.method === 'GET' ? entry.body : undefined);
    return;
  }
  if (req.method !== 'POST' || !['/api/lobby','/api/chat'].includes(req.url) || !req.headers['content-type']?.startsWith('application/json')) {
    json(res,404,{error:'Страница не найдена'}); return;
  }
  if (req.headers['sec-fetch-site'] === 'cross-site'
      || (req.headers.origin && URL.parse(req.headers.origin)?.host !== req.headers.host)) {
    json(res,403,{error:'Запрос с постороннего сайта'});return;
  }
  try {
    const { action, name, token, ready, hand, attempt, text } = await parse(req);
    const now = Date.now();
    if (req.url === '/api/chat') {
      removeExpiredChat(now);
      if (action === 'message') {
        const author = typeof name === 'string' ? name.trim().replace(/\s+/gu,' ') : '';
        const line = typeof text === 'string' ? text.trim().replace(/\s+/gu,' ') : '';
        if (!author || [...author].length > 40 || !line || [...line].length > 120) {
          json(res,400,{error:'Введите сообщение до 120 символов'});return;
        }
        if (chat.length === 2) chat.shift();
        chat.push({name:author,text:line,expires:now+chatLifetime});
        chatRevision++;
      } else if (action !== 'read') {
        json(res,400,{error:'Неизвестное действие'});return;
      }
      replyChat(res,now);return;
    }
    const previous = players.get(token);
    if (previous && now - previous.seen <= idleLimit) previous.seen = now;
    update(now);
    if (action === 'join') {
      if (players.size >= maxPlayers) {json(res,409,{error:'Лобби заполнено'});return;}
      if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 40) {
        json(res,400,{error:'Нужно имя от 1 до 40 символов'});return;
      }
      const clean = name.trim();
      if ([...players.values(), ...(match?.entries ?? [])].some(p => p.name.toLowerCase() === clean.toLowerCase())) {
        json(res,409,{error:'Это игровое имя сейчас занято'});return;
      }
      const id = randomBytes(24).toString('hex');
      players.set(id,{token:id,name:clean,readyAt:null,seen:now,eliminated:false,spectator:!!tournament});
      json(res,200,{token:id,...state(id,now)});return;
    }
    const player = players.get(token);
    if (!player) {json(res,403,{error:'Сеанс истёк. Войдите в лобби заново'});return;}
    const playing = match?.entries.some(p => p.token === token);
    if (action === 'leave') {
      players.delete(token);
      json(res,200,{});return;
    }
    if (action === 'restart' && tournament?.finished) {
      tournament = null;
      lastMatch = null;
      for (const p of players.values()) {
        p.readyAt = null;
        p.eliminated = false;
        p.spectator = false;
      }
    }
    if (action === 'ready' && !playing && !tournament?.finished && !player.eliminated && !player.spectator) {
      player.readyAt = ready === true ? player.readyAt ?? now : null;
    }
    if (action === 'move') {
      if (!playing || match.phase !== 'choice' || now < match.start || now >= match.end
          || attempt !== match.attempt || ![0,1,2].includes(hand) || match.hands.has(token)) {
        json(res,409,{error:'Ход уже сделан или время истекло'});return;
      }
      match.hands.set(token,hand);
    }
    update(now);
    json(res,200,state(token,now));
  } catch {
    if (!res.headersSent && !res.destroyed) json(res,400,{error:'Некорректный запрос'});
  }
});
setInterval(()=>update(Date.now()),100).unref();
server.listen(Number(process.env.PORT || 8080),process.env.HOST || '127.0.0.1',()=>{
  console.log('SYNA Online, порт ' + server.address().port);
});
