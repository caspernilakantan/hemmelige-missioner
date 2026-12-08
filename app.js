/* =========================================================
   Hemmelige Missioner – app
   Alt kører i browseren. Tildelingen gemmes i localStorage.
   ========================================================= */
(function () {
  'use strict';

  // ---------- Konfiguration ----------
  // De faste missioner. Værten kan tilføje sine egne oven i dem.
  const MISSIONS = [
    'Du skal holde en person tale hvor du indrager alle/taler dirikte til alle',
    'Du skal hælde på din sidemands glas hver gang det er halvt tomt',
    'Kig på din højre makkers kæbe eller pande hver gang I snakker sammen',
    'Grin hysterisk meget af en joke du selv fortæller så du aldrig bliver færdig med joken',
    'Brug gåseøjne når du omtaler den andens karriere eller hobbyer',
    'Fortæl vilde fiktive sex historier',
    'Bliv fornærmet over en ukontroversiel mening',
    'Giv en kompliment men afslut med at sige “no offense”',
    'Hold en tale på mindst 3 min og et selv valgt emne',
    'Sig “astrolog” mindst 10 gange under middagen',
  ];
  const MAX_CUSTOM_MISSIONS = 10;
  const MAX_MISSION_LENGTH = 120;
  // Hver spiller får sin egen mission, så der kan højst være lige så mange
  // spillere som missioner. Med færre spillere bruges et tilfældigt udvalg.
  const MIN_PLAYERS = 2;
  const ABSOLUTE_MAX_PLAYERS = MISSIONS.length + MAX_CUSTOM_MISSIONS;
  const DEFAULT_PLAYERS = MISSIONS.length;
  const STORAGE_KEY = 'hemmelige-missioner:v1';
  const MIN_PIN_LENGTH = 4;
  const ONLINE_URL = 'https://caspernilakantan.github.io/hemmelige-missioner/';
  // Læg et billede med et af disse navne i samme mappe som index.html
  const BACKGROUND_FILES = ['tivoli.jpg', 'tivoli.jpeg', 'tivoli.png', 'tivoli.webp'];

  // ---------- Missioner ----------
  // "|" bruges som skilletegn i delingslinket, så det erstattes her
  const normalizeMission = (text) =>
    String(text).replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, MAX_MISSION_LENGTH);
  const missionKey = (text) => normalizeMission(text).toLocaleLowerCase('da');

  function sanitizeCustomMissions(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set(MISSIONS.map(missionKey));
    const out = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const text = normalizeMission(item);
      const key = missionKey(text);
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push(text);
      if (out.length >= MAX_CUSTOM_MISSIONS) break;
    }
    return out;
  }

  // Alle missioner, der kan trækkes: de faste + værtens egne
  const missionPool = () => MISSIONS.concat(state.customMissions);
  const maxPlayers = () => missionPool().length;

  // ---------- Tilstand ----------
  function emptyState(players = DEFAULT_PLAYERS, customMissions = []) {
    return { names: Array(players).fill(''), assignment: null, pin: '', customMissions };
  }

  const isValidPlayerCount = (n) => Number.isInteger(n) && n >= MIN_PLAYERS && n <= ABSOLUTE_MAX_PLAYERS;

  // assignment[i] = missionsteksten til gæst nr. i + 1 (alle forskellige).
  // Teksten gemmes direkte, så det ikke ødelægger en tildeling, hvis
  // værten senere retter eller sletter en af sine egne missioner.
  function isValidAssignment(a, players) {
    return Array.isArray(a) &&
      a.length === players &&
      a.every((m) => typeof m === 'string' && m.trim() !== '') &&
      new Set(a).size === a.length;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      const s = JSON.parse(raw) || {};
      const saved = Array.isArray(s.names) ? s.names : [];
      const players = isValidPlayerCount(saved.length) ? saved.length : DEFAULT_PLAYERS;
      const names = Array.from({ length: players }, (_, i) => (typeof saved[i] === 'string' ? saved[i] : ''));

      let assignment = s.assignment;
      // Ældre versioner gemte et nummer i den faste liste i stedet for teksten
      if (Array.isArray(assignment) && assignment.every((v) => Number.isInteger(v))) {
        assignment = assignment.map((i) => MISSIONS[i]);
      }
      return {
        names,
        assignment: isValidAssignment(assignment, players) ? assignment : null,
        pin: typeof s.pin === 'string' ? s.pin : '',
        customMissions: sanitizeCustomMissions(s.customMissions),
      };
    } catch {
      return emptyState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      toast('Kunne ikke gemme i browseren');
    }
  }

  let state = loadState();
  let hostUnlocked = false; // kun i hukommelsen – låses ved genindlæsning

  // ---------- Tilfældig fordeling ----------
  function randomInt(max) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  }

  function shuffled(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // Ny fordeling for `players` spillere, garanteret forskellig fra den forrige
  function newAssignment(players, previous) {
    const pool = missionPool();
    if (players > pool.length) throw new Error('Der er flere spillere end missioner');
    const comparable = previous && previous.length === players;
    let next;
    do {
      next = shuffled(pool).slice(0, players);
    } while (comparable && next.every((v, i) => v === previous[i]));
    return next;
  }

  // ---------- Delingslink ----------
  // Hele tildelingen pakkes ind i linket (efter #), så gæsternes egne
  // telefoner kan vise deres mission uden en server. Indholdet er let
  // tilsløret, så det ikke kan læses direkte i adresselinjen.
  const SHARE_SECRET = new TextEncoder().encode('tivoli-hemmelige-missioner');

  function xorBytes(bytes) {
    return bytes.map((b, i) => b ^ SHARE_SECRET[i % SHARE_SECRET.length]);
  }

  function toBase64Url(bytes) {
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(str) {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }

  // Kompakt format (kort link = lille QR-kode):
  // "3|<kode>|<navn 1>|…|<navn N>|<mission 1>|…|<mission N>"
  // En fast mission skrives som "b<nr>", en egen mission som "c<tekst>".
  // (Format "2" fra tidligere links kan stadig læses.)
  const SEP = '|';
  const clean = (str) => str.split(SEP).join('');

  function encodeMissionRef(text) {
    const i = MISSIONS.indexOf(text);
    return i >= 0 ? `b${i}` : `c${clean(text)}`;
  }

  function decodeMissionRef(ref) {
    if (/^b\d+$/.test(ref)) return MISSIONS[Number(ref.slice(1))] ?? null;
    if (ref.startsWith('c')) return normalizeMission(ref.slice(1)) || null;
    return null;
  }

  function encodeShare(s) {
    const text = ['3', clean(s.pin), ...s.names.map(clean), ...s.assignment.map(encodeMissionRef)].join(SEP);
    return toBase64Url(xorBytes(new TextEncoder().encode(text)));
  }

  function decodeShare(code) {
    try {
      const parts = new TextDecoder().decode(xorBytes(fromBase64Url(code))).split(SEP);
      let names, assignment, pin;
      if (parts[0] === '3') {
        const players = (parts.length - 2) / 2;
        if (!isValidPlayerCount(players)) return null;
        pin = parts[1];
        names = parts.slice(2, 2 + players);
        assignment = parts.slice(2 + players).map(decodeMissionRef);
      } else if (parts[0] === '2') {
        const players = parts.length - 3;
        if (!isValidPlayerCount(players) || !/^\d+$/.test(parts[1])) return null;
        pin = parts[2];
        names = parts.slice(3);
        assignment = Array.from(parts[1], (d) => MISSIONS[Number(d)] ?? null);
      } else {
        return null;
      }
      if (!isValidAssignment(assignment, names.length)) return null;
      return { names, assignment, pin };
    } catch {
      return null;
    }
  }

  function shareUrl() {
    return `${location.href.split('#')[0]}#m=${encodeShare(state)}`;
  }

  // Indlæser missionerne fra et delingslink, hvis siden blev åbnet med et
  function importFromHash() {
    const match = location.hash.match(/^#m=([A-Za-z0-9_-]+)$/);
    if (!match) return false;
    const imported = decodeShare(match[1]);
    // Fjern koden fra adresselinjen – den er nu gemt på enheden
    history.replaceState(null, '', location.pathname + location.search);
    if (!imported) {
      toast('Linket er ugyldigt – bed værten om et nyt');
      return false;
    }
    // Enhedens egne missioner beholdes (vigtigt hvis værten selv åbner linket)
    state = { ...imported, customMissions: state.customMissions };
    saveState();
    return true;
  }

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);

  const views = {
    guest: $('view-guest'),
    reveal: $('view-reveal'),
    pin: $('view-pin'),
    setup: $('view-setup'),
    host: $('view-host'),
  };
  const HOST_VIEWS = ['pin', 'setup', 'host'];

  const hostBtn = $('host-btn');

  function show(name) {
    for (const [key, el] of Object.entries(views)) el.hidden = key !== name;
    hostBtn.hidden = HOST_VIEWS.includes(name);
    window.scrollTo(0, 0);
  }

  let toastTimer = 0;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2600);
  }

  function restartAnimation(el, className) {
    el.classList.remove(className);
    void el.offsetWidth; // tving reflow så animationen starter forfra
    el.classList.add(className);
  }

  // =========================================================
  // Gæst
  // =========================================================
  const guestForm = $('guest-form');
  const guestInput = $('guest-number');
  const guestError = $('guest-error');

  function renderGuest() {
    $('guest-status').hidden = Boolean(state.assignment);
    guestInput.placeholder = `1–${state.names.length}`;
  }

  function goToGuest() {
    hostUnlocked = false;
    renderGuest();
    guestInput.value = '';
    guestError.textContent = '';
    show('guest');
  }

  guestInput.addEventListener('input', () => {
    guestInput.value = guestInput.value.replace(/\D/g, '').slice(0, 2);
    guestError.textContent = '';
  });

  guestForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = guestInput.value.trim();
    const n = Number(raw);

    if (!state.assignment) {
      guestError.textContent = 'Værten har ikke tildelt missionerne endnu.';
      return;
    }
    const players = state.names.length;
    if (!/^\d{1,2}$/.test(raw) || n < 1 || n > players) {
      guestError.textContent = `Skriv et nummer fra 1 til ${players}.`;
      guestInput.select();
      return;
    }
    reveal(n);
  });

  // Gnister omkring seglet – laves én gang
  (function buildSparkles() {
    const colors = ['#ffe6a8', '#f3c969', '#ff8fb1', '#9fe8ff', '#ffffff'];
    const container = $('sparkles');
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      s.className = 'sparkle';
      s.style.setProperty('--a', `${(360 / 16) * i}deg`);
      s.style.setProperty('--d', `${70 + (i % 3) * 22}px`);
      s.style.setProperty('--c', colors[i % colors.length]);
      container.appendChild(s);
    }
  })();

  const revealCard = $('reveal-card');

  function reveal(n) {
    const i = n - 1;
    const name = state.names[i].trim();
    $('reveal-number').textContent = String(n);
    $('reveal-name').textContent = name ? `Til ${name}` : `Gæst nr. ${n}`;
    $('reveal-mission').textContent = state.assignment[i];
    guestInput.value = '';
    guestInput.blur();
    show('reveal');
    restartAnimation(revealCard, 'is-revealing');
  }

  $('reveal-back').addEventListener('click', () => {
    // Fjern teksten, så missionen ikke ligger tilbage på siden
    $('reveal-number').textContent = '';
    $('reveal-name').textContent = '';
    $('reveal-mission').textContent = '';
    revealCard.classList.remove('is-revealing');
    goToGuest();
    guestInput.focus();
  });

  // =========================================================
  // Vært – adgang
  // =========================================================
  const pinInput = $('pin-input');
  const pinError = $('pin-error');

  function openHostArea() {
    hostUnlocked = true;
    if (state.assignment) {
      renderHost();
      show('host');
    } else {
      renderSetup();
      show('setup');
    }
  }

  hostBtn.addEventListener('click', () => {
    if (hostUnlocked || !state.pin) {
      openHostArea();
      return;
    }
    pinInput.value = '';
    pinError.textContent = '';
    show('pin');
    pinInput.focus();
  });

  $('pin-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (pinInput.value.trim() === state.pin) {
      openHostArea();
    } else {
      pinError.textContent = 'Forkert kode.';
      pinInput.value = '';
      pinInput.focus();
    }
  });

  $('pin-cancel').addEventListener('click', goToGuest);

  $('pin-forgot').addEventListener('click', () => {
    const ok = confirm(
      'Hvis du har glemt koden, kan du kun starte forfra.\n\n' +
      'Det sletter alle navne og missioner. Fortsæt?'
    );
    if (!ok) return;
    state = emptyState(DEFAULT_PLAYERS, state.customMissions); // egne missioner beholdes
    saveState();
    hostUnlocked = true;
    renderSetup();
    show('setup');
    toast('Alt er slettet – start forfra');
  });

  // =========================================================
  // Vært – opsætning
  // =========================================================
  const nameGrid = $('name-grid');
  const pinField = $('pin-field');
  const setupError = $('setup-error');

  function nameInputs() {
    return Array.from(nameGrid.querySelectorAll('input'));
  }

  function currentNames() {
    return nameInputs().map((input) => input.value);
  }

  // Tegner navnefelterne ud fra en kladde (ændres først i state ved "Tildel"/"Gem")
  function renderNameRows(names, focusIndex) {
    const canRemove = names.length > MIN_PLAYERS;
    nameGrid.replaceChildren(
      ...names.map((name, i) => {
        const row = document.createElement('div');
        row.className = 'name-row';

        const num = document.createElement('span');
        num.className = 'name-num';
        num.textContent = String(i + 1);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'text-input';
        input.value = name;
        input.placeholder = `Gæst ${i + 1}`;
        input.maxLength = 40;
        input.autocomplete = 'off';
        input.setAttribute('autocapitalize', 'words');
        input.setAttribute('enterkeyhint', 'next');
        input.setAttribute('aria-label', `Navn på gæst nr. ${i + 1}`);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'name-remove';
        remove.dataset.remove = String(i);
        remove.textContent = '×';
        remove.disabled = !canRemove;
        remove.setAttribute('aria-label', `Fjern gæst nr. ${i + 1}`);
        remove.title = canRemove ? 'Fjern spiller' : `Mindst ${MIN_PLAYERS} spillere`;

        row.append(num, input, remove);
        return row;
      })
    );

    const n = names.length;
    const max = maxPlayers();
    const full = n >= max;
    const canAddMissions = state.customMissions.length < MAX_CUSTOM_MISSIONS;
    const addBtn = $('player-add');
    addBtn.disabled = full;
    addBtn.textContent = !full
      ? '+ Tilføj spiller'
      : canAddMissions
        ? `${max} missioner = maks. ${max} spillere – tilføj flere missioner nedenfor`
        : `Maks. ${max} spillere`;
    $('player-count').textContent = `${n} ${n === 1 ? 'spiller' : 'spillere'} · plads til ${max}`;

    // "Gem navne" kan kun beholde missionerne, hvis antallet er uændret
    const countChanged = Boolean(state.assignment) && n !== state.assignment.length;
    $('setup-save').hidden = !state.assignment || countChanged;
    $('setup-note').hidden = !countChanged;

    if (focusIndex != null) {
      const inputs = nameInputs();
      (inputs[focusIndex] || inputs[inputs.length - 1]).focus();
    }
  }

  function renderSetup() {
    renderNameRows(state.names);
    renderMissions();
    pinField.value = state.pin;
    setupError.textContent = '';
    missionError.textContent = '';
    missionInput.value = '';
  }

  $('player-add').addEventListener('click', () => {
    const names = currentNames();
    if (names.length >= maxPlayers()) return;
    names.push('');
    renderNameRows(names, names.length - 1);
    setupError.textContent = '';
  });

  nameGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn || btn.disabled) return;
    const index = Number(btn.dataset.remove);
    const names = currentNames();
    if (names.length <= MIN_PLAYERS) return;
    const removed = names[index].trim();
    names.splice(index, 1);
    renderNameRows(names, Math.min(index, names.length - 1));
    setupError.textContent = '';
    toast(removed ? `${removed} er fjernet` : 'Spilleren er fjernet');
  });

  // Enter i et navnefelt hopper til næste felt i stedet for at tildele
  nameGrid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    const inputs = nameInputs();
    const next = inputs[inputs.indexOf(e.target) + 1] || pinField;
    next.focus();
  });

  nameGrid.addEventListener('input', (e) => {
    if (e.target.tagName === 'INPUT') e.target.classList.remove('is-invalid');
  });

  // Læser og validerer formularen. Returnerer null ved fejl.
  function readSetup() {
    const inputs = nameInputs();
    const names = inputs.map((input) => input.value.trim());
    const pin = pinField.value.trim();

    const firstEmpty = names.findIndex((n) => !n);
    inputs.forEach((input, i) => input.classList.toggle('is-invalid', !names[i]));
    if (firstEmpty !== -1) {
      setupError.textContent = 'Udfyld alle navne – eller fjern de tomme pladser.';
      inputs[firstEmpty].focus();
      return null;
    }
    if (names.length > maxPlayers()) {
      setupError.textContent =
        `Der er ${names.length} spillere men kun ${maxPlayers()} missioner. Tilføj missioner eller fjern spillere.`;
      missionInput.focus();
      return null;
    }
    if (pin.length < MIN_PIN_LENGTH) {
      setupError.textContent = `Værtskoden skal være mindst ${MIN_PIN_LENGTH} tegn.`;
      pinField.focus();
      return null;
    }
    setupError.textContent = '';
    return { names, pin };
  }

  // ---------- Missioner (faste + værtens egne) ----------
  const customList = $('custom-list');
  const missionInput = $('mission-input');
  const missionError = $('mission-error');

  // Den faste liste vises kun til orientering
  $('builtin-list').replaceChildren(
    ...MISSIONS.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    })
  );

  function renderMissions() {
    customList.replaceChildren(
      ...state.customMissions.map((text, i) => {
        const li = document.createElement('li');
        li.className = 'custom-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'text-input';
        input.value = text;
        input.maxLength = MAX_MISSION_LENGTH;
        input.dataset.index = String(i);
        input.setAttribute('enterkeyhint', 'done');
        input.setAttribute('aria-label', `Egen mission ${i + 1}`);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'name-remove';
        remove.dataset.missionRemove = String(i);
        remove.textContent = '×';
        remove.title = 'Fjern mission';
        remove.setAttribute('aria-label', `Fjern egen mission ${i + 1}`);

        li.append(input, remove);
        return li;
      })
    );

    const own = state.customMissions.length;
    $('mission-count').textContent = `${MISSIONS.length} faste + ${own} egne = ${MISSIONS.length + own}`;
    $('custom-empty').hidden = own > 0;

    const full = own >= MAX_CUSTOM_MISSIONS;
    missionInput.disabled = full;
    $('mission-add').disabled = full;
    missionInput.placeholder = full
      ? `Du har nået grænsen på ${MAX_CUSTOM_MISSIONS} egne missioner`
      : 'Skriv en ny mission …';
  }

  // Opdaterer både missionslisten og spillergrænsen
  function missionsChanged() {
    saveState();
    renderMissions();
    renderNameRows(currentNames());
    missionError.textContent = '';
  }

  const isDuplicateMission = (text, ignoreCustomIndex = -1) =>
    missionPool().some((m, j) => j !== MISSIONS.length + ignoreCustomIndex && missionKey(m) === missionKey(text));

  function addMission() {
    const text = normalizeMission(missionInput.value);
    if (!text) {
      missionError.textContent = 'Skriv missionen først.';
      missionInput.focus();
      return;
    }
    if (state.customMissions.length >= MAX_CUSTOM_MISSIONS) return;
    if (isDuplicateMission(text)) {
      missionError.textContent = 'Den mission findes allerede.';
      missionInput.focus();
      return;
    }
    state.customMissions = [...state.customMissions, text];
    missionsChanged();
    missionInput.value = '';
    missionInput.focus();
    toast(`Missionen er tilføjet – nu er der plads til ${maxPlayers()} spillere`);
  }

  $('mission-add').addEventListener('click', addMission);
  missionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addMission();
    }
  });
  missionInput.addEventListener('input', () => { missionError.textContent = ''; });

  customList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mission-remove]');
    if (!btn) return;
    const players = nameInputs().length;
    if (maxPlayers() - 1 < players) {
      missionError.textContent =
        `Der er ${players} spillere, så du skal have mindst ${players} missioner. Fjern en spiller først.`;
      return;
    }
    const i = Number(btn.dataset.missionRemove);
    state.customMissions = state.customMissions.filter((_, j) => j !== i);
    missionsChanged();
    toast('Missionen er fjernet');
  });

  // Ret en egen mission direkte i listen
  customList.addEventListener('change', (e) => {
    const input = e.target;
    if (input.tagName !== 'INPUT') return;
    const i = Number(input.dataset.index);
    const text = normalizeMission(input.value);
    if (!text || isDuplicateMission(text, i)) {
      missionError.textContent = text
        ? 'Den mission findes allerede.'
        : 'En mission kan ikke være tom – brug × for at fjerne den.';
      input.value = state.customMissions[i];
      return;
    }
    state.customMissions = state.customMissions.map((m, j) => (j === i ? text : m));
    saveState();
    input.value = text;
    missionError.textContent = '';
  });

  // Enter i et missionsfelt gemmer i stedet for at tildele
  customList.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      e.target.blur();
    }
  });

  $('setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = readSetup();
    if (!data) return;

    if (state.assignment) {
      const ok = confirm(
        'Dette laver en helt ny fordeling af missionerne.\n' +
        'Gæster, der allerede har set deres mission, får en ny. Fortsæt?'
      );
      if (!ok) return;
    }

    state.names = data.names;
    state.pin = data.pin;
    state.assignment = newAssignment(data.names.length, state.assignment);
    saveState();
    renderHost(true);
    show('host');
    toast('Missionerne er tildelt ✨ – send linket til gæsterne');
  });

  $('setup-save').addEventListener('click', () => {
    const data = readSetup();
    if (!data) return;
    if (!state.assignment || data.names.length !== state.assignment.length) return;
    state.names = data.names;
    state.pin = data.pin;
    saveState();
    renderHost();
    show('host');
    toast('Navnene er gemt – send det nye link, hvis gæsterne skal se rettelsen');
  });

  $('setup-clear').addEventListener('click', () => {
    const inputs = nameInputs();
    if (inputs.some((input) => input.value.trim()) && !confirm('Ryd alle navne i formularen?')) return;
    inputs.forEach((input) => {
      input.value = '';
      input.classList.remove('is-invalid');
    });
    setupError.textContent = '';
    inputs[0].focus();
  });

  $('setup-cancel').addEventListener('click', () => {
    if (state.assignment) {
      renderHost();
      show('host');
    } else {
      goToGuest();
    }
  });

  // =========================================================
  // Vært – oversigt
  // =========================================================
  const assignList = $('assign-list');

  function renderHost(animate = false) {
    if (!state.assignment) return;
    assignList.replaceChildren(
      ...state.names.map((name, i) => {
        const li = document.createElement('li');
        li.className = 'assign-row';
        li.style.setProperty('--i', String(i));

        const num = document.createElement('span');
        num.className = 'assign-num';
        num.textContent = String(i + 1);

        const body = document.createElement('div');
        const nameEl = document.createElement('p');
        nameEl.className = 'assign-name';
        nameEl.textContent = name || `Gæst ${i + 1}`;
        const missionEl = document.createElement('p');
        missionEl.className = 'assign-mission';
        missionEl.textContent = state.assignment[i];
        body.append(nameEl, missionEl);

        li.append(num, body);
        return li;
      })
    );
    if (animate) restartAnimation(assignList, 'is-shuffled');
    else assignList.classList.remove('is-shuffled');
    renderShare();
  }

  function renderQr(target, url) {
    try {
      target.innerHTML = QR.toSvg(url); // SVG genereret lokalt – ingen brugerdata som HTML
    } catch {
      target.textContent = 'Der er for meget tekst til en QR-kode. Kortere missioner eller navne hjælper – ellers send linket til gæsterne.';
    }
  }

  function renderShare() {
    const url = shareUrl();
    $('share-link').value = url;
    renderQr($('qr-small'), url);
    $('qr-hint').hidden = url.length <= 900;
    $('share-native').hidden = typeof navigator.share !== 'function';

    const warning = $('share-warning');
    const host = location.hostname;
    if (location.protocol === 'file:') {
      warning.textContent =
        'Siden er åbnet som en fil, så linket og QR-koden virker ikke på gæsternes telefoner. ' +
        `Åbn ${ONLINE_URL} og opsæt missionerne der.`;
    } else if (host === 'localhost' || host === '127.0.0.1') {
      warning.textContent =
        'Du bruger "localhost", som kun virker på denne computer. ' +
        'Åbn siden via computerens netværksadresse (f.eks. http://192.168.x.x:8000) og opsæt missionerne der.';
    } else {
      warning.textContent = '';
    }
    warning.hidden = !warning.textContent;
  }

  $('share-copy').addEventListener('click', async () => {
    const ok = await copyToClipboard(shareUrl());
    if (!ok) $('share-link').select();
    toast(ok ? 'Linket er kopieret – send det til gæsterne 🔗' : 'Markér linket og kopiér det manuelt');
  });

  $('share-native').addEventListener('click', async () => {
    try {
      await navigator.share({ title: 'Hemmelige Missioner', text: 'Åbn linket og skriv dit nummer 🤫', url: shareUrl() });
    } catch {
      /* brugeren annullerede */
    }
  });

  $('share-link').addEventListener('focus', (e) => e.target.select());

  // ---------- Stor QR-kode til gæsterne ----------
  const qrOverlay = $('qr-overlay');

  function openQr() {
    renderQr($('qr-big'), shareUrl());
    qrOverlay.hidden = false;
    document.body.classList.add('qr-open');
    $('qr-close').focus();
  }

  function closeQr() {
    qrOverlay.hidden = true;
    document.body.classList.remove('qr-open');
    $('qr-big').replaceChildren();
    $('qr-show').focus();
  }

  $('qr-show').addEventListener('click', openQr);
  $('qr-small').addEventListener('click', openQr);
  $('qr-close').addEventListener('click', closeQr);
  qrOverlay.addEventListener('click', (e) => { if (e.target === qrOverlay) closeQr(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !qrOverlay.hidden) closeQr(); });

  $('qr-print').addEventListener('click', () => {
    document.body.classList.add('print-qr');
    window.print();
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('print-qr'));

  function buildCopyText() {
    const lines = state.names.map(
      (name, i) => `${i + 1}. ${name || `Gæst ${i + 1}`}: ${state.assignment[i]}`
    );
    return ['Hemmelige Missioner', '', ...lines].join('\n');
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Reserve-løsning (f.eks. når siden åbnes direkte som fil)
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  $('host-copy').addEventListener('click', async () => {
    const ok = await copyToClipboard(buildCopyText());
    toast(ok ? 'Alle missioner er kopieret 📋' : 'Kunne ikke kopiere – prøv Print i stedet');
  });

  $('host-print').addEventListener('click', () => window.print());

  $('host-shuffle').addEventListener('click', () => {
    const ok = confirm(
      'Bland missionerne igen?\n' +
      'Gæster, der allerede har set deres mission, får en ny.'
    );
    if (!ok) return;
    state.assignment = newAssignment(state.names.length, state.assignment);
    saveState();
    renderHost(true);
    toast('Blandet på ny 🎆 – send det nye link til gæsterne');
  });

  $('host-edit').addEventListener('click', () => {
    renderSetup();
    show('setup');
  });

  $('host-reset').addEventListener('click', () => {
    if (!confirm('Slet alle navne og missioner og start forfra?')) return;
    // Antal spillere, kode og egne missioner beholdes
    state = { ...emptyState(state.names.length, state.customMissions), pin: state.pin };
    saveState();
    renderSetup();
    show('setup');
    toast('Alt er ryddet');
  });

  $('host-lock').addEventListener('click', () => {
    if (!qrOverlay.hidden) closeQr();
    goToGuest();
    toast('Låst 🔒 – klar til gæsterne');
  });

  // Hold flere faner i samme browser synkroniseret
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    state = loadState();
    renderGuest();
    if (!views.host.hidden) {
      if (state.assignment) renderHost();
      else goToGuest();
    }
  });

  // =========================================================
  // Baggrund
  // =========================================================
  function createSky(canvas) {
    const ctx = canvas.getContext('2d');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const COLORS = ['#ffd27a', '#ff8fb1', '#9fe8ff', '#ffffff', '#c9a6ff'];
    let w = 0, h = 0;
    let stars = [], lights = [], particles = [];
    let raf = 0, nextBurst = 0, running = true;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      stars = Array.from({ length: Math.round((w * h) / 9000) }, () => ({
        x: Math.random() * w,
        y: Math.random() * h * 0.7,
        r: Math.random() * 1.1 + 0.2,
        p: Math.random() * Math.PI * 2,
      }));
      // Varme "julelys" i bunden, som bokeh
      lights = Array.from({ length: Math.round(w / 12) }, () => ({
        x: Math.random() * w,
        y: h * (0.7 + Math.random() * 0.3),
        r: Math.random() * 16 + 4,
        hue: Math.random() < 0.7 ? 42 : (Math.random() < 0.5 ? 345 : 165),
        p: Math.random() * Math.PI * 2,
      }));
      if (reduceMotion) draw(0);
    }

    function burst() {
      const x = w * (0.12 + Math.random() * 0.76);
      const y = h * (0.1 + Math.random() * 0.35);
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const n = 60 + Math.floor(Math.random() * 40);
      for (let i = 0; i < n; i++) {
        const angle = (i / n) * Math.PI * 2;
        const speed = 1.4 + Math.random() * 2.4;
        particles.push({
          x, y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1,
          decay: 0.008 + Math.random() * 0.01,
          color,
        });
      }
    }

    function draw(t) {
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = '#ffffff';
      for (const s of stars) {
        ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(t / 1400 + s.p));
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1;
      for (const l of lights) {
        const a = 0.22 + 0.1 * Math.sin(t / 900 + l.p);
        const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
        g.addColorStop(0, `hsla(${l.hue}, 100%, 72%, ${a})`);
        g.addColorStop(1, `hsla(${l.hue}, 100%, 60%, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduceMotion && t > nextBurst) {
        burst();
        nextBurst = t + 1200 + Math.random() * 1800;
      }
      for (const p of particles) {
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.03;
        p.x += p.vx;
        p.y += p.vy;
        p.life -= p.decay;
        ctx.globalAlpha = Math.max(p.life, 0);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      particles = particles.filter((p) => p.life > 0);

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    function frame(t) {
      draw(t);
      if (running) raf = requestAnimationFrame(frame);
    }

    resize();
    window.addEventListener('resize', resize);
    if (!reduceMotion) raf = requestAnimationFrame(frame);

    return function stop() {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }

  function initBackground() {
    const stopSky = createSky($('sky'));
    const photo = $('bg-photo');
    let index = 0;

    (function tryNext() {
      if (index >= BACKGROUND_FILES.length) return; // intet foto – behold animationen
      const src = BACKGROUND_FILES[index++];
      const img = new Image();
      img.onload = () => {
        photo.style.backgroundImage = `url("${src}")`;
        document.body.classList.add('has-photo');
        stopSky();
      };
      img.onerror = tryNext;
      img.src = src;
    })();
  }

  // ---------- Start ----------
  initBackground();
  const imported = importFromHash();
  goToGuest();
  if (imported) toast('Missionerne er klar – skriv dit nummer ✨');

  // Hvis et nyt link indsættes i samme fane
  window.addEventListener('hashchange', () => {
    if (importFromHash()) {
      goToGuest();
      toast('Missionerne er opdateret ✨');
    }
  });
})();
