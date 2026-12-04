"use strict";
/* =====================================================================
   calendar.js — the Daily calendar view.

   It opens on the current month; the left arrow at the top left
   steps to the previous month (and keeps stepping back), and the
   right arrow at the top right steps to the next month (and keeps
   stepping forward, past the current month into future months).

   Every date in the month on show is a Daily entry: tapping one —
   today or any earlier unfinished day — opens the game with that
   date's puzzle: the board the date's seed fixes for this site
   (see daily.js). A date the player has already finished is
   disabled and gray, and so is every future date, whose puzzle
   has not arrived yet. Finished dates come from Sudoku.Daily,
   which keeps them across visits. Today and every earlier date
   render emphasized (weight 500 — this game loads Baloo 2 in 400
   and 500 only); future dates keep the regular weight.

   The month on show is usually the current one, but an opening
   points the player at the one date to play next whenever there
   is one to point at: today itself while today is not finished
   yet, and only once today is finished the nearest earlier
   unfinished day (Daily.nextDateToPlay) — never two highlighted
   dates at once. After a Daily round is completed, its Continue
   button names the previous unpracticed date (setTarget, fed by
   Daily.previousUnfinishedKey in app.js); a plain opening — the
   menu's Daily card once today is finished (an unfinished today
   deals its game directly instead, see app.js), a Daily game's
   back arrow, or a direct #/calendar route — finds the next date
   to play on its own. Either way the opening lands on that
   date's month with its cell highlighted, ready for the player's
   next tap.

   The date the player chooses — by tapping a day cell — is kept
   for the whole visit: its cell stays highlighted ("chosen")
   whenever its month is on show. Stepping with the month buttons
   never drops it, and reopening the calendar lands back on the
   chosen date's month with the date highlighted, instead of
   losing the player's place and resetting to the current month.

   Rendering is one entry point (renderCalendar) that rebuilds
   the day grid from the state this module owns: the month on
   show plus the Daily module's finished set. All styles live in
   assets/css/game.css (.cal-* classes) — unlike the crossword
   game, nothing here injects a stylesheet.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Daily = Sudoku.Daily;
  const I18n = Sudoku.I18n;

  const DAYS_IN_WEEK = 7;

  /* Every visible string on the calendar follows the chosen
     language, through the same i18n table the rest of the game
     uses: the month title and long dates are formatted with the
     language's locale, and the weekday header, the month-step
     buttons and the day cells' labels are translated strings. */
  function locale() { return I18n.htmlLang(); }
  function longDate(date) {
    return date.toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }

  let today = new Date();
  let viewYear = today.getFullYear();
  let viewMonth = today.getMonth(); /* 0-based */

  /* The date Continue points at: app.js names it through
     setTarget just before routing here, it waits in
     pendingTargetKey, and the next showCalendar consumes it —
     landing on that date's month and marking its cell with the
     "suggested" class (suggestedKey) so the player can tap it
     next. A plain opening (the menu's Daily card once today is
     finished, a back arrow, or a direct route) names no target:
     showCalendar then finds the next date to play itself
     — today, or the previous unpracticed date once today is
     finished — by the landing order in showCalendar below. */
  let suggestedKey = null;
  let pendingTargetKey = null;

  /* The date the player chose by tapping a day cell. It is kept
     in this closure for the whole visit and highlighted on every
     render of its month: stepping to the previous or next month
     and back keeps it, and so does leaving the calendar and
     reopening it (showCalendar lands on its month). Only choosing
     another date replaces it. */
  let chosenKey = null;
  function chooseDate(key) {
    if (!Daily.dateForKey(key)) return;
    chosenKey = key;
  }

  /* Stepping months only moves the month on show: the chosen date
     (and any Continue suggestion) is kept, so stepping back to its
     month renders it highlighted again. */
  function stepMonth(delta) {
    let next = new Date(viewYear, viewMonth + delta, 1);
    viewYear = next.getFullYear();
    viewMonth = next.getMonth();
    renderCalendar();
  }

  function isToday(date) {
    return date.getFullYear() === today.getFullYear() &&
           date.getMonth() === today.getMonth() &&
           date.getDate() === today.getDate();
  }
  /* Today and every earlier date render emphasized (the "past"
     class); future dates keep the regular weight. The pure form
     takes the reference day explicitly so unit tests can pin
     "today" to a fixed date; isPastOrToday is that same rule
     judged against the calendar's own today. */
  function isPastOrTodayOn(date, reference) {
    let startOfReference = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
    let startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    return startOfDate <= startOfReference;
  }
  function isPastOrToday(date) {
    return isPastOrTodayOn(date, today);
  }

  /* One grid cell for one playable date: a button carrying its
     date key for the delegated click handler. */
  function makeDayCell(date, key) {
    let cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cal-day playable";
    cell.setAttribute("role", "gridcell");
    cell.dataset.date = key;
    if (key === suggestedKey) cell.classList.add("suggested");
    if (key === chosenKey) cell.classList.add("chosen");
    if (isPastOrToday(date)) cell.classList.add("past");
    if (isToday(date)) {
      cell.classList.add("today");
      cell.setAttribute("aria-current", "date");
    }
    let playLabel = I18n.t("calPlayDaily");
    cell.setAttribute("aria-label", typeof playLabel === "function" ? playLabel(longDate(date)) : longDate(date));
    cell.title = longDate(date);
    cell.textContent = String(date.getDate());
    return cell;
  }
  /* A finished or future date: a disabled, gray button. */
  function makeDisabledCell(date, key, done) {
    let cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cal-day " + (done ? "done" : "future");
    cell.setAttribute("role", "gridcell");
    cell.disabled = true;
    if (key) {
      cell.dataset.date = key;
      /* A finished date the player chose keeps its highlight too:
         the day stays chosen (and ringed) after it is completed. */
      if (key === chosenKey) cell.classList.add("chosen");
    }
    if (isPastOrToday(date)) cell.classList.add("past");
    if (isToday(date)) {
      /* A finished today keeps its filled background, so it reads
         as today under the gray — never framed, so it never
         competes with the date pointed at. */
      cell.classList.add("today");
      cell.setAttribute("aria-current", "date");
    }
    cell.setAttribute("aria-label",
      longDate(date) + (done ? I18n.t("calCompletedSuffix") : I18n.t("calFutureSuffix")));
    cell.textContent = String(date.getDate());
    return cell;
  }
  /* A spill-over day of a neighbouring month: plain dimmed text,
     never a Daily entry. */
  function makeOutsideCell(date) {
    let cell = document.createElement("span");
    cell.className = "cal-day outside";
    cell.setAttribute("role", "gridcell");
    if (isPastOrToday(date)) cell.classList.add("past");
    if (isToday(date)) {
      cell.classList.add("today");
      cell.setAttribute("aria-current", "date");
    }
    cell.textContent = String(date.getDate());
    return cell;
  }

  /* The calendar's static chrome — weekday header, month-step
     buttons and the back-to-menu link — is re-labelled on every
     render, so a language switch re-renders it in the new
     language without a reload. */
  function renderCalendarChrome() {
    let weekdays = I18n.t("calWeekdays");
    if (Array.isArray(weekdays)) {
      document.querySelectorAll(".cal-weekdays span").forEach(function (span, index) {
        if (weekdays[index]) span.textContent = weekdays[index];
      });
    }
    let prevButton = document.getElementById("cal-prev");
    if (prevButton) {
      prevButton.setAttribute("aria-label", I18n.t("calPrevMonth"));
      prevButton.title = I18n.t("calPrevMonth");
    }
    let nextButton = document.getElementById("cal-next");
    if (nextButton) {
      nextButton.setAttribute("aria-label", I18n.t("calNextMonth"));
      nextButton.title = I18n.t("calNextMonth");
    }
    let backLink = document.getElementById("cal-back");
    if (backLink) backLink.setAttribute("aria-label", I18n.t("calBackToMenu"));
  }

  function renderCalendar() {
    let title = document.getElementById("cal-title");
    let grid = document.getElementById("cal-grid");
    if (!title || !grid) return;

    renderCalendarChrome();

    let monthStart = new Date(viewYear, viewMonth, 1);
    title.textContent = monthStart.toLocaleDateString(locale(), { month: "long", year: "numeric" });
    grid.setAttribute("aria-label", title.textContent);

    /* The grid starts on the Sunday on or before the 1st, so the
       leading cells belong to the previous month and the trailing
       cells to the next one — a full set of week rows, no gaps. */
    let cursor = new Date(viewYear, viewMonth, 1 - monthStart.getDay());
    let daysInViewMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    let cellCount = Math.ceil((monthStart.getDay() + daysInViewMonth) / DAYS_IN_WEEK) * DAYS_IN_WEEK;

    grid.replaceChildren();
    for (let i = 0; i < cellCount; i++) {
      let date = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
      let inMonth = cursor.getMonth() === viewMonth;
      let key = Daily.keyForDate(date);
      let cell;
      if (!inMonth) cell = makeOutsideCell(date);
      else if (Daily.isDone(key)) cell = makeDisabledCell(date, key, true);
      else if (Daily.isFutureKey(key)) cell = makeDisabledCell(date, key, false);
      else cell = makeDayCell(date, key);
      grid.appendChild(cell);
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  /* Opening the calendar decides where it lands, in this order,
     and re-rendering picks up any date finished since the last
     visit:
     1. A target Continue named on the way here (setTarget): that
        date's month, the date highlighted ("suggested") for the
        player's next tap.
     2. A date the player chose that can still be played: its
        month, the date still highlighted ("chosen"), so stepping
        away with the month buttons (or leaving for a game) never
        loses the player's place — and a Daily loss keeps the
        tapped date for retry.
     3. Otherwise the calendar points at the next date to play on
        its own (Daily.nextDateToPlay): today itself while today
        is unfinished — the player plays today's puzzle first —
        and only once today is finished, the nearest earlier
        unfinished day before today. It lands on that date's month
        and highlights it the same "suggested" way. This is what a
        plain opening does (the menu's Daily card reaches the
        calendar only once today is finished — before that it
        deals today's game directly), so the next day to play is
        offered without the player hunting for it, and exactly one
        date is ever highlighted: never today and an earlier day
        at once.
     4. Failing all that — today finished and every earlier day
        finished too, or a chosen date that is finished with
        nothing left to suggest — the chosen date's month when
        there is one, else the current month, with nothing
        highlighted. */
  function showCalendar() {
    today = new Date();
    if (pendingTargetKey) {
      let target = Daily.dateForKey(pendingTargetKey);
      pendingTargetKey = null;
      if (target) {
        viewYear = target.getFullYear();
        viewMonth = target.getMonth();
        suggestedKey = Daily.keyForDate(target);
        renderCalendar();
        return;
      }
    }
    suggestedKey = null;
    let chosen = chosenKey ? Daily.dateForKey(chosenKey) : null;
    if (chosenKey && !chosen) chosenKey = null; /* the kept key no longer names a real date */
    if (chosen && Daily.isPlayable(chosenKey)) {
      viewYear = chosen.getFullYear();
      viewMonth = chosen.getMonth();
      renderCalendar();
      return;
    }
    let suggestion = Daily.nextDateToPlay();
    let suggested = suggestion ? Daily.dateForKey(suggestion) : null;
    if (suggested) {
      viewYear = suggested.getFullYear();
      viewMonth = suggested.getMonth();
      suggestedKey = suggestion;
      renderCalendar();
      return;
    }
    if (chosen) {
      viewYear = chosen.getFullYear();
      viewMonth = chosen.getMonth();
      renderCalendar();
      return;
    }
    viewYear = today.getFullYear();
    viewMonth = today.getMonth();
    renderCalendar();
  }

  /* Name the date the next calendar opening should land on — the
     previous unpracticed date a completed Daily round's Continue
     sends the player back to. Anything that is not a real date
     key is ignored. */
  function setTarget(key) {
    if (Daily.dateForKey(key)) pendingTargetKey = key;
  }

  /* Name the date the player chose, so it is kept and highlighted
     (see chooseDate above); passing null clears the choice, and
     anything that is not a real date key is ignored. */
  function setChosen(key) {
    if (key === null) { chosenKey = null; return; }
    chooseDate(key);
  }

  Sudoku.CalendarView = Object.freeze({
    showCalendar: showCalendar,
    setTarget: setTarget,
    setChosen: setChosen,
    /* A language switch re-renders the month already on show, in
       place — the view calls this from applyLanguage so the
       calendar follows the language like every other screen. */
    refresh: function () { renderCalendar(); }
  });

  /* The bold-date rule and the highlight state, exposed for the
     unit tests so they exercise the real predicates the renderer
     uses, not copies of them. */
  Sudoku.Calendar = Object.freeze({
    isPastOrTodayOn: isPastOrTodayOn,
    isPastOrToday: isPastOrToday,
    isToday: isToday,
    /* The date the current rendering highlights as the one to tap
       next (null when none), and the date the player chose, kept
       across month stepping and calendar openings (null when
       none): the tests pin both. */
    suggestedKey: function () { return suggestedKey; },
    chosenKey: function () { return chosenKey; }
  });

  let prevButton = document.getElementById("cal-prev");
  if (prevButton) prevButton.addEventListener("click", function () { stepMonth(-1); });
  let nextButton = document.getElementById("cal-next");
  if (nextButton) nextButton.addEventListener("click", function () { stepMonth(1); });

  /* One delegated listener for every day button: a playable date
     opens its Daily puzzle through the app layer's playDaily.
     Disabled buttons never fire a click. */
  let grid = document.getElementById("cal-grid");
  if (grid) grid.addEventListener("click", function (event) {
    let button = event.target.closest ? event.target.closest("button[data-date]") : null;
    if (!button || button.disabled) return;
    /* The tap chooses this date: it is kept and highlighted from
       now on (see chooseDate above). */
    chooseDate(button.dataset.date);
    if (Sudoku.playDaily) Sudoku.playDaily(button.dataset.date);
  });

  renderCalendar();
})();
