// ================================================================
//  Lapisan data: Firestore (jika dikonfigurasi) atau localStorage.
// ================================================================
const FB = "https://www.gstatic.com/firebasejs/13.5.1/";
export const COLLECTIONS = ["tasks", "blocks", "days", "goals", "ideas", "reviews", "visions"];
// Koleksi bertanggal hanya dimuat N hari ke belakang agar hemat kuota baca.
const DATED = { blocks: "date", days: "date", reviews: "date" };
const HISTORY_DAYS = 120;

function cutoffDate() {
  const d = new Date();
  d.setDate(d.getDate() - HISTORY_DAYS);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

class BaseStore {
  constructor() {
    this.data = Object.fromEntries(COLLECTIONS.map((c) => [c, new Map()]));
    this.settings = {};
    this.listeners = new Set();
  }
  onChange(fn) { this.listeners.add(fn); }
  emit() { this.listeners.forEach((fn) => fn()); }
  list(col) { return [...this.data[col].values()]; }
  get(col, id) { return this.data[col].get(id); }
}

// ---------------- Mode lokal (tanpa Firebase) ----------------
class LocalStore extends BaseStore {
  constructor() {
    super();
    this.mode = "lokal";
    this.key = "blokwaktu:v1";
  }
  async init() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) || "{}");
      for (const c of COLLECTIONS) for (const o of raw[c] || []) this.data[c].set(o.id, o);
      this.settings = raw.settings || {};
    } catch (e) { console.warn("Data lokal rusak, mulai kosong", e); }
  }
  persist() {
    const out = { settings: this.settings };
    for (const c of COLLECTIONS) out[c] = this.list(c);
    localStorage.setItem(this.key, JSON.stringify(out));
  }
  async put(col, obj) {
    obj.updatedAt = Date.now();
    this.data[col].set(obj.id, obj);
    this.persist(); this.emit();
    return obj;
  }
  async remove(col, id) { this.data[col].delete(id); this.persist(); this.emit(); }
  async saveSettings(s) { this.settings = { ...this.settings, ...s }; this.persist(); this.emit(); }
}

// ---------------- Mode Firebase ----------------
class FirebaseStore extends BaseStore {
  constructor(config, ownerEmail) {
    super();
    this.mode = "firebase";
    this.config = config;
    this.ownerEmail = (ownerEmail || "").toLowerCase();
    this.unsubs = [];
  }
  async boot() {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(FB + "firebase-app.js"),
      import(FB + "firebase-auth.js"),
      import(FB + "firebase-firestore.js"),
    ]);
    this.fs = fsMod; this.authMod = authMod;
    const app = appMod.initializeApp(this.config);
    this.auth = authMod.getAuth(app);
    try {
      this.db = fsMod.initializeFirestore(app, {
        localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
      });
    } catch (e) {
      console.warn("Cache offline tidak tersedia, pakai mode online", e);
      this.db = fsMod.getFirestore(app);
    }
  }
  // Memanggil cb(user|null) setiap status login berubah
  watchAuth(cb) { this.authMod.onAuthStateChanged(this.auth, cb); }
  async login() {
    const provider = new this.authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return this.authMod.signInWithPopup(this.auth, provider);
  }
  async logout() { this.stop(); return this.authMod.signOut(this.auth); }
  isAllowed(user) {
    return !this.ownerEmail || (user.email || "").toLowerCase() === this.ownerEmail;
  }
  stop() { this.unsubs.forEach((u) => u()); this.unsubs = []; }

  async init(user) {
    const { doc, collection, query, where, onSnapshot, getDoc } = this.fs;
    this.uid = user.uid;
    const userRef = doc(this.db, "users", this.uid);
    const snap = await getDoc(userRef).catch(() => null);
    this.settings = (snap && snap.exists() && snap.data().settings) || {};
    this.unsubs.push(onSnapshot(userRef, (s) => {
      if (s.exists()) { this.settings = s.data().settings || {}; this.emit(); }
    }));
    const firstLoads = COLLECTIONS.map((col) => new Promise((resolve) => {
      let q = collection(this.db, "users", this.uid, col);
      if (DATED[col]) q = query(q, where(DATED[col], ">=", cutoffDate()));
      let first = true;
      const un = onSnapshot(q, (qs) => {
        qs.docChanges().forEach((ch) => {
          if (ch.type === "removed") this.data[col].delete(ch.doc.id);
          else this.data[col].set(ch.doc.id, { ...ch.doc.data(), id: ch.doc.id });
        });
        if (first) { first = false; resolve(); } else this.emit();
      }, (err) => { console.error("Gagal memuat", col, err); resolve(); });
      this.unsubs.push(un);
    }));
    await Promise.all(firstLoads);
  }
  async put(col, obj) {
    const { doc, setDoc } = this.fs;
    obj.updatedAt = Date.now();
    this.data[col].set(obj.id, obj); this.emit();
    const clean = JSON.parse(JSON.stringify(obj)); // buang undefined
    await setDoc(doc(this.db, "users", this.uid, col, obj.id), clean);
    return obj;
  }
  async remove(col, id) {
    const { doc, deleteDoc } = this.fs;
    this.data[col].delete(id); this.emit();
    await deleteDoc(doc(this.db, "users", this.uid, col, id));
  }
  async saveSettings(s) {
    const { doc, setDoc } = this.fs;
    this.settings = { ...this.settings, ...s }; this.emit();
    await setDoc(doc(this.db, "users", this.uid), { settings: JSON.parse(JSON.stringify(this.settings)) }, { merge: true });
  }
}

export function createStore(config, ownerEmail) {
  if (config && config.apiKey && config.projectId) return new FirebaseStore(config, ownerEmail);
  return new LocalStore();
}
