/* 點心室：登入、通行碼、Firebase 資料庫連接。
   這個檔案把 Firebase 包裝成帳本程式原本用的介面（db / user / downloads），帳本本身不用改。 */
(function () {
  "use strict";
  const cfg = window.FIREBASE_CONFIG || {};
  const gate = document.getElementById("gate");
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function show(html) { gate.innerHTML = `<div class="gate-card">${html}</div>`; gate.hidden = false; }
  function msg(t, ok) { const m = document.getElementById("g-msg"); if (m) { m.textContent = t || ""; m.className = "g-msg" + (ok ? " ok" : ""); } }

  if (!window.firebase || !cfg.apiKey || /請貼上/.test(cfg.apiKey)) {
    show(`<h1>點心室</h1><p>${window.firebase ? "還沒填 Firebase 設定。請打開 <b>firebase-config.js</b>，貼上 Firebase 主控台給你的設定（部署教學第 3 步）。" : "無法載入 Firebase 程式，請確認網路連線後重新整理。"}</p>`);
    return;
  }

  firebase.initializeApp(cfg);
  const auth = firebase.auth();
  auth.languageCode = "zh-TW";
  const fs = firebase.firestore();
  try { fs.settings({ ignoreUndefinedProperties: true, merge: true, experimentalForceLongPolling: true }); } catch (e) { }
  try { fs.enablePersistence().catch(() => { }); } catch (e) { }

  const nameOf = u => (u && (u.displayName || (u.email || "").split("@")[0])) || "（未命名）";
  let started = false, me = null, owner = false;

  const ERR = {
    "auth/invalid-credential": "Email 或密碼不對。", "auth/wrong-password": "Email 或密碼不對。", "auth/user-not-found": "找不到這個帳號，請先按「註冊新帳號」。",
    "auth/invalid-login-credentials": "Email 或密碼不對。", "auth/email-already-in-use": "這個 Email 已經註冊過，請直接按「登入」。",
    "auth/weak-password": "密碼至少要 6 個字。", "auth/invalid-email": "Email 格式不對。", "auth/missing-password": "請輸入密碼。",
    "auth/network-request-failed": "網路連線失敗，請確認網路後再試。", "auth/too-many-requests": "嘗試太多次，請過幾分鐘再試。",
    "auth/unauthorized-domain": "這個網址還沒加入 Firebase 的「已授權網域」（部署教學第 5 步）。",
    "auth/operation-not-allowed": "Firebase 還沒開啟這種登入方式（部署教學第 3 步）。",
    "auth/popup-closed-by-user": "", "auth/cancelled-popup-request": ""
  };
  const errText = e => (e && e.code in ERR) ? ERR[e.code] : "登入失敗：" + ((e && (e.code || e.message)) || "");

  /* ---------- 登入畫面 ---------- */
  // iPhone 從主畫面打開時，Google 登入會失敗（Apple 把儲存空間隔開），只能用 Email
  const iosApp = (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))
    && (navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches));
  // 學員用「學號＋名字」登入：背後自動換成一個固定的帳號（不會寄信）
  const SID_DOMAIN = "student.dessert-c5d5b.web.app";
  const normName = n => String(n || "").replace(/\s+/g, "");
  function sidEmail(sid) {
    const t = String(sid).trim().toLowerCase();
    if (/^[a-z0-9._-]+$/.test(t)) return t + "@" + SID_DOMAIN;
    return "x" + Array.from(new TextEncoder().encode(t)).map(b => b.toString(16).padStart(2, "0")).join("") + "@" + SID_DOMAIN;
  }
  const MGR_DOMAIN = "manager.dessert-c5d5b.web.app";
  let mgrBusy = false;
  const sidPass = (sid, name) => "snack:" + String(sid).trim().toLowerCase() + ":" + normName(name);
  let pendingCode = "", pendingSid = "", pendingKey = "", justCreated = false, nextLoginMsg = "";
  async function rosterKey(sid, name) {
    const t = String(sid || "").trim().toLowerCase() + "|" + normName(name);
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
    return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, "0")).join("");
  }

  function showLogin() {
    show(`<h1>點心室</h1>
      <p class="g-muted">輸入學號和名字就能登入（要和學員名單上的一樣）。</p>
      <form id="g-sform" class="g-form">
        <input id="g-sid" placeholder="學號" autocomplete="username" autocapitalize="off" required>
        <input id="g-sname" placeholder="名字" autocomplete="name" required>
        <button class="btn pri g-big" type="submit">登入</button>
      </form>
      <p id="g-msg" class="g-msg"></p>
      <details class="g-owner" id="g-mgrbox"><summary style="cursor:pointer;font-weight:700">管理者登入</summary>
      <form id="g-mform" class="g-form" style="margin-top:10px">
        <input id="g-mname" placeholder="管理者名稱" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required>
        <input id="g-mcode" type="text" placeholder="管理者驗證碼" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required>
        <button class="btn pri g-big" type="submit">以管理者登入</button>
      </form></details>
      <details class="g-owner"><summary class="g-small" style="cursor:pointer">其他登入方式（Email／Google）</summary>
      <div class="g-form" style="margin-top:10px">
      ${iosApp ? `<p class="g-small">iPhone 主畫面 App 不能用 Google 登入，請用 Email ＋ 密碼。</p>` : `<button class="btn g-big" id="g-google" type="button">用 Google 帳號登入</button>`}
      <form id="g-form" class="g-form">
        <input id="g-email" type="email" placeholder="Email" autocomplete="email" required>
        <input id="g-pass" type="password" placeholder="密碼" autocomplete="current-password" required>
        <div class="g-row"><button class="btn" type="submit">Email 登入</button><button class="btn" type="button" id="g-signup">第一次使用：建立密碼</button><button class="btn ghost" type="button" id="g-reset">忘記密碼</button></div>
      </form></div></details>`);
    document.getElementById("g-sform").onsubmit = async ev => {
      ev.preventDefault();
      const sid = document.getElementById("g-sid").value.trim(), name = document.getElementById("g-sname").value.trim();
      nextLoginMsg = "";
      if (!sid || !name) { msg("請填學號和名字。"); return; }
      pendingSid = sid; pendingKey = await rosterKey(sid, name); justCreated = false;
      try { localStorage.setItem("lookupQ", sid); } catch (e) { }
      msg("登入中…", true);
      const email = sidEmail(sid), pw = sidPass(sid, name);
      try { await auth.signInWithEmailAndPassword(email, pw); return; }
      catch (e) { if (!e || !/invalid-credential|user-not-found|wrong-password|invalid-login/.test(e.code || "")) { msg(errText(e)); return; } }
      try {
        justCreated = true;
        const cred = await auth.createUserWithEmailAndPassword(email, pw);
        await cred.user.updateProfile({ displayName: name });
        handleUser(auth.currentUser, true);
      } catch (e) {
        msg(e && e.code === "auth/email-already-in-use" ? "這個學號已經登入過，但名字和上次輸入的不一樣。請輸入和第一次一樣的名字。" : errText(e));
      }
    };
    document.getElementById("g-mform").onsubmit = async ev => {
      ev.preventDefault();
      const name = document.getElementById("g-mname").value.replace(/\s+/g, "").toUpperCase(), code = document.getElementById("g-mcode").value.replace(/\s+/g, "").toLowerCase();
      nextLoginMsg = "";
      if (!name || !code) { msg("請填管理者名稱和驗證碼。"); return; }
      msg("確認中…", true);
      mgrBusy = true;
      const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n))).map(b => b.toString(16).padStart(2, "0")).join("");
      let cred = null;
      try {
        cred = await auth.createUserWithEmailAndPassword("m" + rnd(8) + "@" + MGR_DOMAIN, rnd(16));
        await cred.user.updateProfile({ displayName: name });
        await fs.doc("managers/" + cred.user.uid).set({ code, name, at: new Date().toISOString() });
        mgrBusy = false;
        handleUser(auth.currentUser, true);
      } catch (e) {
        mgrBusy = false;
        const denied = e && e.code === "permission-denied";
        try { if (cred) await cred.user.delete(); } catch (x) { try { await auth.signOut(); } catch (y) { } }
        nextLoginMsg = denied ? "管理者名稱或驗證碼不對，請再確認一次（不分大小寫）。" : errText(e) + "（" + ((e && (e.code || e.message)) || "") + "）";
        showLogin(); const box = document.getElementById("g-mgrbox"); if (box) box.open = true;
      }
    };
    const em = () => document.getElementById("g-email").value.trim(), pw = () => document.getElementById("g-pass").value;
    if (document.getElementById("g-google")) document.getElementById("g-google").onclick = async () => {
      msg("");
      const prov = new firebase.auth.GoogleAuthProvider();
      try { await auth.signInWithPopup(prov); }
      catch (e) {
        if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) msg("這裡不能用 Google 登入，請改用 Email 登入（或用 Safari／Chrome 打開網址）。");
        else msg(errText(e));
      }
    };
    document.getElementById("g-form").onsubmit = async ev => {
      ev.preventDefault(); msg("登入中…", true);
      try { await auth.signInWithEmailAndPassword(em(), pw()); }
      catch (e) { msg(e && /invalid-credential|wrong-password|user-not-found|invalid-login/.test(e.code || "") ? "Email 或密碼不對。第一次用這個 Email 請按「第一次使用：建立密碼」；忘記密碼請按「忘記密碼」。" : errText(e)); }
    };
    document.getElementById("g-signup").onclick = async () => {
      if (!em() || !pw()) { msg("請填 Email 和想設定的密碼（至少 6 個字）。"); return; }
      msg("建立中…", true);
      try {
        const cred = await auth.createUserWithEmailAndPassword(em(), pw());
        try { await cred.user.sendEmailVerification(); } catch (e) { }
        handleUser(auth.currentUser, true);
      } catch (e) { msg(e && e.code === "auth/email-already-in-use" ? "這個 Email 已經有帳號了：請直接按「Email 登入」；忘記密碼請按「忘記密碼」重設。" : errText(e)); }
    };
    document.getElementById("g-reset").onclick = async () => {
      if (!em()) { msg("請先在上面填你的 Email，再按「忘記密碼」。"); return; }
      try { await auth.sendPasswordResetEmail(em()); msg("已寄出重設密碼的信，請到信箱收信。", true); } catch (e) { msg(errText(e)); }
    };
    if (nextLoginMsg) msg(nextLoginMsg);
  }

  /* ---------- 負責人 Email 驗證 ---------- */
  function showVerify(u) {
    show(`<h1>請驗證你的 Email</h1>
      <p>驗證信已寄到 <b>${esc(u.email)}</b>。請到信箱（也看一下垃圾郵件）打開信、點裡面的連結，再回來按「我已完成驗證」。</p>
      <div class="g-row"><button class="btn pri" id="g-done">我已完成驗證</button><button class="btn" id="g-resend">重寄驗證信</button><button class="btn ghost" id="g-out">登出</button></div>
      <p id="g-msg" class="g-msg"></p>`);
    document.getElementById("g-done").onclick = async () => {
      await u.reload(); await u.getIdToken(true);
      if (auth.currentUser.emailVerified) handleUser(auth.currentUser, true); else msg("還沒驗證成功，請確認已點了信裡的連結。");
    };
    document.getElementById("g-resend").onclick = async () => { try { await u.sendEmailVerification(); msg("已重寄，請到信箱收信。", true); } catch (e) { msg(errText(e)); } };
    document.getElementById("g-out").onclick = () => auth.signOut();
  }

  /* ---------- 通行碼 ---------- */
  function showCode(u) {
    show(`<h1>輸入通行碼</h1>
      <p>你好，${esc(nameOf(u))}。第一次使用請輸入負責人給你的通行碼，之後就不用再輸入。</p>
      <form id="g-codeform" class="g-form"><input id="g-code" placeholder="通行碼" autocomplete="off" required style="font-size:18px">
      <div class="g-row"><button class="btn pri" type="submit">進入帳本</button><button class="btn ghost" type="button" id="g-out">換一個帳號登入</button></div></form>
      <p id="g-msg" class="g-msg"></p>`);
    document.getElementById("g-out").onclick = () => auth.signOut();
    document.getElementById("g-codeform").onsubmit = async ev => {
      ev.preventDefault(); msg("確認中…", true);
      const code = document.getElementById("g-code").value.trim();
      try {
        await fs.doc("members/" + u.uid).set({ code, name: nameOf(u), email: u.email || "", at: new Date().toISOString() });
        try { localStorage.setItem("member:" + u.uid, "1"); } catch (e) { }
        start(u);
      } catch (e) { msg(e && e.code === "permission-denied" ? "通行碼不對，請再確認一次。" : "無法連線，請確認網路後再試。"); }
    };
  }

  /* ---------- 登入狀態 ---------- */
  auth.getRedirectResult().catch(e => { if (!started) { showLogin(); msg(errText(e)); } });
  auth.onAuthStateChanged(u => {
    if (!u) { if (started) location.reload(); else showLogin(); return; }
    handleUser(u, false);
  });

  let busy = false, checkedUid = "";
  async function handleUser(u, force) {
    if (started || busy || mgrBusy) return;
    if (!force && checkedUid === u.uid) return;   // 同一個帳號已經檢查過，不要重畫畫面
    // 剛用學號建立的帳號：等名字存好（updateProfile）後再繼續
    if (!force && (u.email || "").endsWith("@" + SID_DOMAIN) && !u.displayName) return;
    busy = true; checkedUid = u.uid;
    try { await checkUser(u); } finally { busy = false; }
  }
  async function checkUser(u) {
    const prof = { name: nameOf(u), email: (u.email || "").toLowerCase(), at: new Date().toISOString() };
    if (pendingSid && (u.email || "").endsWith("@" + SID_DOMAIN)) prof.sid = pendingSid;
    fs.doc("profiles/" + u.uid).set(prof, { merge: true }).catch(() => { });
    // 負責人：安全規則只讓負責人讀「通行碼」，讀得到就是負責人
    show(`<h1>點心室</h1><p class="g-muted">正在確認你的身分…</p>`);
    try { await fs.doc("secret/gate").get(); owner = true; try { localStorage.setItem("owner:" + u.uid, "1"); } catch (e) { } }
    catch (e) {
      if (e && e.code === "permission-denied") { try { localStorage.removeItem("owner:" + u.uid); } catch (x) { } }
      else { try { owner = localStorage.getItem("owner:" + u.uid) === "1"; } catch (x) { } }
    }
    if (owner) { start(u); return; }
    // 管理者帳號但沒有權限（驗證碼沒通過或被移除）：登出
    if ((u.email || "").endsWith("@" + MGR_DOMAIN)) { nextLoginMsg = "這個管理者登入已失效，請重新輸入管理者驗證碼。"; checkedUid = ""; try { await auth.signOut(); } catch (e) { } return; }
    // 自己用 Email 建立、還沒驗證的帳號：先驗證（負責人幫忙設定密碼的帳號不用）
    if ((u.providerData || []).some(p => p && p.providerId === "password") && !(u.email || "").endsWith("@" + SID_DOMAIN) && !u.emailVerified) { showVerify(u); return; }
    let member = false;
    try { member = localStorage.getItem("member:" + u.uid) === "1"; } catch (e) { }
    if (!member) {
      try { const d = await fs.doc("members/" + u.uid).get(); member = d.exists; } catch (e) { }
      if (member) { try { localStorage.setItem("member:" + u.uid, "1"); } catch (e) { } }
    }
    if (!member && pendingKey) {
      const key = pendingKey; pendingKey = "";
      try {
        await fs.doc("members/" + u.uid).set({ key, sid: pendingSid, name: nameOf(u), at: new Date().toISOString() });
        member = true; try { localStorage.setItem("member:" + u.uid, "1"); } catch (e) { }
      } catch (e) {
        nextLoginMsg = e && e.code === "permission-denied" ? "學號「" + pendingSid + "」和名字「" + nameOf(u) + "」不在學員名單上。請確認有沒有打錯，或請點心服事者先把你加進名單。" : "無法連線，請確認網路後再試。";
        checkedUid = "";
        try { if (justCreated) await u.delete(); else await auth.signOut(); } catch (x) { try { await auth.signOut(); } catch (y) { } }
        return;
      }
    }
    if (!member && pendingCode) {
      const code = pendingCode; pendingCode = "";
      try {
        await fs.doc("members/" + u.uid).set({ code, name: nameOf(u), email: u.email || "", at: new Date().toISOString() });
        member = true; try { localStorage.setItem("member:" + u.uid, "1"); } catch (e) { }
      } catch (e) { showCode(u); msg(e && e.code === "permission-denied" ? "通行碼不對，請再確認一次。" : "無法連線，請確認網路後再試。"); return; }
    }
    if (member) start(u); else showCode(u);
  }

  /* ---------- 把 Firebase 包裝成帳本用的介面 ---------- */
  const isPlain = v => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  // 帳本的 update 是「深層合併」；Firestore 的 update 會整個換掉，所以拆成一個一個欄位路徑
  function flatten(obj, path, args, depth) {
    for (const k of Object.keys(obj)) {
      const v = obj[k], p = path.concat(k);
      if (isPlain(v) && Object.keys(v).length) flatten(v, p, args, depth + 1);
      else args.push(new firebase.firestore.FieldPath(...p), (v === undefined || (v === null && depth > 0)) ? firebase.firestore.FieldValue.delete() : v);
    }
    return args;
  }
  function wrapDoc(ref) {
    return {
      id: ref.id,
      get: () => ref.get(),
      set: (d, o) => o ? ref.set(d, o) : ref.set(d),
      update: patch => { const a = flatten(patch || {}, [], [], 0); return a.length ? ref.update(...a) : Promise.resolve(); },
      delete: () => ref.delete(),
      onSnapshot: (n, e) => ref.onSnapshot(n, e)
    };
  }
  const dbShim = {
    doc: p => wrapDoc(fs.doc(p)),
    collection: p => { const c = fs.collection(p); return { add: d => c.add(d).then(wrapDoc), get: () => c.get(), onSnapshot: (n, e) => c.onSnapshot(n, e), doc: id => wrapDoc(c.doc(id)) }; }
  };
  const userShim = {
    id: async () => me && me.uid,
    isOwner: async () => owner,
    canEdit: async () => false,
    name: () => nameOf(me),
    search: async q => {
      q = String(q || "").trim().toLowerCase(); if (!q) return [];
      const s = await fs.collection("profiles").get();
      return s.docs.map(d => Object.assign({ id: d.id }, d.data()))
        .filter(p => String(p.name || "").toLowerCase().includes(q) || String(p.email || "").includes(q) || String(p.sid || "").toLowerCase().includes(q))
        .slice(0, 20).map(p => ({ id: p.id, name: (p.name || "") + (p.sid ? "（學號 " + p.sid + "）" : p.email && !p.email.endsWith("@" + SID_DOMAIN) ? "（" + p.email + "）" : ""), isMe: p.id === me.uid }));
    },
    profiles: async ids => {
      const out = {};
      await Promise.all(ids.map(async id => { try { const d = await fs.doc("profiles/" + id).get(); if (d.exists) out[id] = { name: d.data().name || d.data().email }; } catch (e) { } }));
      return out;
    }
  };
  const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv;charset=utf-8", html: "text/html;charset=utf-8", json: "application/json", pdf: "application/pdf" };
  const dlShim = {
    save: async ({ filename, data }) => {
      const ext = String(filename).split(".").pop().toLowerCase();
      const blob = new Blob([data], { type: TYPES[ext] || "application/octet-stream" });
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (ios && navigator.canShare) {
        const file = new File([blob], filename, { type: blob.type });
        if (navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file] }); return; }
          catch (e) { if (e && e.name === "AbortError") { const x = new Error("declined"); x.code = "declined"; throw x; } }
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  };

  function start(u) {
    if (started) return;
    started = true; me = u;
    const shims = { db: dbShim, user: userShim, downloads: dlShim };
    window.claude = { use: async name => shims[name] || null };
    window.FB = { fs, auth, user: u };
    fs.doc("members/" + u.uid).get().then(d => { if (d.exists && d.data().key) { window.FB.memberKey = d.data().key; if (window.__reapplyAccess) window.__reapplyAccess(); } }).catch(() => { });
    gate.hidden = true; gate.innerHTML = "";
    const box = document.querySelector(".weekbox");
    if (box && !document.getElementById("logoutBtn")) {
      const b = document.createElement("button"); b.className = "btn sm ghost"; b.id = "logoutBtn"; b.textContent = "登出";
      b.title = nameOf(u) + ((u.email || "").endsWith("@" + SID_DOMAIN) ? "" : (u.email || "").endsWith("@" + MGR_DOMAIN) ? "（管理者）" : u.email ? "（" + u.email + "）" : "");
      b.onclick = () => { if (confirm("要登出 " + b.title + " 嗎？")) auth.signOut(); };
      box.appendChild(b);
    }
    window.__gateReady = true;
    if (window.__startApp) window.__startApp();
  }
})();
