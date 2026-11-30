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
  function showLogin() {
    show(`<h1>點心室</h1>
      <p class="g-muted">請先登入。第一次登入的人，要再輸入負責人給的「通行碼」。</p>
      ${iosApp ? `<p class="g-small" style="font-size:13px">iPhone 主畫面 App 請用 Email 登入。第一次用請填 Email、密碼、名字，再按「註冊新帳號」。</p>` : `<button class="btn pri g-big" id="g-google">用 Google 帳號登入</button>
      <div class="g-or"><span>或用 Email</span></div>`}
      <form id="g-form" class="g-form">
        <input id="g-email" type="email" placeholder="Email" autocomplete="email" required>
        <input id="g-pass" type="password" placeholder="密碼（至少 6 個字）" autocomplete="current-password" required>
        <input id="g-name" placeholder="你的名字（註冊時才需要）" autocomplete="name">
        <div class="g-row"><button class="btn pri" type="submit">登入</button><button class="btn" type="button" id="g-signup">註冊新帳號</button><button class="btn ghost" type="button" id="g-reset">忘記密碼</button></div>
      </form>
      <p id="g-msg" class="g-msg"></p>
      ${iosApp ? "" : `<p class="g-small">iPhone 加到主畫面後只能用 Email 登入；用 LINE 打開連結時如果 Google 登入失敗，也請改用 Email。</p>`}`);
    const em = () => document.getElementById("g-email").value.trim(), pw = () => document.getElementById("g-pass").value;
    if (document.getElementById("g-google")) document.getElementById("g-google").onclick = async () => {
      msg("");
      const prov = new firebase.auth.GoogleAuthProvider();
      try { await auth.signInWithPopup(prov); }
      catch (e) {
        if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) msg("這裡不能用 Google 登入，請改用下面的 Email 登入（或用 Safari／Chrome 打開網址）。");
        else msg(errText(e));
      }
    };
    document.getElementById("g-form").onsubmit = async ev => {
      ev.preventDefault(); msg("登入中…", true);
      try { await auth.signInWithEmailAndPassword(em(), pw()); } catch (e) { msg(errText(e)); }
    };
    document.getElementById("g-signup").onclick = async () => {
      const name = document.getElementById("g-name").value.trim();
      if (!em() || !pw()) { msg("請填 Email 和密碼。"); return; }
      if (!name) { msg("註冊時請填你的名字，負責人才認得你。"); document.getElementById("g-name").focus(); return; }
      msg("註冊中…", true);
      try {
        const cred = await auth.createUserWithEmailAndPassword(em(), pw());
        await cred.user.updateProfile({ displayName: name });
        handleUser(auth.currentUser, true);
      } catch (e) { msg(errText(e)); }
    };
    document.getElementById("g-reset").onclick = async () => {
      if (!em()) { msg("請先在上面填你的 Email，再按「忘記密碼」。"); return; }
      try { await auth.sendPasswordResetEmail(em()); msg("已寄出重設密碼的信，請到信箱收信。", true); } catch (e) { msg(errText(e)); }
    };
  }

  /* ---------- 負責人 Email 驗證 ---------- */
  function showVerify(u) {
    show(`<h1>請驗證你的 Email</h1>
      <p>${esc(u.email)} 是負責人帳號，要先驗證 Email 才能管理帳本。請到信箱找 Firebase 寄來的信，點裡面的連結，再回來按「我已完成驗證」。</p>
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

  async function handleUser(u, force) {
    if (started) return;
    if (u.email && !u.displayName && !force) { /* Email 帳號沒填名字也沒關係 */ }
    fs.doc("profiles/" + u.uid).set({ name: nameOf(u), email: (u.email || "").toLowerCase(), at: new Date().toISOString() }, { merge: true }).catch(() => { });
    // 負責人：安全規則只讓負責人讀「通行碼」，讀得到就是負責人
    show(`<h1>點心室</h1><p class="g-muted">正在確認你的身分…</p>`);
    try { await fs.doc("secret/gate").get(); owner = true; try { localStorage.setItem("owner:" + u.uid, "1"); } catch (e) { } }
    catch (e) {
      if (e && e.code === "permission-denied") { try { localStorage.removeItem("owner:" + u.uid); } catch (x) { } }
      else { try { owner = localStorage.getItem("owner:" + u.uid) === "1"; } catch (x) { } }
    }
    if (owner) { start(u); return; }
    let member = false;
    try { member = localStorage.getItem("member:" + u.uid) === "1"; } catch (e) { }
    if (!member) {
      try { const d = await fs.doc("members/" + u.uid).get(); member = d.exists; } catch (e) { }
      if (member) { try { localStorage.setItem("member:" + u.uid, "1"); } catch (e) { } }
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
        .filter(p => String(p.name || "").toLowerCase().includes(q) || String(p.email || "").includes(q))
        .slice(0, 20).map(p => ({ id: p.id, name: (p.name || "") + (p.email ? "（" + p.email + "）" : ""), isMe: p.id === me.uid }));
    },
    profiles: async ids => {
      const out = {};
      await Promise.all(ids.map(async id => { try { const d = await fs.doc("profiles/" + id).get(); if (d.exists) out[id] = { name: d.data().name || d.data().email }; } catch (e) { } }));
      return out;
    }
  };
  const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv;charset=utf-8", html: "text/html;charset=utf-8", json: "application/json" };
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
    gate.hidden = true; gate.innerHTML = "";
    const box = document.querySelector(".weekbox");
    if (box && !document.getElementById("logoutBtn")) {
      const b = document.createElement("button"); b.className = "btn sm ghost"; b.id = "logoutBtn"; b.textContent = "登出";
      b.title = nameOf(u) + (u.email ? "（" + u.email + "）" : "");
      b.onclick = () => { if (confirm("要登出 " + b.title + " 嗎？")) auth.signOut(); };
      box.appendChild(b);
    }
    window.__gateReady = true;
    if (window.__startApp) window.__startApp();
  }
})();
