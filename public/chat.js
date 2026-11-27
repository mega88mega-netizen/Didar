(() => {
  const get = id => document.getElementById(id);
  const list = get('chatLines');
  const form = get('chatForm');
  const input = get('chatText');
  const send = get('chatSend');
  let messages = [], revision = -1, expire, reading = false, sending = false;

  function render() {
    clearTimeout(expire);
    const now = performance.now();
    messages = messages.filter(message => message.expires > now);
    list.replaceChildren(...messages.map(message => {
      const row = document.createElement('li');
      const author = document.createElement('strong');
      author.textContent = message.name;
      row.append(author, document.createTextNode(' · ' + message.text));
      return row;
    }));
    if (messages.length) expire = setTimeout(render, Math.ceil(messages[0].expires - now));
  }

  async function chat(payload) {
    const started = performance.now();
    const response = await fetch('/api/chat', {
      method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store',
      body:JSON.stringify(payload), signal:AbortSignal.timeout(4000),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Сообщение не отправилось');
    if (data.revision < revision) return;
    // Apply an unchanged snapshot only if this is the first read. This avoids repeating announcements.
    if (data.revision === revision) return;
    revision = data.revision;
    messages = data.messages.map(message => ({ ...message, expires:started + message.remaining }));
    render();
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const name = localStorage.getItem('syna-name');
    const text = input.value.trim();
    if (sending || !name || !text) return;
    sending = send.disabled = true;
    get('chatError').textContent = '';
    try {
      await chat({action:'message', name, text});
      if (input.value.trim() === text) input.value = '';
    } catch {
      get('chatError').textContent = 'Сообщение не отправилось. Попробуйте ещё раз.';
    } finally { sending = send.disabled = false; }
  });

  setInterval(async () => {
    if (reading || document.hidden || get('game').hidden || get('modes').hidden) return;
    reading = true;
    try { await chat({action:'read'}); } catch {} finally { reading = false; }
  },500);
})();
