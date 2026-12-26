/* ==========================================================================
   Web Audio Synthesizer for Game Sound Effects (Zero external audio files)
   ========================================================================== */

window.SoundFX = (() => {
  let ctx = null;
  let muted = false;

  function ensureContext() {
    if (muted) return null;
    try {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function playTone(freq, duration, { type = 'sine', volume = 0.14, delay = 0, slideTo = null } = {}) {
    const audio = ensureContext();
    if (!audio) return;

    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(audio.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    isMuted() {
      return muted;
    },
    setMuted(val) {
      muted = Boolean(val);
    },
    toggleMute() {
      muted = !muted;
      if (!muted) this.click();
      return muted;
    },
    click() {
      playTone(620, 0.06, { type: 'triangle', volume: 0.09 });
    },
    join() {
      playTone(523.25, 0.11, { type: 'sine', volume: 0.12, delay: 0 });
      playTone(659.25, 0.14, { type: 'sine', volume: 0.12, delay: 0.09 });
    },
    roundStart() {
      playTone(523.25, 0.12, { type: 'triangle', volume: 0.14, delay: 0 });
      playTone(659.25, 0.12, { type: 'triangle', volume: 0.14, delay: 0.1 });
      playTone(783.99, 0.14, { type: 'triangle', volume: 0.14, delay: 0.2 });
      playTone(1046.5, 0.28, { type: 'triangle', volume: 0.16, delay: 0.31 });
    },
    correct() {
      playTone(587.33, 0.1, { type: 'sine', volume: 0.15, delay: 0 });
      playTone(880, 0.12, { type: 'sine', volume: 0.16, delay: 0.09 });
      playTone(1174.66, 0.26, { type: 'sine', volume: 0.16, delay: 0.18 });
    },
    hint() {
      playTone(740, 0.09, { type: 'sine', volume: 0.11, delay: 0 });
      playTone(987.77, 0.14, { type: 'sine', volume: 0.11, delay: 0.08 });
    },
    tick() {
      playTone(860, 0.05, { type: 'square', volume: 0.05 });
    },
    roundEnd() {
      playTone(523.25, 0.15, { type: 'triangle', volume: 0.14, delay: 0 });
      playTone(440, 0.15, { type: 'triangle', volume: 0.14, delay: 0.13 });
      playTone(392, 0.3, { type: 'triangle', volume: 0.14, delay: 0.26 });
    },
    fanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      const delays = [0, 0.11, 0.22, 0.33, 0.48, 0.6];
      const durs = [0.12, 0.12, 0.12, 0.16, 0.12, 0.4];
      notes.forEach((n, i) => {
        playTone(n, durs[i], { type: 'triangle', volume: 0.16, delay: delays[i] });
      });
    }
  };
})();
