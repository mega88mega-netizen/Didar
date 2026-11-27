import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';

const playWindow = 3000, resultTime = 2000, idleLimit = 18000;
const maxPlayers = 20, seats = 3, matchRounds = 3, readyGrace = 5000;
const profilePattern = /^[0-9a-f]{48}$/;
let lastAward = null;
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

function newAttempt(start, duel = null) {
  match.duel = duel;
  match.phase = 'choice';
  match.start = start;
  match.end = start + playWindow;
  match.attempt++;
  match.hands = new Map();
  match.result = null;
}

function resolveHands(hands) {
  const made = [...hands.entries()];
  if (made.length <= 1) return {winner:made[0]?.[0] ?? null, duel:null};
  if (new Set(made.map(([,hand])=>hand)).size === 1) return {winner:null, duel:null};
  const winners = made.filter(([id, hand]) => made.every(([other, move]) =>
    id === other || hand === move || (move - hand + 3) % 3 === 1)).map(([id])=>id);
  if (winners.length === 1) return {winner:winners[0], duel:null};
  // Rock, scissors and paper form a cycle. Draw two participants for the deciding duel.
  const drawExcluded = winners.length === 2 ? -1 : randomInt(made.length);
  return {winner:null, duel:winners.length === 2 ? winners : made.map(([id])=>id)
    .filter((_, index) => index !== drawExcluded)};
}

function finishTournament(winner) {
  tournament = { finished:true, winner:winner?.name ?? null };
  if (!winner) return;
  winner.stars = Math.min(Number.MAX_SAFE_INTEGER, winner.stars + 1);
  lastAward = { profile:winner.profile, stars:winner.stars };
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

function eligiblePlayers() {
  return [...players.values()].filter(p => !p.eliminated && !p.spectator);
}

function seatsNeeded(eligible) {
  return Math.max(2, Math.min(seats, eligible.length));
}

function update(now) {
  removeExpiredChat(now);
  for (const [token, p] of players) {
    if (now - p.seen > idleLimit) players.delete(token);
  }
  if (match && match.entries.every(p => !players.has(p.token))) finishMatch(null);
  if (match?.phase === 'choice' && (now >= match.end || match.hands.size === (match.duel?.length ?? match.entries.length))) {
    const {winner, duel} = resolveHands(match.hands);
    if (winner) {
      match.entries.find(p => p.token === winner).points++;
      const winningPlayer = players.get(winner);
      if (winningPlayer) winningPlayer.points++;
      match.decided++;
    }
    match.nextDuel = winner ? null : duel ?? match.duel;
    match.result = {
      duel:match.nextDuel?.map(id=>match.entries.find(p=>p.token===id).name) ?? null,
      winner: match.entries.find(p => p.token === winner)?.name ?? null,
      hands: match.entries.map(p => ({ name: p.name, hand: match.hands.get(p.token) ?? null })),
    };
    match.phase = 'result';
    match.next = Math.min(now, match.end) + resultTime;
  }
  if (match?.phase === 'result' && now >= match.next) {
    const ranked = [...match.entries].sort((a, b) => b.points - a.points);
    if (match.decided >= matchRounds && ranked[0].points > ranked[1].points) finishMatch(ranked[0]);
    else newAttempt(match.next,match.nextDuel);
  }
  const eligible = eligiblePlayers();
  if (!match && tournament && !tournament.finished && eligible.length <= 1) {
    finishTournament(eligible[0]);
  }
  if (!match && !tournament?.finished) {
    const needed = seatsNeeded(eligible);
    const waiting = readyPlayers(eligible);
    const limit = waiting.length >= needed ? needed
      : waiting.length === 2 && now - waiting[1].readyAt >= readyGrace ? 2 : 0;
    if (limit) {
      waiting.splice(limit);
      tournament ??= { finished:false, winner:null };
      match = { entries: waiting.map(p => ({ token:p.token, name:p.name, points:0 })), attempt:0, decided:0 };
      for (const p of waiting) p.readyAt = null;
      newAttempt(now + 1000);
    }
  }
}

function readyPlayers(eligible) {
  return eligible.filter(p=>p.readyAt !== null).sort((a,b)=>a.readyAt-b.readyAt);
}

function state(token, now) {
  const eligible = eligiblePlayers();
  const waiting = readyPlayers(eligible);
  const countdown = !match && !tournament?.finished && eligible.length > 2 && waiting.length === 2
    ? waiting[1].readyAt + readyGrace : null;
  return {
    now, capacity:maxPlayers, self:players.get(token).name, selfStars:players.get(token).stars, lastMatch, tournament,
    needed:seatsNeeded(eligible), countdown,
    players:[...players.values()].map(p => ({
      name:p.name, ready:p.readyAt !== null, eliminated:p.eliminated, spectator:p.spectator, points:p.points, stars:p.stars,
      playing:match?.entries.some(entry => entry.token === p.token) ?? false,
    })),
    match:match && {
      phase:match.phase, start:match.start, end:match.end, attempt:match.attempt,
      round:Math.min(matchRounds, match.decided + Number(!match.result?.winner)),
      extra:match.decided >= matchRounds && match.entries.every(p => p.points === match.entries[0].points),
      players:match.entries.map(({ token:id, name, points }) => ({ name, points, locked:match.hands.has(id) })),
      playing:match.entries.some(p => p.token === token) && (!match.duel || match.duel.includes(token)),
      duel:!!match.duel,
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
    const { action, name, token, ready, hand, attempt, text, profile, stars } = await parse(req);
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
      const profileId = typeof profile === 'string' && profilePattern.test(profile)
        ? profile : randomBytes(24).toString('hex');
      if ([...players.values()].some(p=>p.profile === profileId)) {
        json(res,409,{error:'Этот профиль уже в лобби'});return;
      }
      const id = randomBytes(24).toString('hex');
      const browserStars = Number.isSafeInteger(stars) && stars >= 0 ? stars : 0;
      const currentStars = lastAward?.profile === profileId ? Math.max(browserStars,lastAward.stars) : browserStars;
      players.set(id,{token:id,profile:profileId,name:clean,points:0,stars:currentStars,readyAt:null,seen:now,eliminated:false,spectator:!!tournament});
      json(res,200,{token:id,profile:profileId,...state(id,now)});return;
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
        p.points = 0;
        p.eliminated = false;
        p.spectator = false;
      }
    }
    if (action === 'ready' && !playing && !tournament?.finished && !player.eliminated && !player.spectator) {
      player.readyAt = ready === true ? player.readyAt ?? now : null;
    }
    if (action === 'move') {
      if (!playing || (match.duel && !match.duel.includes(token)) || match.phase !== 'choice' || now < match.start || now >= match.end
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
