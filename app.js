// ================================================================
//  Blok Waktu — aplikasi blok eksekusi & eksplorasi (individu)
//  Tanpa framework, tanpa build step. Cukup salin ke GitHub Pages.
// ================================================================
import { FIREBASE_CONFIG, OWNER_EMAIL } from "./config.js";
import { createStore, COLLECTIONS } from "./store.js";
import { STORIES, FIELDS, storyOfDay } from "./stories.js";

const store = createStore(FIREBASE_CONFIG, OWNER_EMAIL);

// ---------------- Utilitas ----------------
const $ = (s, r = document) => r.querySelector(s);
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const today = () => ymd(new Date());
const weekStart = (s) => { const d = parseYmd(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const toMin = (hm) => { const [h, m] = (hm || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const fromMin = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(Math.round(m % 60))}`;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const fmtDate = (s, long = true) => { const d = parseYmd(s); return `${long ? HARI[d.getDay()] + ", " : ""}${d.getDate()} ${BULAN[d.getMonth()]}${long ? " " + d.getFullYear() : ""}`; };
const fmtDur = (m) => { m = Math.round(m || 0); const h = Math.floor(m / 60), r = m % 60; return h ? `${h}j${r ? " " + r + "m" : ""}` : `${r}m`; };
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt1 = (x) => (x == null ? "–" : x.toLocaleString("id-ID", { maximumFractionDigits: 1 }));
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");

function toast(msg, ms = 2800) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------------- Pengaturan bawaan ----------------
const DEFAULTS = {
  workStart: "08:00", workEnd: "16:00", capacityPct: 75,
  focusPreset: "50/10", exploreMinWeek: 90, reminderMin: 5,
  scriptUrl: "", scriptSecret: "", calSync: false, notif: false,
  reviewDay: 5, // 0=Minggu … 5=Jumat
};
const S = () => ({ ...DEFAULTS, ...store.settings });

const AREA = { kantor: "Kantor", diri: "Pengembangan diri" };
const MODE = { eksekusi: "Eksekusi", eksplorasi: "Eksplorasi" };
const STATUS = { rencana: "Rencana", selesai: "Selesai", sebagian: "Sebagian", terlewat: "Terlewat" };

const EXPLORE_PROMPTS = [
  "Baca satu artikel atau bab di luar bidang kerja Anda, lalu tulis satu hubungannya dengan pekerjaan Anda.",
  "Jalan kaki 20 menit tanpa ponsel sambil memikirkan satu pertanyaan terbuka. Catat apa pun yang muncul.",
  "Tulis 10 ide \"buruk\" untuk satu masalah, lalu pilih satu yang paling menarik untuk dikembangkan.",
  "Ajukan 5 pertanyaan \"bagaimana jika…\" tentang cara kerja tim atau proses di kantor Anda.",
  "Gabungkan dua hal yang tidak berhubungan (misalnya hobi dan pekerjaan). Ide apa yang lahir?",
  "Coba satu alat, fitur, atau teknik baru selama 30 menit tanpa target hasil.",
  "Ngobrol dengan rekan dari divisi lain tentang tantangan mereka. Apa yang bisa Anda pelajari?",
  "Buat peta pikiran dari satu pertanyaan besar yang belum terjawab dalam karier Anda.",
  "Tinjau ulang catatan atau ide lama Anda. Mana yang sekarang terlihat berbeda?",
  "Tulis bebas 15 menit: \"Hal yang paling membuat saya penasaran akhir-akhir ini adalah…\"",
];

// ---------------- Akses data ----------------
const blocksOn = (date) => store.list("blocks").filter((b) => b.date === date).sort((a, b) => toMin(a.start) - toMin(b.start));
const blocksIn = (from, to) => store.list("blocks").filter((b) => b.date >= from && b.date <= to);
const dayDoc = (date) => store.get("days", date) || { id: date, date, priorities: [] };
const activeTasks = () => store.list("tasks").filter((t) => t.status !== "selesai").sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const goals = () => store.list("goals").filter((g) => g.active !== false);
const blockEnd = (b) => toMin(b.start) + Number(b.dur || 0);
const isLogged = (b) => b.status && b.status !== "rencana";

// Rasio realisasi/rencana dari riwayat (melawan planning fallacy)
function estimateFactor(area) {
  const since = addDays(today(), -42);
  const r = store.list("blocks")
    .filter((b) => b.date >= since && b.mode === "eksekusi" && b.area === area && b.status === "selesai" && b.actualMin && b.dur)
    .map((b) => b.actualMin / b.dur);
  return r.length >= 3 ? { factor: median(r), n: r.length } : null;
}

// ---------------- Sinkron Google Calendar via Apps Script ----------------
async function callScript(action, payload = {}) {
  const s = S();
  if (!s.scriptUrl) throw new Error("URL Apps Script belum diisi di Pengaturan");
  // Tanpa header Content-Type agar menjadi "simple request" (tidak kena CORS preflight)
  const res = await fetch(s.scriptUrl, { method: "POST", body: JSON.stringify({ action, secret: s.scriptSecret, ...payload }) });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Apps Script menolak permintaan");
  return data;
}
function blockPayload(b) {
  const start = parseYmd(b.date); start.setHours(0, toMin(b.start), 0, 0);
  return {
    id: b.id, title: b.title, startIso: start.toISOString(), dur: Number(b.dur), mode: b.mode, area: b.area,
    status: b.status || "rencana", actualMin: b.actualMin || 0, ifThen: b.ifThen || "", obstaclePlan: b.obstaclePlan || "",
    where: b.where || "", note: b.note || "", next: b.next || "", calEventId: b.calEventId || "", protected: !!b.protected,
    appUrl: location.href.split("#")[0], isStar: !!(b.visionId && northStar() && b.visionId === northStar().id),
  };
}
async function syncBlock(b) {
  const s = S();
  if (!s.calSync || !s.scriptUrl) return;
  try {
    const r = await callScript("upsertBlock", { block: blockPayload(b) });
    if (r.eventId && r.eventId !== b.calEventId) {
      const cur = store.get("blocks", b.id);
      if (cur) await store.put("blocks", { ...cur, calEventId: r.eventId });
    }
  } catch (e) { console.warn(e); toast("Calendar belum tersinkron: " + e.message); }
}
async function unsyncBlock(b) {
  const s = S();
  if (!s.calSync || !s.scriptUrl || !b.calEventId) return;
  try { await callScript("deleteBlock", { calEventId: b.calEventId }); } catch (e) { toast("Gagal hapus di Calendar: " + e.message); }
}
async function saveBlock(b, { sync = true } = {}) {
  await store.put("blocks", b);
  if (sync) syncBlock(b);
}

// ---------------- Statistik ----------------
function weekStats(ws) {
  const we = addDays(ws, 6);
  const bl = blocksIn(ws, we);
  const sum = (arr, f) => arr.reduce((x, b) => x + (Number(f(b)) || 0), 0);
  const plannedBy = (pred) => sum(bl.filter(pred), (b) => b.dur);
  const actualBy = (pred) => sum(bl.filter((b) => pred(b) && (b.status === "selesai" || b.status === "sebagian")), (b) => b.actualMin || b.dur);
  const exeKantor = (b) => b.mode === "eksekusi" && b.area === "kantor";
  const exeDiri = (b) => b.mode === "eksekusi" && b.area === "diri";
  const exp = (b) => b.mode === "eksplorasi";
  const past = bl.filter((b) => b.date < today() || (b.date === today() && blockEnd(b) <= nowMin()));
  const exePast = past.filter((b) => b.mode === "eksekusi");
  const doneExe = exePast.filter((b) => b.status === "selesai" || b.status === "sebagian");
  const ratios = bl.filter((b) => b.mode === "eksekusi" && b.status === "selesai" && b.actualMin && b.dur).map((b) => b.actualMin / b.dur);
  const days = [...Array(7)].map((_, i) => store.get("days", addDays(ws, i))).filter(Boolean);
  const prios = days.flatMap((d) => d.priorities || []);
  const controls = days.map((d) => d.control).filter(Boolean);
  const stress = days.map((d) => d.stress).filter(Boolean);
  return {
    ws, we,
    plan: { kantor: plannedBy(exeKantor), diri: plannedBy(exeDiri), eksplorasi: plannedBy(exp) },
    actual: { kantor: actualBy(exeKantor), diri: actualBy(exeDiri), eksplorasi: actualBy(exp) },
    blockDone: exePast.length ? doneExe.length / exePast.length : null,
    missed: past.filter((b) => b.status === "terlewat" || (!isLogged(b) && b.date < today())).length,
    estRatio: median(ratios),
    prioRate: prios.length ? prios.filter((p) => p.done).length / prios.length : null,
    prioCount: prios.length,
    control: avg(controls), stress: avg(stress),
    exploreBlocks: bl.filter(exp),
    ideas: store.list("ideas").filter((i) => i.date >= ws && i.date <= we && i.kind !== "pertanyaan").length,
  };
}
function goalProgress(g, ws) {
  const bl = blocksIn(ws, addDays(ws, 6)).filter((b) => b.goalId === g.id);
  return { scheduled: bl.length, done: bl.filter((b) => b.status === "selesai" || b.status === "sebagian").length, target: Number(g.perWeek || 0) };
}

// ---------------- State tampilan ----------------
const state = {
  view: (location.hash || "#today").slice(1),
  date: today(),
  week: weekStart(today()),
  focus: JSON.parse(localStorage.getItem("blokwaktu:focus") || "null"),
};
const VIEWS = {};

function render() {
  if (!VIEWS[state.view]) state.view = "today";
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  $("#main").innerHTML = VIEWS[state.view]();
  renderStarStrip();
  renderFocus();
}

// ================================================================
//  TAMPILAN: HARI INI
// ================================================================
VIEWS.today = () => {
  const s = S(), d = state.date, isToday = d === today();
  const day = dayDoc(d);
  const blocks = blocksOn(d);
  const dt = parseYmd(d);
  const banners = [];

  // Fresh start effect: awal minggu / awal bulan
  if (isToday && dt.getDay() === 1) banners.push(`<div class="banner info"><b>Minggu baru, awal baru.</b> Momen awal seperti ini terbukti membuat orang lebih mudah memulai kebiasaan baru. ${store.get("reviews", weekStart(addDays(d, -7))) ? "" : `<button class="btn sm" data-act="review" data-week="${weekStart(addDays(d, -7))}">Lakukan tinjauan mingguan</button>`}</div>`);
  if (isToday && dt.getDate() === 1) banners.push(`<div class="banner info"><b>Bulan baru.</b> Saat yang tepat menetapkan satu tujuan pengembangan diri di tab Tujuan.</div>`);
  // Eksplorasi minggu ini belum terjadwal
  const wsNow = weekStart(d);
  const expWeek = blocksIn(wsNow, addDays(wsNow, 6)).filter((b) => b.mode === "eksplorasi");
  if (isToday && !expWeek.length) banners.push(`<div class="banner exp"><b>Belum ada blok eksplorasi minggu ini.</b> Sisihkan ${s.exploreMinWeek} menit tanpa target hasil untuk berpikir bebas. <button class="btn sm exp" data-act="newBlock" data-mode="eksplorasi" data-date="${d}">Jadwalkan sekarang</button></div>`);
  // Bintang Utara: belum ada blok ⭐ minggu ini
  const nsT = northStar();
  if (isToday && nsT && !blocksIn(wsNow, addDays(wsNow, 6)).some((b) => b.visionId === nsT.id)) banners.push(`<div class="banner" style="background:#fff8e1;border-color:#f6c945"><b>Belum ada blok ⭐ minggu ini untuk "${esc(nsT.title)}".</b> Satu blok kecil pun menjaga arah. <button class="btn sm" data-act="newBlock" data-vision="${nsT.id}" data-date="${d}">Jadwalkan blok ⭐</button></div>`);
  // Blok terlewat kemarin → self-compassion
  const yMissed = blocksOn(addDays(d, -1)).filter((b) => b.status === "terlewat" || (!isLogged(b) && isToday));
  if (isToday && yMissed.length) banners.push(`<div class="banner">Ada ${yMissed.length} blok kemarin yang terlewat atau belum dicatat. Tidak apa-apa, satu hari terlewat tidak merusak kebiasaan. Yang penting jangan terlewat dua kali. <button class="btn sm" data-act="gotoDate" data-date="${addDays(d, -1)}">Lihat kemarin</button></div>`);

  // Kapasitas jam kantor
  const workMin = Math.max(0, toMin(s.workEnd) - toMin(s.workStart));
  const capMin = Math.round(workMin * s.capacityPct / 100);
  const kantorMin = blocks.filter((b) => b.area === "kantor").reduce((x, b) => x + Number(b.dur), 0);
  const diriMin = blocks.filter((b) => b.area === "diri" && b.mode === "eksekusi").reduce((x, b) => x + Number(b.dur), 0);
  const expMin = blocks.filter((b) => b.mode === "eksplorasi").reduce((x, b) => x + Number(b.dur), 0);
  const over = kantorMin > capMin;

  const prios = day.priorities || [];
  const prioHtml = prios.length
    ? prios.map((p, i) => `<div class="prio ${p.done ? "done" : ""}"><span class="n">${i + 1}</span>
        <span class="txt grow" style="flex:1">${esc(p.text)} <span class="chip ${p.area || "kantor"}">${AREA[p.area || "kantor"]}</span></span>
        ${!blocks.some((b) => b.prioIdx === i) && !p.done ? `<button class="btn sm" data-act="newBlock" data-prio="${i}" data-date="${d}">Beri waktu</button>` : ""}
        <input type="checkbox" data-act="togglePrio" data-i="${i}" ${p.done ? "checked" : ""} aria-label="Selesai"></div>`).join("")
    : `<p class="muted">Pilih maksimal 3 hasil penting. Hari yang baik bukan hari dengan banyak centang, tetapi hari ketika hal penting maju.</p>`;

  const nm = nowMin();
  const blockHtml = blocks.length ? blocks.map((b) => blockCard(b, isToday && nm >= toMin(b.start) && nm < blockEnd(b))).join("")
    : `<p class="muted">Belum ada blok. Ubah prioritas menjadi blok waktu dengan rencana "jika-maka" supaya benar-benar terjadi.</p>`;

  const checkin = day.control ? `<p>Rasa kendali <b>${day.control}/5</b> · Stres <b>${day.stress}/5</b> <button class="btn sm ghost" data-act="checkin">ubah</button></p>`
    : `<p class="muted small">Satu menit: seberapa terkendali hari Anda? Manfaat terbesar manajemen waktu justru ada di rasa kendali dan ketenangan.</p><button class="btn" data-act="checkin">Isi check-in</button>`;

  return `
  ${banners.join("")}
  <div class="spread" style="margin-bottom:1rem">
    <div class="row">
      <button class="btn sm" data-act="shiftDate" data-n="-1" aria-label="Hari sebelumnya">‹</button>
      <h2 style="margin:0">${isToday ? "Hari ini · " : ""}${fmtDate(d)}</h2>
      <button class="btn sm" data-act="shiftDate" data-n="1" aria-label="Hari berikutnya">›</button>
      ${isToday ? "" : `<button class="btn sm ghost" data-act="gotoDate" data-date="${today()}">Kembali ke hari ini</button>`}
    </div>
    <div class="row">
      <button class="btn" data-act="newBlock" data-date="${d}">+ Blok</button>
      <button class="btn primary" data-act="shutdown" data-date="${d}">${day.shutdown?.done ? "✓ Hari ditutup" : "Tutup hari"}</button>
    </div>
  </div>
  <div class="grid">
    <div class="card">
      <div class="spread"><h2>Tiga prioritas</h2><button class="btn sm" data-act="planPrios" data-date="${d}">${prios.length ? "Ubah" : "Pilih prioritas"}</button></div>
      ${prioHtml}
      ${day.intention ? `<p class="small muted" style="margin-top:.6rem">Niat hari ini: <i>${esc(day.intention)}</i></p>` : ""}
    </div>
    <div class="card">
      <h2>Beban hari ini</h2>
      <div class="spread small"><span>Blok kantor ${fmtDur(kantorMin)} dari batas ${fmtDur(capMin)}</span><span class="muted">${s.capacityPct}% dari jam kerja</span></div>
      <div class="bar" style="margin:.3rem 0 .6rem"><i class="${over ? "over" : "exe"}" style="width:${Math.min(100, (kantorMin / (capMin || 1)) * 100)}%"></i></div>
      ${over ? `<p class="small" style="color:var(--bad)">Melebihi batas. Rencana yang terisi penuh hampir pasti meleset; sisakan penyangga untuk hal tak terduga dan inkubasi ide.</p>` : `<p class="small muted">Sisa penyangga ${fmtDur(Math.max(0, workMin - kantorMin))} untuk rapat, interupsi, dan jeda.</p>`}
      <p class="small">Pengembangan diri: <b>${fmtDur(diriMin)}</b> · Eksplorasi: <b>${fmtDur(expMin)}</b></p>
      <hr style="border:0;border-top:1px solid var(--line)">
      ${checkin}
    </div>
  </div>
  <div class="card" style="margin-top:1rem">
    <div class="spread"><h2>Blok waktu</h2><span class="small muted"><span class="chip eksekusi">Eksekusi</span> <span class="chip diri">Diri</span> <span class="chip eksplorasi">Eksplorasi</span></span></div>
    ${blockHtml}
  </div>
  ${isToday ? storyCard() : ""}`;
};

function blockCard(b, isNow) {
  const st = b.status || "rencana";
  const goal = b.goalId && store.get("goals", b.goalId);
  const vis = b.visionId && store.get("visions", b.visionId);
  return `<div class="block area-${b.area} mode-${b.mode} st-${st} ${isNow ? "now" : ""}">
    <div><div class="time">${esc(b.start)}</div><div class="small muted">${fmtDur(b.dur)}</div></div>
    <div>
      <div class="title">${esc(b.title || "(tanpa judul)")}</div>
      <div class="row" style="gap:.3rem;margin:.2rem 0">
        <span class="chip ${b.mode}">${MODE[b.mode]}</span><span class="chip ${b.area}">${AREA[b.area]}</span>
        ${b.protected ? `<span class="chip lock">🔒 dilindungi</span>` : ""}
        ${st !== "rencana" ? `<span class="chip ${st}">${STATUS[st]}${b.actualMin ? " · " + fmtDur(b.actualMin) : ""}</span>` : ""}
        ${goal ? `<span class="chip diri">🎯 ${esc(goal.title)}</span>` : ""}
        ${vis ? `<span class="chip ${vis.status === "utama" ? "star" : "comp"}">${vis.status === "utama" ? "⭐" : "✦"} ${esc(vis.title)}</span>` : ""}
        ${b.calEventId ? `<span class="small muted" title="Tersinkron ke Google Calendar">📅</span>` : ""}
      </div>
      ${b.ifThen ? `<div class="ifthen">${esc(b.ifThen)}</div>` : ""}
      ${b.obstaclePlan ? `<div class="ifthen">↳ ${esc(b.obstaclePlan)}</div>` : ""}
      ${b.note ? `<div class="small">Hasil: ${esc(b.note)}</div>` : ""}
      ${b.next ? `<div class="small">Langkah berikutnya: ${esc(b.next)}</div>` : ""}
    </div>
    <div class="actions">
      ${st === "rencana" ? `<button class="btn sm ${b.mode === "eksplorasi" ? "exp" : "primary"}" data-act="startFocus" data-id="${b.id}">Mulai</button><button class="btn sm" data-act="logBlock" data-id="${b.id}">Catat</button>` : `<button class="btn sm" data-act="logBlock" data-id="${b.id}">Ubah catatan</button>`}
      <button class="btn sm ghost" data-act="editBlock" data-id="${b.id}">Edit</button>
    </div>
  </div>`;
}

// ================================================================
//  TAMPILAN: MINGGU
// ================================================================
VIEWS.week = () => {
  const s = S(), ws = state.week, st = weekStats(ws);
  const cols = [...Array(7)].map((_, i) => {
    const d = addDays(ws, i);
    const bl = blocksOn(d);
    return `<div class="day ${d === today() ? "today" : ""}">
      <h3><a href="#today" data-act="gotoDate" data-date="${d}">${HARI[parseYmd(d).getDay()].slice(0, 3)} ${parseYmd(d).getDate()}</a>
      <button class="btn sm ghost" data-act="newBlock" data-date="${d}" aria-label="Tambah blok">+</button></h3>
      ${bl.map((b) => `<div class="mini area-${b.area} mode-${b.mode} st-${b.status || "rencana"}" data-act="editBlock" data-id="${b.id}">${esc(b.start)} ${b.protected ? "🔒" : ""}${b.visionId && northStar() && b.visionId === northStar().id ? "⭐" : ""}${esc(b.title)}</div>`).join("") || `<div class="small muted">–</div>`}
    </div>`;
  }).join("");
  const totalPlan = st.plan.kantor + st.plan.diri + st.plan.eksplorasi || 1;
  const expPlanned = st.plan.eksplorasi;
  const gl = goals();
  const reviewed = store.get("reviews", ws);
  return `
  <div class="spread" style="margin-bottom:1rem">
    <div class="row">
      <button class="btn sm" data-act="shiftWeek" data-n="-7">‹</button>
      <h2 style="margin:0">Minggu ${fmtDate(ws, false)} – ${fmtDate(addDays(ws, 6), false)}</h2>
      <button class="btn sm" data-act="shiftWeek" data-n="7">›</button>
    </div>
    <div class="row">
      <button class="btn" data-act="planHabits" data-week="${ws}">Jadwalkan kebiasaan</button>
      <button class="btn primary" data-act="review" data-week="${ws}">${reviewed ? "✓ Tinjauan tersimpan" : "Tinjauan mingguan"}</button>
    </div>
  </div>
  <div class="grid">
    <div class="card">
      <h2>Keseimbangan waktu</h2>
      <div class="bar" style="height:14px"><i class="exe" style="width:${(st.plan.kantor / totalPlan) * 100}%"></i><i class="dev" style="width:${(st.plan.diri / totalPlan) * 100}%"></i><i class="exp" style="width:${(st.plan.eksplorasi / totalPlan) * 100}%"></i></div>
      <table style="margin-top:.6rem"><tr><th></th><th>Rencana</th><th>Realisasi</th></tr>
        <tr><td><span class="chip eksekusi">Eksekusi kantor</span></td><td>${fmtDur(st.plan.kantor)}</td><td>${fmtDur(st.actual.kantor)}</td></tr>
        <tr><td><span class="chip diri">Pengembangan diri</span></td><td>${fmtDur(st.plan.diri)}</td><td>${fmtDur(st.actual.diri)}</td></tr>
        <tr><td><span class="chip eksplorasi">Eksplorasi</span></td><td>${fmtDur(st.plan.eksplorasi)}</td><td>${fmtDur(st.actual.eksplorasi)}</td></tr>
      </table>
      ${northStar() ? (() => { const v = visionWeek(ws, northStar().id); return `<p class="small" style="margin:.6rem 0 0">⭐ <b>${esc(northStar().title)}</b>: ${fmtDur(v.planned)} terjadwal, ${fmtDur(v.done)} terlaksana${v.share != null ? `, ${pct(v.share)} dari waktu tujuan besar` : ""}.</p>`; })() : ""}
      ${expPlanned < s.exploreMinWeek ? `<div class="banner exp" style="margin:.8rem 0 0"><b>Eksplorasi ${fmtDur(expPlanned)} dari minimal ${fmtDur(s.exploreMinWeek)}.</b> <button class="btn sm exp" data-act="newBlock" data-mode="eksplorasi" data-date="${ws < today() && today() <= addDays(ws, 6) ? today() : ws}">Jadwalkan blok eksplorasi</button></div>` : `<p class="small" style="color:var(--exp)">✓ Blok eksplorasi minggu ini sudah dilindungi.</p>`}
    </div>
    <div class="card">
      <h2>Kebiasaan & tujuan minggu ini</h2>
      ${gl.length ? gl.map((g) => { const p = goalProgress(g, ws); return `<div class="item"><div class="grow"><b>${esc(g.title)}</b> <span class="chip ${g.area}">${AREA[g.area]}</span><div class="bar" style="margin-top:.3rem"><i class="dev" style="width:${p.target ? Math.min(100, (p.done / p.target) * 100) : 0}%"></i></div></div><span class="small">${p.done}/${p.target} sesi<br><span class="muted">${p.scheduled} terjadwal</span></span></div>`; }).join("") : `<p class="muted">Belum ada tujuan. Tambahkan di tab Tujuan, misalnya "Membaca 3× seminggu, 30 menit".</p>`}
      <div class="kpis" style="margin-top:.8rem">
        <div><div class="small muted">Prioritas tercapai</div><div class="kpi">${pct(st.prioRate)}</div></div>
        <div><div class="small muted">Rasa kendali</div><div class="kpi">${fmt1(st.control)}<span class="small muted">/5</span></div></div>
      </div>
    </div>
  </div>
  <div class="card" style="margin-top:1rem"><div class="week">${cols}</div></div>`;
};

// ================================================================
//  TAMPILAN: TUGAS (kotak masuk)
// ================================================================
VIEWS.tasks = () => {
  const ts = activeTasks();
  const inbox = ts.filter((t) => t.status === "inbox");
  const aktif = ts.filter((t) => t.status !== "inbox");
  const done = store.list("tasks").filter((t) => t.status === "selesai").sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 15);
  const row = (t) => `<div class="item"><input type="checkbox" data-act="doneTask" data-id="${t.id}" style="width:20px" aria-label="Selesai">
    <div class="grow"><div>${esc(t.title)}</div><div class="small muted"><span class="chip ${t.area}">${AREA[t.area]}</span> ${t.est ? "estimasi " + fmtDur(t.est) : ""} ${t.due ? "· tenggat " + fmtDate(t.due, false) : ""}</div></div>
    <button class="btn sm" data-act="newBlock" data-task="${t.id}" data-date="${today()}">Jadwalkan</button>
    <button class="btn sm" data-act="addPrio" data-id="${t.id}">Prioritas</button>
    <button class="btn sm ghost" data-act="editTask" data-id="${t.id}">Edit</button></div>`;
  return `
  <div class="spread" style="margin-bottom:1rem"><h2 style="margin:0">Tugas</h2><button class="btn primary" data-act="editTask">+ Tugas</button></div>
  <div class="grid">
    <div class="card"><h2>Kotak masuk <span class="muted small">(${inbox.length})</span></h2>
      <p class="small muted">Semua yang tertangkap cepat masuk ke sini. Proses: beri estimasi dan area, lalu jadwalkan atau jadikan prioritas. Menuliskan rencana untuk tugas yang menggantung terbukti mengurangi pikiran yang mengganggu.</p>
      ${inbox.map(row).join("") || `<p class="muted">Kosong. Pikiran yang lega.</p>`}</div>
    <div class="card"><h2>Siap dikerjakan <span class="muted small">(${aktif.length})</span></h2>${aktif.map(row).join("") || `<p class="muted">Belum ada.</p>`}</div>
  </div>
  <div class="card" style="margin-top:1rem"><h3>Baru selesai</h3>${done.map((t) => `<div class="item"><span class="grow" style="text-decoration:line-through">${esc(t.title)}</span><button class="btn sm ghost" data-act="undoTask" data-id="${t.id}">Batalkan</button></div>`).join("") || `<p class="muted small">–</p>`}</div>`;
};

// ================================================================
//  TAMPILAN: TUJUAN
// ================================================================
VIEWS.goals = () => {
  const ws = weekStart(today());
  const all = store.list("goals").sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const card = (g) => {
    const p = goalProgress(g, ws);
    // Konsistensi 4 minggu (bukan streak harian yang rapuh)
    const hits = [1, 2, 3, 4].map((k) => { const w = addDays(ws, -7 * k); const q = goalProgress(g, w); return q.target && q.done >= q.target; });
    return `<div class="card">
      <div class="spread"><h3 style="margin:0">${esc(g.title)}</h3><span class="chip ${g.area}">${AREA[g.area]}</span></div>
      <p class="small muted">${g.perWeek}× per minggu · ${fmtDur(g.minutes)} · biasanya ${esc(g.defaultTime || "-")}${g.where ? " di " + esc(g.where) : ""}</p>
      ${g.wish ? `<p class="small"><b>Harapan:</b> ${esc(g.wish)}<br><b>Hasil terbaik:</b> ${esc(g.outcome || "-")}<br><b>Hambatan dalam diri:</b> ${esc(g.obstacle || "-")}<br><b>Rencana:</b> <i>${esc(g.plan || "-")}</i></p>` : ""}
      <div class="small">Minggu ini: <b>${p.done}/${p.target}</b> selesai, ${p.scheduled} terjadwal</div>
      <div class="bar" style="margin:.3rem 0"><i class="dev" style="width:${p.target ? Math.min(100, (p.done / p.target) * 100) : 0}%"></i></div>
      <div class="small muted">4 minggu terakhir: ${hits.reverse().map((h) => (h ? "🟩" : "⬜")).join(" ")}</div>
      <div class="row" style="margin-top:.6rem">
        <button class="btn sm primary" data-act="newBlock" data-goal="${g.id}" data-date="${today()}">Jadwalkan sesi</button>
        <button class="btn sm" data-act="editGoal" data-id="${g.id}">Edit</button>
        ${g.active === false ? `<span class="chip terlewat">nonaktif</span>` : ""}
      </div></div>`;
  };
  return `
  <div class="spread" style="margin-bottom:1rem"><h2 style="margin:0">Tujuan & kebiasaan</h2><button class="btn primary" data-act="editGoal">+ Tujuan</button></div>
  <div class="banner info">Tujuan di sini memakai format <b>WOOP</b> (Harapan, Hasil, Hambatan, Rencana) dan <b>rencana jika-maka</b>, dua teknik dengan bukti terkuat. Mulai dari 1–3 tujuan saja: misalnya membaca, olahraga, dan satu keterampilan kerja.</div>
  <div class="grid">${all.map(card).join("") || `<div class="card muted">Belum ada tujuan. Contoh: "Membaca buku" 3× seminggu, 30 menit, pukul 05:30, "Jika selesai salat Subuh, maka saya membaca 30 menit di ruang tamu."</div>`}</div>`;
};

// ================================================================
//  TAMPILAN: JURNAL EKSPLORASI
// ================================================================
VIEWS.journal = () => {
  const all = store.list("ideas").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const qs = all.filter((i) => i.kind === "pertanyaan" && !i.archived);
  const ideas = all.filter((i) => i.kind !== "pertanyaan");
  return `
  <div class="banner exp"><b>Eksplorasi bukan buang waktu.</b> Tekanan waktu terbukti menurunkan pemikiran kreatif, dan jeda yang membiarkan pikiran mengembara membantu ide matang. Di sini tidak ada target. Cukup simpan pertanyaan yang membuat Anda penasaran dan satu baris temuan setiap sesi.</div>
  <div class="grid">
    <div class="card"><div class="spread"><h2>Bank pertanyaan terbuka</h2><button class="btn sm" data-act="addIdea" data-kind="pertanyaan">+ Pertanyaan</button></div>
      <p class="small muted">Bahan bakar blok eksplorasi. Contoh: "Bagaimana jika laporan bulanan bisa dibuat otomatis?"</p>
      ${qs.map((q) => `<div class="item"><span class="grow">❓ ${esc(q.text)}</span><button class="btn sm exp" data-act="newBlock" data-mode="eksplorasi" data-question="${q.id}" data-date="${today()}">Eksplorasi</button><button class="btn sm ghost" data-act="archiveIdea" data-id="${q.id}">Arsip</button></div>`).join("") || `<p class="muted">Belum ada pertanyaan.</p>`}
    </div>
    <div class="card"><div class="spread"><h2>Ide & temuan</h2><button class="btn sm" data-act="addIdea" data-kind="ide">+ Ide</button></div>
      ${ideas.map((i) => `<div class="item"><div class="grow">💡 ${esc(i.text)}<div class="small muted">${fmtDate(i.date, false)}${i.blockId ? " · dari blok eksplorasi" : ""}</div></div><button class="btn sm ghost" data-act="toTask" data-id="${i.id}">Jadikan tugas</button><button class="btn sm ghost danger" data-act="delIdea" data-id="${i.id}">Hapus</button></div>`).join("") || `<p class="muted">Temuan dari blok eksplorasi akan muncul di sini.</p>`}
    </div>
  </div>
  <div class="card" style="margin-top:1rem"><h3>Ide aktivitas eksplorasi</h3><ul class="small">${EXPLORE_PROMPTS.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`;
};

// ================================================================
//  TAMPILAN: STATISTIK
// ================================================================
VIEWS.stats = () => {
  const ws0 = weekStart(today());
  const weeks = [0, 1, 2, 3, 4, 5].map((k) => weekStats(addDays(ws0, -7 * k)));
  const fk = estimateFactor("kantor"), fd = estimateFactor("diri");
  const cur = weeks[0];
  const reviews = store.list("reviews").sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, 6);
  return `
  <h2>Statistik</h2>
  <p class="small muted">Ukuran utama adalah prioritas tercapai dan rasa kendali, bukan jumlah centang. Mengukur jumlah tugas mendorong orang memilih tugas kecil yang mudah.</p>
  <div class="kpis">
    <div class="card"><div class="small muted">Prioritas tercapai (minggu ini)</div><div class="kpi">${pct(cur.prioRate)}</div></div>
    <div class="card"><div class="small muted">Rasa kendali rata-rata</div><div class="kpi">${fmt1(cur.control)}<span class="small muted">/5</span></div></div>
    <div class="card"><div class="small muted">Blok eksekusi terlaksana</div><div class="kpi">${pct(cur.blockDone)}</div></div>
    <div class="card"><div class="small muted">Ide dari eksplorasi</div><div class="kpi">${cur.ideas}</div></div>
  </div>
  <div class="card" style="margin-top:1rem"><h3>Akurasi estimasi (melawan planning fallacy)</h3>
    <p class="small">${fk ? `Blok kantor yang selesai rata-rata memakan <b>${fmt1(fk.factor)}×</b> waktu rencana (${fk.n} blok).` : "Data kantor belum cukup (minimal 3 blok selesai dengan durasi aktual)."}
    ${fd ? `<br>Blok pengembangan diri: <b>${fmt1(fd.factor)}×</b> (${fd.n} blok).` : ""}</p>
    <p class="small muted">Angka di atas 1 berarti Anda cenderung terlalu optimis. Aplikasi memakai angka ini untuk menyarankan durasi saat menjadwalkan tugas.</p></div>
  <div class="card" style="margin-top:1rem"><h3>6 minggu terakhir</h3>
    <div style="overflow-x:auto"><table><tr><th>Minggu</th><th>Prioritas</th><th>Kendali</th><th>Stres</th><th>Eksekusi kantor</th><th>Diri</th><th>Eksplorasi</th><th>Blok terlaksana</th><th>Rasio estimasi</th><th>⭐ terlaksana</th></tr>
    ${weeks.map((w) => `<tr><td>${fmtDate(w.ws, false)}</td><td>${pct(w.prioRate)}</td><td>${fmt1(w.control)}</td><td>${fmt1(w.stress)}</td><td>${fmtDur(w.actual.kantor)}</td><td>${fmtDur(w.actual.diri)}</td><td>${fmtDur(w.actual.eksplorasi)}</td><td>${pct(w.blockDone)}</td><td>${w.estRatio ? fmt1(w.estRatio) + "×" : "–"}</td><td>${northStar() ? fmtDur(visionWeek(w.ws, northStar().id).done) : "–"}</td></tr>`).join("")}
    </table></div></div>
  <div class="card" style="margin-top:1rem"><h3>Catatan tinjauan mingguan</h3>
    ${reviews.map((r) => `<div class="item"><div class="grow"><b>${fmtDate(r.id, false)}</b><div class="small">🏆 ${esc(r.wins || "-")}<br>🧱 ${esc(r.obstacles || "-")}<br>💡 ${esc(r.lessons || "-")}</div></div></div>`).join("") || `<p class="muted small">Belum ada tinjauan.</p>`}</div>`;
};

// ================================================================
//  TAMPILAN: PENGATURAN
// ================================================================
VIEWS.settings = () => {
  const s = S();
  return `
  <h2>Pengaturan</h2>
  <form class="card" id="settingsForm">
    <h3>Jam kerja & kapasitas</h3>
    <div class="fields">
      <div><label>Jam kerja mulai</label><input type="time" name="workStart" value="${esc(s.workStart)}"></div>
      <div><label>Jam kerja selesai</label><input type="time" name="workEnd" value="${esc(s.workEnd)}"></div>
      <div><label>Batas blok kantor (% jam kerja)</label><input type="number" min="40" max="100" name="capacityPct" value="${s.capacityPct}"><div class="hint">Disarankan 70–80% agar ada penyangga.</div></div>
      <div><label>Mode timer fokus bawaan</label><select name="focusPreset">${["25/5", "50/10", "90/15", "bebas"].map((p) => `<option ${p === s.focusPreset ? "selected" : ""}>${p}</option>`).join("")}</select><div class="hint">"bebas": istirahat saat merasa lelah.</div></div>
      <div><label>Minimal eksplorasi per minggu (menit)</label><input type="number" min="30" step="15" name="exploreMinWeek" value="${s.exploreMinWeek}"></div>
      <div><label>Layar pembuka Bintang Utara</label><select name="splashMode">${opt({ setiap: "Setiap aplikasi dibuka", harian: "Sekali sehari", mati: "Matikan" }, s.splashMode || "setiap")}</select></div>
      <div><label>Kartu Kisah hari ini</label><select name="storyOn"><option value="true">Tampilkan</option><option value="false" ${s.storyOn === false ? "selected" : ""}>Sembunyikan</option></select></div>
      <div><label>Hari tinjauan mingguan</label><select name="reviewDay">${HARI.map((h, i) => `<option value="${i}" ${Number(s.reviewDay) === i ? "selected" : ""}>${h}</option>`).join("")}</select></div>
    </div>
    <h3 style="margin-top:1rem">Google Calendar & email (Apps Script)</h3>
    <div class="fields">
      <div class="full"><label>URL Web App Apps Script</label><input name="scriptUrl" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(s.scriptUrl)}"></div>
      <div class="full"><label>Kunci rahasia (SECRET dari Apps Script)</label><input name="scriptSecret" value="${esc(s.scriptSecret)}" autocomplete="off"></div>
      <div><label>Sinkron blok ke Calendar</label><select name="calSync"><option value="false">Tidak</option><option value="true" ${s.calSync ? "selected" : ""}>Ya</option></select></div>
      <div><label>Pengingat Calendar (menit sebelum blok)</label><input type="number" min="0" max="60" name="reminderMin" value="${s.reminderMin}"></div>
    </div>
    <div class="row" style="margin-top:1rem">
      <button class="btn primary" type="submit">Simpan</button>
      <button class="btn" type="button" data-act="testScript">Tes koneksi</button>
      <button class="btn" type="button" data-act="resyncWeek">Sinkron ulang minggu ini</button>
      <button class="btn" type="button" data-act="askNotif">Izinkan notifikasi browser</button>
    </div>
  </form>
  <div class="card">
    <h3>Data</h3>
    <p class="small muted">Mode penyimpanan: <b>${store.mode === "firebase" ? "Firebase (tersinkron antar perangkat)" : "Lokal (hanya di browser ini)"}</b>. Cadangkan secara berkala.</p>
    <div class="row">
      <button class="btn" data-act="exportJson">Unduh cadangan (JSON)</button>
      <button class="btn" data-act="exportCsv">Unduh log blok (CSV, bisa dibuka di Sheets)</button>
      <label class="btn" style="margin:0;color:var(--ink)">Pulihkan dari JSON<input type="file" accept="application/json" id="importFile" hidden></label>
      <button class="btn" data-act="seedDemo">Isi contoh data</button>
      ${store.mode === "firebase" ? `<button class="btn danger" data-act="logout">Keluar</button>` : ""}
    </div>
  </div>`;
};

// ================================================================
//  BINTANG UTARA (tujuan besar)
//  Aturan: maksimal 3 tujuan aktif per tahun, hanya 1 Bintang Utara
//  untuk periode 90 hari, sisanya pendamping. Tujuan ke-4 dst. masuk "Nanti".
// ================================================================
const VSTATUS = { utama: "Bintang Utara", pendamping: "Pendamping", nanti: "Nanti", tercapai: "Tercapai", arsip: "Arsip" };
const visions = () => store.list("visions").sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const northStar = () => visions().find((v) => v.status === "utama");
const companions = () => visions().filter((v) => v.status === "pendamping");
const activeVisions = () => visions().filter((v) => v.status === "utama" || v.status === "pendamping");
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const createdYmd = (v) => ymd(new Date(v.createdAt || Date.now()));

function visionWeek(ws, id) {
  const bl = blocksIn(ws, addDays(ws, 6)).filter((b) => b.visionId);
  const mine = bl.filter((b) => b.visionId === id);
  const sum = (a, f) => a.reduce((x, b) => x + (Number(f(b)) || 0), 0);
  const total = sum(bl, (b) => b.dur);
  const planned = sum(mine, (b) => b.dur);
  const done = sum(mine.filter((b) => b.status === "selesai" || b.status === "sebagian"), (b) => b.actualMin || b.dur);
  return { total, planned, done, count: mine.length, share: total ? planned / total : null };
}
function reviewDue(v) {
  const last = v.lastReview || v.starStart || createdYmd(v);
  return {
    monthly: daysBetween(last, today()) >= 30,
    quarter: v.status === "utama" && !!v.starEnd && today() >= v.starEnd,
  };
}
async function pushNorthStar() {
  const s = S(), ns = northStar();
  if (!s.calSync || !s.scriptUrl) return;
  try {
    await callScript("setNorthStar", { star: ns ? { title: ns.title, why: ns.why || "", measure: ns.measure || "", deadline: ns.deadline || "", quarterTarget: ns.quarterTarget || "", starEnd: ns.starEnd || "" } : null });
  } catch (e) { console.warn("Bintang Utara belum terkirim ke Apps Script", e); }
}
async function setVisionStatus(v, want) {
  const others = activeVisions().filter((o) => o.id !== v.id);
  if ((want === "utama" || want === "pendamping") && others.length >= 3 && !(v.status === "utama" || v.status === "pendamping")) {
    want = "nanti"; toast("Sudah ada 3 tujuan aktif. Tujuan ini disimpan di daftar Nanti.", 4500);
  }
  // Tujuan aktif pertama otomatis menjadi Bintang Utara
  if (want === "pendamping" && !others.some((o) => o.status === "utama")) want = "utama";
  if (want === "utama") {
    for (const o of others.filter((o) => o.status === "utama")) await store.put("visions", { ...o, status: "pendamping" });
    if (v.status !== "utama") { v.starStart = today(); v.starEnd = addDays(today(), 90); v.lastReview = today(); }
  }
  v.status = want;
  await store.put("visions", v);
  pushNorthStar();
  return want;
}

VIEWS.star = () => {
  const ns = northStar(), comps = companions();
  const later = visions().filter((v) => v.status === "nanti");
  const done = visions().filter((v) => v.status === "tercapai");
  const ws = weekStart(today());
  const yr = (ns && ns.year) || new Date().getFullYear() + (new Date().getMonth() >= 10 ? 1 : 0);
  let hero;
  if (ns) {
    const wk = visionWeek(ws, ns.id);
    const due = reviewDue(ns);
    const dayN = ns.starStart ? Math.min(90, Math.max(1, daysBetween(ns.starStart, today()) + 1)) : null;
    const left = ns.deadline ? daysBetween(today(), ns.deadline) : null;
    const weeks = [3, 2, 1, 0].map((k) => { const w = addDays(ws, -7 * k); return { w, ...visionWeek(w, ns.id) }; });
    const maxW = Math.max(60, ...weeks.map((x) => x.planned));
    hero = `<div class="card ns-hero">
      <div class="spread"><span class="small muted">⭐ BINTANG UTARA ${esc(ns.year || "")} ${ns.field ? "· " + esc(FIELDS[ns.field] || "") : ""}</span>
        <span class="small muted">${dayN ? `Hari ke-${dayN} dari 90 (sampai ${fmtDate(ns.starEnd, false)})` : ""}</span></div>
      <h2>${esc(ns.title)}</h2>
      ${dayN ? `<div class="bar"><i style="width:${(dayN / 90) * 100}%"></i></div>` : ""}
      <div class="ns-facts">
        <div><span>Mengapa ini penting bagi saya</span>${esc(ns.why || "–")}</div>
        <div><span>Ukuran berhasil</span>${esc(ns.measure || "–")}${left != null ? `<br><b>${left >= 0 ? left + " hari lagi" : "lewat " + -left + " hari"}</b> (tenggat ${fmtDate(ns.deadline, false)})` : ""}</div>
        <div><span>Target 90 hari ini</span>${esc(ns.quarterTarget || "–")}</div>
        <div><span>Hambatan terbesar & rencananya</span>${esc(ns.obstacle || "–")}${ns.plan ? `<br><i>${esc(ns.plan)}</i>` : ""}</div>
        <div><span>Langkah nyata berikutnya</span>${esc(ns.firstStep || "–")}</div>
        <div><span>Minggu ini</span>${fmtDur(wk.planned)} terjadwal · ${fmtDur(wk.done)} terlaksana${wk.share != null ? `<br>${pct(wk.share)} dari waktu tujuan besar <span style="display:inline;opacity:.7;text-transform:none;letter-spacing:0">(sasaran 60–70%)</span>` : ""}</div>
      </div>
      <div class="small muted">Jam ⭐ terlaksana 4 minggu terakhir</div>
      <div class="weekbars">${weeks.map((x) => `<div><i style="height:${Math.round((x.done / maxW) * 52)}px"></i>${fmtDur(x.done)}<br><span class="muted">${fmtDate(x.w, false)}</span></div>`).join("")}</div>
      <div class="row" style="margin-top:.8rem">
        <button class="btn primary" data-act="newBlock" data-vision="${ns.id}" data-date="${today()}">Jadwalkan blok ⭐</button>
        <button class="btn" data-act="editVision" data-id="${ns.id}">Edit</button>
        <button class="btn" data-act="reviewVision" data-id="${ns.id}" data-kind="${due.quarter ? "90hari" : "bulanan"}">${due.quarter ? "⚑ Tinjauan 90 hari" : due.monthly ? "⚑ Tinjauan bulanan" : "Tinjauan bulanan"}</button>
        <button class="btn" data-act="showSplash">Lihat layar pembuka</button>
      </div>
    </div>`;
  } else {
    hero = `<div class="card"><h2>Belum ada Bintang Utara</h2><p class="muted">Tuliskan hingga 3 tujuan besar untuk ${yr}, lalu pilih satu sebagai Bintang Utara selama 90 hari.</p>
      <button class="btn primary" data-act="editVision">+ Tujuan besar</button></div>`;
  }
  const compCard = (v) => {
    const wk = visionWeek(ws, v.id);
    return `<div class="item"><div class="grow"><b>${esc(v.title)}</b> <span class="chip comp">Pendamping</span>
      <div class="small muted">${wk.count} blok minggu ini (target ringan 1–2) ${wk.count === 0 ? "· belum ada blok" : wk.count > 2 ? "· waspada, jangan sampai menyedot fokus Bintang Utara" : "✓"}</div></div>
      <button class="btn sm" data-act="newBlock" data-vision="${v.id}" data-date="${today()}">Jadwalkan</button>
      <button class="btn sm" data-act="makeStar" data-id="${v.id}">Jadikan ⭐</button>
      <button class="btn sm ghost" data-act="editVision" data-id="${v.id}">Edit</button></div>`;
  };
  const histItems = ns && (ns.reviews || []).length ? ns.reviews.slice().reverse().map((r) => `<div class="item small"><span class="grow"><b>${fmtDate(r.date, false)}</b> · ${r.kind === "90hari" ? "Tinjauan 90 hari" : "Tinjauan bulanan"}: <b>${esc(r.decision)}</b>${r.note ? " — " + esc(r.note) : ""}</span></div>`).join("") : "";
  return `
  <div class="spread" style="margin-bottom:1rem"><h2 style="margin:0">Bintang Utara</h2><button class="btn" data-act="editVision">+ Tujuan besar</button></div>
  ${hero}
  <div class="grid" style="margin-top:1rem">
    <div class="card"><h3>Pendamping (${comps.length}/2)</h3>
      <p class="small muted">Tetap maju pelan: 1–2 blok seminggu. Bintang Utara mendapat sebagian besar waktu tujuan.</p>
      ${comps.map(compCard).join("") || `<p class="muted small">Belum ada.</p>`}</div>
    <div class="card"><h3>Aturan main</h3>
      <ul class="small" style="padding-left:1.1rem;margin:0">
        <li>Maksimal <b>3 tujuan besar</b> aktif per tahun. Yang keempat dan seterusnya masuk daftar Nanti.</li>
        <li>Hanya <b>1 Bintang Utara</b> dalam satu waktu, untuk <b>90 hari</b>. Dua lainnya pendamping.</li>
        <li>Bintang Utara mendapat sekitar <b>60–70%</b> jam tujuan besar setiap minggu.</li>
        <li>Setiap tujuan ditulis bersama <b>alasan</b>, <b>ukuran</b>, <b>hambatan</b>, dan <b>langkah nyata</b>, bukan slogan.</li>
        <li><b>Tinjauan bulanan</b>: lanjut, sesuaikan, atau ganti. <b>Tinjauan 90 hari</b>: lanjutkan atau tukar dengan pendamping.</li>
      </ul>
      <p class="small" style="margin-bottom:0"><b>Bingung memilih?</b> Tanyakan: <i>"Jika hanya satu yang tercapai di ${esc(String(yr))}, mana yang paling membuat tujuan lain lebih mudah?"</i></p></div>
  </div>
  <div class="grid" style="margin-top:1rem">
    <div class="card"><h3>Nanti (${later.length})</h3>
      ${later.map((v) => `<div class="item"><span class="grow">${esc(v.title)}</span>${activeVisions().length < 3 ? `<button class="btn sm" data-act="activateVision" data-id="${v.id}">Aktifkan</button>` : ""}<button class="btn sm ghost" data-act="editVision" data-id="${v.id}">Edit</button></div>`).join("") || `<p class="muted small">Ide tujuan yang belum saatnya disimpan di sini, supaya tidak mengganggu fokus.</p>`}</div>
    <div class="card"><h3>Riwayat</h3>
      ${histItems || ""}
      ${done.map((v) => `<div class="item small"><span class="grow">🏆 ${esc(v.title)}</span><span class="muted">tercapai</span></div>`).join("") || (histItems ? "" : `<p class="muted small">Keputusan tinjauan dan tujuan yang tercapai akan tercatat di sini.</p>`)}</div>
  </div>`;
};

function editVision(v) {
  const isNew = !v;
  const yr = new Date().getFullYear() + (new Date().getMonth() >= 10 ? 1 : 0);
  v = v || { id: uid(), year: yr, field: "karier", status: activeVisions().length >= 3 ? "nanti" : northStar() ? "pendamping" : "utama", deadline: `${yr}-12-31`, createdAt: Date.now() };
  const statusOpts = { utama: "Bintang Utara (fokus 90 hari)", pendamping: "Pendamping", nanti: "Nanti (belum aktif)", tercapai: "Tercapai", arsip: "Arsip" };
  openModal(isNew ? "Tujuan besar baru" : "Edit tujuan besar", `
    <div class="fields">
      <div class="full"><label>Tujuan besar</label><input name="title" required value="${esc(v.title)}" placeholder="Contoh: Membuka usaha katering sehat dengan 50 pelanggan tetap"></div>
      <div><label>Tahun</label><input type="number" name="year" value="${esc(v.year)}"></div>
      <div><label>Bidang</label><select name="field">${opt(FIELDS, v.field)}</select><div class="hint">Menentukan kisah tokoh yang ditampilkan.</div></div>
      <div><label>Status</label><select name="status">${opt(statusOpts, v.status)}</select></div>
      <div class="full"><label>Mengapa ini penting bagi saya?</label><textarea name="why" placeholder="Alasan pribadi yang membuat Anda bangun lebih pagi">${esc(v.why)}</textarea></div>
      <div class="full"><label>Ukuran berhasil (bagaimana Anda tahu sudah tercapai?)</label><input name="measure" value="${esc(v.measure)}" placeholder="Omzet Rp10 juta/bulan, sertifikat X, promosi ke posisi Y"></div>
      <div><label>Tenggat</label><input type="date" name="deadline" value="${esc(v.deadline)}"></div>
      <div class="full"><label>Target 90 hari ini</label><input name="quarterTarget" value="${esc(v.quarterTarget)}" placeholder="Apa yang harus selesai dalam 90 hari agar tujuan ini di jalur?"></div>
      <div class="full"><label>Hambatan terbesar dalam diri</label><input name="obstacle" value="${esc(v.obstacle)}" placeholder="Saya menunda karena takut hasilnya jelek"></div>
      <div class="full"><label>Rencana jika hambatan muncul</label><input name="plan" value="${esc(v.plan)}" placeholder="Jika saya ingin menunda, maka saya kerjakan versi 15 menit saja"></div>
      <div class="full"><label>Langkah nyata berikutnya</label><input name="firstStep" value="${esc(v.firstStep)}" placeholder="Langkah konkret yang bisa dijadwalkan minggu ini"></div>
    </div>`, async (fd) => {
    const want = fd.status;
    const nv = { ...v, ...fd, year: Number(fd.year) || yr };
    delete nv.status; nv.status = v.status;
    const got = await setVisionStatus(nv, want);
    toast(got === "utama" ? "⭐ Bintang Utara tersimpan" : got === "nanti" && want !== "nanti" ? "Sudah ada 3 tujuan aktif, jadi tujuan ini disimpan di daftar Nanti." : "Tujuan tersimpan", 4000);
  }, { extraFoot: isNew ? "" : `<button class="btn danger" type="button" data-act="delVision" data-id="${v.id}" style="margin-right:auto">Hapus</button>` });
}

function reviewVision(v, kind) {
  const comps = companions();
  const wks = [0, 1, 2, 3].map((k) => visionWeek(addDays(weekStart(today()), -7 * k), v.id));
  const done4 = wks.reduce((x, w) => x + w.done, 0);
  const q = kind === "90hari";
  const choices = q
    ? { lanjut: "Lanjutkan 90 hari lagi", tukar: "Tukar dengan pendamping", tercapai: "Sudah tercapai" }
    : { lanjut: "Lanjut, arah sudah benar", sesuaikan: "Sesuaikan (target, ukuran, atau langkah)", ganti: "Ganti Bintang Utara" };
  openModal(q ? "Tinjauan 90 hari" : "Tinjauan bulanan", `
    <p><b>⭐ ${esc(v.title)}</b></p>
    <p class="small">Jam terlaksana 4 minggu terakhir: <b>${fmtDur(done4)}</b>. Target 90 hari: <i>${esc(v.quarterTarget || "–")}</i></p>
    <fieldset><legend>Refleksi</legend>
      <label>Apa yang sudah maju?</label><textarea name="progress"></textarea>
      <label>Apa yang menghambat?</label><textarea name="blocker"></textarea></fieldset>
    <fieldset><legend>Keputusan</legend>
      ${Object.entries(choices).map(([k, l], i) => `<label style="color:var(--ink)"><input type="radio" name="decision" value="${k}" ${i === 0 ? "checked" : ""} style="width:auto"> ${l}</label>`).join("")}
      ${comps.length ? `<label style="margin-top:.6rem">Jika menukar/mengganti, pendamping yang menjadi Bintang Utara baru</label><select name="swapTo">${comps.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select>` : `<p class="small muted">Belum ada pendamping. Jika mengganti, buat tujuan baru setelah ini.</p>`}
    </fieldset>`, async (fd) => {
    const rec = { date: today(), kind, decision: choices[fd.decision], note: [fd.progress, fd.blocker].filter(Boolean).join(" | ") };
    const nv = { ...v, reviews: [...(v.reviews || []), rec], lastReview: today() };
    if (fd.decision === "lanjut" && q) { nv.starStart = today(); nv.starEnd = addDays(today(), 90); }
    await store.put("visions", nv);
    if (fd.decision === "tukar" || fd.decision === "ganti" || fd.decision === "tercapai") {
      if (fd.decision === "tercapai") await store.put("visions", { ...nv, status: "tercapai", achievedAt: today() });
      const target = fd.swapTo && store.get("visions", fd.swapTo);
      if (target) await setVisionStatus({ ...target }, "utama");
      else if (fd.decision !== "tercapai") { await store.put("visions", { ...nv, status: "pendamping" }); }
      pushNorthStar();
      toast(fd.decision === "tercapai" ? "🏆 Selamat! Tujuan besar tercapai." : "Bintang Utara diganti");
    } else if (fd.decision === "sesuaikan") {
      setTimeout(() => editVision({ ...store.get("visions", v.id) }), 50);
    } else toast("Tinjauan tersimpan. Lanjutkan!");
  }, { submitLabel: "Simpan keputusan" });
}

// ---------- Layar pembuka ----------
function splashFacets(ns) {
  return [
    ns.why && ["Mengapa ini penting bagi Anda", ns.why],
    ns.measure && ["Ukuran berhasil", ns.measure],
    ns.quarterTarget && ["Target 90 hari ini", ns.quarterTarget],
    ns.obstacle && ["Saat hambatan muncul", `${ns.obstacle}${ns.plan ? " → " + ns.plan : ""}`],
    ns.firstStep && ["Langkah nyata berikutnya", ns.firstStep],
  ].filter(Boolean);
}
function showSplash(force = false) {
  const s = S(), ns = northStar(), el = $("#splash");
  const mode = s.splashMode || "setiap";
  if (!force) {
    if (mode === "mati") return;
    if ((mode === "harian" || !ns) && localStorage.getItem("blokwaktu:splash") === today()) return;
  }
  localStorage.setItem("blokwaktu:splash", today());
  const n = Number(localStorage.getItem("blokwaktu:opens") || 0) + 1;
  localStorage.setItem("blokwaktu:opens", String(n));
  if (!ns) {
    el.innerHTML = `<div class="inner"><div class="kicker">Bintang Utara</div><h1>Ke mana semua blok ini membawa Anda?</h1>
      <p class="meta">Tetapkan satu tujuan besar sebagai penuntun. Setiap kali aplikasi dibuka, tujuan itu akan menyambut Anda.</p>
      <div class="row" style="justify-content:center;margin-top:1rem"><button class="btn primary" data-act="splashSet">Tetapkan sekarang</button><button class="btn" data-act="closeSplash">Nanti saja</button></div></div>`;
    el.classList.remove("hidden"); return;
  }
  const facets = splashFacets(ns);
  const f = facets.length ? facets.at(n % facets.length) : null;
  const left = ns.deadline ? daysBetween(today(), ns.deadline) : null;
  const dayN = ns.starStart ? Math.min(90, Math.max(1, daysBetween(ns.starStart, today()) + 1)) : null;
  const wk = visionWeek(weekStart(today()), ns.id);
  const todays = blocksOn(today()).filter((b) => !isLogged(b) && b.mode === "eksekusi");
  el.innerHTML = `<div class="inner">
    <div class="kicker">⭐ Bintang Utara ${esc(ns.year || "")}</div>
    <h1>${esc(ns.title)}</h1>
    <div class="meta">${left != null ? (left >= 0 ? `${left} hari menuju tenggat` : `tenggat lewat ${-left} hari`) : ""}${dayN ? ` · hari ke-${dayN} dari 90` : ""} · minggu ini ${fmtDur(wk.planned)} terjadwal</div>
    ${f ? `<div class="facet"><span>${esc(f[0])}</span>${esc(f[1])}</div>` : ""}
    <p style="margin:.4rem 0"><b>Blok mana hari ini yang mendekatkan Anda ke sana?</b></p>
    <div class="pick">${todays.map((b) => `<button data-act="splashToggle" data-id="${b.id}" class="${b.visionId === ns.id ? "on" : ""}">${b.visionId === ns.id ? "⭐ " : ""}${esc(b.start)} ${esc(b.title)}</button>`).join("") || `<span class="meta">Belum ada blok hari ini.</span>`}</div>
    <div class="row" style="justify-content:center;margin-top:1rem">
      <button class="btn" data-act="splashBlock">+ Jadwalkan blok ⭐ hari ini</button>
      <button class="btn primary" data-act="closeSplash">Mulai hari →</button>
    </div></div>`;
  el.classList.remove("hidden");
}
function closeSplash() { $("#splash").classList.add("hidden"); }

function renderStarStrip() {
  const el = $("#starStrip"); if (!el) return;
  const ns = northStar();
  if (!ns) { el.innerHTML = `<a href="#star" class="empty" data-act="goStar">☆ Tetapkan Bintang Utara Anda: satu tujuan besar yang menuntun semua blok.</a>`; return; }
  const wk = visionWeek(weekStart(today()), ns.id);
  const left = ns.deadline ? daysBetween(today(), ns.deadline) : null;
  const due = reviewDue(ns);
  el.innerHTML = `<a href="#star" data-act="goStar"><span>⭐</span><b>${esc(ns.title)}</b>
    ${left != null ? `<span class="sep">·</span><span>${left >= 0 ? left + " hari lagi" : "tenggat lewat"}</span>` : ""}
    <span class="sep">·</span><span>minggu ini ${fmtDur(wk.planned)}${wk.share != null ? ` (${pct(wk.share)} waktu tujuan)` : ""}</span>
    ${due.quarter ? `<span class="chip star">tinjauan 90 hari</span>` : due.monthly ? `<span class="chip star">tinjauan bulanan</span>` : ""}</a>`;
}

// ---------- Kisah hari ini ----------
function storyCard() {
  if (S().storyOn === false) return "";
  const ns = northStar();
  const st = storyOfDay(today(), ns && ns.field);
  if (!st) return "";
  return `<div class="card story" style="margin-top:1rem">
    <div class="spread"><h3 style="margin:0">Kisah hari ini</h3><span class="chip ${ns && st.field === ns.field ? "star" : "comp"}">${esc(FIELDS[st.field])}</span></div>
    <p class="who" style="margin-top:.5rem">${esc(st.name)}</p>
    <p><b>Kesulitan.</b> ${esc(st.struggle)}</p>
    <p><b>Yang dilakukan.</b> ${esc(st.action)}</p>
    <p class="lesson">💡 ${esc(st.lesson)}</p>
    <div class="row" style="margin-top:.5rem">
      <button class="btn sm primary" data-act="applyStory" data-id="${st.id}">Terapkan hari ini: ${esc(st.apply)}</button>
      <a class="small" href="${esc(st.src)}" target="_blank" rel="noopener">Sumber</a>
    </div></div>`;
}

// ================================================================
//  MODAL
// ================================================================
let modalSubmit = null;
function openModal(title, body, onSubmit, { submitLabel = "Simpan", extraFoot = "" } = {}) {
  const f = $("#modalForm");
  f.innerHTML = `<h2>${title}</h2>${body}<div class="foot">${extraFoot}<button class="btn ghost" type="button" data-act="closeModal">Batal</button>${onSubmit ? `<button class="btn primary" type="submit">${submitLabel}</button>` : ""}</div>`;
  modalSubmit = onSubmit;
  $("#modal").showModal();
  const first = f.querySelector("input:not([type=hidden]):not([type=radio]),textarea,select");
  if (first) setTimeout(() => first.focus(), 30);
}
function closeModal() { $("#modal").close(); modalSubmit = null; }
$("#modalForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!modalSubmit) return closeModal();
  const fd = Object.fromEntries(new FormData(e.target).entries());
  try {
    const keep = await modalSubmit(fd, e.target);
    if (keep !== false) closeModal();
  } catch (err) { console.error(err); toast("Gagal menyimpan: " + err.message); }
});
const scale = (name, val, labels = ["1", "2", "3", "4", "5"]) =>
  `<div class="scale">${labels.map((l, i) => `<label><input type="radio" name="${name}" value="${i + 1}" ${Number(val) === i + 1 ? "checked" : ""}><span>${l}</span></label>`).join("")}</div>`;
const opt = (obj, sel) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(v)}</option>`).join("");

// ---------- Editor blok ----------
function overlaps(b) {
  return blocksOn(b.date).filter((o) => o.id !== b.id && toMin(b.start) < blockEnd(o) && toMin(o.start) < toMin(b.start) + Number(b.dur));
}
function nextFreeStart(date, dur) {
  const s = S();
  let t = date === today() ? Math.max(toMin(s.workStart), Math.ceil(nowMin() / 15) * 15) : toMin(s.workStart);
  const bl = blocksOn(date);
  for (let guard = 0; guard < 96; guard++) {
    const clash = bl.find((o) => t < blockEnd(o) && toMin(o.start) < t + dur);
    if (!clash) return fromMin(t);
    t = blockEnd(clash);
  }
  return fromMin(t);
}
function blockEditor(b, isNew) {
  const ts = activeTasks(), gl = goals();
  const fk = estimateFactor(b.area);
  const task = b.taskId && store.get("tasks", b.taskId);
  const sugg = task && task.est && fk ? Math.round((task.est * fk.factor) / 5) * 5 : null;
  const exp = b.mode === "eksplorasi";
  const body = `
    <div class="fields">
      <div class="full"><label>Judul blok</label><input name="title" required value="${esc(b.title)}" placeholder="${exp ? "Eksplorasi: pertanyaan yang membuat penasaran" : "Contoh: Menyusun draf laporan Q4"}"></div>
      <div><label>Mode</label><select name="mode" id="modeSel">${opt(MODE, b.mode)}</select></div>
      <div><label>Area</label><select name="area">${opt(AREA, b.area)}</select></div>
      <div><label>Tanggal</label><input type="date" name="date" required value="${b.date}"></div>
      <div><label>Mulai</label><input type="time" name="start" required value="${b.start}"></div>
      <div><label>Durasi (menit)</label><input type="number" name="dur" min="10" step="5" required value="${b.dur}">
        ${sugg ? `<div class="hint">Saran dari riwayat Anda: ${sugg} menit (estimasi ${task.est} × ${fmt1(fk.factor)}).</div>` : `<div class="hint">${exp ? "Disarankan 90–120 menit." : "Fokus dalam biasanya 50–90 menit."}</div>`}</div>
      <div><label>Tempat</label><input name="where" value="${esc(b.where)}" placeholder="Meja kerja, ruang rapat kecil…"></div>
      <div><label>Tugas terkait</label><select name="taskId"><option value="">–</option>${ts.map((t) => `<option value="${t.id}" ${t.id === b.taskId ? "selected" : ""}>${esc(t.title)}</option>`).join("")}</select></div>
      <div><label>Mendukung tujuan besar</label><select name="visionId"><option value="">–</option>${activeVisions().map((v) => `<option value="${v.id}" ${v.id === b.visionId ? "selected" : ""}>${v.status === "utama" ? "⭐ " : "✦ "}${esc(v.title)}</option>`).join("")}</select></div>
      <div><label>Kebiasaan terkait</label><select name="goalId"><option value="">–</option>${gl.map((g) => `<option value="${g.id}" ${g.id === b.goalId ? "selected" : ""}>${esc(g.title)}</option>`).join("")}</select></div>
      <div class="full"><label>Rencana jika-maka (kapan & di mana)</label><input name="ifThen" value="${esc(b.ifThen)}" placeholder="Jika pukul ${esc(b.start)} tiba, maka saya menutup email dan mulai ${exp ? "berpikir bebas" : "mengerjakan…"} di ${esc(b.where || "meja kerja")}">
        <div class="hint">Rencana spesifik seperti ini meningkatkan peluang tujuan tercapai secara bermakna (d = 0,65 dari 94 studi).</div></div>
      <div class="full"><label>Rencana hambatan</label><input name="obstaclePlan" value="${esc(b.obstaclePlan)}" placeholder="Jika ada yang mengajak bicara, maka saya bilang 'saya selesaikan ini dulu, 30 menit lagi ya'"></div>
      <div class="full"><label><input type="checkbox" name="protected" value="1" ${b.protected ? "checked" : ""} style="width:auto"> Lindungi blok ini (tidak bisa ditimpa blok lain, hanya bisa digeser)</label>
        ${exp ? `<div class="hint">Blok eksplorasi otomatis dilindungi dan tidak dihitung di metrik produktivitas.</div>` : ""}</div>
    </div>`;
  const extraFoot = isNew ? "" : `<button class="btn danger" type="button" data-act="deleteBlock" data-id="${b.id}" style="margin-right:auto">Hapus</button>`;
  openModal(isNew ? (exp ? "Jadwalkan blok eksplorasi" : "Blok baru") : "Edit blok", body, async (fd) => {
    const nb = { ...b, ...fd, dur: Number(fd.dur), protected: fd.mode === "eksplorasi" || !!fd.protected, taskId: fd.taskId || null, goalId: fd.goalId || null, visionId: fd.visionId || null };
    if (!nb.ifThen) nb.ifThen = `Jika pukul ${nb.start} tiba, maka saya mulai "${nb.title}"${nb.where ? " di " + nb.where : ""}.`;
    const clash = overlaps(nb);
    const prot = clash.find((o) => o.protected);
    if (prot) { toast(`Bentrok dengan blok dilindungi "${prot.title}" (${prot.start}). Pilih waktu lain.`, 4500); return false; }
    if (clash.length && !confirm(`Blok ini bertumpuk dengan "${clash[0].title}". Tetap simpan?`)) return false;
    if (!nb.createdAt) nb.createdAt = Date.now();
    await saveBlock(nb);
    // Tugas dari kotak masuk otomatis menjadi "siap"
    if (nb.taskId) { const t = store.get("tasks", nb.taskId); if (t && t.status === "inbox") await store.put("tasks", { ...t, status: "aktif" }); }
    toast(nb.calEventId || !S().calSync ? "Blok tersimpan" : "Blok tersimpan, menyinkronkan ke Calendar…");
  }, { extraFoot });
  // Ganti mode → atur proteksi & area
  $("#modeSel").addEventListener("change", (e) => {
    const f = $("#modalForm");
    if (e.target.value === "eksplorasi") { f.protected.checked = true; if (!f.dur.value || f.dur.value < 90) f.dur.value = 90; }
  });
}
function newBlock(ds) {
  const s = S();
  const date = ds.date || state.date || today();
  const b = { id: uid(), date, mode: ds.mode || "eksekusi", area: "kantor", status: "rencana", title: "", dur: 50, where: "", ifThen: "", obstaclePlan: "" };
  if (b.mode === "eksplorasi") { b.dur = Math.max(90, Number(s.exploreMinWeek) || 90); b.protected = true; b.title = "Eksplorasi bebas"; b.area = "diri"; }
  if (ds.task) {
    const t = store.get("tasks", ds.task);
    if (t) { b.taskId = t.id; b.title = t.title; b.area = t.area; const f = estimateFactor(t.area); b.dur = t.est ? Math.round(((t.est * (f ? f.factor : 1)) / 5)) * 5 : 50; }
  }
  if (ds.goal) {
    const g = store.get("goals", ds.goal);
    if (g) { b.goalId = g.id; b.title = g.title; b.area = g.area; b.dur = Number(g.minutes) || 30; b.where = g.where || ""; b.ifThen = g.plan || ""; if (g.defaultTime) b.start = g.defaultTime; }
  }
  if (ds.prio != null) {
    const p = (dayDoc(date).priorities || [])[Number(ds.prio)];
    if (p) { b.title = p.text; b.area = p.area || "kantor"; b.prioIdx = Number(ds.prio); if (p.taskId) b.taskId = p.taskId; }
  }
  if (ds.vision) { const v = store.get("visions", ds.vision); if (v) { b.visionId = v.id; if (!b.title) b.title = v.firstStep || v.title; if (b.mode === "eksekusi" && !ds.task && !ds.goal) b.area = v.field === "karier" ? "kantor" : "diri"; } }
  if (ds.title) b.title = ds.title;
  if (ds.dur) b.dur = Number(ds.dur);
  if (ds.question) { const q = store.get("ideas", ds.question); if (q) { b.title = "Eksplorasi: " + q.text; b.questionId = q.id; } }
  if (!b.start) b.start = nextFreeStart(date, b.dur);
  blockEditor(b, true);
}

// ---------- Catat hasil blok (pemantauan kemajuan) ----------
function logBlock(b, elapsedMin) {
  const exp = b.mode === "eksplorasi";
  const body = `
    <p class="small muted">${esc(b.title)} · rencana ${fmtDur(b.dur)}</p>
    <div class="fields">
      <div><label>Status</label><select name="status">${opt({ selesai: "Selesai", sebagian: "Sebagian", terlewat: "Terlewat" }, b.status && b.status !== "rencana" ? b.status : "selesai")}</select></div>
      <div><label>Durasi aktual (menit)</label><input type="number" name="actualMin" min="0" step="5" value="${Math.round(b.actualMin || elapsedMin || b.dur)}"></div>
      ${exp ? `<div class="full"><label>Satu ide atau temuan</label><input name="note" value="${esc(b.note)}" placeholder="Apa yang menarik, mengejutkan, atau ingin dicoba?"><div class="hint">Tidak ada target. Satu baris saja cukup, dan akan tersimpan di Jurnal eksplorasi.</div></div>`
      : `<div class="full"><label>Hasil (satu baris)</label><input name="note" value="${esc(b.note)}" placeholder="Apa yang maju?"></div>
      <div class="full"><label>Langkah berikutnya</label><input name="next" value="${esc(b.next)}" placeholder="Saat kembali nanti, saya mulai dari…"><div class="hint">Menuliskan titik lanjut mengurangi "residu perhatian" sehingga Anda bisa pindah tugas dengan pikiran lebih jernih.</div></div>`}
      <div><label>Fokus</label>${scale("focus", b.focus)}</div>
      <div><label>Energi</label>${scale("energy", b.energy)}</div>
      ${b.taskId && !exp ? `<div class="full"><label><input type="checkbox" name="taskDone" value="1" style="width:auto"> Tugas terkait sudah tuntas</label></div>` : ""}
    </div>
    <div id="missedHint" class="banner hidden" style="margin-top:.8rem">Terlewat itu wajar. Penelitian menemukan orang yang memaafkan diri setelah menunda justru lebih jarang menunda berikutnya. Mau langsung jadwalkan ulang?</div>`;
  openModal(exp ? "Tutup blok eksplorasi" : "Catat hasil blok", body, async (fd) => {
    const nb = { ...b, status: fd.status, actualMin: Number(fd.actualMin) || 0, note: fd.note || "", next: fd.next || "", focus: Number(fd.focus) || null, energy: Number(fd.energy) || null, loggedAt: Date.now() };
    await saveBlock(nb);
    if (exp && fd.note) await store.put("ideas", { id: "i" + b.id, text: fd.note, kind: "ide", date: b.date, blockId: b.id, createdAt: Date.now() });
    if (fd.taskDone && b.taskId) { const t = store.get("tasks", b.taskId); if (t) await store.put("tasks", { ...t, status: "selesai", doneAt: Date.now() }); }
    if (b.prioIdx != null && fd.status === "selesai") {
      const d = dayDoc(b.date); if (d.priorities?.[b.prioIdx]) { d.priorities[b.prioIdx].done = true; await store.put("days", d); }
    }
    if (fd.status === "terlewat" && confirm("Jadwalkan ulang blok ini?")) {
      const date = b.date < today() ? today() : b.date;
      newBlock({ date, task: b.taskId, goal: b.goalId });
      return false;
    }
    toast(fd.status === "selesai" ? "Kemajuan tercatat. Kemenangan kecil tetap kemenangan." : "Tercatat");
  });
  $("#modalForm").status.addEventListener("change", (e) => $("#missedHint").classList.toggle("hidden", e.target.value !== "terlewat"));
}

// ---------- Prioritas harian ----------
function planPrios(date) {
  const d = dayDoc(date);
  const cur = d.priorities || [];
  const ts = activeTasks();
  const row = (i) => {
    const p = cur[i] || {};
    return `<fieldset><legend>Prioritas ${i + 1}</legend><div class="fields">
      <div class="full"><input name="p${i}" value="${esc(p.text)}" placeholder="${i === 0 ? "Hasil paling penting hari ini" : "Opsional"}" list="taskList"></div>
      <div><select name="a${i}">${opt(AREA, p.area || (i === 2 ? "diri" : "kantor"))}</select></div></div></fieldset>`;
  };
  openModal("Tiga prioritas hari ini", `
    <p class="small muted">Pilih hasil, bukan aktivitas. Satu prioritas pengembangan diri (membaca, olahraga, belajar) menjaga keseimbangan.</p>
    <datalist id="taskList">${ts.map((t) => `<option value="${esc(t.title)}">`).join("")}</datalist>
    ${[0, 1, 2].map(row).join("")}
    <label>Niat hari ini (opsional)</label><input name="intention" value="${esc(d.intention)}" placeholder="Hari ini saya ingin merasa… / fokus pada…">`, async (fd) => {
    const pr = [0, 1, 2].map((i) => {
      const text = (fd["p" + i] || "").trim(); if (!text) return null;
      const t = ts.find((x) => x.title === text); const old = cur.find((x) => x.text === text);
      return { text, area: fd["a" + i], taskId: t ? t.id : null, done: old ? !!old.done : false };
    }).filter(Boolean);
    await store.put("days", { ...d, priorities: pr, intention: fd.intention || "" });
    toast("Prioritas tersimpan. Langkah berikutnya: beri setiap prioritas waktu.");
  });
}

// ---------- Check-in harian ----------
function checkin(date) {
  const d = dayDoc(date);
  openModal("Check-in harian", `
    <label>Seberapa terkendali hari Anda?</label>${scale("control", d.control, ["1 kacau", "2", "3", "4", "5 tenang"])}
    <label style="margin-top:.8rem">Tingkat stres</label>${scale("stress", d.stress, ["1 rendah", "2", "3", "4", "5 tinggi"])}
    <label style="margin-top:.8rem">Catatan (opsional)</label><input name="mood" value="${esc(d.mood)}">`, async (fd) => {
    if (!fd.control || !fd.stress) { toast("Pilih kedua skala"); return false; }
    await store.put("days", { ...d, control: Number(fd.control), stress: Number(fd.stress), mood: fd.mood || "" });
  });
}

// ---------- Ritual tutup hari ----------
function shutdown(date) {
  const d = dayDoc(date);
  const unlogged = blocksOn(date).filter((b) => !isLogged(b));
  const undone = (d.priorities || []).map((p, i) => ({ ...p, i })).filter((p) => !p.done);
  const tomorrow = addDays(date, 1);
  openModal("Ritual tutup hari", `
    <p class="small muted">5 menit untuk menutup "loop terbuka". Merencanakan hal yang belum selesai membuat pikiran berhenti memikirkannya di luar jam kerja.</p>
    <fieldset><legend>1. Blok yang belum dicatat</legend>
      ${unlogged.length ? unlogged.map((b) => `<div class="row small" style="margin-bottom:.3rem"><span style="flex:1">${esc(b.start)} ${esc(b.title)}</span><select name="st_${b.id}" style="width:auto">${opt({ "": "–", selesai: "Selesai", sebagian: "Sebagian", terlewat: "Terlewat" }, "")}</select></div>`).join("") : `<p class="small">✓ Semua blok sudah dicatat.</p>`}
    </fieldset>
    <fieldset><legend>2. Prioritas yang belum selesai</legend>
      ${undone.length ? undone.map((p) => `<label class="small" style="color:var(--ink)"><input type="checkbox" name="carry_${p.i}" value="1" checked style="width:auto"> Pindahkan "${esc(p.text)}" ke besok</label>`).join("") : `<p class="small">✓ Semua prioritas tercapai. Hari yang bagus.</p>`}
    </fieldset>
    <fieldset><legend>3. Satu kemenangan kecil hari ini</legend>
      <input name="win" value="${esc(d.shutdown?.win)}" placeholder="Sekecil apa pun kemajuan, catat di sini">
      <div class="hint">Mencatat kemajuan kecil adalah pendorong motivasi kerja terbesar menurut studi 12.000 catatan harian.</div>
    </fieldset>
    <fieldset><legend>4. Prioritas #1 besok</legend><input name="top" value="${esc(d.shutdown?.top)}" placeholder="Hasil terpenting besok"></fieldset>`, async (fd) => {
    for (const b of unlogged) { const v = fd["st_" + b.id]; if (v) await saveBlock({ ...b, status: v, actualMin: v === "terlewat" ? 0 : b.dur }); }
    const t = dayDoc(tomorrow);
    const carry = undone.filter((p) => fd["carry_" + p.i]).map((p) => ({ text: p.text, area: p.area, taskId: p.taskId || null, done: false }));
    let pr = [...(t.priorities || [])];
    if (fd.top && !pr.some((p) => p.text === fd.top)) pr.unshift({ text: fd.top, area: "kantor", done: false });
    for (const c of carry) if (!pr.some((p) => p.text === c.text)) pr.push(c);
    if (pr.length > 3) toast("Besok sudah lebih dari 3 prioritas. Pilih ulang besok pagi.");
    await store.put("days", { ...t, priorities: pr.slice(0, 5) });
    await store.put("days", { ...dayDoc(date), shutdown: { done: true, win: fd.win || "", top: fd.top || "", at: Date.now() } });
    toast("Hari ditutup. Selamat beristirahat, pekerjaan sudah punya tempat besok.", 4000);
  }, { submitLabel: "Tutup hari" });
}

// ---------- Tinjauan mingguan (WOOP) ----------
function review(ws) {
  const st = weekStats(ws);
  const r = store.get("reviews", ws) || { id: ws, date: ws };
  const nextWs = addDays(ws, 7);
  const nextExp = blocksIn(nextWs, addDays(nextWs, 6)).filter((b) => b.mode === "eksplorasi");
  const wins = [...Array(7)].map((_, i) => store.get("days", addDays(ws, i))?.shutdown?.win).filter(Boolean);
  openModal(`Tinjauan mingguan · ${fmtDate(ws, false)}`, `
    <fieldset><legend>1. Data minggu ini</legend>
      <table class="small"><tr><td>Prioritas tercapai</td><td><b>${pct(st.prioRate)}</b> dari ${st.prioCount}</td></tr>
      <tr><td>Blok eksekusi terlaksana</td><td><b>${pct(st.blockDone)}</b></td></tr>
      <tr><td>Rasio waktu aktual/rencana</td><td><b>${st.estRatio ? fmt1(st.estRatio) + "×" : "–"}</b></td></tr>
      <tr><td>Kantor · Diri · Eksplorasi</td><td>${fmtDur(st.actual.kantor)} · ${fmtDur(st.actual.diri)} · ${fmtDur(st.actual.eksplorasi)}</td></tr>
      <tr><td>Rasa kendali · Stres</td><td>${fmt1(st.control)} · ${fmt1(st.stress)}</td></tr>
      ${northStar() ? (() => { const v = visionWeek(ws, northStar().id); return `<tr><td>⭐ ${esc(northStar().title)}</td><td><b>${fmtDur(v.done)}</b> terlaksana dari ${fmtDur(v.planned)}${v.share != null ? ` · ${pct(v.share)} waktu tujuan` : ""}</td></tr>`; })() : ""}</table>
      ${wins.length ? `<p class="small"><b>Kemenangan kecil yang Anda catat:</b> ${wins.map(esc).join("; ")}</p>` : ""}
    </fieldset>
    <fieldset><legend>2. Refleksi</legend>
      <label>Apa yang berjalan baik?</label><textarea name="wins">${esc(r.wins)}</textarea>
      <label>Apa yang menghambat?</label><textarea name="obstacles">${esc(r.obstacles)}</textarea>
      <label>Penyesuaian untuk minggu depan (estimasi, jadwal, beban)</label><textarea name="lessons">${esc(r.lessons)}</textarea>
    </fieldset>
    <fieldset><legend>3. WOOP minggu depan</legend>
      <label>Wish: apa yang paling ingin dicapai?</label><input name="wish" value="${esc(r.wish)}">
      <label>Outcome: bayangkan hasil terbaiknya</label><input name="outcome" value="${esc(r.outcome)}">
      <label>Obstacle: hambatan utama dalam diri Anda</label><input name="obstacle" value="${esc(r.obstacle)}">
      <label>Plan: jika [hambatan], maka saya…</label><input name="plan" value="${esc(r.plan)}">
    </fieldset>
    <fieldset><legend>4. Lindungi blok eksplorasi minggu depan</legend>
      ${nextExp.length ? `<p class="small">✓ Sudah ada: ${nextExp.map((b) => `${fmtDate(b.date, false)} ${b.start}`).join(", ")}</p>` : `<div class="fields">
        <div><label>Tanggal</label><input type="date" name="expDate" value="${addDays(nextWs, 2)}"></div>
        <div><label>Mulai</label><input type="time" name="expStart" value="14:00"></div>
        <div><label>Durasi</label><input type="number" name="expDur" value="${Math.max(90, S().exploreMinWeek)}" step="15"></div></div>
        <label class="small" style="color:var(--ink);margin-top:.4rem"><input type="checkbox" name="expMake" value="1" checked style="width:auto"> Buat blok eksplorasi ini</label>`}
      ${northStar() ? `<label class="small" style="color:var(--ink);margin-top:.4rem"><input type="checkbox" name="starBlock" value="1" checked style="width:auto"> Buat juga satu blok ⭐ "${esc(northStar().firstStep || northStar().title)}" minggu depan</label>` : ""}
      <label class="small" style="color:var(--ink);margin-top:.4rem"><input type="checkbox" name="habits" value="1" checked style="width:auto"> Jadwalkan juga sesi kebiasaan (membaca, olahraga, dll.) minggu depan</label>
    </fieldset>`, async (fd) => {
    await store.put("reviews", { ...r, ...fd, id: ws, date: ws, createdAt: r.createdAt || Date.now() });
    if (fd.expMake && fd.expDate) {
      const b = { id: uid(), date: fd.expDate, start: fd.expStart || "14:00", dur: Number(fd.expDur) || 90, mode: "eksplorasi", area: "diri", title: "Eksplorasi bebas", protected: true, status: "rencana", ifThen: `Jika pukul ${fd.expStart} tiba, maka saya menutup email dan chat lalu mengikuti rasa ingin tahu.`, createdAt: Date.now() };
      const prot = overlaps(b).find((o) => o.protected);
      if (!prot) await saveBlock(b);
    }
    if (fd.starBlock && northStar()) {
      const ns = northStar(); const date = addDays(nextWs, 1); const start = nextFreeStart(date, 60);
      const b = { id: uid(), date, start, dur: 60, mode: "eksekusi", area: ns.field === "karier" ? "kantor" : "diri", title: ns.firstStep || ns.title, visionId: ns.id, status: "rencana", ifThen: `Jika pukul ${start} tiba, maka saya mengerjakan langkah ⭐ "${ns.firstStep || ns.title}".`, createdAt: Date.now() };
      if (!overlaps(b).some((o) => o.protected)) await saveBlock(b);
    }
    if (fd.habits) { const n = await scheduleHabits(nextWs); if (n) toast(`${n} sesi kebiasaan dijadwalkan`); }
    toast("Tinjauan tersimpan. Minggu depan sudah siap.");
  }, { submitLabel: "Simpan tinjauan" });
}

// Sebar sesi kebiasaan merata di sepanjang minggu
async function scheduleHabits(ws) {
  let made = 0;
  for (const g of goals()) {
    const target = Number(g.perWeek || 0);
    const p = goalProgress(g, ws);
    let need = target - p.scheduled;
    if (need <= 0) continue;
    const days = [...Array(7)].map((_, i) => addDays(ws, i)).filter((d) => d >= today());
    const used = new Set(blocksIn(ws, addDays(ws, 6)).filter((b) => b.goalId === g.id).map((b) => b.date));
    const free = days.filter((d) => !used.has(d));
    const step = free.length / Math.max(need, 1);
    for (let k = 0; k < need && k * step < free.length; k++) {
      const date = free[Math.floor(k * step)];
      const start = g.defaultTime || nextFreeStart(date, Number(g.minutes) || 30);
      const b = { id: uid(), date, start, dur: Number(g.minutes) || 30, mode: "eksekusi", area: g.area || "diri", title: g.title, goalId: g.id, where: g.where || "", ifThen: g.plan || `Jika pukul ${start} tiba, maka saya mulai ${g.title}.`, status: "rencana", createdAt: Date.now() };
      if (overlaps(b).some((o) => o.protected)) continue;
      await saveBlock(b); made++;
    }
  }
  return made;
}

// ---------- Tugas & tujuan ----------
function editTask(t) {
  const isNew = !t;
  t = t || { id: uid(), title: "", area: "kantor", mode: "eksekusi", est: 30, status: "aktif", createdAt: Date.now() };
  openModal(isNew ? "Tugas baru" : "Edit tugas", `<div class="fields">
    <div class="full"><label>Judul</label><input name="title" required value="${esc(t.title)}"></div>
    <div><label>Area</label><select name="area">${opt(AREA, t.area)}</select></div>
    <div><label>Estimasi (menit)</label><input type="number" name="est" min="5" step="5" value="${t.est || ""}"></div>
    <div><label>Tenggat</label><input type="date" name="due" value="${t.due || ""}"></div>
    <div><label>Status</label><select name="status">${opt({ inbox: "Kotak masuk", aktif: "Siap dikerjakan", selesai: "Selesai" }, t.status)}</select></div>
    <div class="full"><label>Catatan</label><textarea name="notes">${esc(t.notes)}</textarea></div></div>`, async (fd) => {
    await store.put("tasks", { ...t, ...fd, est: Number(fd.est) || null, doneAt: fd.status === "selesai" ? t.doneAt || Date.now() : null });
  }, { extraFoot: isNew ? "" : `<button class="btn danger" type="button" data-act="delTask" data-id="${t.id}" style="margin-right:auto">Hapus</button>` });
}
function editGoal(g) {
  const isNew = !g;
  g = g || { id: uid(), title: "", area: "diri", perWeek: 3, minutes: 30, defaultTime: "05:30", where: "", active: true, createdAt: Date.now() };
  openModal(isNew ? "Tujuan baru" : "Edit tujuan", `<div class="fields">
    <div class="full"><label>Nama tujuan / kebiasaan</label><input name="title" required value="${esc(g.title)}" placeholder="Membaca buku, Olahraga, Belajar Excel lanjutan…"></div>
    <div><label>Area</label><select name="area">${opt(AREA, g.area)}</select></div>
    <div><label>Sesi per minggu</label><input type="number" name="perWeek" min="1" max="14" value="${g.perWeek}"></div>
    <div><label>Menit per sesi</label><input type="number" name="minutes" min="5" step="5" value="${g.minutes}"></div>
    <div><label>Jam biasanya</label><input type="time" name="defaultTime" value="${g.defaultTime || ""}"></div>
    <div><label>Tempat</label><input name="where" value="${esc(g.where)}"></div>
    <div><label>Status</label><select name="active"><option value="true">Aktif</option><option value="false" ${g.active === false ? "selected" : ""}>Nonaktif</option></select></div>
    </div>
    <fieldset style="margin-top:.8rem"><legend>WOOP (opsional, tapi sangat dianjurkan)</legend>
      <label>Wish: apa yang Anda inginkan?</label><input name="wish" value="${esc(g.wish)}" placeholder="Membaca 12 buku tahun ini">
      <label>Outcome: hasil terbaik yang terbayang</label><input name="outcome" value="${esc(g.outcome)}" placeholder="Wawasan lebih luas, lebih percaya diri saat diskusi">
      <label>Obstacle: hambatan dalam diri</label><input name="obstacle" value="${esc(g.obstacle)}" placeholder="Saya membuka ponsel begitu bangun">
      <label>Plan: jika [hambatan], maka saya…</label><input name="plan" value="${esc(g.plan)}" placeholder="Jika saya meraih ponsel setelah Subuh, maka saya letakkan dan ambil buku di meja">
    </fieldset>`, async (fd) => {
    await store.put("goals", { ...g, ...fd, perWeek: Number(fd.perWeek), minutes: Number(fd.minutes), active: fd.active !== "false" });
  }, { extraFoot: isNew ? "" : `<button class="btn danger" type="button" data-act="delGoal" data-id="${g.id}" style="margin-right:auto">Hapus</button>` });
}

// ================================================================
//  MODE FOKUS
// ================================================================
function presetFor(b) {
  if (b.mode === "eksplorasi") return { work: 0, brk: 0 };
  const p = S().focusPreset;
  if (p === "bebas") return { work: 0, brk: 0 };
  const [w, r] = p.split("/").map(Number);
  return { work: w, brk: r };
}
function saveFocus() { localStorage.setItem("blokwaktu:focus", JSON.stringify(state.focus)); }
function startFocus(id) {
  const b = store.get("blocks", id); if (!b) return;
  const { work, brk } = presetFor(b);
  state.focus = { id, startedAt: Date.now(), phase: "kerja", phaseStart: Date.now(), work, brk, workMs: 0, prompt: EXPLORE_PROMPTS[Math.floor(Math.random() * EXPLORE_PROMPTS.length)] };
  if (b.questionId) { const q = store.get("ideas", b.questionId); if (q) state.focus.prompt = "Pertanyaan Anda: " + q.text; }
  saveFocus(); renderFocus();
}
function focusWorkMs(f) { return f.workMs + (f.phase === "kerja" ? Date.now() - f.phaseStart : 0); }
function switchPhase(to) {
  const f = state.focus; if (!f) return;
  if (f.phase === "kerja") f.workMs += Date.now() - f.phaseStart;
  f.phase = to; f.phaseStart = Date.now(); saveFocus(); renderFocus();
}
function endFocus() {
  const f = state.focus; if (!f) return;
  const b = store.get("blocks", f.id);
  const min = Math.round(focusWorkMs(f) / 60000 / 5) * 5 || 5;
  state.focus = null; saveFocus(); renderFocus();
  if (b) logBlock(b, min);
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35].forEach((t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.15, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3); });
  } catch { /* abaikan */ }
}
function focusTexts(f, b) {
  const exp = b.mode === "eksplorasi";
  const elapsed = Date.now() - f.phaseStart;
  const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
  let clock, phase;
  if (f.phase === "kerja") {
    if (f.work) { clock = mmss(f.work * 60000 - elapsed); phase = `Fokus · ${f.work}/${f.brk}`; }
    else { clock = mmss(elapsed); phase = exp ? "Eksplorasi · tanpa target" : "Fokus · mode bebas"; }
  } else { clock = f.brk ? mmss(f.brk * 60000 - elapsed) : mmss(elapsed); phase = "Istirahat · berdiri, jalan, lihat jauh"; }
  return { clock, phase, total: `Total fokus ${fmtDur(focusWorkMs(f) / 60000)} dari rencana ${fmtDur(b.dur)}` };
}
function renderFocus() {
  const el = $("#focus"), f = state.focus;
  if (!f) { el.classList.add("hidden"); el.innerHTML = ""; el.dataset.key = ""; return; }
  const b = store.get("blocks", f.id);
  if (!b) { state.focus = null; saveFocus(); el.classList.add("hidden"); return; }
  const exp = b.mode === "eksplorasi";
  const tx = focusTexts(f, b);
  const key = f.id + f.phase;
  // Jika overlay sudah tampil untuk blok & fase yang sama, cukup perbarui teks (agar isian "parkir pikiran" tidak hilang)
  if (el.dataset.key === key) {
    $("#focusClock").textContent = tx.clock; $("#focusPhase").textContent = tx.phase; $("#focusTotal").textContent = tx.total;
    return;
  }
  el.dataset.key = key;
  el.classList.remove("hidden"); el.classList.toggle("exp", exp);
  el.innerHTML = `
    <div class="phase" id="focusPhase">${tx.phase}</div>
    <div class="clock" id="focusClock">${tx.clock}</div>
    <div class="task">${esc(b.title)}</div>
    ${b.ifThen ? `<div class="ifthen">${esc(b.ifThen)}</div>` : ""}
    <div class="small" id="focusTotal" style="opacity:.7;margin-top:.4rem">${tx.total}</div>
    ${exp ? `<div class="prompt small">🧭 ${esc(f.prompt)}<br><span style="opacity:.7">Tidak perlu hasil. Biarkan pikiran mengembara, lalu catat satu temuan di akhir.</span></div>` : ""}
    <div class="controls">
      ${f.phase === "kerja" ? `<button class="btn" data-act="phase" data-to="istirahat">Istirahat sekarang</button>` : `<button class="btn" data-act="phase" data-to="kerja">Lanjut fokus</button>`}
      <button class="btn primary" data-act="endFocus">${exp ? "Akhiri & catat temuan" : "Selesai & catat"}</button>
      <button class="btn" data-act="cancelFocus">Batalkan</button>
    </div>
    <form id="parkForm" autocomplete="off"><input name="text" placeholder="Parkir pikiran yang mengganggu… (masuk ke kotak masuk)"><button class="btn" type="submit">Parkir</button></form>`;
}
setInterval(() => {
  const f = state.focus; if (!f) return;
  const limit = f.phase === "kerja" ? f.work : f.brk;
  if (limit && Date.now() - f.phaseStart >= limit * 60000) {
    beep(); notify(f.phase === "kerja" ? "Waktunya istirahat sejenak" : "Istirahat selesai, lanjut fokus?", "");
    switchPhase(f.phase === "kerja" ? "istirahat" : "kerja");
    return;
  }
  renderFocus();
}, 1000);

// ================================================================
//  NOTIFIKASI (saat aplikasi terbuka)
// ================================================================
const notified = new Set();
function notify(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  navigator.serviceWorker?.ready.then((r) => r.showNotification(title, { body, icon: "icon.svg", tag: title })).catch(() => new Notification(title, { body }));
}
setInterval(() => {
  const s = S(), nm = nowMin();
  for (const b of blocksOn(today())) {
    if (isLogged(b)) continue;
    const st = toMin(b.start);
    if (nm >= st - s.reminderMin && nm < st && !notified.has(b.id + "s")) { notified.add(b.id + "s"); notify(`${b.start} · ${b.title}`, b.ifThen || "Blok dimulai sebentar lagi"); }
    if (nm >= blockEnd(b) && nm < blockEnd(b) + 2 && !notified.has(b.id + "e")) { notified.add(b.id + "e"); notify(`Blok selesai: ${b.title}`, "Catat hasil dan langkah berikutnya"); }
  }
}, 30000);

// ================================================================
//  EKSPOR / IMPOR
// ================================================================
function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportJson() {
  const out = { exportedAt: new Date().toISOString(), settings: { ...store.settings, scriptSecret: undefined } };
  for (const c of COLLECTIONS) out[c] = store.list(c);
  download(`blokwaktu-${today()}.json`, JSON.stringify(out, null, 2), "application/json");
}
function exportCsv() {
  const cols = ["date", "start", "dur", "mode", "area", "title", "status", "actualMin", "focus", "energy", "note", "next"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = store.list("blocks").sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).map((b) => cols.map((c) => q(b[c])).join(","));
  download(`blok-${today()}.csv`, [cols.join(","), ...rows].join("\n"), "text/csv");
}
async function importJson(file) {
  const data = JSON.parse(await file.text());
  if (!confirm("Pulihkan data dari file ini? Data dengan ID yang sama akan ditimpa.")) return;
  let n = 0;
  for (const c of COLLECTIONS) for (const o of data[c] || []) { await store.put(c, o); n++; }
  toast(`${n} data dipulihkan`);
}
async function seedDemo() {
  if (!confirm("Tambahkan contoh tujuan, tugas, dan blok untuk mencoba aplikasi?")) return;
  const d = today();
  const g1 = { id: uid(), title: "Membaca buku", area: "diri", perWeek: 4, minutes: 30, defaultTime: "05:30", where: "ruang tamu", active: true, wish: "Membaca 12 buku tahun ini", outcome: "Wawasan lebih luas", obstacle: "Langsung membuka ponsel setelah bangun", plan: "Jika saya meraih ponsel setelah Subuh, maka saya letakkan dan ambil buku", createdAt: Date.now() };
  const g2 = { id: uid(), title: "Olahraga", area: "diri", perWeek: 3, minutes: 40, defaultTime: "17:00", where: "taman kompleks", active: true, plan: "Jika pulang kerja dan sudah ganti baju, maka saya langsung jalan cepat 40 menit", createdAt: Date.now() + 1 };
  for (const g of [g1, g2]) await store.put("goals", g);
  const t1 = { id: uid(), title: "Menyusun laporan evaluasi pelatihan", area: "kantor", est: 90, status: "aktif", createdAt: Date.now() };
  const t2 = { id: uid(), title: "Balas email vendor", area: "kantor", est: 20, status: "inbox", createdAt: Date.now() + 1 };
  for (const t of [t1, t2]) await store.put("tasks", t);
  await store.put("days", { ...dayDoc(d), priorities: [{ text: t1.title, area: "kantor", taskId: t1.id, done: false }, { text: "Rapat koordinasi program magang", area: "kantor", done: false }, { text: "Membaca 30 menit", area: "diri", done: false }] });
  await saveBlock({ id: uid(), date: d, start: "08:30", dur: 90, mode: "eksekusi", area: "kantor", title: t1.title, taskId: t1.id, prioIdx: 0, where: "meja kerja", ifThen: "Jika pukul 08:30 tiba, maka saya menutup email dan menulis laporan di meja kerja.", obstaclePlan: "Jika ada pesan masuk, maka saya balas setelah blok selesai.", status: "rencana", createdAt: Date.now() });
  await saveBlock({ id: uid(), date: d, start: "13:00", dur: 30, mode: "eksekusi", area: "kantor", title: "Proses email & administrasi", status: "rencana", createdAt: Date.now() });
  await saveBlock({ id: uid(), date: addDays(d, 2), start: "14:00", dur: 90, mode: "eksplorasi", area: "diri", title: "Eksplorasi bebas", protected: true, status: "rencana", ifThen: "Jika pukul 14:00 tiba, maka saya menutup chat dan mengikuti rasa ingin tahu.", createdAt: Date.now() });
  await store.put("ideas", { id: uid(), text: "Bagaimana jika onboarding karyawan baru dibuat versi mandiri berbasis video?", kind: "pertanyaan", date: d, createdAt: Date.now() });
  toast("Contoh data ditambahkan");
}

// ================================================================
//  AKSI (event delegation)
// ================================================================
const ACT = {
  login: async () => {
    try { const r = await store.login(); if (!store.isAllowed(r.user)) { await store.logout(); $("#loginMsg").textContent = "Akun ini tidak diizinkan. Gunakan akun pemilik."; } }
    catch (e) { $("#loginMsg").textContent = "Gagal masuk: " + e.message; }
  },
  logout: async () => { if (confirm("Keluar dari akun?")) { await store.logout(); location.reload(); } },
  closeModal,
  shiftDate: (d) => { state.date = addDays(state.date, Number(d.n)); render(); },
  gotoDate: (d) => { state.date = d.date; state.view = "today"; location.hash = "today"; render(); },
  shiftWeek: (d) => { state.week = addDays(state.week, Number(d.n)); render(); },
  newBlock: (d) => newBlock(d),
  editBlock: (d) => { const b = store.get("blocks", d.id); if (b) blockEditor({ ...b }, false); },
  deleteBlock: async (d) => {
    const b = store.get("blocks", d.id); if (!b) return;
    if (b.protected && !confirm("Ini blok yang dilindungi. Lebih baik digeser ke waktu lain daripada dihapus. Tetap hapus?")) return;
    if (!b.protected && !confirm("Hapus blok ini?")) return;
    closeModal(); await store.remove("blocks", b.id); unsyncBlock(b); toast("Blok dihapus");
  },
  startFocus: (d) => startFocus(d.id),
  logBlock: (d) => { const b = store.get("blocks", d.id); if (b) logBlock(b); },
  phase: (d) => switchPhase(d.to),
  endFocus,
  cancelFocus: () => { if (confirm("Batalkan sesi fokus tanpa mencatat?")) { state.focus = null; saveFocus(); renderFocus(); } },
  togglePrio: async (d, el) => { const day = dayDoc(state.date); day.priorities[Number(d.i)].done = el.checked; await store.put("days", day); },
  planPrios: (d) => planPrios(d.date),
  checkin: () => checkin(state.date),
  shutdown: (d) => shutdown(d.date),
  review: (d) => review(d.week),
  planHabits: async (d) => { const n = await scheduleHabits(d.week); toast(n ? `${n} sesi kebiasaan dijadwalkan` : "Semua target kebiasaan minggu ini sudah terjadwal (atau belum ada tujuan)"); },
  editTask: (d) => editTask(d.id ? { ...store.get("tasks", d.id) } : null),
  delTask: async (d) => { if (confirm("Hapus tugas?")) { closeModal(); await store.remove("tasks", d.id); } },
  doneTask: async (d) => { const t = store.get("tasks", d.id); await store.put("tasks", { ...t, status: "selesai", doneAt: Date.now() }); toast("Selesai ✓"); },
  undoTask: async (d) => { const t = store.get("tasks", d.id); await store.put("tasks", { ...t, status: "aktif", doneAt: null }); },
  addPrio: async (d) => {
    const t = store.get("tasks", d.id); const day = dayDoc(today());
    if ((day.priorities || []).length >= 3) return toast("Sudah 3 prioritas hari ini. Fokus itu memilih.");
    day.priorities = [...(day.priorities || []), { text: t.title, area: t.area, taskId: t.id, done: false }];
    await store.put("days", day); toast("Ditambahkan ke prioritas hari ini");
  },
  editGoal: (d) => editGoal(d.id ? { ...store.get("goals", d.id) } : null),
  delGoal: async (d) => { if (confirm("Hapus tujuan? Riwayat blok tetap tersimpan.")) { closeModal(); await store.remove("goals", d.id); } },
  addIdea: (d) => openModal(d.kind === "pertanyaan" ? "Pertanyaan terbuka baru" : "Ide baru", `<input name="text" required placeholder="${d.kind === "pertanyaan" ? "Bagaimana jika…? Mengapa…?" : "Tulis idenya"}">`, async (fd) => { await store.put("ideas", { id: uid(), text: fd.text, kind: d.kind, date: today(), createdAt: Date.now() }); }),
  archiveIdea: async (d) => { const i = store.get("ideas", d.id); await store.put("ideas", { ...i, archived: true }); },
  delIdea: async (d) => { if (confirm("Hapus ide ini?")) await store.remove("ideas", d.id); },
  toTask: async (d) => { const i = store.get("ideas", d.id); await store.put("tasks", { id: uid(), title: i.text, area: "kantor", status: "inbox", createdAt: Date.now() }); toast("Masuk ke kotak masuk tugas"); },
  testScript: async () => { try { const r = await callScript("ping"); toast("Terhubung ✓ " + (r.calendar ? "Kalender: " + r.calendar : "")); } catch (e) { toast("Gagal: " + e.message, 5000); } },
  resyncWeek: async () => {
    const ws = weekStart(today()); const bl = blocksIn(ws, addDays(ws, 13));
    if (!S().calSync) return toast("Aktifkan dulu 'Sinkron blok ke Calendar' lalu Simpan");
    toast(`Menyinkronkan ${bl.length} blok…`); for (const b of bl) await syncBlock(b); toast("Sinkron selesai");
  },
  askNotif: async () => { if (!("Notification" in window)) return toast("Browser ini tidak mendukung notifikasi"); const p = await Notification.requestPermission(); toast(p === "granted" ? "Notifikasi aktif saat aplikasi terbuka" : "Izin notifikasi ditolak"); },
  exportJson, exportCsv, seedDemo,
  goStar: () => { closeSplash(); state.view = "star"; location.hash = "star"; render(); },
  editVision: (d) => editVision(d.id ? { ...store.get("visions", d.id) } : null),
  delVision: async (d) => { if (confirm("Hapus tujuan besar ini? Blok yang terkait tetap tersimpan.")) { closeModal(); await store.remove("visions", d.id); pushNorthStar(); } },
  makeStar: async (d) => { const v = store.get("visions", d.id); if (v && confirm(`Jadikan "${v.title}" Bintang Utara untuk 90 hari ke depan? Bintang Utara saat ini menjadi pendamping.`)) { await setVisionStatus({ ...v }, "utama"); toast("⭐ Bintang Utara baru"); } },
  activateVision: async (d) => { const v = store.get("visions", d.id); if (v) await setVisionStatus({ ...v }, "pendamping"); },
  reviewVision: (d) => { const v = store.get("visions", d.id); if (v) reviewVision(v, d.kind); },
  showSplash: () => showSplash(true),
  closeSplash,
  splashSet: () => { closeSplash(); state.view = "star"; location.hash = "star"; render(); editVision(null); },
  splashToggle: async (d) => { const ns = northStar(); const b = store.get("blocks", d.id); if (!ns || !b) return; await saveBlock({ ...b, visionId: b.visionId === ns.id ? null : ns.id }); showSplash(true); },
  splashBlock: () => { const ns = northStar(); closeSplash(); if (ns) newBlock({ date: today(), vision: ns.id }); },
  applyStory: (d) => { const st = STORIES.find((x) => x.id === d.id); if (!st) return; const ns = northStar(); newBlock({ date: today(), title: st.apply, dur: st.dur, mode: st.mode || "eksekusi", vision: ns && ns.field === st.field ? ns.id : undefined }); },
};

document.addEventListener("click", (e) => {
  const tab = e.target.closest("#tabs button");
  if (tab) { state.view = tab.dataset.view; location.hash = state.view; if (state.view === "today") state.date = today(); render(); return; }
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const fn = ACT[el.dataset.act]; if (!fn) return;
  if (el.tagName === "A" || el.type === "button" || el.tagName === "DIV") e.preventDefault();
  if (el.type === "checkbox") { fn(el.dataset, el, e); return; }
  fn(el.dataset, el, e);
});
document.addEventListener("submit", async (e) => {
  if (e.target.id === "capture" || e.target.id === "parkForm") {
    e.preventDefault();
    const inp = e.target.text; const text = inp.value.trim(); if (!text) return;
    const isQ = /^(\?|bagaimana jika|mengapa|kenapa)/i.test(text) || text.endsWith("?");
    if (isQ && e.target.id === "capture") await store.put("ideas", { id: uid(), text: text.replace(/^\?\s*/, ""), kind: "pertanyaan", date: today(), createdAt: Date.now() });
    else await store.put("tasks", { id: uid(), title: text, area: "kantor", status: "inbox", createdAt: Date.now() });
    inp.value = "";
    toast(isQ && e.target.id === "capture" ? "Disimpan ke bank pertanyaan" : "Masuk kotak masuk. Kembali fokus.");
  }
  if (e.target.id === "settingsForm") {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    await store.saveSettings({ ...fd, capacityPct: Number(fd.capacityPct), exploreMinWeek: Number(fd.exploreMinWeek), reminderMin: Number(fd.reminderMin), reviewDay: Number(fd.reviewDay), calSync: fd.calSync === "true", storyOn: fd.storyOn !== "false", scriptUrl: fd.scriptUrl.trim(), scriptSecret: fd.scriptSecret.trim() });
    toast("Pengaturan tersimpan");
  }
});
document.addEventListener("change", (e) => { if (e.target.id === "importFile" && e.target.files[0]) importJson(e.target.files[0]).catch((err) => toast("File tidak valid: " + err.message)); });
// Pintasan: "/" fokus ke tangkap cepat
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#splash").classList.contains("hidden")) { closeSplash(); return; }
  if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$("#modal").open) { e.preventDefault(); $("#capture input").focus(); }
});
window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (VIEWS[v] && v !== state.view) { state.view = v; render(); } });

// Render ulang saat data berubah (tidak saat modal terbuka, agar isian tidak hilang)
let pending = false;
store.onChange(() => {
  if ($("#modal").open) { pending = true; return; }
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest("#settingsForm")) return;
  render();
});
$("#modal").addEventListener("close", () => { if (pending) { pending = false; render(); } });
// Pergantian hari saat aplikasi terbuka semalaman
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { if (state.date === lastDay) state.date = today(); lastDay = today(); render(); } else if (state.view === "today" && !$("#modal").open) render(); }, 60000);

// ================================================================
//  START
// ================================================================
async function start() {
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (store.mode === "lokal") {
    await store.init();
    $("#modeBadge").textContent = "Mode lokal";
    $("#modeBadge").title = "Data tersimpan di browser ini saja. Isi config.js untuk sinkron Firebase.";
    $("#app").classList.remove("hidden");
    render();
    showSplash();
    return;
  }
  try { await store.boot(); }
  catch (e) { $("#login").classList.remove("hidden"); $("#loginMsg").textContent = "Gagal memuat Firebase: " + e.message; return; }
  store.watchAuth(async (user) => {
    if (!user) { $("#app").classList.add("hidden"); $("#login").classList.remove("hidden"); return; }
    if (!store.isAllowed(user)) { await store.logout(); $("#loginMsg").textContent = "Akun ini tidak diizinkan."; return; }
    $("#login").classList.add("hidden");
    $("#modeBadge").textContent = user.email;
    await store.init(user);
    $("#app").classList.remove("hidden");
    render();
    showSplash();
  });
}
start();
