(() => {
  const get = id => document.getElementById(id);
  const icons = ['✊','✌️','✋'];
  const sessionKey = 'syna-online-session';
  let visible = false, token = sessionStorage.getItem(sessionKey), snapshot = null;
  let busy = false, submitted = null, error = '';
  let skew = 0, polling = false, spinFrame = 0;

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
    if (!snapshot || data.now >= snapshot.now) snapshot = data;
  }

  async function request(action, fields) {
    if (busy || !visible || (!token && action !== 'join')) return;
    busy = true;
    try {
      const data = await call(action, fields);
      if (data.token) {
        token = data.token;
        sessionStorage.setItem(sessionKey, token);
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

  function join() {
    const player = localStorage.getItem('syna-name');
    if (player) void request('join', {name:player});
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
      : s.tournament?.finished ? (s.tournament.winner ? '🏆 Победитель · ' + s.tournament.winner : 'Турнир завершён')
      : own?.eliminated ? 'Вы выбыли. Можно наблюдать.'
      : own?.spectator ? 'Вы зритель до следующего турнира.'
      : s.match ? (s.match.playing ? 'Вы в игре' : 'Вы наблюдаете матч')
      : '');
    const tbody = get('onlinePlayers');
    // Keep the focused checkbox in place while a heartbeat refreshes the roster.
    const rows = new Map([...tbody.rows].map(row => [row.dataset.name,row]));
    for (const p of s?.players ?? []) {
      let row = rows.get(p.name);
      if (!row) {
        row = tbody.insertRow();
        row.dataset.name = p.name;
        row.insertCell().textContent = p.name;
        row.insertCell();
      }
      rows.delete(p.name);
      const cell = row.cells[1];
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
    if (!match) return;
    get('onlineSelf').hidden = !match.playing;
    get('onlineSelf').textContent = s.self;
    get('onlineRound').textContent = match.extra ? 'Решающий раунд' : 'Раунд ' + match.round + ' из 3';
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
        + ' · ' + (match.result.winner ? '+1 ' + match.result.winner : 'Переигровка')
      : match.locked ? 'Ход зафиксирован' : '';
    renderClock();
  }

  function renderClock() {
    const match = snapshot?.match;
    if (!visible || !match) return;
    const now = Date.now()+skew;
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
