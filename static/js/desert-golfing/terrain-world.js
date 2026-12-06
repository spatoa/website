/**
 * @module DesertGolfing/TerrainWorld
 * @description Procedural continuous 2D dune world generator, Catmull-Rom spline heightmap, and hole chaining.
 * Dedicated to the Desert Golfing engine in Lachlan's World.
 */

(function (root, factory) {
  'use strict';
  const Config = (root && root.DesertGolfingConfig) ||
    ((typeof require === 'function') ? require('./config.js') : {});
  const MathUtils = (root && root.DesertGolfingMath) ||
    ((typeof require === 'function') ? require('./math.js') : {});
  const res = factory(Config, MathUtils);
  if (root) root.DesertGolfingTerrainWorld = res;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = res;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG, MathUtils) {
  'use strict';

  const hash32 = MathUtils.hash32;
  const mulberry32 = MathUtils.mulberry32;
  const evaluateCatmullRom = MathUtils.evaluateCatmullRom;
  const evaluateCatmullRomSlope = MathUtils.evaluateCatmullRomSlope;

  const CONTROL_POINT_SPACING_DX = (CONFIG && CONFIG.WORLD && CONFIG.WORLD.CONTROL_POINT_SPACING_DX) || 40.0;
  const A_BASE = (CONFIG && CONFIG.WORLD && CONFIG.WORLD.A_BASE) || 12.0;
  const K_A = (CONFIG && CONFIG.WORLD && CONFIG.WORLD.K_A) || 6.8;
  const Y_BASE_RATIO = (CONFIG && CONFIG.WORLD && CONFIG.WORLD.Y_BASE_RATIO) || 0.72;
  const A_MAX_RATIO = (CONFIG && CONFIG.WORLD && CONFIG.WORLD.A_MAX_RATIO) || 0.36;

  function createTerrainWorld(masterSeed, viewportHeightOrGetter, ballRadius) {
    const cupWidth = 2.5 * ballRadius;
    const cupDepth = 3.0 * ballRadius;
    const rGreen = 1.5 * cupWidth;

    function getViewportHeight() {
      if (typeof viewportHeightOrGetter === 'function') {
        return viewportHeightOrGetter();
      }
      return Number(viewportHeightOrGetter) || 270.0;
    }

    const MAX_NOISE_CACHE = 2048;
    const MAX_HOLE_CACHE = 512;
    const noiseCache = new Map();

    function getControlPointNoise(idx) {
      if (noiseCache.has(idx)) return noiseCache.get(idx);
      const seed = hash32(masterSeed, idx);
      const prng = mulberry32(seed);
      const noise = prng() * 2.0 - 1.0;
      if (noiseCache.size >= MAX_NOISE_CACHE) {
        noiseCache.delete(noiseCache.keys().next().value);
      }
      noiseCache.set(idx, noise);
      return noise;
    }

    function getControlPointY(idx) {
      const vh = getViewportHeight();
      const yBase = vh * Y_BASE_RATIO;
      const aMax = vh * A_MAX_RATIO;

      const noise = getControlPointNoise(idx);
      const approxHole = Math.max(1, Math.floor((idx * CONTROL_POINT_SPACING_DX) / 360));
      const amplitude = Math.min(aMax, A_BASE + K_A * Math.log2(approxHole + 1));
      return yBase + noise * amplitude;
    }

    function getRawSplineElevation(worldX) {
      const idx = Math.floor(worldX / CONTROL_POINT_SPACING_DX);
      const t = (worldX - idx * CONTROL_POINT_SPACING_DX) / CONTROL_POINT_SPACING_DX;
      const p0 = getControlPointY(idx - 1);
      const p1 = getControlPointY(idx);
      const p2 = getControlPointY(idx + 1);
      const p3 = getControlPointY(idx + 2);
      return evaluateCatmullRom(p0, p1, p2, p3, t);
    }

    function getRawSplineSlope(worldX) {
      const idx = Math.floor(worldX / CONTROL_POINT_SPACING_DX);
      const t = (worldX - idx * CONTROL_POINT_SPACING_DX) / CONTROL_POINT_SPACING_DX;
      const p0 = getControlPointY(idx - 1);
      const p1 = getControlPointY(idx);
      const p2 = getControlPointY(idx + 1);
      const p3 = getControlPointY(idx + 2);
      return evaluateCatmullRomSlope(p0, p1, p2, p3, t, CONTROL_POINT_SPACING_DX);
    }

    const holeCache = new Map();
    let cachedWidth = null;
    let cachedHeight = null;

    function buildSingleHole(idx, teeX, w) {
      const seedH = hash32(masterSeed, idx);
      const prng = mulberry32(seedH);

      const minDist = w * 0.65;
      const maxDist = w * 0.82;
      const holeDist = minDist + prng() * (maxDist - minDist);
      const cupX = teeX + holeDist;
      const cupY = getRawSplineElevation(cupX);

      let cactus = null;
      const isMilestone = (idx === 100 || idx === 200 || idx === 500);
      const isRandomRare = (idx >= 25 && prng() < 0.025);
      const hasCactus = isMilestone || isRandomRare;

      if (hasCactus) {
        const minScan = teeX + 45;
        const maxScan = cupX - 45;
        let bestX = null;
        let minSlope = Infinity;

        for (let candX = minScan; candX <= maxScan; candX += 6) {
          const slope = Math.abs(getRawSplineSlope(candX));
          if (slope < minSlope) {
            minSlope = slope;
            bestX = candX;
          }
        }

        if (bestX !== null && minSlope <= 0.08) {
          cactus = {
            worldX: bestX,
            groundY: getRawSplineElevation(bestX),
            height: 18 + prng() * 10
          };
        }
      }

      return {
        holeIndex: idx,
        teeX: teeX,
        cupX: cupX,
        cupY: cupY,
        holeDist: holeDist,
        cactus: cactus
      };
    }

    /**
     * Computes or retrieves deterministic hole metadata iteratively (prevents stack overflow at high hole indices).
     * Invalidates cache if viewport dimensions change.
     */
    function getHoleInfo(h, viewportWidth) {
      const targetH = Math.max(1, Math.floor(Number(h) || 1));
      const w = viewportWidth || 470;
      const vh = getViewportHeight();

      if (cachedWidth !== w || cachedHeight !== vh) {
        holeCache.clear();
        cachedWidth = w;
        cachedHeight = vh;
      }

      if (holeCache.has(targetH)) {
        return holeCache.get(targetH);
      }

      let startH = targetH;
      while (startH > 1 && !holeCache.has(startH - 1)) {
        startH--;
      }

      let teeX = startH === 1 ? 60.0 : holeCache.get(startH - 1).cupX;
      for (let cur = startH; cur <= targetH; cur++) {
        const info = buildSingleHole(cur, teeX, w);
        if (holeCache.size >= MAX_HOLE_CACHE) {
          holeCache.delete(holeCache.keys().next().value);
        }
        holeCache.set(cur, info);
        teeX = info.cupX;
      }

      return holeCache.get(targetH);
    }

    function getDuneElevation(worldX, activeHoleIndex, viewportWidth) {
      let elev = getRawSplineElevation(worldX);

      const hCur = getHoleInfo(activeHoleIndex, viewportWidth);
      const hPrev = activeHoleIndex > 1 ? getHoleInfo(activeHoleIndex - 1, viewportWidth) : null;
      const hNext = getHoleInfo(activeHoleIndex + 1, viewportWidth);

      const holes = [hPrev, hCur, hNext];
      for (let i = 0; i < holes.length; i++) {
        const hObj = holes[i];
        if (!hObj) continue;
        const dist = Math.abs(worldX - hObj.cupX);
        if (dist < rGreen) {
          const factor = dist / rGreen;
          const blend = factor * factor * (3 - 2 * factor);
          elev = hObj.cupY * (1 - blend) + elev * blend;
        }
      }

      return elev;
    }

    function getPhysicalElevation(worldX, activeHoleIndex, viewportWidth) {
      const hCur = getHoleInfo(activeHoleIndex, viewportWidth);
      const distFromCup = Math.abs(worldX - hCur.cupX);
      if (distFromCup <= cupWidth * 0.5) {
        return hCur.cupY + cupDepth;
      }
      return getDuneElevation(worldX, activeHoleIndex, viewportWidth);
    }

    function getSurfaceNormal(worldX, activeHoleIndex, viewportWidth) {
      const hCur = getHoleInfo(activeHoleIndex, viewportWidth);
      const distFromCup = Math.abs(worldX - hCur.cupX);
      if (distFromCup <= cupWidth * 0.5) {
        return { nx: 0, ny: -1, tx: 1, ty: 0, slope: 0 };
      }

      const delta = 1.5;
      const y1 = getDuneElevation(worldX - delta, activeHoleIndex, viewportWidth);
      const y2 = getDuneElevation(worldX + delta, activeHoleIndex, viewportWidth);
      const dy = y2 - y1;
      const dxDist = delta * 2;
      const len = Math.hypot(dxDist, dy) || 1;

      return {
        tx: dxDist / len,
        ty: dy / len,
        nx: dy / len,
        ny: -dxDist / len,
        slope: dy / dxDist
      };
    }

    return {
      getControlPointY: getControlPointY,
      getRawSplineElevation: getRawSplineElevation,
      getRawSplineSlope: getRawSplineSlope,
      getDuneElevation: getDuneElevation,
      getPhysicalElevation: getPhysicalElevation,
      getSurfaceNormal: getSurfaceNormal,
      getHoleInfo: getHoleInfo,
      cupWidth: cupWidth,
      cupDepth: cupDepth,
      rGreen: rGreen
    };
  }

  return {
    createTerrainWorld: createTerrainWorld
  };
});
