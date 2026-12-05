# Sudoku

A 9×9 Sudoku game: four difficulties (Easy, Medium, Hard, Expert), a Daily
puzzle (one board per day, same board all day on the same site), Practice
puzzles, a player register (name kept on this device only — no name, no play),
timer, notes, undo, hints (3), a Solve peek, drag/tap/keyboard input, and
English/中文. The generator re-verifies every puzzle and only deals boards
with exactly one solution.

Live site: https://jeffxiao.github.io/sudoku/

Layout: `index.html` is structure only; styles live in `css/game.css`,
icons in `assets/icons/sprite.svg`, logic in classic scripts under `js/`
loaded in dependency order (the Muse artifact runtime refuses local ES-module
scripts, so the split-by-concern modules are plain scripts on the
`window.Sudoku` namespace, not ES modules).

## Run locally

No build step, no `npm install`, no dependencies to fetch: the game is plain
static files. The only runtime fetch is the Baloo 2 font from Google Fonts;
offline the game still works and falls back to a system font.

```sh
cd sudoku
python3 -m http.server 8000
```

Then open http://localhost:8000/ in a browser.

Serve it over HTTP — do not just double-click `index.html`. Opened with
`file://`, Chrome treats every `file:` URL as its own origin and blocks the
icon sprite (`assets/icons/sprite.svg`, referenced with `<use>`), so every
button loses its icon. Served over HTTP the icons load normally. Any static
server works in place of `python3 -m http.server` (for example
`npx serve .`), as long as it serves this folder over HTTP.

### Run the unit tests

The logic suite (`js/tests.js`, 192 tests) lives behind its own route and
never runs on a normal page load, so players never see test cases. To run it:

1. Serve the game as above.
2. Open http://localhost:8000/#/tests — the suite runs automatically the
   first time that view opens; the summary at the top shows the result
   (verified 2026-12-05: `192 / 192 passed · all green`).
3. Click **Run all tests** to re-run it on demand.

What the suite covers: the solver, the one-solution generator (every
difficulty, seeded and unseeded), the seeded Daily deals and the Daily entry
rule, the player register and its gate, the calendar rules, storage
validation, translations, and game state. UI and CSS have no unit tests —
they are checked by playing the served build instead.

The suite is safe to run on a device with real progress: state tests build
their own game instances, and the runner saves and restores every
localStorage key it could disturb (language, per-mode difficulties, the
Daily done-set, the player registry). Two hard rules protect real data:
Daily tests never mark a real date done, and Player tests run on a scratch
registry key, never the real one.

## Debug

### Debugging the logic in the browser console

Open the served game (or the `#/tests` page) and use the `Sudoku`
namespace in DevTools → Console. Everything below was verified against
the served build:

```js
Sudoku.Tests.count;            // 192 — how many tests are registered
Sudoku.Tests.runAll();         // runs the whole suite, returns { total, passed, failed, results }
Sudoku.Solver.canPlace(grid, 0, 0, 5);   // true/false — is 5 legal at row 0, column 0?
Sudoku.Puzzle.generate('easy');           // { solution, puzzle } — a fresh Easy board
Sudoku.Daily.keyForDate(new Date(2026, 11, 5));  // "2026-12-05"
Sudoku.Config.GIVENS;          // { easy: 40, medium: 32, hard: 28, expert: 24 } — minimum givens per level
```

Notes:

- The live game instance itself is a closure-local variable in `js/app.js`,
  not a global — you cannot reach the game on screen from the console.
  Probe the logic through the namespaces above, or build a scratch game
  with `Sudoku.createGame({ audio: ..., initialDifficulty: 'easy' })`
  and drive it through its explicit actions (place, undo, hint, reset)
  the way the tests do — the tests pass a silent mock audio engine, and
  the Daily wiring (`dailySeedForKey`, `onDailyWin`) is optional.
- `Sudoku.Puzzle.generate(difficulty, seed)` deals the puzzle for a numeric
  seed — that is how a Daily date replays the identical board.
- A failing test shows its error inline: open `#/tests`, read the red row
  (suite name, test name, and the thrown message), then re-run with
  **Run all tests** after a fix. There is no single-test runner — the suite
  always runs whole.

### Debugging in Chrome DevTools

1. Serve the game (`python3 -m http.server 8000`) and open
   http://localhost:8000/ in Chrome.
2. Open DevTools with `F12` (Windows/Linux) or `Cmd+Option+I` (Mac).
3. **Sources** — the files are plain scripts with no build step, so there
   is nothing to map: under `localhost:8000` open `js/` and click a line
   number in e.g. `state.js` (game actions), `puzzle.js` (generation),
   `solver.js`, `daily.js`, or `app.js` (wiring and the register gate) to
   set a breakpoint, then reload the page or play to hit it. While paused,
   hover a variable to inspect it, or type expressions in the Console —
   the paused scope is the module's own scope.
4. **Console** — besides the `Sudoku.*` calls above, watch for errors
   while playing: a failed Google Fonts fetch (`ERR_TUNNEL_CONNECTION_FAILED`
   or similar) just means the sandbox is offline and is harmless — the
   game falls back to a system font.
5. **Elements** — the board is `#board`; cells carry their state in CSS
   classes, so selecting a cell shows whether it is a given, a note, an
   error, or part of a latched-complete row/column/box.
6. **Application → Local Storage** — the persisted keys are
   `sudoku-lang`, `sudoku-difficulty`, `sudoku-difficulty-daily`,
   `sudoku-difficulty-practice`, `sudoku-daily-done`, and
   `sudoku-player`. Values coming back from storage are validated at the
   boundary (an unknown difficulty or a tampered done-set falls back
   instead of breaking the game), so a weird value there is the first
   thing to check when a setting "doesn't stick". Clearing site data
   resets everything, including the register.
7. **Network** — check that `css/game.css`, `js/*.js`, and
   `assets/icons/sprite.svg` all return 200. A missing sprite is the
   usual cause of blank icon buttons.

Common gotchas:

- **Stale page after an edit:** hard-refresh (`Cmd+Shift+R` / `Ctrl+Shift+R`)
  or open DevTools → Network → "Disable cache" while it is open. The same
  applies to the live GitHub Pages site — a deploy takes a minute or two,
  and the served file is the truth, not a cached copy.
- **Tests look "not run":** the suite only runs when the `#/tests` view
  opens. A plain load of the menu, calendar, or game never runs it.
- **Daily shows the wrong board:** Daily deals are seeded by date + site,
  so the same date deals the same board on the same site and a different
  board on another site. Check `Sudoku.Daily.keyForDate(new Date())` in
  the console to see which date the game thinks it is.
