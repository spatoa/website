/**
 * @module SequencerBlueprint
 * @description Schema constants, validation, and Factorio-style blueprint import/export
 * for the Winamp-style 12-note chiptune step sequencer.
 * UMD-compatible for browser runtime and Node.js unit testing.
 */

(function (root, factory) {
  'use strict';
  const res = factory();
  if (root) root.SequencerBlueprint = res;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = res;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_BARS = 1;
  const MAX_BARS = 16;
  const MIN_TRACKS = 1;
  const MAX_TRACKS = 4;
  const STEPS_PER_BAR = 16;
  const NOTES_COUNT = 12;
  const MIN_BPM = 60;
  const MAX_BPM = 220;
  const MIN_OCTAVE = 3;
  const MAX_OCTAVE = 5;

  const VALID_INSTRUMENTS = ['square', 'triangle', 'sawtooth', 'bell', 'noise'];

  const TRACK_TEMPLATES = [
    { defaultInstrument: 'square', octave: 4, colorClass: 'track-color-1', volume: 0.8 },
    { defaultInstrument: 'triangle', octave: 3, colorClass: 'track-color-2', volume: 0.85 },
    { defaultInstrument: 'sawtooth', octave: 4, colorClass: 'track-color-3', volume: 0.7 },
    { defaultInstrument: 'noise', octave: 3, colorClass: 'track-color-4', volume: 0.75 }
  ];

  function clampInt(val, min, max, fallback) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.max(min, Math.min(max, Math.round(val)));
  }

  function clampFloat(val, min, max, fallback) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.max(min, Math.min(max, val));
  }

  function createEmptySteps(totalSteps) {
    const steps = [];
    for (let s = 0; s < totalSteps; s++) {
      steps[s] = new Array(NOTES_COUNT).fill(false);
    }
    return steps;
  }

  function createTrack(idx, barCount) {
    const tmpl = TRACK_TEMPLATES[idx] || TRACK_TEMPLATES[0];
    const bars = clampInt(barCount, MIN_BARS, MAX_BARS, 2);
    const totalSteps = bars * STEPS_PER_BAR;
    return {
      id: 'track-' + (idx + 1),
      name: 'Track ' + (idx + 1),
      colorClass: tmpl.colorClass,
      instrument: tmpl.defaultInstrument,
      octave: tmpl.octave,
      volume: tmpl.volume,
      muted: false,
      solo: false,
      steps: createEmptySteps(totalSteps)
    };
  }

  function utf8ToBase64(str) {
    if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin);
    }
    return Buffer.from(str, 'utf8').toString('base64');
  }

  function base64ToUtf8(b64) {
    if (typeof TextDecoder !== 'undefined' && typeof atob === 'function') {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    return Buffer.from(b64, 'base64').toString('utf8');
  }

  /**
   * Encodes sequencer state into a compact version-prefixed blueprint string.
   * @param {Object} stateObj - { bars, bpm, loop, tracks }
   * @returns {string}
   */
  function encodeBlueprint(stateObj) {
    const bars = clampInt(stateObj && stateObj.bars, MIN_BARS, MAX_BARS, 2);
    const bpm = clampInt(stateObj && stateObj.bpm, MIN_BPM, MAX_BPM, 130);
    const loop = Boolean(stateObj && stateObj.loop);
    const tracks = Array.isArray(stateObj && stateObj.tracks) ? stateObj.tracks.slice(0, MAX_TRACKS) : [createTrack(0, bars)];

    const compact = {
      v: 1,
      b: bars,
      t: bpm,
      l: loop ? 1 : 0,
      k: tracks.map(function (tr) {
        const inst = VALID_INSTRUMENTS.includes(tr.instrument) ? tr.instrument : 'square';
        const oct = clampInt(tr.octave, MIN_OCTAVE, MAX_OCTAVE, 4);
        const vol = Math.round(clampFloat(tr.volume, 0, 1, 0.8) * 100);
        const steps = Array.isArray(tr.steps) ? tr.steps : [];
        return {
          i: inst,
          o: oct,
          v: vol,
          m: tr.muted ? 1 : 0,
          s: steps.map(function (stepNotes) {
            let mask = 0;
            if (Array.isArray(stepNotes)) {
              for (let n = 0; n < NOTES_COUNT; n++) {
                if (stepNotes[n]) mask |= (1 << n);
              }
            }
            return mask.toString(36);
          })
        };
      })
    };

    return '0' + utf8ToBase64(JSON.stringify(compact));
  }

  /**
   * Decodes and strictly validates a Factorio-style blueprint string.
   * Throws descriptive Error on invalid syntax or structure.
   * @param {string} str
   * @returns {Object} Validated { bars, bpm, loop, tracks }
   */
  function decodeBlueprint(str) {
    if (!str || typeof str !== 'string') {
      throw new Error('Please enter a valid blueprint string.');
    }

    let trimmed = str.trim();
    if (!trimmed) throw new Error('Blueprint string is empty.');
    if (trimmed.length > 65536) {
      throw new Error('Blueprint string exceeds maximum supported length.');
    }

    if (trimmed.startsWith('0')) {
      trimmed = trimmed.substring(1);
    }

    let parsed;
    try {
      const decodedJson = base64ToUtf8(trimmed);
      parsed = JSON.parse(decodedJson);
    } catch (err) {
      throw new Error('Could not decode blueprint string. Ensure the complete string was copied.');
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.k) || parsed.k.length === 0 || typeof parsed.b !== 'number' || !Number.isFinite(parsed.b)) {
      throw new Error('Blueprint data structure is invalid.');
    }

    const bars = clampInt(parsed.b, MIN_BARS, MAX_BARS, 2);
    const totalSteps = bars * STEPS_PER_BAR;
    const bpm = (typeof parsed.t === 'number' && Number.isFinite(parsed.t))
      ? clampInt(parsed.t, MIN_BPM, MAX_BPM, 130)
      : 130;
    const loop = parsed.l !== undefined ? Boolean(parsed.l) : true;

    const trackCount = Math.max(MIN_TRACKS, Math.min(MAX_TRACKS, parsed.k.length));
    const tracks = [];

    for (let idx = 0; idx < trackCount; idx++) {
      const savedTrack = parsed.k[idx];
      if (!savedTrack || typeof savedTrack !== 'object') {
        throw new Error('Blueprint track entry is invalid.');
      }

      const tr = createTrack(idx, bars);
      if (typeof savedTrack.i === 'string' && VALID_INSTRUMENTS.includes(savedTrack.i)) {
        tr.instrument = savedTrack.i;
      }
      if (typeof savedTrack.o === 'number' && Number.isFinite(savedTrack.o)) {
        tr.octave = clampInt(savedTrack.o, MIN_OCTAVE, MAX_OCTAVE, tr.octave);
      }
      if (typeof savedTrack.v === 'number' && Number.isFinite(savedTrack.v)) {
        tr.volume = clampFloat(savedTrack.v / 100, 0, 1, tr.volume);
      }
      tr.muted = Boolean(savedTrack.m);

      tr.steps = createEmptySteps(totalSteps);
      for (let s = 0; s < totalSteps; s++) {
        if (Array.isArray(savedTrack.s) && savedTrack.s[s] !== undefined) {
          const mask = parseInt(String(savedTrack.s[s]), 36);
          if (Number.isFinite(mask) && mask > 0) {
            for (let n = 0; n < NOTES_COUNT; n++) {
              if ((mask & (1 << n)) !== 0) {
                tr.steps[s][n] = true;
              }
            }
          }
        }
      }
      tracks.push(tr);
    }

    return {
      bars: bars,
      bpm: bpm,
      loop: loop,
      tracks: tracks
    };
  }

  /**
   * Validates and normalizes persisted localStorage sequencer data.
   * Returns null if corrupted or legacy.
   * @param {Object} data
   * @returns {Object|null}
   */
  function sanitizeSavedState(data) {
    if (!data || typeof data !== 'object') return null;
    if (!Array.isArray(data.tracks) || data.tracks.length === 0) return null;
    if (typeof data.bars !== 'number' || !Number.isFinite(data.bars)) return null;

    if (data.tracks[0] && typeof data.tracks[0].name === 'string' && data.tracks[0].name.includes('Lead')) {
      return null;
    }

    const bars = clampInt(data.bars, MIN_BARS, MAX_BARS, 2);
    const totalSteps = bars * STEPS_PER_BAR;
    const bpm = clampInt(data.bpm, MIN_BPM, MAX_BPM, 130);
    const loop = typeof data.loop === 'boolean' ? data.loop : true;

    const trackCount = Math.max(MIN_TRACKS, Math.min(MAX_TRACKS, data.tracks.length));
    const tracks = [];

    for (let i = 0; i < trackCount; i++) {
      const savedTrack = data.tracks[i];
      if (!savedTrack || typeof savedTrack !== 'object') continue;

      const tr = createTrack(tracks.length, bars);
      if (typeof savedTrack.instrument === 'string' && VALID_INSTRUMENTS.includes(savedTrack.instrument)) {
        tr.instrument = savedTrack.instrument;
      }
      tr.octave = clampInt(savedTrack.octave, MIN_OCTAVE, MAX_OCTAVE, tr.octave);
      tr.volume = clampFloat(savedTrack.volume, 0, 1, tr.volume);
      tr.muted = Boolean(savedTrack.muted);
      tr.solo = Boolean(savedTrack.solo);

      tr.steps = createEmptySteps(totalSteps);
      if (Array.isArray(savedTrack.steps)) {
        for (let s = 0; s < totalSteps; s++) {
          const row = savedTrack.steps[s];
          if (Array.isArray(row)) {
            for (let n = 0; n < NOTES_COUNT; n++) {
              tr.steps[s][n] = Boolean(row[n]);
            }
          }
        }
      }
      tracks.push(tr);
    }

    if (tracks.length === 0) return null;

    const activeTrackIdx = (typeof data.activeTrackIdx === 'number' && Number.isInteger(data.activeTrackIdx) && data.activeTrackIdx >= 0 && data.activeTrackIdx < tracks.length)
      ? data.activeTrackIdx
      : 0;

    return {
      bars: bars,
      bpm: bpm,
      loop: loop,
      tracks: tracks,
      activeTrackIdx: activeTrackIdx
    };
  }

  return Object.freeze({
    MIN_BARS: MIN_BARS,
    MAX_BARS: MAX_BARS,
    MIN_TRACKS: MIN_TRACKS,
    MAX_TRACKS: MAX_TRACKS,
    STEPS_PER_BAR: STEPS_PER_BAR,
    NOTES_COUNT: NOTES_COUNT,
    MIN_BPM: MIN_BPM,
    MAX_BPM: MAX_BPM,
    MIN_OCTAVE: MIN_OCTAVE,
    MAX_OCTAVE: MAX_OCTAVE,
    VALID_INSTRUMENTS: VALID_INSTRUMENTS,
    TRACK_TEMPLATES: TRACK_TEMPLATES,
    createEmptySteps: createEmptySteps,
    createTrack: createTrack,
    encodeBlueprint: encodeBlueprint,
    decodeBlueprint: decodeBlueprint,
    sanitizeSavedState: sanitizeSavedState
  });
});
