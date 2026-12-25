// ================================================================
//  KONFIGURASI — satu-satunya file yang WAJIB Anda ubah.
// ================================================================
// 1) Tempel konfigurasi dari Firebase Console:
//    Project settings > General > Your apps > (ikon </>) > SDK setup and configuration > Config
//    Jika dibiarkan kosong, aplikasi berjalan dalam "Mode lokal" (data hanya di browser ini).
export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// 2) Email Google Anda. Hanya akun ini yang boleh masuk (aplikasi individu).
//    Samakan dengan email di firestore.rules.
export const OWNER_EMAIL = "";
