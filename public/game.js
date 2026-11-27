const get = id => document.getElementById(id);
const icons = ['✊','✌️','✋'];
const diceSymbols = ['⚀','⚁','⚂','⚃','⚄','⚅'];
const pips = [[],[5],[1,9],[1,5,9],[1,3,7,9],[1,3,5,7,9],[1,3,4,6,7,9]];
const landing = [[0,0],[90,0],[0,-90],[0,90],[-90,0],[0,180]];
const hands = Array.from(get('hands').children);
let name = localStorage.getItem('syna-name') || '';
let roll = JSON.parse(localStorage.getItem('syna-roll') || 'null');
const whatsappRoundKey = 'syna-whatsapp-round';
let whatsappRound;
try { whatsappRound = JSON.parse(localStorage.getItem(whatsappRoundKey) || 'null'); } catch {}
if (!whatsappRound || !Number.isInteger(whatsappRound.hand) || !icons[whatsappRound.hand]
    || !Number.isFinite(whatsappRound.until)) whatsappRound = null;

let mode = 'whatsapp', selection = whatsappRound?.hand ?? null, round, mega, playerScore, megaScore, finished, deadline, result;
let handTimer, diceTimer, retryTimer = null, animation = null, pointFlight = null;

function fill(face, value) {
  for (const index of pips[value]) {
    const dot = document.createElement('i');
    dot.className = 'pip';
    dot.style.gridArea = Math.ceil(index/3) + ' / ' + ((index-1)%3+1);
    face.append(dot);
  }
}
fill(document.querySelector('.badge-die'), 5);
for (const id of ['die1','die2']) {
  const cube = get(id);
  cube.className = 'cube';
  for (let value=1;value<=6;value++) {
    const face = document.createElement('div');
    face.className = 'die';
    fill(face, value);
    cube.append(face);
  }
}

function shuffle(moveEveryHand = false) {
  if (moveEveryHand) {
    const hands = get('hands');
    const offset = Math.random() < 0.5 ? 1 : 2;
    const order = [...hands.children];
    hands.append(...order.slice(offset), ...order.slice(0, offset));
    return;
  }
  const list = [...get('hands').children];
  const before = list.map(hand => hand.dataset.hand).join('');
  do {
    for (let i=list.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [list[i],list[j]]=[list[j],list[i]];
    }
  } while (list.map(hand=>hand.dataset.hand).join('')===before);
  get('hands').append(...list);
}
function show() {
  const active = mode === 'mega';
  get('setup').hidden = !!name;
  get('modes').hidden = !name;
  get('board').hidden = !name || mode === 'dice';
  get('dice').hidden = !name || mode !== 'dice';
  get('diceMode').setAttribute('aria-pressed', mode === 'dice');
  get('megaMode').setAttribute('aria-pressed', active);
  get('board').classList.toggle('mega', active);
  get('player').textContent = name;
  get('opponent').hidden = !active;
  get('scoreboard').hidden = !active;
  get('timer').hidden = !active || finished;
  get('hands').hidden = active ? finished : selection !== null;
  get('selected').hidden = active ? !finished : selection === null;
  get('selected').textContent = selection === null ? '—' : icons[selection];
  get('result').hidden = !active || !finished || !result;
  get('result').textContent = active && finished ? result : '';
  get('shareHand').hidden = active || selection === null;
  get('handShareStatus').textContent = '';
  if (active) {
    get('opponentHand').textContent = icons[mega];
    get('round').textContent = 'Раунд ' + round + ' из 3';
    get('megaScore').textContent = megaScore;
    get('playerScore').textContent = playerScore;
    get('scoreName').textContent = name;
    if (!finished) get('timer').textContent = String(Math.max(0, Math.ceil((deadline-performance.now())/1000)));
  }
}
get('intro').onclick = () => {
  get('intro').hidden = true;
  get('game').hidden = false;
  show();
  if (name) document.dispatchEvent(new Event('syna-player-ready'));
};
get('setup').onsubmit = e => {
  e.preventDefault();
  name = get('name').value.trim();
  if (!name) return;
  localStorage.setItem('syna-name', name);
  shuffle();
  show();
  document.dispatchEvent(new Event('syna-player-ready'));
};
function switchMode(next) {
  clearInterval(handTimer); clearInterval(diceTimer);
  pointFlight?.cancel(); pointFlight = null;
  clearTimeout(retryTimer); retryTimer = null;
  mode = mode === next ? 'whatsapp' : next;
  selection = mode === 'whatsapp' ? whatsappRound?.hand ?? null : null;
  get('diceShareStatus').textContent = '';
  if (mode === 'mega') {
    round = 1; playerScore = megaScore = 0;
    beginRound();
  } else {
    show();
    if (mode === 'dice') {
      if (!roll || Date.now() >= roll.at+60000) throwDice(); else updateDice();
      diceTimer = setInterval(updateDice, 125);
    }
  }
}
get('megaMode').onclick = () => switchMode('mega');
get('diceMode').onclick = () => switchMode('dice');
function beginRound() {
  shuffle(true);
  selection = null; finished = false;
  mega = Math.floor(Math.random()*3); deadline = performance.now()+3000;
  show();
  handTimer = setInterval(() => {
    const left = deadline-performance.now();
    if (left<=0) { endRound(null); return; }
    mega=(mega+1+Math.floor(Math.random()*2))%3;
    get('opponentHand').textContent=icons[mega];
    get('timer').textContent=Math.ceil(left/1000);
  },40);
}
function endRound(value) {
  if (finished) return;
  clearInterval(handTimer);
  selection = performance.now() < deadline ? value : null;
  finished = true;
  result = '';
  if (selection === mega) {
    result = 'Переигровка раунда';
    show();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (mode === 'mega') beginRound();
    }, 750);
    return;
  }
  const playerWon = selection !== null && (mega - selection + 3) % 3 === 1;
  show();
  animatePoint(playerWon);
}

function finishScore() {
  if (round === 3) {
    result = playerScore > megaScore ? '🎉 Вы выиграли!' : '😢 Мега выиграл';
  }
  show();
}

function animatePoint(playerWon) {
  const target = get(playerWon ? 'playerScore' : 'megaScore');
  const from = get(playerWon ? 'selected' : 'opponentHand').getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2 + (playerWon ? 12 : -12);
  const dx = to.left + to.width / 2 - x;
  const dy = to.top + to.height / 2 - y;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const addPoint = () => {
    if (playerWon) playerScore++; else megaScore++;
    finishScore();
    if (!reduced && target.animate) {
      target.animate([{ transform: 'scale(1.32)' }, { transform: 'scale(1)' }], { duration: 210 });
    }
  };
  if (reduced || !target.animate) { addPoint(); return; }

  const point = document.createElement('span');
  point.className = 'point-fly';
  point.textContent = '+1';
  point.setAttribute('aria-hidden', 'true');
  point.style.left = x + 'px';
  point.style.top = y + 'px';
  document.body.append(point);
  const flight = point.animate([
    { transform: 'translate(-50%, -50%) scale(.45) rotate(-20deg)', opacity: 0 },
    { offset: 0.21, transform: 'translate(-50%, -50%) scale(1.13) rotate(9deg)', opacity: 1 },
    { offset: 0.66, transform: 'translate(calc(-50% + ' + dx * 0.55 + 'px), calc(-50% + ' + (dy * (playerWon ? 0.78 : 0.43)) + 'px)) rotate(-14deg)', opacity: 1 },
    { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(.35) rotate(12deg)', opacity: 0.2 },
  ], { duration: 640, easing: 'ease-in-out' });
  pointFlight = flight;
  flight.finished.then(() => {
    if (pointFlight !== flight) return;
    pointFlight = null;
    addPoint();
  }, () => {}).finally(() => point.remove());
}
for (const hand of hands) {
  hand.onclick = event => {
    event.stopPropagation();
    const value=Number(hand.dataset.hand);
    if (mode==='mega') endRound(value);
    else if (!whatsappRound) {
      selection = value;
      whatsappRound = { hand: value, until: Date.now() + 12000 };
      localStorage.setItem(whatsappRoundKey, JSON.stringify(whatsappRound));
      show();
    }
  };
}
get('game').onclick = event => {
  if (event.target.closest('button,input,form,#online,#onlineMatch,#playerChat') || !name) return;
  if (mode==='mega' && finished && !pointFlight && retryTimer === null && round<3) { round++; beginRound(); }
  else if (mode === 'whatsapp' && whatsappRound && Date.now() >= whatsappRound.until) {
    whatsappRound = null;
    localStorage.removeItem(whatsappRoundKey);
    selection = null;
    shuffle();
    show();
  }
};
function randomDie() {
  const values = new Uint8Array(1);
  do { crypto.getRandomValues(values); } while (values[0] >= 252);
  return values[0]%6+1;
}
function throwDice() {
  const at=Date.now();
  if (roll && at<roll.at+60000) return;
  roll={at, values:[randomDie(),randomDie()]};
  localStorage.setItem('syna-roll',JSON.stringify(roll));
  get('diceShareStatus').textContent='';
  updateDice();
  animation=roll.values.map((value,i) => {
    const [x,y]=landing[value-1];
    const sign=i===0?-1:1;
    const rotation='rotateX('+x+'deg) rotateY('+y+'deg)';
    return get(i===0?'die1':'die2').animate([
      {offset:0,transform:'translateY(-110vh) rotateX('+(x+540*sign)+'deg) rotateY('+(y+630*sign)+'deg)'},
      {offset:.47,transform:'translateY(0) rotateX('+(x+180*sign)+'deg) rotateY('+(y+240*sign)+'deg)'},
      {offset:.60,transform:'translateY(-60px) rotateX('+(x+135*sign)+'deg) rotateY('+(y+155*sign)+'deg)'},
      {offset:.73,transform:'translateY(0) rotateX('+(x+70*sign)+'deg) rotateY('+(y+90*sign)+'deg)'},
      {offset:.82,transform:'translateY(-22px) rotateX('+(x+40*sign)+'deg) rotateY('+(y+50*sign)+'deg)'},
      {offset:1,transform:rotation}
    ],{duration:1180,delay:i*65,fill:'none'});
  });
  const current=animation;
  Promise.allSettled(current.map(item=>item.finished)).then(()=>{
    if (animation===current) animation=null;
    if (mode==='dice') updateDice();
  });
  updateDice();
}
function updateDice() {
  if (!roll) return;
  const seconds=Math.max(0,Math.ceil((roll.at+60000-Date.now())/1000));
  const rolling=animation!==null;
  roll.values.forEach((value,i)=>{
    const [x,y]=landing[value-1];
    get(i===0?'die1':'die2').style.transform='rotateX('+x+'deg) rotateY('+y+'deg)';
  });
  get('total').textContent=rolling?'':'Сумма: '+(roll.values[0]+roll.values[1]);
  get('shareDice').hidden=rolling;
  get('reroll').disabled=seconds>0;
  get('reroll').textContent=seconds>0?'Следующий бросок через '+seconds+' с':'Бросить снова';
}
get('reroll').onclick=throwDice;
async function share(text,id) {
  try {
    if (navigator.share) { await navigator.share({text}); return; }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      get(id).textContent='Скопировано. Вставьте сообщение в WhatsApp.';
      return;
    }
  } catch (error) { if (error.name==='AbortError') return; }
  get(id).textContent=text;
}
get('shareHand').onclick=()=>share(name+' '+icons[selection],'handShareStatus');
get('shareDice').onclick=()=>share(name+' '+roll.values.map(value=>diceSymbols[value-1]).join(' ')+' = '+(roll.values[0]+roll.values[1]),'diceShareStatus');
