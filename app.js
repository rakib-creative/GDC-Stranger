import { auth, db } from "./firebase-config.js";
import { signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, setDoc, deleteDoc, updateDoc, addDoc, collection, query, where, orderBy,
  limitToLast, limit, onSnapshot, serverTimestamp, writeBatch, deleteField, getCountFromServer
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const BUILD = "6";
const dummy = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : dummy()), set: () => true, apply: () => dummy() });
const $ = s => document.querySelector(s) || dummy();
if (document.querySelector('meta[name="build"]')?.content !== BUILD) setTimeout(() => { const t = document.getElementById("toast"); if (t) { t.textContent = "Some files are old. Upload ALL files (index.html, app.js, style.css, firebase-config.js) and refresh."; t.classList.remove("hidden"); } }, 1500);
const el = (t, c = "", txt = "") => { const e = document.createElement(t); if (c) e.className = c; if (txt) e.textContent = txt; return e; };
const show = id => { document.querySelectorAll(".screen").forEach(s => s.classList.toggle("hidden", s.id !== id)); if (id === "home") setTimeout(refreshOnline, 0); };
const DAY = 864e5, EMOJIS = ["❤️", "😂", "👍", "😮", "😢", "🔥"], CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

let me, myCode, blocks = new Set(), other = null, chatId = null, lastMsgs = [];
let searching = false, busy = false, cands = [], qUnsub = null, lUnsub = null, tickT = null, beatT = null;
let chatUnsubs = [], lastSend = 0, searchStart = 0;

window.addEventListener("error", e => toast("Error: " + (e.message || "unknown"), 10000));
window.addEventListener("unhandledrejection", e => toast("Error: " + (e.reason?.code || e.reason?.message || "unknown"), 10000));
function toast(t, ms = 3500) { const x = $("#toast"); x.textContent = t; x.classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => x.classList.add("hidden"), ms); }

/* ---------- boot ---------- */
onAuthStateChanged(auth, async u => {
  if (!u) { try { await signInAnonymously(auth); } catch (e) { toast("Sign-in failed: " + e.code); } return; }
  me = u.uid;
  try { await ensureProfile(); } catch (e) { toast("Could not create profile: " + e.code); return; }
  if (await checkBan()) return;
  startPresence();
  onSnapshot(collection(db, "users", me, "blocks"), s => { blocks = new Set(s.docs.map(d => d.id)); });
  watchChats();
  $("#my-code").textContent = myCode;
  show("home");
});

async function ensureProfile() {
  const uref = doc(db, "users", me), s = await getDoc(uref);
  if (s.exists()) { myCode = s.data().code; return; }
  for (let i = 0; i < 8; i++) {
    const code = Array.from({ length: 6 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
    try { await setDoc(doc(db, "codes", code), { uid: me }); await setDoc(uref, { code, createdAt: serverTimestamp() }); myCode = code; return; }
    catch (e) { /* retry with a new code */ }
  }
  throw { code: "code-gen-failed" };
}

/* ---------- ban + presence ---------- */
async function checkBan() {
  try {
    const b = await getDoc(doc(db, "bans", me));
    if (b.exists()) { $("#ban-reason").textContent = b.data().reason || ""; searching = false; closeChat(); show("banned"); return true; }
  } catch (e) { /* no readable ban doc = not banned */ }
  return false;
}
let lastCount = 0;
function startPresence() {
  const ref = doc(db, "presence", me);
  const beat = () => { if (document.visibilityState === "visible") setDoc(ref, { ts: Date.now(), expireAt: new Date(Date.now() + DAY) }).catch(() => {}); };
  beat(); setInterval(beat, 90000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { beat(); refreshOnline(); } });
  addEventListener("pagehide", () => deleteDoc(ref).catch(() => {}));
  setInterval(refreshOnline, 90000);
}
async function refreshOnline() {
  if (document.visibilityState !== "visible" || $("#home").classList.contains("hidden") || Date.now() - lastCount < 20000) return;
  lastCount = Date.now();
  try { const r = await getCountFromServer(query(collection(db, "presence"), where("ts", ">", Date.now() - 180000))); $("#online-n").textContent = Math.max(1, r.data().count); } catch (e) { /* keep old number */ }
}

/* ---------- home ---------- */
$("#copy-code").onclick = () => navigator.clipboard?.writeText(myCode).then(() => toast("UID copied"));
$("#start").onclick = startSearch;
$("#cancel").onclick = () => stopSearch(true);

$("#add").onclick = async () => {
  const code = $("#uid-in").value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) return toast("Enter a valid 6-character UID");
  if (code === myCode) return toast("That is your own UID");
  try {
    const s = await getDoc(doc(db, "codes", code));
    if (!s.exists()) return toast("UID not found");
    const o = s.data().uid;
    if (blocks.has(o)) return toast("You have blocked this user");
    const ref = doc(collection(db, "chats"));
    await setDoc(ref, newChat(o, "direct"));
    $("#uid-in").value = "";
    openChat(ref.id);
  } catch (e) { toast("Could not start chat (you may be blocked)"); }
};

const newChat = (o, kind) => ({ members: [me, o], status: "open", kind, createdAt: serverTimestamp(), expireAt: new Date(Date.now() + 7 * DAY) });

function watchChats() {
  onSnapshot(query(collection(db, "chats"), where("members", "array-contains", me)), { includeMetadataChanges: true }, s => {
    if (searching) {
      const hit = s.docs.find(d => { const c = d.data(); return !d.metadata.hasPendingWrites && c.kind === "random" && c.status === "open" && c.createdAt && c.createdAt.toMillis() > searchStart - 30000; });
      if (hit) { stopSearch(false); openChat(hit.id); return; }
    }
    const ul = $("#chat-list"); ul.replaceChildren();
    const open = s.docs.filter(d => d.data().status === "open")
      .sort((a, b) => (b.data().createdAt?.seconds || 9e9) - (a.data().createdAt?.seconds || 9e9));
    if (!open.length) { ul.append(el("li", "muted", "No chats yet")); return; }
    open.forEach(d => {
      const c = d.data(), li = el("li"), t = c.createdAt ? c.createdAt.toDate().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }) : "now";
      li.append(el("span", "", (c.kind === "direct" ? "UID chat" : "Stranger") + " · " + t));
      const b = el("button", "ghost", "Open"); b.onclick = () => openChat(d.id);
      const x = el("button", "ghost", "End"); x.onclick = () => updateDoc(doc(db, "chats", d.id), { status: "ended", endedBy: me }).catch(() => toast("Could not end chat"));
      const g = el("span", "inline"); g.append(b, x); li.append(g); ul.append(li);
    });
  }, () => {});
}

/* ---------- matching ---------- */
async function startSearch() {
  if (searching) return;
  searching = true; searchStart = Date.now(); show("searching");
  const qref = doc(db, "queue", me);
  try {
    await deleteDoc(qref).catch(() => {});
    await setDoc(qref, { uid: me, status: "waiting", ts: Date.now() });
  } catch (e) { searching = false; if (await checkBan()) return; show("home"); return toast("Could not join the queue: " + e.code); }

  qUnsub = onSnapshot(qref, { includeMetadataChanges: true }, s => {
    if (s.metadata.hasPendingWrites) return; // ignore optimistic local writes (a rejected claim must not open a phantom chat)
    const d = s.data(); if (searching && d?.status === "matched") { const id = d.chatId; stopSearch(false); openChat(id); }
  });
  lUnsub = onSnapshot(query(collection(db, "queue"), where("ts", ">", Date.now() - 20000), limit(15)), s => { cands = s.docs.map(d => d.data()); tryMatch(); });
  beatT = setInterval(() => updateDoc(qref, { ts: Date.now() }).catch(() => {}), 8000);
  tickT = setInterval(tryMatch, 4000);
}

async function tryMatch() {
  if (!searching || busy) return;
  const fresh = Date.now() - 20000;
  const list = cands.filter(c => c.uid !== me && c.status === "waiting" && c.ts > fresh && !blocks.has(c.uid));
  if (!list.length) return;
  busy = true;
  const o = list[Math.floor(Math.random() * list.length)].uid;
  const cref = doc(collection(db, "chats")), b = writeBatch(db);
  b.set(cref, newChat(o, "random"));
  b.update(doc(db, "queue", o), { status: "matched", chatId: cref.id });
  b.update(doc(db, "queue", me), { status: "matched", chatId: cref.id });
  try { await b.commit(); } catch (e) { /* someone else got there first, retry on next tick */ }
  busy = false;
}

addEventListener("pagehide", () => { if (searching && me) deleteDoc(doc(db, "queue", me)).catch(() => {}); });

function stopSearch(cancel) {
  searching = false;
  qUnsub?.(); lUnsub?.(); clearInterval(tickT); clearInterval(beatT);
  qUnsub = lUnsub = null; cands = [];
  deleteDoc(doc(db, "queue", me)).catch(() => {});
  if (cancel) show("home");
}

function ask(msg) {
  return new Promise(res => { const d = $("#cdlg"); $("#cmsg").textContent = msg; d.returnValue = ""; d.onclose = () => res(d.returnValue === "yes"); d.showModal(); });
}

/* ---------- chat ---------- */
function openChat(id) {
  closeChat(); chatId = id; lastMsgs = [];
  $("#msgs").replaceChildren(); $("#banner").classList.add("hidden"); $("#msg-in").disabled = false;
  show("chat"); setTimeout(() => $("#msg-in").focus(), 100);
  chatUnsubs.push(onSnapshot(doc(db, "chats", id), s => {
    const c = s.data();
    if (!c) { if (!s.metadata.hasPendingWrites && !s.metadata.fromCache) { toast("This chat no longer exists"); goHome(); } return; }
    other = c.members.find(m => m !== me);
    const ended = c.status !== "open";
    $("#banner").classList.toggle("hidden", !ended);
    $("#msg-in").disabled = ended;
    $("#btn-end").classList.toggle("hidden", ended);
    $("#chat-state").innerHTML = ended ? "" : '<span class="dot"></span>';
    $("#chat-state").append(ended ? (c.endedBy === me ? "You ended the chat" : "They ended the chat") : "Online chat");
  }, e => { toast("Could not open chat: " + (e.code || e.message), 10000); goHome(); }));
  chatUnsubs.push(onSnapshot(query(collection(db, "chats", id, "messages"), orderBy("ts"), limitToLast(100)), renderMsgs, e => toast("Messages error: " + (e.code || e.message), 10000)));
}
function closeChat() { chatUnsubs.forEach(u => u()); chatUnsubs = []; }
function goHome() { closeChat(); chatId = null; show("home"); }
$("#btn-next").onclick = async () => { if (chatId) await endChat(); closeChat(); chatId = null; startSearch(); };
$("#back").onclick = goHome; $("#banner-home").onclick = goHome;

function renderMsgs(s) {
  const box = $("#msgs"), near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  box.replaceChildren(); lastMsgs = [];
  s.docs.forEach(d => {
    const m = d.data(), mine = m.from === me, r = m.reactions || {};
    lastMsgs.push({ from: mine ? "reporter" : "other", text: m.text });
    const row = el("div", "row " + (mine ? "mine" : "theirs")), b = el("div", "bubble");
    b.textContent = m.text;
    const vals = Object.values(r);
    if (vals.length) b.append(el("span", "rx", vals.join(" ")));
    const pk = el("div", "picker hidden");
    EMOJIS.forEach(e => { const x = el("button", "", e); x.type = "button"; x.onclick = ev => { ev.stopPropagation(); react(d.id, e, r[me]); }; pk.append(x); });
    b.onclick = () => pk.classList.toggle("hidden");
    row.append(b, pk); box.append(row);
  });
  if (near) box.scrollTop = box.scrollHeight;
}

function react(mid, emoji, current) {
  updateDoc(doc(db, "chats", chatId, "messages", mid), { ["reactions." + me]: current === emoji ? deleteField() : emoji }).catch(() => toast("Could not add reaction"));
}

async function send() {
  const inp = $("#msg-in"), text = inp.value.trim();
  if (!text || !chatId) return;
  if (Date.now() - lastSend < 600) return toast("Slow down a little");
  lastSend = Date.now(); inp.value = ""; inp.style.height = "";
  try { await addDoc(collection(db, "chats", chatId, "messages"), { from: me, text, ts: serverTimestamp(), reactions: {}, expireAt: new Date(Date.now() + 7 * DAY) }); }
  catch (err) {
    inp.value = text; let why = "";
    if (await checkBan()) return;
    try { const c = (await getDoc(doc(db, "chats", chatId))).data(); if (c && c.status !== "open") why = " (the other person ended this chat)"; } catch (e2) { why = " (cannot read chat: " + (e2.code || e2.message) + ")"; }
    toast("Message not sent: " + (err.code || err.message) + why, 9000);
  }
}
$("#send").onclick = send;
$("#msg-in").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
$("#msg-in").oninput = e => { e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; };

$("#btn-end").onclick = async () => {
  if (!(await ask("End this chat?"))) return;
  await endChat(); goHome();
};
const endChat = () => updateDoc(doc(db, "chats", chatId), { status: "ended", endedBy: me }).catch(() => {});

$("#btn-block").onclick = async () => {
  if (!other || !(await ask("Block this user? The chat will end."))) return;
  try { await setDoc(doc(db, "users", me, "blocks", other), { ts: serverTimestamp() }); } catch (e) { return toast("Could not block"); }
  await endChat(); toast("User blocked"); goHome();
};

/* ---------- report ---------- */
$("#btn-report").onclick = () => { $("#r-reason").value = ""; $("#r-note").value = ""; $("#rdlg").showModal(); };
$("#r-cancel").onclick = () => $("#rdlg").close();
$("#rform").onsubmit = async e => {
  const reason = $("#r-reason").value;
  if (!reason || !other) return e.preventDefault();
  try {
    await setDoc(doc(db, "reportedChats", chatId), { ts: serverTimestamp() }).catch(() => {}); // marks this chat as reported
    await addDoc(collection(db, "reports"), { reporter: me, reported: other, chatId, reason, note: $("#r-note").value.trim().slice(0, 300), evidence: lastMsgs.slice(-10), ts: serverTimestamp() });
    toast("Report submitted. You can also block this user.");
  } catch (err) { toast("Report failed"); }
};
