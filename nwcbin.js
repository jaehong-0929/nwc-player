// Reader for the binary .nwc formats of NoteWorthy Composer 1.30 – 2.5.
// It converts a binary file into NWC 2.75 text (nwctxt), which parser.js understands.
// Exposes NWCBin.toText(bytes) on the global object.
(function (root) {
  'use strict';

  const V130 = 0x011E, V150 = 0x0132, V155 = 0x0137, V170 = 0x0146, V175 = 0x014B,
    V200 = 0x0200, V205 = 0x0205, V275 = 0x024B;
  const KNOWN = [V130, V150, V155, V170, V175, V200, 0x0201, 0x0202, V205];
  const HEADER = '[NoteWorthy ArtWare]\0\0\0[NoteWorthy Composer]\0';

  const DUR = ['Whole', 'Half', '4th', '8th', '16th', '32nd', '64th'];
  const ACC = ['#', 'b', 'n', 'x', 'v', ''];
  const CLEF = ['Treble', 'Bass', 'Alto', 'Tenor', 'Percussion'];
  const BAR = ['Single', 'Double', 'SectionOpen', 'SectionClose', 'LocalRepeatOpen', 'LocalRepeatClose',
    'MasterRepeatOpen', 'MasterRepeatClose', 'Transparent'];
  const FLOW = ['Coda', 'Segno', 'Fine', 'ToCoda', 'DaCapo', 'DCalCoda', 'DCalFine', 'DalSegno', 'DSalCoda', 'DSalFine'];
  const DYN = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
  const TEMPVAR = ['Breath Mark', 'Caesura', 'Fermata', 'Accelerando', 'Allargando', 'Rallentando',
    'Ritardando', 'Ritenuto', 'Rubato', 'Stringendo'];
  const TEMPO_BASE = ['Eighth', 'Eighth Dotted', 'Quarter', 'Quarter Dotted', 'Half', 'Half Dotted'];
  const ENDING_BAR = ['Section Close', 'Master Repeat Close', 'Single', 'Double', 'Open (hidden)'];

  // ---- text decoding: UTF-8, else Korean (CP949), else Western ----
  const tdUtf8 = new TextDecoder('utf-8', { fatal: true });
  let tdKr = null, tdW = null;
  try { tdKr = new TextDecoder('euc-kr'); } catch (e) { }
  try { tdW = new TextDecoder('windows-1252'); } catch (e) { }

  function isKorean(b) {
    let high = 0;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (c < 0x80) continue;
      high++;
      const n = b[i + 1];
      if (c >= 0x81 && c <= 0xFE && n != null && ((n >= 0x41 && n <= 0x5A) || (n >= 0x61 && n <= 0x7A) || (n >= 0x81 && n <= 0xFE))) { i++; continue; }
      return false;
    }
    return high > 0;
  }

  function str(bytes) {
    if (!bytes.length) return '';
    try { return tdUtf8.decode(bytes); } catch (e) { }
    if (tdKr && isKorean(bytes)) return tdKr.decode(bytes);
    if (tdW) return tdW.decode(bytes);
    return String.fromCharCode.apply(null, bytes);
  }

  // ---- little-endian byte reader ----
  class Reader {
    constructor(u8) { this.b = u8; this.p = 0; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
    get left() { return this.b.length - this.p; }
    need(n) { if (this.p + n > this.b.length) throw new Error('파일이 예상보다 일찍 끝나요.'); }
    u8() { this.need(1); return this.b[this.p++]; }
    i8() { this.need(1); return this.dv.getInt8(this.p++); }
    u16() { this.need(2); const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
    i16() { this.need(2); const v = this.dv.getInt16(this.p, true); this.p += 2; return v; }
    bytes(n) { this.need(n); const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
    skip(n) { this.p += n; }
    zeros() { while (this.p < this.b.length && this.b[this.p] === 0) this.p++; }
    cstr() { const s = this.p; while (this.p < this.b.length && this.b[this.p] !== 0) this.p++; const v = this.b.subarray(s, this.p); this.p++; return str(v); }
    word() { const s = this.p; while (this.p < this.b.length && this.b[this.p] > 32) this.p++; const v = this.b.subarray(s, this.p); this.p++; return str(v); }
  }

  // ---- nwctxt helpers ----
  const q = (s) => '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, '\\n').replace(/\t/g, ' ') + '"';
  const line = (type, fields) => '|' + [type].concat(fields.filter(Boolean)).join('|');

  // ---- objects ----
  function readObject(r, ver) {
    let type;
    if (ver >= V205) { type = r.u8(); r.skip(1); } else type = r.i16();
    const o = { type };
    if (ver >= V170) o.vis = r.u8();
    switch (type) {
      case 0: o.clef = r.i16(); o.shift = r.i16(); break;
      case 1: o.flat = r.u8(); r.skip(1); o.sharp = r.u8(); r.skip(7); if (ver >= V205) r.skip(2); break;
      case 2: o.style = r.u8(); o.repeat = r.u8(); break;
      case 3: o.style = r.u8(); r.skip(1); if (ver >= V205) r.skip(3); break;
      case 4: if (ver < V170) r.skip(6); else if (ver < V200) r.skip(8); else { r.skip(8); r.cstr(); r.skip(9); } break;
      case 5: o.beats = r.i16(); o.beatType = r.i16(); o.style = r.i16(); break;
      case 6: r.i8(); r.u8(); o.value = r.i16(); o.base = r.u8(); if (ver < V170) r.skip(2); o.text = r.cstr(); break;
      case 7:
        if (ver >= V170) { r.i8(); r.u8(); o.style = r.u8(); r.skip(4); }
        else { const pl = r.u8(); r.i8(); o.style = pl & 7; r.skip(4); }
        break;
      case 8: readNote(r, ver, o); break;
      case 9: readRest(r, ver, o); break;
      case 10: {
        const d = r.bytes(ver <= V170 ? 12 : 8);
        o.dur = d[0] & 0x0f;
        if (ver >= V200 && (d[7] & 0x40)) r.u8();
        o.count = r.i16();
        break;
      }
      case 11: r.skip(ver >= V170 ? 3 : ver <= V155 ? 4 : 2); break;
      case 12: if (ver >= V170) { r.i8(); r.u8(); } o.style = r.i16(); break;
      case 13: r.i8(); r.u8(); r.skip(ver <= V155 ? 0x1E : 32); break;
      case 14: {
        if (ver >= V170) { r.i8(); r.u8(); o.style = r.u8(); o.delay = r.u8(); }
        else { o.style = r.u8() & 0x0f; r.i8(); r.u8(); o.delay = r.u8(); }
        if (ver < V200 && o.style >= 1) o.style = (o.style + 1) & 0xff;
        break;
      }
      case 15: r.skip(ver >= V170 ? 3 : 2); break;
      case 16: r.skip(ver >= V170 ? 3 : 2); break;
      case 17: if (ver >= V170) { r.i8(); r.skip(1); r.u8(); } else { r.u8(); r.i8(); } o.text = r.cstr(); break;
      case 18: readRest(r, ver, o); o.count = r.i16(); break;
      case 20: if (ver >= V205) r.i16(); else r.u8(); r.skip(2); break;
      default: throw new Error('알 수 없는 악보 기호(' + type + ')가 있어요.');
    }
    if (type === 10 || type === 18) {
      o.kids = [];
      for (let i = 0; i < o.count; i++) o.kids.push(readObject(r, ver));
    }
    return o;
  }

  function readNote(r, ver, o) {
    const dur = r.u8(), d2 = r.bytes(3), a1 = r.bytes(2), pos = r.i8(), a2 = r.u8();
    if (ver <= V170) r.skip(2);
    if (ver >= V200 && (a2 & 0x40)) r.u8();
    o.dur = dur & 0x0f;
    o.dots = (a1[0] & 0x01) ? 2 : (a1[0] & 0x04) ? 1 : 0;
    o.tri = d2[1] & 0x0c;
    o.beam = d2[1] & 0x03;
    o.stem = (d2[1] & 0x30) >> 4;
    o.lyric = ((d2[1] >> 7) & 1) | ((d2[2] & 1) << 1);
    o.slur = a1[1] & 0x03;
    o.grace = !!(a1[1] & 0x20);
    o.tenuto = !!(a1[1] & 0x04);
    o.marcato = !!(a1[1] & 0x08);
    o.accent = !!(a1[0] & 0x20);
    o.tie = !!(a1[0] & 0x10);
    o.stacc = !!(a1[0] & 0x02);
    o.staccissimo = !!(d2[2] & 0x10);
    o.fermata = !!(d2[2] & 0x20);
    o.acc = a2 & 0x07;
    o.pos = -pos;
  }

  function readRest(r, ver, o) {
    const dur = r.u8(), d2 = r.bytes(5);
    let off;
    if (ver <= V150) off = d2[4] << 24 >> 24; else off = r.i16();
    o.dur = dur & 0x0f;
    o.dots = (d2[3] & 0x01) ? 2 : (d2[3] & 0x04) ? 1 : 0;
    o.tri = d2[1] & 0x0c;
    o.offset = -off;
  }

  function durText(o) {
    const p = [DUR[o.dur] || '4th'];
    if (o.dots === 2) p.push('DblDotted'); else if (o.dots === 1) p.push('Dotted');
    if (o.tri === 4) p.push('Triplet=First'); else if (o.tri === 8) p.push('Triplet'); else if (o.tri === 12) p.push('Triplet=End');
    if (o.slur === 1 || o.slur === 3) p.push('Slur');
    if (o.grace) p.push('Grace');
    if (o.stacc) p.push('Staccato');
    if (o.staccissimo) p.push('Staccatissimo');
    if (o.accent) p.push('Accent');
    if (o.tenuto) p.push('Tenuto');
    if (o.marcato) p.push('Marcato');
    return 'Dur:' + p.join(',');
  }

  function optsText(o) {
    const p = [];
    if (o.stem === 1) p.push('Stem=Up'); else if (o.stem === 2) p.push('Stem=Down');
    if (o.beam === 1) p.push('Beam=First'); else if (o.beam === 2) p.push('Beam'); else if (o.beam === 3) p.push('Beam=End');
    if (o.lyric === 1) p.push('Lyric=Always'); else if (o.lyric === 2) p.push('Lyric=Never');
    return p.length ? 'Opts:' + p.join(',') : '';
  }

  const posText = (n) => (ACC[n.acc] || '') + n.pos + (n.tie ? '^' : '');

  function keyText(flat, sharp) {
    // bit 0 = A ... bit 6 = G
    const names = [];
    for (const L of 'FCGDAEB') { const i = L.charCodeAt(0) - 65; if (sharp & (1 << i)) names.push(L + '#'); }
    if (!sharp) for (const L of 'BEADGCF') { const i = L.charCodeAt(0) - 65; if (flat & (1 << i)) names.push(L + 'b'); }
    return names.length ? names.join(',') : 'C';
  }

  function objectText(o) {
    switch (o.type) {
      case 0: {
        const sh = o.shift === 1 ? 'OctaveShift:Octave Up' : o.shift === 2 ? 'OctaveShift:Octave Down' : '';
        return line('Clef', ['Type:' + (CLEF[o.clef] || 'Treble'), sh]);
      }
      case 1: return line('Key', ['Signature:' + keyText(o.flat, o.sharp)]);
      case 2: {
        const s = o.style & 0x7f;
        return line('Bar', [s ? 'Style:' + (BAR[s] || 'Single') : '', (s === 5 || s === 7) && o.repeat && o.repeat !== 2 ? 'Repeat:' + o.repeat : '']);
      }
      case 3: {
        const l = []; for (let i = 0; i < 7; i++) if (o.style & (1 << i)) l.push(i + 1);
        return line('Ending', ['Endings:' + (l.join(',') || '1')]);
      }
      case 5: {
        const sig = o.style === 1 ? 'Common' : o.style === 2 ? 'AllaBreve' : o.beats + '/' + (1 << o.beatType);
        return line('TimeSig', ['Signature:' + sig]);
      }
      case 6: return line('Tempo', ['Tempo:' + o.value, o.base !== 2 ? 'Base:' + (TEMPO_BASE[o.base] || 'Quarter') : '', o.text ? 'Text:' + q(o.text) : '']);
      case 7: return line('Dynamic', ['Style:' + (DYN[o.style & 0x1f] || 'mf')]);
      case 8: return line('Note', [durText(o), 'Pos:' + posText(o), optsText(o)]);
      case 9: return line('Rest', [durText(o)]);
      case 10: {
        const notes = o.kids.filter(k => k.type === 8);
        if (!notes.length) return null;
        const f = notes[0];
        const main = notes.filter(n => n.dur === f.dur && n.dots === f.dots && n.tri === f.tri && n.stem === f.stem);
        const second = notes.filter(n => main.indexOf(n) < 0);
        const pos = (l) => l.slice().sort((a, b) => a.pos - b.pos).map(posText).join(',');
        const fields = [durText(f), 'Pos:' + pos(main)];
        if (second.length) fields.push('Dur2:' + durText(second[0]).slice(4), 'Pos2:' + pos(second));
        fields.push(optsText(f));
        return line('Chord', fields);
      }
      case 18: {
        const notes = o.kids.filter(k => k.type === 8);
        const fields = [durText(o)];
        if (notes.length) fields.push('Dur2:' + durText(notes[0]).slice(4), 'Pos2:' + notes.slice().sort((a, b) => a.pos - b.pos).map(posText).join(','));
        return line('RestChord', fields);
      }
      case 12: return line('Flow', ['Style:' + (FLOW[o.style] || 'Fine')]);
      case 14: return line('TempoVariance', ['Style:' + (TEMPVAR[o.style] || 'Fermata'), o.delay ? 'Pause:' + o.delay : '']);
      case 17: return line('Text', ['Text:' + q(o.text)]);
      default: return null;
    }
  }

  function lyricText(syl) {
    // syllables after the first start with their separator: ' ' new word, '-' same word, '\r' new line
    return syl.map((s, i) => {
      const sep = i > 0 && /^[ \-\r\n]/.test(s) ? s[0] : '';
      return sep + s.slice(sep.length).replace(/ /g, '_');
    }).join('').replace(/\r\n|\r/g, '\n');
  }

  // ---- file ----
  function toText(u8) {
    const r = new Reader(u8);
    for (let i = 0; i < HEADER.length; i++) if (u8[i] !== HEADER.charCodeAt(i)) throw new Error('nwc 파일 형식을 알아볼 수 없어요.');
    r.p = HEADER.length;
    r.zeros();
    const ver = r.i16();
    if (ver === V275) throw new Error('NWC 2.75 파일 내용을 찾지 못했어요.');
    if (KNOWN.indexOf(ver) < 0 && !(ver > V130 && ver < V275)) {
      throw new Error('NoteWorthy Composer ' + (ver >> 8) + '.' + (ver & 0xff) + ' 형식은 아직 열 수 없어요.');
    }
    r.skip(1); r.zeros(); r.cstr(); r.zeros(); r.cstr();
    if (ver >= V200) r.skip(8); else r.zeros();
    r.i16();
    const title = r.cstr(), author = r.cstr();
    const lyricist = ver >= V200 ? r.cstr() : '';
    const c1 = r.cstr(), c2 = r.cstr();
    r.cstr(); // comments
    r.skip(9);
    r.i16(); // starting bar
    if (ver >= V130) { r.word(); r.word(); r.word(); r.word(); }
    r.skip(3);
    let visBits = null;
    if (ver > V130) { visBits = r.bytes(32); r.u8(); }
    if (ver >= V200) {
      const b = r.b, p = r.p;
      const size = b[p] | (b[p + 1] << 8);
      const sizeNext = size >= 4 && size <= 72 && b[p + 2] >= 0x20 && b[p + 2] < 0x7f;
      if (!sizeNext) r.cstr();
    }
    r.i16(); // staff size
    let fonts = ver > V130 ? (ver <= V170 ? 10 : 12) : 0;
    for (let i = 0; i < fonts; i++) { r.cstr(); r.skip(4); }
    if (ver === V170) { const c = r.b[r.p]; if (c !== 0 && c !== 0xff) for (let i = 0; i < 2; i++) { r.cstr(); r.skip(4); } }
    r.skip(4);
    if (ver >= V205) r.skip(14);
    else if (ver >= V200) {
      const ok = (p) => { const n = r.b[p] | (r.b[p + 1] << 8), nx = r.b[p + 2]; return n > 0 && n <= 256 && (nx === 0 || nx >= 0x20); };
      if (!ok(r.p) || ok(r.p + 1)) r.skip(1);
    }
    const staffCount = r.i16();
    if (staffCount <= 0 || staffCount > 256) throw new Error('악보의 파트 정보를 읽지 못했어요.');

    const out = ['!NoteWorthyComposer(2.75)'];
    out.push(line('SongInfo', ['Title:' + q(title), 'Author:' + q(author), 'Lyricist:' + q(lyricist), 'Copyright1:' + q(c1), 'Copyright2:' + q(c2)]));

    for (let s = 0; s < staffCount; s++) {
      const name = r.cstr();
      let label = '';
      if (ver >= V200) { label = r.cstr(); r.cstr(); if (ver >= V205) r.cstr(); }
      r.cstr(); // group
      const endingBar = r.u8();
      const muted = !!(r.u8() & 1);
      r.skip(1);
      const channel = r.u8();
      r.skip(7);
      const patch = r.u8();
      if (ver >= V155) r.skip(1);
      if (ver >= V200) r.skip(8);
      r.skip(2); r.i16(); r.i16();
      let lines = 5;
      if (ver >= V175) lines = r.u8() || 5;
      r.u16();
      const trans = ver >= V150 ? r.i16() : 0;
      r.skip(4); // volume, pan
      if (ver <= V155) { r.skip(1); r.u8(); } else { r.u8(); r.skip(2); }
      let nLyric = r.i16();
      if ((nLyric & 0xffff) === 0xcdcd || nLyric < 0 || nLyric > 8) nLyric = 0;
      if (nLyric > 0 && ver >= V150) r.skip(4);
      const lyrics = [];
      for (let i = 0; i < nLyric; i++) {
        const size = r.i16();
        if (size > 0) {
          r.skip(2);
          const start = r.p;
          r.skip(2);
          // collect the raw syllables and decode them together, so the encoding is judged on the whole text
          const raw = [];
          while (r.p < start + size && r.b[r.p] !== 0) {
            const s0 = r.p; while (r.p < r.b.length && r.b[r.p] !== 0) r.p++;
            raw.push(r.b.subarray(s0, r.p)); r.p++;
          }
          let total = 0; raw.forEach(x => total += x.length + 1);
          const all = new Uint8Array(total); let o = 0;
          raw.forEach(x => { all.set(x, o); o += x.length; all[o++] = 0; });
          const syl = str(all.subarray(0, Math.max(0, total - 1))).split('\0');
          lyrics.push(raw.length ? syl : []);
          r.p = start + size;
        } else lyrics.push([]);
      }
      if (nLyric > 0) r.skip(2);
      r.skip(2);
      let count = r.i16();
      if (ver > V150) count -= 2;
      const objs = [];
      for (let i = 0; i < count; i++) objs.push(readObject(r, ver));
      if (ver >= V205) {
        while (r.left >= 2 && r.b[r.p] <= 23 && r.b[r.p + 1] === 0) objs.push(readObject(r, ver));
      } else if (ver > V150 && objs.length && (objs[objs.length - 1].type === 10 || objs[objs.length - 1].type === 18)) {
        for (let i = 0; i < 2 && r.left >= 2; i++) {
          const t = r.b[r.p] | (r.b[r.p + 1] << 8);
          if (t > 18) break;
          objs.push(readObject(r, ver));
        }
      }

      const visible = visBits ? !!(visBits[s >> 3] & (1 << (s & 7))) : true;
      out.push(line('AddStaff', ['Name:' + q(name || ('Staff-' + (s + 1))), 'Label:' + q(label || name), 'Group:"Standard"']));
      out.push(line('StaffProperties', ['EndingBar:' + (ENDING_BAR[endingBar] || 'Section Close'), 'Visible:' + (visible ? 'Y' : 'N'), 'Lines:' + lines]));
      out.push(line('StaffProperties', ['Muted:' + (muted ? 'Y' : 'N'), 'Volume:127', 'StereoPan:64', 'Channel:' + ((channel & 15) + 1)]));
      out.push(line('StaffInstrument', ['Patch:' + patch, 'Trans:' + trans]));
      lyrics.forEach((syl, i) => { if (syl.length) out.push(line('Lyric' + (i + 1), ['Text:' + q(lyricText(syl))])); });
      for (const o of objs) { const t = objectText(o); if (t) out.push(t); }
    }
    out.push('!NoteWorthyComposer-End');
    return out.join('\n');
  }

  root.NWCBin = { toText };
  if (typeof module !== 'undefined') module.exports = root.NWCBin;
})(typeof window !== 'undefined' ? window : globalThis);
