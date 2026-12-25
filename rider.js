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

const BDR_LOGO_URL = "https://iili.io/Ba5d7jvT.png";

const DEFAULT_PLATFORM_SETTINGS = {
  deliveryFee: 20,
  lateNightFee: 15,
  platformFee: 0,
  minGroceryOrder: 99,
  restaurantAdvancePct: 25,
  upiId: ""
};

const BDR = {
  logoUrl: BDR_LOGO_URL,
  rider: null,
  orders: [],
  settings: { ...DEFAULT_PLATFORM_SETTINGS },
  lang: localStorage.getItem("bdr_lang") || "en",
  unsubRider: null,
  unsubOrders: null,
  unsubSettings: null,
  deferredPrompt: null,
  isStandalone: false,

  loadCache() {
    try {
      const r = localStorage.getItem("bdr_rider");
      const o = localStorage.getItem("bdr_orders");
      const s = localStorage.getItem("bdr_settings");
      if (r) this.rider = JSON.parse(r);
      if (o) this.orders = JSON.parse(o);
      if (s) this.settings = { ...DEFAULT_PLATFORM_SETTINGS, ...JSON.parse(s) };
    } catch (e) {}
  },

  saveCache() {
    try {
      if (this.rider) localStorage.setItem("bdr_rider", JSON.stringify(this.rider));
      localStorage.setItem("bdr_orders", JSON.stringify(this.orders));
      localStorage.setItem("bdr_settings", JSON.stringify(this.settings));
    } catch (e) {}
  },

  clearCache() {
    try {
      localStorage.removeItem("bdr_rider");
      localStorage.removeItem("bdr_orders");
    } catch (e) {}
    this.rider = null;
    this.orders = [];
  },

  t(en, hi) {
    return this.lang === "hi" ? hi : en;
  },

  toggleLang() {
    this.lang = this.lang === "en" ? "hi" : "en";
    try { localStorage.setItem("bdr_lang", this.lang); } catch (e) {}
    this.stopSpeak();
    if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
    this.updateInstallModalText();
  },

  // Dynamic Admin Settings Helpers
  getBaseFee() {
    const val = Number(this.settings.deliveryFee);
    return Number.isFinite(val) && val >= 0 ? val : 20;
  },

  getLateNightBonus() {
    const val = Number(this.settings.lateNightFee);
    return Number.isFinite(val) && val >= 0 ? val : 15;
  },

  toMillis(val) {
    if (!val) return 0;
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val.seconds === "number") return val.seconds * 1000;
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  },

  getOrderTimeMs(order, preferDelivered = false) {
    if (!order) return 0;
    if (preferDelivered) {
      const d = this.toMillis(order.deliveredAt) || this.toMillis(order.finalizedAt);
      if (d) return d;
    }
    return this.toMillis(order.ts) || this.toMillis(order.createdAt) || 0;
  },

  isLateNight(ts) {
    const ms = this.toMillis(ts) || Date.now();
    const hr = new Date(ms).getHours();
    return hr >= 22 || hr < 6;
  },

  getOrderPayoutBreakdown(order) {
    if (order && typeof order.riderPayout === "number" && Number.isFinite(order.riderPayout)) {
      const base = typeof order.riderBaseFee === "number" ? order.riderBaseFee : this.getBaseFee();
      const bonus = typeof order.riderLateBonus === "number"
        ? order.riderLateBonus
        : Math.max(0, order.riderPayout - base);
      return {
        base,
        bonus,
        total: order.riderPayout,
        isLate: bonus > 0
      };
    }
    const base = this.getBaseFee();
    const orderMs = this.getOrderTimeMs(order, false) || Date.now();
    const late = this.isLateNight(orderMs);
    const bonus = late ? this.getLateNightBonus() : 0;
    return {
      base,
      bonus,
      total: base + bonus,
      isLate: late && bonus > 0
    };
  },

  getPaymentInfo(order) {
    const totalBill = Number(order && order.total ? order.total : 0);
    const advancePaid = Number(order && order.advanceDue ? order.advanceDue : 0);
    const planText = String((order && order.paymentPlan) || "").trim();

    let codToCollect = totalBill;
    if (order && typeof order.codRemaining === "number" && Number.isFinite(order.codRemaining)) {
      codToCollect = Math.max(0, order.codRemaining);
    } else if (/full\s*payment|paid\s*online|prepaid/i.test(planText)) {
      codToCollect = 0;
    }

    let mode = "cod";
    if (codToCollect <= 0) {
      mode = "paid";
    } else if (advancePaid > 0) {
      mode = "partial";
    }

    return {
      mode,
      codToCollect,
      advancePaid,
      totalBill,
      planText: planText || (mode === "paid" ? "Full Payment Online" : "COD / UPI on Delivery")
    };
  },

  isToday(ms) {
    if (!ms) return false;
    const d = new Date(ms);
    const now = new Date();
    return (
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear()
    );
  },

  cleanPhone(phone) {
    return String(phone || "").replace(/[^0-9+]/g, "");
  },

  async signInGoogle() {
    const provider = new firebase.auth.GoogleAuthProvider();
    return auth.signInWithPopup(provider);
  },

  async logout() {
    this.stopSpeak();
    if (this.unsubRider) { try { this.unsubRider(); } catch (e) {} }
    if (this.unsubOrders) { try { this.unsubOrders(); } catch (e) {} }
    if (this.unsubSettings) { try { this.unsubSettings(); } catch (e) {} }
    this.clearCache();
    await auth.signOut();
    window.location.href = "index.html";
  },

  async toggleOnline(state) {
    if (!this.rider || !this.rider.uid) return;
    const prev = Boolean(this.rider.isOnline);
    const next = Boolean(state);
    this.rider.isOnline = next;
    this.saveCache();
    if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
    try {
      await db.collection("riders").doc(this.rider.uid).update({ isOnline: next });
    } catch (e) {
      this.rider.isOnline = prev;
      this.saveCache();
      if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
      alert(this.t("Failed to update duty status. Check internet.", "ड्यूटी स्टेटस अपडेट नहीं हो पाया। इंटरनेट चेक करें।"));
    }
  },

  // PWA Install Support
  setupPWA() {
    this.isStandalone = Boolean(
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      this.deferredPrompt = e;
      this.refreshInstallBtn();
    });

    window.addEventListener("appinstalled", () => {
      this.deferredPrompt = null;
      this.isStandalone = true;
      this.refreshInstallBtn();
      this.closeInstallModal();
    });

    this.injectInstallModal();
    this.refreshInstallBtn();
  },

  refreshInstallBtn() {
    const btn = document.getElementById("installBtn");
    if (!btn) return;
    if (this.isStandalone) {
      btn.style.display = "none";
    } else {
      btn.style.display = "inline-flex";
    }
  },

  async installApp() {
    if (this.deferredPrompt) {
      try {
        this.deferredPrompt.prompt();
        const choice = await this.deferredPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          this.deferredPrompt = null;
        }
        return;
      } catch (e) {}
    }
    this.openInstallModal();
  },

  injectInstallModal() {
    if (document.getElementById("installModal")) return;
    const div = document.createElement("div");
    div.id = "installModal";
    div.className = "modal-overlay";
    div.onclick = () => this.closeInstallModal();
    div.innerHTML = `
      <div class="modal-inner" style="padding:18px;max-width:360px;" onclick="event.stopPropagation()">
        <button class="modal-close" onclick="BDR.closeInstallModal()" aria-label="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
          <img src="${BDR_LOGO_URL}" alt="BG Delivery Logo" style="width:48px;height:48px;border-radius:12px;object-fit:cover;border:1px solid #E2E8F0;" />
          <div>
            <div id="instModTitle" style="font-size:15.5px;font-weight:800;color:#0F172A;">Install BG Delivery App</div>
            <div id="instModSub" style="font-size:12px;color:#64748B;">Add directly to your phone home screen</div>
          </div>
        </div>
        <div id="instModBody" style="font-size:13px;color:#334155;line-height:1.55;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;padding:12px;"></div>
        <button onclick="BDR.closeInstallModal()" id="instModBtn" style="margin-top:12px;width:100%;background:#1E3A8A;color:#FFFFFF;border:none;border-radius:10px;padding:11px;font-size:13.5px;font-weight:700;cursor:pointer;">Got It</button>
      </div>
    `;
    document.body.appendChild(div);
    this.updateInstallModalText();
  },

  updateInstallModalText() {
    const title = document.getElementById("instModTitle");
    const sub = document.getElementById("instModSub");
    const body = document.getElementById("instModBody");
    const btn = document.getElementById("instModBtn");
    if (!title || !body) return;
    title.textContent = this.t("Install BG Delivery App", "BG Delivery ऐप इंस्टॉल करें");
    sub.textContent = this.t("Fast access directly from your home screen", "सीधे अपने फोन के होम स्क्रीन पर जोड़ें");
    body.innerHTML = this.t(
      "<strong>Android (Chrome):</strong> Tap the <strong>3 dots</strong> menu at the top right, then tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.<br/><br/><strong>iPhone (Safari):</strong> Tap the <strong>Share</strong> icon below, then tap <strong>Add to Home Screen</strong>.",
      "<strong>Android (Chrome):</strong> ऊपर दाईं तरफ <strong>3 डॉट्स</strong> मेनू पर क्लिक करें, फिर <strong>Install app</strong> या <strong>Add to Home screen</strong> चुनें।<br/><br/><strong>iPhone (Safari):</strong> नीचे <strong>Share</strong> आइकन पर क्लिक करें, फिर <strong>Add to Home Screen</strong> चुनें।"
    );
    btn.textContent = this.t("Got It", "समझ गया");
  },

  openInstallModal() {
    this.updateInstallModalText();
    const m = document.getElementById("installModal");
    if (m) m.classList.add("open");
  },

  closeInstallModal() {
    const m = document.getElementById("installModal");
    if (m) m.classList.remove("open");
  },

  // Text-to-Speech Helper
  speak(text, langCode = "hi-IN", onEndCallback) {
    if (!("speechSynthesis" in window)) {
      alert(this.t("Voice playback is not supported on this browser.", "इस ब्राउज़र में वॉइस सपोर्ट उपलब्ध नहीं है।"));
      if (typeof onEndCallback === "function") onEndCallback();
      return false;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = langCode;
      utter.rate = 0.94;
      utter.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices() || [];
      const prefix = langCode.split("-")[0].toLowerCase();
      const match = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));
      if (match) utter.voice = match;

      utter.onend = () => { if (typeof onEndCallback === "function") onEndCallback(); };
      utter.onerror = () => { if (typeof onEndCallback === "function") onEndCallback(); };

      window.speechSynthesis.speak(utter);
      return true;
    } catch (e) {
      if (typeof onEndCallback === "function") onEndCallback();
      return false;
    }
  },

  stopSpeak() {
    try {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    } catch (e) {}
  },

  init(options = {}) {
    this.loadCache();
    this.setupPWA();
    if (typeof window.onBdrUpdate === "function") {
      window.onBdrUpdate();
    }

    // Live Admin Panel Settings Listener (deliveryFee, lateNightFee, etc.)
    if (this.unsubSettings) { try { this.unsubSettings(); } catch (e) {} }
    this.unsubSettings = db.collection("settings").doc("platformConfig").onSnapshot((doc) => {
      if (doc.exists) {
        this.settings = { ...DEFAULT_PLATFORM_SETTINGS, ...doc.data() };
        this.saveCache();
        if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
      }
    }, () => {});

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

      if (this.unsubRider) { try { this.unsubRider(); } catch (e) {} }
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
          try { localStorage.removeItem("bdr_rider"); } catch (e) {}
          if (!isLoginPage) {
            window.location.href = "index.html";
            return;
          }
        }
        if (typeof window.onAuthReady === "function") window.onAuthReady(user);
        if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
      }, () => {});

      if (!isLoginPage) {
        if (this.unsubOrders) { try { this.unsubOrders(); } catch (e) {} }
        this.unsubOrders = db.collection("orders").onSnapshot((snap) => {
          const list = [];
          snap.forEach((d) => {
            list.push({ id: d.id, ...d.data() });
          });
          list.sort((a, b) => this.getOrderTimeMs(b, false) - this.getOrderTimeMs(a, false));
          this.orders = list;
          this.saveCache();
          if (typeof window.onBdrUpdate === "function") window.onBdrUpdate();
        }, () => {});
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
