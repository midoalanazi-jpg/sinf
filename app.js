/* =====================================================================
   نظام الجرد والمبيعات والمصروفات — محمصة قهوة مختصة
   ملف المنطق البرمجي (app.js) — يعمل محلياً عبر المتصفح و localStorage
   ===================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "roastery_app_v1";
  const THEME_KEY = "roastery_theme";
  const CURRENCY = "ر.س";

  // إعدادات المزامنة السحابية المباشرة عبر Supabase
  const SUPABASE_URL = "https://aqninvzjceinlgkonhfp.supabase.co";
  const SUPABASE_KEY = "sb_publishable_kNXEbH9DNVSbsYetqKwmdg_SQYKwQoN";
  const CLOUD_ROW_ID = "sinf_main";
  const CLOUD_TABLE_ENDPOINT = `${SUPABASE_URL}/rest/v1/roastery_state`;
  const PUSH_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/send-push`;
  const VAPID_PUBLIC_KEY = "BEdxLgcAwQ71dlMlfsCZDbD7XUbpKzh0kN9Tylm3p2m8JGunY2I4CtvJmS6TD88qKWq9kyIhuklRomJ3bxnhJeE";
  const ACTIVE_USER_KEY = "sinf_active_user";

  const TEAM_USERS = ["أبو أنس", "أبو فهد", "عبدالكريم", "معاذ"];
  let activeUser = "";
  let swRegistration = null;

  function getActiveUser() {
    if (activeUser) return activeUser;
    try {
      const saved = sessionStorage.getItem(ACTIVE_USER_KEY) || "";
      if (TEAM_USERS.includes(saved)) {
        activeUser = saved;
        return saved;
      }
    } catch {
      // تجاهل أخطاء التخزين
    }
    return "";
  }

  function updateActiveUserUI() {
    const label = document.getElementById("active-user-label");
    const u = getActiveUser();
    if (label) label.textContent = u || "اختر المستخدم";
  }

  function selectActiveUser(name) {
    if (!TEAM_USERS.includes(name)) return;
    activeUser = name;
    dashboardUnlocked = false;
    try {
      sessionStorage.setItem(ACTIVE_USER_KEY, name);
    } catch {
      // تجاهل
    }
    const overlay = document.getElementById("user-gate-overlay");
    if (overlay) overlay.classList.add("is-hidden");
    updateActiveUserUI();
    showToast(`أهلاً ${name}`);
  }

  function openUserGate() {
    const overlay = document.getElementById("user-gate-overlay");
    if (overlay) overlay.classList.remove("is-hidden");
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function isIosDevice() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  }

  function isStandalonePwa() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  async function initServiceWorker() {
    if (!("serviceWorker" in navigator)) return null;
    try {
      swRegistration = await navigator.serviceWorker.register("./sw.js");
      await syncPushButtonUI();
      return swRegistration;
    } catch {
      return null;
    }
  }

  async function syncPushButtonUI() {
    const btn = document.getElementById("btn-push-toggle");
    if (!btn) return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      btn.title = "الإشعارات غير مدعومة في هذا المتصفح";
      btn.classList.remove("is-enabled");
      return;
    }
    try {
      const reg = swRegistration || (await navigator.serviceWorker.getRegistration("./sw.js"));
      if (!reg) {
        btn.title = "تفعيل إشعارات الجوال";
        btn.classList.remove("is-enabled");
        return;
      }
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === "granted") {
        btn.classList.add("is-enabled");
        btn.title = "إشعارات الجوال مفعّلة — اضغط للإيقاف";
      } else {
        btn.classList.remove("is-enabled");
        btn.title = "تفعيل إشعارات الجوال";
      }
    } catch {
      btn.classList.remove("is-enabled");
    }
  }

  async function togglePushNotifications() {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      if (isIosDevice() && !isStandalonePwa()) {
        return showToast("على الآيفون: اضغط مشاركة ← إضافة إلى الشاشة الرئيسية ثم افتحه وفعّل الإشعارات");
      }
      return showToast("هذا المتصفح لا يدعم إشعارات الويب");
    }

    if (isIosDevice() && !isStandalonePwa()) {
      return showToast("على الآيفون: أضف الموقع للشاشة الرئيسية أولاً (مشاركة ← إضافة إلى الشاشة الرئيسية)");
    }

    const reg = swRegistration || (await initServiceWorker());
    if (!reg) return showToast("تعذّر تفعيل خدمة الإشعارات");

    try {
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await fetch(PUSH_FUNCTION_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unsubscribe", endpoint: existing.endpoint })
        }).catch(() => {});
        await existing.unsubscribe();
        await syncPushButtonUI();
        return showToast("تم إيقاف إشعارات الجوال لهذا الجهاز");
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        return showToast("لم يتم السماح بالإشعارات — فعّلها من إعدادات المتصفح");
      }

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });

      const res = await fetch(PUSH_FUNCTION_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "subscribe",
          subscription: subscription.toJSON(),
          userName: getActiveUser() || null
        })
      });

      if (!res.ok) {
        throw new Error("Edge function unavailable");
      }

      await syncPushButtonUI();
      showToast("تم تفعيل إشعارات الجوال بنجاح ✅");
    } catch {
      await syncPushButtonUI();
      showToast("تم منح الإذن — تأكد من نشر دالة send-push في Supabase لإكمال الربط");
    }
  }

  function sendPushNotification(title, body, tag = "sinf-update") {
    const actor = getActiveUser() || "مستخدم غير محدد";
    const fullBody = `${actor}: ${body}`;
    fetch(PUSH_FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "notify",
        title: title || "محمصة صنف",
        body: fullBody,
        tag,
        url: "./"
      })
    }).catch(() => {
      // إرسال صامت في الخلفية بدون التأثير على عمل التطبيق
    });
  }

  let lastCloudUpdatedAt = null;
  let isCloudSaving = false;
  let pendingCloudSave = false;
  let isCloudSyncing = false;

  // ألوان طرق الدفع للرسم البياني والشارات
  const PAYMENT_METHODS = ["شبكة", "كاش", "آجل", "تحويل"];
  const PAYMENT_COLORS = {
    "شبكة": "#8c4a22",
    "كاش": "#256b49",
    "آجل": "#b4690e",
    "تحويل": "#2b5b84"
  };

  // الحالة العامة للتطبيق
  let state = loadState();
  let selectedDashboardMonth = state.activeMonth;

  const ARABIC_MONTH_NAMES = [
    "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
    "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"
  ];

  // -------------------------------------------------------------------
  // 1) دوال مساعدة للتاريخ والأرقام والتنسيق
  // -------------------------------------------------------------------
  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDaysISO(isoDate, delta) {
    const d = new Date(isoDate + "T00:00:00");
    d.setDate(d.getDate() + delta);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function fmtMoney(n) {
    const val = Number(n) || 0;
    return `${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${CURRENCY}`;
  }

  function fmtNum(n) {
    const val = Number(n) || 0;
    return Number(val.toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 });
  }

  function genId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // إظهار إشعار بسيط مؤقت
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // إظهار أو إخفاء رسالة خطأ داخل نموذج
  function setError(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.hidden = false;
      el.textContent = msg;
    }
  }

  // -------------------------------------------------------------------
  // 2) البيانات الابتدائية التجريبية والتخزين عبر localStorage
  // -------------------------------------------------------------------
  function createSeedData() {
    const today = todayISO();
    const yesterday = addDaysISO(today, -1);

    const items = [
      {
        id: "itm_eth_roasted",
        name: "إثيوبيا يورقاتشيف",
        category: "قهوة محمصة",
        unit: "كيلو",
        stock: 12,
        minStock: 4,
        avgCost: 78,
        salePrice: 135
      },
      {
        id: "itm_col_roasted",
        name: "كولومبيا ويلا",
        category: "قهوة محمصة",
        unit: "نص",
        stock: 3,
        minStock: 5,
        avgCost: 36,
        salePrice: 65
      },
      {
        id: "itm_bra_green",
        name: "برازيل سيرادو",
        category: "قهوة محمصة",
        unit: "ربع",
        stock: 18,
        minStock: 6,
        avgCost: 20,
        salePrice: 38
      }
    ];

    const sales = [
      {
        id: "sal_seed_1",
        date: today,
        itemId: "itm_eth_roasted",
        itemName: "إثيوبيا يورقاتشيف محمصة",
        unit: "كجم",
        qty: 2,
        unitPrice: 135,
        total: 270,
        unitCostAtSale: 78,
        paymentMethod: "شبكة",
        customerName: "",
        paidAmount: 270,
        beforeStock: 14.5,
        afterStock: 12.5
      },
      {
        id: "sal_seed_2",
        date: today,
        itemId: "itm_drip_box",
        itemName: "أظرف قهوة مقطرة (علبة)",
        unit: "علبة",
        qty: 4,
        unitPrice: 45,
        total: 180,
        unitCostAtSale: 22,
        paymentMethod: "كاش",
        customerName: "",
        paidAmount: 180,
        beforeStock: 22,
        afterStock: 18
      },
      {
        id: "sal_seed_3",
        date: yesterday,
        itemId: "itm_col_roasted",
        itemName: "كولومبيا ويلا محمصة",
        unit: "كجم",
        qty: 3,
        unitPrice: 120,
        total: 360,
        unitCostAtSale: 68,
        paymentMethod: "آجل",
        customerName: "مقهى رشفة",
        paidAmount: 100,
        beforeStock: 6,
        afterStock: 3
      }
    ];

    const expenses = [
      {
        id: "exp_seed_1",
        date: today,
        category: "مواد تغليف",
        description: "أكياس صمام 250 جم (دفعة تجريبية)",
        amount: 140,
        paymentMethod: "شبكة"
      },
      {
        id: "exp_seed_2",
        date: yesterday,
        category: "فواتير",
        description: "فاتورة كهرباء المحمصة",
        amount: 210,
        paymentMethod: "كاش"
      }
    ];

    const movements = [
      {
        id: "mov_seed_1",
        date: yesterday,
        itemId: "itm_eth_roasted",
        itemName: "إثيوبيا يورقاتشيف محمصة",
        unit: "كجم",
        type: "إضافة",
        qty: 14.5,
        beforeStock: 0,
        afterStock: 14.5,
        totalCost: 1131,
        newAvgCost: 78,
        note: "رصيد افتتاحي تجريبي"
      },
      {
        id: "mov_seed_2",
        date: yesterday,
        itemId: "itm_col_roasted",
        itemName: "كولومبيا ويلا محمصة",
        unit: "كجم",
        type: "بيع",
        qty: 3,
        beforeStock: 6,
        afterStock: 3,
        note: "بيع آجل — مقهى رشفة",
        saleId: "sal_seed_3"
      },
      {
        id: "mov_seed_3",
        date: today,
        itemId: "itm_eth_roasted",
        itemName: "إثيوبيا يورقاتشيف محمصة",
        unit: "كجم",
        type: "بيع",
        qty: 2,
        beforeStock: 14.5,
        afterStock: 12.5,
        note: "بيع — شبكة",
        saleId: "sal_seed_1"
      },
      {
        id: "mov_seed_4",
        date: today,
        itemId: "itm_drip_box",
        itemName: "أظرف قهوة مقطرة (علبة)",
        unit: "علبة",
        type: "بيع",
        qty: 4,
        beforeStock: 22,
        afterStock: 18,
        note: "بيع — كاش",
        saleId: "sal_seed_2"
      }
    ];

    const dailyLogs = [
      {
        id: "day_seed_1",
        date: today,
        cash: 0,
        network: 210,
        transfer: 850,
        credit: 320,
        creditPaid: false,
        expCash: 0,
        expNetwork: 450,
        expCashNote: "",
        expNetworkNote: "أكياس تغليف"
      },
      {
        id: "day_seed_2",
        date: yesterday,
        cash: 600,
        network: 0,
        transfer: 0,
        credit: 150,
        creditPaid: true,
        expCash: 0,
        expNetwork: 0,
        expCashNote: "",
        expNetworkNote: ""
      }
    ];

    const cashboxManual = [];
    const activeMonth = today.slice(0, 7);
    const monthArchives = {};

    return { items, sales, expenses, movements, dailyLogs, cashboxManual, shelfHistory: [], activeMonth, monthArchives, carriedBankByMonth: {}, openingBankByMonth: {}, carriedCredits: [] };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          Array.isArray(parsed.items) &&
          Array.isArray(parsed.sales) &&
          Array.isArray(parsed.expenses) &&
          Array.isArray(parsed.movements)
        ) {
          if (!Array.isArray(parsed.dailyLogs)) {
            parsed.dailyLogs = createSeedData().dailyLogs;
          }
          if (!Array.isArray(parsed.cashboxManual)) {
            parsed.cashboxManual = [];
          }
          if (!Array.isArray(parsed.shelfHistory)) {
            parsed.shelfHistory = [];
          }
          if (!parsed.activeMonth || typeof parsed.activeMonth !== "string") {
            parsed.activeMonth = todayISO().slice(0, 7);
          }
          if (!parsed.monthArchives || typeof parsed.monthArchives !== "object") {
            parsed.monthArchives = {};
          }
          if (!parsed.carriedBankByMonth || typeof parsed.carriedBankByMonth !== "object") {
            parsed.carriedBankByMonth = {};
          }
          if (!parsed.openingBankByMonth || typeof parsed.openingBankByMonth !== "object") {
            parsed.openingBankByMonth = {};
          }
          if (!Array.isArray(parsed.carriedCredits)) {
            parsed.carriedCredits = [];
          }
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          return parsed;
        }
      }
    } catch (e) {
      console.warn("تعذر قراءة البيانات المحفوظة، سيتم استخدام بيانات تجريبية.", e);
    }
    const seed = createSeedData();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }

  function setSyncBadge(status, text) {
    const badge = document.getElementById("sync-status");
    const label = document.getElementById("sync-label");
    if (!badge || !label) return;
    badge.className = `sync-badge is-${status}`;
    label.textContent = text;
  }

  function normalizeStateObject(obj) {
    if (!obj || typeof obj !== "object") return null;
    if (!Array.isArray(obj.items)) obj.items = [];
    if (!Array.isArray(obj.sales)) obj.sales = [];
    if (!Array.isArray(obj.expenses)) obj.expenses = [];
    if (!Array.isArray(obj.movements)) obj.movements = [];
    if (!Array.isArray(obj.dailyLogs)) obj.dailyLogs = [];
    if (!Array.isArray(obj.cashboxManual)) obj.cashboxManual = [];
    if (!Array.isArray(obj.shelfHistory)) obj.shelfHistory = [];
    if (!obj.activeMonth || typeof obj.activeMonth !== "string") {
      obj.activeMonth = todayISO().slice(0, 7);
    }
    if (!obj.monthArchives || typeof obj.monthArchives !== "object") {
      obj.monthArchives = {};
    }
    if (!obj.carriedBankByMonth || typeof obj.carriedBankByMonth !== "object") {
      obj.carriedBankByMonth = {};
    }
    if (!obj.openingBankByMonth || typeof obj.openingBankByMonth !== "object") {
      obj.openingBankByMonth = {};
    }
    if (!Array.isArray(obj.carriedCredits)) obj.carriedCredits = [];
    return obj;
  }

  function supabaseHeaders(extra = {}) {
    return {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...extra
    };
  }

  async function pushStateToCloud() {
    if (isCloudSaving) {
      pendingCloudSave = true;
      return;
    }
    isCloudSaving = true;
    setSyncBadge("saving", "جاري الحفظ...");

    try {
      const nowIso = new Date().toISOString();
      const res = await fetch(`${CLOUD_TABLE_ENDPOINT}?on_conflict=id`, {
        method: "POST",
        headers: supabaseHeaders({
          Prefer: "resolution=merge-duplicates,return=representation"
        }),
        body: JSON.stringify([{
          id: CLOUD_ROW_ID,
          data: state,
          updated_at: nowIso
        }])
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (Array.isArray(rows) && rows[0] && rows[0].updated_at) {
        lastCloudUpdatedAt = rows[0].updated_at;
      } else {
        lastCloudUpdatedAt = nowIso;
      }
      setSyncBadge("online", "متزامن");
    } catch (err) {
      console.warn("تعذرت المزامنة مع السحابة، تم الحفظ محلياً فقط:", err);
      setSyncBadge("offline", "محلي");
    } finally {
      isCloudSaving = false;
      if (pendingCloudSave) {
        pendingCloudSave = false;
        pushStateToCloud();
      }
    }
  }

  async function pullStateFromCloud(initialLoad = false) {
    if (isCloudSyncing || isCloudSaving) return;
    isCloudSyncing = true;

    try {
      // عند التحديث الدوري نتحقق أولاً من updated_at لتوفير البيانات
      if (!initialLoad && lastCloudUpdatedAt) {
        const metaRes = await fetch(
          `${CLOUD_TABLE_ENDPOINT}?id=eq.${CLOUD_ROW_ID}&select=updated_at`,
          { headers: supabaseHeaders(), cache: "no-store" }
        );
        if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status}`);
        const metaRows = await metaRes.json();
        if (metaRows.length > 0 && metaRows[0].updated_at === lastCloudUpdatedAt) {
          setSyncBadge("online", "متزامن");
          return;
        }
      }

      const res = await fetch(
        `${CLOUD_TABLE_ENDPOINT}?id=eq.${CLOUD_ROW_ID}&select=data,updated_at`,
        { headers: supabaseHeaders(), cache: "no-store" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();

      if (rows.length === 0) {
        // أول تشغيل على السحابة: رفع الحالة الحالية لتكون النسخة المشتركة
        await pushStateToCloud();
        return;
      }

      const remote = rows[0];
      if (!initialLoad && lastCloudUpdatedAt && remote.updated_at <= lastCloudUpdatedAt) {
        setSyncBadge("online", "متزامن");
        return;
      }

      const normalized = normalizeStateObject(remote.data);
      if (normalized) {
        state = normalized;
        lastCloudUpdatedAt = remote.updated_at;
        selectedDashboardMonth = state.activeMonth;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        renderAll();
      }
      setSyncBadge("online", "متزامن");
    } catch (err) {
      console.warn("تعذر جلب البيانات من السحابة:", err);
      setSyncBadge("offline", "محلي");
    } finally {
      isCloudSyncing = false;
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    pushStateToCloud();
  }

  // -------------------------------------------------------------------
  // 3) المظهر الفاتح والداكن
  // -------------------------------------------------------------------
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const label = document.getElementById("theme-label");
    if (label) {
      label.textContent = theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن";
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "light";
    applyTheme(saved);
    document.getElementById("btn-theme-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });
  }

  // -------------------------------------------------------------------
  // 4) التنقل بين الصفحات والتبويبات (مع الصفحة الرئيسية التفاعلية)
  // -------------------------------------------------------------------
  const VIEW_TITLES = {
    home: "محمصة صنف",
    dashboard: "مجلد الإدارة — لوحة الإدارة",
    sales: "الكاشير — المبيعات اليومية",
    expenses: "صندوق المحاسبة — المصروفات",
    inventory: "الرف — المخزون والتقارير"
  };

  const DASHBOARD_PASSWORD = "صنفصنف";
  let dashboardUnlocked = false;

  function openDashboardPinModal() {
    document.getElementById("dashboard-pin-input").value = "";
    setError("dashboard-pin-error", "");
    const dlg = document.getElementById("modal-dashboard-pin");
    dlg.showModal();
    setTimeout(() => document.getElementById("dashboard-pin-input").focus(), 50);
  }

  function handleDashboardPinSubmit(e) {
    e.preventDefault();
    setError("dashboard-pin-error", "");
    const entered = document.getElementById("dashboard-pin-input").value.trim();
    if (entered !== DASHBOARD_PASSWORD) {
      return setError("dashboard-pin-error", "كلمة السر غير صحيحة.");
    }
    dashboardUnlocked = true;
    document.getElementById("modal-dashboard-pin").close();
    switchView("dashboard");
  }

  function switchView(viewName) {
    if (viewName === "dashboard" && !dashboardUnlocked) {
      openDashboardPinModal();
      return;
    }
    document.querySelectorAll(".view").forEach((sec) => {
      const isActive = sec.id === `view-${viewName}`;
      sec.hidden = !isActive;
      sec.classList.toggle("active", isActive);
    });
    const backBtn = document.getElementById("btn-back-home");
    if (backBtn) backBtn.hidden = viewName === "home";
    document.getElementById("page-title").textContent = VIEW_TITLES[viewName] || "محمصة صنف";
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderAll();

    // تحميل البيانات السحابية المشتركة ثم تفعيل المزامنة التلقائية بين الأجهزة
    pullStateFromCloud(true);
    setInterval(() => {
      if (!document.hidden) pullStateFromCloud(false);
    }, 6000);
    window.addEventListener("focus", () => pullStateFromCloud(false));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pullStateFromCloud(false);
    });
  }

  function initNavigation() {
    // ربط عناصر المشهد التفاعلي والأزرار المختصرة (بالنقر أو لوحة المفاتيح)
    document.querySelectorAll("[data-view]").forEach((el) => {
      el.addEventListener("click", () => switchView(el.dataset.view));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          switchView(el.dataset.view);
        }
      });
    });

    // زر العودة للرئيسية والنقر على الشعار
    const backBtn = document.getElementById("btn-back-home");
    if (backBtn) backBtn.addEventListener("click", () => switchView("home"));
    const brandHome = document.getElementById("brand-home-trigger");
    if (brandHome) brandHome.addEventListener("click", () => switchView("home"));

    // تبويبات صفحة المخزون الفرعية
    document.querySelectorAll("[data-inv-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.invTab;
        document.querySelectorAll("[data-inv-tab]").forEach((b) => {
          b.classList.toggle("active", b.dataset.invTab === tab);
        });
        document.querySelectorAll(".inv-panel").forEach((p) => {
          p.hidden = p.id !== `inv-panel-${tab}`;
        });
      });
    });

    // إغلاق النوافذ المنبثقة
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dlg = document.getElementById(btn.dataset.close);
        if (dlg && dlg.open) dlg.close();
      });
    });
  }

  // تجميع كل حركات الصندوق (كاش فقط): تُجلب تلقائياً من الكاشير + الحركات اليدوية
  function getCashboxEntries() {
    const entries = [];

    // 1) جلب الكاش تلقائياً من يوميات الكاشير (باستثناء اليوميات المحذوفة)
    (state.dailyLogs || []).filter((d) => !d.deleted).forEach((d) => {
      const cashIn = Number(d.cash || 0);
      const cashOut = Number(d.expCash || 0);

      if (cashIn > 0) {
        entries.push({
          id: `auto_in_${d.id}`,
          date: d.date,
          type: "in",
          amount: cashIn,
          reason: `مبيعات كاش — يومية ${d.date}`,
          source: "الكاشير",
          isAuto: true
        });
      }
      if (cashOut > 0) {
        entries.push({
          id: `auto_out_${d.id}`,
          date: d.date,
          type: "out",
          amount: cashOut,
          reason: d.expCashNote && d.expCashNote.trim()
            ? d.expCashNote.trim()
            : `مصروف كاش — يومية ${d.date}`,
          source: "الكاشير",
          isAuto: true
        });
      }

      // سداد آجل كاش (من اليوميات الحالية)
      if (d.creditPaid && d.creditPaidMethod === "كاش" && Number(d.credit || 0) > 0) {
        const label = d.creditCustomer ? `${d.creditCustomer} (${d.date})` : `يومية ${d.date}`;
        entries.push({
          id: `auto_credit_in_${d.id}`,
          date: d.creditPaidDate || d.date,
          type: "in",
          amount: Number(d.credit),
          reason: `سداد آجل (كاش) — ${label}`,
          source: "سداد آجل",
          isAuto: true
        });
      }
    });

    // 1.5) سداد آجل مرحّل كاش في الشهر الحالي
    (state.carriedCredits || []).forEach((c) => {
      if (
        c.creditPaid &&
        c.creditPaidMethod === "كاش" &&
        Number(c.credit || 0) > 0 &&
        (!c.creditPaidMonth || c.creditPaidMonth === state.activeMonth)
      ) {
        const label = c.creditCustomer ? `${c.creditCustomer} (${c.date})` : c.date;
        entries.push({
          id: `auto_credit_in_${c.id}`,
          date: c.creditPaidDate || c.date,
          type: "in",
          amount: Number(c.credit),
          reason: `سداد آجل مرحّل (كاش) — ${label}`,
          source: "سداد آجل",
          isAuto: true
        });
      }
    });

    // 2) الحركات اليدوية المسجلة مباشرة في الصندوق
    (state.cashboxManual || []).forEach((m) => {
      entries.push({
        id: m.id,
        date: m.date,
        type: m.type,
        amount: Number(m.amount || 0),
        reason: m.reason || "—",
        source: "يدوي",
        isAuto: false
      });
    });

    // ترتيب من الأحدث إلى الأقدم
    entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return entries;
  }

  function getCashboxBalance() {
    const entries = getCashboxEntries();
    const totalIn = entries.filter((e) => e.type === "in").reduce((acc, e) => acc + e.amount, 0);
    const totalOut = entries.filter((e) => e.type === "out").reduce((acc, e) => acc + e.amount, 0);
    return { totalIn, totalOut, balance: totalIn - totalOut, entries };
  }

  // تحديث الأرقام المختصرة داخل مشهد الصفحة الرئيسية
  function renderHomeBadges() {
    const today = todayISO();
    const todayLogs = (state.dailyLogs || []).filter((d) => !d.deleted && d.date === today);
    const todaySalesTotal = todayLogs.reduce(
      (acc, d) => acc + Number(d.cash || 0) + Number(d.network || 0) + Number(d.transfer || 0) + (d.creditPaid ? Number(d.credit || 0) : 0),
      0
    );
    const lowCount = state.items.filter((it) => Number(it.stock) <= Number(it.minStock)).length;
    const { balance } = getCashboxBalance();

    const salesEl = document.getElementById("home-badge-sales");
    const invEl = document.getElementById("home-badge-inventory");
    const expEl = document.getElementById("home-badge-expenses");

    if (salesEl) salesEl.textContent = fmtMoney(todaySalesTotal);
    if (invEl) {
      invEl.textContent = lowCount > 0
        ? `${state.items.length} أصناف • ${lowCount} منخفض`
        : `${state.items.length} أصناف`;
    }
    if (expEl) expEl.textContent = `الكاش: ${fmtMoney(balance)}`;
  }

  // -------------------------------------------------------------------
  // 5) نظام الأشهر الـ 12 والأرشيف وتجديد الشهر
  // -------------------------------------------------------------------
  function getNextMonthKey(monthKey) {
    const [yStr, mStr] = monthKey.split("-");
    let y = Number(yStr);
    let m = Number(mStr) + 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    return `${y}-${String(m).padStart(2, "0")}`;
  }

  function formatMonthLabel(monthKey) {
    const [yStr, mStr] = monthKey.split("-");
    const mIdx = Math.max(0, Math.min(11, Number(mStr) - 1));
    return `شهر ${Number(mStr)} (${ARABIC_MONTH_NAMES[mIdx]} ${yStr})`;
  }

  // حساب ملخص شهر من يوميات الكاشير وإيداعات البنك (الآجل غير المسدد لا يُحسب ضمن الدخل أو الربح)
  function computeMonthSummary(logsList, bankDeposits) {
    const totalIncome = logsList.reduce(
      (acc, d) => acc + Number(d.cash || 0) + Number(d.network || 0) + Number(d.transfer || 0) + (d.creditPaid ? Number(d.credit || 0) : 0),
      0
    );
    const totalExpenses = logsList.reduce(
      (acc, d) => acc + Number(d.expCash || 0) + Number(d.expNetwork || 0),
      0
    );
    const networkSales = logsList.reduce((acc, d) => acc + Number(d.network || 0), 0);
    const transferSales = logsList.reduce((acc, d) => acc + Number(d.transfer || 0), 0);
    const paidBankCredits = logsList
      .filter((d) => d.creditPaid && (d.creditPaidMethod === "شبكة" || d.creditPaidMethod === "تحويل"))
      .reduce((acc, d) => acc + Number(d.credit || 0), 0);
    const networkExpenses = logsList.reduce((acc, d) => acc + Number(d.expNetwork || 0), 0);
    const bankBalance = networkSales + transferSales + paidBankCredits + bankDeposits - networkExpenses;
    return { totalIncome, totalExpenses, netProfit: totalIncome - totalExpenses, bankBalance };
  }

  function getCurrentBankBalance() {
    const logs = (state.dailyLogs || []).filter((d) => !d.deleted);
    const bankDeposits = (state.cashboxManual || [])
      .filter((m) => m.type === "out" && m.isBankDeposit)
      .reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const carriedBank = Number((state.carriedBankByMonth && state.carriedBankByMonth[state.activeMonth]) || 0);
    const openingBank = Number((state.openingBankByMonth && state.openingBankByMonth[state.activeMonth]) || 0);
    const networkSales = logs.reduce((acc, d) => acc + Number(d.network || 0), 0);
    const transferSales = logs.reduce((acc, d) => acc + Number(d.transfer || 0), 0);
    const paidLogBankCredits = logs
      .filter((d) => d.creditPaid && (d.creditPaidMethod === "شبكة" || d.creditPaidMethod === "تحويل"))
      .reduce((acc, d) => acc + Number(d.credit || 0), 0);
    const paidCarriedBankCredits = (state.carriedCredits || [])
      .filter((c) =>
        c.creditPaid &&
        (c.creditPaidMethod === "شبكة" || c.creditPaidMethod === "تحويل") &&
        (!c.creditPaidMonth || c.creditPaidMonth === state.activeMonth)
      )
      .reduce((acc, c) => acc + Number(c.credit || 0), 0);
    const networkExpenses = logs.reduce((acc, d) => acc + Number(d.expNetwork || 0), 0);
    return carriedBank + openingBank + networkSales + transferSales + paidLogBankCredits + paidCarriedBankCredits + bankDeposits - networkExpenses;
  }

  function openOpeningBankModal() {
    const activeKey = state.activeMonth;
    const currentOpening = Number((state.openingBankByMonth && state.openingBankByMonth[activeKey]) || 0);
    const carriedBank = Number((state.carriedBankByMonth && state.carriedBankByMonth[activeKey]) || 0);
    const infoEl = document.getElementById("opening-bank-info");
    const inputEl = document.getElementById("opening-bank-input");
    setError("opening-bank-error", "");

    const parts = [
      `أدخل الرصيد الافتتاحي للشبكة / البنك لشهر <strong>${escapeHtml(formatMonthLabel(activeKey))}</strong>.`,
      `هذا المبلغ يُضاف مباشرة إلى <strong>رصيد الشبكة / البنك</strong> فقط ولا يؤثر على مبيعات أو أرباح الشهر.`
    ];
    if (carriedBank > 0) {
      parts.push(`(ملاحظة: يوجد رصيد مرحّل من الشهر السابق قدره <strong>${escapeHtml(fmtMoney(carriedBank))}</strong> وسيبقى محفوظاً فوق هذا الرصيد.)`);
    }
    if (infoEl) infoEl.innerHTML = parts.join(" ");
    if (inputEl) inputEl.value = currentOpening > 0 ? String(currentOpening) : "";

    const dlg = document.getElementById("modal-opening-bank");
    if (dlg) {
      dlg.showModal();
      setTimeout(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      }, 50);
    }
  }

  function handleOpeningBankSubmit(e) {
    e.preventDefault();
    setError("opening-bank-error", "");

    const raw = document.getElementById("opening-bank-input").value.trim();
    const amount = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      return setError("opening-bank-error", "يرجى إدخال مبلغ صحيح (صفر أو أكبر).");
    }

    if (!state.openingBankByMonth || typeof state.openingBankByMonth !== "object") {
      state.openingBankByMonth = {};
    }

    const activeKey = state.activeMonth;
    const rounded = Number(amount.toFixed(2));
    if (rounded > 0) {
      state.openingBankByMonth[activeKey] = rounded;
    } else {
      delete state.openingBankByMonth[activeKey];
    }

    saveState();
    document.getElementById("modal-opening-bank").close();
    renderAll();

    if (rounded > 0) {
      showToast(`تم حفظ الرصيد الافتتاحي للشبكة: ${fmtMoney(rounded)}`);
      sendPushNotification(
        "تحديث رصيد افتتاحي للشبكة — محمصة صنف",
        `ضبط الرصيد الافتتاحي للشبكة لشهر ${formatMonthLabel(activeKey)} على ${fmtMoney(rounded)}`,
        "sinf-opening-bank"
      );
    } else {
      showToast("تم مسح الرصيد الافتتاحي للشبكة لهذا الشهر");
    }
  }

  function handleRenewMonth() {
    const currentKey = state.activeMonth;
    const nextKey = getNextMonthKey(currentKey);
    const [nextY, nextM] = nextKey.split("-").map(Number);

    document.getElementById("renew-archive-info").innerHTML =
      `سيتم حفظ نسخة كاملة من <strong>${escapeHtml(formatMonthLabel(currentKey))}</strong> في الأرشيف، وترحيل أرصدة <strong>الكاش</strong> و<strong>الشبكة/البنك</strong> و<strong>الآجل غير المسدد</strong> تلقائياً إلى الشهر الجديد.`;

    const sel = document.getElementById("renew-month-select");
    sel.innerHTML = ARABIC_MONTH_NAMES.map((name, idx) =>
      `<option value="${idx + 1}">${idx + 1} — ${name}</option>`
    ).join("");
    sel.value = String(nextM);
    document.getElementById("renew-year-input").value = String(nextY);

    // فحص وجود آجل غير مسدد: لا يسمح بالتصفير إلا بعد التنبيه وموافقة المستخدم
    const unpaidCredits = getOutstandingCredits();
    const warnBox = document.getElementById("renew-credit-warn");
    const ackCheck = document.getElementById("renew-credit-ack");
    const submitBtn = document.querySelector('#renew-month-form button[type="submit"]');

    if (unpaidCredits.length > 0) {
      const totalUnpaid = unpaidCredits.reduce((acc, c) => acc + Number(c.credit || 0), 0);
      const names = unpaidCredits.map((c) => `${c.creditCustomer || c.date} (${fmtMoney(c.credit)})`).join("، ");
      document.getElementById("renew-credit-warn-title").textContent =
        `⚠️ تنبيه: يوجد ${unpaidCredits.length} آجل غير مسدد بإجمالي ${fmtMoney(totalUnpaid)}`;
      document.getElementById("renew-credit-warn-list").textContent = names;
      warnBox.hidden = false;
      ackCheck.checked = false;
      submitBtn.disabled = true;
    } else {
      warnBox.hidden = true;
      ackCheck.checked = true;
      submitBtn.disabled = false;
    }

    document.getElementById("modal-renew-month").showModal();
  }

  function handleRenewMonthSubmit(e) {
    e.preventDefault();

    const unpaidCredits = getOutstandingCredits();
    if (unpaidCredits.length > 0 && !document.getElementById("renew-credit-ack").checked) {
      return;
    }

    const currentKey = state.activeMonth;
    const currentLabel = formatMonthLabel(currentKey);

    const newM = Math.max(1, Math.min(12, Number(document.getElementById("renew-month-select").value) || 1));
    const newY = Math.max(2020, Math.min(2100, Number(document.getElementById("renew-year-input").value) || new Date().getFullYear()));
    const nextKey = `${newY}-${String(newM).padStart(2, "0")}`;
    const nextLabel = formatMonthLabel(nextKey);

    // حساب الأرصدة الحالية قبل التصفير لترحيلها للشهر الجديد
    const { balance: cashToCarry } = getCashboxBalance();
    const bankToCarry = getCurrentBankBalance();
    const activeUnpaidCredits = (state.dailyLogs || [])
      .filter((d) => !d.deleted && Number(d.credit || 0) > 0 && !d.creditPaid)
      .map((d) => ({
        id: genId("crd"),
        date: d.date,
        credit: Number(d.credit),
        creditCustomer: d.creditCustomer || "",
        creditPaid: false,
        carriedFrom: currentKey
      }));

    const logsSnapshot = JSON.parse(JSON.stringify(state.dailyLogs || []));
    const bankDeposits = (state.cashboxManual || [])
      .filter((m) => m.type === "out" && m.isBankDeposit)
      .reduce((acc, m) => acc + Number(m.amount || 0), 0);

    const summary = computeMonthSummary(logsSnapshot.filter((d) => !d.deleted), bankDeposits);

    if (!state.monthArchives || typeof state.monthArchives !== "object") {
      state.monthArchives = {};
    }

    // 1) حفظ نسخة كاملة من الشهر المنتهي في الأرشيف
    state.monthArchives[currentKey] = {
      monthKey: currentKey,
      ...summary,
      bankBalance: bankToCarry,
      openingBank: Number((state.openingBankByMonth && state.openingBankByMonth[currentKey]) || 0),
      bankDeposits,
      dailyLogs: logsSnapshot,
      archivedAt: todayISO()
    };

    // 2) ترحيل رصيد الكاش (يدخل كرصيد افتتاحي في الصندوق حتى لا يتصفر الكاش الفعلي)
    state.cashboxManual = cashToCarry > 0
      ? [{
          id: genId("cbm"),
          date: todayISO(),
          type: "in",
          amount: Number(cashToCarry.toFixed(2)),
          reason: `ترحيل رصيد كاش من ${currentLabel}`,
          isCarryForward: true
        }]
      : [];

    // 3) ترحيل رصيد الشبكة / البنك
    if (!state.carriedBankByMonth || typeof state.carriedBankByMonth !== "object") {
      state.carriedBankByMonth = {};
    }
    state.carriedBankByMonth[nextKey] = Number(bankToCarry.toFixed(2));

    // 4) ترحيل الآجل غير المسدد لمتابعة سداده في الشهر الجديد
    if (!Array.isArray(state.carriedCredits)) state.carriedCredits = [];
    state.carriedCredits = [...state.carriedCredits.filter((c) => !c.creditPaid), ...activeUnpaidCredits];

    // 5) تصفير مبيعات الكاشير والانتقال للشهر الجديد (الرف وسجل الرف محفوظان)
    state.dailyLogs = [];
    state.activeMonth = nextKey;
    selectedDashboardMonth = nextKey;

    saveState();
    document.getElementById("modal-renew-month").close();
    renderAll();
    showToast(`تم حفظ ${currentLabel} وترحيل الكاش والشبكة والآجل إلى ${nextLabel}`);
    sendPushNotification(
      "تصفير وانتقال لشهر جديد — محمصة صنف",
      `صفّر مبيعات الكاشير وانتقل من ${currentLabel} إلى ${nextLabel} (كاش مرحّل: ${fmtMoney(cashToCarry)} • بنك/شبكة مرحّل: ${fmtMoney(bankToCarry)})`,
      "sinf-renew"
    );
  }

  // فتح نافذة كلمة السر قبل تصفير البرنامج كاملاً
  function handleFullReset() {
    document.getElementById("reset-pin-input").value = "";
    setError("reset-pin-error", "");
    const dlg = document.getElementById("modal-reset-pin");
    dlg.showModal();
    setTimeout(() => document.getElementById("reset-pin-input").focus(), 50);
  }

  // التحقق من كلمة السر (1054) ثم تصفير البرنامج بالكامل
  function handleResetPinSubmit(e) {
    e.preventDefault();
    setError("reset-pin-error", "");

    const pin = document.getElementById("reset-pin-input").value.trim();
    if (pin !== "1054") {
      return setError("reset-pin-error", "كلمة السر غير صحيحة.");
    }

    const newM = Math.max(1, Math.min(12, Number(document.getElementById("renew-month-select").value) || 1));
    const newY = Math.max(2020, Math.min(2100, Number(document.getElementById("renew-year-input").value) || new Date().getFullYear()));
    const startMonth = `${newY}-${String(newM).padStart(2, "0")}`;

    state = {
      items: [],
      sales: [],
      expenses: [],
      movements: [],
      dailyLogs: [],
      cashboxManual: [],
      shelfHistory: [],
      activeMonth: startMonth,
      monthArchives: {},
      carriedBankByMonth: {},
      openingBankByMonth: {},
      carriedCredits: []
    };
    selectedDashboardMonth = startMonth;

    saveState();
    document.getElementById("modal-reset-pin").close();
    document.getElementById("modal-renew-month").close();
    renderAll();
    showToast("تم تصفير البرنامج بالكامل والبدء من جديد");
    sendPushNotification(
      "⚠️ تصفير كامل للبرنامج — محمصة صنف",
      `صفّر كامل البرنامج والبيانات وبدأ من ${formatMonthLabel(startMonth)}`,
      "sinf-full-reset"
    );
  }

  function renderMonthCards() {
    const grid = document.getElementById("months-grid");
    if (!grid) return;

    const [activeY, activeM] = state.activeMonth.split("-").map(Number);
    const cardsHtml = [];

    for (let m = 1; m <= 12; m++) {
      const mKey = `${activeY}-${String(m).padStart(2, "0")}`;
      const isCurrent = m === activeM;
      const isArchived = Boolean(state.monthArchives && state.monthArchives[mKey]);
      const isPast = m < activeM;
      const isFuture = m > activeM && !isArchived;
      const isSelected = mKey === selectedDashboardMonth;

      let stateClass = "is-future";
      let tagText = "قادم";
      let disabledAttr = "disabled";

      if (isCurrent) {
        stateClass = "is-current";
        tagText = "الحالي";
        disabledAttr = "";
      } else if (isArchived || isPast) {
        stateClass = "is-archived";
        tagText = isArchived ? "مؤرشف" : "منتهي";
        disabledAttr = "";
      }

      if (isSelected && !isFuture) {
        stateClass += " is-selected";
      }

      cardsHtml.push(`
        <button type="button" class="month-card ${stateClass}" data-select-month="${mKey}" ${disabledAttr}>
          <span class="m-num">${m}</span>
          <span class="m-name">${ARABIC_MONTH_NAMES[m - 1]}</span>
          <span class="m-tag">${tagText}</span>
        </button>
      `);
    }

    grid.innerHTML = cardsHtml.join("");

    grid.querySelectorAll("[data-select-month]:not([disabled])").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedDashboardMonth = btn.dataset.selectMonth;
        renderDashboard();
      });
    });
  }

  // -------------------------------------------------------------------
  // 6) عرض لوحة الإدارة والرسوم البيانية (شهري + أرشيف الأشهر)
  // -------------------------------------------------------------------
  function renderDashboard() {
    renderMonthCards();

    const isViewingActive = selectedDashboardMonth === state.activeMonth;
    const archived = !isViewingActive && state.monthArchives ? state.monthArchives[selectedDashboardMonth] : null;
    const label = formatMonthLabel(selectedDashboardMonth);

    const headingEl = document.getElementById("dash-month-heading");
    const statusEl = document.getElementById("dash-month-status");
    if (headingEl) headingEl.textContent = label;
    if (statusEl) {
      if (isViewingActive) {
        statusEl.textContent = "الشهر الحالي (مباشر)";
        statusEl.className = "badge-income";
      } else if (archived) {
        statusEl.textContent = `أرشيف محفوظ (${archived.archivedAt || ""})`;
        statusEl.className = "badge-accent";
      } else {
        statusEl.textContent = "شهر منتهي — لا توجد بيانات مؤرشفة";
        statusEl.className = "badge-soft";
      }
    }

    const filteredLogs = (isViewingActive
      ? (state.dailyLogs || [])
      : (archived ? (archived.dailyLogs || []) : [])
    ).filter((d) => !d.deleted);

    const bankDeposits = isViewingActive
      ? (state.cashboxManual || [])
          .filter((m) => m.type === "out" && m.isBankDeposit)
          .reduce((acc, m) => acc + Number(m.amount || 0), 0)
      : (archived ? Number(archived.bankDeposits || 0) : 0);

    const { totalIncome, totalExpenses, netProfit } = computeMonthSummary(filteredLogs, bankDeposits);
    const carriedBank = isViewingActive
      ? Number((state.carriedBankByMonth && state.carriedBankByMonth[state.activeMonth]) || 0)
      : 0;
    const openingBank = isViewingActive
      ? Number((state.openingBankByMonth && state.openingBankByMonth[state.activeMonth]) || 0)
      : (archived ? Number(archived.openingBank || 0) : 0);
    const bankBalance = isViewingActive
      ? getCurrentBankBalance()
      : (archived ? Number(archived.bankBalance || 0) : 0);

    document.getElementById("kpi-income").textContent = fmtMoney(totalIncome);
    document.getElementById("kpi-income-count").textContent = `${filteredLogs.length} يومية مسجلة`;
    document.getElementById("kpi-expenses").textContent = fmtMoney(totalExpenses);
    document.getElementById("kpi-expense-count").textContent = `إجمالي مصروفات ${label}`;
    document.getElementById("kpi-profit").textContent = fmtMoney(netProfit);
    document.getElementById("kpi-profit-margin").textContent =
      totalIncome > 0
        ? `هامش صافي الربح: ${((netProfit / totalIncome) * 100).toFixed(1)}%`
        : "الدخل − المصروفات";

    const bankValEl = document.getElementById("kpi-bank-balance");
    const bankSubEl = document.getElementById("kpi-bank-sub");
    const openingBankBtn = document.getElementById("btn-opening-bank");
    if (bankValEl) bankValEl.textContent = fmtMoney(bankBalance);
    if (bankSubEl) {
      const parts = [];
      if (openingBank > 0) parts.push(`افتتاحي: ${fmtMoney(openingBank)}`);
      if (carriedBank > 0) parts.push(`مرحّل: ${fmtMoney(carriedBank)}`);
      if (bankDeposits > 0) parts.push(`إيداع كاش: ${fmtMoney(bankDeposits)}`);
      bankSubEl.textContent = parts.length > 0 ? parts.join(" • ") : "شبكة + تحويل + إيداع بنكي − مصروف شبكة";
    }
    if (openingBankBtn) {
      openingBankBtn.hidden = !isViewingActive;
      openingBankBtn.textContent = openingBank > 0 ? "تعديل الرصيد الافتتاحي" : "+ رصيد افتتاحي";
    }

    const cashNowEl = document.getElementById("kpi-cash-now");
    if (cashNowEl) {
      const { balance: cashNowBalance } = getCashboxBalance();
      cashNowEl.textContent = fmtMoney(cashNowBalance);
    }

    document.getElementById("chart-payment-period").textContent = label;
    document.getElementById("chart-compare-period").textContent = label;

    // تجهيز بيانات توزيع طرق الدفع
    const paymentEntries = [];
    filteredLogs.forEach((d) => {
      if (d.network > 0) paymentEntries.push({ paymentMethod: "شبكة", total: d.network });
      if (d.cash > 0) paymentEntries.push({ paymentMethod: "كاش", total: d.cash });
      if (d.credit > 0 && d.creditPaid) {
        const method = d.creditPaidMethod || "آجل";
        paymentEntries.push({ paymentMethod: method, total: d.credit });
      }
      if (d.transfer > 0) paymentEntries.push({ paymentMethod: "تحويل", total: d.transfer });
    });
    if (bankDeposits > 0) {
      paymentEntries.push({ paymentMethod: "شبكة", total: bankDeposits });
    }

    renderDashboardItemsReport(filteredLogs, netProfit, label);
    renderPaymentDonutChart(paymentEntries);
    renderCompareBarChart(totalIncome, totalExpenses, netProfit);
    renderLowStockList();
    renderDashboardCredits();
  }

  // جدول مرتب للأصناف وعدد مبيعاتها والربح التقديري لكل صنف (قبل الرسوم البيانية)
  function renderDashboardItemsReport(logsList, monthNetProfit, label) {
    const periodEl = document.getElementById("dash-items-period");
    const tbody = document.getElementById("dash-items-report-body");
    if (periodEl) periodEl.textContent = label;
    if (!tbody) return;

    const map = new Map();

    // تجميع الكميات المباعة من اليوميات غير المحذوفة
    logsList.forEach((d) => {
      if (!Array.isArray(d.deductedItems)) return;
      d.deductedItems.forEach((entry) => {
        const normUnit = normalizeShelfSize(entry.unit);
        const key = `${entry.itemName.trim()}__${normUnit}`;
        const cur = map.get(key) || {
          name: entry.itemName.trim(),
          unit: normUnit,
          qty: 0
        };
        cur.qty += Number(entry.qty || 0);
        map.set(key, cur);
      });
    });

    const rows = Array.from(map.values()).sort((a, b) => b.qty - a.qty);

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-state">لا توجد مبيعات أصناف محددة في هذا الشهر بعد</td></tr>`;
      return;
    }

    tbody.innerHTML = rows.map((r) => {
      const shelfItem = state.items.find(
        (i) => i.name.trim() === r.name && normalizeShelfSize(i.unit) === r.unit
      );
      const remaining = shelfItem ? Number(shelfItem.stock || 0) : 0;

      return `
        <tr>
          <td><strong>${escapeHtml(r.name)}</strong></td>
          <td><span class="badge-accent">${escapeHtml(r.unit)}</span></td>
          <td class="num-cell"><strong>${fmtNum(r.qty)}</strong></td>
          <td class="num-cell">${fmtNum(remaining)}</td>
        </tr>
      `;
    }).join("");
  }

  // رسم دائري مفرغ (SVG Donut) لتوزيع طرق الدفع
  function renderPaymentDonutChart(salesList) {
    const container = document.getElementById("chart-payments");
    const totals = {};
    PAYMENT_METHODS.forEach((m) => (totals[m] = 0));
    salesList.forEach((s) => {
      totals[s.paymentMethod] = (totals[s.paymentMethod] || 0) + Number(s.total || 0);
    });
    const grand = Object.values(totals).reduce((a, b) => a + b, 0);

    if (grand <= 0) {
      container.innerHTML = `<div class="empty-state">لا توجد مبيعات في هذه الفترة</div>`;
      return;
    }

    const r = 60;
    const circumference = 2 * Math.PI * r;
    let offset = 0;

    const slices = PAYMENT_METHODS.map((method) => {
      const val = totals[method];
      if (val <= 0) return "";
      const pct = val / grand;
      const dash = pct * circumference;
      const seg = `<circle cx="85" cy="85" r="${r}" fill="none" stroke="${PAYMENT_COLORS[method]}" stroke-width="26" stroke-dasharray="${dash} ${circumference}" stroke-dashoffset="${-offset}" transform="rotate(-90 85 85)"><title>${method}: ${fmtMoney(val)} (${(pct * 100).toFixed(1)}%)</title></circle>`;
      offset += dash;
      return seg;
    }).join("");

    const legend = PAYMENT_METHODS.map((method) => {
      const val = totals[method];
      const pct = ((val / grand) * 100).toFixed(1);
      return `
        <div class="legend-item">
          <div class="legend-label">
            <span class="dot" style="background:${PAYMENT_COLORS[method]}"></span>
            <span>${method}</span>
          </div>
          <strong class="num">${fmtMoney(val)} <span class="muted-text">(${pct}%)</span></strong>
        </div>
      `;
    }).join("");

    container.innerHTML = `
      <div class="donut-wrap">
        <svg class="donut-svg" viewBox="0 0 170 170" role="img" aria-label="توزيع طرق الدفع">
          <circle cx="85" cy="85" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="26"></circle>
          ${slices}
          <text x="85" y="81" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="700">الإجمالي</text>
          <text x="85" y="100" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="800">${fmtNum(grand)}</text>
        </svg>
        <div class="legend-list">${legend}</div>
      </div>
    `;
  }

  // رسم بياني أعمدة أفقية لمقارنة الدخل بالمصروفات وصافي الربح
  function renderCompareBarChart(income, expenses, profit) {
    const container = document.getElementById("chart-compare");
    const maxVal = Math.max(income, expenses, Math.abs(profit), 1);

    if (income === 0 && expenses === 0) {
      container.innerHTML = `<div class="empty-state">لا توجد حركات مالية في هذه الفترة</div>`;
      return;
    }

    const incPct = (income / maxVal) * 100;
    const expPct = (expenses / maxVal) * 100;
    const profPct = (Math.abs(profit) / maxVal) * 100;

    container.innerHTML = `
      <div class="bar-chart">
        <div class="bar-row">
          <div class="bar-meta">
            <span>الدخل (المبيعات)</span>
            <span class="num" style="color:var(--income)">${fmtMoney(income)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill income" style="width:${incPct}%"></div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-meta">
            <span>المصروفات</span>
            <span class="num" style="color:var(--expense)">${fmtMoney(expenses)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill expense" style="width:${expPct}%"></div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-meta">
            <span>${profit >= 0 ? "صافي الربح" : "صافي الخسارة"}</span>
            <span class="num" style="color:${profit >= 0 ? "var(--primary)" : "var(--expense)"}">${fmtMoney(profit)}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill ${profit >= 0 ? "profit" : "expense"}" style="width:${profPct}%"></div>
          </div>
        </div>
      </div>
    `;
  }

  function renderLowStockList() {
    const lowItems = state.items.filter((it) => Number(it.stock) <= Number(it.minStock));
    document.getElementById("low-stock-count").textContent = `${lowItems.length} تنبيه`;
    const box = document.getElementById("dashboard-low-stock");

    if (lowItems.length === 0) {
      box.innerHTML = `<div class="empty-state">المخزون بحالة جيدة — لا توجد أصناف منخفضة</div>`;
      return;
    }

    box.innerHTML = lowItems.map((it) => `
      <div class="list-row">
        <div class="list-row-info">
          <strong>${escapeHtml(it.name)}</strong>
          <span>الحد الأدنى: ${fmtNum(it.minStock)} ${escapeHtml(it.unit)}</span>
        </div>
        <div class="list-row-actions">
          <span class="badge-warn num">المتبقي: ${fmtNum(it.stock)} ${escapeHtml(it.unit)}</span>
        </div>
      </div>
    `).join("");
  }

  function getOutstandingCredits() {
    const active = (state.dailyLogs || []).filter((d) => !d.deleted && Number(d.credit || 0) > 0 && !d.creditPaid);
    const carried = (state.carriedCredits || []).filter((c) => Number(c.credit || 0) > 0 && !c.creditPaid);
    return [...carried, ...active];
  }

  function renderDashboardCredits() {
    const credits = getOutstandingCredits();
    const totalDue = credits.reduce((acc, d) => acc + Number(d.credit || 0), 0);
    document.getElementById("credit-due-total").textContent = fmtMoney(totalDue);
    const box = document.getElementById("dashboard-credits");

    if (credits.length === 0) {
      box.innerHTML = `<div class="empty-state">لا توجد مبالغ آجلة غير مسددة حالياً</div>`;
      return;
    }

    box.innerHTML = credits.map((d) => `
      <div class="list-row">
        <div class="list-row-info">
          <strong>${escapeHtml(d.creditCustomer || `يومية ${d.date}`)}</strong>
          <span>${d.date} • ${d.carriedFrom ? `مرحّل من ${d.carriedFrom}` : "آجل غير مسدد"}</span>
        </div>
        <div class="list-row-actions">
          <button type="button" class="credit-toggle unpaid" data-toggle-credit="${d.id}" title="اضغط عند السداد">
            ${fmtMoney(d.credit)} — تم السداد؟
          </button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-toggle-credit]").forEach((btn) => {
      btn.addEventListener("click", () => toggleDailyCredit(btn.dataset.toggleCredit));
    });
  }

  // -------------------------------------------------------------------
  // 7) صفحة الكاشير الجديدة: يومية مبيعات ومصروفات + آجل (أحمر / أخضر)
  // -------------------------------------------------------------------
  // تفعيل أو تعطيل خانة سبب المصروف تلقائياً حسب وجود مبلغ أكبر من صفر
  function syncDailyExpenseNotes() {
    const cashVal = Number(document.getElementById("daily-exp-cash").value) || 0;
    const cashNote = document.getElementById("daily-exp-cash-note");
    if (cashVal > 0) {
      cashNote.disabled = false;
      cashNote.placeholder = "اكتب سبب مصروف الكاش...";
    } else {
      cashNote.disabled = true;
      cashNote.value = "";
      cashNote.placeholder = "أدخل مبلغ مصروف الكاش أولاً...";
    }

    const netVal = Number(document.getElementById("daily-exp-network").value) || 0;
    const netNote = document.getElementById("daily-exp-network-note");
    if (netVal > 0) {
      netNote.disabled = false;
      netNote.placeholder = "اكتب سبب مصروف الشبكة...";
    } else {
      netNote.disabled = true;
      netNote.value = "";
      netNote.placeholder = "أدخل مبلغ مصروف الشبكة أولاً...";
    }
  }

  // حفظ بيانات اليومية المؤقتة عند طلب اسم عميل الآجل عبر البوب أب
  let pendingDailyLog = null;

  function finalizeDailyLogSave(logData) {
    if (!Array.isArray(state.dailyLogs)) state.dailyLogs = [];
    state.dailyLogs.unshift(logData);

    // ترتيب حسب التاريخ من الأحدث إلى الأقدم
    state.dailyLogs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    saveState();

    // تصفير حقول المبالغ مع إبقاء التاريخ لسرعة الإدخال
    ["daily-cash", "daily-network", "daily-transfer", "daily-credit", "daily-exp-cash", "daily-exp-network", "daily-exp-cash-note", "daily-exp-network-note"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    syncDailyExpenseNotes();

    renderAll();
    showToast(`تم حفظ يومية ${logData.date} بنجاح`);
    const dayTotal = Number(logData.cash || 0) + Number(logData.network || 0) + Number(logData.transfer || 0) + (logData.creditPaid ? Number(logData.credit || 0) : 0);
    sendPushNotification(
      "يومية جديدة — محمصة صنف",
      `حفظ يومية ${logData.date} بإجمالي ${fmtMoney(dayTotal)}`,
      "sinf-daily"
    );
  }

  function handleDailySubmit(e) {
    e.preventDefault();
    setError("daily-error", "");

    const date = document.getElementById("daily-date").value || todayISO();
    const cash = Number(document.getElementById("daily-cash").value) || 0;
    const network = Number(document.getElementById("daily-network").value) || 0;
    const transfer = Number(document.getElementById("daily-transfer").value) || 0;
    const credit = Number(document.getElementById("daily-credit").value) || 0;
    const expCash = Number(document.getElementById("daily-exp-cash").value) || 0;
    const expNetwork = Number(document.getElementById("daily-exp-network").value) || 0;
    const expCashNote = document.getElementById("daily-exp-cash-note").value.trim();
    const expNetworkNote = document.getElementById("daily-exp-network-note").value.trim();

    if ([cash, network, transfer, credit, expCash, expNetwork].some((v) => v < 0)) {
      return setError("daily-error", "المبالغ لا يمكن أن تكون سالبة.");
    }
    if (cash + network + transfer + credit + expCash + expNetwork <= 0) {
      return setError("daily-error", "أدخل مبلغاً واحداً على الأقل قبل الحفظ.");
    }

    const logData = {
      id: genId("day"),
      date,
      cash,
      network,
      transfer,
      credit,
      creditPaid: false,
      creditCustomer: "",
      expCash,
      expNetwork,
      expCashNote,
      expNetworkNote
    };

    // إذا وُجد مبلغ آجل > 0 نفتح نافذة اسم العميل أولاً، ثم نافذة خصم المخزون
    if (credit > 0) {
      pendingDailyLog = logData;
      document.getElementById("credit-customer-info").innerHTML = `المبلغ الآجل: <strong>${fmtMoney(credit)}</strong> — يومية ${escapeHtml(date)}`;
      document.getElementById("credit-customer-input").value = "";
      setError("credit-customer-error", "");
      const dlg = document.getElementById("modal-credit-customer");
      dlg.showModal();
      setTimeout(() => document.getElementById("credit-customer-input").focus(), 50);
      return;
    }

    // إذا وُجدت مبيعات (كاش أو شبكة أو تحويل أو آجل) نفتح نافذة تحديد المباع من المخزون
    if (cash + network + transfer + credit > 0) {
      openSoldItemsModal(logData);
      return;
    }

    finalizeDailyLogSave(logData);
  }

  function handleCreditCustomerSubmit(e) {
    e.preventDefault();
    setError("credit-customer-error", "");

    const customerName = document.getElementById("credit-customer-input").value.trim();
    if (!customerName) {
      return setError("credit-customer-error", "يرجى إدخال اسم العميل.");
    }
    if (!pendingDailyLog) {
      document.getElementById("modal-credit-customer").close();
      return;
    }

    pendingDailyLog.creditCustomer = customerName;
    const nextLog = pendingDailyLog;
    document.getElementById("modal-credit-customer").close();
    openSoldItemsModal(nextLog);
  }

  function openSoldItemsModal(logData) {
    pendingDailyLog = logData;
    const salesSum = Number(logData.cash || 0) + Number(logData.network || 0) + Number(logData.transfer || 0) + Number(logData.credit || 0);
    document.getElementById("sold-items-summary").textContent = fmtMoney(salesSum);
    setError("sold-items-error", "");

    const tbody = document.getElementById("sold-items-body");
    const groups = getShelfGroups();

    if (groups.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-state">لا توجد أصناف على الرف حالياً</td></tr>`;
    } else {
      tbody.innerHTML = groups.map((g) => {
        const cells = SHELF_SIZES.map((sz) => {
          const item = g.sizes[sz];
          if (!item) return `<td><span class="size-empty">—</span></td>`;
          const avail = Number(item.stock || 0);
          return `
            <td>
              <div class="sold-cell-wrap">
                <input type="number" class="sold-qty-input" data-sold-item-id="${item.id}" step="any" min="0" placeholder="0" ${avail <= 0 ? "disabled" : ""}>
                <span class="sold-avail">متاح: ${fmtNum(avail)}</span>
              </div>
            </td>
          `;
        }).join("");
        return `
          <tr>
            <td>${escapeHtml(g.name)}</td>
            ${cells}
          </tr>
        `;
      }).join("");
    }

    document.getElementById("modal-sold-items").showModal();
  }

  function handleSoldItemsSubmit(e) {
    e.preventDefault();
    setError("sold-items-error", "");
    if (!pendingDailyLog) {
      document.getElementById("modal-sold-items").close();
      return;
    }

    const inputs = Array.from(document.querySelectorAll(".sold-qty-input"));
    const deductions = [];

    for (const inp of inputs) {
      const qty = Number(inp.value) || 0;
      if (qty <= 0) continue;
      const item = state.items.find((i) => i.id === inp.dataset.soldItemId);
      if (!item) continue;
      if (qty > Number(item.stock || 0)) {
        return setError("sold-items-error", `الكمية المدخلة للصنف "${item.name}" (${normalizeShelfSize(item.unit)}) أكبر من المتاح (${fmtNum(item.stock)}).`);
      }
      deductions.push({ item, qty });
    }

    // خصم الكميات المحددة وتسجيل كل حركة في سجل الرف الدائم وحفظها داخل اليومية لإمكانية إرجاعها عند الحذف
    const savedDeductions = [];
    deductions.forEach(({ item, qty }) => {
      const before = Number(item.stock || 0);
      const after = Number((before - qty).toFixed(3));
      const normUnit = normalizeShelfSize(item.unit);
      item.stock = after;
      savedDeductions.push({
        itemId: item.id,
        itemName: item.name,
        unit: normUnit,
        qty: Number(qty)
      });
      recordShelfHistory(
        item.name,
        normUnit,
        before,
        -qty,
        after,
        `بيع — يومية ${pendingDailyLog.date}`
      );
    });

    pendingDailyLog.deductedItems = savedDeductions;
    const toSave = pendingDailyLog;
    pendingDailyLog = null;
    document.getElementById("modal-sold-items").close();
    finalizeDailyLogSave(toSave);

    if (deductions.length > 0) {
      showToast(`تم حفظ اليومية وخصم ${deductions.length} صنف من المخزون`);
    }
  }

  function handleCancelSold() {
    pendingDailyLog = null;
    document.getElementById("modal-sold-items").close();
  }

  let pendingCreditPayId = null;

  function findCreditLog(logId) {
    let log = (state.dailyLogs || []).find((d) => d.id === logId);
    if (!log) {
      log = (state.carriedCredits || []).find((c) => c.id === logId);
    }
    return log || null;
  }

  function openCreditPayModal(logId) {
    const log = findCreditLog(logId);
    if (!log || Number(log.credit || 0) <= 0) return;

    pendingCreditPayId = logId;
    const customerText = log.creditCustomer ? `${escapeHtml(log.creditCustomer)} — ` : "";
    document.getElementById("credit-pay-info").innerHTML =
      `${customerText}يومية <strong>${escapeHtml(log.date)}</strong> • المبلغ: <strong>${fmtMoney(log.credit)}</strong>`;
    document.getElementById("modal-credit-pay-method").showModal();
  }

  function confirmCreditPayment(method) {
    if (!pendingCreditPayId) return;
    const log = findCreditLog(pendingCreditPayId);
    pendingCreditPayId = null;

    const dlg = document.getElementById("modal-credit-pay-method");
    if (dlg && dlg.open) dlg.close();
    if (!log || Number(log.credit || 0) <= 0) return;

    log.creditPaid = true;
    log.creditPaidMethod = method;
    log.creditPaidDate = todayISO();
    log.creditPaidMonth = state.activeMonth;

    saveState();
    renderAll();

    const targetLabel = method === "كاش" ? "صندوق الكاش" : "رصيد الشبكة / البنك";
    showToast(`تم تسجيل السداد (${method}) وإضافة ${fmtMoney(log.credit)} إلى ${targetLabel}`);
    sendPushNotification(
      "سداد آجل — محمصة صنف",
      `سجّل سداد آجل ${fmtMoney(log.credit)} (${method})${log.creditCustomer ? ` — ${log.creditCustomer}` : ""}`,
      "sinf-credit"
    );
  }

  // التبديل بين الآجل غير المسدد (أحمر) والمسدد (أخضر مع اختيار طريقة السداد)
  function toggleDailyCredit(logId) {
    const log = findCreditLog(logId);
    if (!log || Number(log.credit || 0) <= 0) return;

    if (!log.creditPaid) {
      openCreditPayModal(logId);
      return;
    }

    const hadMethod = log.creditPaidMethod;
    log.creditPaid = false;
    delete log.creditPaidMethod;
    delete log.creditPaidDate;
    delete log.creditPaidMonth;
    saveState();
    renderAll();
    showToast(
      hadMethod
        ? `تم إرجاع الآجل إلى غير مسدد (أحمر) وإلغاء احتسابه من (${hadMethod})`
        : "تم إرجاع الآجل إلى غير مسدد (أحمر)"
    );
    sendPushNotification(
      "تعديل حالة آجل — محمصة صنف",
      `أرجع آجل ${fmtMoney(log.credit)}${log.creditCustomer ? ` (${log.creditCustomer})` : ""} إلى غير مسدد`,
      "sinf-credit"
    );
  }

  // -------------------------------------------------------------------
  // تعديل يومية مسجلة (محمي برقم سري)
  // -------------------------------------------------------------------
  const EDIT_DAILY_PIN = "2222";
  let pendingEditDailyId = null;

  function syncEditDailyNotes() {
    const creditVal = Number(document.getElementById("edit-daily-credit").value) || 0;
    const customerInput = document.getElementById("edit-daily-credit-customer");
    if (creditVal > 0) {
      customerInput.disabled = false;
      customerInput.placeholder = "مثال: مقهى رشفة / أبو محمد";
    } else {
      customerInput.disabled = true;
      customerInput.placeholder = "أدخل مبلغ الآجل أولاً...";
    }

    const cashVal = Number(document.getElementById("edit-daily-exp-cash").value) || 0;
    const cashNote = document.getElementById("edit-daily-exp-cash-note");
    if (cashVal > 0) {
      cashNote.disabled = false;
      cashNote.placeholder = "اكتب سبب مصروف الكاش...";
    } else {
      cashNote.disabled = true;
      cashNote.placeholder = "أدخل مبلغ مصروف الكاش أولاً...";
    }

    const netVal = Number(document.getElementById("edit-daily-exp-network").value) || 0;
    const netNote = document.getElementById("edit-daily-exp-network-note");
    if (netVal > 0) {
      netNote.disabled = false;
      netNote.placeholder = "اكتب سبب مصروف الشبكة...";
    } else {
      netNote.disabled = true;
      netNote.placeholder = "أدخل مبلغ مصروف الشبكة أولاً...";
    }
  }

  function requestEditDailyLog(logId) {
    const log = (state.dailyLogs || []).find((d) => d.id === logId);
    if (!log || log.deleted) return;

    pendingEditDailyId = logId;
    document.getElementById("edit-pin-info").innerHTML = `أدخل الرقم السري لتعديل يومية <strong>${escapeHtml(log.date)}</strong>:`;
    document.getElementById("edit-pin-input").value = "";
    setError("edit-pin-error", "");
    const dlg = document.getElementById("modal-edit-pin");
    dlg.showModal();
    setTimeout(() => document.getElementById("edit-pin-input").focus(), 50);
  }

  function handleEditPinSubmit(e) {
    e.preventDefault();
    setError("edit-pin-error", "");

    const pin = document.getElementById("edit-pin-input").value.trim();
    if (pin !== EDIT_DAILY_PIN) {
      document.getElementById("edit-pin-input").select();
      return setError("edit-pin-error", "الرقم السري غير صحيح.");
    }

    const logId = pendingEditDailyId;
    pendingEditDailyId = null;
    document.getElementById("modal-edit-pin").close();
    openEditDailyModal(logId);
  }

  function openEditDailyModal(logId) {
    const log = (state.dailyLogs || []).find((d) => d.id === logId);
    if (!log || log.deleted) return;

    document.getElementById("edit-daily-id").value = log.id;
    document.getElementById("edit-daily-title").textContent = `تعديل يومية ${log.date}`;
    document.getElementById("edit-daily-date").value = log.date || todayISO();
    document.getElementById("edit-daily-cash").value = Number(log.cash || 0) || "";
    document.getElementById("edit-daily-network").value = Number(log.network || 0) || "";
    document.getElementById("edit-daily-transfer").value = Number(log.transfer || 0) || "";
    document.getElementById("edit-daily-credit").value = Number(log.credit || 0) || "";
    document.getElementById("edit-daily-credit-customer").value = log.creditCustomer || "";
    document.getElementById("edit-daily-exp-cash").value = Number(log.expCash || 0) || "";
    document.getElementById("edit-daily-exp-cash-note").value = log.expCashNote || "";
    document.getElementById("edit-daily-exp-network").value = Number(log.expNetwork || 0) || "";
    document.getElementById("edit-daily-exp-network-note").value = log.expNetworkNote || "";
    setError("edit-daily-error", "");
    syncEditDailyNotes();

    const dlg = document.getElementById("modal-edit-daily");
    dlg.showModal();
  }

  function handleEditDailySubmit(e) {
    e.preventDefault();
    setError("edit-daily-error", "");

    const logId = document.getElementById("edit-daily-id").value;
    const log = (state.dailyLogs || []).find((d) => d.id === logId);
    if (!log || log.deleted) {
      document.getElementById("modal-edit-daily").close();
      return;
    }

    const date = document.getElementById("edit-daily-date").value || log.date || todayISO();
    const cash = Number(document.getElementById("edit-daily-cash").value) || 0;
    const network = Number(document.getElementById("edit-daily-network").value) || 0;
    const transfer = Number(document.getElementById("edit-daily-transfer").value) || 0;
    const credit = Number(document.getElementById("edit-daily-credit").value) || 0;
    const creditCustomer = document.getElementById("edit-daily-credit-customer").value.trim();
    const expCash = Number(document.getElementById("edit-daily-exp-cash").value) || 0;
    const expNetwork = Number(document.getElementById("edit-daily-exp-network").value) || 0;
    const expCashNote = document.getElementById("edit-daily-exp-cash-note").value.trim();
    const expNetworkNote = document.getElementById("edit-daily-exp-network-note").value.trim();

    if ([cash, network, transfer, credit, expCash, expNetwork].some((v) => v < 0)) {
      return setError("edit-daily-error", "المبالغ لا يمكن أن تكون سالبة.");
    }
    if (cash + network + transfer + credit + expCash + expNetwork <= 0) {
      return setError("edit-daily-error", "أدخل مبلغاً واحداً على الأقل قبل حفظ التعديل.");
    }
    if (credit > 0 && !creditCustomer) {
      return setError("edit-daily-error", "يرجى إدخال اسم عميل الآجل.");
    }

    log.date = date;
    log.cash = cash;
    log.network = network;
    log.transfer = transfer;
    log.credit = credit;
    log.creditCustomer = credit > 0 ? creditCustomer : "";
    if (credit <= 0) {
      log.creditPaid = false;
      delete log.creditPaidMethod;
      delete log.creditPaidDate;
      delete log.creditPaidMonth;
    }
    log.expCash = expCash;
    log.expNetwork = expNetwork;
    log.expCashNote = expCash > 0 ? expCashNote : "";
    log.expNetworkNote = expNetwork > 0 ? expNetworkNote : "";

    const now = new Date();
    log.editedAt = `${todayISO()} • ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

    state.dailyLogs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    saveState();
    renderAll();
    document.getElementById("modal-edit-daily").close();
    showToast(`تم تعديل يومية ${log.date} بنجاح`);
    const editedTotal = Number(log.cash || 0) + Number(log.network || 0) + Number(log.transfer || 0) + (log.creditPaid ? Number(log.credit || 0) : 0);
    sendPushNotification(
      "تعديل يومية — محمصة صنف",
      `عدّل يومية ${log.date} (الإجمالي الجديد: ${fmtMoney(editedTotal)})`,
      "sinf-daily-edit"
    );
  }

  function deleteDailyLog(logId) {
    const log = (state.dailyLogs || []).find((d) => d.id === logId);
    if (!log || log.deleted) return;

    const hasDeductions = Array.isArray(log.deductedItems) && log.deductedItems.length > 0;
    const msg = hasDeductions
      ? "هل تريد إلغاء/حذف هذه اليومية؟ ستبقى ظاهرة بلون باهت للمراجعة وسيتم إرجاع الكميات المخصومة تلقائياً إلى المخزون."
      : "هل تريد إلغاء/حذف هذه اليومية؟ ستبقى ظاهرة بلون باهت للمراجعة.";
    if (!confirm(msg)) return;

    // إرجاع كل كمية مخصومة في هذه اليومية إلى رصيد المخزون وتسجيل الإرجاع في سجل الرف الدائم
    if (hasDeductions) {
      log.deductedItems.forEach((entry) => {
        let item = state.items.find((i) => i.id === entry.itemId);
        if (!item) {
          item = state.items.find(
            (i) => i.name.trim() === entry.itemName.trim() && normalizeShelfSize(i.unit) === normalizeShelfSize(entry.unit)
          );
        }
        if (item) {
          const before = Number(item.stock || 0);
          const qty = Number(entry.qty || 0);
          const after = Number((before + qty).toFixed(3));
          item.stock = after;
          recordShelfHistory(
            item.name,
            normalizeShelfSize(item.unit),
            before,
            qty,
            after,
            `إرجاع بعد حذف يومية ${log.date}`
          );
        }
      });
    }

    // إبقاء الصف موجوداً في الجدول بوضعية "محذوف" (باهت جداً) مع استبعاده من الحسابات
    const now = new Date();
    log.deleted = true;
    log.deletedAt = `${todayISO()} • ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

    saveState();
    renderAll();
    showToast(hasDeductions ? "تم تمييز اليومية كمحذوفة وإرجاع الكميات للمخزون" : "تم تمييز اليومية كمحذوفة");
    sendPushNotification(
      "حذف يومية — محمصة صنف",
      `حذف يومية ${log.date}`,
      "sinf-daily-del"
    );
  }

  function renderSalesView() {
    const tbody = document.getElementById("daily-table-body");
    if (!tbody) return;

    // عرض اليوميات الحالية + أي آجل مرحّل غير مسدد أو تم سداده في الشهر الحالي
    const carriedRows = (state.carriedCredits || [])
      .filter((c) => Number(c.credit || 0) > 0 && (!c.creditPaid || c.creditPaidMonth === state.activeMonth))
      .map((c) => ({
        ...c,
        isCarriedCredit: true,
        cash: 0,
        network: 0,
        transfer: 0,
        expCash: 0,
        expNetwork: 0,
        expCashNote: "",
        expNetworkNote: "",
        deleted: false
      }));

    const logs = [...(state.dailyLogs || []), ...carriedRows].sort(
      (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
    );

    if (logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-state">لا توجد يوميات مسجلة بعد</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map((d, idx) => {
      const cash = Number(d.cash || 0);
      const network = Number(d.network || 0);
      const transfer = Number(d.transfer || 0);
      const credit = Number(d.credit || 0);
      const expCash = Number(d.expCash || 0);
      const expNetwork = Number(d.expNetwork || 0);
      const total = cash + network + transfer + (d.creditPaid ? credit : 0);

      const prev = logs[idx - 1];
      const next = logs[idx + 1];
      const sameDayAsPrev = prev && prev.date === d.date;
      const sameDayAsNext = next && next.date === d.date;
      const dayClass = sameDayAsNext ? "daily-same-day" : (next ? "daily-day-end" : "");

      const customerLabel = d.isCarriedCredit
        ? `${d.creditCustomer ? d.creditCustomer + " • " : ""}مرحّل من ${d.carriedFrom || ""}`
        : (d.creditCustomer || "");
      const creditCustomerHtml = credit > 0 && customerLabel
        ? `<span class="exp-note-inline" title="${escapeHtml(customerLabel)}">${escapeHtml(customerLabel)}</span>`
        : "";

      const isDeleted = Boolean(d.deleted);
      const methodTag = d.creditPaid && d.creditPaidMethod
        ? `<span class="credit-method-tag">${escapeHtml(d.creditPaidMethod)}</span>`
        : "";
      const paidTitle = d.creditPaidMethod
        ? `مسدد (${d.creditPaidMethod}) — اضغط للإرجاع إلى غير مسدد`
        : "مسدد — اضغط للإرجاع إلى غير مسدد";
      const creditCell = credit > 0
        ? `<button type="button" class="credit-toggle ${d.creditPaid ? "paid" : "unpaid"}" ${isDeleted ? "disabled" : `data-toggle-credit="${d.id}"`} title="${isDeleted ? "يومية محذوفة" : (d.creditPaid ? paidTitle : "غير مسدد — اضغط لتسجيل السداد واختيار الطريقة")}">${d.creditPaid ? "✓ " : ""}${credit.toFixed(2)}${methodTag}</button>${creditCustomerHtml}`
        : `<span class="td-muted">0.00</span>`;

      const expCashNoteHtml = d.expCashNote ? `<span class="exp-note-inline" title="${escapeHtml(d.expCashNote)}">${escapeHtml(d.expCashNote)}</span>` : "";
      const expNetNoteHtml = d.expNetworkNote ? `<span class="exp-note-inline" title="${escapeHtml(d.expNetworkNote)}">${escapeHtml(d.expNetworkNote)}</span>` : "";
      const editTitle = d.editedAt ? `تعديل اليومية (آخر تعديل: ${escapeHtml(d.editedAt)})` : "تعديل اليومية";
      const actionCell = isDeleted
        ? `<span class="deleted-tag" title="حُذفت في ${escapeHtml(d.deletedAt || "")}">محذوف</span>`
        : (d.isCarriedCredit
            ? `<span class="badge-warn">آجل مرحّل</span>`
            : `<div class="daily-row-actions">
                <button type="button" class="row-edit-btn" data-edit-daily="${d.id}" title="${editTitle}" aria-label="تعديل اليومية">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 20h9"/>
                    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>
                  </svg>
                  <span>تعديل</span>
                </button>
                <button type="button" class="row-del-btn" data-del-daily="${d.id}" aria-label="حذف اليومية">×</button>
              </div>`);

      return `
        <tr class="${isDeleted ? "daily-row-deleted" : ""} ${dayClass}">
          <td><strong>${sameDayAsPrev ? "" : escapeHtml(d.date)}</strong></td>
          <td class="${cash > 0 ? "" : "td-muted"}">${cash.toFixed(2)}</td>
          <td class="${network > 0 ? "" : "td-muted"}">${network.toFixed(2)}</td>
          <td class="td-transfer">${transfer.toFixed(2)}</td>
          <td>${creditCell}</td>
          <td class="td-total">${total.toFixed(2)}</td>
          <td class="td-expense">${expCash.toFixed(2)}${expCashNoteHtml}</td>
          <td class="td-expense">${expNetwork.toFixed(2)}${expNetNoteHtml}</td>
          <td>${actionCell}</td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll("[data-toggle-credit]").forEach((btn) => {
      btn.addEventListener("click", () => toggleDailyCredit(btn.dataset.toggleCredit));
    });
    tbody.querySelectorAll("[data-edit-daily]").forEach((btn) => {
      btn.addEventListener("click", () => requestEditDailyLog(btn.dataset.editDaily));
    });
    tbody.querySelectorAll("[data-del-daily]").forEach((btn) => {
      btn.addEventListener("click", () => deleteDailyLog(btn.dataset.delDaily));
    });
  }

  function populateItemSelects() {
    // محفوظة للتوافق عند إضافة أصناف أو إعادة العرض
  }

  // نافذة سداد الآجل
  function openRepayModal(saleId) {
    const sale = state.sales.find((s) => s.id === saleId);
    if (!sale) return;
    const remaining = Number((Number(sale.total) - Number(sale.paidAmount || 0)).toFixed(2));
    document.getElementById("repay-sale-id").value = saleId;
    document.getElementById("repay-amount").value = remaining;
    document.getElementById("repay-amount").max = remaining;
    document.getElementById("repay-info").innerHTML = `
      العميل: <strong>${escapeHtml(sale.customerName || "عميل غير مسمى")}</strong><br>
      الصنف: ${escapeHtml(sale.itemName)} — المتبقي للسداد: <strong>${fmtMoney(remaining)}</strong>
    `;
    setError("repay-error", "");
    document.getElementById("modal-repay").showModal();
  }

  function handleRepaySubmit(e) {
    e.preventDefault();
    setError("repay-error", "");

    const saleId = document.getElementById("repay-sale-id").value;
    const amount = Number(document.getElementById("repay-amount").value);
    const sale = state.sales.find((s) => s.id === saleId);
    if (!sale) return;

    const remaining = Number((Number(sale.total) - Number(sale.paidAmount || 0)).toFixed(2));
    if (!amount || amount <= 0) return setError("repay-error", "يرجى إدخال مبلغ صحيح.");
    if (amount > remaining + 0.01) {
      return setError("repay-error", `المبلغ يتجاوز المتبقي (${fmtMoney(remaining)}).`);
    }

    sale.paidAmount = Number((Number(sale.paidAmount || 0) + Math.min(amount, remaining)).toFixed(2));
    saveState();
    document.getElementById("modal-repay").close();
    renderAll();
    showToast(`تم تسجيل سداد ${fmtMoney(amount)} من ${sale.customerName}`);
  }

  // -------------------------------------------------------------------
  // 8) صفحة صندوق المحاسبة (كاش فقط — يجلب البيانات تلقائياً من الكاشير)
  // -------------------------------------------------------------------
  function getCashboxType() {
    const checked = document.querySelector('input[name="cb-type"]:checked');
    return checked ? checked.value : "in";
  }

  function syncCashboxBankOption() {
    const type = getCashboxType();
    const bankWrap = document.getElementById("cb-bank-wrap");
    const bankCheck = document.getElementById("cb-bank-deposit");
    const reasonLabel = document.getElementById("cb-reason-label");
    const reasonInput = document.getElementById("cb-reason");

    const isOut = type === "out";
    bankWrap.hidden = !isOut;

    if (!isOut) {
      bankCheck.checked = false;
    }

    if (bankCheck.checked && isOut) {
      reasonLabel.textContent = "السبب (اختياري مع إيداع البنك)";
      reasonInput.placeholder = "مثال: إيداع البنك الأهلي / رقم الإيصال";
      reasonInput.required = false;
    } else {
      reasonLabel.textContent = "السبب (إلزامي)";
      reasonInput.placeholder = "مثال: إيداع فكة / سحب للإدارة / تسليم بنكي";
      reasonInput.required = true;
    }
  }

  function handleCashboxSubmit(e) {
    e.preventDefault();
    setError("cb-error", "");

    const date = document.getElementById("cb-date").value || todayISO();
    const type = getCashboxType();
    const amount = Number(document.getElementById("cb-amount").value);
    const isBankDeposit = type === "out" && document.getElementById("cb-bank-deposit").checked;
    const rawReason = document.getElementById("cb-reason").value.trim();
    const reason = isBankDeposit
      ? (rawReason ? `إيداع للبنك — ${rawReason}` : "إيداع للبنك")
      : rawReason;

    if (!amount || amount <= 0) return setError("cb-error", "يرجى إدخال مبلغ صحيح أكبر من صفر.");
    if (!reason) return setError("cb-error", "يرجى كتابة سبب دخول أو خروج الكاش.");

    if (!Array.isArray(state.cashboxManual)) state.cashboxManual = [];
    state.cashboxManual.unshift({
      id: genId("cbm"),
      date,
      type,
      amount: Number(amount.toFixed(2)),
      reason,
      isBankDeposit
    });

    saveState();
    document.getElementById("cb-amount").value = "";
    document.getElementById("cb-reason").value = "";
    document.getElementById("cb-bank-deposit").checked = false;
    syncCashboxBankOption();
    renderAll();
    showToast(isBankDeposit ? "تم الخصم من الصندوق وإضافته تلقائياً إلى رصيد الشبكة / البنك" : (type === "in" ? "تم تسجيل دخول كاش للصندوق" : "تم تسجيل خروج كاش من الصندوق"));
    sendPushNotification(
      "حركة صندوق — محمصة صنف",
      isBankDeposit
        ? `سجّل إيداع بنكي ${fmtMoney(amount)} (${reason})`
        : `سجّل ${type === "in" ? "دخول كاش" : "خروج كاش"} ${fmtMoney(amount)} — ${reason}`,
      "sinf-cashbox"
    );
  }

  function deleteCashboxManual(id) {
    if (!confirm("هل تريد حذف هذه الحركة اليدوية من الصندوق؟")) return;
    const removed = (state.cashboxManual || []).find((m) => m.id === id);
    state.cashboxManual = (state.cashboxManual || []).filter((m) => m.id !== id);
    saveState();
    renderAll();
    showToast("تم حذف الحركة");
    if (removed) {
      sendPushNotification(
        "حذف حركة صندوق — محمصة صنف",
        `حذف حركة ${fmtMoney(removed.amount)} (${removed.reason || ""})`,
        "sinf-cashbox"
      );
    }
  }

  function renderExpensesView() {
    const balanceEl = document.getElementById("cb-balance");
    const inEl = document.getElementById("cb-total-in");
    const outEl = document.getElementById("cb-total-out");
    const tbody = document.getElementById("cashbox-table-body");
    const filterEl = document.getElementById("cb-filter-type");
    if (!tbody || !balanceEl) return;

    const { totalIn, totalOut, balance, entries } = getCashboxBalance();
    balanceEl.textContent = fmtMoney(balance);
    inEl.textContent = fmtMoney(totalIn);
    outEl.textContent = fmtMoney(totalOut);

    const filter = filterEl ? filterEl.value : "الكل";
    const list = filter === "الكل" ? entries : entries.filter((e) => e.type === filter);

    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">لا توجد حركات كاش مسجلة بعد</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((e, idx) => {
      const isIn = e.type === "in";
      const next = list[idx + 1];
      const sameDayAsNext = next && next.date === e.date;
      const prev = list[idx - 1];
      const sameDayAsPrev = prev && prev.date === e.date;
      const rowClass = sameDayAsNext ? "cb-same-day" : (next ? "cb-day-end" : "");
      return `
        <tr class="${rowClass}">
          <td class="num-cell">${sameDayAsPrev ? "" : escapeHtml(e.date)}</td>
          <td><span class="${isIn ? "badge-income" : "badge-expense"}">${isIn ? "دخول كاش +" : "خروج كاش −"}</span></td>
          <td class="num-cell" style="color:${isIn ? "var(--income)" : "var(--expense)"}"><strong>${fmtMoney(e.amount)}</strong></td>
          <td><strong>${escapeHtml(e.reason)}</strong></td>
          <td><span class="${e.isAuto ? "badge-accent" : "badge-soft"}">${escapeHtml(e.source)}</span></td>
          <td>${e.isAuto
            ? `<span class="muted-text" title="تُعدل من الكاشير">تلقائي</span>`
            : `<button type="button" class="row-del-btn" data-del-cb="${e.id}" aria-label="حذف الحركة">×</button>`}</td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll("[data-del-cb]").forEach((btn) => {
      btn.addEventListener("click", () => deleteCashboxManual(btn.dataset.delCb));
    });
  }

  // -------------------------------------------------------------------
  // 9) صفحة الرف (المخزون المبسط: صف واحد لكل صنف + أعمدة: كيلو / نص / ربع / حبة)
  // -------------------------------------------------------------------
  const SHELF_SIZES = ["كيلو", "نص", "ربع", "حبة"];
  let shelfAddMode = "existing";

  // توحيد أسماء الوحدات القديمة إلى الأحجام الأربعة المعتمدة
  function normalizeShelfSize(unit) {
    const u = String(unit || "").trim();
    if (u === "كيلو" || u === "كجم") return "كيلو";
    if (u === "نص" || u === "نصف") return "نص";
    if (u === "ربع") return "ربع";
    return "حبة";
  }

  function getShelfGroups() {
    const groupsMap = new Map();
    state.items.forEach((it) => {
      const key = it.name.trim();
      if (!groupsMap.has(key)) {
        groupsMap.set(key, { name: key, sizes: {} });
      }
      const sizeKey = normalizeShelfSize(it.unit);
      groupsMap.get(key).sizes[sizeKey] = it;
    });
    return Array.from(groupsMap.values());
  }

  function setShelfAddMode(mode) {
    shelfAddMode = mode;
    document.querySelectorAll("[data-shelf-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.shelfMode === mode);
    });
    document.getElementById("shelf-existing-wrap").hidden = mode !== "existing";
    document.getElementById("shelf-new-wrap").hidden = mode !== "new";
    setError("item-error", "");
  }

  function syncShelfMultiSizeInputs() {
    document.querySelectorAll('input[name="shelf-sizes"]').forEach((cb) => {
      const sz = cb.value;
      const card = document.querySelector(`[data-size-card="${sz}"]`);
      const qtyInput = document.querySelector(`[data-qty-for="${sz}"]`);
      if (card) card.classList.toggle("selected", cb.checked);
      if (qtyInput) {
        qtyInput.disabled = !cb.checked;
        if (!cb.checked) qtyInput.value = "";
      }
    });
  }

  function populateShelfExistingSelect() {
    const sel = document.getElementById("shelf-existing-item");
    if (!sel) return;
    const prev = sel.value;
    const groups = getShelfGroups();

    if (groups.length === 0) {
      sel.innerHTML = `<option value="">لا توجد أصناف بعد — اختر "إضافة صنف جديد"</option>`;
      return;
    }

    sel.innerHTML = groups.map((g) => `<option value="${escapeHtml(g.name)}">${escapeHtml(g.name)}</option>`).join("");
    if (prev && groups.some((g) => g.name === prev)) sel.value = prev;
  }

  // تسجيل حركة دائمة في سجل الرف (تُضاف ولا تمسح السجلات القديمة أبداً)
  function recordShelfHistory(itemName, unit, before, delta, after, note) {
    if (!Array.isArray(state.shelfHistory)) state.shelfHistory = [];
    const now = new Date();
    const dateStr = todayISO();
    const timeStr = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    state.shelfHistory.unshift({
      id: genId("sh"),
      itemName: itemName.trim(),
      unit,
      date: dateStr,
      time: timeStr,
      before: Number(before),
      delta: Number(delta),
      after: Number(after),
      note: note || ""
    });
  }

  function openShelfHistoryModal(groupName) {
    const titleEl = document.getElementById("shelf-history-title");
    const tbody = document.getElementById("shelf-history-body");
    if (!titleEl || !tbody) return;

    titleEl.textContent = `سجل تحديثات: ${groupName}`;
    const entries = (state.shelfHistory || []).filter((h) => h.itemName === groupName);

    if (entries.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">لا توجد تحديثات مسجلة لهذا الصنف بعد</td></tr>`;
    } else {
      tbody.innerHTML = entries.map((h) => {
        const isAdd = h.delta >= 0;
        const opText = `${isAdd ? "+" : "−"}${fmtNum(Math.abs(h.delta))}`;
        return `
          <tr>
            <td class="num-cell">${escapeHtml(h.date)} • ${escapeHtml(h.time)}</td>
            <td><span class="badge-accent">${escapeHtml(h.unit)}</span></td>
            <td class="num-cell">${fmtNum(h.before)}</td>
            <td class="num-cell"><span class="${isAdd ? "badge-income" : "badge-expense"}">${opText}</span></td>
            <td class="num-cell"><strong>${fmtNum(h.after)}</strong></td>
            <td>${escapeHtml(h.note || "—")}</td>
          </tr>
        `;
      }).join("");
    }

    document.getElementById("modal-shelf-history").showModal();
  }

  function handleItemSubmit(e) {
    e.preventDefault();
    setError("item-error", "");

    const name = shelfAddMode === "existing"
      ? (document.getElementById("shelf-existing-item").value || "").trim()
      : document.getElementById("item-name").value.trim();

    if (!name) {
      return setError(
        "item-error",
        shelfAddMode === "existing"
          ? "لا يوجد صنف مختار — اختر (إضافة صنف جديد) أولاً."
          : "يرجى إدخال اسم الصنف الجديد."
      );
    }

    const selectedBoxes = Array.from(document.querySelectorAll('input[name="shelf-sizes"]:checked'));
    if (selectedBoxes.length === 0) {
      return setError("item-error", "يرجى تحديد حجم واحد على الأقل (كيلو / نص / ربع / حبة).");
    }

    const shelfChangesSummary = [];
    selectedBoxes.forEach((cb) => {
      const unit = cb.value;
      const qtyInput = document.querySelector(`[data-qty-for="${unit}"]`);
      const qtyToAdd = Math.max(0, Number(qtyInput ? qtyInput.value : 0) || 0);
      shelfChangesSummary.push(`${unit}: +${qtyToAdd}`);

      const existing = state.items.find(
        (i) => i.name.trim() === name && normalizeShelfSize(i.unit) === unit
      );

      if (existing) {
        const before = Number(existing.stock || 0);
        const after = Number((before + qtyToAdd).toFixed(3));
        existing.stock = after;
        recordShelfHistory(name, unit, before, qtyToAdd, after, "إضافة من النموذج");
      } else {
        state.items.unshift({
          id: genId("itm"),
          name,
          category: "قهوة محمصة",
          unit,
          stock: qtyToAdd,
          minStock: 2,
          avgCost: 0,
          salePrice: 0
        });
        recordShelfHistory(name, unit, 0, qtyToAdd, qtyToAdd, shelfAddMode === "new" ? "إضافة صنف جديد" : "إضافة حجم جديد");
      }
    });

    saveState();

    // إعادة تعيين الاختيارات والكميات
    document.getElementById("item-name").value = "";
    document.querySelectorAll('input[name="shelf-sizes"]').forEach((cb) => { cb.checked = false; });
    syncShelfMultiSizeInputs();

    renderAll();
    const sel = document.getElementById("shelf-existing-item");
    if (sel && shelfAddMode === "new") sel.value = name;
    showToast(`تم التحديث على الرف للصنف "${name}"`);
    sendPushNotification(
      "تحديث الرف — محمصة صنف",
      `${shelfAddMode === "new" ? "أضاف صنف جديد" : "حدّث كمية"} «${name}» (${shelfChangesSummary.join("، ")})`,
      "sinf-shelf"
    );
  }

  function adjustItemStock(itemId, delta) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item) return;
    const before = Number(item.stock || 0);
    const after = Math.max(0, Number((before + delta).toFixed(3)));
    const actualDelta = Number((after - before).toFixed(3));
    if (actualDelta === 0) return;

    item.stock = after;
    recordShelfHistory(
      item.name,
      normalizeShelfSize(item.unit),
      before,
      actualDelta,
      after,
      actualDelta > 0 ? "زيادة سريعة (+)" : "إنقاص سريع (−)"
    );
    saveState();
    renderAll();
    sendPushNotification(
      "تعديل سريع للرف — محمصة صنف",
      `${actualDelta > 0 ? "زاد" : "أنقص"} ${item.name} (${normalizeShelfSize(item.unit)}) بمقدار ${Math.abs(actualDelta)} — المتبقي: ${after}`,
      "sinf-shelf"
    );

    // تحميل البيانات السحابية المشتركة ثم تفعيل المزامنة التلقائية بين الأجهزة
    pullStateFromCloud(true);
    setInterval(() => {
      if (!document.hidden) pullStateFromCloud(false);
    }, 6000);
    window.addEventListener("focus", () => pullStateFromCloud(false));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pullStateFromCloud(false);
    });
  }

  function deleteItemGroup(groupName) {
    if (!confirm(`هل تريد حذف "${groupName}" بكل أحجامه من الرف؟`)) return;
    state.items = state.items.filter((i) => i.name.trim() !== groupName);
    saveState();
    renderAll();
    showToast(`تم حذف "${groupName}"`);
    sendPushNotification(
      "حذف من الرف — محمصة صنف",
      `حذف الصنف «${groupName}» من الرف`,
      "sinf-shelf"
    );
  }

  function renderInventoryView() {
    const groups = getShelfGroups();
    populateShelfExistingSelect();

    const badge = document.getElementById("inventory-count-badge");
    if (badge) badge.textContent = `${groups.length} صنف`;

    const invBody = document.getElementById("inventory-table-body");
    if (!invBody) return;

    if (groups.length === 0) {
      invBody.innerHTML = `<tr><td colspan="7" class="empty-state">لا توجد أصناف على الرف — أضف أول صنف من الأعلى</td></tr>`;
      return;
    }

    invBody.innerHTML = groups.map((g) => {
      const sizeCells = SHELF_SIZES.map((sz) => {
        const item = g.sizes[sz];
        if (!item) {
          return `<td><span class="size-empty">—</span></td>`;
        }
        const isLow = Number(item.stock) <= Number(item.minStock || 2);
        return `
          <td class="num-cell">
            <span class="${isLow ? "badge-warn" : "badge-income"} num">${fmtNum(item.stock)}</span>
          </td>
        `;
      }).join("");

      const historyCount = (state.shelfHistory || []).filter((h) => h.itemName === g.name).length;

      return `
        <tr>
          <td><strong>${escapeHtml(g.name)}</strong></td>
          ${sizeCells}
          <td>
            <button type="button" class="history-btn" data-history-group="${escapeHtml(g.name)}">
              السجل (${historyCount})
            </button>
          </td>
          <td><button type="button" class="btn-danger-ghost" data-del-group="${escapeHtml(g.name)}">حذف</button></td>
        </tr>
      `;
    }).join("");

    invBody.querySelectorAll("[data-history-group]").forEach((btn) => {
      btn.addEventListener("click", () => openShelfHistoryModal(btn.dataset.historyGroup));
    });
    invBody.querySelectorAll("[data-del-group]").forEach((btn) => {
      btn.addEventListener("click", () => deleteItemGroup(btn.dataset.delGroup));
    });
  }

  // -------------------------------------------------------------------
  // 10) تصدير واستيراد البيانات كملف JSON
  // -------------------------------------------------------------------
  function exportJSON() {
    const dataStr = JSON.stringify(state, null, 2);
    const blob = new Blob([dataStr], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `roastery-backup-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("تم تصدير النسخة الاحتياطية JSON");
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (
          !parsed ||
          !Array.isArray(parsed.items) ||
          !Array.isArray(parsed.sales) ||
          !Array.isArray(parsed.expenses) ||
          !Array.isArray(parsed.movements)
        ) {
          throw new Error("Invalid schema");
        }
        if (!confirm("سيتم استبدال البيانات الحالية ببيانات الملف المستورد. هل تريد المتابعة؟")) {
          return;
        }
        state = parsed;
        saveState();
        renderAll();
        showToast("تم استيراد البيانات بنجاح");
      } catch (err) {
        showToast("ملف JSON غير صالح. تأكد من اختيار نسخة مصدرة من هذا النظام.");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  // -------------------------------------------------------------------
  // 11) ربط الأحداث والتشغيل الأولي
  // -------------------------------------------------------------------
  function renderAll() {
    renderHomeBadges();
    populateItemSelects();
    renderDashboard();
    renderSalesView();
    renderExpensesView();
    renderInventoryView();
  }

  function init() {
    initTheme();
    initNavigation();

    // عرض تاريخ اليوم في الشريط العلوي
    const today = todayISO();
    const formattedToday = new Date().toLocaleDateString("ar-SA", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });
    document.getElementById("today-label").textContent = formattedToday;

    // تعبئة التواريخ الافتراضية
    document.getElementById("daily-date").value = today;
    document.getElementById("cb-date").value = today;

    // زر تجديد للشهر وتصفير مبيعات الكاشير (مع نافذة اختيار الشهر الجديد + خيار تصفير البرنامج كاملاً)
    document.getElementById("btn-renew-month").addEventListener("click", handleRenewMonth);
    document.getElementById("renew-month-form").addEventListener("submit", handleRenewMonthSubmit);
    document.getElementById("renew-credit-ack").addEventListener("change", (e) => {
      const submitBtn = document.querySelector('#renew-month-form button[type="submit"]');
      if (submitBtn) submitBtn.disabled = !e.target.checked;
    });
    document.getElementById("btn-full-reset").addEventListener("click", handleFullReset);
    document.getElementById("reset-pin-form").addEventListener("submit", handleResetPinSubmit);
    document.getElementById("dashboard-pin-form").addEventListener("submit", handleDashboardPinSubmit);
    const openingBankBtn = document.getElementById("btn-opening-bank");
    if (openingBankBtn) openingBankBtn.addEventListener("click", openOpeningBankModal);
    const openingBankForm = document.getElementById("opening-bank-form");
    if (openingBankForm) openingBankForm.addEventListener("submit", handleOpeningBankSubmit);

    // أحداث نموذج الكاشير (اليومية)
    document.getElementById("daily-form").addEventListener("submit", handleDailySubmit);
    document.getElementById("credit-customer-form").addEventListener("submit", handleCreditCustomerSubmit);
    document.getElementById("sold-items-form").addEventListener("submit", handleSoldItemsSubmit);
    document.getElementById("btn-cancel-sold").addEventListener("click", handleCancelSold);
    document.getElementById("daily-exp-cash").addEventListener("input", syncDailyExpenseNotes);
    document.getElementById("daily-exp-network").addEventListener("input", syncDailyExpenseNotes);
    syncDailyExpenseNotes();

    // أحداث تعديل اليومية المحمي برقم سري
    document.getElementById("edit-pin-form").addEventListener("submit", handleEditPinSubmit);
    document.getElementById("edit-daily-form").addEventListener("submit", handleEditDailySubmit);
    document.getElementById("edit-daily-credit").addEventListener("input", syncEditDailyNotes);
    document.getElementById("edit-daily-exp-cash").addEventListener("input", syncEditDailyNotes);
    document.getElementById("edit-daily-exp-network").addEventListener("input", syncEditDailyNotes);

    // أحداث صندوق المحاسبة (كاش فقط)
    document.getElementById("cashbox-form").addEventListener("submit", handleCashboxSubmit);
    document.querySelectorAll('input[name="cb-type"]').forEach((radio) => {
      radio.addEventListener("change", syncCashboxBankOption);
    });
    document.getElementById("cb-bank-deposit").addEventListener("change", syncCashboxBankOption);
    document.getElementById("cb-filter-type").addEventListener("change", renderExpensesView);
    syncCashboxBankOption();

    // أحداث الرف المبسط (إضافة إلى صنف موجود / إضافة صنف جديد + عدة أحجام)
    document.getElementById("item-form").addEventListener("submit", handleItemSubmit);
    document.querySelectorAll("[data-shelf-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setShelfAddMode(btn.dataset.shelfMode));
    });
    document.querySelectorAll('input[name="shelf-sizes"]').forEach((cb) => {
      cb.addEventListener("change", syncShelfMultiSizeInputs);
    });
    syncShelfMultiSizeInputs();

    // حدث سداد الآجل
    document.getElementById("repay-form").addEventListener("submit", handleRepaySubmit);
    document.querySelectorAll("[data-credit-pay-method]").forEach((btn) => {
      btn.addEventListener("click", () => confirmCreditPayment(btn.dataset.creditPayMethod));
    });

    // تصدير واستيراد JSON (اختياري في حال وجود الأزرار)
    const exportBtn = document.getElementById("btn-export-json");
    if (exportBtn) exportBtn.addEventListener("click", exportJSON);
    const importInput = document.getElementById("input-import-json");
    if (importInput) {
      importInput.addEventListener("change", (e) => {
        handleImportFile(e.target.files[0]);
        e.target.value = "";
      });
    }

    // أحداث اختيار المستخدم (4 كروت) وتبديله
    document.querySelectorAll("[data-select-user]").forEach((btn) => {
      btn.addEventListener("click", () => selectActiveUser(btn.dataset.selectUser));
    });
    const switchUserBtn = document.getElementById("btn-switch-user");
    if (switchUserBtn) {
      switchUserBtn.addEventListener("click", openUserGate);
    }
    const existingUser = getActiveUser();
    updateActiveUserUI();
    if (existingUser) {
      const overlay = document.getElementById("user-gate-overlay");
      if (overlay) overlay.classList.add("is-hidden");
    }

    // أحداث إشعارات الجوال (Web Push)
    const pushBtn = document.getElementById("btn-push-toggle");
    if (pushBtn) {
      pushBtn.addEventListener("click", togglePushNotifications);
    }
    initServiceWorker();

    renderAll();

    // تحميل البيانات السحابية المشتركة ثم تفعيل المزامنة التلقائية بين الأجهزة
    pullStateFromCloud(true);
    setInterval(() => {
      if (!document.hidden) pullStateFromCloud(false);
    }, 6000);
    window.addEventListener("focus", () => pullStateFromCloud(false));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pullStateFromCloud(false);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
