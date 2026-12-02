const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LANGS = { c: "Bahasa C", py: "Python", html: "HTML", css: "CSS", js: "JavaScript" };

  if (SUPABASE_URL.startsWith("ISI_")) {
    document.body.insertAdjacentHTML("afterbegin", "<p class='wrap' style='color:var(--warn)'>Isi SUPABASE_URL dan SUPABASE_ANON_KEY di index.html terlebih dahulu.</p>");
  }
  // Dibaca sebelum Supabase membersihkan alamat, untuk mendeteksi konfirmasi email
  const justConfirmed = /type=(signup|email|recovery)/.test(location.hash) || /access_token=/.test(location.hash) || new URLSearchParams(location.search).get("type") === "signup";
  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  let me = null;           // profil pengguna
  let lessons = [];        // semua materi, urut lang lalu position
  let subs = {};           // lesson_id -> submission milik saya
  let prog = {};           // lesson_id -> progress milik saya
  let cur = { lang: "c", lesson: null };
  let signupMode = false;
  let pendingFile = null;

  // ---------- Data ----------
  const langLessons = lang => lessons.filter(l => l.lang === lang);
  function unlocked(l) {
    const same = langLessons(l.lang);
    const idx = same.findIndex(x => x.id === l.id);
    if (idx === 0) return true;
    const prev = same[idx - 1];
    return subs[prev.id] && subs[prev.id].status === "approved";
  }
  function statusOf(l) {
    if (!unlocked(l)) return "Terkunci";
    const s = subs[l.id];
    if (s && s.status === "approved") return "Disetujui";
    if (s && s.status === "rejected") return "Ditolak";
    if (s) return "Menunggu";
    if (prog[l.id] && prog[l.id].watched) return "Sudah dibaca";
    return "Belum";
  }

  async function loadMine() {
    const uid = me.id;
    const [{ data: ls }, { data: ss }, { data: ps }] = await Promise.all([
      sb.from("lessons").select("id,lang,position,title,body,quiz").order("lang").order("position"),
      sb.from("submissions").select("*").eq("user_id", uid),
      sb.from("progress").select("*").eq("user_id", uid)
    ]);
    lessons = ls || [];
    subs = {}; (ss || []).forEach(s => subs[s.lesson_id] = s);
    prog = {}; (ps || []).forEach(p => prog[p.lesson_id] = p);
  }

  async function saveProgress(lessonId, patch) {
    const row = Object.assign({ user_id: me.id, lesson_id: lessonId }, prog[lessonId] || {}, patch);
    prog[lessonId] = row;
    const { error } = await sb.from("progress").upsert(row, { onConflict: "user_id,lesson_id" });
    return error;
  }

  // ---------- Auth ----------
  function showAuth(msg) {
    $("auth").classList.remove("hidden");
    ["v-home", "v-learn", "v-progress", "v-admin", "v-account", "v-certificate"].forEach(v => $(v).classList.add("hidden"));
    $("links").classList.add("hidden");
    $("acct").classList.add("hidden");
    if (msg) $("authMsg").textContent = msg;
  }
  $("toggleAuth").addEventListener("click", () => {
    signupMode = !signupMode;
    $("authTitle").textContent = signupMode ? "Daftar" : "Masuk";
    $("authBtn").textContent = signupMode ? "Daftar" : "Masuk";
    $("toggleAuth").textContent = signupMode ? "Sudah punya akun? Masuk" : "Belum punya akun? Daftar";
    $("signupFields").classList.toggle("hidden", !signupMode);
    $("authMsg").textContent = "";
  });
  $("authBtn").addEventListener("click", async () => {
    const email = $("sEmail").value.trim(), password = $("sPass").value;
    $("authBtn").disabled = true; $("authMsg").className = "msg";
    let error;
    if (signupMode) {
      const name = $("sName").value.trim() || "Siswa";
      ({ error } = await sb.auth.signUp({ email, password, options: { data: { name } } }));
      if (!error) $("authMsg").textContent = "Pendaftaran berhasil. Jika diminta, cek email untuk konfirmasi lalu masuk.";
    } else {
      ({ error } = await sb.auth.signInWithPassword({ email, password }));
      if (!error) return safeStart();
    }
    if (error) { $("authMsg").classList.add("warn"); $("authMsg").textContent = error.message; }
    $("authBtn").disabled = false;
  });

  // ---------- Aplikasi ----------
  async function start() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return showAuth();
    const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).single();
    me = Object.assign({ id: user.id, email: user.email }, profile || { name: "Siswa", role: "siswa" });
    await loadMine();
    $("auth").classList.add("hidden");
    $("links").classList.remove("hidden");
    $("links").innerHTML = "<button data-go='home'>Beranda</button><button data-go='learn'>Belajar</button><button data-go='progress'>Progres</button><button data-go='certificate'>Sertifikat</button>" +
      (isReviewer() ? "<button data-go='admin'>" + (me.role === "admin" ? "Admin" : "Pengajar") + "</button>" : "");
    $("links").querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => go(b.dataset.go)));
    renderAccount();
    $("brand").addEventListener("click", e => { e.preventDefault(); go("home"); });
    const wanted = location.hash.replace("#", "");
    go(["home", "learn", "progress", "certificate", "admin", "account"].includes(wanted) ? wanted : "home");
    if (justConfirmed) showBanner("Email kamu sudah dikonfirmasi. Selamat belajar!");
  }

  function go(view) {
    if (view === "admin" && me.role !== "admin") view = "home";
    ["v-home", "v-learn", "v-progress", "v-admin", "v-account", "v-certificate"].forEach(v => $(v).classList.add("hidden"));
    $("v-" + view).classList.remove("hidden");
    $("links").querySelectorAll("[data-go]").forEach(b => b.classList.toggle("on", b.dataset.go === view));
    if (view === "home") renderHome();
    if (view === "account") renderAccountPage();
    if (view === "certificate") renderCertificate();
    if (view === "learn") renderLearn();
    if (view === "progress") renderProgress();
    if (view === "admin") renderAdminReview();
    history.replaceState(null, "", "#" + view);
  }

  // ---------- Latihan soal ----------
  function renderQuiz(l, p) {
    const box = $("quizBox");
    const qs = Array.isArray(l.quiz) ? l.quiz : [];
    if (!qs.length) {
      box.innerHTML = "<p>Belum ada latihan soal untuk materi ini.</p>";
      $("quizCheck").disabled = true;
      return;
    }
    box.innerHTML = qs.map((q, qi) => `
      <div style="margin-bottom:12px">
        <h3>${qi + 1}. ${esc(q.q)}</h3>
        ${q.opts.map((o, oi) => `<label style="display:block;color:var(--text);padding:3px 0;cursor:pointer">
          <input type="radio" name="qz${qi}" value="${oi}" style="margin-right:8px">${esc(o)}</label>`).join("")}
      </div>`).join("");
    $("quizMsg").textContent = p.quiz_score != null ? "Skor terakhir: " + p.quiz_score + " dari " + qs.length : "";
  }
  async function checkQuiz(l) {
    const qs = Array.isArray(l.quiz) ? l.quiz : [];
    let score = 0;
    qs.forEach((q, qi) => {
      const c = document.querySelector(`input[name="qz${qi}"]:checked`);
      if (c && Number(c.value) === Number(q.answer)) score++;
    });
    const err = await saveProgress(l.id, { quiz_score: score });
    $("quizMsg").textContent = err ? "Gagal menyimpan: " + err.message : "Skor: " + score + " dari " + qs.length;
  }

  // ---------- Diskusi ----------
  let discussLesson = null;
  async function loadDiscussion(lessonId) {
    discussLesson = lessonId;
    const box = $("discussBox");
    box.innerHTML = "<p>Memuat...</p>";
    const { data, error } = await sb.from("discussions").select("id,user_id,body,created_at").eq("lesson_id", lessonId).order("created_at");
    if (discussLesson !== lessonId) return;
    if (error) { box.innerHTML = `<p class="msg warn">${esc(error.message)}</p>`; return; }
    if (!data || !data.length) { box.innerHTML = "<p>Belum ada diskusi. Mulai dengan pertanyaan pertama.</p>"; return; }
    const names = await userNames(data.map(d => d.user_id));
    if (discussLesson !== lessonId) return;
    box.innerHTML = data.map(d => `
      <div style="border-bottom:1px solid var(--line);padding:10px 0">
        <div class="q">${esc(names[d.user_id] || "Siswa")} | ${new Date(d.created_at).toLocaleString("id-ID")}
          ${d.user_id === me.id || isReviewer() ? ` | <button class="btn ghost small" data-del="${d.id}" style="padding:2px 8px">Hapus</button>` : ""}
        </div>
        <p class="txt" style="margin:4px 0 0;white-space:pre-wrap">${esc(d.body)}</p>
      </div>`).join("");
    box.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => {
      const { error: delErr } = await sb.from("discussions").delete().eq("id", b.dataset.del);
      if (delErr) alert("Gagal menghapus: " + delErr.message);
      loadDiscussion(lessonId);
    }));
  }
  async function postDiscussion(lessonId) {
    const text = $("postBox").value.trim();
    const msg = $("postMsg");
    if (!text) { msg.className = "msg warn"; msg.textContent = "Tulis komentar dulu."; return; }
    const { error } = await sb.from("discussions").insert({ lesson_id: lessonId, user_id: me.id, body: text.slice(0, 1000) });
    if (error) { msg.className = "msg warn"; msg.textContent = "Gagal mengirim: " + error.message; return; }
    $("postBox").value = "";
    msg.className = "msg"; msg.textContent = "";
    loadDiscussion(lessonId);
  }

  // ---------- Sertifikat ----------
  function renderCertificate() {
    const box = $("certList");
    box.innerHTML = Object.keys(LANGS).map(k => {
      const ls = langLessons(k);
      const approved = ls.filter(l => subs[l.id] && subs[l.id].status === "approved");
      if (!ls.length || approved.length !== ls.length) {
        return `<div class="cert locked" style="margin-bottom:14px"><h3>${LANGS[k]}</h3>
          <p>Terkunci. ${approved.length} dari ${ls.length} materi disetujui admin.</p></div>`;
      }
      const times = approved.map(l => new Date(subs[l.id].reviewed_at || subs[l.id].created_at).getTime());
      const date = new Date(Math.max(...times)).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
      const no = "KA-" + k.toUpperCase() + "-" + me.id.slice(0, 8).toUpperCase();
      return `<div class="cert" data-cert="${k}" style="margin-bottom:14px;padding:32px;border:3px double var(--text)">
        <p class="q" style="letter-spacing:3px;text-transform:uppercase;margin:0">KodeAwal</p>
        <h2 style="font-size:26px;margin:8px 0 14px">Sertifikat Kompetensi</h2>
        <p style="margin:0">Diberikan kepada</p>
        <h1 style="margin:6px 0 14px">${esc(me.name || "Siswa")}</h1>
        <p style="margin:0">atas keberhasilan menyelesaikan ${ls.length} materi ${esc(LANGS[k])} dan disetujui admin.</p>
        <p class="q" style="margin-top:18px">${date} | No. ${no}</p>
        <button class="btn small no-print" data-print="${k}" style="margin-top:14px">Simpan sebagai PDF</button>
        <p class="q no-print" style="margin-top:10px">Verifikasi: <a href="verifikasi.html?no=${no}">verifikasi.html?no=${no}</a></p>
      </div>`;
    }).join("");
    box.querySelectorAll("[data-print]").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll(".cert").forEach(c => c.classList.remove("printing"));
      box.querySelector(`[data-cert="${b.dataset.print}"]`).classList.add("printing");
      window.print();
    }));
  }

  // ---------- Akun ----------
  function isReviewer() { return !!me && (me.role === "admin" || me.role === "pengajar"); }
  const ROLE_LABEL = { siswa: "Siswa", pengajar: "Pengajar", admin: "Admin" };
  function initials(name) {
    return (name || "S").trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  }
  function avatarInner() {
    return me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="Foto profil">` : esc(initials(me.name));
  }
  function renderAccount() {
    wireAccount();
    $("acct").classList.remove("hidden");
    $("acctBtn").innerHTML = avatarInner();
  }
  let accountWired = false;
  function wireAccount() {
    if (accountWired) return;
    accountWired = true;
    $("acctBtn").addEventListener("click", e => { e.stopPropagation(); $("acctMenu").classList.toggle("hidden"); });
    document.addEventListener("click", () => $("acctMenu").classList.add("hidden"));
    $("menuProfile").addEventListener("click", () => { $("acctMenu").classList.add("hidden"); go("account"); });
    $("menuLogout").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
    $("avatarBtn").addEventListener("click", () => $("avatarFile").click());
    $("avatarFile").addEventListener("change", uploadAvatar);
    $("accSave").addEventListener("click", saveAccount);
  }
  function renderAccountPage() {
    wireAccount();
    $("bigAvatar").innerHTML = avatarInner();
    $("accName").value = me.name || "";
    $("accUsername").value = me.username || "";
    $("accEmail").value = me.email || "";
    $("accRole").textContent = ROLE_LABEL[me.role] || me.role;
    $("accJoined").textContent = me.created_at ? new Date(me.created_at).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "-";
    $("accMsg").textContent = "";
    $("avatarMsg").textContent = "";
  }
  async function uploadAvatar(e) {
    const f = e.target.files[0];
    const msg = $("avatarMsg");
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { msg.className = "msg warn"; msg.textContent = "Ukuran foto maksimal 2 MB."; return; }
    msg.className = "msg"; msg.textContent = "Mengunggah...";
    const ext = (f.name.split(".").pop() || "png").toLowerCase();
    const path = `${me.id}/avatar.${ext}`;
    const up = await sb.storage.from("avatars").upload(path, f, { upsert: true, contentType: f.type });
    if (up.error) { msg.className = "msg warn"; msg.textContent = "Gagal upload: " + up.error.message; return; }
    const url = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl + "?v=" + Date.now();
    const { error } = await sb.from("profiles").update({ avatar_url: url }).eq("id", me.id);
    if (error) { msg.className = "msg warn"; msg.textContent = "Gagal menyimpan: " + error.message; return; }
    me.avatar_url = url;
    renderAccount(); renderAccountPage();
    $("avatarMsg").className = "msg ok"; $("avatarMsg").textContent = "Foto profil diperbarui.";
  }
  async function saveAccount() {
    const msg = $("accMsg");
    const name = $("accName").value.trim().slice(0, 60) || "Siswa";
    const username = $("accUsername").value.trim().toLowerCase();
    if (username && !/^[a-z0-9_]{3,20}$/.test(username)) {
      msg.className = "msg warn";
      msg.textContent = "Username 3 sampai 20 karakter: huruf kecil, angka, atau garis bawah.";
      return;
    }
    const { error } = await sb.from("profiles").update({ name, username: username || null }).eq("id", me.id);
    if (error) {
      msg.className = "msg warn";
      msg.textContent = error.code === "23505" ? "Username itu sudah dipakai orang lain." : "Gagal menyimpan: " + error.message;
      return;
    }
    me.name = name; me.username = username || null;
    renderAccount(); renderAccountPage();
    $("accMsg").className = "msg ok"; $("accMsg").textContent = "Perubahan tersimpan.";
  }

  // ---------- Beranda ----------
  function renderHome() {
    $("homeName").textContent = me.name || "Siswa";
    const doneAll = lessons.filter(l => subs[l.id] && subs[l.id].status === "approved").length;
    const pending = Object.values(subs).filter(s => s.status === "pending").length;
    const langsDone = Object.keys(LANGS).filter(k => langLessons(k).some(l => subs[l.id] && subs[l.id].status === "approved")).length;
    $("homeStats").innerHTML = `
      <div class="card"><p>Materi disetujui</p><h3>${doneAll} dari ${lessons.length}</h3></div>
      <div class="card"><p>Menunggu review</p><h3>${pending}</h3></div>
      <div class="card"><p>Bahasa yang sudah dimulai</p><h3>${langsDone} dari ${Object.keys(LANGS).length}</h3></div>`;

    const next = lessons.find(l => unlocked(l) && !(subs[l.id] && subs[l.id].status === "approved"));
    const cont = $("continueBtn");
    cont.disabled = !next;
    cont.textContent = next ? "Lanjutkan: " + next.title : "Semua materi selesai";
    cont.onclick = () => { if (next) { cur = { lang: next.lang, lesson: next.id }; go("learn"); } };

    $("homeLangs").innerHTML = Object.keys(LANGS).map(k => {
      const ls = langLessons(k), n = ls.filter(l => subs[l.id] && subs[l.id].status === "approved").length;
      return `<button class="card" data-lang="${k}" style="text-align:left;background:var(--bg);color:var(--text);cursor:pointer;width:100%">
        <h3>${LANGS[k]}</h3><p>${n} dari ${ls.length} materi disetujui</p></button>`;
    }).join("");
    $("homeLangs").querySelectorAll("[data-lang]").forEach(b => b.addEventListener("click", () => {
      cur = { lang: b.dataset.lang, lesson: null }; go("learn");
    }));
 
    renderHomeSide();
  }

  // Kolom kanan Beranda: materi berikutnya, aktivitas 7 hari, dan progres per bahasa
  function renderHomeSide() {
    const isDone = l => subs[l.id] && subs[l.id].status === "approved";
    const nextList = lessons.filter(l => unlocked(l) && !isDone(l)).slice(0, 3);
    $("homeNext").innerHTML = nextList.length
      ? nextList.map(l => `<button class="next-item" data-id="${l.id}" data-lang="${l.lang}">
          <span class="next-lang">${esc(LANGS[l.lang])}</span>
          <span class="next-title">${esc(l.title)}</span>
          <span class="badge">${statusOf(l)}</span></button>`).join("")
      : `<p class="q">Tidak ada materi yang sedang berjalan.</p>`;
    $("homeNext").querySelectorAll("[data-id]").forEach(b => b.addEventListener("click", () => {
      cur = { lang: b.dataset.lang, lesson: Number(b.dataset.id) }; go("learn");
    }));

    const days = Array.from({ length: 7 }, (_, n) => new Date(Date.now() - (6 - n) * 86400000));
    const counts = days.map(d => {
      const k = d.toISOString().slice(0, 10);
      return Object.values(subs).filter(s => s.created_at && s.created_at.slice(0, 10) === k).length;
    });
    const max = Math.max(1, ...counts);
    $("homeBars").innerHTML = counts.map((c, i) =>
      `<div class="bar" style="height:${Math.max(4, c / max * 100)}%" title="${c} kiriman"></div>`).join("");
    $("homeBarLabels").innerHTML = days.map(d =>
      `<div class="bar-label">${d.toLocaleDateString("id-ID", { weekday: "short" })}</div>`).join("");

    $("homeProgress").innerHTML = Object.keys(LANGS).map(k => {
      const ls = langLessons(k), n = ls.filter(isDone).length, pct = ls.length ? Math.round(n / ls.length * 100) : 0;
      return `<div class="prog-row">
        <div class="prog-head"><span>${esc(LANGS[k])}</span><span>${n} dari ${ls.length}</span></div>
        <div class="track"><div class="fill" style="width:${pct}%"></div></div></div>`;
    }).join("");
  }

  // ---------- Belajar ----------
  function renderLearn() {
    $("langTabs").innerHTML = Object.keys(LANGS).map(k =>
      `<button class="btn small ${k === cur.lang ? "" : "ghost"}" data-lang="${k}">${LANGS[k]}</button>`).join("");
    $("langTabs").querySelectorAll("[data-lang]").forEach(b => b.addEventListener("click", () => {
      cur = { lang: b.dataset.lang, lesson: null }; renderLearn();
    }));
    const list = langLessons(cur.lang);
    if (!cur.lesson) cur.lesson = list[0] && list[0].id;
    $("lessonList").innerHTML = list.map(l => {
      const ok = unlocked(l);
      return `<button class="lesson ${l.id === cur.lesson ? "cur" : ""}" data-id="${l.id}" ${ok ? "" : "disabled"}>
        <span>${l.position}. ${esc(l.title)}</span><span class="badge">${statusOf(l)}</span></button>`;
    }).join("");
    $("lessonList").querySelectorAll("[data-id]").forEach(b => b.addEventListener("click", () => {
      cur.lesson = Number(b.dataset.id); pendingFile = null; renderLearn();
    }));
    renderLesson();
  }

  function renderLesson() {
    const l = lessons.find(x => x.id === cur.lesson);
    if (!l) { $("lessonView").innerHTML = "<p>Pilih materi.</p>"; return; }
    const ok = unlocked(l), s = subs[l.id], p = prog[l.id] || {};
    const body = l.body && l.body.trim() ? esc(l.body) : "Materi ini belum diisi. Admin dapat menambahkannya dari menu Edit materi.";
    const quizHtml = (l.quiz || []).length ? "" : "";
    const canSend = ok && p.watched && !(s && (s.status === "approved" || s.status === "pending"));
    const ptype = s && s.proof_type ? s.proof_type : "link";
    const linkVal = s && s.proof_type === "link" ? (s.proof_text || "") : "";
    const codeVal = s && s.proof_type === "code" ? (s.proof_text || "") : "";
    const proofMsg = !ok ? "Materi terkunci." : !p.watched ? "Tandai sudah dibaca dulu." : s && s.status === "approved" ? "Disetujui admin." : s && s.status === "pending" ? "Menunggu review admin." : s && s.status === "rejected" ? "Ditolak. Kirim bukti yang lebih jelas." : "";
    $("lessonView").innerHTML = `
      <h2 style="margin-top:0">${esc(l.title)}</h2>
      ${ok ? "" : "<p class='msg warn'>Materi ini terkunci. Selesaikan materi sebelumnya dan dapatkan persetujuan admin.</p>"}
      <div class="body">${body}</div>
      ${ok && !p.watched ? "<div class='row'><button class='btn ghost small' id='readBtn'>Tandai sudah dibaca</button></div>" : ""}
      <div class="panel">
        <h3>Kirim bukti latihan</h3>
        <p>Buat program atau halaman kecil tentang "${esc(l.title)}". Setelah selesai, kirim link GitHub atau tempel kodenya di bawah.</p>
        <div class="row" style="margin-top:0">
          <label style="cursor:pointer"><input type="radio" name="proofType" value="link" ${ptype === "link" ? "checked" : ""} ${canSend ? "" : "disabled"}> Link GitHub</label>
          <label style="cursor:pointer"><input type="radio" name="proofType" value="code" ${ptype === "code" ? "checked" : ""} ${canSend ? "" : "disabled"}> Tulis kode</label>
        </div>
        <div id="linkBox" class="${ptype === "link" ? "" : "hidden"}" style="margin-top:10px">
          <input class="field" id="proofLink" type="url" placeholder="https://github.com/namamu/nama-repo" value="${esc(linkVal)}" ${canSend ? "" : "disabled"}>
        </div>
        <div id="codeBox" class="${ptype === "code" ? "" : "hidden"}" style="margin-top:10px">
          <textarea class="field" id="proofCode" placeholder="Tempel kode programmu di sini" style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;min-height:160px" ${canSend ? "" : "disabled"}>${esc(codeVal)}</textarea>
        </div>
        <div class="row"><button class="btn" id="sendBtn" ${canSend ? "" : "disabled"}>Kirim bukti</button></div>
        <div class="msg" id="sendMsg">${proofMsg}</div>
      </div>
      <div class="panel">
        <h3>Catatan pribadi</h3>
        <textarea class="field" id="notes" placeholder="Tulis catatan untuk materi ini...">${esc(p.notes || "")}</textarea>
        <div class="row"><button class="btn ghost small" id="saveNotes">Simpan catatan</button>
          <button class="btn ghost small" id="bookmark">${p.bookmarked ? "Hapus simpanan" : "Simpan materi"}</button></div>
      </div>`;

    if (ok) {
      $("lessonView").insertAdjacentHTML("beforeend", `
        <div class="panel">
          <h3>Latihan soal</h3>
          <div id="quizBox"></div>
          <div class="row"><button class="btn small" id="quizCheck">Periksa jawaban</button></div>
          <div class="msg" id="quizMsg"></div>
        </div>
        <div class="panel">
          <h3>Diskusi</h3>
          <div id="discussBox"></div>
          <textarea class="field" id="postBox" placeholder="Tulis pertanyaan atau komentar..." style="max-width:100%"></textarea>
          <div class="row"><button class="btn small" id="postBtn">Kirim komentar</button></div>
          <div class="msg" id="postMsg"></div>
        </div>`);
      renderQuiz(l, p);
      $("quizCheck").addEventListener("click", () => checkQuiz(l));
      $("postBtn").addEventListener("click", () => postDiscussion(l.id));
      loadDiscussion(l.id);
    }

    const readBtn = $("readBtn");
    if (readBtn) readBtn.addEventListener("click", async () => {
      const err = await saveProgress(l.id, { watched: true });
      if (err) alert("Gagal menyimpan: " + err.message);
      renderLearn();
    });
    $("saveNotes").addEventListener("click", async () => {
      const err = await saveProgress(l.id, { notes: $("notes").value });
      alert(err ? "Gagal menyimpan: " + err.message : "Catatan tersimpan.");
    });
    $("bookmark").addEventListener("click", async () => {
      await saveProgress(l.id, { bookmarked: !p.bookmarked }); renderLesson();
    });
    document.querySelectorAll("input[name='proofType']").forEach(r => r.addEventListener("change", () => {
      $("linkBox").classList.toggle("hidden", r.value !== "link" || !r.checked);
      $("codeBox").classList.toggle("hidden", r.value !== "code" || !r.checked);
    }));
    $("sendBtn").addEventListener("click", () => sendProof(l));
  }

  async function sendProof(l) {
    const msg = $("sendMsg");
    const type = document.querySelector("input[name='proofType']:checked");
    const kind = type ? type.value : "link";
    let text;
    if (kind === "link") {
      text = $("proofLink").value.trim();
      if (!/^https:\/\/\S+$/i.test(text)) { msg.className = "msg warn"; msg.textContent = "Masukkan link yang diawali https://"; return; }
    } else {
      text = $("proofCode").value.replace(/\s+$/, "");
      if (!text.trim()) { msg.className = "msg warn"; msg.textContent = "Tulis kode dulu."; return; }
      if (text.length > 5000) { msg.className = "msg warn"; msg.textContent = "Kode maksimal 5000 karakter."; return; }
    }
    const btn = $("sendBtn"); btn.disabled = true;
    msg.className = "msg"; msg.textContent = "Mengirim...";
    const { error } = await sb.from("submissions").upsert(
      { user_id: me.id, lesson_id: l.id, image_path: null, proof_type: kind, proof_text: text, status: "pending", created_at: new Date().toISOString(), reviewed_at: null, reviewed_by: null },
      { onConflict: "user_id,lesson_id" });
    if (error) { msg.className = "msg warn"; msg.textContent = "Gagal menyimpan bukti: " + error.message; btn.disabled = false; return; }
    await loadMine();
    renderLearn();
  }

  // ---------- Progres ----------
  function renderProgress() {
    const done = lessons.filter(l => subs[l.id] && subs[l.id].status === "approved").length;
    const watched = Object.values(prog).filter(p => p.watched).length;
    $("myStats").innerHTML = `
      <div class="card"><p>Materi disetujui</p><h3>${done} dari ${lessons.length}</h3></div>
      <div class="card"><p>Materi sudah dibaca</p><h3>${watched}</h3></div>
      <div class="card"><p>Menunggu review</p><h3>${Object.values(subs).filter(s => s.status === "pending").length}</h3></div>`;
    $("progTable").innerHTML = Object.keys(LANGS).map(k => {
      const ls = langLessons(k);
      const n = ls.filter(l => subs[l.id] && subs[l.id].status === "approved").length;
      return `<tr><td>${LANGS[k]}</td><td>${n} dari ${ls.length}</td><td>${ls.length ? Math.round(n / ls.length * 100) : 0}%</td></tr>`;
    }).join("");
  }

  // ---------- Admin ----------
  document.querySelectorAll("[data-ad]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-ad]").forEach(x => x.className = "btn small " + (x === b ? "" : "ghost"));
    ["review", "siswa", "materi"].forEach(k => $("ad-" + k).classList.toggle("hidden", k !== b.dataset.ad));
    if (b.dataset.ad === "review") renderAdminReview();
    if (b.dataset.ad === "siswa") renderAdminStudents();
    if (b.dataset.ad === "materi") renderAdminContent();
  }));

  async function renderAdminReview() {
    const box = $("ad-review");
    box.innerHTML = "<p>Memuat...</p>";
    const { data, error } = await sb.from("submissions").select("id,user_id,lesson_id,image_path,proof_type,proof_text,created_at,status,lessons(title,lang)").eq("status", "pending").order("created_at");
    if (error) { box.innerHTML = `<p class="msg warn">${esc(error.message)}</p>`; return; }
    if (!data.length) { box.innerHTML = "<p>Tidak ada bukti yang menunggu review.</p>"; return; }
    const names = await userNames(data.map(d => d.user_id));
    box.innerHTML = "";
    for (const s of data) {
      let proofHtml = "";
      if (s.proof_type === "link") {
        proofHtml = `<p><a href="${esc(s.proof_text)}" target="_blank" rel="noopener">${esc(s.proof_text)}</a></p>`;
      } else if (s.proof_type === "code") {
        proofHtml = `<pre style="max-height:260px;overflow:auto;white-space:pre-wrap">${esc(s.proof_text)}</pre>`;
      } else if (s.image_path) {
        const { data: signed } = await sb.storage.from("screenshots").createSignedUrl(s.image_path, 600);
        proofHtml = `<img class="shot" style="max-width:100%" src="${signed ? signed.signedUrl : ""}" alt="">`;
      }
      const div = document.createElement("div");
      div.className = "panel";
      div.innerHTML = `<h3>${esc(s.lessons.title)}</h3>
        <p>${esc(LANGS[s.lessons.lang])} | ${esc(names[s.user_id] || "Siswa")} | ${new Date(s.created_at).toLocaleDateString("id-ID")}</p>
        ${proofHtml}
        <div class="row"><button class="btn small">Setujui</button><button class="btn small ghost">Tolak</button></div>`;
      const [ok, no] = div.querySelectorAll("button");
      ok.addEventListener("click", () => decide(s.id, "approved"));
      no.addEventListener("click", () => decide(s.id, "rejected"));
      box.appendChild(div);
    }
  }
  async function decide(id, status) {
    const { error } = await sb.from("submissions").update({ status, reviewed_at: new Date().toISOString(), reviewed_by: me.id }).eq("id", id);
    if (error) alert("Gagal: " + error.message);
    renderAdminReview();
  }
  async function userNames(ids) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return {};
    const { data } = await sb.from("profiles").select("id,name").in("id", uniq);
    const out = {}; (data || []).forEach(p => out[p.id] = p.name); return out;
  }

  async function renderAdminStudents() {
    const box = $("ad-siswa");
    box.innerHTML = "<p>Memuat...</p>";
    const [{ data: profs }, { data: subsAll }] = await Promise.all([
      sb.from("profiles").select("id,name,role"),
      sb.from("submissions").select("user_id,status")
    ]);
    const rows = (profs || []).map(p => {
      const mine = (subsAll || []).filter(s => s.user_id === p.id);
      return { id: p.id, name: p.name, role: p.role, approved: mine.filter(s => s.status === "approved").length, pending: mine.filter(s => s.status === "pending").length };
    });
    const canChange = me.role === "admin";
    box.innerHTML = `<div class="scroll"><table><thead><tr><th>Nama</th><th>Peran</th><th>Disetujui</th><th>Menunggu</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${canChange && r.id !== me.id
        ? `<select class="field" style="margin:0;max-width:140px" data-role="${r.id}">
            ${["siswa", "pengajar", "admin"].map(x => `<option value="${x}" ${x === r.role ? "selected" : ""}>${x}</option>`).join("")}
          </select>`
        : esc(r.role)}</td><td>${r.approved}</td><td>${r.pending}</td></tr>`).join("")}
    </tbody></table></div>`;
    box.querySelectorAll("[data-role]").forEach(sel => sel.addEventListener("change", async () => {
      const { error } = await sb.from("profiles").update({ role: sel.value }).eq("id", sel.dataset.role);
      if (error) alert("Gagal mengubah peran: " + error.message);
      renderAdminStudents();
    }));
  }

  async function renderAdminContent() {
    const box = $("ad-materi");
    const opts = lessons.map(l => `<option value="${l.id}">${LANGS[l.lang]} | ${l.position}. ${esc(l.title)}</option>`).join("");
    box.innerHTML = `<div class="panel">
      <select class="field" id="mSel">${opts}</select>
      <input class="field" id="mTitle" placeholder="Judul">
      <textarea class="field" id="mBody" placeholder="Isi materi. Tulis contoh kode seperti biasa."></textarea>
      <h3>Latihan soal</h3>
      <p class="q">Satu soal per baris: pertanyaan|opsi1|opsi2|opsi3|nomor jawaban benar (mulai dari 0). Kosongkan jika tidak ada soal.</p>
      <textarea class="field code" id="mQuiz" style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;min-height:110px"></textarea>
      <div class="row"><button class="btn" id="mSave">Simpan materi</button><span class="msg" id="mMsg"></span></div>
    </div>`;
    const fill = () => {
      const l = lessons.find(x => x.id === Number($("mSel").value));
      $("mTitle").value = l.title; $("mBody").value = l.body || "";
      $("mQuiz").value = (l.quiz || []).map(q => [q.q, ...q.opts, q.answer].join("|")).join("\n");
    };
    $("mSel").addEventListener("change", fill); fill();
    $("mSave").addEventListener("click", async () => {
      const id = Number($("mSel").value);
      const quizLines = $("mQuiz").value.split("\n").map(x => x.trim()).filter(Boolean);
      const quiz = quizLines.map(line => {
        const parts = line.split("|");
        return { q: (parts[0] || "").trim(), opts: parts.slice(1, -1).map(o => o.trim()), answer: Number(parts[parts.length - 1]) };
      });
      const bad = quiz.findIndex(x => !x.q || x.opts.length < 2 || !Number.isInteger(x.answer) || x.answer < 0 || x.answer >= x.opts.length);
      if (bad !== -1) { $("mMsg").textContent = "Baris soal ke-" + (bad + 1) + " tidak sesuai format."; return; }
      const { error } = await sb.from("lessons").update({ title: $("mTitle").value.trim(), body: $("mBody").value, quiz }).eq("id", id);
      $("mMsg").textContent = error ? "Gagal: " + error.message : "Tersimpan.";
      if (!error) { await loadMine(); renderAdminContent(); }
    });
  }

  // ---------- Mulai ----------
  function showBanner(text) {
    const b = document.createElement("div");
    b.className = "panel"; b.style.marginTop = "0"; b.style.color = "var(--ok)";
    b.textContent = text;
    document.querySelector("main").prepend(b);
    setTimeout(() => b.remove(), 6000);
  }
  // Jika sesi lama gagal dimuat, hapus sesinya dan tampilkan pesan error yang jelas
  async function safeStart() {
    try {
      await start();
    } catch (e) {
      console.error("Gagal memuat aplikasi:", e);
      await sb.auth.signOut().catch(() => {});
      showAuth("Gagal memuat akun, sesi lama sudah dihapus. Silakan masuk lagi. Detail: " + (e && e.message ? e.message : e));
    }
  }

  async function boot() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) return safeStart();
    showAuth();
    if (justConfirmed) $("authMsg").textContent = "Email kamu sudah dikonfirmasi. Silakan masuk.";
  }
  boot();
