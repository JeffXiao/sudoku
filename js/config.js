"use strict";
/* =====================================================================
   config.js — every named constant in one frozen object, plus the
   validated storage boundary.

   Why a frozen CONFIG: the web-development skill's rule is "name every
   number". A literal buried in game logic (3 hints, 200 undo steps, a
   9px drag threshold) is invisible to the next reader and impossible
   to tune in one place; here they all sit in one table.

   Why Storage validates: values in localStorage are input from
   outside the app — a stale or hostile value must never reach the
   game. Storage.get only ever returns a value from the caller's
   allowed list, otherwise the fallback. (Security gate, Nov 29 rule.)
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};

  Sudoku.Config = Object.freeze({
    BOARD_SIZE: 9,
    BOX_SIZE: 3,
    CELL_COUNT: 81,
    /* Difficulty is a data table: givens dealt per level. Fewer givens
       = harder puzzle; the generator's uniqueness check is what makes
       the low Expert count fair. */
    GIVENS: Object.freeze({ easy: 40, medium: 32, hard: 28, expert: 24 }),
    DIFFICULTIES: Object.freeze(["easy", "medium", "hard", "expert"]),
    MAX_HINTS: 3,
    /* Undo history cap: bounds memory no matter how long a game runs
       (bound the work, not just the input). */
    HISTORY_LIMIT: 200,
    /* The generator re-verifies each finished puzzle and regenerates
       if it is not uniquely solvable — but only this many times, so a
       pathological run can never loop forever. */
    GENERATE_ATTEMPTS: 20,
    /* Solution counting stops at 2: the generator only needs to know
       "exactly one" vs "more than one", and capping keeps the search
       tree small. */
    SOLUTION_LIMIT: 2,
    /* Pointer travel (px) before a press becomes a drag. Below this a
       press is a tap; above it the number lifts into a ghost. */
    DRAG_THRESHOLD_PX: 9,
    TIMER_MS: 1000,
    GHOST_SIZE_PX: 54,
    STORAGE_LANG_KEY: "sudoku-lang",
    /* The pre-restructure single difficulty key. Nothing writes it
       any more — Daily and Practice each remember their own
       difficulty under the two keys below — but the practice memory
       still READS it as a fallback, so a player upgrading from the
       old build keeps the difficulty they last played at. */
    STORAGE_DIFFICULTY_KEY: "sudoku-difficulty",
    /* Daily and Practice remember their last difficulty separately
       (the crossword flow): a Daily round re-dealt at Hard must not
       change what Practice opens at next visit, and vice versa. */
    STORAGE_DAILY_DIFFICULTY_KEY: "sudoku-difficulty-daily",
    STORAGE_PRACTICE_DIFFICULTY_KEY: "sudoku-difficulty-practice",
    DEFAULT_DAILY_DIFFICULTY: "medium",
    /* Daily puzzles: the dates the player has finished, as a JSON
       array of "YYYY-MM-DD" keys. A finished date stays finished
       (and its calendar cell disabled) across visits. */
    STORAGE_DAILY_KEY: "sudoku-daily-done",
    /* How far back Continue and the calendar look for the nearest
       earlier unfinished date: one full year of days, so the walk
       is bounded no matter what the stored done-set contains. */
    DAILY_LOOKBACK_DAYS: 366,
    /* The registered player names: just names kept on this device,
       in localStorage alongside the preferences above — no account,
       nothing leaves the device. Stored as a JSON array of names;
       a name may only be registered once. */
    STORAGE_PLAYER_KEY: "sudoku-player",
    PLAYER_NAME_MAX_LENGTH: 24,
    DEFAULT_LANG: "en",
    DEFAULT_DIFFICULTY: "easy"
  });

  Sudoku.Storage = Object.freeze({
    /* Return the stored value only when it is a member of `allowed`;
       anything else (missing, tampered, from an older version) falls
       back. Never trust stored data. */
    get: function (key, allowed, fallback) {
      try {
        let value = localStorage.getItem(key);
        return allowed.indexOf(value) >= 0 ? value : fallback;
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem(key, value); } catch (e) { /* private mode: play on without persisting */ }
    }
  });
})();
