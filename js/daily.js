"use strict";
/* =====================================================================
   daily.js — everything about the Daily mode: the calendar date
   keys ("YYYY-MM-DD" in local time), the set of finished dates,
   and the seed that decides WHICH board a date deals.

   A Daily board is fixed by the date AND the site it is played on:
   seedFor mixes the date key with this site's host, so the same
   date always deals the same board on this site — on every visit,
   on every device that opens this site — while another site
   (another host serving the same game) deals a different board for
   that same date, and each new date brings a new board here too.
   Practice stays fully random; only Daily is seeded.

   Finished dates persist in localStorage — the same storage the
   game already uses for the language choice — so a day the player
   completed stays completed, and its calendar cell stays disabled
   and gray, on the next visit too.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;

  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function keyForDate(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }
  /* Parse a key back into a Date, or null when the key is not a
     real, zero-padded calendar date: the round-trip through
     keyForDate is what refuses "2026-02-30" (which Date would
     otherwise roll into March) and unpadded forms like "2026-1-5". */
  function dateForKey(key) {
    let parts = String(key).split("-").map(Number);
    if (parts.length !== 3 || parts.some(function (n) { return !isFinite(n); })) return null;
    let date = new Date(parts[0], parts[1] - 1, parts[2]);
    return keyForDate(date) === key ? date : null;
  }
  function todayKey() { return keyForDate(new Date()); }
  /* Zero-padded keys compare correctly as plain strings. */
  function isFutureKey(key) { return key > todayKey(); }

  /* ---------- the Daily seed: date + site ----------
     siteKey names the site the game is being played on: the host
     it was served from (hostname plus port, e.g.
     "jeffxiao.github.io"). The host is the stable identity of a
     site — unlike the path, it does not change when the game is
     rebuilt or re-shared, so a date's board survives new builds of
     the same site. A page opened from a local file has no host:
     every local copy shares the empty site key (and so deals the
     same boards as every other local copy), which is the honest
     limit of telling local files apart — there is no host to tell
     them by. Reading location can throw in a sandboxed frame;
     that degrades to the empty key too, never to a broken page. */
  function siteKey() {
    try {
      let loc = window.location;
      return (loc && loc.host) || "";
    } catch (error) { return ""; }
  }
  /* The seed for one date on one site: an FNV-1a hash of
     "date@site" with an avalanche finalizer, so neighbouring dates
     and neighbouring site names land far apart in seed space and
     deal unrelated boards. The pure form takes the site explicitly
     so the unit tests can pin the two halves of the rule — same
     date + same site, same seed; same date + different site,
     different seed — against fixed fake site names. A key that is
     not a real date seeds nothing (null): the state owner validates
     nothing itself, so this boundary is where a tampered or stale
     key is refused a board — seedForKey below is the form the game
     calls, with this page's own site filled in. */
  function seedFor(key, site) {
    if (!dateForKey(key)) return null;
    let text = key + "@" + (site == null ? "" : String(site));
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d);
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 0x846ca68b);
    hash ^= hash >>> 16;
    return hash >>> 0;
  }
  function seedForKey(key) { return seedFor(key, siteKey()); }

  /* WHY the stored value is validated at this boundary: localStorage
     is readable and writable by anything running on the device, so
     it is untrusted input, not the game's own record. Only entries
     that parse as real calendar dates (dateForKey round-trips the
     key) are admitted as finished days — a tampered or corrupted
     value degrades to "not finished", never to a phantom completed
     day, and a JSON failure simply starts from an empty set. Every
     localStorage read in the game follows this same rule: validate
     at the boundary, fall back to a safe default. */
  function readDone() {
    try {
      let saved = JSON.parse(localStorage.getItem(Config.STORAGE_DAILY_KEY) || "[]");
      let done = {};
      if (Array.isArray(saved)) saved.forEach(function (k) { if (dateForKey(k)) done[k] = true; });
      return done;
    } catch (error) { return {}; }
  }
  let doneDates = readDone();
  function isDone(key) { return !!doneDates[key]; }
  function markDone(key) {
    if (!dateForKey(key) || doneDates[key]) return;
    doneDates[key] = true;
    try {
      localStorage.setItem(Config.STORAGE_DAILY_KEY, JSON.stringify(Object.keys(doneDates).sort()));
    } catch (error) { /* storage unavailable: the day stays done for this visit */ }
  }
  /* A date can be played when it is a real date, not in the future,
     and not already finished. */
  function isPlayable(key) {
    return !!dateForKey(key) && !isFutureKey(key) && !isDone(key);
  }

  /* The most recent date before fromKey that has not been finished
     yet — the nearest earlier unfinished day. After a Daily round
     is completed, Continue points the calendar at this date so the
     player can tap it next and keep working backwards through the
     days they missed. The walk is bounded by
     Config.DAILY_LOOKBACK_DAYS; when every day in that span is
     finished there is nothing to point at and it returns null, as
     it does for a key that is not a real date. The predicate-taking
     form is the pure core, so unit tests can pin the walk against
     a fixed finished set; previousUnfinishedKey judges against the
     real one. */
  function previousUnfinishedBefore(fromKey, isDoneFn) {
    let from = dateForKey(fromKey);
    if (!from) return null;
    let cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    for (let i = 0; i < Config.DAILY_LOOKBACK_DAYS; i++) {
      cursor.setDate(cursor.getDate() - 1);
      let key = keyForDate(cursor);
      if (!isDoneFn(key)) return key;
    }
    return null;
  }
  function previousUnfinishedKey(fromKey) {
    return previousUnfinishedBefore(fromKey, isDone);
  }

  /* The one date the calendar points at as the next to play: today
     itself, while today has not been finished yet — the player
     plays today's puzzle first — and only once today is finished,
     the nearest earlier unfinished day. So there is always exactly
     one date to point at, never two: the calendar never highlights
     today and another day at once. The predicate-taking form is
     the pure core, so unit tests can pin the choice against a
     fixed finished set; nextDateToPlay judges against the real
     one. */
  function nextDateToPlayFrom(isDoneFn) {
    let todayK = todayKey();
    if (!isDoneFn(todayK)) return todayK;
    return previousUnfinishedBefore(todayK, isDoneFn);
  }
  function nextDateToPlay() {
    return nextDateToPlayFrom(isDone);
  }

  Sudoku.Daily = Object.freeze({
    keyForDate: keyForDate,
    dateForKey: dateForKey,
    todayKey: todayKey,
    isFutureKey: isFutureKey,
    siteKey: siteKey,
    seedFor: seedFor,
    seedForKey: seedForKey,
    isDone: isDone,
    markDone: markDone,
    isPlayable: isPlayable,
    previousUnfinishedKey: previousUnfinishedKey,
    previousUnfinishedBefore: previousUnfinishedBefore,
    nextDateToPlay: nextDateToPlay,
    nextDateToPlayFrom: nextDateToPlayFrom
  });
})();
