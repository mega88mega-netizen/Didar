(() => {
  const get = id => document.getElementById(id);
  const icons = ['✊','✌️','✋'];
  const sessionKey = 'syna-online-session';
  const profileKey = 'syna-player-profile';
  const starsKey = 'syna-player-stars';
  let visible = false, token = sessionStorage.getItem(sessionKey), snapshot = null;
  let busy = false, submitted = null, error = '';
  let skew = 0, polling = false, spinFrame = 0, celebrated = false;

  async function call(action, fields = {}, id = token) {
    const sent = Date.now();
    const response = await fetch('/api/lobby', {
      method:'POST', headers:{'Content-Type':'application/json'},
      cache:'no-store', body:JSON.stringify({action, token:id, ...fields}),
      signal:AbortSignal.timeout(4000),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), {status: response.status});
    if (data.now) skew = data.now - (sent + Date.now()) / 2;
    return data;
  }

  function accept(data) {
    if (snapshot && data.now < snapshot.now) return;
    snapshot = data;
    if (Number.isSafeInteger(data.selfStars) && data.selfStars > savedStars()) {
      localStorage.setItem(starsKey, String(data.selfStars));
    }
  }

  async function request(action, fields) {
    if (busy || !visible || (!token && action !== 'join')) return;
    busy = true;
    try {
      const data = await call(action, fields);
      if (data.token) {
        token = data.token;
        sessionStorage.setItem(sessionKey, token);
        if (data.profile) localStorage.setItem(profileKey, data.profile);
      }
      accept(data);
      error = '';
    } catch (problem) {
      if (problem.status === 403) {
        token = snapshot = null;
        sessionStorage.removeItem(sessionKey);
        queueMicrotask(join);
      }
      error = problem.status ? problem.message : 'Связь с сервером прервалась';
    } finally {
      busy = false;
      if (visible) render();
    }
  }

  function savedStars() {
    const stars = Number(localStorage.getItem(starsKey));
    return Number.isSafeInteger(stars) && stars >= 0 ? stars : 0;
  }

  function join() {
    const player = localStorage.getItem('syna-name');
    if (player) void request('join', {name:player,profile:localStorage.getItem(profileKey),stars:savedStars()});
  }

  function connect() {
    if (visible) return;
    visible = true;
    get('online').hidden = false;
    if (token) void request('state'); else join();
  }

  function render() {
    const s = snapshot;
    const own = s?.players.find(p => p.name === s.self);
    get('onlineRetry').hidden = !!token || !error;
    get('onlineRestart').hidden = !s?.tournament?.finished;
    get('onlineStatus').textContent = error || (!s ? 'Подключение…'
      : s.tournament?.finished ? (s.tournament.winner ? '🏆 Победитель — ' + s.tournament.winner + '! Поздравляем!' : 'Турнир завершён')
      : own?.eliminated ? 'Вы выбыли. Можно наблюдать.'
      : own?.spectator ? 'Вы зритель до следующего турнира.'
      : s.match ? (s.match.playing ? 'Вы в игре' : 'Вы наблюдаете матч')
      : '');
    if (s?.tournament?.winner && !celebrated) {
      celebrated = true;
      celebrate();
    } else if (!s?.tournament?.finished) celebrated = false;
    const tbody = get('onlinePlayers');
    // Keep the focused checkbox in place while a heartbeat refreshes the roster.
    const rows = new Map([...tbody.rows].map(row => [row.dataset.name,row]));
    for (const p of s?.players ?? []) {
      let row = rows.get(p.name);
      if (!row) {
        row = tbody.insertRow();
        row.dataset.name = p.name;
        row.insertCell();
        row.insertCell();
        row.insertCell();
      }
      rows.delete(p.name);
      row.cells[0].textContent = p.name + (p.stars ? ' ⭐ ' + p.stars : '');
      row.cells[1].textContent = p.points + ' б.';
      const cell = row.cells[2];
      const self = p.name === s.self;
      const canReady = self && !p.playing && !p.eliminated && !p.spectator && !s.tournament?.finished;
      if (!cell.firstElementChild) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.onchange = () => void request('ready',{ready:input.checked});
        const status = document.createElement('small');
        cell.append(input, status);
      }
      const checkbox = cell.firstElementChild;
      checkbox.checked = p.ready || p.playing;
      checkbox.disabled = !canReady;
      checkbox.setAttribute('aria-label', self ? 'Готов к матчу' : 'Готовность: ' + p.name);
      cell.lastElementChild.textContent = p.eliminated ? 'Выбыл' : p.spectator ? 'Зритель' : '';
    }
    for (const row of rows.values()) row.remove();

    const match = s?.match;
    get('game').classList.toggle('online-match', !!match);
    get('onlineMatch').hidden = !match;
    if (!match) { renderClock(); return; }
    get('onlineRound').textContent = match.duel ? 'Дуэль за очко' : match.extra ? 'Решающий раунд' : 'Раунд ' + match.round + ' из 3';
    const scores = match.players.map(p => {
      const li = document.createElement('li');
      const hand = document.createElement('span');
      hand.className = 'online-player-hand';
      const shown = match.result?.hands.find(entry => entry.name === p.name);
      if (shown) {
        hand.textContent = shown.hand === null ? '—' : icons[shown.hand];
        hand.setAttribute('aria-label', shown.hand === null ? 'Ход пропущен' : ['Камень','Ножницы','Бумага'][shown.hand]);
      } else if (p.locked) {
        hand.dataset.spinning = 'true';
        hand.textContent = reducedMotion.matches ? '✓' : icons[spinFrame];
        hand.setAttribute('aria-label', 'Ход зафиксирован, жест скрыт');
      }
      li.append(document.createTextNode(p.name + ' ' + p.points + ' '), hand);
      return li;
    });
    get('onlineScore').replaceChildren(...scores);
    get('onlineResult').textContent = match.result
      ? match.result.hands.map(p=>p.name+' '+(p.hand===null?'—':icons[p.hand])).join(' · ')
        + ' · ' + (match.result.winner ? '+1 ' + match.result.winner : match.result.duel ? 'Дуэль: ' + match.result.duel.join(' и ') : 'Переигровка')
      : match.locked ? 'Ход зафиксирован' : '';
    renderClock();
  }

  function celebrate() {
    if (reducedMotion.matches) return;
    const colors = ['#f3cf76','#90dfd1','#ff8d9b','#fff'];
    for (let i=0;i<34;i++) {
      const piece = document.createElement('i');
      piece.className = 'champion-confetti';
      piece.setAttribute('aria-hidden','true');
      piece.style.backgroundColor = colors[i % colors.length];
      document.body.append(piece);
      const angle = i / 34 * Math.PI * 2;
      const distance = 75 + Math.random()*135;
      const x = Math.cos(angle)*distance, y = Math.sin(angle)*distance;
      if (!piece.animate) { piece.remove(); continue; }
      piece.animate([
        { transform:'translate(0,0) scale(.3)',opacity:1 },
        { offset:.55,transform:'translate('+x+'px,'+y+'px) rotate(180deg)',opacity:1 },
        { transform:'translate('+x+'px,'+(y+100)+'px) rotate(450deg)',opacity:0 },
      ],{duration:1100+Math.random()*350,easing:'ease-out'}).finished.finally(()=>piece.remove());
    }
  }

  function renderClock() {
    const match = snapshot?.match;
    if (!visible) return;
    const now = Date.now()+skew;
    const countdown = get('onlineCountdown');
    countdown.hidden = !snapshot?.countdown;
    if (!countdown.hidden) countdown.textContent = 'Старт вдвоём через ' + Math.max(0,Math.ceil((snapshot.countdown-now)/1000)) + ' с';
    if (!match) return;
    get('onlineClock').textContent = match.phase !== 'choice' ? ''
      : now < match.start ? 'Приготовьтесь' : String(Math.max(0,Math.ceil((match.end-now)/1000)));
    get('onlineHands').hidden = !match.playing || match.locked || submitted === match.start
      || match.phase !== 'choice' || now < match.start || now >= match.end;
  }

  document.addEventListener('syna-player-ready',connect);
  get('onlineRetry').onclick = join;
  get('onlineRestart').onclick = () => void request('restart');
  for (const button of get('onlineHands').children) {
    button.onclick = async () => {
      const match = snapshot?.match;
      if (!match || busy || get('onlineHands').hidden) return;
      submitted = match.start;
      renderClock();
      await request('move', {hand:Number(button.dataset.hand),attempt:match.attempt});
      submitted = null;
      renderClock();
    };
  }
  setInterval(async () => {
    if (!visible || !token || polling || busy) return;
    polling = true;
    try {
      const data = await call('state');
      accept(data);
      if (!busy) error = '';
    } catch (problem) {
      if (busy) return;
      if (problem.status === 403) {
        token = snapshot = null;
        sessionStorage.removeItem(sessionKey);
        queueMicrotask(join);
      }
      error = problem.status ? problem.message : 'Связь с сервером прервалась';
    } finally {
      polling = false;
      if (visible) render();
    }
  },500);
  setInterval(renderClock,80);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  setInterval(() => {
    if (!visible || document.hidden || reducedMotion.matches || snapshot?.match?.phase !== 'choice') return;
    const animated = get('onlineScore').querySelectorAll('[data-spinning]');
    if (!animated.length) return;
    spinFrame = (spinFrame + 1) % icons.length;
    for (const hand of animated) hand.textContent = icons[spinFrame];
  },40);
})();
