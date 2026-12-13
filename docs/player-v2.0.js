'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const movie = byId('movie');
  const play = byId('playFilm');
  const scrub = byId('scrub');
  const listen = byId('listen');
  const seek = byId('seek');
  const choices = [...document.querySelectorAll('[data-take]')];
  const chapters = [...document.querySelectorAll('[data-cue]')];
  const shown = typeof waves !== 'undefined' ? waves : {};
  const clock = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
  const describe = (el, t) => {
    el.value = t;
    el.setAttribute('aria-valuetext', Math.round(t) + ' of ' + el.max + ' seconds');
  };

  // Draw the level envelope once per size or source, then recolor at the playhead.
  function trace(input, key) {
    const canvas = input.parentElement.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    let activeKey = key;
    let bars = [];
    let scale = 1;
    function resize() {
      scale = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      canvas.width = w * scale;
      canvas.height = h * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const data = shown[activeKey] || [12];
      const n = Math.min(data.length, Math.floor(w / 3.4));
      const width = w / n;
      bars = Array.from({length:n}, (_, i) => {
        const a = Math.floor(i * data.length / n);
        const b = Math.floor((i + 1) * data.length / n);
        const height = Math.max(2, Math.max(...data.slice(a, b)) * (h - 4) / 100);
        return [i * width, (h - height) / 2, Math.max(1, width - 1.5), height];
      });
      draw();
    }
    function draw() {
      const w = canvas.width / scale;
      const h = canvas.height / scale;
      const head = (Number(input.value) / Number(input.max)) * w;
      ctx.clearRect(0, 0, w, h);
      for (const rect of bars) {
        ctx.fillStyle = rect[0] < head ? '#164bc5' : '#64758a';
        ctx.fillRect(...rect);
      }
      ctx.fillStyle = '#164bc5';
      ctx.fillRect(Math.max(0, Math.min(w - 2, head)), 0, 2, h);
    }
    new ResizeObserver(resize).observe(canvas);
    return name => {
      if (name && name !== activeKey) { activeKey = name; resize(); }
      else draw();
    };
  }

  if (!window.ResizeObserver) return;
  document.body.classList.add('enhanced');
  const filmTrace = trace(scrub, 'studio-session');
  const mixTrace = trace(seek, 'arrangement');
  const captions = byId('captions');
  const text = movie.textTracks?.[0];
  if (text) {
    if (text.mode === 'disabled') text.mode = 'hidden';
    const reflectCaptions = () => captions.setAttribute('aria-pressed',String(text.mode === 'showing'));
    captions.addEventListener('click', () => {
      text.mode = text.mode === 'showing' ? 'hidden' : 'showing';
      reflectCaptions();
    });
    movie.textTracks.addEventListener('change', reflectCaptions);
    reflectCaptions();
  } else captions.style.display = 'none';
  function reflect() {
    const t = movie.currentTime;
    const playing = !movie.paused && !movie.ended;
    play.classList.toggle('playing', playing);
    play.querySelector('.verb').textContent = playing ? 'Pause film' : movie.ended ? 'Replay film' : 'Play film';
    byId('elapsed').textContent = clock(t);
    describe(scrub, t);
    filmTrace();
    for (const [i, button] of chapters.entries()) {
      if (t >= Number(button.dataset.cue) && t < Number(chapters[i+1]?.dataset.cue || 78)) {
        button.setAttribute('aria-current', 'true');
      } else button.removeAttribute('aria-current');
    }
  }
  const errorFilm = () => { byId('movieStatus').textContent = 'Playback failed. Use Save MP4 to open the film in your own player.'; };
  function startFilm(cue) {
    stopListening();
    byId('movieStatus').textContent = '';
    if (cue !== undefined) movie.currentTime = cue;
    const box = movie.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) movie.scrollIntoView({block:'center'});
    movie.play().catch(error => { if (error.name !== 'AbortError') errorFilm(); });
  }
  play.addEventListener('click', () => movie.paused ? startFilm() : movie.pause());
  chapters.forEach(ch => ch.addEventListener('click', () => startFilm(Number(ch.dataset.cue))));
  scrub.addEventListener('input', () => {
    movie.currentTime = Number(scrub.value);
    if (movie.networkState === HTMLMediaElement.NETWORK_IDLE && !movie.readyState) movie.preload = 'metadata';
    reflect();
  });
  for (const event of ['play','pause','ended','loadedmetadata','timeupdate','seeked']) movie.addEventListener(event, reflect);
  movie.addEventListener('play', () => { stopListening(); byId('movieStatus').textContent = ''; });
  movie.querySelector('source').addEventListener('error', errorFilm);
  movie.addEventListener('error', errorFilm);
  reflect();

  // Both takes run from the same audio clock. Switching only changes the gains.
  let audio, loading, active = 0, clips = [], offset = 0, started = 0;
  let frame, sequence = 0, requested = false;
  const names = ['arrangement','mix'];
  function position() {
    if (!clips.length) return offset;
    return Math.min(12, offset + Math.max(0, audio.currentTime - started));
  }
  function showMix() {
    const t = position();
    describe(seek, t);
    byId('excerptTime').textContent = clock(Math.ceil(12 - t));
    mixTrace(names[active]);
    if (clips.length) frame = requestAnimationFrame(showMix);
  }
  function stopListening(reset = false) {
    ++sequence;
    requested = false;
    offset = reset ? 0 : position();
    cancelAnimationFrame(frame);
    for (const item of clips) {
      item.source.onended = null;
      item.source.stop();
      item.source.disconnect();
      item.gain.disconnect();
    }
    clips = [];
    listen.classList.remove('playing');
    listen.setAttribute('aria-label','Play comparison');
    if (!byId('deck').classList.contains('unavailable')) byId('audioStatus').textContent = '';
    showMix();
  }
  async function startListening() {
    movie.pause();
    const request = ++sequence;
    requested = true;
    if (offset >= 11.999) offset = 0;
    listen.classList.add('playing');
    listen.setAttribute('aria-label','Pause comparison');
    let timeout;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      const resume = audio.resume();
      byId('audioStatus').textContent = 'Loading both versions…';
      if (!loading) {
        loading = Promise.all(names.map(async name => {
          const reply = await fetch('media/' + name + '-v2.0.mp3');
          if (!reply.ok) throw new Error('Missing excerpt');
          return audio.decodeAudioData(await reply.arrayBuffer());
        }));
      }
      const [, buffers] = await Promise.race([
        Promise.all([resume, loading]),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Audio is still unavailable')),12000);
        })
      ]);
      if (sequence !== request) return;
      byId('audioStatus').textContent = '';
      started = audio.currentTime + .025;
      clips = buffers.map((buffer, i) => {
        const source = audio.createBufferSource();
        const gain = audio.createGain();
        gain.gain.value = +(i === active);
        source.buffer = buffer;
        source.connect(gain).connect(audio.destination);
        source.start(started, offset, 12 - offset);
        return {source, gain};
      });
      clips[0].source.onended = () => stopListening(true);
      showMix();
    } catch {
      if (sequence !== request) return;
      stopListening();
      byId('deck').classList.add('unavailable');
      byId('audioStatus').textContent = 'Use these links to hear each excerpt.';
    } finally {
      clearTimeout(timeout);
    }
  }
  listen.addEventListener('click', () => requested ? stopListening() : startListening());
  choices.forEach((button, index) => button.addEventListener('click', () => {
    active = index;
    choices.forEach((choice, i) => choice.setAttribute('aria-pressed', String(i === index)));
    clips.forEach(({gain}, i) => {
      const t = audio.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(+(i === index), t + .012);
    });
    mixTrace(names[index]);
  }));
  seek.addEventListener('input', () => {
    const next = Number(seek.value);
    const restart = requested;
    stopListening();
    offset = next;
    showMix();
    if (restart) startListening();
  });
  window.addEventListener('pagehide', () => { stopListening(); movie.pause(); });
  showMix();
})();
