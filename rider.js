const firebaseConfig = {
  apiKey: "AIzaSyDJpAJnpDwmgoTKFQfPcM-_viLC_2PsIBs",
  authDomain: "baharagora-market.firebaseapp.com",
  projectId: "baharagora-market",
  storageBucket: "baharagora-market.firebasestorage.app",
  messagingSenderId: "880763988361",
  appId: "1:880763988361:web:987f88ff6ee4acba955958",
  measurementId: "G-7J2D6YGGJY"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const auth = firebase.auth();
const db = firebase.firestore();

const BDR = {
  rider: null,
  orders: [],
  lang: localStorage.getItem("bdr_lang") || "en",
  unsubRider: null,
  unsubOrders: null,

  loadCache() {
    try {
      const r = localStorage.getItem("bdr_rider");
      const o = localStorage.getItem("bdr_orders");
      if (r) this.rider = JSON.parse(r);
      if (o) this.orders = JSON.parse(o);
    } catch (e) {}
  },

  saveCache() {
    try {
      if (this.rider) localStorage.setItem("bdr_rider", JSON.stringify(this.rider));
      localStorage.setItem("bdr_orders", JSON.stringify(this.orders));
    } catch (e) {}
  },

  clearCache() {
    localStorage.removeItem("bdr_rider");
    localStorage.removeItem("bdr_orders");
    this.rider = null;
    this.orders = [];
  },

  t(en, hi) {
    return this.lang === "hi" ? hi : en;
  },

  toggleLang() {
    this.lang = this.lang === "en" ? "hi" : "en";
    localStorage.setItem("bdr_lang", this.lang);
    if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
  },

  async signInGoogle() {
    const provider = new firebase.auth.GoogleAuthProvider();
    return auth.signInWithPopup(provider);
  },

  async logout() {
    if (this.unsubRider) this.unsubRider();
    if (this.unsubOrders) this.unsubOrders();
    this.clearCache();
    await auth.signOut();
    window.location.href = "index.html";
  },

  async toggleOnline(state) {
    if (!this.rider || !this.rider.uid) return;
    this.rider.isOnline = Boolean(state);
    this.saveCache();
    if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
    await db.collection("riders").doc(this.rider.uid).update({
      isOnline: Boolean(state)
    });
  },

  init(options = {}) {
    this.loadCache();
    if (typeof window.onBdrUpdate === "function") {
      window.onBdrUpdate();
    }

    auth.onAuthStateChanged((user) => {
      const isLoginPage = Boolean(options.isLoginPage);
      if (!user) {
        this.clearCache();
        if (!isLoginPage) {
          window.location.href = "index.html";
        } else if (typeof window.onAuthReady === "function") {
          window.onAuthReady(null);
        }
        return;
      }

      if (this.unsubRider) this.unsubRider();
      this.unsubRider = db.collection("riders").doc(user.uid).onSnapshot((doc) => {
        if (doc.exists) {
          this.rider = { uid: user.uid, ...doc.data() };
          this.saveCache();
          if (isLoginPage && this.rider.kycDone) {
            window.location.href = "home.html";
            return;
          }
          if (!isLoginPage && !this.rider.kycDone) {
            window.location.href = "index.html";
            return;
          }
        } else {
          this.rider = null;
          localStorage.removeItem("bdr_rider");
          if (!isLoginPage) {
            window.location.href = "index.html";
            return;
          }
        }
        if (typeof window.onAuthReady === "function") window.onAuthReady(user);
        if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
      });

      if (!isLoginPage) {
        if (this.unsubOrders) this.unsubOrders();
        this.unsubOrders = db.collection("orders").onSnapshot((snap) => {
          const list = [];
          snap.forEach((d) => {
            list.push({ id: d.id, ...d.data() });
          });
          list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
          this.orders = list;
          this.saveCache();
          if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
        });
      }
    });
  },

  openLogoModal() {
    const m = document.getElementById("logoModal");
    if (m) m.classList.add("open");
  },

  closeLogoModal() {
    const m = document.getElementById("logoModal");
    if (m) m.classList.remove("open");
  }
};
