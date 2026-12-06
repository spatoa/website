/**
 * @module MusicPlayer
 * @description Winamp-style 12-Note Multi-Timbral Procedural Chiptune Step Sequencer & Visualizer.
 * Features 1–16 expandable bars, 12 chromatic pitches, multi-track layers,
 * precision Web Audio lookahead scheduling, horizontal auto-scroll playhead tracking,
 * and Factorio-style blueprint string import/export.
 *
 * @dependencies
 * - window.SequencerBlueprint (static/js/sequencer/blueprint.js)
 * - window.SequencerAudio (static/js/sequencer/audio-synth.js)
 * - window.SiteStorage (static/js/storage-utils.js)
 * - window.SiteComponents (static/js/component-host.js)
 * - DOM: [data-component="music-player"] / #music-player, #seq-grid, #winamp-visualizer, etc.
 *
 * @exports
 * - window.stopMusicPlayback
 *
 * @storageKeys
 * - lachlan_sequencer_data
 */

(function () {
  'use strict';

  const NOTE_NAMES = ['B', 'A#', 'A', 'G#', 'G', 'F#', 'F', 'E', 'D#', 'D', 'C#', 'C'];
  const BASE_OCTAVE4_FREQS = [
    493.88, 466.16, 440.00, 415.30, 392.00, 369.99,
    349.23, 329.63, 311.13, 293.66, 277.18, 261.63
  ];

  const STORAGE_KEY = 'lachlan_sequencer_data';
  const CELL_WIDTH = 18;
  const LOOKAHEAD_INTERVAL_MS = 25;
  const SCHEDULE_AHEAD_TIME_S = 0.1;

  let activeMusicInstance = null;

  function mountMusicPlayer(rootEl) {
    const playerEl = rootEl || document.getElementById('music-player');
    if (!playerEl) return null;

    const BP = window.SequencerBlueprint;
    const AudioMod = window.SequencerAudio;
    const storage = window.SiteStorage;
    if (!BP || !AudioMod) return null;

    const MAX_BARS = BP.MAX_BARS;
    const MIN_BARS = BP.MIN_BARS;
    const MIN_TRACKS = BP.MIN_TRACKS;
    const MAX_TRACKS = BP.MAX_TRACKS;
    const STEPS_PER_BAR = BP.STEPS_PER_BAR;

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const listenerOpts = controller ? { signal: controller.signal } : undefined;

    // --- DOM Element References (scoped to rootEl) ---
    const statusEl = playerEl.querySelector('#music-status-txt');
    const volSlider = playerEl.querySelector('#music-volume');
    const bpmSlider = playerEl.querySelector('#music-bpm-slider');
    const bpmVal = playerEl.querySelector('#music-bpm-val');
    const loopToggle = playerEl.querySelector('#music-loop-toggle');
    const visCanvas = playerEl.querySelector('#winamp-visualizer');

    const barCountBadge = playerEl.querySelector('#seq-bar-count');
    const btnAddBar = playerEl.querySelector('#seq-add-bar');
    const btnDelBar = playerEl.querySelector('#seq-del-bar');
    const btnClear = playerEl.querySelector('#seq-btn-clear');
    const btnBlueprint = playerEl.querySelector('#seq-btn-blueprint');

    const trackTabs = playerEl.querySelector('#seq-track-tabs');
    const btnAddTrack = playerEl.querySelector('#seq-add-track');
    const btnDelTrack = playerEl.querySelector('#seq-del-track');
    const instSelect = playerEl.querySelector('#seq-inst-select');
    const octaveSelect = playerEl.querySelector('#seq-octave-select');
    const btnMute = playerEl.querySelector('#seq-track-mute');
    const btnSolo = playerEl.querySelector('#seq-track-solo');

    const scrollViewport = playerEl.querySelector('#seq-scroll-viewport');
    const rulerEl = playerEl.querySelector('#seq-ruler');
    const gridEl = playerEl.querySelector('#seq-grid');

    const blueprintDrawer = playerEl.querySelector('#seq-blueprint-drawer');
    const blueprintInput = playerEl.querySelector('#seq-blueprint-input');
    const blueprintClose = playerEl.querySelector('#seq-blueprint-close');
    const blueprintCopy = playerEl.querySelector('#seq-blueprint-copy');
    const blueprintLoad = playerEl.querySelector('#seq-blueprint-load');

    const audio = AudioMod.createEngine(visCanvas);

    // --- State ---
    let isPlaying = false;
    let isLooping = true;
    let bpm = 130;
    let currentStep = 0;
    let nextStepTime = 0;
    let schedulerTimer = null;
    let activeTrackIdx = 0;
    let activePlayheadStep = -1;
    let playbackSessionId = 0;
    const playheadTimers = new Set();

    let state = {
      bars: 2,
      bpm: 130,
      loop: true,
      tracks: [BP.createTrack(0, 2)]
    };

    function clearPlayheadTimers() {
      playheadTimers.forEach(function (t) { clearTimeout(t); });
      playheadTimers.clear();
    }

    function updatePlayheadUI(stepIdx) {
      if (!gridEl || activePlayheadStep === stepIdx) return;
      activePlayheadStep = stepIdx;

      gridEl.querySelectorAll('.seq-cell.playhead').forEach(function (c) {
        c.classList.remove('playhead');
      });

      gridEl.querySelectorAll('.seq-cell[data-step="' + stepIdx + '"]').forEach(function (c) {
        c.classList.add('playhead');
      });

      if (scrollViewport) {
        const stepLeft = stepIdx * CELL_WIDTH;
        const viewWidth = scrollViewport.clientWidth;
        const currentScroll = scrollViewport.scrollLeft;

        if (stepIdx === 0) {
          scrollViewport.scrollLeft = 0;
        } else if (stepLeft > currentScroll + viewWidth - (CELL_WIDTH * 3)) {
          scrollViewport.scrollLeft = Math.min(
            scrollViewport.scrollWidth - viewWidth,
            stepLeft - (CELL_WIDTH * 2)
          );
        } else if (stepLeft < currentScroll) {
          scrollViewport.scrollLeft = Math.max(0, stepLeft - (CELL_WIDTH * 2));
        }
      }
    }

    function clearPlayheadUI() {
      activePlayheadStep = -1;
      if (!gridEl) return;
      gridEl.querySelectorAll('.seq-cell.playhead').forEach(function (c) {
        c.classList.remove('playhead');
      });
    }

    function schedulePlayheadUpdate(stepIdx, delayMs, sessionId) {
      const tid = setTimeout(function () {
        playheadTimers.delete(tid);
        if (!isPlaying || sessionId !== playbackSessionId) return;
        updatePlayheadUI(stepIdx);
      }, delayMs);
      playheadTimers.add(tid);
    }

    function scheduleSteps() {
      if (!isPlaying || !audio.isReady()) return;

      const sessionId = playbackSessionId;
      const totalSteps = state.bars * STEPS_PER_BAR;
      const stepDuration = (60 / bpm) / 4;
      const hasSolo = state.tracks.some(function (t) { return t.solo; });

      while (nextStepTime < audio.getCurrentTime() + SCHEDULE_AHEAD_TIME_S) {
        const stepToSchedule = currentStep;
        const scheduledTime = nextStepTime;

        state.tracks.forEach(function (track) {
          if (track.muted) return;
          if (hasSolo && !track.solo) return;

          const activeNotes = track.steps[stepToSchedule];
          if (!activeNotes) return;

          const octaveMult = Math.pow(2, track.octave - 4);
          for (let noteIdx = 0; noteIdx < BP.NOTES_COUNT; noteIdx++) {
            if (activeNotes[noteIdx]) {
              const freq = BASE_OCTAVE4_FREQS[noteIdx] * octaveMult;
              audio.playSynthVoice(
                freq,
                scheduledTime,
                stepDuration * 0.9,
                track.instrument,
                track.volume,
                noteIdx
              );
            }
          }
        });

        const delayMs = Math.max(0, (scheduledTime - audio.getCurrentTime()) * 1000);
        schedulePlayheadUpdate(stepToSchedule, delayMs, sessionId);

        currentStep = (currentStep + 1) % totalSteps;

        if (!isLooping && currentStep === 0) {
          stopPlayback();
          return;
        }

        nextStepTime += stepDuration;
      }

      schedulerTimer = setTimeout(scheduleSteps, LOOKAHEAD_INTERVAL_MS);
    }

    function startPlayback() {
      if (!audio.initAudio() || !audio.isReady()) return;

      playbackSessionId++;
      clearPlayheadTimers();
      isPlaying = true;

      if (statusEl) statusEl.textContent = '▶ PLAYING • BARS: ' + state.bars + ' • BPM: ' + bpm;

      nextStepTime = audio.getCurrentTime() + 0.05;
      if (schedulerTimer) clearTimeout(schedulerTimer);
      scheduleSteps();
      audio.startVisualizer(function () { return isPlaying; });
    }

    function pausePlayback() {
      playbackSessionId++;
      isPlaying = false;
      clearPlayheadTimers();
      if (schedulerTimer) {
        clearTimeout(schedulerTimer);
        schedulerTimer = null;
      }
      audio.stopVisualizer();
      if (statusEl) statusEl.textContent = '❚❚ PAUSED';
    }

    function stopPlayback() {
      playbackSessionId++;
      isPlaying = false;
      clearPlayheadTimers();
      if (schedulerTimer) {
        clearTimeout(schedulerTimer);
        schedulerTimer = null;
      }
      audio.stopVisualizer();
      currentStep = 0;
      clearPlayheadUI();
      if (scrollViewport) scrollViewport.scrollLeft = 0;
      if (statusEl) statusEl.textContent = '■ STOPPED';
    }

    // --- Grid & Ruler Rendering ---
    function renderRuler() {
      if (!rulerEl) return;
      rulerEl.replaceChildren();

      const totalSteps = state.bars * STEPS_PER_BAR;
      for (let s = 0; s < totalSteps; s++) {
        const stepDiv = document.createElement('div');
        stepDiv.className = 'seq-ruler-step';

        const barNum = Math.floor(s / STEPS_PER_BAR) + 1;
        const beatInBar = Math.floor((s % STEPS_PER_BAR) / 4) + 1;

        if (s % STEPS_PER_BAR === 0) {
          stepDiv.classList.add('bar-start');
          stepDiv.textContent = 'B' + barNum;
          stepDiv.title = 'Bar ' + barNum;
        } else if (s % 4 === 0) {
          stepDiv.classList.add('beat-start');
          stepDiv.textContent = String(beatInBar);
          stepDiv.title = 'Bar ' + barNum + ', Beat ' + beatInBar;
        } else {
          stepDiv.textContent = '·';
        }

        rulerEl.appendChild(stepDiv);
      }
    }

    function renderGrid() {
      if (!gridEl) return;
      gridEl.replaceChildren();

      const totalSteps = state.bars * STEPS_PER_BAR;
      const currentTrack = state.tracks[activeTrackIdx];
      if (!currentTrack) return;

      if (scrollViewport) {
        scrollViewport.className = 'seq-scroll-viewport ' + (currentTrack.colorClass || '');
      }

      for (let rowIdx = 0; rowIdx < BP.NOTES_COUNT; rowIdx++) {
        const rowDiv = document.createElement('div');
        rowDiv.className = 'seq-row';
        rowDiv.setAttribute('role', 'row');
        rowDiv.setAttribute('data-note-idx', String(rowIdx));

        for (let s = 0; s < totalSteps; s++) {
          const cell = document.createElement('button');
          cell.type = 'button';
          cell.className = 'seq-cell';
          cell.setAttribute('role', 'gridcell');
          cell.setAttribute('data-step', String(s));
          cell.setAttribute('data-note', String(rowIdx));
          cell.setAttribute('title', NOTE_NAMES[rowIdx] + ' @ Step ' + (s + 1));

          if (s % 4 === 0) cell.classList.add('beat-start');
          if (s % STEPS_PER_BAR === 0) cell.classList.add('bar-start');

          if (currentTrack.steps[s] && currentTrack.steps[s][rowIdx]) {
            cell.classList.add('active');
            cell.setAttribute('aria-selected', 'true');
          } else {
            cell.setAttribute('aria-selected', 'false');
          }

          rowDiv.appendChild(cell);
        }

        gridEl.appendChild(rowDiv);
      }
    }

    function onCellClick(cell) {
      const stepIdx = parseInt(cell.getAttribute('data-step'), 10);
      const noteIdx = parseInt(cell.getAttribute('data-note'), 10);
      if (!Number.isInteger(stepIdx) || !Number.isInteger(noteIdx)) return;

      const currentTrack = state.tracks[activeTrackIdx];
      if (!currentTrack) return;

      audio.initAudio();

      if (!currentTrack.steps[stepIdx]) {
        currentTrack.steps[stepIdx] = new Array(BP.NOTES_COUNT).fill(false);
      }

      const isActive = !currentTrack.steps[stepIdx][noteIdx];
      currentTrack.steps[stepIdx][noteIdx] = isActive;

      if (isActive) {
        cell.classList.add('active');
        cell.setAttribute('aria-selected', 'true');
        if (audio.isReady()) {
          const octaveMult = Math.pow(2, currentTrack.octave - 4);
          const freq = BASE_OCTAVE4_FREQS[noteIdx] * octaveMult;
          audio.playSynthVoice(freq, audio.getCurrentTime(), 0.15, currentTrack.instrument, currentTrack.volume, noteIdx);
        }
      } else {
        cell.classList.remove('active');
        cell.setAttribute('aria-selected', 'false');
      }

      saveState();
    }

    // --- Track Tabs & Management ---
    function renderTrackTabs() {
      if (!trackTabs) return;
      trackTabs.replaceChildren();

      state.tracks.forEach(function (track, idx) {
        const isCurrent = idx === activeTrackIdx;
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.className = 'seq-tab' + (isCurrent ? ' active' : '');
        tab.setAttribute('data-track-idx', String(idx));
        tab.id = 'seq-tab-' + idx;
        tab.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        tab.setAttribute('aria-controls', 'seq-matrix-viewport');

        const ind = document.createElement('span');
        ind.className = 'seq-tab-indicator';
        ind.textContent = isCurrent ? '► ' : '';

        tab.appendChild(ind);
        tab.appendChild(document.createTextNode(track.name));
        trackTabs.appendChild(tab);
      });

      if (btnAddTrack) {
        const atMax = state.tracks.length >= MAX_TRACKS;
        btnAddTrack.disabled = atMax;
        btnAddTrack.classList.toggle('disabled', atMax);
        btnAddTrack.setAttribute('aria-disabled', atMax ? 'true' : 'false');
      }
      if (btnDelTrack) {
        const atMin = state.tracks.length <= MIN_TRACKS;
        btnDelTrack.disabled = atMin;
        btnDelTrack.classList.toggle('disabled', atMin);
        btnDelTrack.setAttribute('aria-disabled', atMin ? 'true' : 'false');
      }
    }

    function updateTrackControlsUI() {
      if (activeTrackIdx >= state.tracks.length) {
        activeTrackIdx = Math.max(0, state.tracks.length - 1);
      }
      const currentTrack = state.tracks[activeTrackIdx];
      if (!currentTrack) return;

      if (instSelect) instSelect.value = currentTrack.instrument;
      if (octaveSelect) octaveSelect.value = String(currentTrack.octave);

      if (btnMute) {
        btnMute.classList.toggle('active', currentTrack.muted);
        btnMute.setAttribute('aria-pressed', currentTrack.muted ? 'true' : 'false');
      }
      if (btnSolo) {
        btnSolo.classList.toggle('active', currentTrack.solo);
        btnSolo.setAttribute('aria-pressed', currentTrack.solo ? 'true' : 'false');
      }

      renderTrackTabs();
      renderGrid();
    }

    function switchActiveTrack(newIdx) {
      if (newIdx < 0 || newIdx >= state.tracks.length) return;
      activeTrackIdx = newIdx;
      updateTrackControlsUI();
    }

    function addTrack() {
      if (state.tracks.length >= MAX_TRACKS) return;
      const newIdx = state.tracks.length;
      const newTrack = BP.createTrack(newIdx, state.bars);
      state.tracks.push(newTrack);
      activeTrackIdx = newIdx;
      updateTrackControlsUI();
      saveState();
      if (statusEl) statusEl.textContent = '► ADDED ' + newTrack.name + ' (TOTAL: ' + state.tracks.length + ')';
    }

    function removeTrack() {
      if (state.tracks.length <= MIN_TRACKS) return;
      const removedName = state.tracks[activeTrackIdx].name;
      state.tracks.splice(activeTrackIdx, 1);
      state.tracks.forEach(function (tr, idx) {
        tr.id = 'track-' + (idx + 1);
        tr.name = 'Track ' + (idx + 1);
        tr.colorClass = (BP.TRACK_TEMPLATES[idx] || BP.TRACK_TEMPLATES[0]).colorClass;
      });
      if (activeTrackIdx >= state.tracks.length) {
        activeTrackIdx = state.tracks.length - 1;
      }
      updateTrackControlsUI();
      saveState();
      if (statusEl) statusEl.textContent = '► REMOVED ' + removedName + ' (REMAINING: ' + state.tracks.length + ')';
    }

    // --- Bar Management ---
    function setBarCount(newBars) {
      newBars = Math.max(MIN_BARS, Math.min(MAX_BARS, newBars));
      if (newBars === state.bars) return;

      const oldTotalSteps = state.bars * STEPS_PER_BAR;
      const newTotalSteps = newBars * STEPS_PER_BAR;

      state.bars = newBars;

      state.tracks.forEach(function (track) {
        if (newTotalSteps > oldTotalSteps) {
          for (let s = oldTotalSteps; s < newTotalSteps; s++) {
            track.steps[s] = new Array(BP.NOTES_COUNT).fill(false);
          }
        } else {
          track.steps.length = newTotalSteps;
        }
      });

      if (barCountBadge) {
        barCountBadge.textContent = state.bars + ' / ' + MAX_BARS;
      }

      renderRuler();
      renderGrid();
      saveState();

      if (statusEl) statusEl.textContent = '► BARS UPDATED: ' + state.bars + ' BARS (' + newTotalSteps + ' STEPS)';
    }

    function importBlueprintString(str) {
      const decoded = BP.decodeBlueprint(str);
      stopPlayback();

      state.bars = decoded.bars;
      bpm = decoded.bpm;
      state.bpm = bpm;
      isLooping = decoded.loop;
      state.loop = isLooping;
      state.tracks = decoded.tracks;
      activeTrackIdx = 0;

      if (bpmSlider) bpmSlider.value = String(bpm);
      if (bpmVal) bpmVal.textContent = String(bpm);
      if (loopToggle) {
        loopToggle.classList.toggle('active', isLooping);
        loopToggle.setAttribute('aria-pressed', isLooping ? 'true' : 'false');
      }
      if (barCountBadge) barCountBadge.textContent = state.bars + ' / ' + MAX_BARS;

      renderRuler();
      updateTrackControlsUI();
      saveState();
    }

    function openBlueprintDrawer() {
      if (!blueprintDrawer) return;
      blueprintDrawer.hidden = false;
      blueprintDrawer.setAttribute('aria-hidden', 'false');

      if (blueprintInput) {
        blueprintInput.value = BP.encodeBlueprint({
          bars: state.bars,
          bpm: bpm,
          loop: isLooping,
          tracks: state.tracks
        });
        blueprintInput.focus();
        blueprintInput.select();
      }
    }

    function closeBlueprintDrawer() {
      if (!blueprintDrawer) return;
      blueprintDrawer.hidden = true;
      blueprintDrawer.setAttribute('aria-hidden', 'true');
    }

    // --- Persistence ---
    function saveState() {
      const dataToSave = {
        bars: state.bars,
        bpm: bpm,
        loop: isLooping,
        activeTrackIdx: activeTrackIdx,
        tracks: state.tracks.map(function (t) {
          return {
            id: t.id,
            name: t.name,
            instrument: t.instrument,
            octave: t.octave,
            volume: t.volume,
            muted: t.muted,
            solo: t.solo,
            steps: t.steps
          };
        })
      };
      const serialized = JSON.stringify(dataToSave);
      if (storage) {
        storage.setItem(STORAGE_KEY, serialized);
      } else {
        try { localStorage.setItem(STORAGE_KEY, serialized); } catch (e) {}
      }
    }

    function loadSavedState() {
      try {
        const raw = storage ? storage.getItem(STORAGE_KEY) : localStorage.getItem(STORAGE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        const sanitized = BP.sanitizeSavedState(parsed);
        if (!sanitized) {
          if (storage) storage.removeItem(STORAGE_KEY);
          else localStorage.removeItem(STORAGE_KEY);
          return false;
        }
        state.bars = sanitized.bars;
        bpm = sanitized.bpm;
        state.bpm = bpm;
        isLooping = sanitized.loop;
        state.loop = isLooping;
        state.tracks = sanitized.tracks;
        activeTrackIdx = sanitized.activeTrackIdx;
        return true;
      } catch (e) {
        return false;
      }
    }

    function setupEventListeners() {
      const btnPlay = playerEl.querySelector('#music-play');
      const btnPause = playerEl.querySelector('#music-pause');
      const btnStop = playerEl.querySelector('#music-stop');

      if (btnPlay) btnPlay.addEventListener('click', startPlayback, listenerOpts);
      if (btnPause) btnPause.addEventListener('click', pausePlayback, listenerOpts);
      if (btnStop) btnStop.addEventListener('click', stopPlayback, listenerOpts);

      if (loopToggle) {
        loopToggle.addEventListener('click', function () {
          isLooping = !isLooping;
          state.loop = isLooping;
          loopToggle.classList.toggle('active', isLooping);
          loopToggle.setAttribute('aria-pressed', isLooping ? 'true' : 'false');
          saveState();
        }, listenerOpts);
      }

      if (bpmSlider) {
        bpmSlider.addEventListener('input', function (e) {
          const parsedBpm = parseInt(e.target.value, 10);
          if (Number.isFinite(parsedBpm)) {
            bpm = Math.max(BP.MIN_BPM, Math.min(BP.MAX_BPM, parsedBpm));
            state.bpm = bpm;
            if (bpmVal) bpmVal.textContent = String(bpm);
            saveState();
          }
        }, listenerOpts);
      }

      if (volSlider) {
        volSlider.addEventListener('input', function (e) {
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed)) {
            audio.setMasterVolume(Math.max(0, Math.min(1, parsed / 100)));
          }
        }, listenerOpts);
      }

      if (gridEl) {
        gridEl.addEventListener('click', function (e) {
          const cell = e.target && e.target.closest ? e.target.closest('.seq-cell') : null;
          if (cell && gridEl.contains(cell)) {
            onCellClick(cell);
          }
        }, listenerOpts);
      }

      if (btnAddBar) btnAddBar.addEventListener('click', function () { setBarCount(state.bars + 1); }, listenerOpts);
      if (btnDelBar) btnDelBar.addEventListener('click', function () { setBarCount(state.bars - 1); }, listenerOpts);

      if (btnClear) {
        btnClear.addEventListener('click', function () {
          const currentTrack = state.tracks[activeTrackIdx];
          if (!currentTrack) return;
          currentTrack.steps = BP.createEmptySteps(state.bars * STEPS_PER_BAR);
          renderGrid();
          saveState();
          if (statusEl) statusEl.textContent = '⌧ CLEARED STEPS IN ' + currentTrack.name;
        }, listenerOpts);
      }

      if (btnAddTrack) btnAddTrack.addEventListener('click', addTrack, listenerOpts);
      if (btnDelTrack) btnDelTrack.addEventListener('click', removeTrack, listenerOpts);

      if (trackTabs) {
        trackTabs.addEventListener('click', function (e) {
          const tab = e.target.closest('.seq-tab');
          if (tab && tab.hasAttribute('data-track-idx')) {
            const idx = parseInt(tab.getAttribute('data-track-idx'), 10);
            switchActiveTrack(idx);
          }
        }, listenerOpts);
      }

      if (instSelect) {
        instSelect.addEventListener('change', function (e) {
          const t = state.tracks[activeTrackIdx];
          if (t && BP.VALID_INSTRUMENTS.includes(e.target.value)) {
            t.instrument = e.target.value;
            saveState();
          }
        }, listenerOpts);
      }

      if (octaveSelect) {
        octaveSelect.addEventListener('change', function (e) {
          const t = state.tracks[activeTrackIdx];
          const oct = parseInt(e.target.value, 10);
          if (t && Number.isInteger(oct) && oct >= BP.MIN_OCTAVE && oct <= BP.MAX_OCTAVE) {
            t.octave = oct;
            saveState();
          }
        }, listenerOpts);
      }

      if (btnMute) {
        btnMute.addEventListener('click', function () {
          const t = state.tracks[activeTrackIdx];
          if (!t) return;
          t.muted = !t.muted;
          btnMute.classList.toggle('active', t.muted);
          btnMute.setAttribute('aria-pressed', t.muted ? 'true' : 'false');
          saveState();
        }, listenerOpts);
      }

      if (btnSolo) {
        btnSolo.addEventListener('click', function () {
          const t = state.tracks[activeTrackIdx];
          if (!t) return;
          t.solo = !t.solo;
          btnSolo.classList.toggle('active', t.solo);
          btnSolo.setAttribute('aria-pressed', t.solo ? 'true' : 'false');
          saveState();
        }, listenerOpts);
      }

      if (btnBlueprint) btnBlueprint.addEventListener('click', openBlueprintDrawer, listenerOpts);
      if (blueprintClose) blueprintClose.addEventListener('click', closeBlueprintDrawer, listenerOpts);

      if (blueprintCopy) {
        blueprintCopy.addEventListener('click', function () {
          if (!blueprintInput) return;
          blueprintInput.select();
          if (navigator.clipboard) {
            navigator.clipboard.writeText(blueprintInput.value).then(function () {
              blueprintCopy.textContent = '✓ COPIED!';
              setTimeout(function () {
                blueprintCopy.textContent = '⎘ Copy String';
              }, 1500);
            }).catch(function () {});
          }
        }, listenerOpts);
      }

      if (blueprintLoad) {
        blueprintLoad.addEventListener('click', function () {
          if (!blueprintInput) return;
          try {
            importBlueprintString(blueprintInput.value);
            closeBlueprintDrawer();
            if (statusEl) statusEl.textContent = '► BLUEPRINT LOADED SUCCESSFULLY';
          } catch (err) {
            alert('Error loading blueprint: ' + err.message);
          }
        }, listenerOpts);
      }

      window.addEventListener('keydown', function (e) {
        if (e.code !== 'Space') return;
        if (playerEl.classList.contains('window-closed') || playerEl.classList.contains('window-minimized')) {
          return;
        }
        if (document.body && document.body.classList.contains('mode-desktop') && !playerEl.classList.contains('window-focused')) {
          return;
        }
        const target = e.target;
        if (target === document.body || (target && target.closest && playerEl.contains(target))) {
          const tag = target && target.tagName;
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'BUTTON') {
            e.preventDefault();
            if (isPlaying) {
              pausePlayback();
            } else {
              startPlayback();
            }
          }
        }
      }, listenerOpts);
    }

    setupEventListeners();

    if (!loadSavedState()) {
      state.tracks = [BP.createTrack(0, state.bars)];
    }

    if (barCountBadge) barCountBadge.textContent = state.bars + ' / ' + MAX_BARS;
    if (bpmSlider) bpmSlider.value = String(bpm);
    if (bpmVal) bpmVal.textContent = String(bpm);
    if (loopToggle) {
      loopToggle.classList.toggle('active', isLooping);
      loopToggle.setAttribute('aria-pressed', isLooping ? 'true' : 'false');
    }

    renderRuler();
    updateTrackControlsUI();
    audio.stopVisualizer();

    function cleanup() {
      stopPlayback();
      if (controller) {
        controller.abort();
      }
      if (activeMusicInstance === instance) {
        activeMusicInstance = null;
      }
    }

    const instance = {
      pause: stopPlayback,
      resume: function () {},
      stop: stopPlayback,
      unmount: cleanup
    };

    activeMusicInstance = instance;
    return instance;
  }

  window.stopMusicPlayback = function () {
    const inst = (window.SiteComponents && window.SiteComponents.getInstance('music-player')) || activeMusicInstance;
    if (inst && typeof inst.stop === 'function') {
      inst.stop();
    }
  };

  if (window.SiteComponents) {
    window.SiteComponents.register('music-player', mountMusicPlayer);
  } else {
    const bootFallback = function () {
      const el = document.getElementById('music-player');
      if (el) mountMusicPlayer(el);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootFallback);
    } else {
      bootFallback();
    }
  }
})();
