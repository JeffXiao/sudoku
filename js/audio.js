"use strict";
/* =====================================================================
   audio.js — all sound, synthesized with WebAudio (no audio files,
   no background music). One switch controls every sound together.

   The AudioContext is created lazily on the first sound — which
   always happens inside a user gesture (a tap, a placement) — and
   resumed whenever the browser has it suspended, or iOS stays
   silent. Frequencies and gains are named in SOUND below rather than
   scattered through the effect functions.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};

  const SOUND = Object.freeze({
    /* Placement: two casino chip clacks and one coin ding. */
    CLACK_1_HZ: 1800, CLACK_2_HZ: 1200, DING_HZ: 2637,
    CLACK_S: 0.05, DING_S: 0.22, DING_DELAY_S: 0.09, CLACK_2_DELAY_S: 0.045,
    CLACK_GAIN: 0.05, DING_GAIN: 0.12,
    /* Wrong action: two low descending tones. */
    WRONG_1_HZ: 196, WRONG_2_HZ: 147, WRONG_GAIN: 0.14,
    /* Tap: one soft blip. */
    TAP_HZ: 900, TAP_S: 0.04, TAP_GAIN: 0.05,
    /* Win: ascending arpeggio, then a bright major chord. */
    WIN_NOTES_HZ: Object.freeze([523, 659, 784, 1047]),
    WIN_STEP_S: 0.11, WIN_NOTE_S: 0.3, WIN_NOTE_GAIN: 0.14,
    WIN_CHORD_AT_S: 0.48, WIN_CHORD_S: 0.8, WIN_CHORD_GAIN: 0.09, WIN_TOP_GAIN: 0.11,
    ENVELOPE_ATTACK_S: 0.012, FLOOR_GAIN: 0.0001
  });

  let context = null;
  let enabled = true;

  function ensureContext() {
    if (!enabled) return null;
    if (!context) {
      try { context = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { return null; }
    }
    if (context.state === "suspended") context.resume();
    return context;
  }

  function tone(freq, delayS, durS, type, vol) {
    let ctx = ensureContext(); if (!ctx) return;
    let osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type || "sine"; osc.frequency.value = freq;
    let t = ctx.currentTime + delayS;
    gain.gain.setValueAtTime(SOUND.FLOOR_GAIN, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + SOUND.ENVELOPE_ATTACK_S);
    gain.gain.exponentialRampToValueAtTime(SOUND.FLOOR_GAIN, t + durS);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + durS + 0.05);
  }

  Sudoku.Audio = Object.freeze({
    isEnabled: function () { return enabled; },
    /* Flip the switch; returns the new state so the view can swap the
       speaker icon (the swap itself is a CSS class, not a style). */
    toggle: function () { enabled = !enabled; return enabled; },
    place: function () {
      tone(SOUND.CLACK_1_HZ, 0, SOUND.CLACK_S, "square", SOUND.CLACK_GAIN);
      tone(SOUND.CLACK_2_HZ, SOUND.CLACK_2_DELAY_S, SOUND.CLACK_S, "square", SOUND.CLACK_GAIN);
      tone(SOUND.DING_HZ, SOUND.DING_DELAY_S, SOUND.DING_S, "sine", SOUND.DING_GAIN);
    },
    wrong: function () {
      tone(SOUND.WRONG_1_HZ, 0, 0.18, "triangle", SOUND.WRONG_GAIN);
      tone(SOUND.WRONG_2_HZ, 0.1, 0.24, "triangle", SOUND.WRONG_GAIN - 0.02);
    },
    win: function () {
      let notes = SOUND.WIN_NOTES_HZ;
      for (let i = 0; i < notes.length; i++) {
        tone(notes[i], i * SOUND.WIN_STEP_S, SOUND.WIN_NOTE_S, "sine", SOUND.WIN_NOTE_GAIN);
      }
      tone(notes[0], SOUND.WIN_CHORD_AT_S, 0.7, "sine", SOUND.WIN_CHORD_GAIN);
      tone(notes[1], SOUND.WIN_CHORD_AT_S, 0.7, "sine", SOUND.WIN_CHORD_GAIN);
      tone(notes[2], SOUND.WIN_CHORD_AT_S, 0.7, "sine", SOUND.WIN_CHORD_GAIN);
      tone(notes[3], SOUND.WIN_CHORD_AT_S, SOUND.WIN_CHORD_S, "sine", SOUND.WIN_TOP_GAIN);
    },
    tap: function () { tone(SOUND.TAP_HZ, 0, SOUND.TAP_S, "sine", SOUND.TAP_GAIN); }
  });
})();
