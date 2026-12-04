"use strict";
/* =====================================================================
   tests.js — the unit-test suite Jeff asked for ("No unit test
   cases?", Nov 30, 2026). Until now the game shipped with NO unit
   tests at all; the sudoku_game and web-development skills both
   require them: "for any functionality, write as many test cases as
   possible — every function, branch, error path and boundary value".

   What is covered here (logic only):
     Config   — every named constant, the givens table, frozenness.
     Storage  — the validated localStorage boundary (untrusted input
                must fall back, never leak into the game).
     Solver   — canPlace (row / column / box, edges, no mutation)
                and countSolutions (unique, none, capped, restores
                the grid it searched).
     Puzzle   — the one-solution guarantee for every difficulty:
                the solution is a valid complete grid, the givens
                agree with it, the count is exactly one, and the
                givens count never drops below the table value.
     Rng      — the swappable random source: seeded sequences are
                reproducible, and a swap never leaks past its call.
     Puzzle (seeded) — a numeric seed deals the identical puzzle
                again (the Daily mechanism), a different seed deals
                a different one, and seeded puzzles keep the
                one-solution guarantee.
     Daily    — date keys (round-trip, invalid keys refused), the
                date+site seed (same date + same site, same seed;
                different site or date, different seed), the
                future/done/playable verdicts, and the Continue
                walk to the nearest earlier unfinished date.
     Daily.deal — Daily rounds dealt through the real state owner:
                same date + site, same board across instances;
                different site or date, different board; the win
                reports its date; Practice stays untagged.
     Daily.entry — where a tap on the landing page's Daily card
                goes: straight to today's game while today is not
                finished, to the calendar once today is finished
                (Sudoku.DailyEntry in app.js, judged against the
                real finished set, branching like the gate tests).
     Player   — the register: add/list, duplicate refusal
                (case/space-insensitive), the length limit,
                persistence, and tampered-storage handling — all on
                a scratch storage key, never the real registry.
     Gate     — the registration gate: a registered player is never
                blocked; an unregistered Daily/Practice tap opens
                the register popup, holds the destination, and
                cancel drops it.
     Calendar — the bold-date predicate and the one-highlight
                landing rules (suggested / chosen dates).
     Difficulty memory — Daily and Practice remember their own
                last difficulty, validated at the storage boundary,
                with the legacy single key as the practice fallback.
     Nav      — the hash route table and its menu fallback.
     I18n     — translation lookup, validation, switching, html
                lang, and en/zh table parity (same keys, same
                value kinds — a string added to one language only
                would silently break the other).
     State    — the one state owner through its explicit actions:
                placement, notes, peer-note clearing, erase, undo
                (including the 200-step cap), hints, the latched
                green lines, duplicate-only errors, judge-only-when-
                full, win / lose, the Solve peek snapshot/restore,
                reset, pause guards and move/placeAt drop paths.

   What is deliberately NOT here: UI and CSS. Per the skills, those
   are covered by looking at the served build (the audit screenshots
   and playing the game), not by unit tests.

   Fixtures use only obviously fake data — the classic published
   example puzzle below and its well-known solution. No personal
   identifier appears in any test.

   Safety of running the suite: state tests build
   their OWN game instances with a silent mock audio engine, so the
   player's game on screen is never touched. The suite saves and
   restores every real localStorage key it could disturb (language,
   the per-mode difficulties and the legacy difficulty key, the
   Daily done-set, the player registry) around the run, because
   actions under test persist as a side effect and a test run must
   not change the player's settings. Two HARD RULES keep the real
   data safe even so: the Daily tests never mark a real date done
   (markDone is only ever called with invalid keys, which it must
   refuse), and the Player tests run on a scratch registry key —
   the real registry is only ever read, by the gate tests, whose
   expectations branch on whether this device is registered.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const Solver = Sudoku.Solver;

  /* ---------------- tiny test framework ----------------
     A test is a name plus a function that throws on failure. The
     runner catches, records and reports — one bad test never stops
     the rest, so a run always shows the full damage. */
  const registry = [];
  function test(suite, name, fn) { registry.push({ suite: suite, name: name, fn: fn }); }

  function fail(message) { throw new Error(message); }
  function assertTrue(value, message) { if (value !== true) fail(message || ("expected true, got " + value)); }
  function assertFalse(value, message) { if (value !== false) fail(message || ("expected false, got " + value)); }
  function assertEqual(actual, expected, message) {
    if (actual !== expected) fail((message || "values differ") + " — expected " + expected + ", got " + actual);
  }
  function assertDeepEqual(actual, expected, message) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) fail((message || "deep values differ") + " — expected " + e + ", got " + a);
  }
  function assertAtLeast(actual, floor, message) {
    if (!(actual >= floor)) fail((message || "below floor") + " — expected >= " + floor + ", got " + actual);
  }

  /* ---------------- shared fixtures ----------------
     The classic example puzzle (givens) and its unique solution —
     the most reproduced Sudoku in print, used here purely as fake
     test data with a known right answer. */
  function gridFromStrings(rows) {
    return rows.map(function (r) {
      return r.split("").map(function (ch) { return Number(ch); });
    });
  }
  const EXAMPLE_PUZZLE = gridFromStrings([
    "530070000", "600195000", "098000060",
    "800060003", "400803001", "700020006",
    "060000280", "000419005", "000080079"
  ]);
  const EXAMPLE_SOLUTION = gridFromStrings([
    "534678912", "672195348", "198342567",
    "859761423", "426853791", "713924856",
    "961537284", "287419635", "345286179"
  ]);
  function emptyGrid() {
    const g = [];
    for (let i = 0; i < 9; i++) g.push([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return g;
  }
  function copyGrid(g) { return g.map(function (row) { return row.slice(); }); }

  /* A complete grid is valid when every row, column and box holds
     1–9 exactly once. Written independently of Solver.canPlace so a
     bug in the solver cannot also hide in the checker. */
  function isValidCompleteGrid(grid) {
    const want = "123456789";
    function key(list) { return list.slice().sort().join(""); }
    for (let i = 0; i < 9; i++) {
      if (key(grid[i]) !== want) return false;
      const col = [];
      for (let r = 0; r < 9; r++) col.push(grid[r][i]);
      if (key(col) !== want) return false;
      const box = [], br = Math.floor(i / 3) * 3, bc = (i % 3) * 3;
      for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) box.push(grid[br + x][bc + y]);
      if (key(box) !== want) return false;
    }
    return true;
  }
  function countGivens(puzzle) {
    let n = 0;
    puzzle.forEach(function (row) { row.forEach(function (v) { if (v !== 0) n++; }); });
    return n;
  }

  /* Silent audio double for state tests: the real engine needs a
     user gesture and a speaker; the state owner only needs the four
     method names, and the counters let tests prove the owner calls
     the right sound for the right action. */
  function mockAudio() {
    const counts = { place: 0, wrong: 0, win: 0, tap: 0 };
    return {
      counts: counts,
      place: function () { counts.place++; },
      wrong: function () { counts.wrong++; },
      win: function () { counts.win++; },
      tap: function () { counts.tap++; },
      isEnabled: function () { return true; },
      toggle: function () { return true; }
    };
  }
  /* A fresh game on Easy (the cheapest generation) per test, so no
     test inherits another test's board. */
  function makeGame() {
    const audio = mockAudio();
    const game = Sudoku.createGame({ audio: audio, initialDifficulty: "easy" });
    game.newGame("easy");
    return { game: game, audio: audio };
  }
  /* Read the hidden solution through the game's own Solve peek:
     toggle on, copy the filled board, toggle off — the restore puts
     the player's exact board back, so this is a safe probe. */
  function solutionOf(game) {
    game.toggleSolve();
    const sol = game.getState().board.slice();
    game.toggleSolve();
    return sol;
  }
  function firstIndexWhere(state, pred) {
    for (let i = 0; i < 81; i++) if (pred(i, state)) return i;
    return -1;
  }
  function filledCount(state) {
    return state.board.filter(function (v) { return v !== 0; }).length;
  }

  /* ================= Config ================= */
  test("Config", "board size is 9 and cell count is 81", function () {
    assertEqual(Config.BOARD_SIZE, 9);
    assertEqual(Config.CELL_COUNT, 81);
    assertEqual(Config.BOARD_SIZE * Config.BOARD_SIZE, Config.CELL_COUNT);
  });
  test("Config", "box size is 3", function () {
    assertEqual(Config.BOX_SIZE, 3);
  });
  test("Config", "givens table matches the four difficulties", function () {
    assertEqual(Config.GIVENS.easy, 40);
    assertEqual(Config.GIVENS.medium, 32);
    assertEqual(Config.GIVENS.hard, 28);
    assertEqual(Config.GIVENS.expert, 24);
  });
  test("Config", "givens strictly decrease as difficulty rises", function () {
    assertTrue(Config.GIVENS.easy > Config.GIVENS.medium);
    assertTrue(Config.GIVENS.medium > Config.GIVENS.hard);
    assertTrue(Config.GIVENS.hard > Config.GIVENS.expert);
  });
  test("Config", "difficulty list is exactly easy/medium/hard/expert in order", function () {
    assertDeepEqual(Config.DIFFICULTIES.slice(), ["easy", "medium", "hard", "expert"]);
  });
  test("Config", "max hints is 3", function () {
    assertEqual(Config.MAX_HINTS, 3);
  });
  test("Config", "undo history limit is 200", function () {
    assertEqual(Config.HISTORY_LIMIT, 200);
  });
  test("Config", "generation attempts are bounded at 20", function () {
    assertEqual(Config.GENERATE_ATTEMPTS, 20);
  });
  test("Config", "solution counting is capped at 2", function () {
    assertEqual(Config.SOLUTION_LIMIT, 2);
  });
  test("Config", "drag threshold is 9px and timer step is 1000ms", function () {
    assertEqual(Config.DRAG_THRESHOLD_PX, 9);
    assertEqual(Config.TIMER_MS, 1000);
  });
  test("Config", "config and givens table are frozen against mutation", function () {
    assertTrue(Object.isFrozen(Config));
    assertTrue(Object.isFrozen(Config.GIVENS));
    assertTrue(Object.isFrozen(Config.DIFFICULTIES));
  });
  test("Config", "defaults are easy difficulty and English", function () {
    assertEqual(Config.DEFAULT_DIFFICULTY, "easy");
    assertEqual(Config.DEFAULT_LANG, "en");
  });

  /* ================= Storage (the untrusted-input boundary) ===== */
  const TEST_KEY = "sudoku-test-storage-key";
  test("Storage", "returns the stored value when it is in the allowed list", function () {
    localStorage.setItem(TEST_KEY, "medium");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "medium");
  });
  test("Storage", "falls back when the stored value is not allowed (tampered data)", function () {
    localStorage.setItem(TEST_KEY, "impossible-value");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });
  test("Storage", "falls back when nothing is stored", function () {
    localStorage.removeItem(TEST_KEY);
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });
  test("Storage", "falls back when the allowed list is empty", function () {
    localStorage.setItem(TEST_KEY, "easy");
    assertEqual(Sudoku.Storage.get(TEST_KEY, [], "expert"), "expert");
  });
  test("Storage", "set then get round-trips an allowed value", function () {
    Sudoku.Storage.set(TEST_KEY, "hard");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "hard");
  });
  test("Storage", "a stored empty string is not accepted as a difficulty", function () {
    localStorage.setItem(TEST_KEY, "");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });

  /* ================= Solver.canPlace ================= */
  test("Solver.canPlace", "an empty grid accepts any number in any cell", function () {
    const g = emptyGrid();
    for (let n = 1; n <= 9; n++) assertTrue(Solver.canPlace(g, 4, 4, n), "n=" + n);
    assertTrue(Solver.canPlace(g, 0, 0, 9));
    assertTrue(Solver.canPlace(g, 8, 8, 1));
  });
  test("Solver.canPlace", "a number already in the row is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 5), "5 is already in row 0");
    assertFalse(Solver.canPlace(g, 0, 2, 9), "9 is already in row 0");
  });
  test("Solver.canPlace", "a number already in the column is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 8), "8 is already in column 2");
    assertFalse(Solver.canPlace(g, 0, 2, 2), "2 is already in column 2");
  });
  test("Solver.canPlace", "a number already in the 3x3 box is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 6), "6 is in the top-left box but not row 0 or column 2");
    assertFalse(Solver.canPlace(g, 0, 2, 1), "1 is in the top-left box");
  });
  test("Solver.canPlace", "the one missing number of a solved row is accepted", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertTrue(Solver.canPlace(g, 0, 2, 4));
  });
  test("Solver.canPlace", "centre cell checks the centre box", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[4][4] = 0;
    assertTrue(Solver.canPlace(g, 4, 4, 5), "5 is the centre solution");
    assertFalse(Solver.canPlace(g, 4, 4, 3), "3 sits in the centre box at (5,3)... row/col differ");
  });
  test("Solver.canPlace", "bottom-right corner checks its box, row and column", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[8][8] = 0;
    assertTrue(Solver.canPlace(g, 8, 8, 9));
    assertFalse(Solver.canPlace(g, 8, 8, 4), "4 is in the bottom-right box");
    assertFalse(Solver.canPlace(g, 8, 8, 5), "5 is in row 8");
    assertFalse(Solver.canPlace(g, 8, 8, 3), "3 is in column 8");
  });
  test("Solver.canPlace", "does not mutate the grid it inspects", function () {
    const g = copyGrid(EXAMPLE_PUZZLE), before = copyGrid(g);
    Solver.canPlace(g, 0, 2, 4); Solver.canPlace(g, 0, 2, 5);
    assertDeepEqual(g, before);
  });

  /* ================= Solver.countSolutions ================= */
  test("Solver.countSolutions", "a completed valid grid has exactly 1 solution", function () {
    assertEqual(Solver.countSolutions(copyGrid(EXAMPLE_SOLUTION), 2), 1);
  });
  test("Solver.countSolutions", "the example puzzle has exactly 1 solution", function () {
    assertEqual(Solver.countSolutions(copyGrid(EXAMPLE_PUZZLE), 2), 1);
  });
  test("Solver.countSolutions", "an empty grid stops at the limit of 2 instead of counting forever", function () {
    assertEqual(Solver.countSolutions(emptyGrid(), 2), 2);
  });
  test("Solver.countSolutions", "a limit of 1 stops at the first solution", function () {
    assertEqual(Solver.countSolutions(emptyGrid(), 1), 1);
  });
  test("Solver.countSolutions", "a grid whose last cell is blocked everywhere has 0 solutions", function () {
    const g = emptyGrid();
    g[0] = [1, 2, 3, 4, 5, 6, 7, 8, 0]; /* (0,8) would need a 9 ... */
    g[1][8] = 9;                          /* ... but its column has one */
    assertEqual(Solver.countSolutions(g, 2), 0);
  });
  test("Solver.countSolutions", "a solved grid with one cell emptied still has exactly 1 solution", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[7][3] = 0;
    assertEqual(Solver.countSolutions(g, 2), 1);
  });
  test("Solver.countSolutions", "restores the grid it searched (no mutation leaks)", function () {
    const g = copyGrid(EXAMPLE_PUZZLE), before = copyGrid(g);
    Solver.countSolutions(g, 2);
    assertDeepEqual(g, before);
  });

  /* ================= Puzzle generation =================
     Generated once per difficulty and shared by that difficulty's
     tests: generation is the expensive path (it counts solutions
     after every removal), and re-generating per assertion would
     make the suite slow without testing anything extra. */
  const generatedCache = {};
  function generated(difficulty) {
    if (!generatedCache[difficulty]) generatedCache[difficulty] = Sudoku.Puzzle.generate(difficulty);
    return generatedCache[difficulty];
  }
  ["easy", "medium", "hard", "expert"].forEach(function (difficulty) {
    test("Puzzle." + difficulty, "returns a 9x9 solution and a 9x9 puzzle", function () {
      const out = generated(difficulty);
      assertEqual(out.solution.length, 9);
      assertEqual(out.puzzle.length, 9);
      out.solution.forEach(function (row) { assertEqual(row.length, 9); });
      out.puzzle.forEach(function (row) { assertEqual(row.length, 9); });
    });
    test("Puzzle." + difficulty, "the solution is a valid complete grid", function () {
      assertTrue(isValidCompleteGrid(generated(difficulty).solution));
    });
    test("Puzzle." + difficulty, "every given agrees with the solution", function () {
      const out = generated(difficulty);
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
        if (out.puzzle[r][c] !== 0) assertEqual(out.puzzle[r][c], out.solution[r][c],
          "given at " + r + "," + c + " disagrees with the solution");
      }
    });
    test("Puzzle." + difficulty, "the puzzle has exactly one solution (the guarantee)", function () {
      assertEqual(Solver.countSolutions(copyGrid(generated(difficulty).puzzle), 2), 1);
    });
    test("Puzzle." + difficulty, "givens never drop below the table count for the difficulty", function () {
      assertAtLeast(countGivens(generated(difficulty).puzzle), Config.GIVENS[difficulty],
        difficulty + " dealt too few givens");
    });
    test("Puzzle." + difficulty, "the puzzle is not already solved (some cells are empty)", function () {
      assertTrue(countGivens(generated(difficulty).puzzle) < 81);
    });
  });
  test("Puzzle", "two generations do not deal the identical puzzle", function () {
    const a = Sudoku.Puzzle.generate("easy"), b = Sudoku.Puzzle.generate("easy");
    assertTrue(JSON.stringify(a.puzzle) !== JSON.stringify(b.puzzle),
      "random generation dealt the same puzzle twice in a row");
  });

  /* ================= I18n ================= */
  test("I18n", "the current language is a known language", function () {
    assertTrue(Sudoku.I18n.isValid(Sudoku.I18n.current()));
  });
  test("I18n", "English strings translate the difficulty names", function () {
    const restore = Sudoku.I18n.current();
    Sudoku.I18n.set("en");
    assertEqual(Sudoku.I18n.t("easy"), "Easy");
    assertEqual(Sudoku.I18n.t("expert"), "Expert");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "an unknown key falls back to the key itself", function () {
    assertEqual(Sudoku.I18n.t("no-such-key"), "no-such-key");
  });
  test("I18n", "isValid accepts en and zh and rejects anything else", function () {
    assertTrue(Sudoku.I18n.isValid("en"));
    assertTrue(Sudoku.I18n.isValid("zh"));
    assertFalse(Sudoku.I18n.isValid("fr"));
    assertFalse(Sudoku.I18n.isValid(""));
    assertFalse(Sudoku.I18n.isValid("EN"));
  });
  test("I18n", "set switches language and the strings follow", function () {
    const restore = Sudoku.I18n.current();
    const target = restore === "en" ? "zh" : "en";
    assertTrue(Sudoku.I18n.set(target), "switching to a different language reports a change");
    assertEqual(Sudoku.I18n.current(), target);
    assertTrue(Sudoku.I18n.t("easy") !== "", "strings exist in the new language");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "set with the current language reports no change", function () {
    assertFalse(Sudoku.I18n.set(Sudoku.I18n.current()));
  });
  test("I18n", "set with an unknown language is refused and changes nothing", function () {
    const before = Sudoku.I18n.current();
    assertFalse(Sudoku.I18n.set("xx"));
    assertEqual(Sudoku.I18n.current(), before);
  });
  test("I18n", "htmlLang maps zh to zh-CN and en to en", function () {
    const restore = Sudoku.I18n.current();
    Sudoku.I18n.set("zh"); assertEqual(Sudoku.I18n.htmlLang(), "zh-CN");
    Sudoku.I18n.set("en"); assertEqual(Sudoku.I18n.htmlLang(), "en");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "the language list offers English and Chinese by their own names", function () {
    assertEqual(Sudoku.I18n.langs.length, 2);
    assertEqual(Sudoku.I18n.langs[0].code, "en");
    assertEqual(Sudoku.I18n.langs[0].label, "English");
    assertEqual(Sudoku.I18n.langs[1].code, "zh");
    assertEqual(Sudoku.I18n.langs[1].label, "中文");
  });
  test("I18n", "every key that exists in English also exists in Chinese", function () {
    const restore = Sudoku.I18n.current();
    const keys = ["easy", "medium", "hard", "expert", "undo", "notes", "hint", "solve",
                  "resetq", "welldone", "solved", "gameover", "time", "hintsUsed"];
    Sudoku.I18n.set("en");
    const en = keys.map(function (k) { return Sudoku.I18n.t(k); });
    Sudoku.I18n.set("zh");
    keys.forEach(function (k, i) {
      const zh = Sudoku.I18n.t(k);
      assertTrue(zh !== "" && zh !== k, "missing Chinese string for " + k);
      assertTrue(zh !== en[i] || k === "resetq" && false, "Chinese string for " + k + " is just the English one");
    });
    Sudoku.I18n.set(restore);
  });

  /* ================= State: setup ================= */
  test("State.setup", "a new game deals 81 cells with givens flagged", function () {
    const s = makeGame().game.getState();
    assertEqual(s.board.length, 81);
    assertEqual(s.given.length, 81);
    assertEqual(s.notes.length, 81);
  });
  test("State.setup", "a new Easy game deals at least the table givens", function () {
    const s = makeGame().game.getState();
    const givens = s.given.filter(Boolean).length;
    assertAtLeast(givens, Config.GIVENS.easy);
    assertEqual(filledCount(s), givens, "the board starts with exactly the givens filled");
  });
  test("State.setup", "a new game starts clean: 3 hints, no selection, not finished, no result", function () {
    const s = makeGame().game.getState();
    assertEqual(s.hintsLeft, 3);
    assertEqual(s.selected, -1);
    assertFalse(s.finished);
    assertEqual(s.result, null);
    assertFalse(s.paused);
    assertFalse(s.notesMode);
    assertFalse(s.solvePeek);
    assertEqual(s.undoDepth, 0);
    assertEqual(s.seconds, 0);
  });
  test("State.setup", "given cells hold a number and empty cells hold 0", function () {
    const s = makeGame().game.getState();
    for (let i = 0; i < 81; i++) {
      if (s.given[i]) assertTrue(s.board[i] >= 1 && s.board[i] <= 9, "given cell " + i);
      else assertEqual(s.board[i], 0, "empty cell " + i);
    }
  });

  /* ================= State: placement & selection ================= */
  test("State.place", "selectCell selects the tapped cell", function () {
    const g = makeGame().game;
    g.selectCell(40);
    assertEqual(g.getState().selected, 40);
  });
  test("State.place", "placeNumber writes the number into the selected empty cell", function () {
    const made = makeGame(), g = made.game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx);
    g.placeNumber(4);
    assertEqual(g.getState().board[idx], 4);
    assertAtLeast(made.audio.counts.place, 1, "placement plays the placement sound");
  });
  test("State.place", "placeNumber on a given cell changes nothing", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return s.given[i]; });
    const before = g.getState().board.slice();
    g.selectCell(idx);
    g.placeNumber(9);
    assertDeepEqual(g.getState().board, before);
    assertEqual(g.getState().undoDepth, 0, "a refused placement leaves no undo step");
  });
  test("State.place", "placeNumber with no selection changes nothing", function () {
    const g = makeGame().game;
    const before = g.getState().board.slice();
    g.placeNumber(5);
    assertDeepEqual(g.getState().board, before);
  });
  test("State.place", "placing the same number again is a no-op (no extra undo step)", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(6);
    const depth = g.getState().undoDepth;
    g.placeNumber(6);
    assertEqual(g.getState().undoDepth, depth);
  });
  test("State.place", "placing a different number replaces the old one", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(2); g.placeNumber(8);
    assertEqual(g.getState().board[idx], 8);
  });
  test("State.place", "moveSelection moves one cell and clamps at the board edges", function () {
    const g = makeGame().game;
    g.selectCell(0);
    g.moveSelection(-1, -1);
    assertEqual(g.getState().selected, 0, "top-left corner clamps");
    g.moveSelection(0, 1);
    assertEqual(g.getState().selected, 1);
    g.moveSelection(1, 0);
    assertEqual(g.getState().selected, 10);
    g.selectCell(80);
    g.moveSelection(1, 1);
    assertEqual(g.getState().selected, 80, "bottom-right corner clamps");
  });
  test("State.place", "moveSelection with no selection is a no-op", function () {
    const g = makeGame().game;
    g.moveSelection(1, 0);
    assertEqual(g.getState().selected, -1);
  });

  /* ================= State: notes ================= */
  test("State.notes", "notes mode toggles on and off", function () {
    const g = makeGame().game;
    g.toggleNotesMode();
    assertTrue(g.getState().notesMode);
    g.toggleNotesMode();
    assertFalse(g.getState().notesMode);
  });
  test("State.notes", "in notes mode a pad number toggles a pencil note on and off", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode();
    g.selectCell(idx);
    g.placeNumber(3);
    assertDeepEqual(g.getState().notes[idx], [3]);
    assertEqual(g.getState().board[idx], 0, "a note is not a placement");
    g.placeNumber(3);
    assertDeepEqual(g.getState().notes[idx], [], "tapping the same note removes it");
  });
  test("State.notes", "notes stay sorted when several are added out of order", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx);
    g.placeNumber(9); g.placeNumber(2); g.placeNumber(5);
    assertDeepEqual(g.getState().notes[idx], [2, 5, 9]);
  });
  test("State.notes", "notes are ignored on a filled cell", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(7);           /* fill it for real */
    g.toggleNotesMode();
    g.placeNumber(1);                               /* try to note on it */
    assertDeepEqual(g.getState().notes[idx], []);
    assertEqual(g.getState().board[idx], 7);
  });
  test("State.notes", "placing a number clears that number from every peer's notes", function () {
    const g = makeGame().game;
    /* Two empty cells in the same row: A holds a note, B receives
       it. The row is whichever row this deal left with two empties —
       searching beats assuming row 0 (see rowWithTwoEmpties below;
       function declarations hoist, so the helper is usable here). */
    const found = rowWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a row with two empty cells");
    const a = found.cells[0], b = found.cells[1];
    g.toggleNotesMode(); g.selectCell(a); g.placeNumber(7);
    assertDeepEqual(g.getState().notes[a], [7]);
    g.toggleNotesMode(); g.selectCell(b); g.placeNumber(7);
    assertDeepEqual(g.getState().notes[a], [], "the peer note was cleared by the placement");
  });
  test("State.notes", "placing a number clears the cell's own notes", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx); g.placeNumber(4);
    g.toggleNotesMode(); g.placeNumber(6);
    assertDeepEqual(g.getState().notes[idx], []);
    assertEqual(g.getState().board[idx], 6);
  });

  /* ================= State: erase & undo ================= */
  test("State.undo", "eraseCell clears a placed number but never a given", function () {
    const g = makeGame().game;
    const s = g.getState();
    const placed = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(placed); g.placeNumber(5); g.eraseCell();
    assertEqual(g.getState().board[placed], 0);
    const givenIdx = firstIndexWhere(s, function (i, st) { return st.given[i]; });
    const givenValue = s.board[givenIdx];
    g.selectCell(givenIdx); g.eraseCell();
    assertEqual(g.getState().board[givenIdx], givenValue);
  });
  test("State.undo", "eraseCell on an already-empty cell leaves no undo step", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.eraseCell();
    assertEqual(g.getState().undoDepth, 0);
  });
  test("State.undo", "undo restores the board to before the last placement", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(9);
    g.undo();
    assertEqual(g.getState().board[idx], 0);
    assertEqual(g.getState().undoDepth, 0);
  });
  test("State.undo", "undo with an empty history is a harmless no-op", function () {
    const g = makeGame().game;
    const before = g.getState().board.slice();
    g.undo();
    assertDeepEqual(g.getState().board, before);
  });
  test("State.undo", "undo restores notes as well as numbers", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx); g.placeNumber(8);
    assertDeepEqual(g.getState().notes[idx], [8]);
    g.undo();
    assertDeepEqual(g.getState().notes[idx], []);
  });
  test("State.undo", "the history is capped at 200 steps however much is played", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx);
    for (let k = 0; k < 210; k++) g.placeNumber(3); /* each toggle is one undo step */
    assertEqual(g.getState().undoDepth, Config.HISTORY_LIMIT);
  });

  /* ================= State: hints ================= */
  test("State.hint", "a hint fills the selected empty cell with the solution number", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx);
    g.useHint();
    const sol = solutionOf(g);
    assertEqual(g.getState().board[idx], sol[idx]);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
  });
  test("State.hint", "a hint with no selection fills the first empty or wrong cell", function () {
    const g = makeGame().game;
    const before = filledCount(g.getState());
    g.useHint();
    assertEqual(filledCount(g.getState()), before + 1);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
  });
  test("State.hint", "a hint on an already-correct selected cell helps elsewhere instead", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.useHint();               /* idx is now correct */
    const filledBefore = filledCount(g.getState());
    g.useHint();                                   /* selected cell is correct → move on */
    assertEqual(filledCount(g.getState()), filledBefore + 1);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 2);
  });
  test("State.hint", "hints run out: the fourth hint does nothing", function () {
    const g = makeGame().game;
    g.useHint(); g.useHint(); g.useHint();
    assertEqual(g.getState().hintsLeft, 0);
    const before = g.getState().board.slice();
    g.useHint();
    assertDeepEqual(g.getState().board, before);
  });
  test("State.hint", "undoing a hint gives the hint back", function () {
    const g = makeGame().game;
    g.useHint();
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
    g.undo();
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS);
  });

  /* ================= State: lines (latch + duplicate-only) ===== */
  /* Find the first row (or column) with at least two empty cells.
     Which line that is depends on the random deal — row 0 of one
     deal may hold fewer than two empties — so the duplicate tests
     below search for a usable line instead of assuming one. */
  function rowWithTwoEmpties(state) {
    for (let r = 0; r < 9; r++) {
      const cells = [];
      for (let c = 0; c < 9; c++) if (!state.given[r * 9 + c]) cells.push(r * 9 + c);
      if (cells.length >= 2) return { line: r, cells: cells };
    }
    return null;
  }
  function colWithTwoEmpties(state) {
    for (let c = 0; c < 9; c++) {
      const cells = [];
      for (let r = 0; r < 9; r++) if (!state.given[r * 9 + c]) cells.push(r * 9 + c);
      if (cells.length >= 2) return { line: c, cells: cells };
    }
    return null;
  }
  test("State.lines", "a duplicated number in a row marks that row wrong", function () {
    const g = makeGame().game;
    const found = rowWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a row with two empty cells");
    g.selectCell(found.cells[0]); g.placeNumber(5);
    g.selectCell(found.cells[1]); g.placeNumber(5);
    assertTrue(g.getState().rowWrong[found.line], "two 5s in one row must flag that row");
  });
  test("State.lines", "a duplicated number in a column marks that column wrong", function () {
    const g = makeGame().game;
    const found = colWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a column with two empty cells");
    g.selectCell(found.cells[0]); g.placeNumber(6);
    g.selectCell(found.cells[1]); g.placeNumber(6);
    assertTrue(g.getState().colWrong[found.line], "two 6s in one column must flag that column");
  });
  test("State.lines", "a wrong-but-unique number flags nothing (errors mean duplicates only)", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    const s = g.getState();
    const idx = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    const wrongValue = sol[idx] % 9 + 1;
    /* Make sure the wrong value does not accidentally duplicate a
       given in its row or column — the test is about uniqueness. */
    let clashes = false;
    for (let k = 0; k < 9; k++) {
      if (s.board[Math.floor(idx / 9) * 9 + k] === wrongValue) clashes = true;
      if (s.board[k * 9 + (idx % 9)] === wrongValue) clashes = true;
    }
    if (clashes) return; /* this deal cannot isolate the rule; other deals cover placement */
    g.selectCell(idx); g.placeNumber(wrongValue);
    const after = g.getState();
    assertFalse(after.rowWrong[Math.floor(idx / 9)]);
    assertFalse(after.colWrong[idx % 9]);
    assertFalse(after.finished, "a single wrong number mid-game is never judged");
  });
  test("State.lines", "completing a row latches it green, and erasing a cell does not unlatch it", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    for (let c = 0; c < 9; c++) {
      const idx = c; /* row 0 */
      if (!g.getState().given[idx]) { g.selectCell(idx); g.placeNumber(sol[idx]); }
    }
    assertTrue(g.getState().doneRows[0], "the completed row latches green");
    const placedIdx = firstIndexWhere(g.getState(), function (i, s) { return i < 9 && !s.given[i]; });
    if (placedIdx >= 0) {
      g.selectCell(placedIdx); g.eraseCell();
      assertEqual(g.getState().board[placedIdx], 0);
      assertTrue(g.getState().doneRows[0], "the latch survives the erase — by design");
    }
  });
  test("State.lines", "undo does not unlatch a completed line either", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    let lastPlaced = -1;
    for (let c = 0; c < 9; c++) {
      if (!g.getState().given[c]) { g.selectCell(c); g.placeNumber(sol[c]); lastPlaced = c; }
    }
    assertTrue(g.getState().doneRows[0]);
    if (lastPlaced >= 0) {
      g.undo();
      assertTrue(g.getState().doneRows[0], "the latch is deliberately outside the undo snapshots");
    }
  });

  /* ================= State: judging, win & lose ================= */
  test("State.judge", "a full board matching the solution wins and plays the win sound", function () {
    const made = makeGame(), g = made.game;
    const sol = solutionOf(g);
    for (let i = 0; i < 81; i++) {
      if (!g.getState().given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    const s = g.getState();
    assertTrue(s.finished);
    assertEqual(s.result, "win");
    assertAtLeast(made.audio.counts.win, 1);
  });
  test("State.judge", "a full board that does not match the solution loses", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    let lastEmpty = -1;
    for (let i = 0; i < 81; i++) if (!g.getState().given[i]) lastEmpty = i;
    for (let i = 0; i < 81; i++) {
      if (g.getState().given[i]) continue;
      g.selectCell(i);
      g.placeNumber(i === lastEmpty ? sol[i] % 9 + 1 : sol[i]); /* one wrong cell */
    }
    const s = g.getState();
    assertTrue(s.finished);
    assertEqual(s.result, "lose");
  });
  test("State.judge", "once finished, placement and undo are both blocked", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    for (let i = 0; i < 81; i++) {
      if (!g.getState().given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    const won = g.getState().board.slice();
    g.undo();
    assertDeepEqual(g.getState().board, won, "undo is blocked on a finished game");
  });

  /* ================= State: Solve peek ================= */
  test("State.solve", "Solve fills every cell from the solution and marks the game solved", function () {
    const g = makeGame().game;
    g.toggleSolve();
    const s = g.getState();
    assertTrue(s.solvePeek);
    assertTrue(s.finished, "the game is locked while the solution shows");
    assertEqual(s.result, "solved");
    assertEqual(filledCount(s), 81);
    assertTrue(isValidCompleteGrid(
      Array.from({ length: 9 }, function (_, r) { return s.board.slice(r * 9, r * 9 + 9); })));
  });
  test("State.solve", "the second Solve tap restores the player's exact board, notes and hints", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(3);
    g.useHint();
    const before = g.getState();
    const boardBefore = before.board.slice();
    const hintsBefore = before.hintsLeft;
    g.toggleSolve();
    g.toggleSolve();
    const after = g.getState();
    assertDeepEqual(after.board, boardBefore);
    assertEqual(after.hintsLeft, hintsBefore);
    assertFalse(after.solvePeek);
    assertFalse(after.finished);
    assertEqual(after.result, null);
  });
  test("State.solve", "Solve corrects a wrong number while peeking, then restores it on the way back", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    const wrongValue = sol[idx] % 9 + 1;
    g.selectCell(idx); g.placeNumber(wrongValue);
    g.toggleSolve();
    assertEqual(g.getState().board[idx], sol[idx], "the peek shows the true number");
    g.toggleSolve();
    assertEqual(g.getState().board[idx], wrongValue, "the player's wrong number comes back");
  });

  /* ================= State: drop paths (drag targets) ========== */
  test("State.drop", "placeAt drops a number onto an empty cell and selects it", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    assertTrue(g.placeAt(idx, 8));
    assertEqual(g.getState().board[idx], 8);
    assertEqual(g.getState().selected, idx);
  });
  test("State.drop", "placeAt onto a given cell is refused and plays the wrong sound", function () {
    const made = makeGame(), g = made.game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return s.given[i]; });
    const before = g.getState().board.slice();
    assertFalse(g.placeAt(idx, 8));
    assertDeepEqual(g.getState().board, before);
    assertAtLeast(made.audio.counts.wrong, 1);
  });
  test("State.drop", "moveNumber moves a placed number to a blank cell", function () {
    const g = makeGame().game;
    const s = g.getState();
    const from = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const to = firstIndexWhere(g.getState(), function (i, st) { return !st.given[i] && st.board[i] === 0 && i !== from; });
    g.moveNumber(from, to);
    assertEqual(g.getState().board[to], 4);
    assertEqual(g.getState().board[from], 0);
    assertEqual(g.getState().selected, to);
  });
  test("State.drop", "moveNumber onto a given cell is refused", function () {
    const made = makeGame(), g = made.game;
    const s = g.getState();
    const from = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const givenIdx = firstIndexWhere(s, function (i, st) { return st.given[i]; });
    g.moveNumber(from, givenIdx);
    assertEqual(g.getState().board[from], 4, "the number stays where it was");
    assertAtLeast(made.audio.counts.wrong, 1);
  });
  test("State.drop", "moveNumber back onto its own cell just selects it", function () {
    const g = makeGame().game;
    const from = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const depth = g.getState().undoDepth;
    g.moveNumber(from, from);
    assertEqual(g.getState().board[from], 4);
    assertEqual(g.getState().undoDepth, depth, "a no-move leaves no undo step");
  });
  test("State.drop", "eraseAt (drag back to the pad) clears the dragged cell", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(9);
    g.eraseAt(idx);
    assertEqual(g.getState().board[idx], 0);
  });

  /* ================= State: reset & pause ================= */
  test("State.reset", "reset restores the same puzzle's givens and clears play", function () {
    const g = makeGame().game;
    /* Capture the dealt position INCLUDING its latch state: a deal
       can (rarely, ~3% for the centre row) hand out a row that is
       already complete in givens, and that row is legitimately
       latched green from the start — so "reset clears the latch"
       means reset returns the latch to the DEALT state, not
       necessarily to all-false. */
    const startState = g.getState();
    const start = startState.board.slice();
    const startDoneRows = startState.doneRows.slice();
    const startDoneCols = startState.doneCols.slice();
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(2);
    g.useHint();
    g.resetGame();
    const s = g.getState();
    assertDeepEqual(s.board, start, "reset deals the SAME puzzle, never a new one");
    assertEqual(s.hintsLeft, Config.MAX_HINTS);
    assertEqual(s.undoDepth, 0);
    assertEqual(s.result, null);
    assertFalse(s.finished);
    assertDeepEqual(s.doneRows, startDoneRows,
      "reset returns the green latch to the dealt state (it and new game are the only latch clears)");
    assertDeepEqual(s.doneCols, startDoneCols);
  });
  test("State.reset", "pause blocks selection and placement until resumed", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.togglePause();
    assertTrue(g.getState().paused);
    g.selectCell(idx);
    assertEqual(g.getState().selected, -1, "selection is blocked while paused");
    g.placeNumber(5);
    assertEqual(g.getState().board[idx], 0, "placement is blocked while paused");
    g.togglePause();
    assertFalse(g.getState().paused);
    g.selectCell(idx); g.placeNumber(5);
    assertEqual(g.getState().board[idx], 5, "play resumes after unpausing");
  });
  test("State.reset", "setPaused drives the same guard the reset dialog uses", function () {
    const g = makeGame().game;
    g.setPaused(true);
    assertTrue(g.getState().paused);
    g.setPaused(false);
    assertFalse(g.getState().paused);
  });

  /* ================= Rng =================
     The swappable random source (rng.js): Practice draws from
     Math.random, Daily from a seeded source, and the swap must
     never leak — a seeded source left installed after a Daily
     deal would make every later Practice puzzle deterministic. */
  test("Rng", "a seeded source reproduces its sequence exactly", function () {
    const a = Sudoku.Rng.seededRandom(42), b = Sudoku.Rng.seededRandom(42);
    for (let i = 0; i < 10; i++) assertEqual(a(), b(), "draw " + i);
  });
  test("Rng", "seeded draws stay inside [0, 1)", function () {
    const src = Sudoku.Rng.seededRandom(7);
    for (let i = 0; i < 200; i++) {
      const v = src();
      assertTrue(v >= 0 && v < 1, "draw " + i + " was " + v);
    }
  });
  test("Rng", "different seeds produce different sequences", function () {
    const a = Sudoku.Rng.seededRandom(1), b = Sudoku.Rng.seededRandom(2);
    const seqA = [a(), a(), a(), a(), a()], seqB = [b(), b(), b(), b(), b()];
    assertTrue(JSON.stringify(seqA) !== JSON.stringify(seqB));
  });
  test("Rng", "withRandomSource runs the call on the swapped source and returns its value", function () {
    function draw3() { return [Sudoku.Rng.random(), Sudoku.Rng.random(), Sudoku.Rng.random()]; }
    const first = Sudoku.Rng.withRandomSource(Sudoku.Rng.seededRandom(99), draw3);
    const second = Sudoku.Rng.withRandomSource(Sudoku.Rng.seededRandom(99), draw3);
    assertDeepEqual(second, first, "the same seed inside the swap deals the same draws");
    const direct = Sudoku.Rng.seededRandom(99);
    assertDeepEqual(first, [direct(), direct(), direct()],
      "inside the swap, Rng.random IS the seeded source");
  });
  test("Rng", "withRandomSource restores the previous source even when the call throws", function () {
    let threw = false;
    try {
      Sudoku.Rng.withRandomSource(Sudoku.Rng.seededRandom(5), function () { throw new Error("boom"); });
    } catch (e) { threw = true; }
    assertTrue(threw, "the throw propagates");
    /* After the failed swap the source must be the live one again:
       a fresh seeded swap still reproduces, and plain draws are
       still numbers in range (not a stuck seeded sequence). */
    const v = Sudoku.Rng.random();
    assertTrue(typeof v === "number" && v >= 0 && v < 1);
    const again = Sudoku.Rng.withRandomSource(Sudoku.Rng.seededRandom(5), function () { return Sudoku.Rng.random(); });
    assertEqual(again, Sudoku.Rng.seededRandom(5)(), "a later swap still starts its seed from the top");
  });

  /* ================= Puzzle, seeded =================
     generate(difficulty, seed) is the Daily mechanism: the whole
     verified-generation loop runs on the seeded source, so the
     deal is reproducible down to the last given — and it must
     keep the one-solution guarantee while doing so. */
  test("Puzzle.seeded", "the same seed deals the identical puzzle and solution twice", function () {
    const a = Sudoku.Puzzle.generate("easy", 20261128);
    const b = Sudoku.Puzzle.generate("easy", 20261128);
    assertDeepEqual(b.puzzle, a.puzzle);
    assertDeepEqual(b.solution, a.solution);
  });
  test("Puzzle.seeded", "different seeds deal different puzzles", function () {
    const a = Sudoku.Puzzle.generate("easy", 1);
    const b = Sudoku.Puzzle.generate("easy", 2);
    assertTrue(JSON.stringify(a.puzzle) !== JSON.stringify(b.puzzle));
  });
  test("Puzzle.seeded", "a seeded puzzle keeps the one-solution guarantee and the givens floor", function () {
    ["easy", "medium"].forEach(function (difficulty) {
      const out = Sudoku.Puzzle.generate(difficulty, 777);
      assertTrue(isValidCompleteGrid(out.solution), difficulty + " solution is valid");
      assertEqual(Solver.countSolutions(copyGrid(out.puzzle), 2), 1, difficulty + " has exactly one solution");
      assertAtLeast(countGivens(out.puzzle), Config.GIVENS[difficulty], difficulty + " givens floor");
    });
  });
  test("Puzzle.seeded", "a seeded Expert puzzle is uniquely solvable too", function () {
    const out = Sudoku.Puzzle.generate("expert", 31337);
    assertEqual(Solver.countSolutions(copyGrid(out.puzzle), 2), 1);
    assertAtLeast(countGivens(out.puzzle), Config.GIVENS.expert);
  });
  test("Puzzle.seeded", "a non-numeric seed is ignored and a normal puzzle is dealt", function () {
    const out = Sudoku.Puzzle.generate("easy", null);
    assertTrue(isValidCompleteGrid(out.solution));
    assertEqual(Solver.countSolutions(copyGrid(out.puzzle), 2), 1);
  });

  /* ================= Daily: keys and seeds =================
     The Daily module's key arithmetic and the date+site seed.
     HARD RULE for this suite: nothing here may mark a real date
     done — markDone is only ever called with invalid keys, which
     it must refuse quietly, so the device's real finished set is
     never changed by a test. */
  function dayKeyOffset(offsetDays) {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    return Sudoku.Daily.keyForDate(date);
  }
  test("Daily", "date keys round-trip through keyForDate and dateForKey", function () {
    ["2028-02-29", "2026-12-31", "2027-01-01", "2026-11-28", "2027-06-15"].forEach(function (key) {
      const date = Sudoku.Daily.dateForKey(key);
      assertTrue(!!date, key + " parses to a date");
      assertEqual(Sudoku.Daily.keyForDate(date), key, key + " round-trips");
      assertEqual(date.getFullYear(), Number(key.slice(0, 4)), key + " year");
      assertEqual(date.getMonth() + 1, Number(key.slice(5, 7)), key + " month");
      assertEqual(date.getDate(), Number(key.slice(8, 10)), key + " day");
    });
    assertEqual(Sudoku.Daily.keyForDate(new Date(2028, 1, 29)), "2028-02-29", "the 2028 leap day keys correctly");
    assertEqual(Sudoku.Daily.keyForDate(new Date(2026, 11, 31)), "2026-12-31", "New Year's Eve keys correctly");
    assertEqual(Sudoku.Daily.keyForDate(new Date(2027, 0, 1)), "2027-01-01", "New Year's Day keys correctly");
  });
  test("Daily", "dateForKey returns null for keys that are not real, zero-padded dates", function () {
    [null, undefined, "", "2026-02-30", "2026-13-01", "2026-00-10",
     "2026-1-5", "2026-01-5", "2026/01/05", "20260105", "2026-01-05-06",
     " 2026-01-05", 20260105, "2026-01-05\n"].forEach(function (key) {
      assertEqual(Sudoku.Daily.dateForKey(key), null,
        "dateForKey(" + JSON.stringify(key) + ") is null");
    });
  });
  test("Daily", "the Daily seed mixes the date with the site: same date and site, same seed", function () {
    const seed = Sudoku.Daily.seedFor("2026-11-28", "site-one.example");
    assertTrue(typeof seed === "number" && isFinite(seed), "a real date on a named site seeds a number");
    assertEqual(Sudoku.Daily.seedFor("2026-11-28", "site-one.example"), seed,
      "the same date on the same site seeds the same number again");
    assertEqual(Sudoku.Daily.seedForKey("2026-11-28"), Sudoku.Daily.seedFor("2026-11-28", Sudoku.Daily.siteKey()),
      "seedForKey is seedFor with this page's own site filled in");
    assertEqual(Sudoku.Daily.seedForKey("2026-11-28"), Sudoku.Daily.seedForKey("2026-11-28"),
      "seedForKey is stable across calls, so two visits deal alike");
  });
  test("Daily", "a different site or a different date seeds a different number", function () {
    ["2026-11-28", "2026-11-29", "2026-12-01", "2027-01-01", "2028-02-29"].forEach(function (key) {
      assertTrue(Sudoku.Daily.seedFor(key, "site-one.example") !== Sudoku.Daily.seedFor(key, "site-two.example"),
        key + " seeds differently on site-two.example than on site-one.example");
    });
    assertTrue(Sudoku.Daily.seedFor("2026-11-28", "site-one.example") !== Sudoku.Daily.seedFor("2026-11-29", "site-one.example"),
      "the next date seeds a different number on the same site");
    assertTrue(Sudoku.Daily.seedFor("2026-11-28", "site-one.example") !== Sudoku.Daily.seedFor("2027-11-28", "site-one.example"),
      "the same day a year later seeds a different number");
    assertTrue(Sudoku.Daily.seedFor("2026-11-28", "site-one.example") !== Sudoku.Daily.seedFor("2026-11-28", ""),
      "a named site seeds differently from a local file's empty site key");
  });
  test("Daily", "a key that is not a real date seeds nothing", function () {
    assertEqual(Sudoku.Daily.seedForKey("not-a-date"), null, "a garbage key seeds nothing");
    assertEqual(Sudoku.Daily.seedForKey("2026-02-30"), null, "a nonexistent date seeds nothing");
    assertEqual(Sudoku.Daily.seedForKey(""), null, "an empty key seeds nothing");
    assertEqual(Sudoku.Daily.seedFor("2026-02-30", "site-one.example"), null,
      "the pure form refuses a nonexistent date too, on any site");
  });
  test("Daily", "isFutureKey is false for yesterday and today and true for tomorrow", function () {
    assertFalse(Sudoku.Daily.isFutureKey(dayKeyOffset(-1)), "yesterday is not future");
    assertFalse(Sudoku.Daily.isFutureKey(dayKeyOffset(0)), "today is not future");
    assertTrue(Sudoku.Daily.isFutureKey(dayKeyOffset(1)), "tomorrow is future");
    assertEqual(Sudoku.Daily.todayKey(), dayKeyOffset(0), "todayKey is today's key");
  });
  test("Daily", "isPlayable refuses future and invalid keys, and a past key is playable exactly when not done", function () {
    assertFalse(Sudoku.Daily.isPlayable(dayKeyOffset(1)), "a future date cannot be played");
    assertFalse(Sudoku.Daily.isPlayable("not-a-date"), "an invalid key cannot be played");
    assertFalse(Sudoku.Daily.isPlayable("2026-02-30"), "a nonexistent date cannot be played");
    const yesterday = dayKeyOffset(-1);
    assertEqual(Sudoku.Daily.isPlayable(yesterday), !Sudoku.Daily.isDone(yesterday),
      "yesterday is playable exactly when it is not finished");
  });
  test("Daily", "isDone is false for an invalid key, and markDone with an invalid key does not throw", function () {
    assertFalse(Sudoku.Daily.isDone("not-a-date"), "an invalid key is not done");
    assertFalse(Sudoku.Daily.isDone("2026-02-30"), "a nonexistent date is not done");
    let threw = false;
    try {
      Sudoku.Daily.markDone("not-a-date");
      Sudoku.Daily.markDone("2026-02-30");
      Sudoku.Daily.markDone("");
    } catch (error) { threw = true; }
    assertFalse(threw, "markDone refuses invalid keys without throwing");
    assertFalse(Sudoku.Daily.isDone("not-a-date"), "nothing was marked done");
  });

  /* ================= Daily: the Continue walk =================
     After a Daily round is completed, Continue takes the player
     back to the calendar landed on the nearest earlier unfinished
     date. The walk is Daily.previousUnfinishedBefore (the pure
     core of previousUnfinishedKey); nextDateToPlayFrom is the
     same choice a plain calendar opening makes. Both are pinned
     here against fixed finished sets, never the device's real
     one. */
  function doneSetPredicate(keys) {
    const set = {};
    keys.forEach(function (k) { set[k] = true; });
    return function (key) { return !!set[key]; };
  }
  function previousUnfinished(fromKey, doneKeys) {
    return Sudoku.Daily.previousUnfinishedBefore(fromKey, doneSetPredicate(doneKeys));
  }
  test("Daily.walk", "the day before a completed date is next when it is unpracticed", function () {
    assertEqual(previousUnfinished("2026-11-28", ["2026-11-28"]), "2026-11-27");
    assertEqual(previousUnfinished("2026-11-28", []), "2026-11-27",
      "the finished set is not even consulted for the first step back");
  });
  test("Daily.walk", "a run of finished days is skipped to the first unfinished one", function () {
    assertEqual(previousUnfinished("2026-11-28", ["2026-11-27", "2026-11-26"]), "2026-11-25");
    assertEqual(previousUnfinished("2026-11-28", ["2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24"]), "2026-11-23");
  });
  test("Daily.walk", "the walk crosses month and year boundaries", function () {
    assertEqual(previousUnfinished("2026-12-01", []), "2026-11-30", "December 1st steps back to November 30th");
    assertEqual(previousUnfinished("2027-01-01", []), "2026-12-31", "New Year's Day steps back into the old year");
    assertEqual(previousUnfinished("2027-01-01", ["2026-12-31", "2026-12-30"]), "2026-12-29",
      "finished days across the boundary are skipped too");
  });
  test("Daily.walk", "the walk lands on the leap day in a leap year and on Feb 28 otherwise", function () {
    assertEqual(previousUnfinished("2028-03-01", []), "2028-02-29");
    assertEqual(previousUnfinished("2027-03-01", []), "2027-02-28");
  });
  test("Daily.walk", "an invalid starting key walks nowhere", function () {
    assertEqual(previousUnfinished("not-a-date", []), null);
    assertEqual(previousUnfinished("2026-02-30", []), null);
    assertEqual(previousUnfinished("", []), null);
  });
  test("Daily.walk", "when every day in the lookback is finished there is nothing to point at", function () {
    assertEqual(Sudoku.Daily.previousUnfinishedBefore("2026-11-28", function () { return true; }), null,
      "a fully finished year behind the date returns null (the walk is bounded, never endless)");
  });
  test("Daily.walk", "nextDateToPlay is today while today is unfinished", function () {
    assertEqual(Sudoku.Daily.nextDateToPlayFrom(doneSetPredicate([])), Sudoku.Daily.todayKey());
    assertEqual(Sudoku.Daily.nextDateToPlayFrom(doneSetPredicate([dayKeyOffset(-1)])), Sudoku.Daily.todayKey(),
      "finished earlier days do not distract from today");
  });
  test("Daily.walk", "once today is finished, nextDateToPlay steps back to the nearest unfinished day", function () {
    assertEqual(Sudoku.Daily.nextDateToPlayFrom(doneSetPredicate([dayKeyOffset(0)])), dayKeyOffset(-1));
    assertEqual(
      Sudoku.Daily.nextDateToPlayFrom(doneSetPredicate([dayKeyOffset(0), dayKeyOffset(-1), dayKeyOffset(-2)])),
      dayKeyOffset(-3), "finished days are skipped in order");
  });
  test("Daily.walk", "nextDateToPlay is null when today and the whole lookback are finished", function () {
    assertEqual(Sudoku.Daily.nextDateToPlayFrom(function () { return true; }), null);
  });
  test("Daily.walk", "the live nextDateToPlay agrees with the predicate form on the real done-set", function () {
    assertEqual(Sudoku.Daily.nextDateToPlay(), Sudoku.Daily.nextDateToPlayFrom(Sudoku.Daily.isDone));
    assertEqual(Sudoku.Daily.previousUnfinishedKey(dayKeyOffset(0)),
      Sudoku.Daily.previousUnfinishedBefore(dayKeyOffset(0), Sudoku.Daily.isDone));
  });

  /* ================= Daily.deal: rounds through the state owner ===
     A real game wired the way app.js wires the live one, except
     the seed lookup is bound to a fixed fake site, so the two
     halves of the rule — same date + same site, same board;
     different site or date, different board — are pinned exactly. */
  function makeDailyGame(site, onDailyWin) {
    const audio = mockAudio();
    return Sudoku.createGame({
      audio: audio,
      initialDifficulty: "medium",
      dailySeedForKey: function (key) { return Sudoku.Daily.seedFor(key, site); },
      onDailyWin: onDailyWin || null
    });
  }
  function boardOf(game) { return JSON.stringify(game.getState().board); }
  test("Daily.deal", "opening the same Daily date again deals the same board — across instances too", function () {
    const first = makeDailyGame("site-one.example");
    first.newGame("medium", "2026-11-28");
    assertEqual(first.getState().dailyKey, "2026-11-28",
      "the deal still carries the date key, so a win would mark that day finished");
    const board = boardOf(first);
    first.newGame("medium", "2026-11-28");
    assertEqual(boardOf(first), board, "reopening the date in the same visit deals the identical board");
    const secondVisit = makeDailyGame("site-one.example");
    secondVisit.newGame("medium", "2026-11-28");
    assertEqual(boardOf(secondVisit), board,
      "a fresh game instance deals the identical board (a later visit, another device on this site)");
  });
  test("Daily.deal", "a different date deals a different board on the same site", function () {
    const g = makeDailyGame("site-one.example");
    g.newGame("medium", "2026-11-28");
    const board = boardOf(g);
    g.newGame("medium", "2026-11-29");
    assertTrue(boardOf(g) !== board, "2026-11-29 does not deal 2026-11-28's board");
  });
  test("Daily.deal", "the same date deals a different board on another site", function () {
    const one = makeDailyGame("site-one.example");
    one.newGame("medium", "2026-11-28");
    const two = makeDailyGame("site-two.example");
    two.newGame("medium", "2026-11-28");
    assertTrue(boardOf(one) !== boardOf(two),
      "2026-11-28 on site-two.example is not 2026-11-28 on site-one.example");
    const oneAgain = makeDailyGame("site-one.example");
    oneAgain.newGame("medium", "2026-11-28");
    assertEqual(boardOf(oneAgain), boardOf(one), "each site is stable for itself, like the real one");
  });
  test("Daily.deal", "a Practice deal carries no date key and repeated deals differ", function () {
    const g = makeDailyGame("site-one.example");
    const boards = {};
    let distinct = 0;
    for (let i = 0; i < 5; i++) {
      g.newGame("medium");
      assertEqual(g.getState().dailyKey, null, "a practice deal carries no date key");
      const b = boardOf(g);
      if (!boards[b]) { boards[b] = true; distinct++; }
    }
    assertTrue(distinct > 1, "five practice deals dealt more than one distinct board (found " + distinct + ")");
  });
  test("Daily.deal", "re-dealing a Daily round at another difficulty keeps the date", function () {
    const g = makeDailyGame("site-one.example");
    g.newGame("medium", "2026-11-28");
    const mediumBoard = boardOf(g);
    g.newGame("easy", "2026-11-28");
    const s = g.getState();
    assertEqual(s.dailyKey, "2026-11-28", "the round still belongs to the same date");
    assertEqual(s.difficulty, "easy");
    assertAtLeast(filledCount(s), Config.GIVENS.easy, "the re-deal is at the new difficulty's givens");
    assertTrue(boardOf(g) !== mediumBoard, "the difficulty is part of the deal, so the board changes");
  });
  test("Daily.deal", "reset keeps the Daily round on its date and restores its givens", function () {
    const g = makeDailyGame("site-one.example");
    g.newGame("easy", "2026-11-28");
    const start = boardOf(g);
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(4);
    g.resetGame();
    assertEqual(g.getState().dailyKey, "2026-11-28", "the retried round still belongs to the same date");
    assertEqual(boardOf(g), start, "reset restarts the same Daily arrangement, never a re-deal");
  });
  test("Daily.deal", "winning a Daily round reports its date exactly once and flags the Daily win", function () {
    const wins = [];
    const g = makeDailyGame("site-one.example", function (key) { wins.push(key); });
    g.newGame("easy", "2026-11-28");
    const sol = solutionOf(g);
    const s0 = g.getState();
    for (let i = 0; i < 81; i++) {
      if (!s0.given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    const s = g.getState();
    assertEqual(s.result, "win");
    assertTrue(s.isDailyWin, "the view's Continue state keys off isDailyWin");
    assertDeepEqual(wins, ["2026-11-28"], "onDailyWin fired once, with the round's date");
  });
  test("Daily.deal", "winning a Practice round reports no date", function () {
    const wins = [];
    const audio = mockAudio();
    const g = Sudoku.createGame({
      audio: audio, initialDifficulty: "easy",
      dailySeedForKey: function (key) { return Sudoku.Daily.seedFor(key, "site-one.example"); },
      onDailyWin: function (key) { wins.push(key); }
    });
    g.newGame("easy");
    const sol = solutionOf(g);
    const s0 = g.getState();
    for (let i = 0; i < 81; i++) {
      if (!s0.given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    assertEqual(g.getState().result, "win");
    assertFalse(g.getState().isDailyWin, "a practice win is not a Daily win");
    assertDeepEqual(wins, [], "onDailyWin never fired");
  });
  test("Daily.deal", "losing a Daily round reports nothing and is not a Daily win", function () {
    const wins = [];
    const g = makeDailyGame("site-one.example", function (key) { wins.push(key); });
    g.newGame("easy", "2026-11-28");
    const sol = solutionOf(g);
    const s0 = g.getState();
    /* Fill the board with the solution everywhere except the
       first blank, which gets a deliberately different number —
       the full board then cannot match, whatever the solution. */
    const blanks = [];
    for (let i = 0; i < 81; i++) if (!s0.given[i]) blanks.push(i);
    const wrongCell = blanks[0];
    const wrongValue = sol[wrongCell] % 9 + 1; /* always a different 1-9 */
    for (let j = 0; j < blanks.length; j++) {
      const i = blanks[j];
      g.selectCell(i);
      g.placeNumber(i === wrongCell ? wrongValue : sol[i]);
    }
    assertEqual(g.getState().result, "lose");
    assertFalse(g.getState().isDailyWin);
    assertDeepEqual(wins, [], "a lost date is NOT finished — it stays playable for a retry");
  });

  /* ================= Player: the register =================
     The registry factory exercised directly, on a scratch storage
     key of its own. HARD RULES for this suite: the player's real
     registry (Sudoku.Player, on the real key) is never written —
     every registry here lives on PLAYER_TEST_KEY, and the key is
     removed again when the suite's work is done. Fixtures use
     obviously fake names only. */
  const PLAYER_TEST_KEY = "sudoku-test-player-registry";
  function freshRegistry() {
    localStorage.removeItem(PLAYER_TEST_KEY);
    return Sudoku.createPlayerRegistry(PLAYER_TEST_KEY);
  }
  function registryWithRaw(raw) {
    if (raw === null) localStorage.removeItem(PLAYER_TEST_KEY);
    else localStorage.setItem(PLAYER_TEST_KEY, raw);
    return Sudoku.createPlayerRegistry(PLAYER_TEST_KEY);
  }
  test("Player", "a fresh registry is empty and takes no name as taken", function () {
    const reg = freshRegistry();
    assertDeepEqual(reg.list(), []);
    assertFalse(reg.isTaken("Test Player"));
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "add registers a name and returns it cleaned", function () {
    const reg = freshRegistry();
    assertEqual(reg.add("Test Player"), "Test Player");
    assertDeepEqual(reg.list(), ["Test Player"]);
    assertEqual(reg.add("  Padded Name  "), "Padded Name", "surrounding spaces are trimmed on the way in");
    assertDeepEqual(reg.list(), ["Test Player", "Padded Name"], "names list oldest first");
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "a duplicate name is refused — exactly, in another case, and padded", function () {
    const reg = freshRegistry();
    reg.add("Test Player");
    assertEqual(reg.add("Test Player"), null, "the same name again is refused");
    assertEqual(reg.add("test player"), null, "a different case is the same name");
    assertEqual(reg.add("  TEST PLAYER  "), null, "padding and case together still match");
    assertDeepEqual(reg.list(), ["Test Player"], "nothing extra was saved");
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "isTaken ignores case and surrounding spaces, and an empty name is never taken", function () {
    const reg = freshRegistry();
    reg.add("Test Player");
    assertTrue(reg.isTaken("Test Player"));
    assertTrue(reg.isTaken("tEsT pLaYeR"));
    assertTrue(reg.isTaken("   Test Player   "));
    assertFalse(reg.isTaken("Other Player"));
    assertFalse(reg.isTaken(""), "an empty name is not a registration");
    assertFalse(reg.isTaken("   "));
    assertFalse(reg.isTaken(null));
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "an empty or missing name cannot be registered", function () {
    const reg = freshRegistry();
    assertEqual(reg.add(""), null);
    assertEqual(reg.add("     "), null, "spaces alone are not a name");
    assertEqual(reg.add(null), null);
    assertEqual(reg.add(undefined), null);
    assertDeepEqual(reg.list(), []);
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "an overlong name is sliced to the limit, and isTaken agrees on the sliced form", function () {
    const reg = freshRegistry();
    const long = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"; /* 36 chars, limit is 24 */
    const saved = reg.add(long);
    assertEqual(saved.length, Config.PLAYER_NAME_MAX_LENGTH);
    assertEqual(saved, long.slice(0, Config.PLAYER_NAME_MAX_LENGTH));
    assertTrue(reg.isTaken(long), "the raw overlong input still reads as taken — add and isTaken clean alike");
    assertEqual(reg.add(long), null, "and it cannot be registered twice");
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "registered names persist: a second registry on the same key reads them back", function () {
    const first = freshRegistry();
    first.add("Persisted Person");
    first.add("Second Person");
    const second = Sudoku.createPlayerRegistry(PLAYER_TEST_KEY);
    assertDeepEqual(second.list(), ["Persisted Person", "Second Person"]);
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "list returns a copy — mutating it cannot corrupt the registry", function () {
    const reg = freshRegistry();
    reg.add("Test Player");
    const copy = reg.list();
    copy.push("Intruder");
    copy[0] = "Replaced";
    assertDeepEqual(reg.list(), ["Test Player"]);
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "tampered storage never becomes a registration", function () {
    assertDeepEqual(registryWithRaw("42").list(), [], "a bare JSON number is not a name");
    assertDeepEqual(registryWithRaw("{\"a\":1}").list(), [], "a JSON object is not a name");
    assertDeepEqual(registryWithRaw("\"quoted\"").list(), [], "a quoted JSON string is not promoted to a name");
    assertDeepEqual(registryWithRaw("[1, 2, null]").list(), [], "non-string array entries are dropped");
    assertDeepEqual(registryWithRaw("{broken json").list(), [], "JSON-shaped garbage is not a name");
    assertDeepEqual(registryWithRaw("[\"Real Name\", 7, null]").list(), ["Real Name"],
      "real string entries survive, the rest are dropped");
    localStorage.removeItem(PLAYER_TEST_KEY);
  });
  test("Player", "a lone plain name from an earlier build still counts as registered", function () {
    assertDeepEqual(registryWithRaw("Solo Name").list(), ["Solo Name"]);
    localStorage.removeItem(PLAYER_TEST_KEY);
  });

  /* ================= Gate: registration required =================
     Playing requires a name registered on this device: while none
     is saved, tapping Daily or Practice pops up Register instead
     of entering the mode, and the tapped mode waits as the
     pending destination until a name is saved (cancel drops it).
     The gate is Sudoku.RegistrationGate in app.js; the cards'
     click handlers and nav.js both go through it. These tests
     branch on this device's real registration state, like the
     rules they pin: a registered device takes the first test, an
     unregistered one the rest. */
  function gate() { return Sudoku.RegistrationGate; }
  function registerOverlayEl() { return document.getElementById("register-overlay"); }
  function menuCard(href) {
    return document.querySelector('.menu-card[href="' + href + '"]');
  }
  function cancelPopup() {
    const cancel = document.getElementById("register-cancel");
    if (cancel) cancel.click();
  }
  test("Gate", "the gate exists and its verdict matches the registry", function () {
    assertTrue(!!gate(), "Sudoku.RegistrationGate is exposed by app.js");
    assertEqual(typeof gate().requireRegistration, "function", "the gate can be asked");
    assertEqual(gate().isRegistered(), Sudoku.Player.list().length > 0,
      "isRegistered is true exactly when a name is registered on this device");
  });
  test("Gate", "a registered player is never blocked and no popup opens", function () {
    if (!gate().isRegistered()) return; /* the unregistered branch is pinned by the tests below */
    assertFalse(gate().requireRegistration({ type: "calendar" }), "Daily is not blocked");
    assertFalse(gate().requireRegistration({ type: "practice" }), "Practice is not blocked");
    const overlay = registerOverlayEl();
    if (overlay) assertFalse(overlay.classList.contains("show"), "the register popup stayed closed");
    assertEqual(gate().pendingDestination(), null, "no destination is left waiting");
  });
  test("Gate", "an unregistered tap on Daily opens Register instead of today's game or the calendar", function () {
    if (gate().isRegistered()) return; /* registered devices take the branch above */
    const card = menuCard("#/calendar");
    const overlay = registerOverlayEl();
    if (!card || !overlay) return;
    /* Where this tap WOULD have gone: today's game while today
       is unfinished, the calendar once today is finished — the
       gate must hold exactly that destination behind the popup,
       so saving a name lands the player where the tap aimed. */
    const expected = Sudoku.DailyEntry.destination();
    card.click();
    assertTrue(overlay.classList.contains("show"), "the register popup opened");
    assertTrue(window.location.hash !== "#/calendar", "the tap did not navigate to the calendar");
    assertTrue(window.location.hash !== "#/game", "the tap did not navigate to the game");
    const pending = gate().pendingDestination();
    assertTrue(!!pending && pending.type === expected.type,
      "Daily waits as the pending destination (today's game or the calendar, per today's state)");
    if (expected.type === "daily") {
      assertEqual(pending.key, expected.key, "the waiting destination is today's date");
      assertEqual(pending.key, Sudoku.Daily.todayKey(), "and that date is today");
    }
    cancelPopup();
    assertFalse(overlay.classList.contains("show"), "cancel closes the popup");
    assertEqual(gate().pendingDestination(), null, "cancel drops the waiting destination");
  });
  test("Gate", "an unregistered tap on Practice opens Register instead of the game", function () {
    if (gate().isRegistered()) return;
    const card = menuCard("#/game");
    const overlay = registerOverlayEl();
    if (!card || !overlay) return;
    card.click();
    assertTrue(overlay.classList.contains("show"), "the register popup opened");
    assertTrue(window.location.hash !== "#/game", "the tap did not navigate to the game");
    const pending = gate().pendingDestination();
    assertTrue(!!pending && pending.type === "practice", "Practice waits as the pending destination");
    cancelPopup();
    assertFalse(overlay.classList.contains("show"), "cancel closes the popup");
    assertEqual(gate().pendingDestination(), null, "cancel drops the waiting destination");
  });
  test("Gate", "an empty name cannot pass the gate: the popup stays open on the error", function () {
    if (gate().isRegistered()) return;
    const card = menuCard("#/game");
    const overlay = registerOverlayEl();
    const form = document.getElementById("register-form");
    const input = document.getElementById("player-name-input");
    const error = document.getElementById("register-error");
    if (!card || !overlay || !form || !input || !error) return;
    card.click();
    assertTrue(overlay.classList.contains("show"), "the register popup opened");
    input.value = "";
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true }));
    assertTrue(overlay.classList.contains("show"), "the popup stays open — no name, no game");
    assertFalse(error.classList.contains("hidden"), "the empty-name error shows inside the popup");
    assertEqual(error.textContent, Sudoku.I18n.t("registerEmpty"), "the error is the empty-name message");
    const pending = gate().pendingDestination();
    assertTrue(!!pending && pending.type === "practice", "the destination still waits behind the popup");
    cancelPopup();
  });
  test("Gate", "the gate call behind a Daily date tap blocks and holds the date", function () {
    if (gate().isRegistered()) return;
    /* Sudoku.playDaily and nav.js enter a mode through exactly
       this call; the test drives the call itself rather than
       playDaily, whose trip back to the menu would navigate the
       page mid-run. */
    const overlay = registerOverlayEl();
    if (!overlay) return;
    assertTrue(gate().requireRegistration({ type: "daily", key: "2026-11-28" }),
      "the gate blocked the entry");
    assertTrue(overlay.classList.contains("show"), "the register popup opened");
    const pending = gate().pendingDestination();
    assertTrue(!!pending && pending.type === "daily" && pending.key === "2026-11-28",
      "the tapped date waits as the pending destination");
    cancelPopup();
    assertEqual(gate().pendingDestination(), null, "cancel drops the waiting date");
  });

  /* ================= Daily.entry: where the Daily card goes =====
     Tapping Daily on the landing page deals today's game directly
     while today is not finished yet, and opens the calendar only
     once today IS finished (the earlier unfinished days live
     there). The decision is Sudoku.DailyEntry.destination in
     app.js. HARD RULE, same as the Daily suites above: these
     tests never mark a real date done, so they cannot pin both
     branches with a fixed finished set — instead each expectation
     is derived from the device's real finished set (isPlayable on
     today's key), exactly the judgement the helper itself makes,
     so the test is correct on a fresh device (today unfinished →
     today's game) and on one where today was already won (today
     finished → calendar). The registered-card click itself is
     NOT exercised here: it would navigate the page mid-run, the
     same reason the gate suite drives requireRegistration
     directly for Daily dates. */
  test("Daily.entry", "the Daily entry helper is exposed and frozen", function () {
    assertTrue(!!Sudoku.DailyEntry, "Sudoku.DailyEntry is exposed by app.js");
    assertEqual(typeof Sudoku.DailyEntry.destination, "function", "the helper can be asked");
    assertTrue(Object.isFrozen(Sudoku.DailyEntry), "the exposed helper cannot be rewritten");
  });
  test("Daily.entry", "the destination is today's game exactly when today is playable", function () {
    const destination = Sudoku.DailyEntry.destination();
    if (Sudoku.Daily.isPlayable(Sudoku.Daily.todayKey())) {
      assertEqual(destination.type, "daily", "today is unfinished, so Daily goes straight to a game");
      assertEqual(destination.key, Sudoku.Daily.todayKey(), "and that game is today's");
    } else {
      assertEqual(destination.type, "calendar", "today is finished, so Daily opens the calendar");
      assertEqual(destination.key, undefined, "the calendar destination names no date");
    }
  });
  test("Daily.entry", "a daily destination always names today — never another date", function () {
    const destination = Sudoku.DailyEntry.destination();
    if (destination.type !== "daily") return; /* today finished: the branch above pins the calendar form */
    assertEqual(destination.key, Sudoku.Daily.todayKey());
    assertFalse(Sudoku.Daily.isDone(destination.key), "a finished today is never dealt again");
    assertFalse(Sudoku.Daily.isFutureKey(destination.key), "today is never a future date");
    assertTrue(Sudoku.Daily.isPlayable(destination.key), "the named date can actually be played");
  });
  test("Daily.entry", "a calendar destination appears exactly when today is done", function () {
    const destination = Sudoku.DailyEntry.destination();
    /* Today is a real, non-future date by construction, so
       isPlayable(today) fails in exactly one way: today is done.
       The two forms below are therefore the same fact stated from
       both sides, and the destination must agree with both. */
    assertEqual(destination.type === "calendar", Sudoku.Daily.isDone(Sudoku.Daily.todayKey()),
      "calendar if and only if today is finished");
    assertEqual(destination.type === "daily", !Sudoku.Daily.isDone(Sudoku.Daily.todayKey()),
      "today's game if and only if today is not finished");
  });
  test("Daily.entry", "each call returns a fresh object — mutating one cannot poison the next tap", function () {
    const first = Sudoku.DailyEntry.destination();
    const firstType = first.type, firstKey = first.key;
    first.type = "bogus";
    first.key = "not-a-date";
    const second = Sudoku.DailyEntry.destination();
    assertTrue(second !== first, "a new object is returned per call");
    assertEqual(second.type, firstType, "the next destination is unaffected by the mutation");
    assertEqual(second.key, firstKey);
  });
  test("Daily.entry", "repeated calls agree while today's state does not change", function () {
    const a = Sudoku.DailyEntry.destination();
    const b = Sudoku.DailyEntry.destination();
    assertDeepEqual(b, a, "two Daily taps in the same state aim at the same place");
  });

  /* ================= Calendar =================
     The bold-date predicate (the real one the renderer uses) and
     the one-highlight landing rules: a plain opening suggests the
     next date to play, a Continue target outranks it, and a
     chosen date is kept until cleared. */
  test("Calendar", "isPastOrTodayOn: today and earlier are emphasized, future dates are not", function () {
    const reference = new Date(2026, 10, 28); /* Nov 28, 2026 */
    assertTrue(Sudoku.Calendar.isPastOrTodayOn(new Date(2026, 10, 28), reference), "the day itself counts");
    assertTrue(Sudoku.Calendar.isPastOrTodayOn(new Date(2026, 10, 27), reference), "yesterday counts");
    assertTrue(Sudoku.Calendar.isPastOrTodayOn(new Date(2025, 0, 1), reference), "last year counts");
    assertFalse(Sudoku.Calendar.isPastOrTodayOn(new Date(2026, 10, 29), reference), "tomorrow does not");
    assertFalse(Sudoku.Calendar.isPastOrTodayOn(new Date(2027, 0, 1), reference), "next year does not");
  });
  test("Calendar", "isToday agrees with the real clock", function () {
    assertTrue(Sudoku.Calendar.isToday(new Date()));
    assertFalse(Sudoku.Calendar.isToday(new Date(Date.now() - 86400000)), "yesterday is not today");
    assertFalse(Sudoku.Calendar.isToday(new Date(Date.now() + 86400000)), "tomorrow is not today");
  });
  test("Calendar", "a plain opening suggests exactly the next date to play", function () {
    Sudoku.CalendarView.setChosen(null);
    Sudoku.CalendarView.showCalendar();
    const expected = Sudoku.Daily.nextDateToPlay();
    if (expected) {
      assertEqual(Sudoku.Calendar.suggestedKey(), expected,
        "the suggested date is Daily.nextDateToPlay — one date, never two");
    } else {
      assertEqual(Sudoku.Calendar.suggestedKey(), null, "nothing left to suggest, nothing suggested");
    }
  });
  test("Calendar", "a Continue target outranks the plain suggestion and is consumed by the opening", function () {
    const target = dayKeyOffset(-5);
    Sudoku.CalendarView.setTarget(target);
    Sudoku.CalendarView.showCalendar();
    assertEqual(Sudoku.Calendar.suggestedKey(), target, "the calendar landed on the Continue target");
    Sudoku.CalendarView.showCalendar();
    const expected = Sudoku.Daily.nextDateToPlay();
    if (expected) assertEqual(Sudoku.Calendar.suggestedKey(), expected,
      "the target was consumed: the next opening is a plain one again");
  });
  test("Calendar", "a target that is not a real date is ignored", function () {
    Sudoku.CalendarView.setTarget("not-a-date");
    Sudoku.CalendarView.showCalendar();
    assertTrue(Sudoku.Calendar.suggestedKey() !== "not-a-date");
  });
  test("Calendar", "a chosen date is kept across openings until cleared", function () {
    const key = dayKeyOffset(-3);
    Sudoku.CalendarView.setChosen(key);
    assertEqual(Sudoku.Calendar.chosenKey(), key);
    Sudoku.CalendarView.showCalendar();
    assertEqual(Sudoku.Calendar.chosenKey(), key, "reopening the calendar keeps the player's place");
    Sudoku.CalendarView.setChosen("not-a-date");
    assertEqual(Sudoku.Calendar.chosenKey(), key, "an invalid key cannot replace the choice");
    Sudoku.CalendarView.setChosen(null);
    assertEqual(Sudoku.Calendar.chosenKey(), null, "null clears the choice");
  });

  /* ================= Difficulty memory =================
     Daily and Practice each remember their own last difficulty
     (Sudoku.DifficultyMemory in app.js). HARD RULE for this
     suite: the device's real choices are recorded first and
     restored at the end of every test — through save(), which
     restores the live choice as well as the stored one — with
     the restore asserted, so a test never leaves the player's
     modes at a difficulty they did not choose. Tests that only
     read storage (read() re-reads localStorage on every call;
     choice() is the live in-memory copy) restore the raw stored
     values exactly instead. The runner also preserves the same
     keys around the whole run as a second net. */
  const DIFF_KEYS = [Config.STORAGE_DAILY_DIFFICULTY_KEY, Config.STORAGE_PRACTICE_DIFFICULTY_KEY,
                     Config.STORAGE_DIFFICULTY_KEY];
  function restoreDifficultyChoices(saved) {
    Sudoku.DifficultyMemory.save("daily", saved.daily);
    Sudoku.DifficultyMemory.save("practice", saved.practice);
  }
  function assertChoicesRestored(saved) {
    const now = Sudoku.DifficultyMemory.read();
    assertEqual(now.daily, saved.daily, "the daily choice was restored");
    assertEqual(now.practice, saved.practice, "the practice choice was restored");
    assertEqual(Sudoku.DifficultyMemory.choice("daily"), saved.daily, "the live daily choice was restored");
    assertEqual(Sudoku.DifficultyMemory.choice("practice"), saved.practice, "the live practice choice was restored");
  }
  function withRawDifficultyStorage(fn) {
    const saved = {};
    DIFF_KEYS.forEach(function (k) { saved[k] = localStorage.getItem(k); });
    try { fn(); } finally {
      DIFF_KEYS.forEach(function (k) {
        if (saved[k] === null) localStorage.removeItem(k);
        else localStorage.setItem(k, saved[k]);
      });
    }
  }
  test("Difficulty memory", "saving the daily difficulty is remembered for Daily alone", function () {
    const before = Sudoku.DifficultyMemory.read();
    try {
      Sudoku.DifficultyMemory.save("daily", "hard");
      assertEqual(Sudoku.DifficultyMemory.choice("daily"), "hard", "the live daily choice is hard");
      assertEqual(Sudoku.DifficultyMemory.read().daily, "hard", "a fresh read sees the saved daily choice");
      assertEqual(Sudoku.DifficultyMemory.read().practice, before.practice,
        "the practice choice was left alone");
    } finally { restoreDifficultyChoices(before); }
    assertChoicesRestored(before);
  });
  test("Difficulty memory", "saving the practice difficulty is remembered for Practice alone", function () {
    const before = Sudoku.DifficultyMemory.read();
    try {
      Sudoku.DifficultyMemory.save("practice", "expert");
      assertEqual(Sudoku.DifficultyMemory.choice("practice"), "expert", "the live practice choice is expert");
      assertEqual(Sudoku.DifficultyMemory.read().practice, "expert", "a fresh read sees the saved practice choice");
      assertEqual(Sudoku.DifficultyMemory.read().daily, before.daily, "the daily choice was left alone");
    } finally { restoreDifficultyChoices(before); }
    assertChoicesRestored(before);
  });
  test("Difficulty memory", "a bogus difficulty is ignored and the choice is unchanged", function () {
    const before = Sudoku.DifficultyMemory.read();
    try {
      Sudoku.DifficultyMemory.save("daily", "bogus");
      assertEqual(Sudoku.DifficultyMemory.choice("daily"), before.daily, "the daily choice did not move");
      assertEqual(Sudoku.DifficultyMemory.read().daily, before.daily, "nothing bogus was persisted");
      Sudoku.DifficultyMemory.save("practice", "");
      assertEqual(Sudoku.DifficultyMemory.choice("practice"), before.practice, "the practice choice did not move");
    } finally { restoreDifficultyChoices(before); }
    assertChoicesRestored(before);
  });
  test("Difficulty memory", "with the storage keys removed, both modes fall back to the configured defaults", function () {
    withRawDifficultyStorage(function () {
      DIFF_KEYS.forEach(function (k) { localStorage.removeItem(k); });
      const fresh = Sudoku.DifficultyMemory.read();
      assertEqual(fresh.daily, "medium", "the daily default is medium");
      assertEqual(fresh.practice, "easy", "the practice default is easy");
      assertEqual(fresh.daily, Config.DEFAULT_DAILY_DIFFICULTY, "the daily default is the configured one");
      assertEqual(fresh.practice, Config.DEFAULT_DIFFICULTY, "the practice default is the configured one");
    });
  });
  test("Difficulty memory", "a tampered stored value falls back to the mode's default", function () {
    withRawDifficultyStorage(function () {
      localStorage.setItem(Config.STORAGE_DAILY_DIFFICULTY_KEY, "bogus");
      localStorage.setItem(Config.STORAGE_PRACTICE_DIFFICULTY_KEY, "impossible");
      localStorage.removeItem(Config.STORAGE_DIFFICULTY_KEY);
      const choices = Sudoku.DifficultyMemory.read();
      assertEqual(choices.daily, "medium", "hostile stored data degrades to the default, never into generation");
      assertEqual(choices.practice, "easy");
    });
  });
  test("Difficulty memory", "the legacy single key is the practice fallback, and the per-mode key wins over it", function () {
    withRawDifficultyStorage(function () {
      localStorage.removeItem(Config.STORAGE_PRACTICE_DIFFICULTY_KEY);
      localStorage.setItem(Config.STORAGE_DIFFICULTY_KEY, "hard");
      assertEqual(Sudoku.DifficultyMemory.read().practice, "hard",
        "an upgrading player keeps the difficulty they last played at");
      localStorage.setItem(Config.STORAGE_PRACTICE_DIFFICULTY_KEY, "easy");
      assertEqual(Sudoku.DifficultyMemory.read().practice, "easy",
        "once the per-mode key exists it is the practice memory");
    });
  });

  /* ================= Nav ================= */
  test("Nav", "the route table maps the four views and falls back to the menu", function () {
    assertEqual(Sudoku.Nav.routeForHash(""), "main");
    assertEqual(Sudoku.Nav.routeForHash("#"), "main");
    assertEqual(Sudoku.Nav.routeForHash("#/"), "main");
    assertEqual(Sudoku.Nav.routeForHash("#/game"), "game");
    assertEqual(Sudoku.Nav.routeForHash("#/calendar"), "calendar");
    assertEqual(Sudoku.Nav.routeForHash("#/tests"), "tests", "the suite lives behind its own route");
    assertEqual(Sudoku.Nav.routeForHash("#/bogus"), "main", "an unknown hash names no view outside the table");
    assertEqual(Sudoku.Nav.routeForHash("#/game/extra"), "main");
    assertEqual(Sudoku.Nav.routeForHash(null), "main");
    assertEqual(Sudoku.Nav.routeForHash(undefined), "main");
  });

  /* ================= I18n: table parity =================
     A string added to one language only would silently fall back
     to the key name on the other language's screens — with the
     landing page, register popup and calendar now drawing from
     the same tables, parity is worth pinning outright. */
  test("I18n", "the English and Chinese tables carry exactly the same keys", function () {
    const tables = Sudoku.I18n.tables;
    assertTrue(!!tables && !!tables.en && !!tables.zh, "both language tables are exposed");
    Object.keys(tables.en).forEach(function (key) {
      assertTrue(Object.prototype.hasOwnProperty.call(tables.zh, key), "key " + key + " exists in Chinese");
    });
    Object.keys(tables.zh).forEach(function (key) {
      assertTrue(Object.prototype.hasOwnProperty.call(tables.en, key), "key " + key + " exists in English");
    });
    assertEqual(Object.keys(tables.en).length, Object.keys(tables.zh).length, "the tables have the same size");
  });
  test("I18n", "each key has the same kind of value in both languages", function () {
    const tables = Sudoku.I18n.tables;
    Object.keys(tables.en).forEach(function (key) {
      const enValue = tables.en[key], zhValue = tables.zh[key];
      assertEqual(typeof zhValue, typeof enValue, "key " + key + " has the same type in both languages");
      if (typeof enValue === "string") {
        assertTrue(zhValue.length > 0, "key " + key + " is a non-empty string in Chinese too");
      }
      if (Array.isArray(enValue)) {
        assertTrue(Array.isArray(zhValue) && zhValue.length === enValue.length,
          "key " + key + " is an array of the same length in Chinese");
      }
    });
    assertEqual(tables.en.calWeekdays.length, 7, "the English weekday table has seven entries");
    assertEqual(tables.zh.calWeekdays.length, 7, "the Chinese weekday table has seven entries");
    assertTrue(tables.en.calPlayDaily("Some day").indexOf("Some day") >= 0,
      "the English daily aria-label names the date");
    assertTrue(tables.zh.calPlayDaily("Some day").indexOf("Some day") >= 0,
      "the Chinese daily aria-label names the date");
  });
  test("I18n", "the landing, register and calendar strings exist in both languages", function () {
    const tables = Sudoku.I18n.tables;
    assertEqual(tables.en.title, "Sudoku");
    assertEqual(tables.zh.title, "数独");
    ["menuDaily", "menuPractice", "register", "registerTaken", "continueBtn",
     "calBackToMenu", "calBackToCalendar"].forEach(function (key) {
      assertTrue(typeof tables.en[key] === "string" && tables.en[key].length > 0, key + " in English");
      assertTrue(typeof tables.zh[key] === "string" && tables.zh[key].length > 0, key + " in Chinese");
    });
  });

  /* ---------------- runner + page wiring ----------------
     runAll preserves the player's real settings: several actions
     under test persist difficulty/language (and the difficulty-
     memory tests write the real per-mode keys) as a side effect,
     so every real key is read first and written back afterwards. */
  const PRESERVED_KEYS = [
    Config.STORAGE_LANG_KEY, Config.STORAGE_DIFFICULTY_KEY,
    Config.STORAGE_DAILY_DIFFICULTY_KEY, Config.STORAGE_PRACTICE_DIFFICULTY_KEY,
    Config.STORAGE_DAILY_KEY, Config.STORAGE_PLAYER_KEY
  ];
  function runAll() {
    const saved = {};
    PRESERVED_KEYS.forEach(function (k) {
      try { saved[k] = localStorage.getItem(k); } catch (e) { saved[k] = null; }
    });
    const results = [];
    registry.forEach(function (t) {
      try { t.fn(); results.push({ suite: t.suite, name: t.name, ok: true, error: "" }); }
      catch (e) { results.push({ suite: t.suite, name: t.name, ok: false, error: String(e && e.message || e) }); }
    });
    try { localStorage.removeItem(TEST_KEY); } catch (e) { /* ignore */ }
    try {
      PRESERVED_KEYS.forEach(function (k) {
        if (saved[k] === null) localStorage.removeItem(k);
        else localStorage.setItem(k, saved[k]);
      });
    } catch (e) { /* private mode: nothing was persisted anyway */ }
    const passed = results.filter(function (r) { return r.ok; }).length;
    return { total: results.length, passed: passed, failed: results.length - passed, results: results };
  }

  /* Rendered with DOM methods and textContent only — test names are
     our own strings, but the suite follows the same no-innerHTML
     rule as the rest of the game. */
  function renderReport(report) {
    const summaryEl = document.getElementById("tests-summary");
    const listEl = document.getElementById("tests-results");
    if (!summaryEl || !listEl) return;
    summaryEl.textContent = report.passed + " / " + report.total + " passed" +
      (report.failed ? " · " + report.failed + " FAILED" : " · all green");
    summaryEl.classList.toggle("tests-bad", report.failed > 0);
    summaryEl.classList.toggle("tests-good", report.failed === 0);
    listEl.replaceChildren();
    let lastSuite = "";
    report.results.forEach(function (r) {
      if (r.suite !== lastSuite) {
        lastSuite = r.suite;
        const head = document.createElement("div");
        head.className = "tests-suite";
        head.textContent = r.suite;
        listEl.appendChild(head);
      }
      const row = document.createElement("div");
      row.className = "tests-row" + (r.ok ? "" : " tests-row-bad");
      const mark = document.createElement("span");
      mark.className = "tests-mark";
      mark.textContent = r.ok ? "✓" : "✗";
      row.appendChild(mark);
      const label = document.createElement("span");
      label.textContent = r.name + (r.ok ? "" : " — " + r.error);
      row.appendChild(label);
      listEl.appendChild(row);
    });
  }

  function runAndRender() {
    const summaryEl = document.getElementById("tests-summary");
    if (summaryEl) summaryEl.textContent = "Running…";
    /* Deferred so the "Running…" paint lands before the (sometimes
       multi-second) generation-heavy tests block the main thread. */
    setTimeout(function () { renderReport(runAll()); }, 30);
  }

  /* The suite runs once per page load, the first time the #/tests
     view is shown; after that the Run button re-runs it on demand.
     A plain page load on the menu, calendar or game never runs it:
     players should never see test cases. */
  let hasRun = false;
  function runOnFirstShow() {
    if (hasRun) return;
    hasRun = true;
    runAndRender();
  }

  Sudoku.Tests = Object.freeze({
    count: registry.length,
    all: registry,
    runAll: runAll,
    runAndRender: runAndRender,
    runOnFirstShow: runOnFirstShow
  });

  const runBtn = document.getElementById("btn-run-tests");
  if (runBtn) runBtn.addEventListener("click", runAndRender);
  /* A page opened straight at #/tests: nav.js routed there before
     this file loaded, so its show hook could not call
     runOnFirstShow — check the current view here and run now. */
  if (Sudoku.Nav && Sudoku.Nav.currentView() === "tests") runOnFirstShow();
})();
