// NWC (NoteWorthy Composer 2.75) / nwctxt parser and score model.
// Exposes a global `NWC` object: NWC.decode(bytes) -> text, NWC.parse(text) -> song.
(function (root) {
  'use strict';

  const WHOLE = 3840; // ticks in a whole note (quarter = 960)
  const DUR = { Whole: 3840, Half: 1920, '4th': 960, '8th': 480, '16th': 240, '32nd': 120, '64th': 60 };
  const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
  const LETTERS = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
  // Diatonic number (C0 = 0) of the middle staff line for each clef.
  const CLEF_MID = { Treble: 34, Bass: 22, Alto: 28, Tenor: 26, Percussion: 22 };
  const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
  const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

  // ---------- decoding ----------
  async function inflate(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('deflate');
        const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
        return new Uint8Array(await out.arrayBuffer());
      } catch (e) { /* fall through to pako */ }
    }
    if (root.pako) return root.pako.inflate(bytes);
    throw new Error('이 브라우저는 압축 해제를 지원하지 않아요.');
  }

  function bytesToText(b) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
    catch (e) {
      try { return new TextDecoder('euc-kr').decode(b); }
      catch (e2) { return new TextDecoder('utf-8').decode(b); }
    }
  }

  function startsWith(b, s) {
    for (let i = 0; i < s.length; i++) if (b[i] !== s.charCodeAt(i)) return false;
    return true;
  }

  function indexOfAscii(b, s) {
    outer: for (let i = 0; i + s.length <= b.length; i++) {
      for (let j = 0; j < s.length; j++) if (b[i + j] !== s.charCodeAt(j)) continue outer;
      return i;
    }
    return -1;
  }

  async function decode(bytes) {
    let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (startsWith(b, '[NWZ]')) b = await inflate(b.subarray(6));
    const i = indexOfAscii(b, '!NoteWorthyComposer');
    if (i < 0) {
      if (startsWith(b, '[NoteWorthy') && root.NWCBin) return root.NWCBin.toText(b);
      throw new Error('nwc 파일 형식을 알아볼 수 없어요.');
    }
    return bytesToText(b.subarray(i));
  }

  // ---------- line parsing ----------
  function parseLine(line) {
    // "|Type|Key:Value|Key:"quoted|value"" ; quotes may contain | and escaped chars
    const parts = [];
    let cur = '', q = false;
    for (let i = 1; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '\\' && i + 1 < line.length) { cur += c + line[++i]; continue; }
        if (c === '"') q = false;
        cur += c;
      } else if (c === '"') { q = true; cur += c; }
      else if (c === '|') { parts.push(cur); cur = ''; }
      else cur += c;
    }
    parts.push(cur);
    const type = parts.shift();
    const f = {};
    for (const p of parts) {
      const k = p.indexOf(':');
      if (k < 0) { f[p] = true; continue; }
      f[p.slice(0, k)] = p.slice(k + 1);
    }
    return { type, f };
  }

  function unquote(s) {
    if (s == null) return '';
    s = String(s);
    if (s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1);
    return s.replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c === 'r' ? '' : c === 't' ? ' ' : c));
  }

  function list(s) { return s ? String(s).split(',') : []; }

  function parseDur(s) {
    const items = list(s);
    let base = DUR[items[0]] || 960;
    let ticks = base, dots = 0, triplet = null, grace = false;
    const arts = [];
    let slur = false;
    for (const it of items.slice(1)) {
      if (it === 'Dotted') { dots = 1; }
      else if (it === 'DblDotted') { dots = 2; }
      else if (it.startsWith('Triplet')) triplet = it.split('=')[1] || 'Middle';
      else if (it === 'Grace') grace = true;
      else if (it === 'Slur') slur = true;
      else if (it === 'Staccato' || it === 'Accent' || it === 'Tenuto' || it === 'Marcato' || it === 'Staccatissimo') arts.push(it);
    }
    if (dots === 1) ticks = base * 1.5;
    if (dots === 2) ticks = base * 1.75;
    if (triplet) ticks = ticks * 2 / 3;
    if (grace) ticks = 0;
    return { name: items[0] || '4th', ticks: Math.round(ticks), dots, triplet, grace, slur, arts };
  }

  function parsePos(s) {
    const m = /^([#bnxv]?)(-?\d+)([a-zA-Z]?)(\^?)/.exec(String(s).trim());
    if (!m) return null;
    return { acc: m[1] || '', pos: parseInt(m[2], 10), head: m[3] || '', tie: m[4] === '^' };
  }

  function parseOpts(s) {
    const o = {};
    for (const it of list(s)) {
      const k = it.indexOf('=');
      if (k < 0) o[it] = true; else o[it.slice(0, k)] = it.slice(k + 1);
    }
    return o;
  }

  function keyFromSig(sig) {
    const alter = {};
    let sharps = 0, flats = 0;
    for (const it of list(sig)) {
      if (!it || it === 'C') continue;
      const L = it[0].toUpperCase();
      const a = it.slice(1);
      if (a === '#') { alter[L] = 1; sharps++; }
      else if (a === 'b') { alter[L] = -1; flats++; }
    }
    const SK = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
    const FK = ['C', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
    const name = sharps >= flats ? SK[Math.min(sharps, 7)] : FK[Math.min(flats, 7)];
    return { alter, name, count: sharps || flats };
  }

  function timeFromSig(sig) {
    if (sig === 'Common') return { num: 4, den: 4, label: 'C', ticks: WHOLE };
    if (sig === 'AllaBreve') return { num: 2, den: 2, label: 'C|', ticks: WHOLE };
    const m = /^(\d+)\/(\d+)$/.exec(sig || '');
    if (!m) return { num: 4, den: 4, label: '4/4', ticks: WHOLE };
    const num = +m[1], den = +m[2];
    return { num, den, label: num + '/' + den, ticks: Math.round(WHOLE * num / den) };
  }

  const ACC_ALTER = { '#': 1, b: -1, n: 0, x: 2, v: -2 };

  // ---------- lyrics ----------
  function splitLyrics(text) {
    const out = [];
    let cur = '';
    const push = () => { if (cur.length) out.push(cur); cur = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { push(); continue; }
      if (c === '-') {
        cur += '-';
        // a run of hyphens stays together, then ends the syllable
        while (text[i + 1] === '-') { cur += '-'; i++; }
        push();
        continue;
      }
      cur += c;
    }
    push();
    return out;
  }

  // ---------- main parse ----------
  function parse(text) {
    const lines = text.split(/\r?\n/);
    const song = { title: '', author: '', lyricist: '', copyright: [], staves: [], version: '' };
    let st = null;
    const head = lines[0] || '';
    const vm = /\((\d[\d.]*)\)/.exec(head);
    song.version = vm ? vm[1] : '';

    for (const raw of lines) {
      if (!raw || raw[0] !== '|') continue;
      const { type, f } = parseLine(raw);
      switch (type) {
        case 'SongInfo':
          song.title = unquote(f.Title); song.author = unquote(f.Author); song.lyricist = unquote(f.Lyricist);
          song.copyright = [unquote(f.Copyright1), unquote(f.Copyright2)].filter(Boolean);
          break;
        case 'AddStaff':
          st = { name: unquote(f.Name), label: unquote(f.Label), group: unquote(f.Group), objs: [], lyrics: [],
            volume: 127, pan: 64, muted: false, patch: 0, trans: 0, channel: song.staves.length + 1, visible: true, lines: 5 };
          song.staves.push(st);
          break;
        case 'StaffProperties':
          if (!st) break;
          if (f.Volume != null) st.volume = +f.Volume;
          if (f.StereoPan != null) st.pan = +f.StereoPan;
          if (f.Muted != null) st.muted = f.Muted === 'Y';
          if (f.Channel != null) st.channel = +f.Channel;
          if (f.Visible != null) st.visible = f.Visible !== 'N';
          if (f.Lines != null) st.lines = +f.Lines;
          if (f.EndingBar) st.endingBar = f.EndingBar;
          break;
        case 'StaffInstrument':
          if (!st) break;
          if (f.Patch != null) st.patch = +f.Patch;
          if (f.Trans != null) st.trans = +f.Trans;
          if (f.Name) st.instrument = unquote(f.Name);
          break;
        case 'Lyrics':
          break;
        default:
          if (!st) break;
          if (/^Lyric\d+$/.test(type)) {
            st.lyrics[+type.slice(5) - 1] = splitLyrics(unquote(f.Text));
          } else {
            st.objs.push({ type, f });
          }
      }
    }
    if (!song.staves.length) throw new Error('악보에 파트(스태프)가 없어요.');
    build(song);
    return song;
  }

  // Turn raw objects of each staff into measures with notes, pitches and lyrics.
  function build(song) {
    let maxMeasures = 0;
    for (const st of song.staves) {
      let clef = 'Treble', octave = 0, key = keyFromSig(''), time = timeFromSig('Common');
      const measures = [];
      const newMeasure = () => ({ items: [], ticks: 0, clef: null, key: null, time: null,
        begBar: null, endBar: null, repeat: 0, ending: null, flows: [], tempos: [], dyn: [], texts: [] });
      let m = newMeasure();
      let barAcc = {}; // diatonic number -> alter, within the bar
      let tieCarry = {}; // diatonic number -> alter for tied notes crossing bar
      let pendingFermata = false;
      let pendingDyn = null;
      let lastNoteItem = null;

      const pitchOf = (p) => {
        const dia = CLEF_MID[clef] + p.pos;
        const letter = LETTERS[((dia % 7) + 7) % 7];
        const oct = Math.floor(dia / 7);
        let alter;
        if (p.acc) { alter = ACC_ALTER[p.acc]; barAcc[dia] = alter; }
        else if (dia in barAcc) alter = barAcc[dia];
        else if (dia in tieCarry) alter = tieCarry[dia];
        else alter = key.alter[letter.toUpperCase()] || 0;
        const midi = 12 * (oct + 1) + STEP_SEMI[((dia % 7) + 7) % 7] + alter + octave + st.trans;
        return { dia, letter, oct, alter, midi };
      };

      for (const o of st.objs) {
        const f = o.f;
        switch (o.type) {
          case 'Clef': {
            clef = f.Type || 'Treble';
            octave = f.OctaveShift === 'Octave Down' ? -12 : f.OctaveShift === 'Octave Up' ? 12 : 0;
            m.clef = { type: clef, shift: f.OctaveShift || '' };
            break;
          }
          case 'Key': key = keyFromSig(f.Signature); m.key = key; break;
          case 'TimeSig': time = timeFromSig(f.Signature); m.time = time; break;
          case 'Tempo': {
            const baseMap = { Eighth: 0.5, 'Eighth Dotted': 0.75, Quarter: 1, 'Quarter Dotted': 1.5, Half: 2, 'Half Dotted': 3 };
            const bpm = (+f.Tempo || 120) * (baseMap[f.Base] || 1);
            m.tempos.push({ tick: m.ticks, bpm, text: unquote(f.Text) });
            break;
          }
          case 'TempoVariance':
            if (f.Style === 'Fermata') pendingFermata = true;
            else m.texts.push({ tick: m.ticks, text: f.Style === 'Ritardando' ? 'rit.' : f.Style === 'Accelerando' ? 'accel.' : f.Style === 'Rallentando' ? 'rall.' : f.Style === 'Breath Mark' ? '’' : (f.Style || '') });
            break;
          case 'Dynamic':
            pendingDyn = f.Style;
            m.dyn.push({ tick: m.ticks, style: f.Style });
            break;
          case 'Flow':
            m.flows.push({ style: f.Style, tick: m.ticks });
            break;
          case 'Ending':
            m.ending = list(f.Endings).map(Number).filter(Boolean);
            break;
          case 'Text':
            m.texts.push({ tick: m.ticks, text: unquote(f.Text) });
            break;
          case 'Bar': {
            const style = f.Style || 'Single';
            if (m.items.length === 0 && m.ticks === 0) {
              // a bar before any notes: it's the opening barline of this measure
              if (/Open/.test(style)) m.begBar = style;
              break;
            }
            m.endBar = style;
            if (/Close/.test(style)) m.repeat = +f.Repeat || 2;
            fullBarRest(m, time);
            measures.push(m);
            m = newMeasure();
            if (/Open/.test(style)) m.begBar = style;
            // tied notes keep their accidental into the next bar
            const nc = {};
            if (lastNoteItem) for (const n of lastNoteItem.notes) if (n.tie) nc[n.dia] = n.alter;
            tieCarry = nc; barAcc = {};
            break;
          }
          case 'Note': case 'Chord': case 'Rest': case 'RestChord': {
            const d = parseDur(f.Dur);
            const opts = parseOpts(f.Opts);
            const item = { kind: o.type === 'Rest' || o.type === 'RestChord' ? 'rest' : 'note', start: m.ticks,
              ticks: d.ticks, dur: d, opts, notes: [], extra: [], lyric: null, fermata: pendingFermata, dyn: pendingDyn };
            pendingFermata = false; pendingDyn = null;
            if (o.type !== 'Rest') {
              for (const ps of list(f.Pos)) {
                const p = parsePos(ps); if (!p) continue;
                if (o.type === 'RestChord') continue;
                const pc = pitchOf(p);
                item.notes.push({ ...p, ...pc });
              }
              if (f.Pos2 && f.Dur2) {
                // split-stem chord: time moves on by the shorter voice, the longer one keeps sounding
                const d2 = parseDur(f.Dur2);
                for (const ps of list(f.Pos2)) {
                  const p = parsePos(ps); if (!p) continue;
                  item.extra.push({ ...p, ...pitchOf(p), ticks: d2.ticks });
                }
                if (item.extra.length) {
                  item.soundTicks = d.ticks;
                  if (d2.ticks < item.ticks || !item.notes.length) { item.ticks = d2.ticks; item.dispDur = d2; }
                }
              }
              if (item.notes.length) {
                item.notes.sort((a, b) => a.dia - b.dia);
                lastNoteItem = item;
              } else if (o.type === 'RestChord') item.kind = 'rest';
            } else if (f.Pos) {
              const p = parsePos(f.Pos); if (p) item.restPos = p.pos;
            }
            if (o.type === 'RestChord' && item.extra.length) {
              // the notes of a rest chord become the visible voice
              item.kind = 'note'; item.notes = item.extra.map(n => ({ ...n })); item.extra = [];
              item.dispDur = parseDur(f.Dur2); item.soundTicks = item.dispDur.ticks;
              item.ticks = Math.min(d.ticks, item.dispDur.ticks);
            }
            if (item.notes.length) item.notes.sort((a, b) => a.dia - b.dia);
            m.items.push(item);
            m.ticks += item.ticks;
            break;
          }
          default: break;
        }
      }
      if (m.items.length || m.flows.length) { fullBarRest(m, time); measures.push(m); }
      st.measures = measures;
      st.ending = st.endingBar;
      maxMeasures = Math.max(maxMeasures, measures.length);
      assignLyrics(st);
      st.drum = isDrumStaff(st);
    }

    // pad staves with empty measures so every staff has the same count
    for (const st of song.staves) {
      while (st.measures.length < maxMeasures) {
        st.measures.push({ items: [], ticks: 0, clef: null, key: null, time: null, begBar: null, endBar: null,
          repeat: 0, ending: null, flows: [], tempos: [], dyn: [], texts: [] });
      }
    }

    // global measure info
    const g = [];
    let time = timeFromSig('Common');
    for (let i = 0; i < maxMeasures; i++) {
      let len = 0, flows = [], tempos = [], begBar = null, endBar = null, repeat = 0, ending = null;
      for (const st of song.staves) {
        const mm = st.measures[i];
        if (mm.time) time = mm.time;
        len = Math.max(len, mm.ticks);
        for (const fl of mm.flows) if (!flows.some(x => x.style === fl.style)) flows.push(fl);
        for (const t of mm.tempos) tempos.push(t);
        begBar = begBar || mm.begBar; endBar = endBar || mm.endBar;
        repeat = Math.max(repeat, mm.repeat); ending = ending || mm.ending;
      }
      if (len === 0) len = time.ticks;
      tempos.sort((a, b) => a.tick - b.tick);
      g.push({ index: i, ticks: len, flows, tempos, begBar, endBar, repeat, ending, time });
    }
    song.measures = g;
    song.order = playOrder(g);
    song.firstTempo = 120;
    outer: for (const mm of g) if (mm.tempos.length) { song.firstTempo = mm.tempos[0].bpm; break outer; }
  }

  // NWC rule: a whole rest alone in a measure lasts the whole measure, whatever the time signature.
  function fullBarRest(m, time) {
    const it = m.items.length === 1 ? m.items[0] : null;
    if (it && it.kind === 'rest' && it.dur.name === 'Whole' && !it.dur.dots && !it.dur.triplet) {
      it.ticks = time.ticks; it.fullBar = true; m.ticks = time.ticks;
    }
  }

  // Give every verse its syllables: it.lyrics[v] for verse v (it.lyric = verse 1, kept for older code).
  function assignLyrics(st) {
    const eligible = [];
    let prevTie = new Set(), prevSlur = false;
    for (const m of st.measures) {
      for (const it of m.items) {
        if (it.kind !== 'note') continue;
        const tiedIn = it.notes.length && it.notes.every(n => prevTie.has(n.midi));
        const opt = it.opts.Lyric;
        const ok = opt === 'Always' || (opt !== 'Never' && !it.dur.grace && !tiedIn && !prevSlur);
        prevTie = new Set(it.notes.filter(n => n.tie).map(n => n.midi));
        prevSlur = it.dur.slur;
        if (ok) eligible.push(it);
      }
    }
    st.verses = 0;
    st.lyrics.forEach((verse, v) => {
      if (!verse || !verse.length) return;
      st.verses = Math.max(st.verses, v + 1);
      for (let k = 0; k < eligible.length && k < verse.length; k++) {
        const it = eligible[k], syl = verse[k];
        (it.lyrics || (it.lyrics = []))[v] = /^_+$/.test(syl) ? '' : syl;
      }
    });
    for (const it of eligible) if (it.lyrics) it.lyric = it.lyrics[0] || null;
  }

  // Percussion part: MIDI channel 10, percussion clef, or a drum-like part name.
  function isDrumStaff(st) {
    if (st.channel === 10) return true;
    if (st.objs.some(o => o.type === 'Clef' && o.f.Type === 'Percussion')) return true;
    return /perc|drum|beat|\bvp\b|v\.p|퍼커|퍼쿠|드럼|비트/i.test((st.name || '') + ' ' + (st.label || ''));
  }

  // Order in which written measures are played, following repeats, endings, D.S./D.C., Coda and Fine.
  function playOrder(g) {
    const n = g.length;
    const has = (i, re) => g[i].flows.some(f => re.test(f.style));
    let segno = -1, coda = -1;
    for (let i = 0; i < n; i++) {
      if (segno < 0 && has(i, /^Segno$/)) segno = i;
      if (coda < 0 && has(i, /^Coda$/)) coda = i;
    }
    const order = [];
    let i = 0, repStart = 0, pass = 1, jumped = false, guard = 0;
    const closeCount = {};
    let dsDone = false, dcDone = false;
    while (i < n && guard++ < 20000) {
      const mm = g[i];
      if (mm.ending && mm.ending.length && !jumped) {
        if (!mm.ending.includes(pass)) { i++; continue; }
      } else if (mm.ending && mm.ending.length && jumped) {
        // on the D.S./D.C. pass play only the last ending
        const last = Math.max.apply(null, mm.ending);
        let maxAll = last;
        for (let j = 0; j < n; j++) if (g[j].ending) maxAll = Math.max(maxAll, ...g[j].ending);
        if (!mm.ending.includes(maxAll) && mm.ending.length) { i++; continue; }
      }
      order.push(i);
      if (jumped && has(i, /Fine/) && !has(i, /^D/)) break;
      if (jumped && has(i, /ToCoda/) && coda > i) { i = coda; continue; }
      if (/Close/.test(mm.endBar || '') && !jumped) {
        const times = mm.repeat || 2;
        const c = closeCount[i] || 1;
        if (c < times) { closeCount[i] = c + 1; pass = c + 1; i = repStart; continue; }
        closeCount[i] = 1;
        pass = 1;
        repStart = i + 1;
      }
      if (!dsDone && has(i, /^(DalSegno|DS)/)) { dsDone = true; jumped = true; i = segno >= 0 ? segno : 0; pass = 1; continue; }
      if (!dcDone && has(i, /^(DaCapo|DC)/)) { dcDone = true; jumped = true; i = 0; pass = 1; continue; }
      i++;
      if (i < n && /Open/.test(g[i].begBar || '')) { repStart = i; if (!(g[i - 1] && /Close/.test(g[i - 1].endBar || ''))) pass = 1; }
    }
    return order;
  }

  root.NWC = { decode, parse, parseLine, splitLyrics, WHOLE };
  if (typeof module !== 'undefined') module.exports = root.NWC;
})(typeof window !== 'undefined' ? window : globalThis);
