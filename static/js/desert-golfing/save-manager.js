/**
 * @module DesertGolfing/SaveManager
 * @description Robust persistence subsystem with IEEE 802.3 CRC32 checksum integrity verification.
 * Dedicated to the Desert Golfing engine in Lachlan's World.
 */

(function (root, factory) {
  'use strict';
  const Config = (root && root.DesertGolfingConfig) ||
    ((typeof require === 'function') ? require('./config.js') : {});
  const res = factory(Config);
  if (root) root.DesertGolfingSaveManager = res;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = res;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG) {
  'use strict';

  const STORAGE_KEY = (CONFIG && CONFIG.STORAGE && CONFIG.STORAGE.KEY) || 'lachlan_desert_golfing_v1';
  const DEFAULT_MASTER_SEED = (CONFIG && CONFIG.STORAGE && CONFIG.STORAGE.DEFAULT_MASTER_SEED) || 894312;
  const MAX_HOLE_INDEX = 100000;

  const CRC32_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function computeCRC32(asciiStr) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < asciiStr.length; i++) {
      const code = asciiStr.charCodeAt(i);
      crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ code) & 0xFF];
    }
    return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0');
  }

  let inMemoryState = null;

  function getLocalStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
    } catch (e) {}
    return null;
  }

  function round3(val) {
    return Math.round((Number(val) || 0) * 1000) / 1000;
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function validateV1Payload(parsed) {
    if (!parsed || typeof parsed !== 'object') return false;
    if (!isFiniteNum(parsed.master_seed)) return false;
    if (!isFiniteNum(parsed.current_hole) || !Number.isInteger(parsed.current_hole) || parsed.current_hole < 1 || parsed.current_hole > MAX_HOLE_INDEX) {
      return false;
    }
    if (!isFiniteNum(parsed.total_strokes) || parsed.total_strokes < 0) return false;
    if (parsed.sound !== 'active' && parsed.sound !== 'muted') return false;
    if (!parsed.ball_state || typeof parsed.ball_state !== 'object') return false;
    if (!isFiniteNum(parsed.ball_state.pos_x) || !isFiniteNum(parsed.ball_state.pos_y) ||
        !isFiniteNum(parsed.ball_state.vel_x) || !isFiniteNum(parsed.ball_state.vel_y)) {
      return false;
    }
    if (!parsed.last_rest_pos || typeof parsed.last_rest_pos !== 'object') return false;
    if (!isFiniteNum(parsed.last_rest_pos.x) || !isFiniteNum(parsed.last_rest_pos.y)) {
      return false;
    }
    return true;
  }

  const SaveManager = {
    STORAGE_KEY: STORAGE_KEY,
    computeCRC32: computeCRC32,

    load: function () {
      try {
        const storage = getLocalStorage();
        let raw = null;
        if (storage) {
          raw = storage.getItem(STORAGE_KEY);
        }
        if (!raw && inMemoryState) {
          raw = JSON.stringify(inMemoryState);
        }
        if (!raw) return null;

        const parsed = JSON.parse(raw);

        // Version 1 Schema with Checksum and Bounds Validation
        if (parsed && parsed.version === 1 && typeof parsed.checksum === 'string') {
          const expectedChecksum = parsed.checksum;
          const copy = Object.assign({}, parsed);
          delete copy.checksum;
          const actualChecksum = computeCRC32(JSON.stringify(copy));

          if (expectedChecksum.toLowerCase() === actualChecksum.toLowerCase() && validateV1Payload(parsed)) {
            inMemoryState = parsed;
            return parsed;
          }
          console.warn('[DesertGolfing] Checksum or schema mismatch in saved state. Ignoring corrupted save.');
          return null;
        }

        // Legacy format migration
        if (parsed && isFiniteNum(parsed.hole)) {
          const ballX = (parsed.ball && isFiniteNum(parsed.ball.x)) ? parsed.ball.x : 60;
          const ballY = (parsed.ball && isFiniteNum(parsed.ball.y)) ? parsed.ball.y : 140;
          const clampedHole = Math.max(1, Math.min(MAX_HOLE_INDEX, Math.floor(parsed.hole)));

          const migrated = {
            version: 1,
            master_seed: isFiniteNum(parsed.seed) ? parsed.seed : DEFAULT_MASTER_SEED,
            current_hole: clampedHole,
            total_strokes: isFiniteNum(parsed.totalStrokes) ? Math.max(0, Math.floor(parsed.totalStrokes)) : 0,
            sound: parsed.sound === 'muted' ? 'muted' : 'active',
            ball_state: {
              pos_x: round3(ballX),
              pos_y: round3(ballY),
              vel_x: 0,
              vel_y: 0
            },
            last_rest_pos: {
              x: round3(ballX),
              y: round3(ballY)
            }
          };
          this.save(migrated);
          return inMemoryState;
        }
      } catch (err) {
        console.warn('[DesertGolfing] Error reading state:', err);
      }
      return null;
    },

    save: function (data) {
      if (!data) return false;
      try {
        const ballState = data.ball_state || {};
        const lastRest = data.last_rest_pos || {};

        const payload = {
          version: 1,
          master_seed: isFiniteNum(data.master_seed) ? data.master_seed : DEFAULT_MASTER_SEED,
          current_hole: isFiniteNum(data.current_hole) ? Math.max(1, Math.min(MAX_HOLE_INDEX, Math.floor(data.current_hole))) : 1,
          total_strokes: isFiniteNum(data.total_strokes) ? Math.max(0, Math.floor(data.total_strokes)) : 0,
          sound: data.sound === 'muted' ? 'muted' : 'active',
          ball_state: {
            pos_x: round3(ballState.pos_x),
            pos_y: round3(ballState.pos_y),
            vel_x: round3(ballState.vel_x),
            vel_y: round3(ballState.vel_y)
          },
          last_rest_pos: {
            x: round3(lastRest.x !== undefined ? lastRest.x : ballState.pos_x),
            y: round3(lastRest.y !== undefined ? lastRest.y : ballState.pos_y)
          }
        };

        payload.checksum = computeCRC32(JSON.stringify(payload));
        inMemoryState = payload;

        const storage = getLocalStorage();
        if (storage) {
          storage.setItem(STORAGE_KEY, JSON.stringify(payload));
        }
        return true;
      } catch (err) {
        console.warn('[DesertGolfing] Error saving state:', err);
        return false;
      }
    },

    clear: function () {
      inMemoryState = null;
      try {
        const storage = getLocalStorage();
        if (storage) {
          storage.removeItem(STORAGE_KEY);
        }
      } catch (err) {
        console.warn('[DesertGolfing] Error clearing state:', err);
      }
    }
  };

  return SaveManager;
});
