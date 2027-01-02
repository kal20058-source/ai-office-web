/* 딸깍·뮤즈 명령창 — 노트8(안드로이드 9, 구형 크롬) 호환을 위해 ES5 문법만 쓴다.
   - optional chaining(?.) / nullish(??) / 템플릿 리터럴 / 화살표 함수 미사용
   - 100vh(#app) + 내부 #feed overflow-y:auto 스크롤
   - AI 비서실(ai-office-relay)의 기존 엔드포인트·인증(Authorization: Bearer <세션 토큰>)을 그대로 쓴다. */
(function (root) {
  "use strict";

  var DEFAULT_RELAY = "https://ai-office-relay-nzzv.onrender.com";
  var KEY_TOKEN = "ai-office-session";          // index.html의 sessionStorage 키와 같은 이름(같은 탭 이동 시 바로 연결)
  var KEY_RELAY = "ai-office-relay-url";
  var KEY_TARGET = "ai-office-note8-target";
  var KEY_SHOW_ALL = "ai-office-note8-show-all";
  var POLL_MS = 5000;
  var NEAR_BOTTOM_PX = 120;

  var NAMES = {
    web: "나", click: "딸깍이", muse: "뮤즈", pickle: "피클", rok: "록비서",
    butjjang: "붓짱", bird: "버드", gemini: "제미나이", claude: "클로드", gpt: "챗지피티"
  };
  var AVATARS = {
    web: "👤", click: "🟠", muse: "🟣", pickle: "🟢", rok: "🔵",
    butjjang: "🌸", bird: "🐦", gemini: "🔷", claude: "🧡", gpt: "🤖"
  };
  var TARGET_LABELS = { click: "딸깍이", muse: "뮤즈", both: "딸깍이와 뮤즈" };
  var TARGET_SENTENCE = { click: "딸깍이에게 1:1 지시", muse: "뮤즈에게 1:1 지시", both: "딸깍이·뮤즈에게 동시 지시" };

  // ------------------------------------------------------------ 순수 함수 (테스트 대상)

  /* 대상 탭 값(click | muse | both)을 relay /api/chat/send payload로 바꾼다.
     - click / muse: 기존 ai-office-web의 1:1 전송과 같은 모양(participants 1명, meeting_turns 1, target 지정)
     - both: click + muse를 참가자로 한 자유 토론 1회씩(meeting_turns 2) — 두 비서에게 동시에 전달된다. */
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

  /* 기본(대화만): 나 · 딸깍이 · 뮤즈의 대화만 깔끔하게.
     전체 보기: 다른 비서의 답변·패스·결론/요약 카드까지. */
  function isItemVisible(item, showAll) {
    if (!item) return false;
    var kind = item.kind || "";
    if (kind === "conclusion" || kind === "summary") return !!showAll;
    if (item.source === "web") return true;
    if (!showAll) {
      if (item.source !== "click" && item.source !== "muse") return false;
      if (item.passed) return false;
      if (item.reply) return true;
      return item.status === "pending";
    }
    if (item.passed) return true;
    if (item.reply) return true;
    return item.status === "pending";
  }

  function filterItems(items, showAll) {
    var out = [];
    var list = items || [];
    for (var i = 0; i < list.length; i++) {
      if (isItemVisible(list[i], showAll)) out.push(list[i]);
    }
    return out;
  }

  var exported = {
    buildSendPayload: buildSendPayload,
    isItemVisible: isItemVisible,
    filterItems: filterItems,
    DEFAULT_RELAY: DEFAULT_RELAY
  };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  if (root) root.AIOfficeNote8 = exported;

  // DOM 없는 곳(문법·payload 단위 테스트)에서는 여기서 끝난다.
  if (typeof document === "undefined") return;

  // ------------------------------------------------------------ DOM 앱

  function $(id) { return document.getElementById(id); }

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var now = new Date();
    var hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return hm;
    }
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + hm;
  }

  function lsGet(key) {
    try { return window.localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function lsSet(key, val) {
    try { window.localStorage.setItem(key, val); } catch (e) { /* 저장소 막힘 */ }
  }
  function lsRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* 저장소 막힘 */ }
  }
  function ssGet(key) {
    try { return window.sessionStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function ssSet(key, val) {
    try { window.sessionStorage.setItem(key, val); } catch (e) { /* 저장소 막힘 */ }
  }
  function ssRemove(key) {
    try { window.sessionStorage.removeItem(key); } catch (e) { /* 저장소 막힘 */ }
  }

  var state = {
    token: "",
    relay: DEFAULT_RELAY,
    target: "click",
    showAll: false,
    sending: false,
    polling: false,
    pollAgain: false,
    pollAgainForce: false,
    timer: null,
    items: [],
    statusTimer: null,
    toastTimer: null,
    email: ""
  };

  var feedState = { nodes: {}, prevKeys: {}, initialized: false, forceScroll: false };

  var googleReady = false;
  var googleTries = 0;

  function config() { return window.AI_OFFICE_CONFIG || {}; }

  function normalizeRelay(url) {
    var u = String(url === null || url === undefined ? "" : url).trim();
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    u = u.replace(/\/+$/, "");
    return u;
  }

  function loadSettings() {
    var cfg = config();
    var savedRelay = lsGet(KEY_RELAY);
    state.relay = normalizeRelay(savedRelay || cfg.RELAY_URL || DEFAULT_RELAY) || DEFAULT_RELAY;
    // 기존 AI 비서실(index.html)의 세션 토큰(sessionStorage 'ai-office-session')도 그대로 읽는다.
    var lsTok = lsGet(KEY_TOKEN) || lsGet("ai-office-token");
    var ssTok = ssGet(KEY_TOKEN);
    state.token = lsTok || ssTok || "";
    // AI 비서실에서 같은 탭으로 넘어온 토큰은 노트8(localStorage)에도 남겨 홈 화면 바로가기에서도 이어지게 한다.
    if (!lsTok && ssTok) lsSet(KEY_TOKEN, ssTok);
    var savedTarget = lsGet(KEY_TARGET);
    if (savedTarget === "click" || savedTarget === "muse" || savedTarget === "both") state.target = savedTarget;
    state.showAll = lsGet(KEY_SHOW_ALL) === "1";
  }

  function saveToken(tok) {
    state.token = tok;
    lsSet(KEY_TOKEN, tok);
    ssSet(KEY_TOKEN, tok); // 같은 탭에서 'AI 비서실 열기'로 이동해도 로그인 유지
  }

  function clearToken() {
    state.token = "";
    state.email = "";
    lsRemove(KEY_TOKEN);
    lsRemove("ai-office-token");
    ssRemove(KEY_TOKEN);
  }

  function parseJson(text) {
    try { return text ? JSON.parse(text) : {}; } catch (e) { return {}; }
  }

  function apiRequest(path, options) {
    options = options || {};
    var usedToken = state.token;
    var headers = { "Authorization": "Bearer " + usedToken };
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body !== null && options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = options.body;
    }
    return fetch(state.relay + path, init).then(function (resp) {
      return resp.text().then(function (text) {
        var data = parseJson(text);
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

  // ------------------------------------------------------------ 토스트 · 상태줄

  function toast(text, ms) {
    var t = $("toast");
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      t.hidden = true;
      state.toastTimer = null;
    }, ms || 2600);
  }

  function defaultStatusText() {
    if (!state.token) return "⚪ 연결 전";
    var pending = [];
    for (var i = 0; i < state.items.length; i++) {
      var it = state.items[i];
      if ((it.source === "click" || it.source === "muse") && it.status === "pending" && !it.passed) {
        var nm = NAMES[it.source] || it.source;
        if (pending.indexOf(nm) < 0) pending.push(nm);
      }
    }
    if (pending.length) return "⏳ " + pending.join("·") + " 답변 준비 중…";
    return "🟢 " + (TARGET_SENTENCE[state.target] || "") + " · 새 글 5초마다";
  }

  function updateStatusDefault() {
    if (state.statusTimer) return; // 일시 메시지가 떠 있는 동안은 그대로 둔다
    var el = $("status-text");
    if (el) el.textContent = defaultStatusText();
  }

  function setTransientStatus(text, ms) {
    var el = $("status-text");
    if (!el) return;
    if (state.statusTimer) { clearTimeout(state.statusTimer); state.statusTimer = null; }
    el.textContent = text;
    state.statusTimer = setTimeout(function () {
      state.statusTimer = null;
      updateStatusDefault();
    }, ms || 3000);
  }

  // ------------------------------------------------------------ 대상 탭 · 전체 보기

  function renderTargetTabs() {
    var tabs = document.querySelectorAll(".target-tab");
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute("data-target") === state.target;
      tabs[i].className = "target-tab" + (on ? " on" : "");
      tabs[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    var sendBtn = $("send-btn");
    if (sendBtn) sendBtn.setAttribute("aria-label", (TARGET_LABELS[state.target] || "") + "에게 전송");
    updateStatusDefault();
  }

  function setTarget(target) {
    if (target !== "click" && target !== "muse" && target !== "both") return;
    state.target = target;
    lsSet(KEY_TARGET, target);
    renderTargetTabs();
  }

  function renderShowAllBtn() {
    var b = $("show-all-btn");
    if (!b) return;
    b.setAttribute("aria-pressed", state.showAll ? "true" : "false");
    b.textContent = state.showAll ? "✓ 전체 보기 중" : "전체 보기";
  }

  function toggleShowAll() {
    state.showAll = !state.showAll;
    lsSet(KEY_SHOW_ALL, state.showAll ? "1" : "0");
    renderShowAllBtn();
    renderFeed({ items: state.items }, false);
    toast(state.showAll ? "전체 보기: 모든 비서와 카드까지 표시" : "대화만 보기로 돌아왔어요", 2300);
  }

  // ------------------------------------------------------------ 말풍선 만들기

  function makeEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== null && text !== undefined) el.textContent = text;
    return el;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  var MENTION_RE = /@(?:딸깍이|딸깍|클릭|뮤즈|피클|땡스|록비서|붓짱|버드|제미나이|클로드|챗지피티|chatgpt|click|muse|pickle|rok|butjjang|bird|gemini|claude|gpt)/gi;

  function highlightMentions(text) {
    return escapeHtml(text).replace(MENTION_RE, '<mark class="mention">$&</mark>');
  }

  function agentClass(source) {
    if (source === "web") return "web";
    if (source === "click" || source === "muse") return source;
    return "other";
  }

  function approvalText(value) {
    if (value === true) return "필요";
    if (typeof value === "string" && value.trim()) return value;
    return "불필요";
  }

  function conclusionCard(item) {
    var c = item.conclusion || {};
    var card = makeEl("div", "card conclusion-card");
    card.appendChild(makeEl("div", "card-title", "📌 결론 카드 · " + fmtTime(item.created_at)));
    var owners = c.owners || {};
    var ownerNames = [];
    for (var k in owners) {
      if (Object.prototype.hasOwnProperty.call(owners, k)) ownerNames.push(k + "=" + owners[k]);
    }
    var bodyText = "결정된 것: " + ((c.decided || []).join(" / ") || "없음") +
      "\n보류된 것: " + ((c.held || []).join(" / ") || "없음") +
      "\n담당자: " + (ownerNames.join(", ") || "없음") +
      "\n대표님 승인 필요: " + approvalText(c.approval_needed);
    card.appendChild(makeEl("div", "card-body", bodyText));
    return card;
  }

  function summaryCard(item) {
    var card = makeEl("div", "card summary-card");
    card.appendChild(makeEl("div", "card-title", item.reply ? ("📝 대화 요약 · " + fmtTime(item.replied_at)) : "📝 요약 준비 중…"));
    if (item.reply) card.appendChild(makeEl("div", "card-body", item.reply));
    return card;
  }

  function passLine(item) {
    return makeEl("div", "pass-line", (NAMES[item.source] || item.source || "비서") + " 패스");
  }

  function elementForItem(item) {
    if (item.kind === "conclusion") return conclusionCard(item);
    if (item.kind === "summary") return summaryCard(item);
    if (item.passed && item.source !== "web") return passLine(item);

    var isWeb = item.source === "web";
    var cls = agentClass(item.source);
    var name = NAMES[item.source] || item.source || "비서";
    var avatar = AVATARS[item.source] || "🤖";
    var text = isWeb ? (item.message || "") : (item.reply || "");
    var pending = !isWeb && !item.reply && item.status === "pending";

    var wrap = makeEl("div", "msg " + cls);
    var meta = makeEl("div", "meta");
    if (pending) {
      meta.textContent = avatar + " " + name;
    } else {
      meta.textContent = avatar + " " + name + " · " + fmtTime(isWeb ? item.created_at : (item.replied_at || item.created_at));
    }
    if (item.visibility === "private") meta.textContent += " 🔒";
    wrap.appendChild(meta);

    var bubble = makeEl("div", "bubble" + (pending ? " pending" : ""));
    if (pending) {
      bubble.textContent = "⏳ 답변 준비 중…";
    } else {
      var quote = item.reply_quote;
      if (quote && quote.text) {
        bubble.appendChild(makeEl("span", "quote", "↩ " + (quote.name || "") + ": " + quote.text));
      }
      if (text) {
        var textSpan = document.createElement("span");
        textSpan.innerHTML = highlightMentions(text);
        bubble.appendChild(textSpan);
      }
      var atts = item.attachments || [];
      for (var i = 0; i < atts.length; i++) {
        var a = atts[i] || {};
        var link = makeEl("a", "att", "📎 " + (a.filename || "첨부"));
        link.href = state.relay + (a.url || "");
        link.target = "_blank";
        link.rel = "noopener";
        bubble.appendChild(link);
      }
    }
    wrap.appendChild(bubble);
    return wrap;
  }

  // ------------------------------------------------------------ 피드 (ID 기반 증분 갱신)

  function itemKey(item, index) {
    return (item && item.id !== null && item.id !== undefined) ? ("id:" + item.id) : ("idx:" + index);
  }

  function itemSig(item) {
    return JSON.stringify([
      item.kind || "", item.source || "", item.message || "", item.reply || "",
      item.passed ? 1 : 0, item.status || "", item.turn_index || 0, item.meeting_turns || 0,
      item.mode || "", item.visibility || "", item.reply_to || "", item.reply_quote || null,
      item.attachments || [], item.created_at || "", item.replied_at || "", item.conclusion || null
    ]);
  }

  function showNewMsg() { var b = $("new-msg-btn"); if (b) b.hidden = false; }
  function hideNewMsg() { var b = $("new-msg-btn"); if (b) b.hidden = true; }

  function resetFeed() {
    feedState.nodes = {};
    feedState.prevKeys = {};
    feedState.initialized = false;
    feedState.forceScroll = false;
    var feed = $("feed");
    if (feed) feed.innerHTML = "";
    hideNewMsg();
  }

  function feedNearBottom(feed) {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= NEAR_BOTTOM_PX;
  }

  function scrollFeedToBottom(smooth) {
    var feed = $("feed");
    if (!feed) return;
    if (smooth && feed.scrollTo) {
      try { feed.scrollTo({ top: feed.scrollHeight, behavior: "smooth" }); return; } catch (e) { /* 구형 크롬 */ }
    }
    feed.scrollTop = feed.scrollHeight;
  }

  function renderFeed(data, forceBottom) {
    state.items = (data && data.items) || [];
    var feed = $("feed");
    if (!feed) return;
    if (forceBottom) feedState.forceScroll = true;

    var prevScrollTop = feed.scrollTop;
    var wasNearBottom = !feedState.initialized || feedState.forceScroll || feedNearBottom(feed);

    var desired = [];
    for (var i = 0; i < state.items.length; i++) {
      var it = state.items[i];
      if (!isItemVisible(it, state.showAll)) continue;
      desired.push({ key: itemKey(it, i), sig: itemSig(it), item: it });
    }

    var desiredMap = {};
    var newKeys = [];
    for (var j = 0; j < desired.length; j++) {
      desiredMap[desired[j].key] = true;
      if (!feedState.prevKeys[desired[j].key]) newKeys.push(desired[j].key);
    }

    // 사라진 항목 제거
    var oldKeys = Object.keys(feedState.nodes);
    for (var k = 0; k < oldKeys.length; k++) {
      if (!desiredMap[oldKeys[k]]) {
        var gone = feedState.nodes[oldKeys[k]];
        if (gone && gone.el && gone.el.parentNode) gone.el.parentNode.removeChild(gone.el);
        delete feedState.nodes[oldKeys[k]];
      }
    }

    // 유지 / 변경분만 교체 / 새 항목 추가 (바뀌지 않은 말풍선은 DOM을 건드리지 않는다)
    var ordered = [];
    for (var d = 0; d < desired.length; d++) {
      var want = desired[d];
      var node = feedState.nodes[want.key];
      if (node && node.sig !== want.sig) {
        var fresh = elementForItem(want.item);
        if (node.el.parentNode) node.el.parentNode.replaceChild(fresh, node.el);
        node.el = fresh;
        node.sig = want.sig;
      } else if (!node) {
        node = { el: elementForItem(want.item), sig: want.sig };
        feedState.nodes[want.key] = node;
      }
      ordered.push(node.el);
    }

    // 순서가 어긋난 자리만 제자리로
    for (var o = 0; o < ordered.length; o++) {
      var curEl = feed.children[o];
      if (curEl !== ordered[o]) feed.insertBefore(ordered[o], curEl || null);
    }
    while (feed.children.length > ordered.length) {
      feed.removeChild(feed.lastChild);
    }

    if (wasNearBottom) {
      feed.scrollTop = feed.scrollHeight;
      hideNewMsg();
    } else {
      feed.scrollTop = prevScrollTop;
      if (newKeys.length) showNewMsg();
    }

    feedState.forceScroll = false;
    feedState.prevKeys = desiredMap;
    feedState.initialized = true;
    updateStatusDefault();
  }

  function refreshFeed(forceBottom) {
    if (!state.token) return;
    if (state.polling) {
      state.pollAgain = true;
      if (forceBottom) state.pollAgainForce = true;
      return;
    }
    state.polling = true;
    apiRequest("/api/chat/feed").then(function (data) {
      state.polling = false;
      renderFeed(data, !!forceBottom);
      if (state.pollAgain) {
        var againForce = state.pollAgainForce;
        state.pollAgain = false;
        state.pollAgainForce = false;
        refreshFeed(againForce);
      }
    }).catch(function (err) {
      state.polling = false;
      if (err && err.unauthorized) {
        // 설정에서 토큰을 바꾸는 중 예전 토큰 응답이 늦게 401로 올 수 있다 — 지금 토큰의 401만 만료로 처리
        if (err.usedToken === state.token) onUnauthorized();
        return;
      }
      setTransientStatus("⚠️ 연결 확인 중… " + (err && err.message ? err.message : ""), 4000);
    });
  }

  // ------------------------------------------------------------ 연결 · 구글 로그인

  function showConnectError(text) {
    var el = $("connect-error");
    if (el) el.textContent = text || "";
  }

  function ensureGoogleButton() {
    var holder = $("google-btn");
    if (!holder) return;
    if (googleReady && holder.childNodes.length > 0) return;
    var cfg = config();
    var clientId = cfg.GOOGLE_CLIENT_ID || "";
    if (!clientId) {
      showConnectError("구글 로그인 설정을 찾을 수 없어요. ⚙️ 설정에서 토큰으로 연결해 주세요.");
      return;
    }
    googleTries = 0;
    function tryRender() {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        try {
          window.google.accounts.id.initialize({ client_id: clientId, callback: onGoogleCredential });
          holder.innerHTML = "";
          window.google.accounts.id.renderButton(holder, {
            theme: "outline", size: "large", text: "signin_with", width: 270
          });
          googleReady = true;
        } catch (e) {
          showConnectError("구글 로그인 버튼을 띄우지 못했어요. ⚙️ 설정에서 토큰으로 연결해 주세요.");
        }
        return;
      }
      googleTries += 1;
      if (googleTries > 60) {
        showConnectError("구글 로그인을 불러오지 못했어요. ⚙️ 설정에서 토큰으로 연결해 주세요.");
        return;
      }
      setTimeout(tryRender, 300);
    }
    tryRender();
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    showConnectError("");
    setTransientStatus("구글 로그인 확인 중…", 8000);
    var body = JSON.stringify({ id_token: response.credential });
    fetch(state.relay + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body
    }).then(function (resp) {
      return resp.text().then(function (text) {
        var data = parseJson(text);
        if (!resp.ok) {
          var detail = data && (data.detail || data.message);
          if (detail && typeof detail !== "string") detail = JSON.stringify(detail);
          throw new Error(detail || ("로그인 실패 (" + resp.status + ")"));
        }
        return data;
      });
    }).then(function (data) {
      if (!data || !data.session_token) throw new Error("로그인 응답에 토큰이 없어요.");
      saveToken(data.session_token);
      state.email = data.email || "";
      showConnectError("");
      if (state.statusTimer) { clearTimeout(state.statusTimer); state.statusTimer = null; }
      enterRoom();
      setTransientStatus("🟢 연결됨" + (state.email ? " · " + state.email : ""), 3000);
    }).catch(function (err) {
      showConnectError("로그인에 실패했어요: " + (err && err.message ? err.message : "알 수 없는 오류"));
      updateStatusDefault();
    });
  }

  function enterRoom() {
    $("connect-panel").hidden = true;
    $("feed-wrap").hidden = false;
    $("quick-row").hidden = false;
    $("composer").hidden = false;
    $("show-all-btn").hidden = false;
    resetFeed();
    renderShowAllBtn();
    updateViewport();
    refreshFeed(true);
    startPolling();
  }

  function showConnect() {
    stopPolling();
    $("feed-wrap").hidden = true;
    $("quick-row").hidden = true;
    $("composer").hidden = true;
    $("show-all-btn").hidden = true;
    $("connect-panel").hidden = false;
    hideNewMsg();
    if (state.statusTimer) { clearTimeout(state.statusTimer); state.statusTimer = null; }
    updateStatusDefault();
    ensureGoogleButton();
    updateViewport();
  }

  function onUnauthorized() {
    stopPolling();
    clearToken();
    showConnect();
    showConnectError("세션이 만료됐어요. 구글 계정으로 다시 연결하거나 ⚙️ 설정에서 새 토큰을 입력해 주세요.");
  }

  function startPolling() {
    stopPolling();
    state.timer = setInterval(function () {
      if (document.hidden) return;
      refreshFeed(false);
    }, POLL_MS);
  }

  function stopPolling() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }

  // ------------------------------------------------------------ 전송

  function updateSendButton() {
    var btn = $("send-btn");
    if (!btn) return;
    btn.disabled = !!state.sending;
    btn.textContent = state.sending ? "…" : "전송";
  }

  function sendCurrent() {
    if (state.sending) return;
    if (!state.token) {
      toast("먼저 연결해 주세요.", 2400);
      showConnect();
      return;
    }
    var input = $("input");
    if (!input) return;
    var text = (input.value || "").trim();
    if (!text) {
      toast("보낼 내용을 입력해 주세요.", 2200);
      input.focus();
      return;
    }
    var payload = buildSendPayload(state.target, text);
    if (!payload) return;
    state.sending = true;
    updateSendButton();
    stopMic();
    apiRequest("/api/chat/send", { method: "POST", body: JSON.stringify(payload) }).then(function () {
      state.sending = false;
      updateSendButton();
      input.value = "";
      input.focus();
      feedState.forceScroll = true;
      refreshFeed(true);
      setTransientStatus("✅ 보냈어요 · 답변은 최대 5분쯤 걸릴 수 있어요", 3200);
    }).catch(function (err) {
      state.sending = false;
      updateSendButton();
      if (err && err.unauthorized) {
        if (err.usedToken === state.token) onUnauthorized();
        return;
      }
      toast("전송 실패: " + (err && err.message ? err.message : "알 수 없는 오류"), 4200);
    });
  }

  // ------------------------------------------------------------ 자주 쓰는 버튼

  function fillQuick(text) {
    var input = $("input");
    if (!input) return;
    var cur = (input.value || "").replace(/\s+$/, "");
    input.value = cur ? (cur + " " + text) : text;
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* 무시 */ }
    toast("입력창에 채웠어요. [전송]을 누르면 보내집니다.", 2600);
  }

  // ------------------------------------------------------------ 음성 입력 (마이크)

  var SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  var micRec = null;
  var micListening = false;
  var micPending = false;
  var micBaseText = "";

  var MIC_FALLBACK = "삼성/구글 키보드 마이크를 눌러 말씀해 주세요.";

  function micSetListening(on) {
    micListening = on;
    var btn = $("mic-btn");
    if (!btn) return;
    btn.className = on ? "listening" : "";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.textContent = on ? "⏹" : "🎙️";
    btn.title = on ? "듣는 중… 다시 누르면 멈춥니다" : "음성 입력 (마이크)";
  }

  function micJoin(base, spoken) {
    var a = String(base || "").replace(/\s+$/, "");
    var b = String(spoken || "").replace(/^\s+/, "");
    if (!b) return base;
    return a ? (a + " " + b) : b;
  }

  function stopMic() {
    if (!micRec) { micPending = false; return; }
    try {
      if (micListening) micRec.stop();
      else micRec.abort();
    } catch (e) { /* 이미 끝난 인식 */ }
  }

  function startMic() {
    var rec = new SpeechRecognitionCtor();
    micRec = rec;
    micPending = true;
    rec.lang = "ko-KR";
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;

    var input = $("input");
    micBaseText = input ? input.value : "";

    rec.onstart = function () {
      micPending = false;
      micSetListening(true);
      toast("🎙️ 듣고 있어요. 말씀하세요. (다시 누르면 멈춤)", 2200);
    };
    rec.onresult = function (event) {
      var finalText = "";
      var interimText = "";
      for (var i = 0; i < event.results.length; i++) {
        var transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += transcript;
        else interimText += transcript;
      }
      var el = $("input");
      if (el) el.value = micJoin(micBaseText, finalText + interimText);
    };
    rec.onerror = function (event) {
      micPending = false;
      micSetListening(false);
      var err = event.error;
      if (err === "not-allowed" || err === "service-not-allowed") {
        toast(MIC_FALLBACK, 3800);
      } else if (err === "no-speech") {
        toast("말소리가 들리지 않았어요. 다시 눌러 말씀해 주세요.", 2600);
      } else if (err === "audio-capture") {
        toast("마이크를 찾을 수 없어요. 연결을 확인해 주세요.", 3200);
      } else if (err === "network") {
        toast("음성 인식을 쓸 수 없어요. " + MIC_FALLBACK, 3800);
      } else if (err !== "aborted") {
        toast("음성 입력이 중단됐어요. 다시 시도해 주세요.", 2600);
      }
    };
    rec.onend = function () {
      micPending = false;
      micRec = null;
      micSetListening(false);
      var el = $("input");
      if (el) el.focus();
    };
    try {
      rec.start();
    } catch (e) {
      micPending = false;
      micRec = null;
      micSetListening(false);
      toast(MIC_FALLBACK, 3600);
    }
  }

  function onMicClick() {
    if (!SpeechRecognitionCtor) {
      toast(MIC_FALLBACK, 3600);
      return;
    }
    if (micListening || micPending) { stopMic(); return; }
    startMic();
  }

  // ------------------------------------------------------------ 설정 시트

  function openSettings() {
    var sheet = $("settings-sheet");
    if (!sheet) return;
    $("set-relay").value = state.relay;
    $("set-token").value = state.token;
    var st = $("set-token-state");
    if (st) st.textContent = state.token ? "현재 토큰이 저장되어 있어요 (가려서 표시)." : "저장된 토큰이 없어요.";
    sheet.hidden = false;
    updateViewport();
  }

  function closeSettings() {
    var sheet = $("settings-sheet");
    if (sheet) sheet.hidden = true;
  }

  function saveSettings() {
    var relay = normalizeRelay($("set-relay").value) || DEFAULT_RELAY;
    var tok = ($("set-token").value || "").trim();
    state.relay = relay;
    lsSet(KEY_RELAY, relay);
    if (tok && tok !== state.token) saveToken(tok);
    else if (!tok && state.token) clearToken();
    closeSettings();
    if (state.token) {
      resetFeed();
      enterRoom();
    } else {
      showConnect();
    }
    toast("설정을 저장했어요.", 2000);
  }

  function clearSavedToken() {
    clearToken();
    var tokEl = $("set-token");
    if (tokEl) tokEl.value = "";
    var st = $("set-token-state");
    if (st) st.textContent = "저장된 토큰이 없어요.";
    closeSettings();
    showConnect();
    toast("토큰을 지웠어요.", 2000);
  }

  // ------------------------------------------------------------ 화면 높이 (키보드 대응)

  function updateViewport() {
    var h = window.innerHeight || document.documentElement.clientHeight || 0;
    var vv = window.visualViewport;
    if (vv && vv.height) h = vv.height; // 키보드가 올라오면 visualViewport가 줄어든다
    if (h > 120) {
      var app = $("app");
      if (app) app.style.height = Math.round(h) + "px";
    }
  }

  function onViewportChange() {
    updateViewport();
    var feed = $("feed");
    if (feed && feedState.initialized && feedNearBottom(feed)) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  // ------------------------------------------------------------ 이벤트 연결 · 시작

  function bindEvents() {
    var tabs = document.querySelectorAll(".target-tab");
    for (var i = 0; i < tabs.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () { setTarget(btn.getAttribute("data-target")); });
      })(tabs[i]);
    }

    $("settings-btn").addEventListener("click", openSettings);
    $("settings-backdrop").addEventListener("click", closeSettings);
    $("set-close").addEventListener("click", closeSettings);
    $("set-save").addEventListener("click", saveSettings);
    $("set-clear-token").addEventListener("click", clearSavedToken);
    $("connect-settings-btn").addEventListener("click", openSettings);
    $("show-all-btn").addEventListener("click", toggleShowAll);

    $("new-msg-btn").addEventListener("click", function () {
      hideNewMsg();
      scrollFeedToBottom(true);
    });
    $("feed").addEventListener("scroll", function () {
      var feed = $("feed");
      if (feed && feedNearBottom(feed)) hideNewMsg();
    }, { passive: true });

    var quickBtns = document.querySelectorAll(".quick-btn");
    for (var q = 0; q < quickBtns.length; q++) {
      (function (btn) {
        btn.addEventListener("click", function () { fillQuick(btn.getAttribute("data-fill") || ""); });
      })(quickBtns[q]);
    }

    $("mic-btn").addEventListener("click", onMicClick);
    if (!SpeechRecognitionCtor) $("mic-btn").className = "unsupported";

    $("composer").addEventListener("submit", function (event) {
      event.preventDefault();
      sendCurrent();
    });

    $("input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        if (event.isComposing || event.keyCode === 229) return; // 한글 조합 중에는 전송하지 않는다
        event.preventDefault();
        sendCurrent();
      }
    });
    $("input").addEventListener("focus", function () {
      setTimeout(updateViewport, 60);
      setTimeout(updateViewport, 350);
      setTimeout(function () {
        var feed = $("feed");
        if (feed && feedState.initialized && feedNearBottom(feed)) feed.scrollTop = feed.scrollHeight;
      }, 350);
    });

    window.addEventListener("resize", onViewportChange);
    window.addEventListener("orientationchange", function () { setTimeout(onViewportChange, 250); });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", onViewportChange);
      window.visualViewport.addEventListener("scroll", onViewportChange);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.token) refreshFeed(false);
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeSettings();
    });
  }

  function init() {
    loadSettings();
    renderTargetTabs();
    renderShowAllBtn();
    updateViewport();
    bindEvents();
    if (state.token) {
      enterRoom();
    } else {
      showConnect();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

})(typeof window !== "undefined" ? window : this);
