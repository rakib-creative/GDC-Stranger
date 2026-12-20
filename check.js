import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection, query, where, orderBy, limitToLast, getDocs, writeBatch, serverTimestamp, getCountFromServer } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const cfg = {
  apiKey: "AIzaSyDSqLPBMV4k2wWWvqadgHSeZ60AtwQw3Ig", authDomain: "gdc-stranger.firebaseapp.com", projectId: "gdc-stranger",
  storageBucket: "gdc-stranger.firebasestorage.app", messagingSenderId: "549195846653", appId: "1:549195846653:web:838be863acbb41e36dff94"
};
const out = document.getElementById("out");
const log = s => { out.textContent += s + "\n"; };
let pass = 0, fail = 0;
async function t(name, fn, expectFail = false) {
  try { await fn(); if (expectFail) { fail++; log("FAIL  " + name + "  (should have been blocked, but it was allowed)"); } else { pass++; log("PASS  " + name); } }
  catch (e) { const c = e.code || e.message; if (expectFail) { pass++; log("PASS  " + name + "  (correctly blocked)"); } else { fail++; log("FAIL  " + name + "  -> " + c); } }
}
document.getElementById("run").onclick = async () => {
  out.textContent = ""; pass = fail = 0;
  const appA = initializeApp(cfg, "A"), appB = initializeApp(cfg, "B");
  const authA = getAuth(appA), authB = getAuth(appB);
  const dbA = initializeFirestore(appA, { experimentalForceLongPolling: true }), dbB = initializeFirestore(appB, { experimentalForceLongPolling: true });
  let A, B;
  try { A = (await signInAnonymously(authA)).user.uid; B = (await signInAnonymously(authB)).user.uid; log("PASS  anonymous sign-in (two test users)"); pass++; }
  catch (e) { log("FAIL  anonymous sign-in -> " + (e.code || e.message) + "\nEnable Authentication > Sign-in method > Anonymous, and add this site's domain under Authorized domains."); return; }

  const code = Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[^A-Z0-9]/g, "X").padEnd(6, "X");
  await t("create own profile + UID code", async () => { await setDoc(doc(dbA, "codes", code), { uid: A }); await setDoc(doc(dbA, "users", A), { code, createdAt: serverTimestamp() }); });
  await t("read own profile", async () => { await getDoc(doc(dbA, "users", A)); });
  await t("other user can look up UID code", async () => { await getDoc(doc(dbB, "codes", code)); });

  await t("presence (online counter) write", async () => { await setDoc(doc(dbA, "presence", A), { ts: Date.now(), expireAt: new Date(Date.now() + 864e5) }); });
  await t("online counter read", async () => { const r = await getCountFromServer(query(collection(dbA, "presence"), where("ts", ">", Date.now() - 180000))); if (r.data().count < 1) throw { code: "count is 0" }; });
  await t("ban check readable (not banned)", async () => { const b = await getDoc(doc(dbA, "bans", A)); if (b.exists()) throw { code: "banned" }; });
  await t("normal user cannot read the reports", async () => { await getDocs(collection(dbA, "reports")); }, true);
  await t("normal user cannot ban anyone", async () => { await setDoc(doc(dbA, "bans", B), { reason: "x" }); }, true);
  await t("B joins queue", async () => { await deleteDoc(doc(dbB, "queue", B)); await setDoc(doc(dbB, "queue", B), { uid: B, status: "waiting", ts: Date.now() }); });
  await t("A joins queue", async () => { await deleteDoc(doc(dbA, "queue", A)); await setDoc(doc(dbA, "queue", A), { uid: A, status: "waiting", ts: Date.now() }); });
  await t("A can list waiting users", async () => { await getDocs(query(collection(dbA, "queue"), where("ts", ">", Date.now() - 60000))); });
  await t("heartbeat update", async () => { await updateDoc(doc(dbA, "queue", A), { ts: Date.now() }); });

  const cref = doc(collection(dbA, "chats"));
  await t("MATCH: A claims B (atomic batch)", async () => {
    const b = writeBatch(dbA);
    b.set(cref, { members: [A, B], status: "open", kind: "random", createdAt: serverTimestamp(), expireAt: new Date(Date.now() + 7 * 864e5) });
    b.update(doc(dbA, "queue", B), { status: "matched", chatId: cref.id });
    b.update(doc(dbA, "queue", A), { status: "matched", chatId: cref.id });
    await b.commit();
  });
  await t("B sees it was matched", async () => { const s = await getDoc(doc(dbB, "queue", B)); if (s.data()?.chatId !== cref.id) throw { code: "queue doc not updated" }; });
  await t("B can open the chat (read chat doc)", async () => { const s = await getDoc(doc(dbB, "chats", cref.id)); if (!s.exists()) throw { code: "missing" }; });
  await t("B can list its chats", async () => { await getDocs(query(collection(dbB, "chats"), where("members", "array-contains", B))); });
  await t("A sends message", async () => { await addDoc(collection(dbA, "chats", cref.id, "messages"), { from: A, text: "hello", ts: serverTimestamp(), reactions: {}, expireAt: new Date(Date.now() + 7 * 864e5) }); });
  await t("B sends message", async () => { await addDoc(collection(dbB, "chats", cref.id, "messages"), { from: B, text: "hi", ts: serverTimestamp(), reactions: {}, expireAt: new Date(Date.now() + 7 * 864e5) }); });
  let mid;
  await t("B reads messages", async () => { const s = await getDocs(query(collection(dbB, "chats", cref.id, "messages"), orderBy("ts"), limitToLast(100))); if (s.size < 2) throw { code: "only " + s.size + " messages" }; mid = s.docs[0].id; });
  await t("B reacts to a message", async () => { await updateDoc(doc(dbB, "chats", cref.id, "messages", mid), { ["reactions." + B]: "❤️" }); });
  await t("B cannot fake A's reaction", async () => { await updateDoc(doc(dbB, "chats", cref.id, "messages", mid), { ["reactions." + A]: "😂" }); }, true);
  await t("member can mark a chat as reported", async () => { await setDoc(doc(dbA, "reportedChats", cref.id), { ts: serverTimestamp() }); });
  await t("outsider cannot mark someone else's chat", async () => { await setDoc(doc(dbA, "reportedChats", "not-my-chat"), { ts: serverTimestamp() }); }, true);
  await t("report a user", async () => { await addDoc(collection(dbA, "reports"), { reporter: A, reported: B, chatId: cref.id, reason: "Spam", note: "", evidence: [], ts: serverTimestamp() }); });
  await t("A blocks B", async () => { await setDoc(doc(dbA, "users", A, "blocks", B), { ts: serverTimestamp() }); });
  await t("A ends the chat", async () => { await updateDoc(doc(dbA, "chats", cref.id), { status: "ended", endedBy: A }); });
  await t("nobody can send after the chat ended", async () => { await addDoc(collection(dbB, "chats", cref.id, "messages"), { from: B, text: "late", ts: serverTimestamp(), reactions: {}, expireAt: new Date(Date.now() + 7 * 864e5) }); }, true);
  await t("blocked user cannot start a new chat", async () => { await addDoc(collection(dbB, "chats"), { members: [B, A], status: "open", kind: "direct", createdAt: serverTimestamp(), expireAt: new Date(Date.now() + 7 * 864e5) }); }, true);
  await t("cleanup", async () => { await deleteDoc(doc(dbA, "users", A, "blocks", B)); await deleteDoc(doc(dbA, "queue", A)); await deleteDoc(doc(dbB, "queue", B)); await deleteDoc(doc(dbA, "presence", A)); });
  log("\nRESULT: " + pass + " passed, " + fail + " failed" + (fail ? "\nSend this screenshot." : "\nRules and database are fine."));
};
