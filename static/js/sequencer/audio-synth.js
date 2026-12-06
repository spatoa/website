/**
 * @module SequencerAudio
 * @description Web Audio API chiptune synthesis engine and real-time FFT spectrum visualizer
 * for the Winamp-style step sequencer.
 *
 * @exports
 * - window.SequencerAudio
 */

(function () {
  'use strict';

  const NUM_BARS = 18;
  const BAR_WIDTH = 14;
  const BAR_SPACING = 4;

  function createEngine(visCanvas) {
    const visCtx = visCanvas ? visCanvas.getContext('2d') : null;
    const peaks = new Array(NUM_BARS).fill(0);
    const freqData = new Uint8Array(NUM_BARS);

    let audioCtx = null;
    let masterGain = null;
    let analyser = null;
    let noiseBuffer = null;
    let masterVolume = 0.65;
    let visAnimId = null;

    function initAudio() {
      try {
        if (!audioCtx) {
          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (!AudioContextClass) return false;
          audioCtx = new AudioContextClass();

          masterGain = audioCtx.createGain();
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;

          masterGain.gain.setValueAtTime(masterVolume, audioCtx.currentTime);
          masterGain.connect(analyser);
          analyser.connect(audioCtx.destination);

          const bufferSize = audioCtx.sampleRate;
          noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
          const output = noiseBuffer.getChannelData(0);
          for (let i = 0; i < bufferSize; i++) {
            output[i] = Math.random() * 2 - 1;
          }
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(function () {});
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    function setMasterVolume(vol) {
      masterVolume = Math.max(0, Math.min(1, Number(vol) || 0));
      if (masterGain && audioCtx) {
        try {
          masterGain.gain.setValueAtTime(masterVolume, audioCtx.currentTime);
        } catch (err) {}
      }
    }

    function getCurrentTime() {
      return audioCtx ? audioCtx.currentTime : 0;
    }

    function playSynthVoice(freq, startTime, duration, instrumentType, trackVol, noteIdx) {
      if (!audioCtx || !masterGain) return;

      const gainNode = audioCtx.createGain();
      gainNode.connect(masterGain);

      const endTime = startTime + duration;
      const vol = Math.max(0, Math.min(1, trackVol));

      switch (instrumentType) {
        case 'square': {
          const osc = audioCtx.createOscillator();
          osc.type = 'square';
          osc.frequency.setValueAtTime(freq, startTime);

          gainNode.gain.setValueAtTime(0.001, startTime);
          gainNode.gain.linearRampToValueAtTime(0.28 * vol, startTime + 0.008);
          gainNode.gain.exponentialRampToValueAtTime(0.18 * vol, startTime + 0.08);
          gainNode.gain.exponentialRampToValueAtTime(0.001, endTime);

          osc.connect(gainNode);
          osc.start(startTime);
          osc.stop(endTime);

          const subOsc = audioCtx.createOscillator();
          const subGain = audioCtx.createGain();
          subOsc.type = 'triangle';
          subOsc.frequency.setValueAtTime(freq / 2, startTime);
          subGain.gain.setValueAtTime(0.15 * vol, startTime);
          subGain.gain.exponentialRampToValueAtTime(0.001, endTime);
          subOsc.connect(subGain);
          subGain.connect(gainNode);
          subOsc.start(startTime);
          subOsc.stop(endTime);
          break;
        }

        case 'triangle': {
          const osc = audioCtx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq / 2, startTime);

          const filter = audioCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(600, startTime);
          filter.frequency.exponentialRampToValueAtTime(150, endTime);

          gainNode.gain.setValueAtTime(0.001, startTime);
          gainNode.gain.linearRampToValueAtTime(0.38 * vol, startTime + 0.005);
          gainNode.gain.exponentialRampToValueAtTime(0.001, endTime);

          osc.connect(filter);
          filter.connect(gainNode);
          osc.start(startTime);
          osc.stop(endTime);
          break;
        }

        case 'sawtooth': {
          const osc1 = audioCtx.createOscillator();
          const osc2 = audioCtx.createOscillator();
          osc1.type = 'sawtooth';
          osc2.type = 'sawtooth';
          osc1.frequency.setValueAtTime(freq, startTime);
          osc2.frequency.setValueAtTime(freq * 1.004, startTime);

          const filter = audioCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.Q.setValueAtTime(4, startTime);
          filter.frequency.setValueAtTime(freq * 3, startTime);
          filter.frequency.exponentialRampToValueAtTime(freq * 0.8, endTime);

          gainNode.gain.setValueAtTime(0.001, startTime);
          gainNode.gain.linearRampToValueAtTime(0.22 * vol, startTime + 0.01);
          gainNode.gain.exponentialRampToValueAtTime(0.001, endTime);

          osc1.connect(filter);
          osc2.connect(filter);
          filter.connect(gainNode);

          osc1.start(startTime);
          osc2.start(startTime);
          osc1.stop(endTime);
          osc2.stop(endTime);
          break;
        }

        case 'bell': {
          const osc = audioCtx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, startTime);

          const harm = audioCtx.createOscillator();
          const harmGain = audioCtx.createGain();
          harm.type = 'sine';
          harm.frequency.setValueAtTime(freq * 2.76, startTime);
          harmGain.gain.setValueAtTime(0.08 * vol, startTime);
          harmGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.06);
          harm.connect(harmGain);
          harmGain.connect(gainNode);
          harm.start(startTime);
          harm.stop(startTime + 0.07);

          gainNode.gain.setValueAtTime(0.001, startTime);
          gainNode.gain.linearRampToValueAtTime(0.3 * vol, startTime + 0.004);
          gainNode.gain.exponentialRampToValueAtTime(0.001, endTime);

          osc.connect(gainNode);
          osc.start(startTime);
          osc.stop(endTime);
          break;
        }

        case 'noise': {
          if (noteIdx >= 8) {
            const kickOsc = audioCtx.createOscillator();
            kickOsc.type = 'sine';
            kickOsc.frequency.setValueAtTime(140, startTime);
            kickOsc.frequency.exponentialRampToValueAtTime(35, startTime + 0.12);

            gainNode.gain.setValueAtTime(0.45 * vol, startTime);
            gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + 0.14);

            kickOsc.connect(gainNode);
            kickOsc.start(startTime);
            kickOsc.stop(startTime + 0.15);
          } else if (noteIdx >= 4) {
            if (noiseBuffer) {
              const noise = audioCtx.createBufferSource();
              noise.buffer = noiseBuffer;
              const filter = audioCtx.createBiquadFilter();
              filter.type = 'bandpass';
              filter.frequency.setValueAtTime(1200, startTime);

              gainNode.gain.setValueAtTime(0.35 * vol, startTime);
              gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + 0.1);

              noise.connect(filter);
              filter.connect(gainNode);
              noise.start(startTime);
              noise.stop(startTime + 0.11);
            }
          } else if (noiseBuffer) {
            const noise = audioCtx.createBufferSource();
            noise.buffer = noiseBuffer;
            const filter = audioCtx.createBiquadFilter();
            filter.type = 'highpass';
            filter.frequency.setValueAtTime(6000, startTime);

            gainNode.gain.setValueAtTime(0.22 * vol, startTime);
            gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + 0.04);

            noise.connect(filter);
            filter.connect(gainNode);
            noise.start(startTime);
            noise.stop(startTime + 0.05);
          }
          break;
        }

        default:
          break;
      }
    }

    function startVisualizer(isPlayingFn) {
      if (!visCtx || !visCanvas || visAnimId) return;

      function renderVisualizerFrame() {
        if (!visCtx || !visCanvas || !isPlayingFn()) {
          visAnimId = null;
          return;
        }
        visAnimId = requestAnimationFrame(renderVisualizerFrame);

        visCtx.fillStyle = '#000000';
        visCtx.fillRect(0, 0, visCanvas.width, visCanvas.height);

        freqData.fill(0);
        if (analyser) {
          try {
            analyser.getByteFrequencyData(freqData);
          } catch (e) {}
        }

        const startX = 6;
        for (let i = 0; i < NUM_BARS; i++) {
          const rawVal = freqData[i] || Math.sin(Date.now() / 150 + i) * 30 + 50;
          let barHeight = Math.floor((rawVal / 255) * (visCanvas.height - 4));
          barHeight = Math.max(1, barHeight);

          if (barHeight > peaks[i]) {
            peaks[i] = barHeight;
          } else {
            peaks[i] = Math.max(0, peaks[i] - 0.4);
          }

          const x = startX + i * (BAR_WIDTH + BAR_SPACING);
          const y = visCanvas.height - barHeight - 2;

          for (let segY = visCanvas.height - 3; segY >= y; segY -= 3) {
            const ratio = (visCanvas.height - segY) / visCanvas.height;
            if (ratio > 0.8) {
              visCtx.fillStyle = '#ff3333';
            } else if (ratio > 0.5) {
              visCtx.fillStyle = '#ffcc00';
            } else {
              visCtx.fillStyle = '#00ff66';
            }
            visCtx.fillRect(x, segY, BAR_WIDTH, 2);
          }

          if (peaks[i] > 1) {
            visCtx.fillStyle = '#ffffff';
            visCtx.fillRect(x, visCanvas.height - peaks[i] - 2, BAR_WIDTH, 1.5);
          }
        }
      }

      visAnimId = requestAnimationFrame(renderVisualizerFrame);
    }

    function stopVisualizer() {
      if (visAnimId) {
        cancelAnimationFrame(visAnimId);
        visAnimId = null;
      }
      if (visCtx && visCanvas) {
        visCtx.fillStyle = '#000000';
        visCtx.fillRect(0, 0, visCanvas.width, visCanvas.height);
      }
    }

    return {
      initAudio: initAudio,
      isReady: function () { return Boolean(audioCtx); },
      setMasterVolume: setMasterVolume,
      getCurrentTime: getCurrentTime,
      playSynthVoice: playSynthVoice,
      startVisualizer: startVisualizer,
      stopVisualizer: stopVisualizer
    };
  }

  window.SequencerAudio = {
    createEngine: createEngine
  };
})();
