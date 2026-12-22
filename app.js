// NWC player app: score rendering (VexFlow), playback (Web Audio), part mixer, range loop.
{
  const $ = (id) => document.getElementById(id);
  const VF = window.Vex ? Vex.Flow : null;
  const WHOLE = 3840;
  const COLORS = ['#f2a900', '#e5484d', '#12a594', '#3b82f6', '#8e4ec6', '#ef7d1a', '#d6409f', '#3e9b4f'];
  const DURCODE = { Whole: 'w', Half: 'h', '4th': 'q', '8th': '8', '16th': '16', '32nd': '32', '64th': '64' };
  const ACC = { '#': '#', b: 'b', n: 'n', x: '##', v: 'bb' };
  const CLEFNAME = { Treble: 'treble', Bass: 'bass', Alto: 'alto', Tenor: 'tenor', Percussion: 'percussion' };
  const RESTKEY = { treble: 'b/4', bass: 'd/3', alto: 'c/4', tenor: 'a/3', percussion: 'b/4' };
  const DYNVEL = { ppp: .25, pp: .35, p: .48, mp: .62, mf: .75, f: .88, ff: .97, fff: 1 };

  const S = {
    song: null, fileId: null, scale: 1, rate: 1, loop: false,
    range: null, rangeMode: 0, rangeA: null, startM: 0,
    parts: [], sound: 'piano', metro: false, countIn: false, follow: true,
    systems: [], measureBox: [], playing: false, masterVol: 1, showCursor: true,
  };

  // ---------- storage (per-browser conveniences) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

  function hash(u8) { let h = 2166136261; for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + u8.length.toString(36); }

  function saveRecent(id, name, title, u8) {
    let list = store.get('nwcp.recent', []).filter(r => r.id !== id);
    list.unshift({ id, name, title, date: Date.now(), data: b64(u8) });
    list = list.slice(0, 15);
    while (list.length && !store.set('nwcp.recent', list)) list.pop();
    store.set('nwcp.last', id);
  }

  function renderRecent() {
    const list = store.get('nwcp.recent', []);
    $('recentBox').hidden = !list.length;
    const ul = $('recent');
    ul.innerHTML = '';
    for (const r of list) {
      const li = document.createElement('li');
      const b = document.createElement('button'); b.className = 'r';
      const t = document.createElement('b'); t.textContent = r.title || r.name;
      const s = document.createElement('small');
      const d = new Date(r.date);
      s.textContent = r.name + ' · ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
      b.append(t, s);
      b.onclick = () => openBytes(unb64(r.data), r.name);
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '×';
      x.setAttribute('aria-label', (r.title || r.name) + ' 목록에서 지우기');
      x.onclick = () => { store.set('nwcp.recent', store.get('nwcp.recent', []).filter(q => q.id !== r.id)); renderRecent(); };
      li.append(b, x); ul.append(li);
    }
  }

  // ---------- opening files ----------
  function showErr(msg) { const e = $('err'); e.textContent = msg; e.style.display = msg ? 'block' : 'none'; }

  async function openBytes(u8, name) {
    showErr('');
    try {
      const text = await NWC.decode(u8);
      const song = NWC.parse(text);
      stop();
      const id = hash(u8);
      saveRecent(id, name, song.title, u8);
      loadSong(song, id, name);
    } catch (e) {
      console.error(e);
      showHome();
      showErr((e && e.message) || '파일을 열지 못했어요.');
    }
  }

  async function openFile(file) {
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    openBytes(buf, file.name);
  }

  function showHome() {
    stop();
    $('home').style.display = 'block'; $('scoreWrap').style.display = 'none'; $('dock').style.display = 'none';
    $('zo').hidden = $('zi').hidden = $('homeBtn').hidden = true;
    $('miniLogo').hidden = true;
    if (observer) observer.disconnect();
    $('score').innerHTML = '';
    $('ttl').textContent = 'NWC 악보 플레이어'; $('sub').textContent = 'NoteWorthy Composer 파일 (1.3 ~ 2.75)';
    renderRecent();
  }

  function loadSong(song, id, name) {
    linkItems(song);
    S.lastPlayM = null;
    S.song = song; S.fileId = id; S.range = null; S.rangeMode = 0; S.startM = 0;
    const saved = store.get('nwcp.mix.' + id, null);
    S.parts = song.staves.map((st, i) => {
      const p = saved && saved[i];
      return { name: st.label || st.name || ('파트 ' + (i + 1)), vol: p ? p.vol : defaultVol(st), mute: p ? p.mute : st.muted, solo: p ? p.solo : false, show: p ? p.show : st.visible !== false };
    });
    if (!S.parts.some(p => p.show)) S.parts.forEach(p => p.show = true);
    $('home').style.display = 'none'; $('scoreWrap').style.display = 'block'; $('dock').style.display = 'block';
    $('zo').hidden = $('zi').hidden = $('homeBtn').hidden = false;
    $('miniLogo').hidden = window.innerWidth < 520;
    $('ttl').textContent = song.title || name;
    $('sub').textContent = [song.author, song.staves.length + '파트', song.measures.length + '마디'].filter(Boolean).join(' · ');
    $('meta').textContent = song.copyright.join(' · ');
    if (!S.userScale) S.scale = defaultScale();
    buildParts(); updateRangeUI(); updatePos(0);
    renderScore();
    window.scrollTo(0, 0);
    preloadSounds();
  }

  // low parts (bass) start at 160% so they are not drowned out by the upper voices
  function isLowPart(st) {
    if (st.drum) return false;
    let sum = 0, n = 0;
    st.measures.forEach(m => m.items.forEach(it => it.notes.forEach(q => { sum += q.midi; n++; })));
    return n > 0 && sum / n < 53;
  }
  function defaultVol(st) { return isLowPart(st) ? 1.6 : 1; }

  function defaultScale() { const w = window.innerWidth; return w < 420 ? 0.72 : w < 700 ? 0.82 : 1; }

  function saveMix() { if (S.fileId) store.set('nwcp.mix.' + S.fileId, S.parts.map(p => ({ vol: p.vol, mute: p.mute, solo: p.solo, show: p.show }))); }

  // ---------- score rendering ----------
  // Layout (which measures go on which line) is computed up front; each line is drawn
  // only when it comes near the screen, one line per task, so taps stay responsive.
  const STAFF_TOP = 34; // space above the top staff line inside each staff band
  const measureCanvas = document.createElement('canvas').getContext('2d');
  const LYR_FONT = '"IBM Plex Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const LYR_ROW = 17; // height of one lyric line (verse)

  function textW(t) { let w = 0; for (const ch of t) w += /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u3040-\u30ff\u4e00-\u9fff]/.test(ch) ? 13 : 7.2; return w; }
  function lyricW(t) { try { measureCanvas.font = '12.5px ' + LYR_FONT; return measureCanvas.measureText(t).width; } catch (e) { return textW(t); } }

  function itemWidth(it) {
    let w = it.ticks >= 1920 ? 34 : it.ticks >= 960 ? 28 : it.ticks >= 480 ? 24 : 20;
    if (it.notes.some(n => n.acc)) w += 10;
    if ((it.dispDur || it.dur).dots) w += 6;
    if (it.lyrics) for (const l of it.lyrics) if (l) w = Math.max(w, textW(l.replace(/-+$/, '')) + 12);
    return w;
  }

  // Real minimum width of a measure, from VexFlow's own spacing (lyrics included), cached per view.
  function vfMinWidth(mi, vis) {
    const song = S.song, key = vis.join(',');
    const cache = song._minW || (song._minW = {});
    const c = cache[key] || (cache[key] = []);
    if (c[mi] != null) return c[mi];
    let w = 0;
    try {
      const voices = [];
      for (const k of vis) {
        const items = song.staves[k].measures[mi].items.filter(it => !it.dur.grace);
        if (!items.length) continue;
        const clefN = vfClef(staffState(k, mi).clef);
        const notes = [];
        let tup = null;
        for (const it of items) {
          const n = makeNote(it, clefN, items.length === 1); if (!n) continue;
          notes.push(n);
          const tr = it.dur.triplet;
          if (tr === 'First') tup = [n];
          else if (tr && tup) { tup.push(n); if (tr === 'End') { try { new VF.Tuplet(tup, { num_notes: 3, notes_occupied: 2 }); } catch (e) { } tup = null; } }
        }
        if (!notes.length) continue;
        const v = new VF.Voice({ num_beats: 4, beat_value: 4 }).setMode(VF.Voice.Mode.SOFT);
        v.addTickables(notes); voices.push(v);
      }
      if (voices.length) {
        const fm = new VF.Formatter();
        voices.forEach(v => fm.joinVoices([v]));
        w = fm.preCalculateMinTotalWidth(voices) + 34;
      }
    } catch (e) { w = 0; }
    c[mi] = w;
    return w;
  }

  function measureMinWidth(mi, vis) {
    let w = VF ? vfMinWidth(mi, vis) : 0;
    for (const k of vis) {
      const items = S.song.staves[k].measures[mi].items;
      let s = 18;
      for (const it of items) if (!it.dur.grace) s += itemWidth(it);
      w = Math.max(w, s);
    }
    return Math.max(w, 70);
  }

  function staffState(k, mi) {
    // clef / key / time in effect at the start of measure mi for staff k (cached)
    const st = S.song.staves[k];
    if (!st._state) {
      st._state = [];
      let clef = { type: 'Treble', shift: '' }, key = { name: 'C', count: 0 }, time = null;
      for (const m of st.measures) {
        if (m.clef) clef = m.clef;
        if (m.key) key = m.key;
        if (m.time) time = m.time;
        st._state.push({ clef, key, time });
      }
    }
    return st._state[mi];
  }

  function vfClef(c) { return CLEFNAME[c.type] || 'treble'; }
  function clefAnnot(c) { return c.shift === 'Octave Down' ? '8vb' : c.shift === 'Octave Up' ? '8va' : undefined; }

  // link every playable item of a staff to its neighbours (for ties across lines)
  function linkItems(song) {
    for (const st of song.staves) {
      let prev = null;
      st.measures.forEach((m, mi) => {
        for (const it of m.items) {
          if (it.dur.grace) continue;
          it._m = mi; it._prev = prev; it._next = null;
          if (prev) prev._next = it;
          prev = it;
        }
      });
    }
  }

  // note index inside it.notes -> key index of the drawn chord (split chords draw extra keys)
  function keyIdx(it, idx) {
    if (!it || !it._keys || it._keys.length === it.notes.length) return idx;
    return idx.map(i => Math.max(0, it._keys.findIndex(q => q.dia === it.notes[i].dia)));
  }

  function tieIdx(a, b) {
    const fi = [], li = [];
    if (!a || !b || a.kind !== 'note' || b.kind !== 'note') return null;
    a.notes.forEach((pn, i) => { if (pn.tie) { const j = b.notes.findIndex(q => q.midi === pn.midi); if (j >= 0) { fi.push(i); li.push(j); } } });
    return fi.length ? { fi, li } : null;
  }

  let renderToken = 0, observer = null, drawQueue = [], drawTimer = null;

  function renderScore() {
    if (!S.song) return;
    const score = $('score');
    if (!VF) { $('loading').style.display = 'block'; $('loading').textContent = '악보 그리기 도구를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 열어 주세요.'; return; }
    renderToken++;
    if (observer) observer.disconnect();
    drawQueue = []; clearTimeout(drawTimer);
    hlEl = curEl = null;
    score.innerHTML = '';
    $('loading').style.display = 'none';
    const song = S.song;
    const vis = S.parts.map((p, i) => p.show ? i : -1).filter(i => i >= 0);
    const scale = S.scale;
    const W = (score.clientWidth || window.innerWidth) - 12;
    const LW = Math.max(260, W / scale);
    const nM = song.measures.length;

    const startExtra = (mi) => {
      let e = 0;
      for (const k of vis) {
        const st = staffState(k, mi);
        e = Math.max(e, 40 + st.key.count * 10 + (mi === 0 || song.staves[k].measures[mi].time ? 28 : 0));
      }
      return e;
    };
    const minW = []; for (let i = 0; i < nM; i++) minW.push(measureMinWidth(i, vis));
    const sysList = [];
    let cur = [], used = 0;
    for (let i = 0; i < nM; i++) {
      const need = minW[i] + (cur.length ? 0 : startExtra(i));
      if (cur.length && used + need > LW - 14) { sysList.push(cur); cur = []; used = 0; i--; continue; }
      cur.push(i); used += need;
    }
    if (cur.length) sysList.push(cur);

    const hasLyr = vis.map(k => song.staves[k].verses || 0); // number of lyric rows under each staff
    const bandH = hasLyr.map(h => STAFF_TOP + 40 + (h ? 30 + h * LYR_ROW : 26));
    const H = 14 + bandH.reduce((a, b) => a + b, 0) + 6;
    S.layout = { vis, scale, LW, bandH, hasLyr, H, minW, startExtra, token: renderToken };
    S.mSys = [];
    S.measureBox = [];
    S.systems = sysList.map((ms, si) => {
      const div = document.createElement('div');
      div.className = 'sys';
      div.style.height = Math.ceil(H * scale) + 'px';
      div.style.width = Math.ceil(LW * scale) + 'px';
      div.style.maxWidth = '100%';
      div.dataset.si = si;
      score.append(div);
      ms.forEach(m => S.mSys[m] = si);
      const sys = { el: div, ms, si, drawn: false, measures: [], scale };
      div.addEventListener('click', (ev) => onScoreTap(ev, sys));
      return sys;
    });
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) queueDraw(+e.target.dataset.si);
    }, { rootMargin: '900px 0px' });
    S.systems.forEach(s => observer.observe(s.el));
  }

  function queueDraw(si) {
    if (S.systems[si] && !S.systems[si].drawn && drawQueue.indexOf(si) < 0) drawQueue.push(si);
    if (!drawTimer) drawTimer = setTimeout(drainQueue, 0);
  }
  function drainQueue() {
    drawTimer = null;
    const si = drawQueue.shift();
    if (si != null) ensureSys(si);
    if (drawQueue.length) drawTimer = setTimeout(drainQueue, 0); // one line per task keeps the page responsive
  }

  function ensureSys(si) {
    const sys = S.systems[si];
    if (!sys || sys.drawn) return sys;
    sys.drawn = true;
    try { drawSystem(sys); } catch (e) { console.warn('system', si, e); }
    drawRange(sys);
    if (S.lastPlayM != null && S.mSys[S.lastPlayM] === si) drawHighlight(S.lastPlayM, null);
    return sys;
  }

  let drawCounter = 0;
  function drawSystem(sys) {
    const drawId = ++drawCounter; // marks the notes drawn in this pass (older passes leave stale positions)
    const lyrQueue = [];
    const song = S.song, L = S.layout;
    const { vis, scale, LW, bandH, hasLyr, H } = L;
    const ms = sys.ms, si = sys.si;
    const div = sys.el;
    const renderer = new VF.Renderer(div, VF.Renderer.Backends.SVG);
    renderer.resize(Math.ceil(LW * scale), Math.ceil(H * scale));
    const ctx = renderer.getContext();
    ctx.scale(scale, scale);

    const base = ms.map(mi => L.minW[mi]);
    base[0] += L.startExtra(ms[0]);
    const total = base.reduce((a, b) => a + b, 0);
    const lastSys = ms[ms.length - 1] === song.measures.length - 1;
    let f = (LW - 12) / total;
    if (lastSys && f > 1.6) f = 1.25;
    const widths = base.map(b => b * f);

    const yOf = []; { let y = 14; for (let r = 0; r < vis.length; r++) { yOf.push(y); y += bandH[r]; } }
    const ties = [], curves = [];
    const lastIn = {};
    let x = 6;

    for (let c = 0; c < ms.length; c++) {
      const mi = ms[c], g = song.measures[mi], w = widths[c];
      const staves = [], voices = [], beams = [], perStaff = [];
      vis.forEach((k, r) => {
        const st = song.staves[k], m = st.measures[mi];
        const stave = new VF.Stave(x, yOf[r] + STAFF_TOP - 40, w, { space_above_staff_ln: 4, space_below_staff_ln: 0, num_lines: st.lines || 5 });
        const state = staffState(k, mi);
        if (c === 0) {
          stave.addClef(vfClef(state.clef), 'default', clefAnnot(state.clef));
          if (state.key.count) stave.addKeySignature(state.key.name);
          if ((mi === 0 || m.time) && state.time) stave.addTimeSignature(state.time.label);
        } else {
          if (m.clef) stave.addClef(vfClef(m.clef), 'small', clefAnnot(m.clef));
          if (m.key) stave.addKeySignature(m.key.name);
          if (m.time) stave.addTimeSignature(m.time.label);
          stave.setBegBarType(VF.Barline.type.NONE);
        }
        if (/Open/.test(g.begBar || '')) stave.setBegBarType(VF.Barline.type.REPEAT_BEGIN);
        const eb = g.endBar || '';
        if (/Close/.test(eb) && /Repeat/.test(eb)) stave.setEndBarType(VF.Barline.type.REPEAT_END);
        else if (/Double/.test(eb)) stave.setEndBarType(VF.Barline.type.DOUBLE);
        else if (/SectionClose/.test(eb) || mi === song.measures.length - 1) stave.setEndBarType(VF.Barline.type.END);
        if (r === 0) decorateTop(stave, g);
        stave.setContext(ctx);
        staves.push(stave);
        perStaff.push({ k, st, m, state, stave, notes: [], tuplets: [] });
      });
      const nsx = Math.max(...staves.map(s => s.getNoteStartX()));
      staves.forEach(s => s.setNoteStartX(nsx));

      for (const ps of perStaff) {
        const clefN = vfClef(ps.state.clef);
        const vfNotes = [];
        let beamGrp = null, tupGrp = null;
        const playable = ps.m.items.filter(it => !it.dur.grace);
        for (const it of playable) {
          const n = makeNote(it, clefN, playable.length === 1);
          if (!n) continue;
          it._vf = n; it._sys = si; it._drawId = drawId; vfNotes.push(n); ps.notes.push(it);
          const bo = it.opts.Beam;
          if (bo === 'First') beamGrp = [n];
          else if (bo && beamGrp) { beamGrp.push(n); if (bo === 'End') { if (beamGrp.length > 1) beams.push(beamGrp); beamGrp = null; } }
          const tr = it.dur.triplet;
          if (tr === 'First') tupGrp = [n];
          else if (tr && tupGrp) { tupGrp.push(n); if (tr === 'End') { try { ps.tuplets.push(new VF.Tuplet(tupGrp, { num_notes: 3, notes_occupied: 2, ratioed: false, bracketed: true })); } catch (e) { } tupGrp = null; } }
          // ties / slurs with the previous note of this staff
          const prev = it._prev;
          const t = tieIdx(prev, it);
          if (t) ties.push({ first_note: prev && prev._drawId === drawId && prev._vf ? prev._vf : null, last_note: n, first_indices: keyIdx(prev, t.fi), last_indices: keyIdx(it, t.li) });
          else if (prev && prev.kind === 'note' && it.kind === 'note' && prev.dur.slur && prev._drawId === drawId && prev._vf) curves.push([prev._vf, n]);
          lastIn[ps.k] = it;
        }
        if (vfNotes.length) {
          const v = new VF.Voice({ num_beats: 4, beat_value: 4 }).setMode(VF.Voice.Mode.SOFT);
          v.addTickables(vfNotes);
          voices.push(v); ps.voice = v;
        }
      }
      const vbeams = [];
      for (const grp of beams) { try { vbeams.push(new VF.Beam(grp)); } catch (e) { } }
      const fw = staves[0].getNoteEndX() - nsx - 12;
      try {
        if (voices.length) {
          const fm = new VF.Formatter();
          voices.forEach(v => fm.joinVoices([v]));
          fm.format(voices, Math.max(fw, 20));
        }
      } catch (e) { console.warn('format', mi + 1, e); }
      staves.forEach(s => s.draw());
      for (const ps of perStaff) {
        if (ps.voice) { try { ps.voice.draw(ctx, ps.stave); } catch (e) { console.warn('draw', mi + 1, e); } }
        ps.tuplets.forEach(t => { try { t.setContext(ctx).draw(); } catch (e) { } });
      }
      vbeams.forEach(b => { try { b.setContext(ctx).draw(); } catch (e) { } });

      // lyrics, dynamics, texts
      ctx.save();
      perStaff.forEach((ps, r) => {
        const lineBottom = ps.stave.getYForLine((ps.st.lines || 5) - 1);
        const lineTop = ps.stave.getYForLine(0);
        if (hasLyr[r]) lyrQueue.push([ps, lineBottom, hasLyr[r]]); // drawn once the whole line is laid out
        ctx.setFont('Times New Roman, serif', 13, 'bold', 'italic');
        for (const d of ps.m.dyn) {
          const it = ps.notes.find(q => q.start >= d.tick) || ps.notes[ps.notes.length - 1];
          const dx = it && it._vf ? noteCenter(it._vf) - 8 : ps.stave.getNoteStartX();
          ctx.fillText(d.style, dx, lineBottom + 16);
        }
        if (r === 0) {
          ctx.setFont('Times New Roman, serif', 13, 'normal', 'italic');
          for (const t of ps.m.texts) {
            const it = ps.notes.find(q => q.start >= t.tick);
            const dx = it && it._vf ? noteCenter(it._vf) - 6 : ps.stave.getNoteStartX();
            ctx.fillText(t.text, dx, lineTop - 12);
          }
          for (const t of g.tempos) {
            const it = ps.notes.find(q => q.start >= t.tick);
            const dx = it && it._vf ? noteCenter(it._vf) - 6 : ps.stave.getNoteStartX();
            ctx.setFont('Times New Roman, serif', 13, 'bold');
            ctx.fillText('= ' + Math.round(t.bpm), dx + 10, lineTop - 24);
            drawQuarter(ctx, dx + 3, lineTop - 28);
          }
        }
      });
      if (c === 0) {
        ctx.setFont('"IBM Plex Sans KR", sans-serif', 10, 'normal');
        ctx.fillText(String(mi + 1), x + 2, yOf[0] + STAFF_TOP - 22);
      }
      ctx.restore();

      // tick -> x map for the playback cursor
      const tx = new Map();
      for (const ps of perStaff) for (const it of ps.notes) if (it._vf) {
        const xx = noteCenter(it._vf);
        if (!tx.has(it.start) || tx.get(it.start) > xx) tx.set(it.start, xx);
      }
      const ticksMap = [...tx.entries()].sort((a, b) => a[0] - b[0]);
      if (!ticksMap.length || ticksMap[0][0] > 0) ticksMap.unshift([0, Math.min(nsx, ticksMap.length ? ticksMap[0][1] : nsx)]);
      ticksMap.push([g.ticks, x + w - 4]);
      // keep positions increasing so the line can only move forward inside a measure
      for (let q = 1; q < ticksMap.length; q++) if (ticksMap[q][1] < ticksMap[q - 1][1]) ticksMap[q][1] = ticksMap[q - 1][1];
      const box = { m: mi, x0: x, x1: x + w, map: ticksMap, sys };
      sys.measures.push(box);
      S.measureBox[mi] = box;
      x += w;
    }

    ctx.save();
    for (const [ps, lb, nv] of lyrQueue) drawLyrics(ctx, ps, lb, nv, drawId);
    ctx.restore();
    for (const t of ties) { try { new VF.StaveTie(t).setContext(ctx).draw(); } catch (e) { } }
    for (const [a, b] of curves) { try { new VF.Curve(a, b, { cps: [{ x: 0, y: 8 }, { x: 0, y: 8 }] }).setContext(ctx).draw(); } catch (e) { } }
    // ties running off the end of this line
    for (const k of vis) {
      const it = lastIn[k];
      const t = it && tieIdx(it, it._next);
      if (t) { const fi = keyIdx(it, t.fi); try { new VF.StaveTie({ first_note: it._vf, last_note: null, first_indices: fi, last_indices: fi }).setContext(ctx).draw(); } catch (e) { } }
    }
    if (si === 0) {
      ctx.save();
      ctx.setFont('"IBM Plex Sans KR", sans-serif', 10, 'bold');
      vis.forEach((k, r) => ctx.fillText(S.parts[k].name, 8, yOf[r] + STAFF_TOP - 21));
      ctx.restore();
    }
    sys.yTop = yOf[0] + STAFF_TOP - 8;
    sys.yBot = yOf[yOf.length - 1] + STAFF_TOP + 40 + (hasLyr[hasLyr.length - 1] ? 24 + hasLyr[hasLyr.length - 1] * LYR_ROW : 10);
  }

  // Lyrics as NWC shows them: one line per verse, syllables centred under their notes,
  // and the hyphen of a split word placed in the middle of the gap to the next syllable.
  function drawLyrics(ctx, ps, lineBottom, verses, drawId) {
    ctx.setFont(LYR_FONT, 12.5, 'normal');
    for (let v = 0; v < verses; v++) {
      const y = lineBottom + 32 + v * LYR_ROW;
      for (const it of ps.notes) {
        const syl = it.lyrics && it.lyrics[v];
        if (!syl || !it._vf) continue;
        const word = syl.replace(/-+$/, '');
        const cx = noteCenter(it._vf);
        const w = lyricW(word);
        if (word) ctx.fillText(word, cx - w / 2, y);
        if (word.length < syl.length) {
          // find the next syllable of this verse on the same line
          let nx = null;
          for (let q = it._next; q; q = q._next) {
            if (q.lyrics && q.lyrics[v] != null && q.lyrics[v] !== '') { if (q._drawId === drawId && q._vf) nx = q; break; }
          }
          const right = cx + w / 2;
          let hx = right + 3;
          if (nx) {
            const nw = lyricW(nx.lyrics[v].replace(/-+$/, ''));
            const left = noteCenter(nx._vf) - nw / 2;
            if (left - right > 8) hx = (right + left) / 2 - 3;
          }
          ctx.fillText('-', hx, y);
        }
      }
    }
  }

  function drawQuarter(ctx, x, y) {
    // small quarter note for the tempo mark (phone fonts often lack the ♩ glyph)
    ctx.setFillStyle('#000');
    ctx.fillRect(x + 3.2, y - 13, 1.2, 13);
    ctx.beginPath();
    const rx = 4, ry = 2.8, a = -0.35;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24 * Math.PI * 2;
      const px = x + rx * Math.cos(t) * Math.cos(a) - ry * Math.sin(t) * Math.sin(a);
      const py = y + rx * Math.cos(t) * Math.sin(a) + ry * Math.sin(t) * Math.cos(a);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fill();
  }

  function noteCenter(n) {
    try { return (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2; } catch (e) { return n.getAbsoluteX(); }
  }

  function decorateTop(stave, g) {
    const R = VF.Repetition.type;
    const hasCoda = S.song.measures.some(m => m.flows.some(f => f.style === 'Coda'));
    for (const fl of g.flows) {
      const s = fl.style;
      try {
        if (s === 'Segno') stave.setRepetitionTypeLeft(R.SEGNO_LEFT, 8);
        else if (s === 'Coda') stave.setRepetitionTypeLeft(R.CODA_LEFT, 8);
        else if (s === 'ToCoda') stave.setRepetitionTypeRight(R.TO_CODA, 8);
        else if (s === 'DalSegno') stave.setRepetitionTypeRight(hasCoda ? R.DS_AL_CODA : R.DS, 8);
        else if (/^DSalCoda$/i.test(s)) stave.setRepetitionTypeRight(R.DS_AL_CODA, 8);
        else if (/^DSalFine$/i.test(s)) stave.setRepetitionTypeRight(R.DS_AL_FINE, 8);
        else if (s === 'DaCapo') stave.setRepetitionTypeRight(R.DC, 8);
        else if (/^DCalCoda$/i.test(s)) stave.setRepetitionTypeRight(R.DC_AL_CODA, 8);
        else if (/^DCalFine$/i.test(s)) stave.setRepetitionTypeRight(R.DC_AL_FINE, 8);
        else if (s === 'Fine') stave.setRepetitionTypeRight(R.FINE, 8);
      } catch (e) { }
    }
    if (g.ending && g.ending.length) {
      try { stave.setVoltaType(VF.VoltaType.BEGIN_END, g.ending.join(', ') + '.', -6); } catch (e) { }
    }
  }

  function makeNote(it, clefN, alone) {
    const dd = it.dispDur || it.dur;
    const code = DURCODE[dd.name] || 'q';
    let n;
    try {
      if (it.kind === 'rest' || !it.notes.length) {
        n = new VF.StaveNote({ keys: [RESTKEY[clefN] || 'b/4'], duration: (it.fullBar ? 'w' : code) + 'r', clef: clefN, align_center: alone && (code === 'w' || it.fullBar) });
      } else {
        // split-stem chords show every note with the duration that moves time on
        const all = it.extra.length ? it.notes.concat(it.extra).sort((a, b) => a.dia - b.dia) : it.notes;
        const seen = new Set(), notes = all.filter(q => !seen.has(q.dia) && seen.add(q.dia));
        // x-shaped note heads (used for cymbals and hi-hats in drum parts)
        const head = (q) => (/^[xXz]$/.test(q.head) ? '/x2' : '');
        const o = { keys: notes.map(q => q.letter + '/' + q.oct + head(q)), duration: code, clef: clefN };
        if (it.opts.Stem === 'Up') o.stem_direction = 1;
        else if (it.opts.Stem === 'Down') o.stem_direction = -1;
        else o.auto_stem = true;
        n = new VF.StaveNote(o);
        notes.forEach((q, i) => { if (q.acc && ACC[q.acc]) n.addModifier(new VF.Accidental(ACC[q.acc]), i); });
        const up = n.getStemDirection() === 1;
        const pos = VF.Modifier.Position;
        for (const a of it.dur.arts) {
          const sym = { Staccato: 'a.', Accent: 'a>', Tenuto: 'a-', Marcato: 'a^', Staccatissimo: 'av' }[a];
          if (sym) n.addModifier(new VF.Articulation(sym).setPosition(up ? pos.BELOW : pos.ABOVE), 0);
        }
        it._keys = notes; // for tie indices
        // reserve room for the longest syllable so lyrics don't run into each other
        if (it.lyrics) {
          let longest = '';
          for (const l of it.lyrics) if (l && textW(l) > textW(longest)) longest = l;
          if (longest) {
            const proxy = longest.replace(/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u3040-\u30ff\u4e00-\u9fff]/g, 'W') + 'i';
            try { n.addModifier(new VF.Annotation(proxy).setFont('Arial', 12.5).setStyle({ fillStyle: 'rgba(0,0,0,0)', strokeStyle: 'rgba(0,0,0,0)' }).setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM), 0); } catch (e) { }
          }
        }
      }
      if (!it.fullBar) for (let d = 0; d < dd.dots; d++) VF.Dot.buildAndAttach([n], { all: true });
      if (it.fermata) n.addModifier(new VF.Articulation('a@a').setPosition(VF.Modifier.Position.ABOVE), 0);
    } catch (e) { console.warn('note', e); return null; }
    return n;
  }

  // ---------- highlighting ----------
  function boxRect(box) {
    const s = box.sys.scale;
    return { left: box.x0 * s, width: (box.x1 - box.x0) * s, top: box.sys.yTop * s, height: (box.sys.yBot - box.sys.yTop) * s };
  }
  let hlEl = null, curEl = null;
  function drawHighlight(mi, tick) {
    if (mi != null && S.mSys && S.mSys[mi] != null) ensureSys(S.mSys[mi]);
    if (mi == null || !S.measureBox[mi]) { if (hlEl) hlEl.remove(); if (curEl) curEl.remove(); return; }
    const box = S.measureBox[mi];
    if (!hlEl) { hlEl = document.createElement('div'); hlEl.className = 'hl'; }
    if (!curEl) { curEl = document.createElement('div'); curEl.className = 'cur'; }
    if (hlEl.parentNode !== box.sys.el) box.sys.el.append(hlEl);
    const r = boxRect(box);
    if (hlEl._m !== mi) { Object.assign(hlEl.style, { left: r.left + 'px', width: r.width + 'px', top: r.top + 'px', height: r.height + 'px' }); hlEl._m = mi; }
    if (tick == null || !S.showCursor) { curEl.remove(); return; }
    if (curEl.parentNode !== box.sys.el) box.sys.el.append(curEl);
    const mp = box.map;
    let xx = mp[0][1];
    for (let i = 0; i < mp.length - 1; i++) {
      if (tick >= mp[i][0] && tick <= mp[i + 1][0]) { const f = (tick - mp[i][0]) / Math.max(1, mp[i + 1][0] - mp[i][0]); xx = mp[i][1] + f * (mp[i + 1][1] - mp[i][1]); break; }
      if (tick > mp[i + 1][0]) xx = mp[i + 1][1];
    }
    curEl.style.transform = 'translateX(' + (xx * box.sys.scale).toFixed(1) + 'px)';
    if (curEl._top !== r.top) { Object.assign(curEl.style, { left: '0px', top: r.top + 'px', height: r.height + 'px' }); curEl._top = r.top; }
  }

  function drawRange(onlySys) {
    if (!onlySys) document.querySelectorAll('.rg').forEach(e => e.remove());
    const a = S.range ? S.range[0] : S.rangeA, b = S.range ? S.range[1] : S.rangeA;
    if (a == null) return;
    for (let mi = a; mi <= b; mi++) {
      const box = S.measureBox[mi]; if (!box) continue;
      if (onlySys && box.sys !== onlySys) continue;
      const el = document.createElement('div'); el.className = 'rg';
      const r = boxRect(box);
      Object.assign(el.style, { left: r.left + 'px', width: r.width + 'px', top: r.top + 'px', height: r.height + 'px' });
      box.sys.el.append(el);
    }
  }

  function followScroll(mi) {
    if (!S.follow || !S.mSys) return;
    const sys = S.systems[S.mSys[mi]]; if (!sys) return;
    const r = sys.el.getBoundingClientRect();
    const bn = $('banner');
    const topBar = Math.max($('top').getBoundingClientRect().bottom, bn.style.display === 'flex' ? bn.getBoundingClientRect().bottom : 0) + 8;
    const bottom = window.innerHeight - $('dock').getBoundingClientRect().height - 8;
    if (r.top < topBar || r.bottom > bottom) {
      window.scrollBy({ top: r.top - topBar - 10, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  // ---------- taps on the score ----------
  function onScoreTap(ev, sys) {
    ensureSys(sys.si);
    if (!sys.measures.length) return;
    const rect = sys.el.getBoundingClientRect();
    const x = (ev.clientX - rect.left) / sys.scale;
    let box = sys.measures.find(b => x >= b.x0 && x < b.x1);
    if (!box) box = x < sys.measures[0].x0 ? sys.measures[0] : sys.measures[sys.measures.length - 1];
    const mi = box.m;
    if (S.rangeMode === 1) { S.rangeA = mi; S.rangeMode = 2; updateRangeUI(); drawRange(); return; }
    if (S.rangeMode === 2) {
      const a = Math.min(S.rangeA, mi), b = Math.max(S.rangeA, mi);
      S.range = [a, b]; S.rangeMode = 0; S.rangeA = null; S.startM = a;
      if (!S.loop) setLoop(true);
      updateRangeUI(); drawRange();
      if (S.playing) { stop(); play(); } else updatePos(a);
      return;
    }
    S.startM = mi;
    if (S.range && (mi < S.range[0] || mi > S.range[1])) { S.range = null; updateRangeUI(); drawRange(); }
    S.lastPlayM = mi; updatePos(mi);
    if (S.playing) { stop(); play(); } else drawHighlight(mi, null);
  }

  function updateRangeUI() {
    const bn = $('banner'), rb = $('rangeBtn');
    rb.classList.toggle('on', !!S.range || S.rangeMode > 0);
    if (S.rangeMode === 1) { bn.style.display = 'flex'; $('bannerTxt').textContent = '구간을 시작할 마디를 누르세요'; $('bannerX').textContent = '취소'; }
    else if (S.rangeMode === 2) { bn.style.display = 'flex'; $('bannerTxt').textContent = (S.rangeA + 1) + '마디부터 · 끝낼 마디를 누르세요'; $('bannerX').textContent = '취소'; }
    else if (S.range) { bn.style.display = 'flex'; $('bannerTxt').textContent = (S.range[0] + 1) + '–' + (S.range[1] + 1) + '마디 구간' + (S.loop ? ' 반복' : '') + ' 재생'; $('bannerX').textContent = '구간 해제'; }
    else bn.style.display = 'none';
    $('posT').textContent = S.range ? (S.range[0] + 1) + '–' + (S.range[1] + 1) + '마디 구간' : '전체 재생';
  }

  function updatePos(mi, total) {
    $('posM').textContent = (mi + 1) + ' / ' + (S.song ? S.song.measures.length : 0);
  }

  // ---------- audio ----------
  // Output chain: part busses -> master volume -> compressor -> make-up gain -> limiter -> speakers.
  // The compressor + make-up gain make everything louder; the limiter keeps it from distorting.
  let ac = null, master = null, busses = [], unlockAudio = null;
  const SOUND_BASE = 'sounds/';
  const PIANO = ['A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6', 'Fs6', 'A6', 'C7'];
  const NOTE_IDX = { C: 0, Ds: 3, Fs: 6, A: 9 };
  const pianoMidi = (n) => { const m = /^([A-G]s?)(\d)$/.exec(n); return 12 * (+m[2] + 1) + NOTE_IDX[m[1]]; };
  // General MIDI drum map: note -> [sample, playback rate, level]
  const DRUM = {
    27: ['claves', 1.4, .6], 28: ['clap', 1.1, .8], 29: ['guiros', 1.3, .6], 30: ['guirol', 1.2, .6], 31: ['claves', 1.1, .8],
    32: ['sidestick', 1.3, .7], 33: ['woodh', 1.5, .6], 34: ['cowbell', 1.4, .5],
    35: ['kick', 0.94, 1.1], 36: ['kick', 1, 1.1], 37: ['sidestick', 1, .9], 38: ['snare', 1, 1], 39: ['clap', 1, .9],
    40: ['snare', 1.08, 1], 41: ['ltom', .8, 1], 42: ['hhclosed', 1, .75], 43: ['ltom', .9, 1], 44: ['hhpedal', 1, .65],
    45: ['ltom', 1, 1], 46: ['hhopen', 1, .7], 47: ['htom', .9, 1], 48: ['htom', 1, 1], 49: ['crash', 1, .6],
    50: ['htom', 1.12, 1], 51: ['ride', 1, 1.1], 52: ['china', 1, .6], 53: ['ridebell', 1, .8], 54: ['tamb', 1, .8],
    55: ['splash', 1, .6], 56: ['cowbell', 1, .7], 57: ['crash', 1.08, .6], 58: ['vibraslap', 1, .7], 59: ['ride', 1.06, 1.1],
    60: ['bongoh', 1, .9], 61: ['bongol', 1, .9], 62: ['congamute', 1, .9], 63: ['congaopen', 1, .9], 64: ['tumba', 1, .9],
    65: ['timbh', 1, .8], 66: ['timbl', 1, .8], 67: ['agogoh', 1, .7], 68: ['agogol', 1, .7], 69: ['cabasa', 1, .7],
    70: ['shaker', 1, .7], 71: ['whistles', 1, .5], 72: ['whistlel', 1, .5], 73: ['guiros', 1, .7], 74: ['guirol', 1, .7],
    75: ['claves', 1, .8], 76: ['woodh', 1, .8], 77: ['woodl', 1, .8], 78: ['cuicam', 1, .7], 79: ['cuicao', 1, .7],
    80: ['trim', 1, .7], 81: ['trio', 1, .7], 82: ['shaker', 1.1, .7], 83: ['sleigh', 1, .7], 84: ['belltree', 1, .6],
    85: ['claves', 1.6, .7], 86: ['tumba', .85, .9], 87: ['tumba', .75, .9],
  };
  // Vocal percussion (beatbox) kit: short, dry mouth sounds synthesized for this app.
  // note -> [sample, rate, level]; notes not listed fall back to the recorded drum kit.
  const VP = {
    27: ['vp_click', 1, .7], 28: ['vp_clap', 1, .8], 31: ['vp_stick', 1, .8], 32: ['vp_click', 1, .7], 33: ['vp_click', 1, .7], 34: ['vp_rim', 1, .6],
    35: ['vp_kick2', 1, 1.1], 36: ['vp_kick', 1, 1.1], 37: ['vp_stick', 1, .9], 38: ['vp_snare', 1, .95], 39: ['vp_clap', 1, .85],
    40: ['vp_snare2', 1, .95], 41: ['vp_tom6', 1, 1], 42: ['vp_hh_closed', 1, .7], 43: ['vp_tom5', 1, 1], 44: ['vp_hh_pedal', 1, .65],
    45: ['vp_tom4', 1, 1], 46: ['vp_hh_open', 1, .65], 47: ['vp_tom3', 1, 1], 48: ['vp_tom2', 1, 1], 49: ['vp_crash', 1, .55],
    50: ['vp_tom1', 1, 1], 51: ['vp_ride', 1, .7], 52: ['vp_crash', .9, .55], 53: ['vp_bell', 1, .6], 54: ['vp_shaker', 1, .7],
    55: ['vp_crash', 1.15, .5], 56: ['vp_rim', .85, .7], 57: ['vp_crash', 1.05, .55], 59: ['vp_ride', 1.05, .7],
    69: ['vp_shaker', .9, .6], 70: ['vp_shaker', 1.1, .6], 75: ['vp_click', 1, .8], 76: ['vp_click', 1.2, .8], 77: ['vp_click', .85, .8], 82: ['vp_shaker', 1, .6],
  };
  const sampleCache = {}; // name -> Promise<AudioBuffer|null>
  const buffers = {};     // name -> AudioBuffer (once loaded)
  const failedSet = new Set(); // recordings that could not be loaded (synth fallback is used)

  function makeContext() {
    if (ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = new AC({ latencyHint: 'interactive' });
    master = ac.createGain(); master.gain.value = S.masterVol;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.3;
    const makeup = ac.createGain(); makeup.gain.value = 2.2;
    const lim = ac.createDynamicsCompressor();
    lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1;
    master.connect(comp); comp.connect(makeup); makeup.connect(lim); lim.connect(ac.destination);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { }
    // iOS: a playing media element lets Web Audio sound even with the silent switch on.
    // It must be a real clip (1 s of silence); an empty looping clip makes the browser spin.
    try { unlockAudio = new Audio(URL.createObjectURL(silentWav())); unlockAudio.loop = true; } catch (e) { unlockAudio = null; }
  }

  function ensureAudio() {
    makeContext();
    if (ac.state === 'suspended') ac.resume();
    if (unlockAudio && !navigator.audioSession && /iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
      try { unlockAudio.play().catch(() => { }); } catch (e) { }
    }
    const n = S.song.staves.length;
    if (busses.length !== n + 1) {
      busses.forEach(b => { try { b.g.disconnect(); } catch (e) { } });
      busses = [];
      for (let i = 0; i < n; i++) {
        const g = ac.createGain();
        let out = g;
        if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = S.song.staves[i].drum ? 0 : n > 1 ? (i / (n - 1) - 0.5) * 0.4 : 0; g.connect(p); out = p; }
        out.connect(master);
        busses.push({ g });
      }
      const mg = ac.createGain(); mg.connect(master); busses.push({ g: mg }); // metronome
    }
    applyMix(true);
  }

  // ---- recorded samples (piano: Salamander Grand Piano, CC BY 3.0; drums: Virtuosity Drums, CC0) ----
  function b64ToBuf(s) { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; }
  function decode(buf) {
    return new Promise((res, rej) => { try { const p = ac.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); } catch (e) { rej(e); } });
  }
  function loadSample(path) {
    if (!sampleCache[path]) {
      sampleCache[path] = (async () => {
        try {
          const emb = window.NWC_SOUNDS && window.NWC_SOUNDS[path];
          const data = emb ? b64ToBuf(emb) : await (await fetch(SOUND_BASE + path)).arrayBuffer();
          const b = await decode(data);
          buffers[path] = b; return b;
        } catch (e) { console.warn('sound', path, e); failedSet.add(path); return null; }
      })();
    }
    return sampleCache[path];
  }
  function neededSamples() {
    const list = [];
    if (S.sound === 'piano') PIANO.forEach(n => list.push('piano/' + n + '.mp3'));
    if (S.song && S.song.staves.some(st => st.drum)) {
      const names = new Set();
      S.song.staves.forEach(st => { if (st.drum) st.measures.forEach(m => m.items.forEach(it => it.notes.forEach(n => names.add(drumFor(n.midi)[0])))); });
      names.forEach(n => list.push(n + '.mp3'));
    }
    return list;
  }
  let loadingPromise = null;
  function preloadSounds() {
    if (!S.song) return Promise.resolve();
    makeContext();
    const list = neededSamples().filter(p => !buffers[p]);
    if (!list.length) return Promise.resolve();
    let done = 0;
    const show = () => { if (!S.playing) $('posT').textContent = '소리 불러오는 중… ' + Math.round(done / list.length * 100) + '%'; };
    show();
    loadingPromise = Promise.all(list.map(p => loadSample(p).then(() => { done++; show(); })))
      .then(() => { loadingPromise = null; updateRangeUI(); });
    return loadingPromise;
  }

  // [folder/sample path, rate, level] for a drum note in the chosen kit
  function drumFor(midi) {
    if (S.kit === 'vp' && VP[midi]) { const v = VP[midi]; return ['vp/' + v[0], v[1], v[2]]; }
    const d = DRUM[midi] || (midi < 27 ? DRUM[35] : DRUM[42]);
    return ['drums/' + d[0], d[1], d[2]];
  }

  function silentWav() {
    const n = 8000, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(buf, 44).fill(128);
    return new Blob([buf], { type: 'audio/wav' });
  }

  function partGain(i) {
    const p = S.parts[i];
    const anySolo = S.parts.some(q => q.solo);
    if (anySolo ? !p.solo : p.mute) return 0;
    const st = S.song.staves[i];
    return p.vol * (st.volume / 127);
  }

  function applyMix(now) {
    if (!ac || !busses.length) return;
    S.parts.forEach((p, i) => { const b = busses[i]; if (b) b.g.gain.setTargetAtTime(partGain(i), ac.currentTime, now ? 0.001 : 0.03); });
    const mb = busses[busses.length - 1]; if (mb) mb.g.gain.value = 0.8;
    if (master) master.gain.setTargetAtTime(S.masterVol, ac.currentTime, 0.02);
  }

  // Low notes sound quieter (and phone speakers barely play them), so they get a gentle boost.
  function lowBoost(midi) { return midi < 60 ? 1 + (60 - midi) * 0.035 : 1; }

  const live = new Set();
  function track(nodes, g, stopAt) {
    const rec = { nodes, g };
    live.add(rec);
    nodes[0].onended = () => { live.delete(rec); try { g.disconnect(); } catch (e) { } };
    return rec;
  }

  // Like a real kit, a new hit on the same drum (or any hi-hat) cuts off the one still ringing,
  // so fast notes stay clean instead of piling up.
  const CHOKE = { hhclosed: 'hh', hhpedal: 'hh', hhopen: 'hh', kick: 'kick', snare: 'snare', rimshot: 'snare', sidestick: 'snare', clap: 'clap',
    vp_hh_closed: 'hh', vp_hh_pedal: 'hh', vp_hh_open: 'hh', vp_kick: 'kick', vp_kick2: 'kick', vp_snare: 'snare', vp_snare2: 'snare', vp_rim: 'snare', vp_stick: 'snare', vp_clap: 'clap' };
  const ringing = {}; // choke group -> voice still sounding
  const DRUM_LEVEL = 0.65;
  function drumVoice(bus, midi, at, vel) {
    const [path, rate, level] = drumFor(midi);
    const buf = buffers[path + '.mp3'];
    const name = path.slice(path.indexOf('/') + 1);
    const grp = CHOKE[name];
    if (grp && ringing[grp]) {
      try { const og = ringing[grp].g.gain; og.cancelScheduledValues(at); og.setTargetAtTime(0, at, 0.012); } catch (e) { }
      ringing[grp] = null;
    }
    const g = ac.createGain();
    g.gain.value = DRUM_LEVEL * level * (0.4 + 0.7 * vel);
    g.connect(bus);
    if (buf) {
      const src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
      src.connect(g); src.start(at);
      const rec = track([src], g);
      if (grp) ringing[grp] = rec;
      return;
    }
    // fallback when the recording could not be loaded: a short noise burst
    const len = Math.floor(ac.sampleRate * 0.25), nb = ac.createBuffer(1, len, ac.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
    const src = ac.createBufferSource(); src.buffer = nb; src.connect(g); src.start(at);
    track([src], g);
  }

  function pianoVoice(bus, midi, at, dur, vel) {
    let best = null, bd = 99;
    for (const n of PIANO) { const m = pianoMidi(n), d = Math.abs(m - midi); if (d < bd && buffers['piano/' + n + '.mp3']) { bd = d; best = n; } }
    if (!best) return false;
    const src = ac.createBufferSource();
    src.buffer = buffers['piano/' + best + '.mp3'];
    src.playbackRate.value = Math.pow(2, (midi - pianoMidi(best)) / 12);
    const g = ac.createGain();
    const amp = 0.75 * Math.pow(vel, 1.2) * lowBoost(midi);
    const end = at + Math.max(0.08, dur);
    g.gain.setValueAtTime(amp, at);
    g.gain.setTargetAtTime(0, end, 0.07); // damper
    src.connect(g); g.connect(bus);
    src.start(at); src.stop(end + 0.6);
    track([src], g);
    return true;
  }

  function voice(bus, midi, at, dur, vel) {
    if (S.sound === 'piano' && pianoVoice(bus, midi, at, dur, vel)) return;
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const g = ac.createGain();
    const end = at + Math.max(0.05, dur);
    const nodes = [];
    const amp = 0.36 * vel * lowBoost(midi);
    const low = midi < 55;
    if (S.sound === 'piano') {
      // synthesized piano (used until/unless the recorded piano loads): bright attack that mellows
      const o1 = ac.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = f;
      const o2 = ac.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2.003;
      const g2 = ac.createGain(); g2.gain.value = 0.3; o2.connect(g2);
      const flt = ac.createBiquadFilter(); flt.type = 'lowpass'; flt.Q.value = 0.8;
      flt.frequency.setValueAtTime(Math.min(9000, f * 14), at);
      flt.frequency.setTargetAtTime(Math.max(700, f * 3), at + 0.01, 0.25);
      o1.connect(flt); g2.connect(flt); flt.connect(g); nodes.push(o1, o2);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(amp * 1.1, at + 0.004);
      g.gain.setTargetAtTime(amp * 0.3, at + 0.01, 0.4);
      g.gain.setTargetAtTime(0, end, 0.05);
    } else if (S.sound === 'organ') {
      const harm = low ? [1, 2, 3, 4] : [1, 2, 3];
      const lv = low ? [1, .8, .5, .3] : [1, .5, .25];
      harm.forEach((h, i) => { const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = f * h; const gg = ac.createGain(); gg.gain.value = lv[i]; o.connect(gg); gg.connect(g); nodes.push(o); });
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(amp * 0.75, at + 0.015);
      g.gain.setValueAtTime(amp * 0.75, end);
      g.gain.linearRampToValueAtTime(0, end + 0.05);
    } else {
      const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const lfo = ac.createOscillator(); lfo.frequency.value = 5; const lg = ac.createGain(); lg.gain.value = f * 0.006;
      lfo.connect(lg); lg.connect(o.frequency);
      const flt = ac.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = Math.min(3200, Math.max(low ? 1100 : 800, f * 4)); flt.Q.value = 0.7;
      o.connect(flt); flt.connect(g); nodes.push(o, lfo);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(amp * 0.7, at + 0.06);
      g.gain.setValueAtTime(amp * 0.7, end);
      g.gain.linearRampToValueAtTime(0, end + 0.09);
    }
    g.connect(bus);
    const stopAt = end + 0.25;
    nodes.forEach(o => { o.start(at); o.stop(stopAt); });
    track(nodes, g);
  }

  function click(at, strong) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = strong ? 1760 : 1175; o.type = 'square';
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(strong ? .22 : .14, at + .002); g.gain.exponentialRampToValueAtTime(.0001, at + .06);
    o.connect(g); g.connect(busses[busses.length - 1].g);
    o.start(at); o.stop(at + .08);
    track([o], g);
  }

  // Build the timeline for a sequence of written measures.
  function buildTimeline(seq) {
    const song = S.song, G = song.measures;
    // tempo in effect at the start of every written measure
    const tStart = []; let bpm = song.firstTempo;
    for (let i = 0; i < G.length; i++) { tStart[i] = bpm; for (const t of G[i].tempos) bpm = t.bpm; }
    const events = [], marks = [];
    let T = 0;
    const pend = song.staves.map(() => new Map());
    const dyn = song.staves.map(() => .75);
    let lastM = -2;
    for (let si = 0; si < seq.length; si++) {
      const mi = seq[si], g = G[mi];
      const tempos = g.tempos;
      const startBpm = tStart[mi];
      const tts = (tick) => { // seconds from measure start to tick
        let s = 0, last = 0, b = startBpm;
        for (const t of tempos) { if (t.tick >= tick) break; s += (t.tick - last) * 60 / (b * 960); last = t.tick; b = t.bpm; }
        return s + (tick - last) * 60 / (b * 960);
      };
      const len = tts(g.ticks);
      marks.push({ t: T, d: len, m: mi, ticks: g.ticks, tts });
      if (mi !== lastM + 1) pend.forEach(p => p.clear());
      song.staves.forEach((st, k) => {
        const m = st.measures[mi];
        for (const it of m.items) {
          if (it.dyn && DYNVEL[it.dyn]) dyn[k] = DYNVEL[it.dyn];
          if (it.kind !== 'note' || it.dur.grace) { pend[k].clear(); continue; }
          const a = T + tts(it.start), b = T + tts(it.start + (it.soundTicks || it.ticks));
          const p = pend[k], np = new Map();
          const stacc = it.dur.arts.includes('Staccato') || it.dur.arts.includes('Staccatissimo');
          const acc = it.dur.arts.includes('Accent') || it.dur.arts.includes('Marcato') ? 1.18 : 1;
          if (st.drum) {
            for (const n of it.notes.concat(it.extra)) events.push({ t: a, d: 0, midi: n.midi, k, v: Math.min(1, dyn[k] * acc), drum: true });
            continue;
          }
          for (const n of it.notes) {
            let ev = p.get(n.midi);
            if (ev) { ev.d = b - ev.t; }
            else { ev = { t: a, d: b - a, midi: n.midi, k, v: Math.min(1, dyn[k] * acc), stacc }; events.push(ev); }
            if (n.tie) np.set(n.midi, ev);
          }
          for (const n of it.extra) events.push({ t: a, d: T + tts(it.start + n.ticks) - a, midi: n.midi, k, v: dyn[k], stacc });
          pend[k] = np;
        }
      });
      if (S.metro) {
        const tsig = g.time; const beat = WHOLE / tsig.den;
        for (let tk = 0, bi = 0; tk < g.ticks - 1; tk += beat, bi++) events.push({ t: T + tts(tk), click: true, strong: bi === 0 });
      }
      T += len; lastM = mi;
    }
    for (const ev of events) if (!ev.click && !ev.drum) ev.d = ev.stacc ? ev.d * 0.5 : Math.max(0.04, ev.d - 0.03);
    events.sort((x, y) => x.t - y.t);
    return { events, marks, end: T };
  }

  let PB = null, timer = null, raf = null;

  function currentSeq() {
    const song = S.song;
    if (S.range) { const a = []; for (let i = S.range[0]; i <= S.range[1]; i++) a.push(i); return a; }
    return song.order.slice();
  }

  let playReq = 0;
  function play() {
    if (!S.song) return;
    try { ensureAudio(); } catch (e) { console.warn('audio', e); return; }
    const pending = neededSamples().some(p => !buffers[p] && !failedSet.has(p));
    if (pending) {
      const req = ++playReq;
      S.playing = true; setPlayIcon(true);
      preloadSounds().then(() => { if (req === playReq && S.playing && !PB) { S.playing = false; try { playInner(); } catch (e) { console.warn('play', e); stop(); } } });
      return;
    }
    try { playInner(); } catch (e) { console.warn('play', e); stop(); }
  }

  function playInner() {
    ensureAudio();
    const seq = currentSeq();
    const tl = buildTimeline(seq);
    let startIdx = 0;
    if (S.range) startIdx = Math.max(0, seq.indexOf(Math.max(S.startM, S.range[0])));
    else { const i = seq.indexOf(S.startM); startIdx = i >= 0 ? i : 0; }
    const startT = tl.marks[startIdx] ? tl.marks[startIdx].t : 0;
    let lead = 0.08;
    if (S.countIn) {
      const g = S.song.measures[seq[startIdx]];
      const beats = g.time.num, spb = 60 / (S.song.firstTempo * (4 / g.time.den)) / S.rate;
      for (let b = 0; b < beats; b++) click(ac.currentTime + 0.08 + b * spb, b === 0);
      lead += beats * spb;
    }
    PB = { tl, seq, loopStart: 0, startT, aAudio: ac.currentTime + lead, aScore: startT, ptr: firstEvent(tl.events, startT) };
    S.playing = true; setPlayIcon(true);
    timer = setInterval(pump, 25); pump();
    raf = requestAnimationFrame(frame);
  }

  function firstEvent(evs, t) { let lo = 0, hi = evs.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (evs[mid].t < t - 1e-6) lo = mid + 1; else hi = mid; } return lo; }

  function scoreNow() { return PB.aScore + (ac.currentTime - PB.aAudio) * S.rate; }

  function pump() {
    if (!PB) return;
    try { pumpInner(); } catch (e) { console.warn('pump', e); }
  }
  function pumpInner() {
    const horizon = ac.currentTime + 0.3;
    const evs = PB.tl.events;
    for (; ;) {
      const ev = evs[PB.ptr];
      const sh = PB.aScore + (horizon - PB.aAudio) * S.rate;
      if (!ev) {
        if (PB.tl.end < sh) {
          if (S.loop) {
            PB.aAudio = PB.aAudio + (PB.tl.end - PB.aScore) / S.rate;
            PB.aScore = PB.loopStart; PB.ptr = firstEvent(evs, PB.loopStart);
            PB.wrapAt = PB.aAudio;
            continue;
          }
        }
        break;
      }
      if (ev.t >= sh) break;
      const at = PB.aAudio + (ev.t - PB.aScore) / S.rate;
      if (at >= ac.currentTime - 0.02) {
        if (ev.click) click(Math.max(at, ac.currentTime), ev.strong);
        else if (ev.drum) drumVoice(busses[ev.k].g, ev.midi, Math.max(at, ac.currentTime), ev.v);
        else voice(busses[ev.k].g, ev.midi, Math.max(at, ac.currentTime), ev.d / S.rate, ev.v);
      }
      PB.ptr++;
    }
    if (!S.loop && scoreNow() > PB.tl.end + 0.3) { stop(); S.startM = S.range ? S.range[0] : 0; S.lastPlayM = S.startM; updatePos(S.startM); }
  }

  function frame() {
    if (!PB) return;
    try { frameInner(); } catch (e) { console.warn('frame', e); }
    raf = requestAnimationFrame(frame);
  }
  function frameInner() {
    let t = scoreNow();
    if (PB.wrapAt && ac.currentTime < PB.wrapAt) t = PB.tl.end - (PB.wrapAt - ac.currentTime) * S.rate;
    else if (PB.wrapAt) { PB.wrapAt = 0; PB.lastT = PB.loopStart; }
    if (PB.lastT == null) PB.lastT = PB.startT;
    t = Math.max(t, PB.lastT); // never step backwards (count-in, lead time, timing jitter)
    PB.lastT = t;
    const mk = PB.tl.marks;
    let i = 0;
    let lo = 0, hi = mk.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (mk[mid].t <= t) { i = mid; lo = mid + 1; } else hi = mid - 1; }
    const m = mk[i];
    if (m && t >= 0) {
      const dt = Math.max(0, t - m.t);
      let tick = m.ticks * Math.min(1, dt / m.d);
      if (S.lastPlayM !== m.m) { S.lastPlayM = m.m; updatePos(m.m); followScroll(m.m); }
      drawHighlight(m.m, tick);
    }
  }

  function stop() {
    if (timer) clearInterval(timer); timer = null;
    if (raf) cancelAnimationFrame(raf); raf = null;
    if (ac) {
      const now = ac.currentTime;
      for (const r of live) { try { r.g.gain.cancelScheduledValues(now); r.g.gain.setTargetAtTime(0, now, 0.015); r.nodes.forEach(o => o.stop(now + 0.08)); } catch (e) { } }
      live.clear();
    }
    if (unlockAudio) { try { unlockAudio.pause(); } catch (e) { } }
    playReq++;
    PB = null; S.playing = false; setPlayIcon(false);
  }

  function setPlayIcon(on) {
    $('playIco').innerHTML = on ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
    $('play').setAttribute('aria-label', on ? '일시정지' : '재생');
  }

  function setLoop(on) { S.loop = on; $('loopBtn').classList.toggle('on', on); $('loopBtn').setAttribute('aria-pressed', on); updateRangeUI(); }

  function setRate(r) {
    if (PB && ac) { const now = scoreNow(); PB.aScore = now; PB.aAudio = ac.currentTime; PB.wrapAt = 0; }
    S.rate = r;
  }

  // ---------- parts sheet ----------
  function buildParts() {
    const box = $('parts'); box.innerHTML = '';
    S.parts.forEach((p, i) => {
      const row = document.createElement('div'); row.className = 'part';
      const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = COLORS[i % COLORS.length];
      const nm = document.createElement('div'); nm.className = 'pname';
      const b = document.createElement('b'); b.textContent = p.name;
      const vol = document.createElement('input'); vol.type = 'range'; vol.min = 0; vol.max = 3; vol.step = 0.05; vol.value = p.vol; vol.id = 'vol' + i;
      vol.setAttribute('aria-label', p.name + ' 볼륨');
      const pct = document.createElement('small'); pct.className = 'pct';
      const showPct = () => { pct.textContent = Math.round(p.vol * 100) + '%'; };
      vol.oninput = () => { p.vol = +vol.value; showPct(); applyMix(); saveMix(); };
      showPct();
      if (S.song.staves[i].drum) { const tag = document.createElement('em'); tag.className = 'tag'; tag.textContent = '드럼'; b.append(tag); }
      b.append(pct);
      nm.append(b, vol);
      const mk = (txt, cls, get, set, label) => {
        const bt = document.createElement('button'); bt.className = 'pb ' + cls; bt.textContent = txt; bt.setAttribute('aria-label', p.name + ' ' + label);
        const upd = () => { const v = get(); bt.classList.toggle('on', v); if (cls === 'hear' || cls === 'eye') bt.classList.toggle('off', !v); bt.setAttribute('aria-pressed', v); };
        bt.onclick = () => { set(!get()); upd(); saveMix(); };
        upd(); return bt;
      };
      const hear = mk('듣기', 'hear', () => !p.mute, v => { p.mute = !v; applyMix(); }, '듣기');
      const solo = mk('솔로', 'solo', () => p.solo, v => { p.solo = v; applyMix(); }, '솔로');
      const eye = mk('악보', 'eye', () => p.show, v => { p.show = v; if (!S.parts.some(q => q.show)) p.show = true; S.song.staves.forEach(st => st._state = null); scheduleRender(); }, '악보 표시');
      row.append(dot, nm, hear, solo, eye);
      box.append(row);
    });
  }

  let rt = null;
  function scheduleRender() { clearTimeout(rt); rt = setTimeout(renderScore, 150); }

  // ---------- wiring ----------
  $('openBtn').onclick = $('openBig').onclick = () => $('file').click();
  $('file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
  const drop = $('drop');
  addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('on'); });
  addEventListener('dragleave', () => drop.classList.remove('on'));
  addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('on'); openFile(e.dataTransfer.files[0]); });

  // pause keeps the place: the next play starts at the measure that was playing
  $('play').onclick = () => {
    if (S.playing) { stop(); if (S.lastPlayM != null) S.startM = S.lastPlayM; drawHighlight(S.startM, null); }
    else play();
  };
  $('toStart').onclick = () => { const pl = S.playing; stop(); S.startM = S.range ? S.range[0] : 0; S.lastPlayM = S.startM; updatePos(S.startM); drawHighlight(S.startM, null); followScroll(S.startM); if (pl) play(); };
  $('loopBtn').onclick = () => setLoop(!S.loop);
  $('rangeBtn').onclick = () => {
    if (S.rangeMode || S.range) { S.range = null; S.rangeMode = 0; S.rangeA = null; }
    else S.rangeMode = 1;
    updateRangeUI(); drawRange();
  };
  $('bannerX').onclick = () => { const had = !!S.range; S.range = null; S.rangeMode = 0; S.rangeA = null; updateRangeUI(); drawRange(); if (had && S.playing) { S.startM = S.lastPlayM ?? 0; stop(); play(); } };
  $('tempo').oninput = (e) => { const v = +e.target.value; $('tempoOut').textContent = v + '%'; setRate(v / 100); };
  $('partsBtn').onclick = () => $('sheet').classList.add('open');
  $('sheetBg').onclick = $('sheetX').onclick = () => $('sheet').classList.remove('open');
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('sheet').classList.remove('open');
    if (e.key === ' ' && S.song && e.target === document.body) { e.preventDefault(); $('play').click(); }
  });
  $('allOn').onclick = () => { S.parts.forEach((p, i) => { p.mute = false; p.solo = false; p.vol = defaultVol(S.song.staves[i]); }); buildParts(); applyMix(); saveMix(); };
  $('sound').onchange = (e) => { S.sound = e.target.value; store.set('nwcp.sound', S.sound); preloadSounds(); };
  $('kit').onchange = (e) => { S.kit = e.target.value; store.set('nwcp.kit', S.kit); preloadSounds(); };
  $('masterVol').oninput = (e) => { S.masterVol = +e.target.value / 100; $('masterOut').textContent = e.target.value + '%'; store.set('nwcp.master', S.masterVol); applyMix(); };
  $('metro').onchange = (e) => { S.metro = e.target.checked; if (S.playing) { S.startM = S.lastPlayM ?? S.startM; stop(); play(); } };
  $('countIn').onchange = (e) => { S.countIn = e.target.checked; };
  $('follow').onchange = (e) => { S.follow = e.target.checked; };
  $('showCursor').onchange = (e) => { S.showCursor = e.target.checked; store.set('nwcp.cursor', S.showCursor); if (!S.showCursor && curEl) curEl.remove(); };
  const ZOOMS = [0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.45, 1.6];
  function zoom(d) {
    let i = 0; ZOOMS.forEach((z, k) => { if (Math.abs(z - S.scale) < Math.abs(ZOOMS[i] - S.scale)) i = k; });
    const ni = Math.min(ZOOMS.length - 1, Math.max(0, i + (d > 0 ? 1 : -1)));
    S.userScale = true; S.scale = ZOOMS[ni];
    store.set('nwcp.scale', S.scale);
    toast('악보 크기 ' + Math.round(S.scale * 100) + '%');
    renderScore();
    const m = S.lastPlayM ?? S.startM;
    if (m) { const sys = S.systems[S.mSys[m]]; if (sys) sys.el.scrollIntoView({ block: 'center' }); }
  }
  $('zi').onclick = () => zoom(0.1);
  $('zo').onclick = () => zoom(-0.1);
  let lastW = innerWidth;
  addEventListener('resize', () => { if (Math.abs(innerWidth - lastW) > 30) { lastW = innerWidth; if (!S.userScale) S.scale = defaultScale(); scheduleRender(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.playing) { /* keep playing in background where allowed */ } });

  let toastT = null;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1200);
  }

  // ---------- start ----------
  S.sound = store.get('nwcp.sound', 'piano'); $('sound').value = S.sound;
  S.kit = store.get('nwcp.kit', 'vp'); $('kit').value = S.kit;
  S.masterVol = store.get('nwcp.master', 1);
  S.showCursor = store.get('nwcp.cursor', true); $('showCursor').checked = S.showCursor;
  $('masterVol').value = Math.round(S.masterVol * 100); $('masterOut').textContent = Math.round(S.masterVol * 100) + '%';
  { const sc = store.get('nwcp.scale', null); if (sc) { S.scale = sc; S.userScale = true; } }
  // iPhone / iPad: show how to pick files from Google Drive
  if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) $('iosHelp').hidden = false;

  function start() {
    const last = store.get('nwcp.last', null);
    const rec = last && store.get('nwcp.recent', []).find(r => r.id === last);
    if (rec && store.get('nwcp.reopen', true)) openBytes(unb64(rec.data), rec.name);
    else showHome();
  }
  // installed app (desktop Chrome/Edge): open .nwc files chosen with "Open with"
  if (window.launchQueue && window.launchQueue.setConsumer) {
    window.launchQueue.setConsumer(async (params) => {
      const h = params.files && params.files[0];
      if (h) { try { openFile(await h.getFile()); } catch (e) { } }
    });
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ open: !!S.song }));
  if (hot && hot.ready) hot.ready(() => start()); else start();
  $('homeBtn').onclick = () => { store.set('nwcp.last', null); S.song = null; $('sheet').classList.remove('open'); showHome(); window.scrollTo(0, 0); };
}
