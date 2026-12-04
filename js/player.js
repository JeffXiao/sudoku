"use strict";
/* =====================================================================
   player.js — the registered player names.

   Owns the registry behind the landing page's Register button and
   the registration gate: just names kept on this device in
   localStorage, the same way the game already stores the language
   choice, the remembered difficulties and the finished Daily dates
   — no account, nothing leaves the device (a web page cannot write
   a file to the device directly).

   Names are stored as a JSON array under one key. A name may only
   be registered once: add() checks the entered name against the
   names already registered (ignoring surrounding spaces and letter
   case) and refuses a duplicate, so the caller can show the error
   and let the player try another.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;

  function normalize(name) {
    return String(name == null ? "" : name).trim().toLocaleLowerCase();
  }
  function clean(name) {
    return String(name == null ? "" : name).trim().slice(0, Config.PLAYER_NAME_MAX_LENGTH);
  }

  /* WHY a factory: the unit tests need a scratch registry on its
     own storage key so they can exercise registration —
     duplicates, overlong names, the lot — without ever touching
     the player's real registered names. So the registry is built
     by createPlayerRegistry(storageKey); Sudoku.Player below is
     just the default instance, on the game's real key, and every
     other caller keeps using it exactly as before. */
  function createPlayerRegistry(storageKey) {
    let key = storageKey || Config.STORAGE_PLAYER_KEY;

    function readNames() {
      try {
        let raw = localStorage.getItem(key);
        if (!raw) return [];
        let parsed = null;
        let isJson = true;
        try { parsed = JSON.parse(raw); } catch (error) { isJson = false; }
        if (isJson) {
          /* WHY structured data stays structured: storage that
             parses as JSON was written as JSON, so only an array
             of names is a registry. Any other JSON value — a bare
             number like 42, an object, a quoted string — is
             foreign or tampered data, never a player name, and
             must not be promoted into a registration (a phantom
             registration would hide the Register button and pass
             the registration gate on a garbage name). */
          if (!Array.isArray(parsed)) return [];
          return parsed.filter(function (name) { return typeof name === "string" && clean(name); })
            .map(clean);
        }
        /* Not JSON at all, but text that opens like JSON ("{...",
           "[...") is a corrupted structured value, not a name
           either — the same tampered-storage reasoning as above. */
        let trimmed = raw.trim();
        if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") return [];
        /* A lone plain name stored by an earlier build still counts
           as one registered name. */
        let single = clean(raw);
        return single ? [single] : [];
      } catch (error) { return []; }
    }
    function persistNames(namesToSave) {
      try {
        localStorage.setItem(key, JSON.stringify(namesToSave));
      } catch (error) { /* storage unavailable: the name lasts for this visit only */ }
    }

    let names = readNames();

    /* Is this name already registered? The comparison ignores
       surrounding spaces and letter case, so "Alex", "alex" and
       " Alex " are the same name.
       WHY the input is cleaned (trimmed and sliced to the name
       length limit) before it is compared: add() cleans first and
       only then checks, so the two checks must see the same cleaned
       value. Comparing the raw input here instead would disagree
       with add() on a name longer than the limit — the sliced name
       add() would save is already registered, yet the raw overlong
       string matches nothing — and a caller trusting isTaken()
       alone could let a duplicate slip past. */
    function isTaken(name) {
      let wanted = normalize(clean(name));
      if (!wanted) return false;
      return names.some(function (existing) { return normalize(existing) === wanted; });
    }

    return Object.freeze({
      /* The registered names, oldest first (a copy — callers
         cannot mutate the registry through it). */
      list: function () { return names.slice(); },
      isTaken: isTaken,
      /* Register a name: returns the cleaned name on success, or
         null when the name is empty or already taken. */
      add: function (name) {
        let cleaned = clean(name);
        if (!cleaned || isTaken(cleaned)) return null;
        names.push(cleaned);
        persistNames(names);
        return cleaned;
      }
    });
  }

  Sudoku.createPlayerRegistry = createPlayerRegistry;
  /* The one registry the game itself uses, on the real key. */
  Sudoku.Player = createPlayerRegistry();
})();
