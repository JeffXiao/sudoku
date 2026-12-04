"use strict";
/* =====================================================================
   rng.js — the one random source generation draws through.

   Practice deals from Math.random: a fresh random puzzle on every
   opening. Daily deals from a SEEDED source (seededRandom below):
   the seed mixes the date with this site's host (see daily.js), so
   a date always deals the same board on this site — on every
   visit, on every device that opens this site — while another site
   deals that date a different board. The unit tests use the same
   swap to pin generation rules exactly: the same seed must deal
   the same board.

   withRandomSource swaps the source for the duration of one call
   and ALWAYS restores the previous one. WHY the restore sits in a
   finally: if generation ever threw mid-deal, a seeded source left
   installed would silently make every later Practice puzzle
   deterministic too — the same boards in the same order, forever.
   Restoring in finally means the swap cannot leak, however the
   call ends.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};

  let randomSource = Math.random;

  /* The current source. puzzle.js draws every random choice
     through this, never through Math.random directly, so a swap
     re-points ALL of generation at once. */
  function random() { return randomSource(); }

  /* A deterministic source from a 32-bit seed (mulberry32): the
     same seed always produces the same sequence, which is the
     whole point of a Daily deal — and of the seeded unit tests. */
  function seededRandom(seed) {
    let state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function withRandomSource(source, fn) {
    let previous = randomSource;
    randomSource = source;
    try { return fn(); } finally { randomSource = previous; }
  }

  Sudoku.Rng = Object.freeze({
    random: random,
    seededRandom: seededRandom,
    withRandomSource: withRandomSource
  });
})();
