// Bingo Roleta — app.js
// Vanilla JS implementation: pool, unique draws, define/show timer phases, persistence, simple sound

const el = selector => document.querySelector(selector);
const els = selector => Array.from(document.querySelectorAll(selector));

// Elements
const minInput = el('#min-number');
const maxInput = el('#max-number');
const defineInput = el('#define-duration');
const showInput = el('#show-duration');
const startBtn = el('#start-pause');
const resetBtn = el('#reset-all');
const clearListBtn = el('#clear-drawn');
const playSoundChk = el('#play-sound');

const currentEl = el('#current-number');
const statusEl = el('#status');
const countdownEl = el('#countdown');
const remainingCountEl = el('#remaining-count');
const drawnCountEl = el('#drawn-count');
const drawnList = el('#drawn-list');
const sidebarEl = el('.sidebar');
const wheelEl = el('#wheel');
const tickerEl = el('#ticker');
const tickerSlot = el('#ticker-slot');

const SPIN_DURATION = 4.5; // seconds for rolling animation

let spinning = false;
let animToken = 0; // invalidation token for running animation instances

const STORAGE_KEY = 'bingo:state:v1';

let pool = [];
let drawn = [];
let running = false;
let defineInterval = null;
let showTimeout = null;
let phase = 'stopped'; // 'define' | 'show' | 'stopped'
let countdown = 0;

// init
function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const s = JSON.parse(raw);
            minInput.value = s.min;
            maxInput.value = s.max;
            // defineInput may be unused after refactor
            // defineInput.value = s.define;
            showInput.value = s.show;
            playSoundChk.checked = !!s.sound;
            drawn = s.drawn || [];
        }
    } catch (e) { console.warn('loadState', e) }
    rebuildPoolFromInputs();
    // remove drawn that are out of range
    drawn = drawn.filter(n => pool.includes(n));

    // Diagnostics: log sizes and detect unexpected empty pool
    console.log('State loaded', { min: +minInput.value, max: +maxInput.value, poolCount: pool.length, drawnCount: drawn.length });
    if (pool.length === 0 && drawn.length === 0) {
        // no numbers available — likely an input issue; notify user and disable controls
        statusEl.textContent = 'Pool vazia — clique "Reiniciar Pool" para repor (ou verifique Min/Max)';
        startBtn.disabled = true;
    } else {
        startBtn.disabled = false;
    }

    saveState();
    renderAll();
}

function rebuildPoolAndClearDrawn() {
    if (!confirm('Isto irá reiniciar a pool e limpar a lista de sorteados. Continuar?')) return;
    // stop automatic cycling so it doesn't continue unexpectedly
    stopAuto();
    // cancel any running animation instances and mark spinning stopped
    animToken++; spinning = false;
    drawn = [];
    rebuildPoolFromInputs();
    saveState();
    statusEl.textContent = 'Pool reiniciada.';
    startBtn.disabled = false;
    renderAll();
}

function saveState() {
    const s = {
        min: +minInput.value,
        max: +maxInput.value,
        define: +(defineInput ? +defineInput.value : 0),
        show: +showInput.value,
        sound: playSoundChk.checked,
        drawn
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch (e) { console.warn('saveState failed', e); }
}

function rebuildPoolFromInputs() {
    const min = clamp(+minInput.value || 1, 1, 10000);
    const max = Math.max(min, +maxInput.value || 90);
    minInput.value = min; maxInput.value = max;
    pool = [];
    for (let i = min; i <= max; i++) pool.push(i);
    // remove already drawn
    pool = pool.filter(n => !drawn.includes(n));
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function pickRandomIndex(arr) { return Math.floor(Math.random() * arr.length); }

function drawNumber() {
    if (pool.length === 0) {
        stopAuto();
        statusEl.textContent = 'Acabou a pool — reinicie.';
        return false;
    }
    // animate ticker rolling and remove after spin (always enabled)
    if (tickerEl) {
        const idx = pickRandomIndex(pool);
        statusEl.textContent = 'A rodar...';
        try {
            const started = animateTickerToIndex(idx);
            return !!started; // started animation
        } catch (e) {
            console.error('animateTickerToIndex failed', e);
            statusEl.textContent = 'Erro ao animar ticker';
        }
    }
    // fallback immediate draw
    const idx = pickRandomIndex(pool);
    const num = pool.splice(idx, 1)[0];
    drawn.unshift(num); // newest first
    saveState();
    showNumber(num);
    renderAll();
    statusEl.textContent = `Sorteado: ${num}`;
    if (playSoundChk.checked) playBeep();
    return false;
}

function animateTickerToIndex(idx) {
    if (spinning || !tickerEl || !tickerSlot) return false;
    // create token to allow cancellation from outside (e.g., Reset)
    const myToken = ++animToken;

    spinning = true;
    startBtn.disabled = true;
    // start continuous rolling sound while the ticker spins
    startRollingSound();
    const chosen = pool[idx];
    const tickMs = 70;
    const totalTicks = Math.max(12, Math.ceil(SPIN_DURATION * 1000 / tickMs));
    let t = 0;
    function randomFromPool() { return pool[Math.floor(Math.random() * pool.length)]; }

    const interval = setInterval(() => {
        // if token was invalidated (Reset), stop interval and bail out
        if (myToken !== animToken) { clearInterval(interval); spinning = false; stopRollingSound(); if (tickerSlot) tickerSlot.textContent = '—'; return; }

        t++;
        // show a random number briefly
        tickerSlot.textContent = randomFromPool() || '—';
        tickerSlot.classList.add('drop');
        // tick sound to emphasize steps
        try { playTick(0.02, 700 + Math.floor(Math.random() * 600), 0.04); } catch (e) { /* ignore */ }
        setTimeout(() => tickerSlot.classList.remove('drop'), 140);

        if (t >= totalTicks) {
            clearInterval(interval);
            // settle on chosen immediately
            tickerSlot.textContent = chosen;
            tickerSlot.classList.add('wheel-hit');
            if (playSoundChk.checked) playImpact();
            // brief small extra impact boost (no extra code) and stop rolling sound
            stopRollingSound();

            // remove chosen from pool and record it
            const num = pool.splice(idx, 1)[0];
            drawn.unshift(num);
            saveState();
            // keep the chosen visible on ticker during show phase
            renderAll();
            // enter show phase
            startShowPhase();
            // mark spinning false (animation finished)
            spinning = false;
            // re-enable the Start/Pause button so the user can pause during the show phase
            startBtn.disabled = false;
        }
    }, tickMs);
    // safety fallback
    setTimeout(() => {
        // skip fallback if this animation was cancelled
        if (myToken !== animToken) return;
        if (spinning) {
            try {
                clearInterval(interval);
                tickerSlot.textContent = chosen; tickerSlot.classList.add('wheel-hit');

                const num = pool.splice(idx, 1)[0];
                drawn.unshift(num);
                saveState();
                renderAll();
                // stop the rolling sound and do settle/impact
                stopRollingSound();
                try { playSettle(); } catch (e) { }
                if (playSoundChk.checked) playImpact();
                startShowPhase();
                spinning = false;
                // re-enable the Start/Pause button so the user can pause during the show phase
                startBtn.disabled = false;
            } catch (e) { console.error(e) }
        }
    }, Math.ceil(SPIN_DURATION * 1000) + 1400);
    return true;
}

function showNumber(n) {
    // update the (now single) ticker slot as the main display
    if (tickerSlot) tickerSlot.textContent = n;
    currentEl.textContent = n; // kept for compatibility (hidden in CSS)
    currentEl.classList.remove('show-pop');
    // trigger reflow
    void currentEl.offsetWidth;
    currentEl.classList.add('show-pop');
}

function renderTicker() {
    if (!tickerEl || !tickerSlot) return;
    // show nothing before the first draw (no prefilled number)
    if (!spinning && drawn.length === 0) {
        tickerSlot.textContent = '—';
        return;
    }
    // if currently in the 'show' phase, keep showing the last drawn number
    if (phase === 'show') {
        tickerSlot.textContent = drawn[0] || '—';
        return;
    }
    // if spinning, do not override the dynamic rolling text
    if (spinning) return;
    // otherwise show next number in pool
    tickerSlot.textContent = pool[0] || '—';
}

// Adjust layout to fill available viewport and scale ticker responsively
function adjustLayout() {
    const header = document.querySelector('header');
    const footer = document.querySelector('footer');
    const center = document.querySelector('.center-controls');
    const appMain = document.querySelector('.app');
    const padding = 18;
    const headerH = header ? header.offsetHeight : 0;
    const footerH = footer ? footer.offsetHeight : 0;
    const centerH = center ? center.offsetHeight : 0;

    // available vertical space for the main area (conservative minimum)
    const available = Math.max(160, window.innerHeight - headerH - footerH - centerH - padding);
    if (appMain) {
        appMain.style.minHeight = `${Math.min(available, window.innerHeight - 80)}px`;
        appMain.style.maxHeight = `${Math.max(240, available)}px`;
    }

    if (tickerEl && tickerSlot) {
        // aim for the ticker to occupy roughly half the viewport width with sensible caps
        const halfW = Math.max(320, Math.floor(window.innerWidth * 0.5) - 40);
        const tickerW = Math.min(halfW, Math.floor(window.innerWidth - 40));
        const tickerH = Math.min(Math.floor(window.innerHeight * 0.6), Math.floor(tickerW * 0.6), 720);
        tickerEl.style.width = `${tickerW}px`;
        tickerEl.style.height = `${tickerH}px`;

        // set font size to fill the ticker nicely with larger caps
        const fs = Math.min(Math.floor(tickerEl.clientHeight * 0.72), Math.floor(tickerEl.clientWidth * 0.6));
        const slotFs = Math.max(20, Math.min(fs, 240));
        tickerSlot.style.fontSize = `${slotFs}px`;
        // make current number larger than ticker slot but limited
        const currentFs = Math.max(36, Math.min(Math.floor(slotFs * 1.6), 360));
        currentEl.style.fontSize = `${currentFs}px`;

        // ensure content doesn't overflow vertically; if it does, slightly reduce slot size
        const used = headerH + footerH + centerH + tickerEl.offsetHeight + 120; // approx for current and margins
        if (used > window.innerHeight) {
            const excess = used - window.innerHeight;
            const reduction = Math.ceil(excess / 12);
            const newSlot = Math.max(14, slotFs - reduction);
            tickerSlot.style.fontSize = `${newSlot}px`;
            currentEl.style.fontSize = `${Math.max(30, Math.floor(newSlot * 1.4))}px`;
            tickerEl.style.height = `${Math.max(80, tickerEl.clientHeight - reduction * 6)}px`;
        }
    }
}

// debounce resize handler
let _resizeTimer = null;
function onResize() {
    clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(() => { adjustLayout(); renderTicker(); }, 120);
}


function startAuto() {
    if (running) return;
    running = true;
    startBtn.textContent = 'Pausar';
    statusEl.textContent = 'A iniciar';
    scheduleDefinePhase();
}

function startShowPhase() {
    clearTimers();
    phase = 'show';
    // tickerSlot is expected to show the drawn number (animated earlier)
    countdown = +showInput.value || 10;
    updateCountdownUI();
    statusEl.textContent = 'Nova rodada em...';
    showTimeout = setInterval(() => {
        countdown -= 1; updateCountdownUI();
        if (countdown <= 0) {
            clearInterval(showTimeout); showTimeout = null;
            // after showing, prepare to draw again
            // remove highlight from the shown slot
            if (tickerSlot) tickerSlot.classList.remove('wheel-hit');
            if (pool.length === 0) {
                statusEl.textContent = 'Acabou a pool.'; running = false; startBtn.textContent = 'Iniciar'; // re-enable controls
                startBtn.disabled = false; return;
            }
            if (running) scheduleDefinePhase();
        }
    }, 1000);
}

function scheduleDefinePhase() {
    // We no longer need a 'define' timer — start drawing immediately
    clearTimers();
    phase = 'drawing';
    statusEl.textContent = 'A rodar...';
    const startedAnim = drawNumber();
    if (!startedAnim) {
        // if draw was immediate, start the show phase right away
        startShowPhase();
    }
}

function stopAuto() {
    running = false;
    clearTimers();
    startBtn.textContent = 'Iniciar';
    statusEl.textContent = 'Nova rodada em';
    countdownEl.textContent = '—';
}

function clearTimers() {
    if (defineInterval) { clearInterval(defineInterval); defineInterval = null; }
    if (showTimeout) { clearInterval(showTimeout); showTimeout = null; }
}



function resetAll() {
    if (!confirm('Tem a certeza que quer reiniciar tudo? Isto limpará os números já sorteados.')) return;
    // ensure automatic cycling is stopped — only resume if user presses Start
    stopAuto();
    // cancel any running animation instances and mark spinning stopped
    animToken++; spinning = false;
    drawn = [];
    rebuildPoolFromInputs();
    currentEl.textContent = '—';
    // clear any lingering highlight from a mid-spin state
    if (tickerSlot) { tickerSlot.classList.remove('wheel-hit'); tickerSlot.textContent = '—'; }
    saveState();
    renderAll();
    statusEl.textContent = 'Nova rodada em';
    startBtn.textContent = 'Iniciar';
    startBtn.disabled = false;
}

function clearDrawn() {
    if (!confirm('Limpar lista de sorteados?')) return;
    drawn = [];
    rebuildPoolFromInputs();
    saveState();
    renderAll();
}

function renderAll() {
    // counts
    remainingCountEl.textContent = pool.length;
    drawnCountEl.textContent = drawn.length;
    // list
    drawnList.innerHTML = '';
    drawn.slice(0, 1000).forEach(n => {
        const li = document.createElement('li'); li.textContent = n; drawnList.appendChild(li);
    });
    // ticker
    renderTicker();

    // hide the sidebar entirely if no numbers have been drawn yet
    if (sidebarEl) {
        sidebarEl.style.display = (drawn.length > 0) ? '' : 'none';
        sidebarEl.setAttribute('aria-hidden', (drawn.length === 0) ? 'true' : 'false');
    }
}

function updateCountdownUI() {
    countdownEl.textContent = (countdown > 0) ? `${countdown}s` : '—';
}

// simple beep using WebAudio
let audioCtx = null;
let rollingOsc = null;
let rollingGain = null;
let rollingLfo = null;
function ensureAudioContext() {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(e => console.warn('audio resume failed', e));
        }
        return true;
    } catch (e) { console.warn('audio init', e); return false; }
}

function playBeep() {
    try {
        if (!ensureAudioContext()) return;
        const now = audioCtx.currentTime;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        g.gain.value = 0.0001;
        o.connect(g); g.connect(audioCtx.destination);
        g.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
        o.start(now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
        o.stop(now + 0.37);
    } catch (e) { console.warn('audio', e) }
}

function playImpact() {
    try {
        if (!ensureAudioContext()) return;
        const now = audioCtx.currentTime;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'triangle'; o.frequency.value = 140;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.7, now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.24);
    } catch (e) { console.warn('impact audio', e) }
}

// Rolling sound during the spin (continuous with slight wobble)
function startRollingSound() {
    try {
        if (!playSoundChk.checked) return;
        if (!ensureAudioContext()) return;
        // ensure previous stopped
        stopRollingSound();
        rollingOsc = audioCtx.createOscillator();
        rollingGain = audioCtx.createGain();
        rollingLfo = audioCtx.createOscillator();
        const now = audioCtx.currentTime;
        rollingOsc.type = 'sawtooth'; rollingOsc.frequency.value = 280;
        rollingGain.gain.setValueAtTime(0.0001, now);
        // raise steady rolling volume for audibility
        rollingGain.gain.exponentialRampToValueAtTime(0.09, now + 0.02);
        // LFO for stronger pitch wobble
        rollingLfo.type = 'sine'; rollingLfo.frequency.value = 4.2;
        const lfoGain = audioCtx.createGain(); lfoGain.gain.value = 10;
        rollingLfo.connect(lfoGain); lfoGain.connect(rollingOsc.frequency);
        rollingOsc.connect(rollingGain); rollingGain.connect(audioCtx.destination);
        rollingOsc.start(now); rollingLfo.start(now);
    } catch (e) { console.warn('rolling sound', e) }
}

function stopRollingSound() {
    try {
        if (!audioCtx) return;
        const now = audioCtx.currentTime;
        if (rollingGain) {
            rollingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
        }
        if (rollingOsc) {
            rollingOsc.stop(now + 0.04);
            rollingOsc = null;
        }
        if (rollingLfo) {
            rollingLfo.stop(now + 0.04);
            rollingLfo = null;
        }
        rollingGain = null;
    } catch (e) { console.warn('stop rolling', e) }
}

function playTick(volume = 0.02, freq = 900, dur = 0.04) {
    try {
        if (!playSoundChk.checked) return;
        if (!ensureAudioContext()) return;
        const now = audioCtx.currentTime;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'square'; o.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(volume, now + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + dur + 0.02);
    } catch (e) { console.warn('tick sound', e); }
}

function playSettle() {
    try {
        if (!playSoundChk.checked) return;
        if (!ensureAudioContext()) return;
        const now = audioCtx.currentTime;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(520, now);
        o.frequency.exponentialRampToValueAtTime(980, now + 0.12);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.28, now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.38);
    } catch (e) { console.warn('settle sound', e); }
}

// events
startBtn.addEventListener('click', () => {
    // first, ensure audio context is resumed (user gesture) so sounds will play
    try { ensureAudioContext(); } catch (e) { /* ignore */ }
    if (running) stopAuto(); else startAuto();
});

resetBtn.addEventListener('click', () => resetAll());
clearListBtn.addEventListener('click', () => clearDrawn());

[minInput, maxInput].forEach(inp => inp.addEventListener('change', () => {
    if (!confirm('Alterar intervalo reiniciará a lista de sorteados. Continuar?')) {
        loadState(); return;
    }
    drawn = [];
    rebuildPoolFromInputs();
    saveState(); renderAll();
}));

[defineInput, showInput, playSoundChk].filter(Boolean).forEach(i => i.addEventListener('change', () => {
    saveState();
}));

// additional control: rebuild pool button
const rebuildBtn = el('#rebuild-pool');
if (rebuildBtn) rebuildBtn.addEventListener('click', rebuildPoolAndClearDrawn);

// init load
loadState();
adjustLayout();
window.addEventListener('resize', onResize);

// developer helper: expose some functions for console
window._bingo = { drawNumber, startAuto, stopAuto, resetAll, state: () => ({ pool, drawn, running }) };
