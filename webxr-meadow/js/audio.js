import { WATERFALL_POOL_Z, WATERFALL_X } from './terrain.js';

/**
 * Gentle procedural meadow soundscape using Web Audio API (no external audio files needed).
 */
export function createMeadowAudio() {
  let ctx = null;
  let masterGain = null;
  let waterGain = null;
  let shotOut = null;
  let shotNoiseBuf = null;
  let pumpBackBuf = null;
  let pumpFwdBuf = null;
  let enabled = false;
  let chirpTimer = null;
  let isNight = false;

  function makeNoiseBuffer(seconds, shapeFn) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = shapeFn(i, len, i / ctx.sampleRate);
    }
    return buf;
  }

  function setupGraph() {
    if (ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    ctx = new AudioCtx();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);

    // Pre-build waveshaper & echo bus for zero-allocation shotgun blasts
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 255 - 1;
      curve[i] = Math.tanh(x * 3.2);
    }
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve;

    shotOut = ctx.createGain();
    shotOut.gain.value = 1.0;
    shaper.connect(shotOut);
    shotOut.connect(ctx.destination);

    const echoDelay1 = ctx.createDelay();
    echoDelay1.delayTime.value = 0.14;
    const echoDelay2 = ctx.createDelay();
    echoDelay2.delayTime.value = 0.31;
    const echoLP = ctx.createBiquadFilter();
    echoLP.type = 'lowpass';
    echoLP.frequency.value = 720;
    const echoGain = ctx.createGain();
    echoGain.gain.value = 0.26;

    shotOut.connect(echoLP);
    echoLP.connect(echoDelay1);
    echoLP.connect(echoDelay2);
    echoDelay1.connect(echoGain);
    echoDelay2.connect(echoGain);
    echoGain.connect(ctx.destination);

    let lpState = 0;
    shotNoiseBuf = makeNoiseBuffer(0.95, (_i, _len, t) => {
      const white = Math.random() * 2 - 1;
      lpState = lpState * 0.68 + white * 0.32;
      return white * Math.exp(-t * 28.0) + lpState * Math.exp(-t * 5.2) * 0.42;
    });
    pumpBackBuf = makeNoiseBuffer(0.065, (i, len) => {
      const p = i / len;
      return (Math.random() * 2 - 1) * Math.sin(Math.min(1, p * 4) * Math.PI * 0.5) * Math.pow(1 - p, 1.8);
    });
    pumpFwdBuf = makeNoiseBuffer(0.075, (i, len) => {
      const p = i / len;
      return (Math.random() * 2 - 1) * Math.sin(Math.min(1, p * 4) * Math.PI * 0.5) * Math.pow(1 - p, 1.8);
    });

    // Filtered pink-ish noise for soft wind rustling through meadow grass
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2) * 0.25;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 380;
    filter.Q.value = 0.7;

    // Gentle LFO modulating wind swell
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.28;

    noise.connect(filter);
    filter.connect(windGain);
    windGain.connect(masterGain);

    // Subtle stream & waterfall rush (louder near the waterfall)
    const waterNoise = ctx.createBufferSource();
    waterNoise.buffer = buffer;
    waterNoise.loop = true;

    const waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'lowpass';
    waterFilter.frequency.value = 820;

    waterGain = ctx.createGain();
    waterGain.gain.value = 0.04;

    waterNoise.connect(waterFilter);
    waterFilter.connect(waterGain);
    waterGain.connect(masterGain);

    noise.start();
    waterNoise.start();
    lfo.start();
  }

  function playChirp() {
    if (!enabled || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (isNight) {
      // Soft evening cricket pulse
      osc.type = 'sine';
      osc.frequency.setValueAtTime(4100, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.018, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      // Gentle daytime bird note
      const baseFreq = 1800 + Math.random() * 900;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.28, now + 0.08);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.92, now + 0.18);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.03, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.24);
    }
  }

  function scheduleChirp() {
    if (chirpTimer) clearTimeout(chirpTimer);
    if (!enabled) return;
    const delay = isNight ? 900 + Math.random() * 1800 : 1800 + Math.random() * 4200;
    chirpTimer = setTimeout(() => {
      playChirp();
      scheduleChirp();
    }, delay);
  }

  return {
    toggle() {
      setupGraph();
      if (!ctx) return false;
      enabled = !enabled;
      if (enabled) {
        if (ctx.state === 'suspended') ctx.resume();
        masterGain.gain.setTargetAtTime(0.65, ctx.currentTime, 0.25);
        scheduleChirp();
      } else {
        masterGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.2);
        if (chirpTimer) clearTimeout(chirpTimer);
      }
      return enabled;
    },
    setNightMode(night) {
      isNight = night;
    },
    warmup() {
      setupGraph();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume();
      }
    },
    playShotgunBlast() {
      setupGraph();
      if (!ctx || !shotNoiseBuf) return;
      if (ctx.state === 'suspended') ctx.resume();

      const now = ctx.currentTime;

      // 1. Explosive gunshot crack + echoing valley tail (pre-baked buffer)
      const src = ctx.createBufferSource();
      src.buffer = shotNoiseBuf;

      const bodyFilter = ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.setValueAtTime(5200, now);
      bodyFilter.frequency.exponentialRampToValueAtTime(240, now + 0.55);

      const blastGain = ctx.createGain();
      blastGain.gain.setValueAtTime(0.85, now);
      blastGain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);

      src.connect(bodyFilter);
      bodyFilter.connect(blastGain);
      blastGain.connect(shotOut);
      src.start(now);

      // 2. Heavy low-end chest thump
      const punch = ctx.createOscillator();
      const punchGain = ctx.createGain();
      punch.type = 'sine';
      punch.frequency.setValueAtTime(165, now);
      punch.frequency.exponentialRampToValueAtTime(34, now + 0.17);
      punchGain.gain.setValueAtTime(0.68, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      punch.connect(punchGain);
      punchGain.connect(ctx.destination);
      punch.start(now);
      punch.stop(now + 0.2);

      // 3. Mechanical pump-action reload ("CHK - CHAK!") using pre-baked buffers
      const playPumpStep = (startOffset, buf, fLow, fHigh, vol, addThud) => {
        const t0 = now + startOffset;
        const nSrc = ctx.createBufferSource();
        nSrc.buffer = buf;

        const bp1 = ctx.createBiquadFilter();
        bp1.type = 'bandpass';
        bp1.frequency.value = fLow;
        bp1.Q.value = 4.2;

        const bp2 = ctx.createBiquadFilter();
        bp2.type = 'bandpass';
        bp2.frequency.value = fHigh;
        bp2.Q.value = 6.5;

        const g1 = ctx.createGain();
        g1.gain.value = vol;
        const g2 = ctx.createGain();
        g2.gain.value = vol * 0.7;

        nSrc.connect(bp1);
        nSrc.connect(bp2);
        bp1.connect(g1);
        bp2.connect(g2);
        g1.connect(ctx.destination);
        g2.connect(ctx.destination);
        nSrc.start(t0);

        if (addThud) {
          const lock = ctx.createOscillator();
          const lockG = ctx.createGain();
          lock.type = 'triangle';
          lock.frequency.setValueAtTime(120, t0);
          lock.frequency.exponentialRampToValueAtTime(55, t0 + 0.035);
          lockG.gain.setValueAtTime(0.18, t0);
          lockG.gain.exponentialRampToValueAtTime(0.001, t0 + 0.04);
          lock.connect(lockG);
          lockG.connect(ctx.destination);
          lock.start(t0);
          lock.stop(t0 + 0.045);
        }
      };

      playPumpStep(0.36, pumpBackBuf, 1950, 3800, 0.42, false);
      playPumpStep(0.54, pumpFwdBuf, 1450, 2900, 0.48, true);
    },
    playHitConfirm() {
      setupGraph();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.08);
      g.gain.setValueAtTime(0.34, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    },
    updateListener(pos) {
      if (!enabled || !ctx || !waterGain) return;
      const dist = Math.hypot(pos.x - WATERFALL_X, pos.z - WATERFALL_POOL_Z);
      const proximity = Math.max(0, 1 - dist / 65);
      const target = 0.03 + proximity * proximity * 0.34;
      waterGain.gain.setTargetAtTime(target, ctx.currentTime, 0.15);
    },
    isEnabled: () => enabled,
  };
}
