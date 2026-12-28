(() => {
  'use strict';
  const API_BASE = 'https://tornadomc.onrender.com';
  const state = document.getElementById('profile-state');
  const content = document.getElementById('profile-content');
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const formatted = value => number(value).toLocaleString('pl-PL');
  const date = value => {
    const time = number(value);
    return time ? new Date(time).toLocaleDateString('pl-PL', { year:'numeric', month:'2-digit', day:'2-digit' }) : '—';
  };
  const dateTime = value => {
    const time = number(value);
    if (!time) return '—';
    return new Date(time).toLocaleString('pl-PL', {
      day:'2-digit', month:'2-digit', year:'numeric',
      hour:'2-digit', minute:'2-digit', hour12:false
    }).replace(',', '');
  };
  const lastActivity = value => {
    const time = number(value);
    if (!time) return '—';
    const age = Date.now() - time;
    return age >= -30000 && age <= 60000 ? 'teraz' : dateTime(time);
  };
  const safeText = (element, value) => { if (element) element.textContent = value; };

  function showError(message) {
    state.textContent = message;
    state.classList.add('error');
    state.hidden = false;
  }

  function formatActivityTime(seconds) {
    // Aktywność jest prezentowana osobno dla każdego dnia kalendarzowego.
    // Nie pokazuj jednostki dni ani wartości przekraczającej długość jednego dnia.
    const total = Math.min(86399, Math.max(0, Math.floor(number(seconds))));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return hours + 'h ' + minutes + 'm';
  }

  function renderActivity(days) {
    const root = document.getElementById('activity-chart');
    root.replaceChildren();
    const byDate = new Map((Array.isArray(days) ? days : []).map(day => [day.date, number(day.seconds)]));
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const todayKey = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');
    const last7 = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(d.getDate() - offset);
      const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      last7.push({
        key,
        label: d.toLocaleDateString('pl-PL',{weekday:'short'}).replace('.',''),
        fullDate: d.toLocaleDateString('pl-PL',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}),
        seconds: byDate.get(key) || 0,
        minutes: Math.round((byDate.get(key)||0)/60)
      });
    }
    const max = Math.max(60, ...last7.map(day => day.minutes));
    for (const day of last7) {
      const column = document.createElement('div');
      column.className = 'activity-day';
      column.tabIndex = 0;
      const spentLabel = day.key === todayKey ? 'Dzisiaj spędzone: ' : 'Spędzono: ';
      column.dataset.tooltip = 'Statystyki z dnia ' + day.fullDate + '\n' + spentLabel + formatActivityTime(day.seconds);
      column.title = column.dataset.tooltip;
      column.setAttribute('aria-label', column.dataset.tooltip.replace('\n', '. '));

      const value = document.createElement('span');
      value.className = 'activity-value';
      value.textContent = day.minutes ? day.minutes+' min' : '—';
      const wrap = document.createElement('div');
      wrap.className = 'activity-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'activity-bar';
      bar.style.height = day.minutes ? Math.max(3,(day.minutes/max)*100)+'%' : '2px';
      wrap.append(bar);
      const label = document.createElement('span');
      label.className = 'activity-label';
      label.textContent = day.label;
      column.append(value,wrap,label);
      root.append(column);
    }
  }

  function renderRecentPlayers(elementId, events) {
    const root = document.getElementById(elementId);
    root.replaceChildren();
    const entries = Array.isArray(events) ? events.slice(0, 5) : [];
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'recent-empty';
      empty.textContent = '—';
      root.append(empty);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'recent-list';
    for (const entry of entries) {
      const item = document.createElement('li');
      const username = document.createElement('strong');
      username.textContent = String(entry && entry.username ? entry.username : 'Nieznany gracz');
      const timestamp = number(entry && entry.timestamp);
      const when = document.createElement('small');
      when.textContent = timestamp
        ? new Date(timestamp).toLocaleString('pl-PL', {day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})
        : '';
      item.append(username, when);
      list.append(item);
    }
    root.append(list);
  }

  function renderAchievements(p) {
    const achievements = [
      ['⚔','Pierwsza krew','Zdobądź pierwsze zabójstwo',p.kills>=1],
      ['Ⅰ','Początkujący wojownik','Zdobądź 10 zabójstw',p.kills>=10],
      ['Ⅱ','Doświadczony wojownik','Zdobądź 50 zabójstw',p.kills>=50],
      ['★','Legenda areny','Zdobądź 100 zabójstw',p.kills>=100],
      ['$','Pierwsze pieniądze','Zarób 1 pieniędz',p.money>=1],
      ['✦','Weteran','Spędź 10 godzin na serwerze',p.playtimeSeconds>=36000],
      ['▧','Niszczyciel','Zniszcz 1000 bloków',p.blocksBroken>=1000],
      ['◆','Łowca potworów','Pokonaj 100 mobów',p.mobKills>=100],
      ['▧','Budowniczy','Postaw 500 bloków',p.blocksPlaced>=500]
    ];
    const root = document.getElementById('achievements'); root.replaceChildren();
    for (const [icon,title,description,unlocked] of achievements) {
      const card=document.createElement('div'); card.className='achievement'+(unlocked?' unlocked':'');
      const symbol=document.createElement('span'); symbol.className='achievement-icon'; symbol.textContent=icon;
      const text=document.createElement('span'); const strong=document.createElement('strong'); strong.textContent=title;
      const small=document.createElement('small'); small.textContent=description; text.append(strong,small); card.append(symbol,text); root.append(card);
    }
  }

  let lastRenderedUpdate = null;
  let requestInProgress = false;
  const AUTO_UPDATE_MS = 5000;

  function render(p) {
    lastRenderedUpdate = number(p.updatedAt);
    state.classList.remove('error');
    document.title=p.username+' — Profil TornadoMC';
    safeText(document.getElementById('player-username'),p.username);
    document.getElementById('player-skin').src='https://mc-heads.net/body/'+encodeURIComponent(p.uuid)+'/180';
    safeText(document.getElementById('first-joined'),'Pierwsze wejście: '+dateTime(p.firstJoined));
    safeText(document.getElementById('last-seen'),'Ostatnia aktywność: '+lastActivity(p.lastSeen));
    safeText(document.getElementById('kills'),formatted(p.kills));
    safeText(document.getElementById('deaths'),formatted(p.deaths));
    const kd=p.deaths>0?p.kills/p.deaths:p.kills;
    safeText(document.getElementById('kd'),kd.toFixed(2).replace('.',','));
    safeText(document.getElementById('best-streak'),formatted(p.bestKillstreak));
    safeText(document.getElementById('current-streak'),formatted(p.killstreak));
    const totalHours=Math.floor(number(p.playtimeSeconds)/3600);
    const days=Math.floor(totalHours/24), hours=totalHours%24;
    safeText(document.getElementById('playtime'),days.toLocaleString('pl-PL')+' d '+hours+' h');
    safeText(document.getElementById('money'),p.money===null||p.money===undefined?'—':number(p.money).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2}));
    safeText(document.getElementById('blocks-broken'),formatted(p.blocksBroken));
    safeText(document.getElementById('blocks-placed'),formatted(p.blocksPlaced));
    safeText(document.getElementById('mob-kills'),formatted(p.mobKills));
    safeText(document.getElementById('updated-at'),date(p.updatedAt));
    renderActivity(p.dailyActivity);
    renderAchievements(p);
    renderRecentPlayers('recent-victims', p.recentVictims);
    renderRecentPlayers('recent-killers', p.recentKillers);
    state.hidden=true; content.hidden=false;
  }

  async function load() {
    if (requestInProgress) return;
    requestInProgress = true;
    try {
      const response=await fetch(API_BASE+'/api/minecraft/my-profile',{
        method:'GET',
        credentials:'include',
        cache:'no-store',
        headers:{'Accept':'application/json'}
      });
      const data=await response.json().catch(()=>({}));
      if(response.status===401 || response.status===403) {
        content.hidden = true;
        showError(response.status===401
          ? 'Zaloguj się do konta TornadoMC, aby zobaczyć swój profil Minecraft.'
          : (data.error||'To konto nie ma połączonego konta Minecraft.'));
        return;
      }
      if(!response.ok) throw new Error(data.error||'Nie udało się pobrać statystyk i ekwipunku.');
      if(!data.profile) throw new Error('API nie zwróciło danych Twojego profilu.');

      // Nie przebudowuj widoku, jeśli plugin nie wysłał jeszcze nowszego snapshotu.
      const serverUpdate = number(data.profile.updatedAt);
      if (lastRenderedUpdate === null || serverUpdate !== lastRenderedUpdate) {
        render(data.profile);
      }
    } catch(error) {
      // Brak sesji lub odłączenie konta natychmiast ukrywa prywatne dane.
      if (/Zaloguj się/.test(error.message||'')) {
        content.hidden = true;
        showError(error.message);
      } else if (content.hidden) {
        showError(error.message||'Nie udało się połączyć z serwerem.');
      }
      // Przy chwilowym błędzie sieci nie kasuj ostatniego poprawnego widoku.
    } finally {
      requestInProgress = false;
      window.setTimeout(load, AUTO_UPDATE_MS);
    }
  }

  load();
})();
