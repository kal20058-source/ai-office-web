/* 비서실 액자 — 화이트 갤럭시 탭 4 10.1(SM-T530, 안드로이드 13 LineageOS 20, 1280×800, 상시 전원)
   용도의 가벼운 "사진 액자 + AI 비서실 라이브" 화면.
   - 라이브러리 없음: 순수 HTML/CSS/Vanilla JS(ES5 문법 — 구형 크롬·웹뷰에서도 안전)
   - AI 비서실은 index.html·note8.html과 같은 릴레이·같은 인증(Authorization: Bearer <세션 토큰>,
     구글 로그인은 POST /api/auth/google)을 그대로 쓴다. 새 엔드포인트·키 없음.
   - 개인 사진·토큰·키는 코드에 넣지 않는다. 토큰은 이 기기의 브라우저 저장소(localStorage/sessionStorage)에만 둔다. */
(function (root) {
  "use strict";

  var DEFAULT_RELAY = "https://ai-office-relay-nzzv.onrender.com";
  var LS_TOKEN = "ai-office-session";        // index.html(sessionStorage)·note8.html(localStorage)과 같은 키
  var LS_TOKEN_ALT = "ai-office-token";
  var LS_RELAY = "ai-office-relay-url";      // note8.html과 같은 키
  var LS_EMAIL = "ai-office-frame-email";
  var LS_SETTINGS = "ai-office-frame-settings-v1";

  var DEFAULTS = {
    photoMode: "home",            // home(홈서버 액자) | local(로컬 사진) | clock(감성 배경)
    homeUrl: "http://100.86.7.86:8081",
    slideMs: 30000,               // 5/10/30/60초
    fit: "contain",               // contain | cover
    nightOn: true,                // 야간 자동 디밍
    nightStart: "22:00",
    nightEnd: "07:00",
    nightDim: 60,                 // 어둡기 % (20~90)
    showSeconds: false,
    weatherOn: true,
    weatherPlace: "부산 거제동",
    lat: 35.1929,
    lon: 129.0855,
    pollSec: 30,                  // 비서실 피드 자동 갱신 간격(초)
    recentCount: 6,               // 보여 줄 최근 대화 수(5~8)
    quickTarget: "click"          // click | muse | both
  };

  var NAMES = {
    web: "대표님", click: "딸깍이", muse: "뮤즈", pickle: "피클", rok: "록비서",
    butjjang: "붓짱", bird: "버드", gemini: "제미나이", claude: "클로드", gpt: "챗지피티"
  };
  var AVATARS = {
    web: "👑", click: "🟠", muse: "🟣", pickle: "🟢", rok: "🔵",
    butjjang: "🌸", bird: "🐦", gemini: "🔷", claude: "🧡", gpt: "🤖"
  };
  var WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
  var MODE_LABELS = { home: "홈서버 사진 액자", local: "로컬 사진 슬라이드쇼", clock: "감성 배경 · 시계" };
  var SLIDE_OPTIONS = [5000, 10000, 30000, 60000];
  var POLL_OPTIONS = [15, 30, 60, 120, 300];

  // 번인 방지: 10분마다 시계를 ±4px 안에서 조금씩 옮긴다
  var SHIFTS = [[0, 0], [4, 2], [-3, 4], [4, -3], [-4, -1], [2, 4], [-2, -4], [4, 0], [0, -4], [-4, 3], [3, -4], [-4, 4]];

  // WMO 날씨 코드 → [아이콘, 한국어]
  var WEATHER_CODES = {
    0: ["☀️", "맑음"], 1: ["🌤️", "대체로 맑음"], 2: ["⛅", "구름 조금"], 3: ["☁️", "흐림"],
    45: ["🌫️", "안개"], 48: ["🌫️", "짙은 안개"],
    51: ["🌦️", "약한 이슬비"], 53: ["🌦️", "이슬비"], 55: ["🌧️", "진한 이슬비"],
    56: ["🌧️", "어는 이슬비"], 57: ["🌧️", "어는 이슬비"],
    61: ["🌦️", "약한 비"], 63: ["🌧️", "비"], 65: ["🌧️", "강한 비"],
    66: ["🌧️", "어는 비"], 67: ["🌧️", "어는 비"],
    71: ["🌨️", "약한 눈"], 73: ["🌨️", "눈"], 75: ["❄️", "많은 눈"], 77: ["🌨️", "눈 알갱이"],
    80: ["🌦️", "약한 소나기"], 81: ["🌧️", "소나기"], 82: ["⛈️", "강한 소나기"],
    85: ["🌨️", "눈 소나기"], 86: ["🌨️", "강한 눈 소나기"],
    95: ["⛈️", "뇌우"], 96: ["⛈️", "우박 동반 뇌우"], 99: ["⛈️", "강한 우박 뇌우"]
  };

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  // ------------------------------------------------------------ 순수 함수 (테스트용으로도 내보낸다)

  /* note8.js의 1:1·동시 호출과 같은 모양. click | muse | both */
  function buildSendPayload(target, messageText) {
    var text = String(messageText === null || messageText === undefined ? "" : messageText).trim();
    if (!text) return null;
    if (target === "click" || target === "muse") {
      return {
        message: text,
        participants: [target],
        meeting_turns: 1,
        target: target,
        agenda_id: null,
        visibility: "public"
      };
    }
    if (target === "both") {
      return {
        message: text,
        participants: ["click", "muse"],
        mode: "free",
        meeting_turns: 2,
        target: null,
        meeting_id: null,
        agenda_id: null,
        visibility: "public"
      };
    }
    return null;
  }

  /* 야간 시간대인가? start > end 이면 자정을 넘는 구간(예 22:00~07:00) */
  function isNightTime(now, nightOn, start, end) {
    if (!nightOn) return false;
    if (!start || !end || start === end) return false;
    var cur = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    if (start < end) return cur >= start && cur < end;
    return cur >= start || cur < end;
  }

  /* 10분 단위로 바뀌는 시계 미세 이동값 [dx, dy] (각 ±4px) */
  function shiftFor(now) {
    var bucket = Math.floor(now.getTime() / 600000);
    return SHIFTS[((bucket % SHIFTS.length) + SHIFTS.length) % SHIFTS.length];
  }

  var exported = {
    buildSendPayload: buildSendPayload,
    isNightTime: isNightTime,
    shiftFor: shiftFor,
    DEFAULTS: DEFAULTS,
    DEFAULT_RELAY: DEFAULT_RELAY
  };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  if (root) root.AIOfficeFrame = exported;

  // DOM 없는 곳(문법·순수 함수 단위 테스트)에서는 여기서 끝난다.
  if (typeof document === "undefined") return;

  // ------------------------------------------------------------ 작은 도우미

  function $(id) { return document.getElementById(id); }
  function makeEl(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== null && text !== undefined) node.textContent = text;
    return node;
  }
  function lsGet(k) { try { return window.localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* 저장소 막힘 */ } }
  function lsRemove(k) { try { window.localStorage.removeItem(k); } catch (e) { /* 저장소 막힘 */ } }
  function ssGet(k) { try { return window.sessionStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function ssSet(k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) { /* 저장소 막힘 */ } }
  function ssRemove(k) { try { window.sessionStorage.removeItem(k); } catch (e) { /* 저장소 막힘 */ } }

  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var now = new Date();
    var hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + hm;
  }

  function normalizeRelay(url) {
    var u = String(url === null || url === undefined ? "" : url).trim();
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    return u.replace(/\/+$/, "");
  }

  function normalizeHomeUrl(raw) {
    var u = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "http://" + u;
    return u;
  }

  function isHttpsPage() { return window.location.protocol === "https:"; }

  function hostOf(url) {
    var m = /^https?:\/\/([^\/?#]+)/i.exec(url || "");
    return m ? m[1] : (url || "");
  }

  function fetchWithTimeout(url, init, ms) {
    init = init || {};
    var ctrl = null, to = null;
    if (typeof AbortController !== "undefined") {
      try {
        ctrl = new AbortController();
        init.signal = ctrl.signal;
        to = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* 무시 */ } }, ms || 15000);
      } catch (e) { ctrl = null; }
    }
    return fetch(url, init).then(function (resp) {
      if (to) clearTimeout(to);
      return resp;
    }, function (err) {
      if (to) clearTimeout(to);
      throw err;
    });
  }

  // ------------------------------------------------------------ 상태

  var state = {
    settings: null,
    night: null,
    dx: null,
    dy: null,
    toastTimer: null,
    homeSeq: 0,
    homeRetryTimer: null,
    weather: null,
    weatherAt: 0,
    weatherNextAt: 0,
    weatherBusy: false,
    wakeSupported: true,
    wakeActive: false,
    googleReady: false,
    googleTries: 0
  };

  var office = {
    token: "",
    relay: DEFAULT_RELAY,
    email: "",
    health: null,
    healthAt: 0,
    healthTried: false,
    feedAt: 0,
    feedError: "",
    items: [],
    activeMeetings: [],
    recent: [],
    lastData: null,
    sig: "",
    polling: false,
    sending: false,
    pollTimer: null,
    healthTimer: null
  };

  var photoIdx = {
    urls: [], names: [], index: 0, activeLayer: 0,
    timer: null, paused: false, loadSeq: 0, fails: 0
  };

  var wakeLockObj = null;
  var el = {};

  // ------------------------------------------------------------ 설정

  function copyDefaults() {
    var s = {};
    for (var k in DEFAULTS) if (DEFAULTS.hasOwnProperty(k)) s[k] = DEFAULTS[k];
    return s;
  }

  function sanitizeSettings(s) {
    if (["home", "local", "clock"].indexOf(s.photoMode) < 0) s.photoMode = DEFAULTS.photoMode;
    if (SLIDE_OPTIONS.indexOf(Number(s.slideMs)) < 0) s.slideMs = DEFAULTS.slideMs; else s.slideMs = Number(s.slideMs);
    if (s.fit !== "cover" && s.fit !== "contain") s.fit = DEFAULTS.fit;
    if (POLL_OPTIONS.indexOf(Number(s.pollSec)) < 0) s.pollSec = DEFAULTS.pollSec; else s.pollSec = Number(s.pollSec);
    var rc = Number(s.recentCount);
    s.recentCount = isFinite(rc) ? Math.min(8, Math.max(5, Math.round(rc))) : DEFAULTS.recentCount;
    var nd = Number(s.nightDim);
    s.nightDim = isFinite(nd) ? Math.min(90, Math.max(20, Math.round(nd))) : DEFAULTS.nightDim;
    if (!/^\d{2}:\d{2}$/.test(s.nightStart || "")) s.nightStart = DEFAULTS.nightStart;
    if (!/^\d{2}:\d{2}$/.test(s.nightEnd || "")) s.nightEnd = DEFAULTS.nightEnd;
    s.lat = isFinite(Number(s.lat)) && s.lat !== "" && s.lat !== null ? Number(s.lat) : DEFAULTS.lat;
    s.lon = isFinite(Number(s.lon)) && s.lon !== "" && s.lon !== null ? Number(s.lon) : DEFAULTS.lon;
    if (["click", "muse", "both"].indexOf(s.quickTarget) < 0) s.quickTarget = DEFAULTS.quickTarget;
    s.homeUrl = String(s.homeUrl === null || s.homeUrl === undefined ? DEFAULTS.homeUrl : s.homeUrl).trim();
    s.weatherPlace = String(s.weatherPlace || DEFAULTS.weatherPlace).trim() || DEFAULTS.weatherPlace;
    s.showSeconds = !!s.showSeconds;
    s.weatherOn = !!s.weatherOn;
    s.nightOn = !!s.nightOn;
    return s;
  }

  function loadSettings() {
    var s = copyDefaults();
    var raw = lsGet(LS_SETTINGS);
    if (raw) {
      try {
        var saved = JSON.parse(raw);
        if (saved && typeof saved === "object") {
          for (var k in DEFAULTS) {
            if (DEFAULTS.hasOwnProperty(k) && saved.hasOwnProperty(k)) s[k] = saved[k];
          }
        }
      } catch (e) { /* 깨진 값은 기본값으로 */ }
    }
    return sanitizeSettings(s);
  }

  function saveSettings() {
    try { lsSet(LS_SETTINGS, JSON.stringify(state.settings)); } catch (e) { /* 무시 */ }
  }

  // ------------------------------------------------------------ 토스트

  function toast(text, ms) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.toast.hidden = true;
      state.toastTimer = null;
    }, ms || 2600);
  }

  // ------------------------------------------------------------ 시계 · 날짜 · 번인 방지 · 야간 디밍

  function tickClock() {
    var now = new Date();
    var hm = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    if (el.clockHm.textContent !== hm) el.clockHm.textContent = hm;
    var ss = pad2(now.getSeconds());
    if (el.clockSec.textContent !== ss) el.clockSec.textContent = ss;

    var dateStr = now.getFullYear() + "년 " + (now.getMonth() + 1) + "월 " + now.getDate() + "일 " + WEEKDAYS[now.getDay()];
    if (el.clockDate.textContent !== dateStr) {
      el.clockDate.textContent = dateStr;
      el.ambientDate.textContent = dateStr;
    }

    // 번인 방지 — 시계 미세 이동 (10분마다 ±4px)
    var off = shiftFor(now);
    if (off[0] !== state.dx || off[1] !== state.dy) {
      state.dx = off[0];
      state.dy = off[1];
      document.documentElement.style.setProperty("--clock-dx", off[0] + "px");
      document.documentElement.style.setProperty("--clock-dy", off[1] + "px");
    }

    applyNight(false);

    if (now.getSeconds() === 0) {
      // 화면 꺼짐 방지 다시 잡기 · 날씨 30분마다
      if (state.wakeSupported && !state.wakeActive && !document.hidden) acquireWakeLock();
      if (Date.now() >= state.weatherNextAt) fetchWeather();
    }
  }

  function applyNight(force) {
    var night = isNightTime(new Date(), state.settings.nightOn, state.settings.nightStart, state.settings.nightEnd);
    if (!force && night === state.night) return;
    state.night = night;
    document.body.className = night ? "night" : "";
    var pct = Math.max(0, Math.min(95, Number(state.settings.nightDim) || 0));
    el.nightDim.style.opacity = night ? String(pct / 100) : "0";
  }

  function applyClockOptions() {
    el.clockSec.hidden = !state.settings.showSeconds;
  }

  // ------------------------------------------------------------ 날씨 (Open-Meteo · 키 없음 · 30분 갱신)

  function weatherInfo(code) {
    return WEATHER_CODES[code] || ["🌡️", "날씨"];
  }

  function buildWeatherUrl(lat, lon) {
    return "https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(lat) +
      "&longitude=" + encodeURIComponent(lon) +
      "&current=temperature_2m,apparent_temperature,weather_code" +
      "&hourly=precipitation_probability" +
      "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
      "&timezone=Asia%2FSeoul&forecast_days=1";
  }

  function currentHourPop(data) {
    var hourly = (data && data.hourly) || {};
    var times = hourly.time || [];
    var pops = hourly.precipitation_probability || [];
    var now = new Date();
    var key = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate()) + "T" + pad2(now.getHours());
    for (var i = 0; i < times.length; i++) {
      if (String(times[i]).slice(0, 13) === key && typeof pops[i] === "number") return pops[i];
    }
    var daily = (data && data.daily) || {};
    if (daily.precipitation_probability_max && typeof daily.precipitation_probability_max[0] === "number") {
      return daily.precipitation_probability_max[0];
    }
    return null;
  }

  function fetchWeather() {
    if (state.weatherBusy) return;
    if (state.settings.weatherOn === false) return;
    state.weatherBusy = true;
    var url = buildWeatherUrl(state.settings.lat, state.settings.lon);
    fetchWithTimeout(url, { cache: "no-store" }, 12000).then(function (resp) {
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      return resp.json();
    }).then(function (data) {
      state.weatherBusy = false;
      var cur = (data && data.current) || {};
      if (typeof cur.temperature_2m !== "number") throw new Error("날씨 값 없음");
      var daily = (data && data.daily) || {};
      var hi = (daily.temperature_2m_max && typeof daily.temperature_2m_max[0] === "number") ? Math.round(daily.temperature_2m_max[0]) : null;
      var lo = (daily.temperature_2m_min && typeof daily.temperature_2m_min[0] === "number") ? Math.round(daily.temperature_2m_min[0]) : null;
      state.weather = {
        code: typeof cur.weather_code === "number" ? cur.weather_code : -1,
        temp: Math.round(cur.temperature_2m),
        feels: typeof cur.apparent_temperature === "number" ? Math.round(cur.apparent_temperature) : null,
        pop: currentHourPop(data),
        hi: hi,
        lo: lo
      };
      state.weatherAt = Date.now();
      state.weatherNextAt = Date.now() + 30 * 60 * 1000;
      renderWeather();
      if (state.settings.photoMode === "clock") renderAmbient();
    }).catch(function () {
      state.weatherBusy = false;
      // 실패: 이전 값을 조용히 유지하고 5분 뒤 다시 시도. 값이 없으면 표시하지 않는다.
      state.weatherNextAt = Date.now() + 5 * 60 * 1000;
      renderWeather();
    });
  }

  function weatherLine() {
    var w = state.weather;
    if (!w) return "";
    var info = weatherInfo(w.code);
    var parts = [info[0] + " " + info[1], w.temp + "°"];
    if (w.pop !== null && w.pop !== undefined) parts.push("강수 " + w.pop + "%");
    return parts.join(" · ");
  }

  function renderWeather() {
    var show = !!state.settings.weatherOn && !!state.weather;
    if (!show) {
      el.weather.hidden = true;
      el.ambientWeather.hidden = true;
      return;
    }
    var w = state.weather;
    var info = weatherInfo(w.code);
    el.weatherIcon.textContent = info[0];
    el.weatherTemp.textContent = w.temp + "°";
    el.weatherDesc.textContent = info[1];
    el.weatherPop.textContent = "강수 " + (w.pop === null || w.pop === undefined ? "—" : w.pop + "%");
    var hl = [];
    if (w.hi !== null) hl.push("▲" + w.hi + "°");
    if (w.lo !== null) hl.push("▼" + w.lo + "°");
    el.weatherHl.textContent = hl.length ? hl.join(" ") : "오늘 기온 —";
    el.weatherPlace.textContent = state.settings.weatherPlace;
    el.weather.title = "기온 " + w.temp + "°" + (w.feels !== null ? " (체감 " + w.feels + "°)" : "") + " · " + state.settings.weatherPlace;
    el.weather.hidden = false;

    el.ambientWeather.textContent = weatherLine() + " · " + state.settings.weatherPlace;
    el.ambientWeather.hidden = false;
    if (state.settings.photoMode === "clock") renderAmbient();
  }

  // ------------------------------------------------------------ 화면 높이 (주소창·키보드 대응)

  function updateViewport() {
    var h = window.innerHeight || document.documentElement.clientHeight || 0;
    var vv = window.visualViewport;
    if (vv && vv.height) h = vv.height;
    if (h > 120) el.app.style.height = Math.round(h) + "px";
  }

  // ------------------------------------------------------------ 화면 꺼짐 방지 (Wake Lock)

  function setupWakeLock() {
    var wl = null;
    try { wl = navigator.wakeLock; } catch (e) { wl = null; }
    if (!wl || typeof wl.request !== "function") {
      state.wakeSupported = false;
      updateWakeUi();
      return;
    }
    state.wakeSupported = true;
    acquireWakeLock();
    document.addEventListener("visibilitychange", function () { if (!document.hidden) acquireWakeLock(); });
  }

  function acquireWakeLock() {
    if (!state.wakeSupported || wakeLockObj) return;
    try {
      navigator.wakeLock.request("screen").then(function (lock) {
        wakeLockObj = lock;
        state.wakeActive = true;
        updateWakeUi();
        lock.addEventListener("release", function () {
          wakeLockObj = null;
          state.wakeActive = false;
          updateWakeUi();
        });
      }).catch(function () {
        state.wakeActive = false;
        updateWakeUi();
      });
    } catch (e) { /* 미지원 브라우저는 조용히 무시 */ }
  }

  function updateWakeUi() {
    var line;
    if (!state.wakeSupported) {
      line = "화면 꺼짐 방지(Wake Lock): 이 브라우저는 지원하지 않아요. 태블릿 설정 → 디스플레이 → 화면 자동 꺼짐을 ‘안 함’으로 두세요.";
      el.wakeHint.hidden = false;
    } else {
      line = "화면 꺼짐 방지(Wake Lock): " + (state.wakeActive
        ? "켜짐 — 화면이 꺼지지 않아요."
        : "대기 중… (화면을 다시 켜면 자동으로 다시 잡아요)");
      el.wakeHint.hidden = true;
    }
    if (el.wakeStatusLine) el.wakeStatusLine.textContent = line;
  }

  // ------------------------------------------------------------ 전체화면

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function toggleFullscreen() {
    var d = document, de = d.documentElement;
    if (isFullscreen()) {
      var exit = d.exitFullscreen || d.webkitExitFullscreen;
      if (exit) { try { exit.call(d); } catch (e) { /* 무시 */ } }
      return;
    }
    var req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (!req) { toast("이 브라우저는 전체화면을 지원하지 않아요.", 2600); return; }
    try {
      var p = req.call(de);
      if (p && typeof p.catch === "function") p.catch(function () { /* 사용자 거부 등 */ });
    } catch (e) { /* 무시 */ }
  }

  function updateFsUi() {
    var on = isFullscreen();
    el.fsBtn.textContent = on ? "✕" : "⛶";
    el.fsBtn.title = on ? "전체화면 나가기" : "전체화면";
    el.fsBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  // ------------------------------------------------------------ 무대: 공통

  function hideAllStage() {
    el.photos.hidden = true;
    el.frame.hidden = true;
    el.ambient.hidden = true;
    el.controls.hidden = true;
    el.loading.hidden = true;
    el.extBtn.hidden = true;
    clearStageCard();
  }

  function clearStageCard() {
    el.card.hidden = true;
    el.cardActions.innerHTML = "";
  }

  function showStageCard(opts) {
    opts = opts || {};
    el.cardIcon.textContent = opts.icon || "ℹ️";
    el.cardTitle.textContent = opts.title || "";
    el.cardBody.textContent = opts.body || "";
    if (opts.hint) { el.cardHint.textContent = opts.hint; el.cardHint.hidden = false; }
    else { el.cardHint.hidden = true; el.cardHint.textContent = ""; }
    el.cardActions.innerHTML = "";
    var actions = opts.actions || [];
    for (var i = 0; i < actions.length; i++) {
      (function (a) {
        var b = makeEl("button", a.primary ? "primary" : "soft", a.label);
        b.type = "button";
        b.addEventListener("click", a.onClick);
        el.cardActions.appendChild(b);
      })(actions[i]);
    }
    el.card.hidden = false;
  }

  function openExternal(url) {
    var a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 500);
  }

  function setPhotoMode(mode) {
    if (mode !== "home" && mode !== "local" && mode !== "clock") return;
    state.settings.photoMode = mode;
    saveSettings();
    syncSettingsForm();
    applyPhotoMode();
  }

  function applyPhotoMode() {
    if (photoIdx.timer) { clearInterval(photoIdx.timer); photoIdx.timer = null; }
    stopHomeFrame();
    hideAllStage();
    var mode = state.settings.photoMode;
    el.brandMode.textContent = MODE_LABELS[mode] || "";
    if (mode === "home") {
      startHome();
    } else if (mode === "local") {
      if (photoIdx.urls.length) showPhotos(); else showLocalEmptyCard();
    } else {
      showAmbient();
    }
  }

  // ------------------------------------------------------------ 무대 1: 홈서버 액자 (iframe)

  function stopHomeFrame() {
    state.homeSeq++;
    if (state.homeRetryTimer) { clearTimeout(state.homeRetryTimer); state.homeRetryTimer = null; }
    try { el.frame.onload = null; } catch (e) { /* 무시 */ }
    if (el.frame.getAttribute("src") && el.frame.getAttribute("src") !== "about:blank") {
      try { el.frame.src = "about:blank"; } catch (e) { /* 무시 */ }
    }
  }

  function startHome() {
    var url = normalizeHomeUrl(state.settings.homeUrl);
    if (state.homeRetryTimer) { clearTimeout(state.homeRetryTimer); state.homeRetryTimer = null; }
    clearStageCard();
    el.loading.hidden = true;
    el.extBtn.hidden = true;
    el.frame.hidden = true;

    if (!url) {
      showStageCard({
        icon: "🔗",
        title: "홈서버 주소를 넣어 주세요",
        body: "⚙ 설정 → 사진 액자 → 홈서버 주소에 PiGallery2·FileBrowser 주소를 입력해 주세요. (기본 추천값: http://100.86.7.86:8081)",
        actions: [
          { label: "⚙ 설정 열기", primary: true, onClick: openSettings },
          { label: "📁 로컬 사진으로 전환", onClick: switchToLocal }
        ]
      });
      return;
    }

    // HTTPS 화면(GitHub Pages)에서 http:// iframe은 브라우저가 혼합 콘텐츠로 차단한다 → 미리 안내
    if (isHttpsPage() && /^http:\/\//i.test(url)) {
      showMixedContentCard(url);
      return;
    }
    homeTry(url);
  }

  function showMixedContentCard(url) {
    showStageCard({
      icon: "🔒",
      title: "HTTPS 화면에서는 홈서버 액자를 바로 띄울 수 없어요",
      body: "지금 화면은 https(GitHub Pages)라서 브라우저가 http 홈서버(" + hostOf(url) + ")를 액자 안에 넣는 것을 막아요(혼합 콘텐츠). 사진은 그대로 홈서버에 있고, 아래 방법 중 하나로 보실 수 있어요.",
      hint: "① ‘새 탭으로 액자 열기’ — 홈서버 화면이 새 탭에서 크게 열려요 (태블릿이 Tailscale에 연결돼 있어야 함) · ② ‘로컬 사진으로 전환’ — 태블릿에 있는 가족 사진으로 바로 슬라이드쇼 · ③ 홈서버를 https 주소로 바꾸면 이 자리에 바로 띄울 수 있어요",
      actions: [
        { label: "↗ 새 탭으로 액자 열기", primary: true, onClick: function () { openExternal(url); } },
        { label: "📁 로컬 사진으로 전환", onClick: switchToLocal },
        { label: "⚙ 설정", onClick: openSettings }
      ]
    });
  }

  function switchToLocal() {
    setPhotoMode("local");
    if (!photoIdx.urls.length) pickLocalFiles();
  }

  function showHomeFailCard(url) {
    showStageCard({
      icon: "📡",
      title: "홈서버 액자에 연결하지 못했어요",
      body: hostOf(url) + " 에 응답이 없어요. 태블릿이 Tailscale에 연결돼 있는지, 홈서버(PiGallery2·FileBrowser)가 켜져 있는지 확인해 주세요.",
      hint: "연결되면 이 자리에 사진 액자가 바로 뜹니다. 1분마다 스스로 다시 시도해요.",
      actions: [
        { label: "🔄 재시도", primary: true, onClick: function () { startHome(); } },
        { label: "📁 로컬 사진으로 전환", onClick: switchToLocal },
        { label: "↗ 새 탭으로 열기", onClick: function () { openExternal(url); } }
      ]
    });
    if (state.homeRetryTimer) clearTimeout(state.homeRetryTimer);
    state.homeRetryTimer = setTimeout(function () {
      state.homeRetryTimer = null;
      if (state.settings.photoMode === "home") startHome();
    }, 60000);
  }

  /* iframe을 숨긴 채로 먼저 no-cors로 도달성을 확인한다.
     - 연결 거부/DNS 실패는 fetch가 즉시 reject → 실패 카드
     - 서버가 살아 있으면 iframe onload를 기다렸다가(최대 2.5초) 보여 준다 */
  function homeTry(url) {
    var seq = ++state.homeSeq;
    var settled = false, loaded = false, probed = false;

    clearStageCard();
    el.frame.hidden = true;
    el.loading.hidden = false;
    el.extBtn.hidden = true;

    function finish(ok) {
      if (seq !== state.homeSeq || settled) return;
      settled = true;
      el.loading.hidden = true;
      if (ok) {
        el.frame.hidden = false;
        el.extBtn.hidden = false;
      } else {
        try { el.frame.src = "about:blank"; } catch (e) { /* 무시 */ }
        showHomeFailCard(url);
      }
    }

    el.frame.onload = function () {
      if (seq !== state.homeSeq) return;
      loaded = true;
      if (probed === true) finish(true);
    };
    try { el.frame.src = url; } catch (e) { /* 무시 */ }

    try {
      fetchWithTimeout(url, { mode: "no-cors", cache: "no-store" }, 12000).then(function () {
        if (seq !== state.homeSeq) return;
        probed = true;
        if (loaded) { finish(true); return; }
        setTimeout(function () { if (seq === state.homeSeq && !settled) finish(true); }, 2500);
      }).catch(function () {
        if (seq !== state.homeSeq) return;
        probed = false;
        finish(false); // 도달 불가 → 브라우저 오류 화면 대신 실패 카드를 보여 준다
      });
    } catch (e) {
      probed = false;
      if (!loaded) finish(false);
    }

    setTimeout(function () {
      if (seq === state.homeSeq && !settled) finish(loaded || probed === true);
    }, 13000);
  }

  // ------------------------------------------------------------ 무대 2: 로컬 사진 슬라이드쇼

  function pickLocalFiles() {
    if (!el.fileInput) return;
    try { el.fileInput.value = ""; } catch (e) { /* 무시 */ }
    el.fileInput.click();
  }

  function setLocalFiles(files) {
    var list = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f) continue;
      var isImage = /^image\//i.test(f.type || "") || /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(f.name || "");
      if (isImage) list.push(f);
    }
    for (var j = 0; j < photoIdx.urls.length; j++) {
      try { URL.revokeObjectURL(photoIdx.urls[j]); } catch (e) { /* 무시 */ }
    }
    photoIdx.urls = [];
    photoIdx.names = [];
    photoIdx.index = 0;
    photoIdx.paused = false;
    photoIdx.loadSeq++;
    photoIdx.fails = 0;
    for (var k = 0; k < list.length; k++) {
      try {
        photoIdx.urls.push(URL.createObjectURL(list[k]));
        photoIdx.names.push(list[k].name || ("사진 " + (k + 1)));
      } catch (e) { /* 무시 */ }
    }
    el.photoA.className = "photo-layer";
    el.photoB.className = "photo-layer";
    el.photoA.removeAttribute("src");
    el.photoB.removeAttribute("src");
    photoIdx.activeLayer = 0;
    updatePhotoCount();

    if (photoIdx.urls.length) {
      if (state.settings.photoMode !== "local") {
        state.settings.photoMode = "local";
        saveSettings();
        syncSettingsForm();
      }
      applyPhotoMode();
      toast("사진 " + photoIdx.urls.length + "장을 액자에 올렸어요. 사진은 기기 밖으로 나가지 않아요.", 2800);
    } else {
      toast("사진 파일을 찾지 못했어요. 이미지 파일만 고를 수 있어요.", 3000);
    }
  }

  function showPhotos() {
    el.photos.hidden = false;
    el.frame.hidden = true;
    el.ambient.hidden = true;
    el.controls.hidden = false;
    applyFit();
    photoIdx.index = photoIdx.index % photoIdx.urls.length;
    showPhotoAt(photoIdx.index);
    updatePhotoCount();
    updatePlayBtn();
    startPhotoTimer();
  }

  function applyFit() {
    var fit = state.settings.fit === "cover" ? "cover" : "contain";
    el.photoA.style.objectFit = fit;
    el.photoB.style.objectFit = fit;
  }

  /* 두 겹의 <img>를 번갈아 써서 부드럽게 교차 페이드 (한 장만 메모리에 디코드) */
  function showPhotoAt(i, skipFade) {
    var n = photoIdx.urls.length;
    if (!n) return;
    i = ((i % n) + n) % n;
    photoIdx.index = i;
    var incoming = photoIdx.activeLayer === 0 ? el.photoB : el.photoA;
    var outgoing = photoIdx.activeLayer === 0 ? el.photoA : el.photoB;
    var token = ++photoIdx.loadSeq;
    var url = photoIdx.urls[i];
    var done = false;

    if (skipFade) el.photos.className = "no-anim";
    else el.photos.className = "";

    function apply() {
      if (token !== photoIdx.loadSeq || done) return;
      done = true;
      photoIdx.fails = 0;
      incoming.className = "photo-layer on";
      outgoing.className = "photo-layer";
      photoIdx.activeLayer = photoIdx.activeLayer === 0 ? 1 : 0;
      updatePhotoCount();
      if (skipFade) {
        setTimeout(function () { if (el.photos) el.photos.className = ""; }, 60);
      }
    }

    incoming.onload = apply;
    incoming.onerror = function () {
      if (token !== photoIdx.loadSeq || done) return;
      done = true;
      photoIdx.fails = (photoIdx.fails || 0) + 1;
      if (photoIdx.fails > n) return; // 전부 깨진 파일이면 멈춘다
      setTimeout(function () { if (token === photoIdx.loadSeq) goPhoto(1, true); }, 80);
    };
    incoming.src = url;
    if (incoming.complete && incoming.naturalWidth > 0) apply();
  }

  function goPhoto(delta, fromFail) {
    if (!photoIdx.urls.length) return;
    showPhotoAt(photoIdx.index + delta);
    if (!fromFail) startPhotoTimer(); // 수동 이동이면 간격을 다시 잰다
  }

  function clearPhotoTimer() {
    if (photoIdx.timer) { clearInterval(photoIdx.timer); photoIdx.timer = null; }
  }

  function startPhotoTimer() {
    clearPhotoTimer();
    if (!photoIdx.urls.length || photoIdx.urls.length < 2 || photoIdx.paused) return;
    var ms = Math.max(2000, Number(state.settings.slideMs) || 30000);
    photoIdx.timer = setInterval(function () {
      if (document.hidden) return;
      showPhotoAt(photoIdx.index + 1);
    }, ms);
  }

  function updatePhotoCount() {
    var n = photoIdx.urls.length;
    if (el.photoCount) el.photoCount.textContent = n ? ((photoIdx.index + 1) + " / " + n) : "0 / 0";
    if (el.setPhotoCount) el.setPhotoCount.textContent = n ? ("선택된 사진 " + n + "장") : "선택된 사진 없음";
  }

  function updatePlayBtn() {
    if (!el.photoPlay) return;
    var paused = !!photoIdx.paused;
    el.photoPlay.textContent = paused ? "▶" : "⏸";
    el.photoPlay.title = paused ? "이어 보기" : "일시정지";
    el.photoPlay.setAttribute("aria-label", paused ? "이어 보기" : "일시정지");
    el.photoPlay.setAttribute("aria-pressed", paused ? "true" : "false");
  }

  function togglePlay() {
    photoIdx.paused = !photoIdx.paused;
    updatePlayBtn();
    if (photoIdx.paused) clearPhotoTimer();
    else { startPhotoTimer(); toast("슬라이드쇼를 이어서 보여요.", 1800); }
  }

  function showLocalEmptyCard() {
    showStageCard({
      icon: "🖼️",
      title: "태블릿에 있는 가족 사진을 골라 주세요",
      body: "태블릿에 저장한 사진을 고르면 이 자리에 슬라이드쇼로 보여 드려요. 사진은 브라우저 안에서만 쓰고 어디로도 올리지 않아요.",
      hint: "브라우저를 새로고침하면 고른 사진이 풀려요. 늘 켜 두실 거면 홈서버 액자를 쓰거나, 사진을 고른 뒤 화면을 끄지 마세요.",
      actions: [
        { label: "📁 사진 고르기", primary: true, onClick: pickLocalFiles },
        { label: "⚙ 설정 열기", onClick: openSettings }
      ]
    });
  }

  // ------------------------------------------------------------ 무대 3: 감성 배경(시계 중심)

  function showAmbient() {
    el.ambient.hidden = false;
    el.controls.hidden = true;
    el.frame.hidden = true;
    renderAmbient();
  }

  function pendingNames() {
    var out = [];
    var list = office.items || [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      if (it.source === "web") continue;
      if (it.passed) continue;
      if (it.status === "pending" && !it.reply) {
        var nm = NAMES[it.source] || it.source || "비서";
        if (out.indexOf(nm) < 0) out.push(nm);
      }
    }
    return out;
  }

  function officeSummaryLine() {
    var parts = ["🏢 AI 비서실"];
    if (!office.token) {
      parts.push("연결 전 — 오른쪽에서 구글 로그인");
    } else {
      var fresh = office.health && (Date.now() - office.healthAt) < 90000;
      parts.push(fresh && !office.feedError ? "연결됨" : (office.feedError ? "연결 확인 중" : "연결 중"));
      parts.push("최근 대화 " + office.recent.length + "건");
      var pend = pendingNames();
      if (pend.length) parts.push("⏳ " + pend.join("·") + " 답변 준비 중");
      else if (office.activeMeetings.length) parts.push("💬 회의 진행 중");
    }
    return parts.join(" · ");
  }

  function renderAmbient() {
    if (el.ambientClock && !el.ambient.hidden) {
      el.ambientClock.textContent = el.clockHm.textContent;
    }
    if (el.ambientWeather) {
      var line = weatherLine();
      if (state.settings.weatherOn && line) {
        el.ambientWeather.textContent = line + " · " + state.settings.weatherPlace;
        el.ambientWeather.hidden = false;
      } else {
        el.ambientWeather.hidden = true;
      }
    }
    if (el.ambientOffice) el.ambientOffice.textContent = officeSummaryLine();
  }

  // ------------------------------------------------------------ AI 비서실: 인증 · API

  function loadAuth() {
    var cfg = root.AI_OFFICE_CONFIG || {};
    var savedRelay = lsGet(LS_RELAY);
    office.relay = normalizeRelay(savedRelay || cfg.RELAY_URL || DEFAULT_RELAY) || DEFAULT_RELAY;
    var lsTok = lsGet(LS_TOKEN) || lsGet(LS_TOKEN_ALT);
    var ssTok = ssGet(LS_TOKEN);
    office.token = lsTok || ssTok || "";
    if (!lsTok && ssTok) lsSet(LS_TOKEN, ssTok);
    office.email = lsGet(LS_EMAIL);
  }

  function saveToken(tok, email) {
    office.token = tok;
    lsSet(LS_TOKEN, tok);
    ssSet(LS_TOKEN, tok); // 같은 탭에서 전체 비서실(index.html)로 넘어가도 로그인 유지
    if (email) { office.email = email; lsSet(LS_EMAIL, email); }
  }

  function clearToken() {
    office.token = "";
    office.email = "";
    lsRemove(LS_TOKEN);
    lsRemove(LS_TOKEN_ALT);
    lsRemove(LS_EMAIL);
    ssRemove(LS_TOKEN);
  }

  function apiRequest(path, options) {
    options = options || {};
    var usedToken = office.token;
    var headers = { "Authorization": "Bearer " + usedToken };
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body !== null && options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = options.body;
    }
    return fetchWithTimeout(office.relay + path, init, 25000).then(function (resp) {
      return resp.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        if (resp.status === 401) {
          var e401 = new Error("세션이 만료됐어요. 다시 연결해 주세요.");
          e401.unauthorized = true;
          e401.usedToken = usedToken;
          throw e401;
        }
        if (!resp.ok) {
          var detail = data && (data.detail || data.message);
          if (detail && typeof detail !== "string") detail = JSON.stringify(detail);
          throw new Error(detail || ("요청 실패 (" + resp.status + ")"));
        }
        return data;
      });
    });
  }

  // ------------------------------------------------------------ AI 비서실: 상태 배지

  function renderOfficeHead() {
    var h = office.health;
    var fresh = !!(h && (Date.now() - office.healthAt) < 90000);
    var text, cls = "", line;
    var healthInfo = fresh ? ("릴레이 정상 · 비서 " + (h.agents || "?") + "명") : "릴레이 상태 확인 중…";

    if (!office.token) {
      text = "로그인 전"; cls = "";
      line = healthInfo;
    } else if (!fresh) {
      text = "🟡 연결 확인 중"; cls = "wait";
      line = office.feedError ? ("릴레이 응답을 기다려요 — " + office.feedError) : "릴레이에 연결하는 중이에요… (서버가 자는 중이면 30초쯤 걸려요)";
    } else if (office.feedError) {
      text = "🔴 피드 오류"; cls = "bad";
      line = "릴레이는 살아 있는데 대화를 못 불러와요 — " + office.feedError;
    } else {
      text = "🟢 연결됨"; cls = "ok";
      line = "릴레이 v" + (h.version || "?") + " · 비서 " + (h.agents || "?") + "명 · 인증 " + (h.auth_mode || "token") +
        (h.gemini === "enabled" ? " · 제미나이 켜짐" : (h.gemini === "disabled" ? " · 제미나이 꺼짐" : "")) +
        (h.claude_webhook === "enabled" ? " · 클로드 웹훅 켜짐" : "");
    }
    el.officeBadge.textContent = text;
    el.officeBadge.className = "badge" + (cls ? " " + cls : "");
    el.officeSub.textContent = line;

    // 참여자 상태 칩: 진행 중 회의 / 답변 준비 중
    var m = office.activeMeetings.length ? office.activeMeetings[office.activeMeetings.length - 1] : null;
    if (m && m.participants && m.participants.length) {
      var names = [];
      for (var i = 0; i < m.participants.length; i++) names.push(NAMES[m.participants[i]] || m.participants[i]);
      el.chipMeeting.textContent = "💬 " + (m.mode === "free" ? "자유 토론" : "회의") + " 중 · " + names.join("·") +
        " (" + (m.speech_count || 0) + "/" + (m.meeting_turns || 0) + ")";
      el.chipMeeting.hidden = false;
    } else {
      el.chipMeeting.hidden = true;
    }
    var pend = pendingNames();
    if (pend.length) {
      el.chipPending.textContent = "⏳ " + pend.join("·") + " 답변 준비 중";
      el.chipPending.hidden = false;
    } else {
      el.chipPending.hidden = true;
    }
    el.officeChips.hidden = el.chipMeeting.hidden && el.chipPending.hidden;

    updateAuthStateLine();
    if (state.settings && state.settings.photoMode === "clock") renderAmbient();
  }

  function updateAuthStateLine() {
    if (!el.setAuthState) return;
    if (office.token) {
      el.setAuthState.textContent = "로그인됨" + (office.email ? " · " + office.email : "") + " — 세션 토큰이 이 기기의 브라우저에만 저장돼 있어요.";
    } else {
      el.setAuthState.textContent = "로그인 전이에요. 구글 로그인 또는 토큰으로 연결하세요.";
    }
  }

  function fetchHealth() {
    if (document.hidden) return;
    fetchWithTimeout(office.relay + "/healthz", { cache: "no-store" }, 12000).then(function (resp) {
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      return resp.json();
    }).then(function (data) {
      if (data && data.ok) { office.health = data; office.healthAt = Date.now(); }
      else if (office.health && (Date.now() - office.healthAt) > 120000) office.health = null;
      office.healthTried = true;
      renderOfficeHead();
    }).catch(function () {
      office.healthTried = true;
      if (office.health && (Date.now() - office.healthAt) > 120000) office.health = null;
      renderOfficeHead();
    });
  }

  // ------------------------------------------------------------ AI 비서실: 최근 대화(피드)

  function pickRecent(items, n) {
    var out = [];
    var list = items || [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var kind = it.kind || "";
      if (kind === "conclusion" || kind === "summary") continue;
      if (it.source === "web") { out.push(it); continue; }
      if (it.passed) continue;
      if (it.reply || it.status === "pending") out.push(it);
    }
    if (out.length > n) out = out.slice(out.length - n);
    return out;
  }

  function feedSig(list) {
    var rows = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i] || {};
      rows.push([it.id || "", it.source || "", it.status || "", it.passed ? 1 : 0,
        it.message || "", it.reply || "", it.created_at || "", it.replied_at || "",
        (it.attachments || []).length]);
    }
    return JSON.stringify(rows);
  }

  function liveMessageEl(item) {
    var isWeb = item.source === "web";
    var source = item.source || "";
    var name = NAMES[source] || source || "비서";
    var avatar = AVATARS[source] || "🤖";
    var pending = !isWeb && !item.reply && item.status === "pending";
    var text = isWeb ? (item.message || "") : (item.reply || "");
    var cls = "live-msg ";
    if (isWeb) cls += "web";
    else if (source === "click" || source === "muse" || source === "pickle") cls += source;
    else cls += "other";

    var wrap = makeEl("div", cls + (pending ? " pending" : ""));
    var meta = makeEl("div", "lm-meta");
    meta.appendChild(makeEl("span", "lm-who", avatar + " " + name));
    var when = pending ? "" : fmtTime(isWeb ? item.created_at : (item.replied_at || item.created_at));
    meta.appendChild(makeEl("span", "lm-time", when));
    wrap.appendChild(meta);

    var body = makeEl("div", "lm-text" + (pending ? " pending" : ""));
    if (pending) {
      body.textContent = "⏳ 답변 준비 중…";
    } else if ((!text || text === "(첨부 파일)") && item.attachments && item.attachments.length) {
      body.textContent = "📎 첨부 파일 " + item.attachments.length + "개";
    } else {
      body.textContent = text || "";
    }
    wrap.appendChild(body);
    return wrap;
  }

  function paintFeed(list) {
    el.liveFeed.innerHTML = "";
    if (!list.length) {
      el.liveFeed.appendChild(makeEl("div", "live-empty", "아직 대화가 없어요.\n아래 입력창에서 딸깍이에게 말을 걸어 보세요."));
      return;
    }
    for (var i = 0; i < list.length; i++) el.liveFeed.appendChild(liveMessageEl(list[i]));
    el.liveWrap.scrollTop = el.liveWrap.scrollHeight;
  }

  function renderFeedView() {
    var picked = pickRecent(office.items, state.settings.recentCount);
    office.recent = picked;
    var sig = feedSig(picked);
    if (sig === office.sig) return;
    office.sig = sig;
    paintFeed(picked);
    if (state.settings.photoMode === "clock") renderAmbient();
  }

  function applyFeedData(data) {
    office.lastData = data || { items: [], active_meetings: [] };
    office.items = office.lastData.items || [];
    office.activeMeetings = office.lastData.active_meetings || [];
    renderFeedView();
    renderOfficeHead();
  }

  function refreshFeed() {
    if (!office.token || office.polling) return;
    office.polling = true;
    apiRequest("/api/chat/feed").then(function (data) {
      office.polling = false;
      office.feedAt = Date.now();
      office.feedError = "";
      applyFeedData(data);
    }).catch(function (err) {
      office.polling = false;
      if (err && err.unauthorized) {
        if (err.usedToken === office.token) onUnauthorized();
        return;
      }
      office.feedError = (err && err.message) ? err.message : "연결 오류";
      renderOfficeHead();
    });
  }

  function startPolling() {
    stopPolling();
    var sec = Math.max(10, Number(state.settings.pollSec) || 30);
    office.pollTimer = setInterval(function () {
      if (document.hidden || !office.token) return;
      refreshFeed();
      if (Date.now() - office.healthAt > 60000) fetchHealth();
    }, sec * 1000);
  }

  function stopPolling() {
    if (office.pollTimer) { clearInterval(office.pollTimer); office.pollTimer = null; }
  }

  function fetchAgents() {
    if (!office.token) return;
    apiRequest("/api/chat/agents").then(function (data) {
      var list = (data && data.agents) || [];
      for (var i = 0; i < list.length; i++) {
        var a = list[i] || {};
        if (a.source && a.name && !NAMES[a.source]) NAMES[a.source] = a.name;
        if (a.source && !AVATARS[a.source]) AVATARS[a.source] = "🤖";
      }
    }).catch(function () { /* 이름 보강 실패는 무시 */ });
  }

  // ------------------------------------------------------------ AI 비서실: 로그인 · 전환

  function setLoginError(text) {
    if (el.loginError) el.loginError.textContent = text || "";
  }

  function ensureGoogleButton() {
    if (state.googleReady && el.googleBtn.childNodes.length > 0 && !office.token) return;
    var cfg = root.AI_OFFICE_CONFIG || {};
    var clientId = cfg.GOOGLE_CLIENT_ID || "";
    if (!clientId) {
      setLoginError("구글 로그인 설정을 찾을 수 없어요. ⚙ 설정 → 토큰으로 직접 연결을 써 주세요.");
      state.googleReady = true;
      return;
    }
    state.googleTries = 0;
    function tryRender() {
      if (office.token) return;
      if (root.google && root.google.accounts && root.google.accounts.id) {
        try {
          root.google.accounts.id.initialize({ client_id: clientId, callback: onGoogleCredential });
          el.googleBtn.innerHTML = "";
          root.google.accounts.id.renderButton(el.googleBtn, { theme: "outline", size: "large", text: "signin_with", width: 250 });
          state.googleReady = true;
        } catch (e) {
          setLoginError("구글 로그인 버튼을 띄우지 못했어요. ⚙ 설정 → 토큰으로 직접 연결을 써 주세요.");
        }
        return;
      }
      state.googleTries += 1;
      if (state.googleTries > 60) {
        setLoginError("구글 로그인을 불러오지 못했어요. ⚙ 설정 → 토큰으로 직접 연결을 써 주세요.");
        return;
      }
      setTimeout(tryRender, 300);
    }
    tryRender();
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    setLoginError("");
    fetchWithTimeout(office.relay + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: response.credential })
    }, 20000).then(function (resp) {
      return resp.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        if (!resp.ok) {
          var detail = data && (data.detail || data.message);
          if (detail && typeof detail !== "string") detail = JSON.stringify(detail);
          throw new Error(detail || ("로그인 실패 (" + resp.status + ")"));
        }
        return data;
      });
    }).then(function (data) {
      if (!data || !data.session_token) throw new Error("로그인 응답에 토큰이 없어요.");
      saveToken(data.session_token, data.email || "");
      setLoginError("");
      enterOffice();
      toast("🟢 연결됐어요" + (office.email ? " · " + office.email : ""), 2600);
    }).catch(function (err) {
      setLoginError("로그인에 실패했어요: " + (err && err.message ? err.message : "알 수 없는 오류"));
    });
  }

  function enterOffice() {
    el.loginPanel.hidden = true;
    el.liveWrap.hidden = false;
    el.quickForm.hidden = false;
    office.feedError = "";
    office.sig = "";
    el.liveFeed.innerHTML = "";
    el.liveFeed.appendChild(makeEl("div", "live-empty", "대화를 불러오는 중…"));
    renderOfficeHead();
    fetchAgents();
    refreshFeed();
    startPolling();
    if (state.settings.photoMode === "clock") renderAmbient();
  }

  function showLogin(message) {
    stopPolling();
    el.loginPanel.hidden = false;
    el.liveWrap.hidden = true;
    el.quickForm.hidden = true;
    setLoginError(message || "");
    ensureGoogleButton();
    renderOfficeHead();
    if (state.settings.photoMode === "clock") renderAmbient();
  }

  function onUnauthorized() {
    stopPolling();
    clearToken();
    office.feedError = "";
    office.sig = "";
    office.items = [];
    office.activeMeetings = [];
    office.recent = [];
    office.lastData = null;
    showLogin("세션이 만료됐거나 토큰이 올바르지 않아요. 다시 연결해 주세요.");
    toast("세션이 만료됐어요. 다시 연결해 주세요.", 3200);
  }

  function connectWithToken() {
    var tok = (el.manualToken.value || "").trim();
    if (!tok) { toast("토큰을 붙여넣어 주세요.", 2200); return; }
    saveToken(tok, "");
    el.manualToken.value = "";
    setLoginError("");
    enterOffice();
  }

  // ------------------------------------------------------------ AI 비서실: 빠른 명령

  function updateQuickPlaceholder() {
    var t = state.settings.quickTarget;
    el.quickInput.placeholder = t === "muse" ? "뮤즈에게 한마디…" : (t === "both" ? "딸깍이·뮤즈에게 한마디…" : "딸깍이에게 한마디…");
  }

  function updateSendBtn() {
    el.quickSend.disabled = !!office.sending;
    el.quickSend.textContent = office.sending ? "…" : "전송";
  }

  function sendQuick() {
    if (office.sending) return;
    if (!office.token) { toast("먼저 연결해 주세요.", 2200); return; }
    var text = (el.quickInput.value || "").trim();
    if (!text) { toast("보낼 내용을 입력해 주세요.", 2000); el.quickInput.focus(); return; }
    var target = el.quickTarget.value || "click";
    var payload = buildSendPayload(target, text);
    if (!payload) return;
    office.sending = true;
    updateSendBtn();
    apiRequest("/api/chat/send", { method: "POST", body: JSON.stringify(payload) }).then(function () {
      office.sending = false;
      updateSendBtn();
      el.quickInput.value = "";
      toast("✅ 보냈어요 · 답변은 잠시 뒤 여기에 떠요", 2600);
      setTimeout(refreshFeed, 1200);
      setTimeout(refreshFeed, 4000);
    }).catch(function (err) {
      office.sending = false;
      updateSendBtn();
      if (err && err.unauthorized) {
        if (err.usedToken === office.token) onUnauthorized();
        return;
      }
      toast("전송 실패: " + (err && err.message ? err.message : "알 수 없는 오류"), 4200);
    });
  }

  /* 같은 사이트의 index.html·note8.html을 새 탭으로 연다.
     (rel=noopener 없이 window.open — 크롬은 같은 출처 새 탭에 sessionStorage를 복사해
      index.html이 로그인 화면 없이 바로 열릴 수 있다.) */
  function openSameOrigin(href) {
    var w = null;
    try { w = window.open(href, "_blank"); } catch (e) { w = null; }
    if (!w) root.location.href = href;
  }

  // ------------------------------------------------------------ 설정 모달

  function openSettings() {
    syncSettingsForm();
    updateWakeUi();
    el.settingsModal.hidden = false;
  }

  function closeSettings() {
    if (el.settingsModal) el.settingsModal.hidden = true;
  }

  function syncSettingsForm() {
    var s = state.settings;
    var radios = document.getElementsByName("photomode");
    for (var i = 0; i < radios.length; i++) radios[i].checked = (radios[i].value === s.photoMode);
    el.setHomeUrl.value = s.homeUrl;
    el.setSlide.value = String(s.slideMs);
    el.setFit.value = s.fit;
    el.setNightOn.checked = !!s.nightOn;
    el.setNightStart.value = s.nightStart;
    el.setNightEnd.value = s.nightEnd;
    el.setNightDim.value = String(s.nightDim);
    el.setNightDimOut.textContent = s.nightDim + "%";
    el.setShowSeconds.checked = !!s.showSeconds;
    el.setWeatherOn.checked = !!s.weatherOn;
    el.setWeatherPlace.value = s.weatherPlace;
    el.setLat.value = String(s.lat);
    el.setLon.value = String(s.lon);
    el.setPoll.value = String(s.pollSec);
    el.setRecent.value = String(s.recentCount);
    el.setRelay.value = office.relay;
    el.quickTarget.value = s.quickTarget;
    updateAuthStateLine();
    updatePhotoCount();
  }

  function applyAllSettings() {
    applyClockOptions();
    applyNight(true);
    applyFit();
    updateQuickPlaceholder();
    renderWeather();
    applyPhotoMode();
    if (office.token) { office.sig = ""; renderFeedView(); }
  }

  function resetSettings() {
    var ok = true;
    try { ok = root.confirm("사진·화면 설정을 처음 값으로 되돌릴까요? (로그인 토큰은 그대로 둡니다)"); } catch (e) { ok = true; }
    if (!ok) return;
    state.settings = copyDefaults();
    saveSettings();
    syncSettingsForm();
    applyAllSettings();
    toast("설정을 처음 값으로 되돌렸어요. (로그인은 그대로)", 2400);
  }

  function bindSettingsEvents() {
    var radios = document.getElementsByName("photomode");
    for (var i = 0; i < radios.length; i++) {
      radios[i].addEventListener("change", function (ev) {
        if (ev.target && ev.target.checked) setPhotoMode(ev.target.value);
      });
    }

    el.setHomeUrl.addEventListener("change", function () {
      var v = normalizeHomeUrl(el.setHomeUrl.value);
      el.setHomeUrl.value = v;
      state.settings.homeUrl = v;
      saveSettings();
      if (state.settings.photoMode === "home") applyPhotoMode();
      toast("홈서버 주소를 저장했어요.", 1800);
    });

    el.setPickLocal.addEventListener("click", pickLocalFiles);

    el.setSlide.addEventListener("change", function () {
      var v = Number(el.setSlide.value);
      if (SLIDE_OPTIONS.indexOf(v) < 0) v = DEFAULTS.slideMs;
      state.settings.slideMs = v;
      saveSettings();
      if (state.settings.photoMode === "local" && !photoIdx.paused) startPhotoTimer();
    });

    el.setFit.addEventListener("change", function () {
      state.settings.fit = el.setFit.value === "cover" ? "cover" : "contain";
      saveSettings();
      applyFit();
    });

    el.setNightOn.addEventListener("change", function () {
      state.settings.nightOn = !!el.setNightOn.checked;
      saveSettings();
      applyNight(true);
    });
    el.setNightStart.addEventListener("change", function () {
      state.settings.nightStart = /^\d{2}:\d{2}$/.test(el.setNightStart.value) ? el.setNightStart.value : DEFAULTS.nightStart;
      el.setNightStart.value = state.settings.nightStart;
      saveSettings();
      applyNight(true);
    });
    el.setNightEnd.addEventListener("change", function () {
      state.settings.nightEnd = /^\d{2}:\d{2}$/.test(el.setNightEnd.value) ? el.setNightEnd.value : DEFAULTS.nightEnd;
      el.setNightEnd.value = state.settings.nightEnd;
      saveSettings();
      applyNight(true);
    });
    el.setNightDim.addEventListener("input", function () {
      var v = Number(el.setNightDim.value);
      if (!isFinite(v)) v = DEFAULTS.nightDim;
      state.settings.nightDim = Math.min(90, Math.max(20, Math.round(v)));
      el.setNightDimOut.textContent = state.settings.nightDim + "%";
      applyNight(true);
    });
    el.setNightDim.addEventListener("change", function () {
      state.settings.nightDim = Math.min(90, Math.max(20, Math.round(Number(el.setNightDim.value) || DEFAULTS.nightDim)));
      saveSettings();
    });

    el.setShowSeconds.addEventListener("change", function () {
      state.settings.showSeconds = !!el.setShowSeconds.checked;
      saveSettings();
      applyClockOptions();
    });

    el.setWeatherOn.addEventListener("change", function () {
      state.settings.weatherOn = !!el.setWeatherOn.checked;
      saveSettings();
      if (state.settings.weatherOn) { state.weatherNextAt = 0; fetchWeather(); }
      renderWeather();
      if (state.settings.photoMode === "clock") renderAmbient();
    });
    el.setWeatherPlace.addEventListener("change", function () {
      state.settings.weatherPlace = (el.setWeatherPlace.value || "").trim() || DEFAULTS.weatherPlace;
      el.setWeatherPlace.value = state.settings.weatherPlace;
      saveSettings();
      renderWeather();
    });
    function onCoordsChanged() {
      var la = parseFloat(el.setLat.value), lo = parseFloat(el.setLon.value);
      if (!isFinite(la) || la < -90 || la > 90) la = state.settings.lat;
      if (!isFinite(lo) || lo < -180 || lo > 180) lo = state.settings.lon;
      state.settings.lat = la;
      state.settings.lon = lo;
      el.setLat.value = String(la);
      el.setLon.value = String(lo);
      saveSettings();
      state.weatherNextAt = 0;
      fetchWeather();
    }
    el.setLat.addEventListener("change", onCoordsChanged);
    el.setLon.addEventListener("change", onCoordsChanged);

    el.setPoll.addEventListener("change", function () {
      var v = Number(el.setPoll.value);
      if (POLL_OPTIONS.indexOf(v) < 0) v = DEFAULTS.pollSec;
      state.settings.pollSec = v;
      saveSettings();
      if (office.token) startPolling();
      toast("비서실은 " + (v >= 60 ? (v / 60) + "분" : v + "초") + "마다 새 대화를 확인해요.", 2200);
    });

    el.setRecent.addEventListener("change", function () {
      var v = Number(el.setRecent.value);
      if (!isFinite(v)) v = DEFAULTS.recentCount;
      state.settings.recentCount = Math.min(8, Math.max(5, Math.round(v)));
      saveSettings();
      office.sig = "";
      renderFeedView();
    });

    el.setRelay.addEventListener("change", function () {
      var v = normalizeRelay(el.setRelay.value) || DEFAULT_RELAY;
      el.setRelay.value = v;
      office.relay = v;
      lsSet(LS_RELAY, v);
      office.health = null;
      office.healthAt = 0;
      office.sig = "";
      fetchHealth();
      if (office.token) refreshFeed();
      toast("릴레이 주소를 저장했어요.", 1800);
    });

    el.setLogout.addEventListener("click", function () {
      stopPolling();
      clearToken();
      office.feedError = "";
      office.sig = "";
      office.items = [];
      office.activeMeetings = [];
      office.recent = [];
      office.lastData = null;
      showLogin("");
      closeSettings();
      toast("로그아웃했어요.", 2200);
    });

    el.setReset.addEventListener("click", resetSettings);

    el.settingsClose.addEventListener("click", closeSettings);
    el.settingsBackdrop.addEventListener("click", closeSettings);
  }

  // ------------------------------------------------------------ DOM 참조 · 이벤트

  function grabElements() {
    var ids = [
      "app", "brand-mode", "clock-hm", "clock-sec", "clock-date", "weather", "weather-icon", "weather-temp",
      "weather-desc", "weather-pop", "weather-hl", "weather-place", "fs-btn", "settings-btn",
      "stage", "stage-photos", "photo-a", "photo-b", "stage-frame", "stage-ambient", "ambient-clock",
      "ambient-date", "ambient-weather", "ambient-office", "stage-card", "card-icon", "card-title",
      "card-body", "card-hint", "card-actions", "stage-loading", "stage-open-ext", "stage-controls",
      "photo-prev", "photo-play", "photo-next", "photo-count", "photo-pick", "photo-fs",
      "office-badge", "office-sub", "office-chips", "chip-meeting", "chip-pending",
      "login-panel", "google-btn", "login-error", "manual-token", "manual-connect",
      "live-wrap", "live-feed", "open-room-btn", "open-note8-btn", "wake-hint",
      "quick-form", "quick-target", "quick-input", "quick-send",
      "night-dim", "toast", "settings-modal", "settings-backdrop", "settings-close",
      "set-home-url", "set-pick-local", "set-photo-count", "set-slide", "set-fit",
      "set-night-on", "set-night-start", "set-night-end", "set-night-dim", "set-night-dim-out",
      "set-show-seconds", "set-weather-on", "set-weather-place", "set-lat", "set-lon",
      "set-poll", "set-recent", "set-relay", "set-auth-state", "set-logout", "set-reset",
      "wake-status-line", "local-file-input"
    ];
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var key = id.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); });
      el[key] = $(id);
    }
    // 코드에서 짧게 부르는 이름들
    el.frame = el.stageFrame;
    el.photos = el.stagePhotos;
    el.ambient = el.stageAmbient;
    el.card = el.stageCard;
    el.loading = el.stageLoading;
    el.extBtn = el.stageOpenExt;
    el.controls = el.stageControls;
    el.fileInput = el.localFileInput;
  }

  function bindEvents() {
    el.settingsBtn.addEventListener("click", openSettings);
    el.fsBtn.addEventListener("click", toggleFullscreen);
    el.photoFs.addEventListener("click", toggleFullscreen);
    document.addEventListener("fullscreenchange", updateFsUi);
    document.addEventListener("webkitfullscreenchange", updateFsUi);

    el.photoPrev.addEventListener("click", function () { goPhoto(-1); });
    el.photoNext.addEventListener("click", function () { goPhoto(1); });
    el.photoPlay.addEventListener("click", togglePlay);
    el.photoPick.addEventListener("click", pickLocalFiles);
    el.fileInput.addEventListener("change", function () {
      if (el.fileInput.files && el.fileInput.files.length) setLocalFiles(el.fileInput.files);
    });

    el.extBtn.addEventListener("click", function () {
      var url = normalizeHomeUrl(state.settings.homeUrl);
      if (url) openExternal(url);
    });

    el.manualConnect.addEventListener("click", connectWithToken);
    el.manualToken.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); connectWithToken(); }
    });

    el.quickTarget.addEventListener("change", function () {
      var v = el.quickTarget.value;
      if (["click", "muse", "both"].indexOf(v) < 0) v = "click";
      state.settings.quickTarget = v;
      saveSettings();
      updateQuickPlaceholder();
    });
    el.quickForm.addEventListener("submit", function (ev) { ev.preventDefault(); sendQuick(); });

    el.openRoomBtn.addEventListener("click", function () { openSameOrigin("index.html"); });
    el.openNote8Btn.addEventListener("click", function () { openSameOrigin("note8.html"); });

    root.addEventListener("resize", updateViewport);
    root.addEventListener("orientationchange", function () { setTimeout(updateViewport, 250); });
    if (root.visualViewport) {
      root.visualViewport.addEventListener("resize", updateViewport);
      root.visualViewport.addEventListener("scroll", updateViewport);
    }

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (office.token) refreshFeed();
      if (Date.now() - office.healthAt > 60000) fetchHealth();
      if (Date.now() >= state.weatherNextAt) fetchWeather();
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && el.settingsModal && !el.settingsModal.hidden) closeSettings();
    });

    bindSettingsEvents();
  }

  // ------------------------------------------------------------ 시작

  function init() {
    grabElements();
    state.settings = loadSettings();
    loadAuth();

    bindEvents();
    syncSettingsForm();

    applyClockOptions();
    tickClock();
    setInterval(tickClock, 1000);

    updateViewport();
    applyNight(true);
    applyFit();
    updateQuickPlaceholder();
    updateSendBtn();
    updateFsUi();

    setupWakeLock();

    renderWeather();
    fetchHealth();
    office.healthTimer = setInterval(fetchHealth, 60000);

    fetchWeather();
    applyPhotoMode();

    if (office.token) enterOffice();
    else showLogin("");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

})(typeof window !== "undefined" ? window : this);
