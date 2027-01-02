"use strict";

const CONFIG = window.AI_OFFICE_CONFIG;
const NAMES = { web: "대표님", muse: "뮤즈", pickle: "피클", rok: "록비서", click: "클릭", butjjang: "붓짱", bird: "버드", gemini: "제미나이", claude: "클로드", gpt: "챗지피티" };
const AVATARS = { web: "👑", muse: "🟣", pickle: "🟢", rok: "🔵", click: "🟠", butjjang: "🌸", bird: "🐦", gemini: "🔷", claude: "🧡", gpt: "🤖" };

let sessionToken = sessionStorage.getItem("ai-office-session") || "";
let mode = "meeting";           // "meeting" | "one-on-one"
let oneOnOneTarget = null;
let meetingTurns = Number(sessionStorage.getItem("ai-office-turns") || 12);
let discussionMode = sessionStorage.getItem("ai-office-discuss") || "free"; // "free" | "round"
let visibilityMode = sessionStorage.getItem("ai-office-visibility") || "public"; // "public" | "private"
let activeMeetingId = null;
let pollTimer = null;
let lastItems = [];             // 대화 저장용 최근 피드
let replyTarget = null;         // {id, name, text} 답글 대상 말풍선
let selectedAgendaId = null;    // 회의 시작 시 연동할 안건
let lastAgendas = [];
let pendingAttachments = [];    // 업로드 완료, 전송 대기 중인 첨부 메타데이터
let conclusionExpanded = sessionStorage.getItem("ai-office-conclusion-expanded") === "1";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

async function api(path, options = {}) {
  const resp = await fetch(CONFIG.RELAY_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionToken}`,
      ...(options.headers || {}),
    },
  });
  if (resp.status === 401) { logout(); throw new Error("세션 만료"); }
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.detail || `요청 실패 (${resp.status})`);
  }
  return resp.json();
}

// ------------------------------------------------------------------ 로그인

function showRoom(email) {
  $("#login-gate").hidden = true;
  $("#room").hidden = false;
  $("#who").textContent = email || "";
  // 새 비서 슬롯 이름도 표시되도록 레지스트리를 한 번 읽어 온다(실패해도 무시).
  api("/api/chat/agents").then((data) => {
    for (const a of data.agents || []) {
      if (!NAMES[a.source]) NAMES[a.source] = a.name;
      if (!AVATARS[a.source]) AVATARS[a.source] = "🤖";
    }
  }).catch(() => {});
  checkGeminiStatus();
  refreshFeed();
  pollTimer = setInterval(refreshFeed, 5000);
}

// 제미나이 서버 키(GEMINI_API_KEY) 설정 여부를 표시만 해 둔다 — 꺼져 있어도 기존 4인 동작은 그대로.
async function checkGeminiStatus() {
  try {
    const resp = await fetch(CONFIG.RELAY_URL + "/healthz");
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.gemini !== "enabled" && data.gemini !== "disabled") return;
    const enabled = data.gemini === "enabled";
    $$('[data-agent="gemini"]').forEach((btn) => {
      btn.classList.toggle("unavailable", !enabled);
      btn.title = enabled
        ? "제미나이 연결됨 — @제미나이 로 부르면 답해요"
        : "제미나이 서버 키 미설정 (GEMINI_API_KEY) — @제미나이 호출이 꺼져 있어요";
    });
  } catch (_) { /* 상태 확인 실패는 무시 */ }
}

function logout() {
  sessionToken = "";
  sessionStorage.removeItem("ai-office-session");
  clearInterval(pollTimer);
  stopMic();
  resetFeedState();
  $("#room").hidden = true;
  $("#login-gate").hidden = false;
}

async function onGoogleCredential(response) {
  try {
    const resp = await fetch(CONFIG.RELAY_URL + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: response.credential }),
    });
    if (!resp.ok) throw new Error("허용되지 않은 계정이거나 로그인에 실패했습니다.");
    const data = await resp.json();
    sessionToken = data.session_token;
    sessionStorage.setItem("ai-office-session", sessionToken);
    showRoom(data.email);
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
}

window.addEventListener("load", () => {
  $$(".pill").forEach((p) =>
    p.classList.toggle("on", Number(p.dataset.turns) === meetingTurns));
  $$(".discuss").forEach((b) =>
    b.classList.toggle("on", b.dataset.discuss === discussionMode));
  $$(".vis").forEach((b) =>
    b.classList.toggle("on", b.dataset.vis === visibilityMode));
  if (sessionToken) { showRoom(""); return; }
  const init = () => {
    if (!window.google?.accounts?.id) { setTimeout(init, 300); return; }
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: onGoogleCredential,
    });
    google.accounts.id.renderButton($("#google-btn"),
      { theme: "outline", size: "large", text: "signin_with" });
  };
  init();
});

$("#logout").addEventListener("click", logout);

// ------------------------------------------------------------------ 좌우 비율 (데스크톱)

const SPLIT_KEY = "ai-office-split-ratio";
let splitRatio = localStorage.getItem(SPLIT_KEY) === "60" ? "60" : "50";

function applySplitRatio() {
  const layout = $("#layout");
  if (!layout) return;
  layout.classList.toggle("split-60", splitRatio === "60");
  layout.classList.toggle("split-50", splitRatio !== "60");
  $$(".split-opt").forEach((b) => {
    const on = b.dataset.split === splitRatio;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
}

$$(".split-opt").forEach((btn) =>
  btn.addEventListener("click", () => {
    splitRatio = btn.dataset.split === "60" ? "60" : "50";
    localStorage.setItem(SPLIT_KEY, splitRatio);
    applySplitRatio();
  }));
applySplitRatio();

// ------------------------------------------------------------------ 컨트롤

$$(".toggle").forEach((btn) =>
  btn.addEventListener("click", () => btn.classList.toggle("on")));

$("#mode-meeting").addEventListener("click", () => {
  mode = "meeting"; oneOnOneTarget = null;
  $$(".mode").forEach((b) => b.classList.toggle("on", b.id === "mode-meeting"));
  $("#turn-row").style.display = "";
  $("#discussion-row").style.display = "";
});

$$(".one-on-one").forEach((btn) =>
  btn.addEventListener("click", () => {
    mode = "one-on-one"; oneOnOneTarget = btn.dataset.agent;
    $$(".mode").forEach((b) => b.classList.toggle("on", b === btn));
    $("#turn-row").style.display = "none";
    $("#discussion-row").style.display = "none";
  }));

$$(".pill").forEach((btn) =>
  btn.addEventListener("click", () => {
    meetingTurns = Number(btn.dataset.turns);
    sessionStorage.setItem("ai-office-turns", meetingTurns);
    $$(".pill").forEach((p) => p.classList.toggle("on", p === btn));
  }));

$$(".discuss").forEach((btn) =>
  btn.addEventListener("click", () => {
    discussionMode = btn.dataset.discuss;
    sessionStorage.setItem("ai-office-discuss", discussionMode);
    $$(".discuss").forEach((b) => b.classList.toggle("on", b === btn));
  }));

$$(".vis").forEach((btn) =>
  btn.addEventListener("click", () => {
    visibilityMode = btn.dataset.vis;
    sessionStorage.setItem("ai-office-visibility", visibilityMode);
    $$(".vis").forEach((b) => b.classList.toggle("on", b === btn));
  }));

$("#end-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/end", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

$("#extend-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/extend", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId, add_turns: 4 }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

function selectedParticipants() {
  return $$(".toggle.on").map((b) => b.dataset.agent);
}

// ------------------------------------------------------------------ 피드

function setStatus(text) { $("#status-line").textContent = text; }

// 피드 렌더링: 5초 폴링마다 전체 innerHTML을 갈아끼우지 않고
// 메시지 id 기준으로 바뀐 항목만 교체해 읽던 위치가 튀지 않게 한다.
const feedNodes = new Map();      // key -> { el, sig }
let feedVisibleKeys = new Set();  // 직전 렌더에서 보이던 항목 key
let feedInitialized = false;      // 첫 렌더 전에는 무조건 맨 아래로
let forceFeedScroll = false;      // 내가 보낸 직후처럼 강제로 맨 아래로 갈 때
const NEAR_BOTTOM_PX = 120;

function feedKey(item, index) {
  return item.id != null ? `id:${item.id}` : `idx:${index}`;
}

function feedItemSig(item) {
  return JSON.stringify([
    item.kind || "", item.source || "", item.message || "", item.reply || "",
    item.passed ? 1 : 0, item.status || "", item.turn_index || 0,
    item.meeting_turns || 0, item.mode || "", item.visibility || "",
    item.reply_to || "", item.reply_quote || null, item.attachments || [],
    item.created_at || "", item.replied_at || "", item.conclusion || null,
  ]);
}

function feedItemRenderable(item) {
  if (item.kind === "conclusion" || item.kind === "summary") return true;
  if (item.source === "web") return true;
  if (item.passed) return true;
  if (item.reply || (item.attachments || []).length) return true;
  return item.status === "pending";
}

function feedElementFor(item) {
  if (item.kind === "conclusion") return conclusionFeedCard(item);
  if (item.kind === "summary") return summaryCard(item);
  if (item.source === "web") return bubble("web", item.message, item);
  if (item.passed) return passBadge(item.source);
  if (item.reply || (item.attachments || []).length) {
    return bubble(item.source, item.reply || "", item);
  }
  return bubble(item.source, "답변을 준비하고 있어요…", item, true);
}

function feedNearBottom(feed) {
  return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= NEAR_BOTTOM_PX;
}

function showNewMsgButton() { $("#new-msg-btn").hidden = false; }
function hideNewMsgButton() { $("#new-msg-btn").hidden = true; }

function resetFeedState() {
  feedNodes.clear();
  feedVisibleKeys = new Set();
  feedInitialized = false;
  forceFeedScroll = false;
  hideNewMsgButton();
  const feed = $("#feed");
  if (feed) feed.innerHTML = "";
}

function renderFeedItems(items) {
  const feed = $("#feed");
  const hadFirstRender = feedInitialized;
  const prevScrollTop = feed.scrollTop;
  const distFromBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
  const wasNearBottom = !hadFirstRender || forceFeedScroll ||
    distFromBottom <= NEAR_BOTTOM_PX;

  const desired = [];
  items.forEach((item, index) => {
    if (!feedItemRenderable(item)) return;
    desired.push({ key: feedKey(item, index), sig: feedItemSig(item), item });
  });
  const desiredKeys = new Set(desired.map((d) => d.key));
  const newKeys = desired.filter((d) => !feedVisibleKeys.has(d.key));

  // 사라진 항목 제거
  for (const [key, node] of feedNodes) {
    if (!desiredKeys.has(key)) {
      node.el.remove();
      feedNodes.delete(key);
    }
  }
  // 유지 / 변경분만 교체 / 새 항목 추가
  const ordered = [];
  for (const d of desired) {
    let node = feedNodes.get(d.key);
    if (node && node.sig !== d.sig) {
      const fresh = feedElementFor(d.item);
      if (node.el.parentNode) node.el.replaceWith(fresh);
      node.el = fresh;
      node.sig = d.sig;
    } else if (!node) {
      node = { el: feedElementFor(d.item), sig: d.sig };
      feedNodes.set(d.key, node);
    }
    ordered.push(node.el);
  }
  // 순서가 어긋난 자리만 제자리로 (그대로인 노드는 건드리지 않는다)
  for (let i = 0; i < ordered.length; i++) {
    const want = ordered[i];
    const current = feed.children[i];
    if (current !== want) feed.insertBefore(want, current || null);
  }
  while (feed.children.length > ordered.length) feed.lastElementChild.remove();

  if (!hadFirstRender || wasNearBottom) {
    // 최신 글이 아래에 쌓이는 구조 — 맨 아래로 내린다
    feed.scrollTop = feed.scrollHeight;
    hideNewMsgButton();
  } else {
    // 위쪽 글을 읽는 중이면 읽던 위치를 그대로 지킨다
    feed.scrollTop = prevScrollTop;
    if (newKeys.length) showNewMsgButton();
  }
  forceFeedScroll = false;
  feedVisibleKeys = desiredKeys;
  feedInitialized = true;
}

$("#new-msg-btn").addEventListener("click", () => {
  const feed = $("#feed");
  hideNewMsgButton();
  if (feed.scrollTo) feed.scrollTo({ top: feed.scrollHeight, behavior: "smooth" });
  else feed.scrollTop = feed.scrollHeight;
});
$("#feed").addEventListener("scroll", () => {
  if (feedNearBottom($("#feed"))) hideNewMsgButton();
}, { passive: true });

function renderFeed(data) {
  lastItems = data.items || [];
  renderBriefing(data);
  renderConclusion(data);
  renderAgendas(data.agendas || []);
  renderFeedItems(lastItems);

  const active = data.active_meetings || [];
  activeMeetingId = active.length ? active[active.length - 1].meeting_id : null;
  $("#extend-btn").hidden = !activeMeetingId;
  $("#end-btn").hidden = !activeMeetingId;
  if (active.length) {
    const m = active[active.length - 1];
    const names = m.participants.map((p) => NAMES[p]).join(" · ");
    if (m.mode === "free") {
      const queue = (m.claim_queue || []).map((p) => `✋ ${NAMES[p]}`).join(" → ");
      const mentioned = (m.mentioned || []).map((p) => `@${NAMES[p]}`).join(" ");
      let state = queue ? `발언 큐: ${queue}` :
        (mentioned ? `${mentioned} 지목 대기 중` : "손들기 대기 중");
      setStatus(`💬 자유 토론 (${names}, 발언 ${m.speech_count || 0}/${m.meeting_turns}) — ${state}`);
    } else {
      setStatus(`🤝 순서제 회의 (${names}, 최대 ${m.meeting_turns}턴) — 다음 답변을 기다려요`);
    }
  } else {
    setStatus("");
  }

  const unacked = lastItems.filter((i) => !i.acked && i.status === "done").map((i) => i.id);
  if (unacked.length) {
    api("/api/chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) })
      .catch(() => {});
  }
}

function quoteBlock(item) {
  const quote = item.reply_quote ||
    (item.reply_to ? (() => {
      const original = lastItems.find((i) => i.id === item.reply_to);
      if (!original) return null;
      const text = original.source === "web" ? original.message
        : (original.reply || "");
      return { name: NAMES[original.source], text: snippet(text, 120) };
    })() : null);
  if (!quote) return null;
  const el = document.createElement("div");
  el.className = "reply-quote";
  const who = document.createElement("strong");
  who.textContent = `↩ ${quote.name}에게 답글`;
  const body = document.createElement("span");
  body.textContent = quote.text;
  el.append(who, body);
  return el;
}

function replyButton(item, name, text) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "reply-btn";
  btn.textContent = "↩ 답글";
  btn.addEventListener("click", () => setReplyTarget(item.id, name, text));
  return btn;
}

function setReplyTarget(id, name, text) {
  replyTarget = { id, name, text: snippet(text, 80) };
  $("#reply-bar-text").textContent = `↩ ${name}: ${replyTarget.text}`;
  $("#reply-bar").hidden = false;
  $("#input").focus();
}

function clearReplyTarget() {
  replyTarget = null;
  $("#reply-bar").hidden = true;
  $("#reply-bar-text").textContent = "";
}

$("#reply-cancel").addEventListener("click", clearReplyTarget);

function bubble(source, text, item, pending = false) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${source}`;
  const inner = document.createElement("div");
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${AVATARS[source]} ${NAMES[source]}`;
  if (item.turn_index && item.meeting_turns > 1) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = item.mode === "free"
      ? `발언 ${item.turn_index}/${item.meeting_turns}`
      : `회의 ${item.turn_index}/${item.meeting_turns}`;
    meta.appendChild(badge);
  }
  if (item.visibility === "private") {
    const lock = document.createElement("span");
    lock.className = "badge private";
    lock.textContent = "🔒 비공개";
    meta.appendChild(lock);
  }
  if (!pending) meta.appendChild(replyButton(item, NAMES[source], text));
  const body = document.createElement("div");
  body.className = "bubble" + (pending ? " pending" : "");
  const quote = quoteBlock(item);
  if (quote) body.appendChild(quote);
  const textEl = document.createElement("span");
  // 첨부만 보낸 메시지의 자리표시 문구는 숨긴다
  const showText = !(text === "(첨부 파일)" && (item.attachments || []).length);
  if (showText && text) {
    textEl.innerHTML = highlightMentions(text);
    body.appendChild(textEl);
  }
  const attached = attachmentBlock(item);
  if (attached) body.appendChild(attached);
  inner.append(meta, body);
  wrap.appendChild(inner);
  return wrap;
}

function passBadge(source) {
  const wrap = document.createElement("div");
  wrap.className = "pass-line";
  wrap.textContent = `${NAMES[source]} 패스`;
  return wrap;
}

function highlightMentions(text) {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/@(뮤즈|피클|록비서|클릭|붓짱|버드|제미나이|클로드|챗지피티|muse|pickle|rok|click|butjjang|bird|gemini|claude|gpt|chatgpt)\b/gi,
    '<mark class="mention">@$1</mark>');
}

async function refreshFeed() {
  if (!sessionToken) return;
  try {
    renderFeed(await api("/api/chat/feed"));
  } catch (err) {
    if (err.message !== "세션 만료") setStatus("연결 확인 중… " + err.message);
  }
}

// ------------------------------------------------------------------ 첨부 파일

const ATTACH_LIMITS = { image: 10, video: 50, file: 20 }; // MB

function attachKind(file) {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return "file";
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + "MB";
  return Math.max(1, Math.round(bytes / 1024)) + "KB";
}

function attachmentBlock(item) {
  const list = item.attachments || [];
  if (!list.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "attachments";
  for (const meta of list) {
    const url = CONFIG.RELAY_URL + meta.url;
    if (meta.kind === "image") {
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      const img = document.createElement("img");
      img.src = url;
      img.alt = meta.filename;
      img.loading = "lazy";
      img.className = "attach-image";
      link.appendChild(img);
      wrap.appendChild(link);
    } else if (meta.kind === "video") {
      const video = document.createElement("video");
      video.src = url;
      video.controls = true;
      video.preload = "metadata";
      video.className = "attach-video";
      wrap.appendChild(video);
    } else {
      const link = document.createElement("a");
      link.href = url;
      link.className = "attach-file";
      link.textContent = `📄 ${meta.filename} (${fmtSize(meta.size)}) 다운로드`;
      wrap.appendChild(link);
    }
  }
  return wrap;
}

function renderAttachBar() {
  const bar = $("#attach-bar");
  bar.innerHTML = "";
  bar.hidden = !pendingAttachments.length;
  for (const meta of pendingAttachments) {
    const chip = document.createElement("span");
    chip.className = "attach-chip";
    const icon = meta.kind === "image" ? "🖼️" : meta.kind === "video" ? "🎬" : "📄";
    chip.textContent = `${icon} ${meta.filename} (${fmtSize(meta.size)})`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attach-remove";
    remove.textContent = "✕";
    remove.title = "첨부 취소";
    remove.addEventListener("click", () => {
      pendingAttachments = pendingAttachments.filter((m) => m.id !== meta.id);
      renderAttachBar();
    });
    chip.appendChild(remove);
    bar.appendChild(chip);
  }
}

async function uploadFiles(files) {
  for (const file of files) {
    const kind = attachKind(file);
    const limit = ATTACH_LIMITS[kind];
    const label = kind === "image" ? "사진" : kind === "video" ? "영상" : "파일";
    if (file.size > limit * 1024 * 1024) {
      setStatus(`${label}은 ${limit}MB까지 올릴 수 있어요: ${file.name} (${fmtSize(file.size)})`);
      continue;
    }
    if (pendingAttachments.length >= 10) {
      setStatus("첨부는 메시지당 최대 10개까지예요.");
      break;
    }
    setStatus(`업로드 중… ${file.name}`);
    try {
      const form = new FormData();
      form.append("file", file);
      const resp = await fetch(CONFIG.RELAY_URL + "/api/chat/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
        body: form,
      });
      if (resp.status === 401) { logout(); return; }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.detail || `업로드 실패 (${resp.status})`);
      pendingAttachments.push(data.attachment);
      renderAttachBar();
      setStatus(`첨부 준비 완료: ${file.name}. 보내기를 누르면 함께 전송돼요.`);
    } catch (err) {
      setStatus(err.message);
    }
  }
  $("#input").focus();
}

$("#attach-btn").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", (event) => {
  uploadFiles([...event.target.files]);
  event.target.value = "";
});

// 끌어다 놓기
const roomEl = $("#room");
roomEl.addEventListener("dragover", (event) => {
  event.preventDefault();
  roomEl.classList.add("dragging");
});
roomEl.addEventListener("dragleave", (event) => {
  if (!roomEl.contains(event.relatedTarget)) roomEl.classList.remove("dragging");
});
roomEl.addEventListener("drop", (event) => {
  event.preventDefault();
  roomEl.classList.remove("dragging");
  const files = [...(event.dataTransfer?.files || [])];
  if (files.length) uploadFiles(files);
});

// 붙여넣기 (스크린샷 등)
$("#input").addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files || [])];
  if (files.length) {
    event.preventDefault();
    uploadFiles(files);
  }
});

// ------------------------------------------------------------------ 음성 입력 (마이크)

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let micRecognition = null;
let micListening = false;
let micPending = false;
let micBaseText = "";
let toastTimer = null;

function showToast(text, ms = 3000) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, ms);
}

function micSetListening(on) {
  micListening = on;
  const btn = $("#mic-btn");
  if (!btn) return;
  btn.classList.toggle("listening", on);
  btn.setAttribute("aria-pressed", String(on));
  btn.title = on ? "듣는 중… 다시 누르면 멈춥니다" : "음성 입력 (마이크)";
}

function micJoin(base, spoken) {
  const a = base.replace(/\s+$/, "");
  const b = spoken.replace(/^\s+/, "");
  if (!b) return base;
  return a ? a + " " + b : b;
}

function stopMic() {
  if (!micRecognition) { micPending = false; return; }
  try {
    if (micListening) micRecognition.stop();
    else micRecognition.abort();
  } catch (_) { /* 이미 끝난 인식 */ }
}

function startMic() {
  const input = $("#input");
  const rec = new SpeechRecognitionCtor();
  micRecognition = rec;
  micPending = true;
  rec.lang = "ko-KR";
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 1;
  micBaseText = input.value;

  rec.onstart = () => {
    micPending = false;
    micSetListening(true);
    showToast("🎙️ 듣고 있어요. 말씀하세요. (다시 누르면 멈춤)", 2200);
  };
  rec.onresult = (event) => {
    let finalText = "";
    let interimText = "";
    for (let i = 0; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += transcript;
      else interimText += transcript;
    }
    input.value = micJoin(micBaseText, finalText + interimText);
  };
  rec.onerror = (event) => {
    micPending = false;
    micSetListening(false);
    const err = event.error;
    if (err === "not-allowed" || err === "service-not-allowed") {
      showToast("마이크 권한이 필요해요. 주소창의 마이크 권한을 허용해 주세요.", 4000);
    } else if (err === "no-speech") {
      showToast("말소리가 들리지 않았어요. 다시 눌러 말씀해 주세요.");
    } else if (err === "audio-capture") {
      showToast("마이크를 찾을 수 없어요. 마이크 연결을 확인해 주세요.", 4000);
    } else if (err === "network") {
      showToast("음성 인식 서비스에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.", 4000);
    } else if (err !== "aborted") {
      showToast("음성 입력이 중단됐어요. 다시 시도해 주세요.");
    }
  };
  rec.onend = () => {
    micPending = false;
    micRecognition = null;
    micSetListening(false);
    $("#input").focus();
  };
  try {
    rec.start();
  } catch (err) {
    micPending = false;
    micRecognition = null;
    micSetListening(false);
    showToast("음성 입력을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }
}

$("#mic-btn").addEventListener("click", () => {
  if (!SpeechRecognitionCtor) {
    showToast("이 브라우저에서는 음성 입력을 쓸 수 없어요. 크롬·엣지에서 열어 주세요.", 4000);
    return;
  }
  if (micListening || micPending) { stopMic(); return; }
  startMic();
});
if (!SpeechRecognitionCtor) $("#mic-btn").classList.add("unsupported");

// ------------------------------------------------------------------ 멘션 자동 완성
// `@`를 치면 참가 비서 이름을 추천한다. 예: @제 -> 제미나이.
let mentionRange = null;     // { start, end, query }
let mentionHits = [];
let mentionIndex = 0;

function mentionAgentOrder() {
  const order = $$("#participant-row .toggle").map((b) => b.dataset.agent);
  for (const src of Object.keys(NAMES)) {
    if (src !== "web" && !order.includes(src)) order.push(src);
  }
  return order.filter((src) => NAMES[src]);
}

function findMentionQuery(input) {
  const pos = input.selectionStart;
  if (pos == null) return null;
  const before = input.value.slice(0, pos);
  const m = before.match(/(^|\s)@([^\s@]{0,20})$/);
  if (!m) return null;
  return { start: pos - m[2].length - 1, end: pos, query: m[2] };
}

function closeMentionMenu() {
  mentionRange = null;
  mentionHits = [];
  mentionIndex = 0;
  const menu = $("#mention-menu");
  if (menu) { menu.hidden = true; menu.innerHTML = ""; }
}

function renderMentionMenu() {
  const menu = $("#mention-menu");
  if (!menu) return;
  menu.innerHTML = "";
  mentionHits.forEach((src, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mention-item" + (idx === mentionIndex ? " active" : "");
    btn.setAttribute("role", "option");
    btn.dataset.agent = src;
    btn.textContent = `${AVATARS[src] || "🤖"} ${NAMES[src]}`;
    const alias = document.createElement("span");
    alias.className = "mention-alias";
    alias.textContent = `@${NAMES[src]} · @${src}`;
    btn.appendChild(alias);
    btn.addEventListener("mousedown", (event) => event.preventDefault());
    btn.addEventListener("click", () => applyMention(src));
    menu.appendChild(btn);
  });
  menu.hidden = mentionHits.length === 0;
}

function updateMentionMenu() {
  const input = $("#input");
  const range = findMentionQuery(input);
  if (!range) { closeMentionMenu(); return; }
  const q = range.query.toLowerCase();
  mentionRange = range;
  mentionHits = mentionAgentOrder().filter((src) => {
    if (!q) return true;
    return (NAMES[src] || "").toLowerCase().includes(q)
      || src.toLowerCase().includes(q);
  }).slice(0, 8);
  mentionIndex = Math.min(mentionIndex, Math.max(0, mentionHits.length - 1));
  renderMentionMenu();
}

function applyMention(src) {
  const input = $("#input");
  if (!mentionRange) return;
  const before = input.value.slice(0, mentionRange.start);
  const after = input.value.slice(mentionRange.end);
  const insert = `@${NAMES[src] || src} `;
  input.value = before + insert + after;
  const caret = before.length + insert.length;
  input.focus();
  input.setSelectionRange(caret, caret);
  closeMentionMenu();
}

if ($("#mention-menu")) {
  $("#input").addEventListener("input", updateMentionMenu);
  $("#input").addEventListener("click", updateMentionMenu);
  $("#input").addEventListener("blur", () => setTimeout(closeMentionMenu, 120));
}

// ------------------------------------------------------------------ 전송

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#input");
  let message = input.value.trim();
  if (!message && !pendingAttachments.length) return;
  // 제미나이 1:1은 릴레이 규칙상 @제미나이 직접 지목이 필요하므로 멘션을 자동으로 붙인다.
  if (mode === "one-on-one" && oneOnOneTarget === "gemini"
      && !/@(?:제미나이|gemini)/i.test(message)) {
    message = ("@제미나이 " + message).trim();
  }
  closeMentionMenu();

  let payload;
  if (mode === "one-on-one") {
    payload = { message, participants: [oneOnOneTarget], meeting_turns: 1,
                target: oneOnOneTarget, agenda_id: selectedAgendaId,
                visibility: visibilityMode };
  } else {
    const participants = selectedParticipants();
    if (!participants.length) { setStatus("참가 비서를 한 명 이상 선택하세요."); return; }
    payload = { message, participants, mode: discussionMode,
                meeting_turns: meetingTurns, target: null,
                meeting_id: activeMeetingId,
                visibility: visibilityMode,
                // 진행 중 회의 개입에는 안건을 새로 붙이지 않는다
                agenda_id: activeMeetingId ? null : selectedAgendaId };
  }
  if (replyTarget) payload.reply_to = replyTarget.id;
  if (pendingAttachments.length) {
    payload.attachments = pendingAttachments.map((m) => m.id);
  }

  stopMic();
  input.value = "";
  try {
    await api("/api/chat/send", { method: "POST", body: JSON.stringify(payload) });
    clearReplyTarget();
    pendingAttachments = [];
    renderAttachBar();
    if (payload.agenda_id) selectedAgendaId = null;
    forceFeedScroll = true;
    refreshFeed();
  } catch (err) {
    input.value = message;
    setStatus(err.message);
  }
});

// Enter 전송 (Shift+Enter 줄바꿈, 한글 조합 중에는 전송 안 함)
$("#input").addEventListener("keydown", (event) => {
  if (mentionHits.length && !$("#mention-menu").hidden) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      mentionIndex = (mentionIndex + 1) % mentionHits.length;
      renderMentionMenu();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      mentionIndex = (mentionIndex - 1 + mentionHits.length) % mentionHits.length;
      renderMentionMenu();
      return;
    }
    if ((event.key === "Enter" || event.key === "Tab") && !event.isComposing) {
      event.preventDefault();
      applyMention(mentionHits[mentionIndex] || mentionHits[0]);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMentionMenu();
      return;
    }
  }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});

// ------------------------------------------------------------------ 아침 브리핑 카드

const DECISION_WORDS = /결정|합의|확정|승인|하기로|채택/;
const TODO_WORDS = /일정|할 일|할일|마감|예정|오늘|내일|준비/;

function sameDay(iso, ref) {
  if (!iso) return false;
  const d = new Date(iso);
  return d.getFullYear() === ref.getFullYear() &&
         d.getMonth() === ref.getMonth() &&
         d.getDate() === ref.getDate();
}

function visibleMessages(items) {
  // 대표님 지시 + 비서 발언만 (패스·대기 제외)
  const msgs = [];
  for (const item of items) {
    if (item.kind === "summary" || item.kind === "conclusion") continue;
    if (item.source === "web") {
      msgs.push({ name: NAMES.web, at: item.created_at, text: item.message });
    } else if (item.reply) {
      msgs.push({ name: NAMES[item.source], at: item.replied_at, text: item.reply });
    }
  }
  return msgs;
}

function snippet(text, max = 90) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max) + "…" : flat;
}

function briefList(el, lines, emptyText) {
  el.innerHTML = "";
  if (!lines.length) {
    const span = document.createElement("span");
    span.className = "brief-empty";
    span.textContent = emptyText;
    el.appendChild(span);
    return;
  }
  const ul = document.createElement("ul");
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.appendChild(li);
  }
  el.appendChild(ul);
}

function renderBriefing(data) {
  const items = data.items || [];
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const msgs = visibleMessages(items);
  const todayMsgs = msgs.filter((m) => sameDay(m.at, today));

  // ① 오늘 일정·할 일: 오늘 메시지 중 일정·할 일 키워드 포함
  const todos = todayMsgs
    .filter((m) => TODO_WORDS.test(m.text))
    .slice(-3)
    .map((m) => `${m.name}: ${snippet(m.text)}`);
  briefList($("#brief-today"), todos, "없음");

  // ② 새 결정: 오늘 결정 키워드 포함 메시지. 없으면 '새 결정 없음' 배지
  const cardDecisions = (data.latest_conclusion &&
      sameDay(data.latest_conclusion.created_at, today))
    ? (data.latest_conclusion.decided || []).slice(-3)
    : [];
  const decisions = cardDecisions.length ? cardDecisions : todayMsgs
    .filter((m) => DECISION_WORDS.test(m.text))
    .slice(-3)
    .map((m) => `${m.name}: ${snippet(m.text)}`);
  const decEl = $("#brief-decisions");
  if (!decisions.length) {
    decEl.innerHTML = "";
    const badge = document.createElement("span");
    badge.className = "no-decision-badge";
    badge.textContent = "새 결정 없음";
    decEl.appendChild(badge);
  } else {
    briefList(decEl, decisions, "새 결정 없음");
  }

  // ③ 진행 중 회의·대기
  const active = data.active_meetings || [];
  const pendingCount = items.filter((i) => i.status === "pending").length;
  const activeLines = active.map((m) => {
    const names = m.participants.map((p) => NAMES[p]).join(" · ");
    const modeLabel = m.mode === "free" ? "자유 토론" : "순서제";
    return `${modeLabel} (${names}) 발언 ${m.speech_count || 0}/${m.meeting_turns} — ${snippet(m.topic, 50)}`;
  });
  if (pendingCount) activeLines.push(`답변 대기 ${pendingCount}건`);
  briefList($("#brief-active"), activeLines, "없음");

  // ④ 어제 요약: 어제 요약 카드, 없으면 가장 최근 요약 카드
  const summaries = items.filter((i) => i.kind === "summary" && i.reply);
  const ySummary = summaries.filter((i) => sameDay(i.replied_at, yesterday)).pop();
  const latest = ySummary || summaries[summaries.length - 1];
  if (latest) {
    const firstLine = latest.reply.split("\n").map((l) => l.trim())
      .find((l) => l && !l.startsWith("#")) || latest.reply;
    const label = ySummary ? "" : `(${fmtTime(latest.replied_at).slice(0, 10)} 요약) `;
    briefList($("#brief-yesterday"), [label + snippet(firstLine, 140)], "없음");
  } else {
    briefList($("#brief-yesterday"), [], "없음");
  }
}

$("#briefing-toggle").addEventListener("click", () => {
  const grid = $("#briefing-grid");
  const collapsed = grid.hidden = !grid.hidden;
  $("#briefing-toggle").setAttribute("aria-expanded", String(!collapsed));
  $("#briefing-arrow").textContent = collapsed ? "▸" : "▾";
  sessionStorage.setItem("ai-office-briefing-collapsed", collapsed ? "1" : "");
});

// 모바일은 기본 접힘(대화부터 보이게), 사용자가 펼친 적 있으면 그 선택 유지
const briefingPref = sessionStorage.getItem("ai-office-briefing-collapsed");
if (briefingPref === "1" || (briefingPref === null && window.matchMedia("(max-width: 640px)").matches)) {
  $("#briefing-grid").hidden = true;
  $("#briefing-toggle").setAttribute("aria-expanded", "false");
  $("#briefing-arrow").textContent = "▸";
}

// 설정 패널(참가·방식·토론·상한·기록) 숨기기: 기본 보이기, 숨기면 선택 유지
function setControlsHidden(hidden) {
  $("#controls").hidden = hidden;
  $("#controls-toggle").setAttribute("aria-expanded", String(!hidden));
  $("#controls-toggle").firstChild.textContent = hidden ? "⚙️ 설정 보이기 " : "⚙️ 설정 숨기기 ";
  $("#controls-arrow").textContent = hidden ? "▸" : "▾";
}
$("#controls-toggle").addEventListener("click", () => {
  const hidden = !$("#controls").hidden;
  setControlsHidden(hidden);
  localStorage.setItem("ai-office-controls-hidden", hidden ? "1" : "");
});
if (localStorage.getItem("ai-office-controls-hidden") === "1") setControlsHidden(true);

// ------------------------------------------------------------------ 기록 (저장·요약·비우기)

function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
         `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
         `-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function downloadMarkdown(filename, text) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function conversationMarkdown(items) {
  const lines = [`# AI 비서실 대화 기록`, ``, `저장 시각: ${fmtTime(new Date().toISOString())}`, ``];
  for (const item of items) {
    if (item.kind === "conclusion" && item.conclusion) {
      const c = item.conclusion;
      lines.push(`## 📌 결론 카드 (${fmtTime(item.created_at)})`, ``,
        `- 결정된 것: ${(c.decided || []).join(" / ") || "없음"}`,
        `- 보류된 것: ${(c.held || []).join(" / ") || "없음"}`,
        `- 담당자: ${Object.entries(c.owners || {}).map(([k, v]) => `${k}=${v}`).join(", ") || "없음"}`,
        `- 대표님 승인 필요: ${approvalText(c.approval_needed)}`, ``);
    } else if (item.kind === "summary") {
      if (item.reply) lines.push(`## 📝 대화 요약 (${fmtTime(item.replied_at)})`, ``, item.reply, ``);
    } else if (item.source === "web") {
      if (item.reply_quote) lines.push(`> ↩ ${item.reply_quote.name}: ${item.reply_quote.text}`, ``);
      lines.push(`**👑 대표님** (${fmtTime(item.created_at)})`, ``, item.message, ``);
      for (const m of item.attachments || []) {
        lines.push(`- 첨부: ${m.filename} (${m.kind}, ${fmtSize(m.size)}) ${CONFIG.RELAY_URL}${m.url}`, ``);
      }
    } else if (item.passed) {
      lines.push(`> ${NAMES[item.source]} 패스`, ``);
    } else if (item.reply || (item.attachments || []).length) {
      if (item.reply_quote) lines.push(`> ↩ ${item.reply_quote.name}: ${item.reply_quote.text}`, ``);
      lines.push(`**${AVATARS[item.source]} ${NAMES[item.source]}** (${fmtTime(item.replied_at)})`,
                 ``, item.reply || "", ``);
      for (const m of item.attachments || []) {
        lines.push(`- 첨부: ${m.filename} (${m.kind}, ${fmtSize(m.size)}) ${CONFIG.RELAY_URL}${m.url}`, ``);
      }
    }
  }
  return lines.join("\n");
}

function summaryCard(item) {
  const card = document.createElement("div");
  card.className = "summary-card";
  const title = document.createElement("div");
  title.className = "summary-title";
  title.textContent = item.reply
    ? `📝 대화 요약 · ${fmtTime(item.replied_at)}`
    : "📝 요약 준비 중… 뮤즈가 정리하고 있어요";
  card.appendChild(title);
  if (item.reply) {
    const body = document.createElement("div");
    body.className = "summary-body";
    body.textContent = item.reply;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tool";
    btn.textContent = "요약 파일 다운로드";
    btn.addEventListener("click", () =>
      downloadMarkdown(`ai-office-summary-${stamp()}.md`,
        `# AI 비서실 대화 요약\n\n${item.reply}\n`));
    card.append(body, btn,
      replyButton(item, "요약", item.reply.split("\n")[0] || "대화 요약"));
  }
  return card;
}

$("#save-btn").addEventListener("click", () => {
  if (!lastItems.length) { setStatus("저장할 대화가 없습니다."); return; }
  downloadMarkdown(`ai-office-${stamp()}.md`, conversationMarkdown(lastItems));
  setStatus("대화를 마크다운 파일로 저장했어요.");
});

$("#summarize-btn").addEventListener("click", async () => {
  try {
    const data = await api("/api/chat/summarize", { method: "POST", body: "{}" });
    setStatus(data.duplicate
      ? "이미 요약을 준비 중이에요."
      : "뮤즈에게 요약을 요청했어요. 잠시만 기다려주세요.");
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

$("#clear-btn").addEventListener("click", async () => {
  if (!confirm("화면을 비울까요? 원본은 서버에 그대로 보존되고, 화면에서만 숨겨집니다.\n비운 뒤 새 대화부터 다시 표시돼요.")) return;
  try {
    const data = await api("/api/chat/clear", { method: "POST", body: "{}" });
    lastItems = [];
    clearReplyTarget();
    pendingAttachments = [];
    renderAttachBar();
    resetFeedState();
    await refreshFeed();
    setStatus(`화면을 비웠어요. 이전 대화 ${data.hidden_items ?? 0}건은 서버에 보존돼 있습니다.`);
  } catch (err) { setStatus(err.message); }
});

// ------------------------------------------------------------------ 결론 카드

function approvalText(value) {
  if (value === true) return "필요";
  if (typeof value === "string" && value.trim()) return value;
  return "불필요";
}

function conclList(el, lines) {
  el.innerHTML = "";
  if (!lines.length) {
    const span = document.createElement("span");
    span.className = "brief-empty";
    span.textContent = "없음";
    el.appendChild(span);
    return;
  }
  const ul = document.createElement("ul");
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.appendChild(li);
  }
  el.appendChild(ul);
}

$("#conclusion-toggle").addEventListener("click", () => {
  conclusionExpanded = !conclusionExpanded;
  sessionStorage.setItem("ai-office-conclusion-expanded",
    conclusionExpanded ? "1" : "");
  renderConclusion({ latest_conclusion: lastConclusion, ended_meetings: lastEndedMeetings });
});

let lastConclusion = null;
let lastEndedMeetings = [];

function renderConclusion(data) {
  lastConclusion = data.latest_conclusion || null;
  lastEndedMeetings = data.ended_meetings || [];
  const card = data.latest_conclusion;
  const ended = data.ended_meetings || [];
  const lastEnded = ended[ended.length - 1];
  const missing = !!(lastEnded && lastEnded.conclusion_missing &&
    (!card || card.meeting_id !== lastEnded.meeting_id));
  const section = $("#conclusion");
  section.hidden = !card && !missing;
  // 기본 한 줄 접힘: 대화창을 좁히지 않게. 펼침 선택은 세션에 유지.
  $("#conclusion-grid").hidden = !card || !conclusionExpanded;
  $("#conclusion-toggle").setAttribute("aria-expanded",
    String(!!card && conclusionExpanded));
  $("#conclusion-arrow").textContent =
    card && conclusionExpanded ? "▾" : "▸";
  $("#conclusion-missing").hidden = !missing;
  if (!card) {
    $("#conclusion-approval").hidden = true;
    $("#conclusion-summary").textContent = "";
    $("#conclusion-meta").textContent = "";
    return;
  }
  const needApproval = card.approval_needed === true ||
    (typeof card.approval_needed === "string" && card.approval_needed.trim() !== "");
  $("#conclusion-approval").hidden = !needApproval;
  section.classList.toggle("needs-approval", needApproval);
  $("#conclusion-summary").textContent = conclusionExpanded ? "" :
    snippet((card.decided || [])[0] || (card.held || [])[0] || "", 60);
  $("#conclusion-meta").textContent =
    `${NAMES[card.source] || card.source} · ${fmtTime(card.created_at)}`;
  conclList($("#concl-decided"), card.decided || []);
  conclList($("#concl-held"), card.held || []);
  conclList($("#concl-owners"),
    Object.entries(card.owners || {}).map(([k, v]) => `${k} — ${v}`));
  const approvalEl = $("#concl-approval");
  approvalEl.innerHTML = "";
  const span = document.createElement("span");
  span.className = needApproval ? "approval-yes" : "brief-empty";
  span.textContent = approvalText(card.approval_needed);
  approvalEl.appendChild(span);
}

function conclusionFeedCard(item) {
  const c = item.conclusion || {};
  const card = document.createElement("div");
  card.className = "conclusion-card";
  const title = document.createElement("div");
  title.className = "summary-title";
  title.textContent = `📌 결론 카드 · ${NAMES[item.source] || item.source} · ${fmtTime(item.created_at)}`;
  const body = document.createElement("div");
  body.className = "summary-body";
  body.textContent =
    `결정된 것: ${(c.decided || []).join(" / ") || "없음"}\n` +
    `보류된 것: ${(c.held || []).join(" / ") || "없음"}\n` +
    `담당자: ${Object.entries(c.owners || {}).map(([k, v]) => `${k}=${v}`).join(", ") || "없음"}\n` +
    `대표님 승인 필요: ${approvalText(c.approval_needed)}`;
  card.append(title, body,
    replyButton(item, "결론 카드",
      (c.decided || []).join(" / ") || "결론 카드"));
  return card;
}

// ------------------------------------------------------------------ 안건

const AGENDA_STATUS = { waiting: "대기", active: "진행", done: "완료" };
const AGENDA_NEXT = { waiting: "active", active: "done", done: "waiting" };

// 안건 접기: 모바일은 기본 접힘(대화창 확보), 펼침/접힘 선택은 기기에 유지
function setAgendaCollapsed(collapsed) {
  $("#agenda-body").hidden = collapsed;
  $("#agenda-toggle").setAttribute("aria-expanded", String(!collapsed));
  $("#agenda-arrow").textContent = collapsed ? "▸" : "▾";
}
$("#agenda-toggle").addEventListener("click", () => {
  const collapsed = !$("#agenda-body").hidden;
  setAgendaCollapsed(collapsed);
  localStorage.setItem("ai-office-agenda-collapsed", collapsed ? "1" : "0");
});
const agendaPref = localStorage.getItem("ai-office-agenda-collapsed");
if (agendaPref === "1" ||
    (agendaPref === null &&
     window.matchMedia("(max-width: 640px)").matches)) {
  setAgendaCollapsed(true);
}

function renderAgendas(agendas) {
  lastAgendas = agendas;
  if (selectedAgendaId &&
      !agendas.some((a) => a.id === selectedAgendaId && a.status !== "done")) {
    selectedAgendaId = null;
  }
  $("#agenda-count").textContent = agendas.length ? `${agendas.length}건` : "";
  const list = $("#agenda-list");
  list.innerHTML = "";
  if (!agendas.length) {
    const li = document.createElement("li");
    li.className = "agenda-empty";
    li.textContent = "등록된 안건이 없습니다. 아래에서 추가하세요.";
    list.appendChild(li);
  }
  for (const agenda of agendas) {
    const li = document.createElement("li");
    li.className = "agenda-item" +
      (agenda.id === selectedAgendaId ? " selected" : "");
    const badge = document.createElement("span");
    badge.className = `agenda-status ${agenda.status}`;
    badge.textContent = AGENDA_STATUS[agenda.status] || agenda.status;
    const title = document.createElement("span");
    title.className = "agenda-title";
    title.textContent = agenda.title;
    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "tool agenda-pick";
    pick.textContent = agenda.id === selectedAgendaId
      ? "선택됨 ✓" : "이 안건으로 회의";
    pick.disabled = agenda.status === "done";
    pick.addEventListener("click", () => {
      selectedAgendaId = agenda.id === selectedAgendaId ? null : agenda.id;
      renderAgendas(lastAgendas);
      if (selectedAgendaId) $("#input").focus();
    });
    const cycle = document.createElement("button");
    cycle.type = "button";
    cycle.className = "tool agenda-cycle";
    cycle.textContent = `${AGENDA_STATUS[AGENDA_NEXT[agenda.status]]}으로`;
    cycle.addEventListener("click", async () => {
      try {
        const data = await api("/api/chat/agenda/status", {
          method: "POST",
          body: JSON.stringify({ id: agenda.id,
                                 status: AGENDA_NEXT[agenda.status] }),
        });
        renderAgendas(data.agendas || []);
      } catch (err) { setStatus(err.message); }
    });
    li.append(badge, title, pick, cycle);
    list.appendChild(li);
  }
  const selected = agendas.find((a) => a.id === selectedAgendaId);
  const label = $("#agenda-selected");
  label.hidden = !selected;
  label.textContent = selected ? `선택한 안건: ${selected.title}` : "";
}

$("#agenda-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#agenda-input");
  const title = input.value.trim();
  if (!title) return;
  try {
    const data = await api("/api/chat/agenda", {
      method: "POST", body: JSON.stringify({ title }),
    });
    input.value = "";
    renderAgendas(data.agendas || []);
    setStatus("안건을 추가했어요.");
  } catch (err) { setStatus(err.message); }
});
