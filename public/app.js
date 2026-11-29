import { exportPreparationReadGate, exportPreparationReadConflict } from "./export-preparation-round-gate.js";
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const ACCESS_KEY_STORAGE =
  "lineOrderAccessKey";

const LEGACY_DASHBOARD_ACCESS_KEY_STORAGE =
  "lineOrderDashboardKey";

const persistedAccessKey =
  sessionStorage.getItem(
    ACCESS_KEY_STORAGE,
  )
  || sessionStorage.getItem(
    LEGACY_DASHBOARD_ACCESS_KEY_STORAGE,
  )
  || "";

/*
 * Emergency Staff availability mode.
 *
 * Current Review remains operational.
 * Heavy supplementary queues are disabled until the
 * production statement-timeout incident is resolved.
 */
const STAFF_INCIDENT_MINIMAL_MODE = true;

const state = {
  accessKey: persistedAccessKey,
  authMode: "",
  actor: null,
  dashboard: null,
  settings: null,
  staffSettings: null,
  groupsLoaded: false,
  freshnessVersion: null,
  dashboardStale: false,
  freshnessTimer: null,
  freshnessPollBusy: false,
  settlement: null,
  specialPointRules: [],
  specialPointProfiles: [],
  specialPointPromotions: [],
  specialPointEligibleLineGroups: [],
  specialPointRoundId: null,
  specialPointRoundNo: null,
  specialPointRoundStatus: null,
  specialPointSessionId: null,
  specialPointSummaryGroupId: null,
  specialPointSession: null,
  specialPointStatus: null,
  promotionDrafts: [],
  transferPreview: null,
  bulkDistributionPreview: null,
  allocationHistory: [],
  transferDestination: "",
  reportPayload: null,
};

const FRESHNESS_POLL_MS = 60_000;

const loginView = $("#loginView");
const appView = $("#appView");
const loginForm = $("#loginForm");
const accessKeyInput = $("#accessKey");
const loginError = $("#loginError");
const businessDateInput = $("#businessDate");
const summaryGroupSelect = $("#summaryGroup");
const allocationLineGroupSelect = $("#allocationLineGroupSelect");
const refreshButton = $("#refreshButton");
const logoutButton = $("#logoutButton");

function formatNumber(value) {
  return new Intl.NumberFormat("th-TH").format(Number(value || 0));
}


function formatThaiDate(value) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("th-TH", { timeZone:"Asia/Bangkok", day:"numeric", month:"short", year:"numeric" }).format(new Date(`${value}T12:00:00+07:00`));
}

function formatBangkokTime(value) {
  if (!value) return "ยังไม่มีข้อมูล";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value));
}

function formatBangkokClock(value) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));
}


function lineGroupMembershipLabel(
  status,
) {
  if (status === "IN_GROUP") {
    return "🟢 อยู่ในกลุ่ม";
  }

  if (status === "LEFT") {
    return "⚪ ออกจากกลุ่ม";
  }

  return "🟡 ไม่ทราบสถานะ";
}


function reportCsvCell(value) {
  let text = String(value ?? "");
  // Guard user-configurable names/details against spreadsheet formula injection.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function reportCsvCodeCell(value) {
  const text = String(value ?? "");
  // Keep leading zeroes (01 / 001) when opened directly in Excel/Sheets.
  if (/^0\d+$/.test(text)) return `"=""${text}"""`;
  return reportCsvCell(text);
}

function reportStatusLabel(roundStatus) {
  if (roundStatus === "OPEN") return "ยอดปัจจุบัน";
  if (roundStatus === "CLOSED") return "ปิดยอดแล้ว";
  return "ไม่ทราบสถานะ";
}

function reportRoundIdentityLabel(group) {
  const dateLabel =
    group?.business_date
      ? formatThaiDate(group.business_date)
      : "ไม่ทราบวันที่";

  const roundLabel =
    group?.daily_round_no == null
      ? "ไม่ทราบรอบ"
      : `รอบประจำวัน ${formatNumber(group.daily_round_no)}`;

  return `${dateLabel} · ${roundLabel} · ${reportStatusLabel(group?.round_status)}`;
}

function reportSpecialDetail(row) {
  return (row?.special_points || []).map((x) => `${x.category}${x.code}=${x.quantity} ×${x.multiplier}`).join("; ");
}

function buildDailyReportCsv(payload) {
  const headers = ["วันที่","รอบประจำวัน","สถานะ","กลุ่มสรุป","LINE Group","ลำดับ","เวลา","รหัสแรก","จำนวน","ลด %","ยอดหลังลด","Point รวม","ยอดสุทธิเทียบ","รายละเอียด Point"];
  const lines = [headers.map(reportCsvCell).join(",")];

  for (const group of payload?.groups || []) {
    const finalReady = Boolean(group?.actual_point_status?.actual_codes_ready);
    const pointSpecified = Boolean(group?.point_specified);

    for (const row of group.ledger || []) {
      const values = [
        group.business_date || "",
        group.daily_round_no ?? "",
        reportStatusLabel(group.round_status),
        groupName(group.summary_group_id),
        group.line_group_name || "",
        String(row.sequence || 0).padStart(3,"0"),
        formatBangkokClock(row.event_timestamp),
        row.first_code || "",
        row.summary_quantity ?? 0,
        "", "", "", "",
        reportSpecialDetail(row),
      ];

      lines.push(
        values
          .map(
            (value,index) =>
              index === 7
                ? reportCsvCodeCell(value)
                : reportCsvCell(value),
          )
          .join(","),
      );
    }

    const totalValues = [
      group.business_date || "",
      group.daily_round_no ?? "",
      reportStatusLabel(group.round_status),
      groupName(group.summary_group_id),
      group.line_group_name || "",
      "รวม", "", "",
      group.received_total ?? 0,
      group.reduction_pct ?? 0,
      group.after_reduction ?? 0,
      pointSpecified
        ? (group.special_point_total ?? 0)
        : "รอระบุ",
      finalReady
        ? (group.reconciliation_total ?? 0)
        : "",
      "",
    ];

    lines.push(
      totalValues
        .map(reportCsvCell)
        .join(","),
    );
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function exportDailyReportCsv() {
  const payload = state.reportPayload;

  if (
    !payload?.session
    || !(payload.groups || []).length
  ) {
    return toast(
      "ยังไม่มีรายงานสำหรับ Export",
      true,
    );
  }

  if (payload?.summary_only === true) {
    return toast(
      "กรุณาเลือก LINE Group ก่อน Export CSV",
      true,
    );
  }

  const groups = payload.groups || [];

  const businessDates = [
    ...new Set(
      groups
        .map(
          (group) =>
            group.business_date,
        )
        .filter(Boolean),
    ),
  ];

  const roundStatuses = [
    ...new Set(
      groups
        .map(
          (group) =>
            group.round_status,
        )
        .filter(Boolean),
    ),
  ];

  const datePart =
    businessDates.length === 1
      ? businessDates[0]
      : businessDates.length > 1
        ? "multi-date"
        : "report";

  const status =
    roundStatuses.length === 1
      ? (
        roundStatuses[0] === "OPEN"
          ? "current"
          : "closed"
      )
      : "mixed";

  const csv = buildDailyReportCsv(payload);
  const blob = new Blob(
    [csv],
    {
      type: "text/csv;charset=utf-8",
    },
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download =
    `daily-report-${datePart}-${status}.csv`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(
    () => URL.revokeObjectURL(url),
    0,
  );
}

function aliasTargetLabel(value) {
  const labels = {
    A: "หมวด A",
    B: "หมวด B",
    AB: "A+B",
    C: "กลับรหัส",
    ABC: "A+B+กลับ",
    D: "ชุดหลักสิบ",
    E: "หมวด E",
    F: "หมวด F",
    G: "หมวด G",
    H: "H",
    L: "L",
    DOUBLE: "เลขเบิ้ล",
    PERMUTE_ALL: "สลับเลข 3 หลัก",
  };
  return labels[String(value || "").toUpperCase()] || String(value || "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function clearBrowserAuthSession() {
  sessionStorage.removeItem(
    ACCESS_KEY_STORAGE,
  );

  sessionStorage.removeItem(
    LEGACY_DASHBOARD_ACCESS_KEY_STORAGE,
  );

  state.accessKey = "";
  state.authMode = "";
  state.actor = null;
}


function persistBrowserAuthSession(
  auth,
) {
  const mode =
    String(
      auth?.mode ?? "",
    ).toUpperCase();

  if (
    mode !== "DASHBOARD"
    && mode !== "STAFF"
  ) {
    throw new Error(
      "AUTH_MODE_INVALID",
    );
  }

  const accessKey =
    String(
      auth?.accessKey ?? "",
    ).trim();

  if (!accessKey) {
    throw new Error(
      "ACCESS_KEY_REQUIRED",
    );
  }

  state.accessKey =
    accessKey;

  state.authMode =
    mode;

  state.actor =
    auth.actor ?? null;

  // Persist credential only.
  //
  // Never persist browser-selected authMode. Every page load
  // re-classifies the credential through /api/staff-me.
  sessionStorage.setItem(
    ACCESS_KEY_STORAGE,
    accessKey,
  );

  // One-way migration from the old Dashboard-only storage key.
  sessionStorage.removeItem(
    LEGACY_DASHBOARD_ACCESS_KEY_STORAGE,
  );
}


async function classifyAccessKey(
  candidate,
) {
  const accessKey =
    String(candidate ?? "").trim();

  if (!accessKey) {
    throw new Error(
      "ACCESS_KEY_REQUIRED",
    );
  }

  const headers =
    new Headers();

  // Classification only:
  //
  // Send the same candidate in both auth headers.
  // authenticateWorkbenchActor() checks Dashboard first,
  // therefore Dashboard identity remains authoritative
  // if a credential could satisfy both paths.
  headers.set(
    "x-dashboard-key",
    accessKey,
  );

  headers.set(
    "x-staff-key",
    accessKey,
  );

  headers.set(
    "x-auth-classification",
    "1",
  );

  const response =
    await fetch(
      "/api/staff-me",
      {
        method: "GET",
        headers,
      },
    );

  const payload =
    await response
      .json()
      .catch(() => ({
        ok: false,
        error:
          `HTTP_${response.status}`,
      }));

  if (
    !response.ok
    || payload.ok === false
  ) {
    const error =
      new Error(
        payload.error
        || `HTTP_${response.status}`,
      );

    error.status =
      response.status;

    error.payload =
      payload;

    throw error;
  }

  const mode =
    String(
      payload.actor?.kind
      ?? "",
    ).toUpperCase();

  if (
    mode !== "DASHBOARD"
    && mode !== "STAFF"
  ) {
    throw new Error(
      "AUTH_MODE_INVALID",
    );
  }

  return {
    accessKey,
    mode,
    actor:
      payload.actor,
    lineGroups:
      payload.line_groups
      || [],
  };
}



function configureStaffReportScope(
  lineGroups = [],
) {
  const sessionSelect =
    $("#reportSessionSelect");

  if (sessionSelect) {
    /*
     * STAFF does not load Dashboard/Settlement bootstrap.
     * Empty session_id means accounting-report resolves the
     * current OPEN settlement server-side.
     */
    sessionSelect.innerHTML =
      `<option value="">ยอดปัจจุบัน</option>`;

    sessionSelect.value = "";
  }

  const lineSelect =
    $("#reportLineGroupSelect");

  if (!lineSelect) {
    return;
  }

  const groups =
    Array.isArray(lineGroups)
      ? lineGroups
      : [];

  lineSelect.innerHTML =
    `<option value="ALL">ทุก LINE Group ที่รับผิดชอบ</option>`
    + groups
      .map(
        (group) =>
          `<option value="${escapeHtml(
            group.line_group_id,
          )}">${escapeHtml(
            group.line_group_name
            || group.line_group_id,
          )}</option>`,
      )
      .join("");

  lineSelect.value = "ALL";
}


function hideReviewBadgeUntilLoaded() {
  const badge =
    $("#reviewBadge");

  if (badge) {
    badge.classList.add(
      "hidden",
    );
  }
}



function hideUnsendBadgeUntilLoaded() {
  const badge =
    $("#unsendBadge");

  if (badge) {
    badge.classList.add(
      "hidden",
    );
  }
}



function configureAppForAuthMode(
  mode,
) {
  const staffMode =
    mode === "STAFF";

  // UI visibility only. The API independently validates actor role.
  const reportLink = $("#supervisorReportLink");
  if (reportLink) {
    const role = String(state.actor?.role ?? "").toUpperCase();
    reportLink.classList.toggle(
      "hidden",
      role !== "ADMIN" && role !== "SUPERVISOR",
    );
  }
  const codeAuditLink = $("#codeAuditLink");
  if (codeAuditLink) {
    const role = String(state.actor?.role ?? "").toUpperCase();
    codeAuditLink.classList.toggle(
      "hidden",
      !(mode === "STAFF" && state.actor?.staff_id && ["ADMIN", "SUPERVISOR", "STAFF"].includes(role)),
    );
  }
  const fGroupRankingLink = $("#fGroupRankingLink");
  if (fGroupRankingLink) {
    const role = String(state.actor?.role ?? "").toUpperCase();
    fGroupRankingLink.classList.toggle(
      "hidden",
      !(mode === "STAFF" && state.actor?.staff_id && ["ADMIN", "SUPERVISOR"].includes(role)),
    );
  }

  /*
   * Review/Unsend badges are populated by Dashboard-oriented
   * aggregate/read paths. Staff mode must not present the
   * initial HTML value "0" as authoritative operational truth.
   *
   * Keep the labels/tabs governed by the existing Staff shell,
   * but hide these numeric badges while in Staff mode.
   * Dashboard mode restores their normal visibility.
   */
  for (
    const selector
    of [
      "#reviewBadge",
      "#unsendBadge",
    ]
  ) {
    const badge =
      $(selector);

    if (badge) {
      badge.classList.toggle(
        "hidden",
        staffMode,
      );
    }
  }

  // Dashboard operational chrome must never be exposed as an
  // active Staff workflow. Hidden controls are also protected
  // server-side, but the browser shell should reflect the same
  // capability boundary.
  const dashboardOnlySelectors = [
    "#settlementPanel",
    ".operational-filters",
    "#staleBanner",
    "#metrics",
  ];

  for (
    const selector
    of dashboardOnlySelectors
  ) {
    const element =
      $(selector);

    if (element) {
      element.classList.toggle(
        "hidden",
        staffMode,
      );
    }
  }

  $$(".tab").forEach(
    (tab) => {
      tab.classList.toggle(
        "hidden",
        staffMode
        && tab.dataset.tab
          !== "review"
        && tab.dataset.tab
          !== "report",
      );
    },
  );
}


function selectTabUi(
  name,
) {
  $$(".tab").forEach(
    (tab) =>
      tab.classList.toggle(
        "active",
        tab.dataset.tab === name,
      ),
  );

  $$(".tab-panel").forEach(
    (panel) =>
      panel.classList.add(
        "hidden",
      ),
  );

  const panel =
    $(`#${name}Tab`);

  if (panel) {
    panel.classList.remove(
      "hidden",
    );
  }
}


async function enterStaffSession(
  auth,
) {
  if (
    auth.mode !== "STAFF"
    || !auth.actor?.staff_id
  ) {
    throw new Error(
      "STAFF_MODE_REQUIRED",
    );
  }

  persistBrowserAuthSession(
    auth,
  );

  stopFreshnessPolling();

  state.dashboard = null;
  state.freshnessVersion = null;

  setDashboardStale(false);

  configureAppForAuthMode(
    "STAFF",
  );

  configureStaffReportScope(
    auth.lineGroups || [],
  );

  loginError.classList.add(
    "hidden",
  );

  showApp();

  selectTabUi(
    "review",
  );

  const freshness =
    $("#freshness");

  if (freshness) {
    freshness.textContent =
      "กำลังโหลดรายการตรวจ...";
  }

  try {
    await loadReviews();

    // Optional one-shot Code Audit -> existing Review bridge.
    // Server-side exact-message and current OPEN-session guards still apply.
    await openCodeAuditReviewTarget();

    if (freshness) {
      freshness.textContent =
        "พร้อมใช้งาน";
    }
  } catch (error) {
    if (freshness) {
      freshness.textContent =
        "โหลดรายการตรวจไม่สำเร็จ";
    }

    throw error;
  }
}


async function enterDashboardSession(
  auth,
) {
  if (
    auth.mode !== "DASHBOARD"
  ) {
    throw new Error(
      "DASHBOARD_MODE_REQUIRED",
    );
  }

  persistBrowserAuthSession(
    auth,
  );

  configureAppForAuthMode(
    "DASHBOARD",
  );

  hideReviewBadgeUntilLoaded();
  hideUnsendBadgeUntilLoaded();

  loginError.classList.add(
    "hidden",
  );

  showApp();

  await loadDashboard();

  startFreshnessPolling();
}


async function authenticateAndEnter(
  candidate,
) {
  const auth =
    await classifyAccessKey(
      candidate,
    );

  if (
    auth.mode === "STAFF"
  ) {
    await enterStaffSession(
      auth,
    );

    return true;
  }

  await enterDashboardSession(
    auth,
  );

  return true;
}


async function api(path, options = {}) {
  const headers =
    new Headers(
      options.headers || {},
    );

  if (!state.accessKey) {
    throw new Error(
      "UNAUTHORIZED",
    );
  }

  if (
    state.authMode === "DASHBOARD"
  ) {
    headers.set(
      "x-dashboard-key",
      state.accessKey,
    );

    headers.delete(
      "x-staff-key",
    );
  } else if (
    state.authMode === "STAFF"
  ) {
    headers.set(
      "x-staff-key",
      state.accessKey,
    );

    headers.delete(
      "x-dashboard-key",
    );
  } else {
    throw new Error(
      "AUTH_MODE_REQUIRED",
    );
  }

  if (options.body && !headers.has("content-type")) headers.set("content-type", "application/json");

  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({ ok: false, error: `HTTP_${response.status}` }));

  if (response.status === 401) {
    clearBrowserAuthSession();
    showLogin("Access Key ไม่ถูกต้อง");
    throw new Error("UNAUTHORIZED");
  }
  if (!response.ok || payload.ok === false) {
    const error = new Error(payload.error || `HTTP_${response.status}`);
    error.payload = payload;
    throw error;
  }
  return payload;
}

function showLogin(message = "") {
  loginView.classList.remove("hidden");
  appView.classList.add("hidden");
  loginError.textContent = message;
  loginError.classList.toggle("hidden", !message);
  setTimeout(() => accessKeyInput.focus(), 0);
}

function showApp() {
  loginView.classList.add("hidden");
  appView.classList.remove("hidden");
}

function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("hidden", "error-toast");
  if (isError) el.classList.add("error-toast");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add("hidden"), 3500);
}

function selectedQuery() {
  const date = businessDateInput.value;
  const selectedGroup = summaryGroupSelect.value;
  const group =
    selectedGroup && selectedGroup !== "ALL"
      ? selectedGroup
      : "";
  return `date=${encodeURIComponent(date)}&group=${encodeURIComponent(group)}`;
}

function setDashboardStale(stale) {
  state.dashboardStale = Boolean(stale);
  const banner = $("#staleBanner");
  if (banner) banner.classList.toggle("hidden", !state.dashboardStale);
  const confirm = $(".risk-transfer-confirm");
  if (confirm) confirm.disabled = state.dashboardStale;
  const bulkButton = $("#runBulkDistributionButton");
  if (bulkButton && state.dashboardStale) bulkButton.disabled = true;
  if (state.dashboardStale) clearTransferPreview("ข้อมูลเปลี่ยน กรุณาอัปเดต");
}

function stopFreshnessPolling() {
  if (state.freshnessTimer) clearInterval(state.freshnessTimer);
  state.freshnessTimer = null;
}

async function checkFreshness() {
  const freshnessSummaryGroup =
    summaryGroupSelect.value;

  if (
    !freshnessSummaryGroup
    || freshnessSummaryGroup === "ALL"
  ) {
    return;
  }

  if (document.hidden || !state.accessKey || !state.dashboard || state.freshnessPollBusy || state.dashboardStale) return;
  state.freshnessPollBusy = true;
  try {
    const payload = await api(`/api/dashboard-freshness?${selectedQuery()}`);
    if (state.freshnessVersion != null && payload.freshness?.version !== state.freshnessVersion) {
      const activeTab = $(".tab.active")?.dataset.tab;
      if (activeTab === "review") {
        // Keep the Review workbench stable while the operator is checking items.
        // Incoming LINE messages continue to be stored normally by the webhook.
        // Do not reload, reorder or stale the current Review screen.
      } else {
        // Incoming data must not rebuild the operator's screen automatically.
        // Mark the current snapshot stale and let the operator refresh when ready.
        setDashboardStale(true);
      }
    }
  } catch (error) {
    if (error.message !== "UNAUTHORIZED") console.warn("freshness check failed", error);
  } finally {
    state.freshnessPollBusy = false;
  }
}

function startFreshnessPolling() {
  stopFreshnessPolling();
  state.freshnessTimer = setInterval(checkFreshness, FRESHNESS_POLL_MS);
}

function renderMetrics(metrics) {
  const selectedGroup =
    summaryGroupSelect.value || "ALL";

  const lineGroupRows =
    (
      state.dashboard?.line_group_risk || []
    ).filter(
      (row) =>
        row.enabled !== false
        && (
          selectedGroup === "ALL"
          || row.summary_group_id === selectedGroup
        )
    );

  const sumLineGroup =
    (field) =>
      lineGroupRows.reduce(
        (sum, row) =>
          sum + Number(row[field] || 0),
        0
      );

  const useLineGroupModel =
    lineGroupRows.length > 0;

  const recommendedCut =
    useLineGroupModel
      ? sumLineGroup("recommended_cut_total")
      : Number(
          metrics.transfer_required_total || 0
        );

  const confirmedCut =
    useLineGroupModel
      ? sumLineGroup("confirmed_cut_total")
      : 0;

  const cards =
    useLineGroupModel
      ? [
          [
            "ยอดรับ",
            sumLineGroup("gross_received"),
            "",
          ],
          [
            "Risk Budget",
            sumLineGroup("risk_budget"),
            "",
          ],
          [
            "ต้องตัด",
            recommendedCut,
            recommendedCut > 0
              ? "alert"
              : "",
          ],
          [
            "ตัดแล้ว",
            confirmedCut,
            confirmedCut > 0
              ? "success"
              : "",
          ],
          [
            "คงเหลือ",
            sumLineGroup("retained_total"),
            "",
          ],
          [
            "รอตรวจ",
            Number(metrics.review_open || 0),
            Number(metrics.review_open || 0) > 0
              ? "attention"
              : "",
          ],
        ]
      : [
          [
            "ยอดรับ",
            metrics.gross_received,
            "",
          ],
          [
            "หลังหัก %",
            metrics.adjusted_received,
            "",
          ],
          [
            "Point สำรอง",
            metrics.risk_point_total,
            Number(metrics.excess_point_risk) > 0
              ? "alert"
              : "",
          ],
          [
            "ระดับที่รับได้",
            metrics.risk_budget,
            "",
          ],
          [
            "Point เกิน",
            metrics.excess_point_risk,
            Number(metrics.excess_point_risk) > 0
              ? "alert"
              : "",
          ],
          [
            "ควรตัด",
            metrics.distribution_point_pending
              ? "รอระบุ Point"
              : metrics.distribution_incomplete
                ? "คำนวณไม่สำเร็จ"
                : metrics.transfer_required_total,
            (
              !metrics.distribution_point_pending
              && !metrics.distribution_incomplete
              && Number(
                metrics.transfer_required_total || 0
              ) > 0
            )
              ? "alert"
              : "",
          ],
        ];

  $("#metrics").innerHTML =
    cards.map(
      ([label, value, tone]) => `
        <article class="metric ${tone}">
          <div class="label">
            ${escapeHtml(label)}
          </div>
          <div class="value">
            ${
              typeof value === "string"
                ? escapeHtml(value)
                : formatNumber(value)
            }
          </div>
        </article>
      `
    ).join("");

  $("#reviewBadge").textContent =
    formatNumber(metrics.review_open);

  $("#freshness").textContent =
    `ล่าสุด ${formatBangkokClock(metrics.last_event_at)}`
    + ` · ${formatNumber(metrics.messages_total)} ข้อความ`;
}

function groupName(id) {
  return state.dashboard?.summary_groups?.find((g) => g.id === id)?.name
    || state.settings?.summary_groups?.find((g) => g.id === id)?.name
    || id;
}

function riskClass(riskPct) {
  const risk = Number(riskPct || 0);
  if (risk >= 100) return "risk-critical";
  if (risk >= 80) return "risk-high";
  if (risk >= 60) return "risk-watch";
  return "risk-safe";
}

function categoryRiskFor(groupId, category) {
  return (state.dashboard?.category_risk || []).find((r) => r.summary_group_id === groupId && r.category === category) || null;
}

function overallRiskFor(groupId) {
  return (state.dashboard?.overall_risk || []).find((r) => r.summary_group_id === groupId) || null;
}

function riskPoolFor(groupId, riskPool = "MAIN") {
  return (state.dashboard?.risk_pools || []).find((r) => r.summary_group_id === groupId && r.risk_pool === riskPool) || null;
}

function distributionPlanFor(groupId, riskPool = "MAIN") {
  return (state.dashboard?.distribution_plans || []).find((r) => r.summary_group_id === groupId && (r.risk_pool || "MAIN") === riskPool) || null;
}

function distributionPlanCalculationFailed(groupId, riskPool = "MAIN") {
  return distributionPlanFor(groupId, riskPool)?.calculation_status === "LIMIT";
}

function anyDistributionPlanCalculationFailed(groupId) {
  return ["MAIN","H","L"].some((pool) => distributionPlanCalculationFailed(groupId, pool));
}

function distributionTransferLabel(groupId, riskPool = "MAIN") {
  const plan = distributionPlanFor(groupId, riskPool);

  if (
    plan?.calculation_status === "LIMIT"
  ) {
    return "คำนวณไม่สำเร็จ";
  }

  if (
    plan?.calculation_status === "NOT_READY"
  ) {
    return "รอระบุ Point";
  }

  return formatNumber(
    plan?.transfer_required_total || 0
  );
}

function riskPoolLabel(pool) {
  return pool === "H" ? "H" : pool === "L" ? "L" : "หมวดหลัก";
}

function categoryCodeLength(category) {
  if (["H","L"].includes(category)) return 1;
  if (["A","B"].includes(category)) return 2;
  return 3;
}

function warehouseLimitFor(destination) {
  return (state.dashboard?.warehouse_limits || []).find((r) => r.destination === destination && r.enabled !== false) || null;
}

function profileFor(category) {
  return (state.dashboard?.point_profiles || state.settlement?.point_profiles || []).find((r) => r.category === category) || null;
}

function codeRowsFor(groupId, category) {
  const rows = (state.dashboard?.risk_codes || []).filter((r) => r.summary_group_id === groupId && r.category === category);
  const map = new Map(rows.map((r) => [r.code, r]));
  if (["A", "B"].includes(category)) {
    for (let i = 0; i < 100; i += 1) {
      const code = String(i).padStart(2, "0");
      if (!map.has(code)) map.set(code, { summary_group_id: groupId, category, code, order_total: 0, adjusted_total: 0, point_exposure: 0, retained_point_exposure: 0, retained_quantity: 0, reserve_candidate: false, actual_special_point: false, promotion_factor_pct: 100, confirmed_cut: 0, available_to_cut: 0 });
    }
  }
  if (["H", "L"].includes(category)) {
    for (let i = 0; i < 10; i += 1) {
      const code = String(i);
      if (!map.has(code)) map.set(code, { summary_group_id: groupId, category, code, order_total: 0, adjusted_total: 0, point_exposure: 0, retained_point_exposure: 0, retained_quantity: 0, reserve_candidate: false, actual_special_point: false, promotion_factor_pct: 100, confirmed_cut: 0, available_to_cut: 0 });
    }
  }
  return [...map.values()]
    .filter((row) => ["A", "B", "H", "L"].includes(category) || Number(row.order_total) > 0)
    .sort((a, b) => Number(b.order_total) - Number(a.order_total) || String(a.code).localeCompare(String(b.code)));
}

function promotionFactorForSummaryCode(
  summaryGroupId,
  category,
  code
) {
  if (!summaryGroupId) return 100;

  const row = (
    state.dashboard?.risk_codes || []
  ).find(
    (item) =>
      item.summary_group_id === summaryGroupId
      && item.category === category
      && String(item.code) === String(code)
  );

  return Number(
    row?.promotion_factor_pct ?? 100
  );
}


function promotionCodeClass(factor) {
  const pct = Number(factor ?? 100);

  return Number.isFinite(pct) && pct < 100
    ? "promotion-code-row"
    : "";
}


function promotionCodeCue(factor) {
  const pct = Number(factor ?? 100);

  if (!Number.isFinite(pct) || pct >= 100) {
    return "";
  }

  return `<small
    class="promotion-code-cue"
    title="Promotion ${formatNumber(pct)}%"
  >${formatNumber(pct)}%</small>`;
}


function renderRankedOverflow(rowHtml) {
  if (!rowHtml.length) return "";

  return `<details class="ranked-overflow">
    <summary>ดูอีก ${formatNumber(rowHtml.length)} รหัส</summary>
    <div class="ranked-overflow-list">${rowHtml.join("")}</div>
  </details>`;
}

function renderCategoryColumn(groupId, category) {
  const risk = categoryRiskFor(groupId, category);
  const profile = profileFor(category);
  const rows = codeRowsFor(groupId, category);
  const maxQty = Math.max(1, ...rows.map((r) => Number(r.order_total || 0)));
  const overall = overallRiskFor(groupId);
  const orderShare = Number(overall?.gross_received || 0) > 0 ? Number(risk?.order_total || 0) / Number(overall.gross_received) * 100 : 0;
  const useActual = overall?.risk_mode === "ACTUAL";
  const pointValue = useActual ? Number(risk?.actual_point || 0) : Number(risk?.point_reserve || 0);
  const categorySafe = Number(risk?.adjusted_total || 0) - pointValue;
  const categoryRiskPct = Number(risk?.adjusted_total || 0) > 0 ? pointValue / Number(risk.adjusted_total) * 100 : (pointValue > 0 ? 100 : 0);
  const header = `<div class="board-column-head ${riskClass(categoryRiskPct)}">
    <div class="category-title"><strong>${escapeHtml(category)}</strong><span>×${formatNumber(profile?.special_multiplier || risk?.special_multiplier || 0)} · ${useActual ? `Point ${formatNumber(risk?.actual_selected_count || 0)} รหัส` : `สำรอง ${formatNumber(profile?.max_special_codes || risk?.max_special_codes || 0)} รหัส`}</span></div>
    <div class="category-risk-mini"><span>รับ ${formatNumber(risk?.order_total || 0)}</span><span>หลังหัก ${formatNumber(risk?.adjusted_total || 0)}</span><span>Point ${formatNumber(pointValue)}</span><strong>เสี่ยง ${formatNumber(categoryRiskPct)}%</strong></div>
  </div>`;
  const renderedRows = rows.map((row) => {
    const qty = Number(row.order_total || 0);
    const width = qty > 0 ? Math.max(3, qty / maxQty * 100) : 0;
    const promotionFactor =
      promotionFactorForSummaryCode(
        groupId,
        category,
        row.code
      );
    const promotionClass =
      promotionCodeClass(promotionFactor);
    const promotionCue =
      promotionCodeCue(promotionFactor);
    const reserve = row.reserve_candidate && qty > 0 ? `<span class="reserve-badge">สำรอง</span>` : "";
    const actual = row.actual_special_point ? `<span class="point-badge">★ Point จริง</span>` : "";
    return `<div class="board-code-row ${promotionClass} ${qty === 0 ? "zero" : ""} ${row.reserve_candidate ? "reserve" : ""} ${row.actual_special_point ? "actual" : ""}">
      <div class="board-code-main"><strong>${escapeHtml(row.code)}${promotionCue}</strong><span>${formatNumber(qty)}</span></div>
      <div class="board-code-badges">${actual}${reserve}${Number(row.confirmed_cut||0)>0?`<span class="promo-badge">คงคลัง ${formatNumber(row.retained_quantity ?? row.available_to_cut ?? 0)}</span>`:""}</div>
      <div class="qty-track"><div class="qty-fill" style="width:${width}%"></div></div>
    </div>`;
  });
  const primaryRows = renderedRows.slice(0, 20);
  const overflowRows = renderedRows.slice(20);
  const list = renderedRows.length
    ? `${primaryRows.join("")}${renderRankedOverflow(overflowRows)}`
    : `<div class="empty compact">ยังไม่มีออเดอร์</div>`;
  return `<section class="board-column summary-ranked-column">${header}<div class="board-code-list">${list}</div></section>`;
}

function renderOneDigitSummaryCategory(groupId, category) {
  const rows = codeRowsFor(groupId, category);
  const risk = categoryRiskFor(groupId, category);
  const pool = riskPoolFor(groupId, category);
  const profile = profileFor(category);
  const configured = Number(profile?.special_multiplier || 0) > 0;
  const plan = distributionPlanFor(groupId, category);
  const list = rows.map((row) => {
    const qty = Number(row.order_total || 0);
    const retained = Number(row.retained_quantity ?? row.available_to_cut ?? qty);
    const promotionFactor =
      promotionFactorForSummaryCode(
        groupId,
        category,
        row.code
      );
    const promotionClass =
      promotionCodeClass(promotionFactor);
    const promotionCue =
      promotionCodeCue(promotionFactor);
    return `<div class="one-digit-code ${promotionClass} ${qty === 0 ? "zero" : ""} ${row.reserve_candidate ? "reserve" : ""} ${row.actual_special_point ? "actual" : ""}">
      <strong>${escapeHtml(category)}${escapeHtml(row.code)}${promotionCue}</strong>
      <span>${formatNumber(qty)}</span>
      ${Number(row.confirmed_cut || 0) > 0 ? `<small>คง ${formatNumber(retained)}</small>` : row.actual_special_point ? `<small>★ Point</small>` : row.reserve_candidate ? `<small>สำรอง</small>` : `<small></small>`}
    </div>`;
  }).join("");
  return `<section class="one-digit-category ${pool?.excess_point_risk > 0 ? "risk-active" : ""}">
    <div class="one-digit-head">
      <div><strong>${escapeHtml(category)}</strong></div>
      <div class="one-digit-head-metrics">
        <span>${configured ? `×${formatNumber(profile?.special_multiplier || 0)}` : "ตั้งตัวคูณ"}</span>
        <span>รับ ${formatNumber(pool?.gross_received || 0)}</span>
        ${configured ? `<span>Point ${formatNumber(pool?.risk_point_total || 0)}</span><strong>ควรตัด ${distributionTransferLabel(groupId, category)}</strong>` : `<strong>ยังไม่คำนวณ Risk</strong>`}
      </div>
    </div>
    <div class="one-digit-code-grid">${list}</div>
  </section>`;
}

function renderOneDigitSummaryPair(groupId) {
  const hasRows = ["H","L"].some((category) => codeRowsFor(groupId, category).some((row) => Number(row.order_total || 0) > 0));
  const configured = ["H","L"].some((category) => Number(profileFor(category)?.special_multiplier || 0) > 0);
  if (!hasRows && !configured) return "";
  return `<div class="one-digit-board">${["H","L"].map((category) => renderOneDigitSummaryCategory(groupId, category)).join("")}</div>`;
}

function renderGroupBoard(groupId) {
  const overall = overallRiskFor(groupId);
  const gRows = codeRowsFor(groupId, "G");
  return `<section class="summary-group-board">
    <div class="group-risk-header ${riskClass(overall?.risk_pct)}">
      <div><h3>${escapeHtml(groupName(groupId))}</h3><span>${overall?.risk_mode === "ACTUAL" ? "Point จริง" : "Point สำรอง"}</span></div>
      <div class="group-risk-summary">
        <div class="group-risk-metrics"><span>รับ <strong>${formatNumber(overall?.gross_received || 0)}</strong></span><span>หลังหัก <strong>${formatNumber(overall?.adjusted_received || 0)}</strong></span><span>Point <strong>${formatNumber(overall?.risk_point_total || 0)}</strong></span><span>ควรตัด <strong>${distributionTransferLabel(groupId, "MAIN")}</strong></span></div>
        <details class="group-risk-details"><summary>ดูรายละเอียด</summary><div><span>ยอมขาดทุน <strong>${formatNumber(overall?.point_loss_tolerance || 0)}</strong></span><span>รับได้ <strong>${formatNumber(overall?.risk_budget || 0)}</strong></span><span>Point เกิน <strong>${formatNumber(overall?.excess_point_risk || 0)}</strong></span><span>เสี่ยง <strong>${formatNumber(overall?.risk_pct || 0)}%</strong></span></div></details>
      </div>
    </div>
    <div class="four-column-board">${["A","B","E","F"].map((c) => renderCategoryColumn(groupId,c)).join("")}</div>
    ${gRows.length ? `<div class="g-board"><div class="category-heading"><h3>หมวด G</h3><span>×${formatNumber(profileFor("G")?.special_multiplier || 20)} · สูงสุด ${formatNumber(profileFor("G")?.max_special_codes || 4)} รหัส</span></div><div class="g-code-grid">${gRows.map((row)=>`<div class="g-code ${promotionCodeClass(promotionFactorForSummaryCode(groupId, "G", row.code))} ${row.reserve_candidate?"reserve":""} ${row.actual_special_point?"actual":""}"><strong>G${escapeHtml(row.code)}${promotionCodeCue(promotionFactorForSummaryCode(groupId, "G", row.code))}</strong><span>${formatNumber(row.order_total)}</span>${row.actual_special_point?`<em>★</em>`:row.reserve_candidate?`<em>สำรอง</em>`:""}</div>`).join("")}</div></div>` : ""}
    ${renderOneDigitSummaryPair(groupId)}
  </section>`;
}

function renderSummary() {
  const board = $("#summaryBoard");
  if (!state.dashboard?.settlement_session) { board.innerHTML = `<div class="empty">ยังไม่ได้เปิดยอด</div>`; return; }
  const groups = (state.dashboard.overall_risk || []).map((r) => r.summary_group_id);
  if (!groups.length) {
    const candidate = summaryGroupSelect.value !== "ALL" ? [summaryGroupSelect.value] : (state.dashboard.summary_groups || []).map((g) => g.id);
    board.innerHTML = candidate.map(renderGroupBoard).join("") || `<div class="empty">ยังไม่มีออเดอร์ในชุดยอดปัจจุบัน</div>`;
    return;
  }
  board.innerHTML = [...new Set(groups)].map(renderGroupBoard).join("");
}


function transferRoundMap() {
  const map = new Map();
  for (const batch of state.allocationHistory || []) {
    for (const item of batch.items || []) {
      const key = `${batch.summary_group_id}|${item.category}|${item.code}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({
        batch_number: Number(batch.batch_number || 0),
        destination: batch.destination || "-",
        quantity: Number(item.quantity || 0),
        confirmed_at: batch.confirmed_at || null,
      });
    }
  }
  for (const rows of map.values()) {
    rows.sort((a, b) => a.batch_number - b.batch_number || String(a.confirmed_at || "").localeCompare(String(b.confirmed_at || "")));
  }
  return map;
}

function renderPostCutCategoryColumn(groupId, category, roundsByCode) {
  const allRows = codeRowsFor(groupId, category);
  const rows = allRows.filter(
    (row) =>
      Number(row.order_total || 0) > 0
      || Number(row.confirmed_cut || 0) > 0
  );

  const transferredTotal = allRows.reduce(
    (sum, row) =>
      sum + Number(row.confirmed_cut || 0),
    0
  );

  const receivedTotal = allRows.reduce(
    (sum, row) =>
      sum + Number(row.order_total || 0),
    0
  );

  const retainedTotal = allRows.reduce(
    (sum, row) =>
      sum + Number(
        row.retained_quantity
        ?? row.available_to_cut
        ?? row.order_total
        ?? 0
      ),
    0
  );

  const categoryRounds = new Set();

  for (const row of allRows) {
    for (
      const round of
      roundsByCode.get(
        `${groupId}|${category}|${row.code}`
      ) || []
    ) {
      categoryRounds.add(
        round.batch_number
      );
    }
  }

  const header = `<div class="board-column-head postcut-column-head">
    <div class="category-title">
      <strong>${escapeHtml(category)}</strong>
      <span>
        ตัด ${formatNumber(transferredTotal)}
        · ${formatNumber(categoryRounds.size)} รอบ
      </span>
    </div>
    <div class="category-risk-mini">
      <span>รับ ${formatNumber(receivedTotal)}</span>
      <span>ตัด ${formatNumber(transferredTotal)}</span>
      <span>คง ${formatNumber(retainedTotal)}</span>
    </div>
  </div>`;

  const topCodes = new Set(
    rows
      .slice(0, 20)
      .map((row) => String(row.code))
  );

  const renderedRows = rows.map((row) => {
    const qty = Number(row.order_total || 0);
    const cut = Number(row.confirmed_cut || 0);

    const retained = Number(
      row.retained_quantity
      ?? row.available_to_cut
      ?? Math.max(0, qty - cut)
    );

    const rounds =
      roundsByCode.get(
        `${groupId}|${category}|${row.code}`
      ) || [];

    const top =
      topCodes.has(String(row.code));

    // Transaction safety:
    // any code actually cut must remain visible
    // even when it falls outside Top 20.
    const visible =
      top || cut > 0;

    const roundHtml =
      rounds.length
        ? `<details class="postcut-round-details">
            <summary>
              ${formatNumber(rounds.length)} รอบ
            </summary>
            <div class="postcut-rounds">
              ${rounds.map(
                (round) =>
                  `<span class="round-chip">
                    #${formatNumber(round.batch_number)}
                    ${escapeHtml(round.destination)}
                    ${formatNumber(round.quantity)}
                  </span>`
              ).join("")}
            </div>
          </details>`
        : "";

    const promotionFactor =
      promotionFactorForSummaryCode(
        groupId,
        category,
        row.code
      );
    const promotionClass =
      promotionCodeClass(promotionFactor);
    const promotionCue =
      promotionCodeCue(promotionFactor);

    const html = `<div class="board-code-row postcut-code-row postcut-summary-row ${promotionClass} ${qty === 0 ? "zero" : ""} ${cut > 0 ? "has-cut" : ""}">
      <div class="postcut-summary-main">
        <strong class="postcut-code">
          ${escapeHtml(row.code)}${promotionCue}
        </strong>

        <span class="postcut-received">
          ${formatNumber(qty)}
        </span>

        <span class="postcut-cut">
          ${cut > 0 ? formatNumber(cut) : "—"}
        </span>

        <strong class="postcut-retained">
          ${formatNumber(retained)}
        </strong>
      </div>

      ${roundHtml}
    </div>`;

    return {
      html,
      top,
      visible,
      cut,
    };
  });

  const primaryRows =
    renderedRows
      .filter((row) => row.visible)
      .map((row) => row.html);

  const overflowRows =
    renderedRows
      .filter((row) => !row.visible)
      .map((row) => row.html);

  const tableHead = `
    <div class="postcut-table-head">
      <span>รหัส</span>
      <span>รับ</span>
      <span>ตัด</span>
      <span>คง</span>
    </div>
  `;

  const list =
    renderedRows.length
      ? `
          ${tableHead}
          ${primaryRows.join("")}
          ${renderRankedOverflow(
            overflowRows
          )}
        `
      : `<div class="empty compact">
          ยังไม่มีรายการ
        </div>`;

  return `<section class="board-column postcut-board-column">
    ${header}
    <div class="board-code-list">
      ${list}
    </div>
  </section>`;
}

function renderPostCutGroupBoard(groupId, roundsByCode) {
  const rows = (state.dashboard?.risk_codes || []).filter((row) => row.summary_group_id === groupId);
  const received = rows.reduce((sum, row) => sum + Number(row.order_total || 0), 0);
  const transferred = rows.reduce((sum, row) => sum + Number(row.confirmed_cut || 0), 0);
  const retained = rows.reduce((sum, row) => sum + Number(row.retained_quantity ?? row.available_to_cut ?? row.order_total ?? 0), 0);
  const groupBatches = (state.allocationHistory || []).filter((batch) => batch.summary_group_id === groupId);
  const cutCodes = rows.filter((row) => Number(row.confirmed_cut || 0) > 0).length;
  const gRows = codeRowsFor(groupId, "G");

  return `<section class="summary-group-board postcut-summary-board">
    <div class="group-risk-header postcut-group-header">
      <div><h3>${escapeHtml(groupName(groupId))}</h3><span>หลังตัดยอด</span></div>
      <div class="group-risk-summary"><div class="group-risk-metrics"><span>รับ <strong>${formatNumber(received)}</strong></span><span>ตัด <strong>${formatNumber(transferred)}</strong></span><span>คง <strong>${formatNumber(retained)}</strong></span><span>รอบ <strong>${formatNumber(groupBatches.length)}</strong></span><span>รหัส <strong>${formatNumber(cutCodes)}</strong></span></div></div>
    </div>
    <div class="four-column-board">${["A","B","E","F"].map((category) => renderPostCutCategoryColumn(groupId, category, roundsByCode)).join("")}</div>
    ${gRows.length ? `<div class="g-board postcut-g-board"><div class="category-heading"><h3>หมวด G</h3><span>หลังตัดยอด</span></div><div class="g-code-grid">${gRows.map((row) => {
      const qty = Number(row.order_total || 0);
      const cut = Number(row.confirmed_cut || 0);
      const retainedQty = Number(row.retained_quantity ?? row.available_to_cut ?? Math.max(0, qty-cut));
      const rounds = roundsByCode.get(`${groupId}|G|${row.code}`) || [];
      const promotionFactor =
        promotionFactorForSummaryCode(
          groupId,
          "G",
          row.code
        );
      return `<div class="g-code postcut-g-code ${promotionCodeClass(promotionFactor)} ${cut > 0 ? "has-cut" : ""}"><strong>G${escapeHtml(row.code)}${promotionCodeCue(promotionFactor)}</strong><span>คง ${formatNumber(retainedQty)}</span><em>รับ ${formatNumber(qty)} · ตัด ${formatNumber(cut)}</em>${rounds.length ? `<small>${rounds.map((round) => `#${formatNumber(round.batch_number)} ${escapeHtml(round.destination)} ${formatNumber(round.quantity)}`).join(" · ")}</small>` : ""}</div>`;
    }).join("")}</div></div>` : ""}
    <div class="one-digit-board postcut-one-digit-board">${["H","L"].map((category) => renderPostCutCategoryColumn(groupId, category, roundsByCode)).join("")}</div>
  </section>`;
}

function renderAfterCut() {
  const board = $("#postCutBoard");
  if (!board) return;
  if (!state.dashboard?.settlement_session) {
    board.innerHTML = `<div class="empty">ยังไม่ได้เปิดยอด</div>`;
    return;
  }
  const roundsByCode = transferRoundMap();
  const selected = summaryGroupSelect.value || "ALL";
  const groups = selected !== "ALL"
    ? [selected]
    : [...new Set((state.dashboard?.overall_risk || []).map((row) => row.summary_group_id))];
  const fallback = groups.length ? groups : (state.dashboard?.summary_groups || []).map((group) => group.id);
  board.innerHTML = fallback.map((groupId) => renderPostCutGroupBoard(groupId, roundsByCode)).join("") || `<div class="empty">ยังไม่มีข้อมูล</div>`;
}

function clearTransferPreview(message = "") {
  state.transferPreview = null;
  state.bulkDistributionPreview = null;
  const root = $("#transferPreview");
  if (!root) return;
  root.innerHTML = message ? `<div class="preview-box warn">${escapeHtml(message)}</div>` : "";
}

function recommendationMapFor(groupId, riskPool = "MAIN") {
  return new Map((distributionPlanFor(groupId, riskPool)?.recommendations || []).map((row) => [`${row.category}|${row.code}`, row]));
}


function allocationLineGroupsFor(groupId) {
  if (!groupId || groupId === "ALL") return [];

  return (state.dashboard?.line_group_risk || [])
    .filter(
      (row) =>
        row.summary_group_id === groupId
        && row.enabled !== false
    )
    .sort(
      (a, b) =>
        String(a.line_group_name || a.line_group_id)
          .localeCompare(
            String(b.line_group_name || b.line_group_id)
          )
    );
}


function allocationLineGroupRiskFor(lineGroupId) {
  if (!lineGroupId) return null;

  return (
    state.dashboard?.line_group_risk || []
  ).find(
    (row) =>
      row.line_group_id === lineGroupId
  ) || null;
}


function lineGroupDistributionPlanFor(
  lineGroupId,
  riskPool = "MAIN"
) {
  if (!lineGroupId) return null;

  return (
    state.dashboard?.line_group_distribution_plans || []
  ).find(
    (row) =>
      row.line_group_id === lineGroupId
      && (row.risk_pool || "MAIN") === riskPool
  ) || null;
}


function lineGroupRecommendationMapFor(
  lineGroupId,
  riskPool = "MAIN"
) {
  return new Map(
    (
      lineGroupDistributionPlanFor(
        lineGroupId,
        riskPool
      )?.recommendations || []
    ).map(
      (row) => [
        `${row.category}|${row.code}`,
        row,
      ]
    )
  );
}


function lineGroupCodeRowsFor(
  lineGroupId,
  category
) {
  const risk =
    allocationLineGroupRiskFor(lineGroupId);

  const rows = (
    state.dashboard?.line_group_risk_codes || []
  ).filter(
    (row) =>
      row.line_group_id === lineGroupId
      && row.category === category
  );


  const map = new Map(
    rows.map(
      (row) => [row.code, row]
    )
  );


  // Preserve full 00–99 board for A/B.
  if (["A", "B"].includes(category)) {
    for (let i = 0; i < 100; i += 1) {
      const code =
        String(i).padStart(2, "0");

      if (!map.has(code)) {
        map.set(code, {
          line_group_id:
            lineGroupId,

          summary_group_id:
            risk?.summary_group_id,

          category,
          code,

          order_total:
            0,

          confirmed_cut:
            0,

          retained_quantity:
            0,

          effective_multiplier:
            Number(
              profileFor(category)
                ?.special_multiplier || 0
            ),

          retention_limit:
            0,

          recommended_cut:
            0,

          recommended_point_reduction:
            0,

          retention_status:
            "SAFE",

          confirmed_cut_exceeds_order_total:
            false,
        });
      }
    }
  }


  // Preserve H0–H9 / L0–L9 board.
  if (["H", "L"].includes(category)) {
    for (let i = 0; i < 10; i += 1) {
      const code =
        String(i);

      if (!map.has(code)) {
        map.set(code, {
          line_group_id:
            lineGroupId,

          summary_group_id:
            risk?.summary_group_id,

          category,
          code,

          order_total:
            0,

          confirmed_cut:
            0,

          retained_quantity:
            0,

          effective_multiplier:
            Number(
              profileFor(category)
                ?.special_multiplier || 0
            ),

          retention_limit:
            0,

          recommended_cut:
            0,

          recommended_point_reduction:
            0,

          retention_status:
            "SAFE",

          confirmed_cut_exceeds_order_total:
            false,
        });
      }
    }
  }


  return [...map.values()]
    .sort(
      (a, b) => {
        const orderDifference =
          Number(b.order_total || 0)
          - Number(a.order_total || 0);

        if (orderDifference !== 0) {
          return orderDifference;
        }

        return String(a.code)
          .localeCompare(String(b.code));
      }
    );
}


function syncAllocationLineGroupOptions(groupId) {
  if (!allocationLineGroupSelect) return;

  const previous =
    allocationLineGroupSelect.value;

  const rows =
    allocationLineGroupsFor(groupId);


  allocationLineGroupSelect.innerHTML =
    `<option value="">เลือก LINE Group</option>`;


  for (const row of rows) {
    const option =
      document.createElement("option");

    option.value =
      row.line_group_id;

    option.textContent =
      `${row.line_group_name || row.line_group_id}`
      + (
        Number(row.gross_received || 0) > 0
          ? ` · ${formatNumber(row.gross_received)}`
          : ""
      );

    allocationLineGroupSelect.append(option);
  }


  allocationLineGroupSelect.disabled =
    !groupId
    || groupId === "ALL"
    || rows.length === 0;


  // Keep current selection if still valid.
  if (
    previous
    && rows.some(
      (row) =>
        row.line_group_id === previous
    )
  ) {
    allocationLineGroupSelect.value =
      previous;

    return;
  }


  // If only one LINE Group exists, select it automatically.
  if (rows.length === 1) {
    allocationLineGroupSelect.value =
      rows[0].line_group_id;

    return;
  }


  allocationLineGroupSelect.value = "";
}


function lineGroupAllocationBlockReason(
  lineGroupId
) {
  const risk =
    allocationLineGroupRiskFor(lineGroupId);

  if (!risk) {
    return "LINE_GROUP_NOT_READY";
  }


  if (risk.enabled === false) {
    return "LINE_GROUP_DISABLED";
  }


  if (
    risk.risk_status === "DATA_INTEGRITY_ERROR"
    || Number(risk.over_cut_code_count || 0) > 0
  ) {
    return "DATA_INTEGRITY_ERROR";
  }


  if (
    risk.risk_model !== "CATEGORY_RETENTION"
  ) {
    return "RISK_MODEL_NOT_READY";
  }


  // WAITING_FIRST_BAND is a valid read state.
  // It simply has no cut recommendation yet.
  if (
    risk.calculation_status === "WAITING_FIRST_BAND"
  ) {
    return null;
  }


  if (
    risk.calculation_status !== "READY"
  ) {
    return (
      risk.calculation_status
      || "NOT_READY"
    );
  }


  const plans =
    ["MAIN", "H", "L"]
      .map(
        (pool) =>
          lineGroupDistributionPlanFor(
            lineGroupId,
            pool
          )
      )
      .filter(Boolean);


  if (
    plans.some(
      (plan) =>
        plan.calculation_status
        === "DATA_INTEGRITY_ERROR"
    )
  ) {
    return "DATA_INTEGRITY_ERROR";
  }


  if (
    plans.some(
      (plan) =>
        plan.calculation_status
        === "UNCONFIGURED"
    )
  ) {
    return "UNCONFIGURED";
  }


  if (
    plans.some(
      (plan) =>
        ![
          "READY",
          "WAITING_FIRST_BAND",
        ].includes(plan.calculation_status)
    )
  ) {
    return "NOT_READY";
  }


  // A missing/incomplete plan is not evidence of zero required cuts.
  // Incident Dashboard intentionally omits all these plan rows.
  if (
    plans.length !== 3
    || plans.some(
      (plan) =>
        plan.transfer_required_total == null
        || !Number.isFinite(
          Number(plan.transfer_required_total)
        )
        || Number(plan.transfer_required_total) < 0
    )
  ) {
    return "RISK_PLAN_UNAVAILABLE";
  }


  return null;
}


function lineGroupAllocationRequired(
  lineGroupId
) {
  return ["MAIN", "H", "L"].reduce(
    (sum, pool) => {
      const value =
        lineGroupDistributionPlanFor(
          lineGroupId,
          pool
        )?.transfer_required_total;

      // Integrity state uses null deliberately.
      if (value == null) {
        return sum;
      }

      return sum + Number(value || 0);
    },
    0
  );
}


function selectedRecommendedCodes() {
  return $$(".allocation-code-select:checked").map((input) => ({
    category: input.dataset.category,
    code: input.dataset.code,
    risk_pool: input.dataset.pool || "MAIN",
    line_group_id: input.dataset.lineGroup || "",
  }));
}

function selectedWarehouseNames() {
  return $$(".warehouse-choice-input:checked").map((input) => input.value);
}

function setRecommendedSelection(checked) {
  $$(".allocation-code-select").forEach((input) => { input.checked = checked; });
  updateBulkDistributionSummary(true);
}

function persistWarehouseSelection() {
  const selected = selectedWarehouseNames();
  sessionStorage.setItem("lineOrderDistributionWarehouses", JSON.stringify(selected));
}

function savedWarehouseSelection(warehouses) {
  let saved = [];
  try { saved = JSON.parse(sessionStorage.getItem("lineOrderDistributionWarehouses") || "[]"); } catch {}
  const enabled = new Set((warehouses || []).map((row) => row.destination));
  const valid = (Array.isArray(saved) ? saved : []).filter((name) => enabled.has(name));
  return valid.length ? new Set(valid) : new Set((warehouses || []).map((row) => row.destination));
}

function renderWarehouseChoices(
  warehouses,
  { showMissingWarning = true } = {},
) {
  const root = $("#warehouseChoices");
  if (!root) return;
  if (!warehouses.length) {
    root.innerHTML = showMissingWarning
      ? `<div class="risk-notice">ยังไม่มีคลังปลายทางที่เปิดใช้งาน ไปที่ <strong>ตั้งค่า → ลิมิตคลังต่อรอบ</strong></div>`
      : "";
    return;
  }
  const selected = savedWarehouseSelection(warehouses);
  root.innerHTML = warehouses.map((row) => `<label class="warehouse-choice">
    <input class="warehouse-choice-input" type="checkbox" value="${escapeHtml(row.destination)}" ${selected.has(row.destination) ? "checked" : ""} />
    <span><strong>${escapeHtml(row.destination)}</strong><small>สูงสุด ${formatNumber(row.max_batch_quantity)} / รอบ</small></span>
  </label>`).join("");
  $$(".warehouse-choice-input").forEach((input) => input.addEventListener("change", () => {
    persistWarehouseSelection();
    clearTransferPreview();
    updateBulkDistributionSummary(false);
  }));
}

function renderAllocationCategoryColumn(groupId, category, riskPool = "MAIN") {
  const profile = profileFor(category);
  const risk = categoryRiskFor(groupId, category);
  const recommendations = recommendationMapFor(groupId, riskPool);
  const rows = codeRowsFor(groupId, category);
  const maxQty = Math.max(1, ...rows.map((r) => Number(r.order_total || 0)));
  const recommendedTotal = rows.reduce((sum, row) => sum + Number(recommendations.get(`${category}|${row.code}`)?.recommended_transfer || 0), 0);
  const header = `<div class="board-column-head ${riskClass(risk?.reserve_risk_pct || 0)}">
    <div class="category-title"><strong>${escapeHtml(category)}</strong><span>×${formatNumber(profile?.special_multiplier || risk?.special_multiplier || 0)} · ควรตัด ${formatNumber(recommendedTotal)}</span></div>
    <div class="category-risk-mini"><span>รับ ${formatNumber(risk?.order_total || 0)}</span><span>หลังหัก ${formatNumber(risk?.adjusted_total || 0)}</span><span>Point ${formatNumber(risk?.point_reserve || 0)}</span></div>
  </div>`;
  const list = rows.map((row) => {
    const qty = Number(row.order_total || 0);
    const retained = Number(row.retained_quantity ?? row.available_to_cut ?? 0);
    const rec = recommendations.get(`${category}|${row.code}`);
    const recommended = Math.min(retained, Number(rec?.recommended_transfer || 0));
    const width = qty > 0 ? Math.max(3, qty / maxQty * 100) : 0;
    const promo = Number(row.promotion_factor_pct ?? 100) < 100 ? `<span class="promo-badge">PROMO ${formatNumber(row.promotion_factor_pct)}%</span>` : "";
    const reserve = row.reserve_candidate && qty > 0 ? `<span class="reserve-badge">สำรอง</span>` : "";
    const transferred = Number(row.confirmed_cut || 0) > 0 ? `<span class="promo-badge">ส่งแล้ว ${formatNumber(row.confirmed_cut)}</span>` : "";
    return `<label class="board-code-row allocation-code-row ${qty === 0 ? "zero" : ""} ${recommended > 0 ? "recommended" : ""} ${row.reserve_candidate ? "reserve" : ""}">
      <div class="allocation-code-check">
        ${recommended > 0 ? `<input class="allocation-code-select" type="checkbox" checked data-pool="${escapeHtml(riskPool)}" data-category="${escapeHtml(category)}" data-code="${escapeHtml(row.code)}" aria-label="เลือก ${escapeHtml(category)}${escapeHtml(row.code)}" />` : `<span class="allocation-code-spacer"></span>`}
      </div>
      <div class="allocation-code-content">
        <div class="board-code-main"><strong>${escapeHtml(row.code)}</strong><span>${formatNumber(qty)}</span></div>
        <div class="board-code-badges">${reserve}${promo}${transferred}</div>
        <div class="allocation-code-meta"><span>คง ${formatNumber(retained)}</span>${recommended > 0 ? `<strong>ตัด ${formatNumber(recommended)}</strong>` : `<span>—</span>`}</div>
        <div class="qty-track"><div class="qty-fill" style="width:${width}%"></div></div>
      </div>
    </label>`;
  }).join("");
  return `<section class="board-column allocation-board-column">${header}<div class="board-code-list">${list}</div></section>`;
}


function updateBulkDistributionSummary(
  invalidatePreview = true
) {
  const groupId =
    summaryGroupSelect.value;

  const lineGroupId =
    allocationLineGroupSelect?.value || "";

  const root =
    $("#bulkDistributionSummary");

  const button =
    $("#runBulkDistributionButton");


  if (
    !groupId
    || groupId === "ALL"
  ) {
    root.className =
      "transfer-selection-bar";

    root.innerHTML =
      `<span>ตัดยอด</span><strong>เลือกกลุ่มสรุป</strong>`;

    button.disabled = true;

    if (invalidatePreview) {
      clearTransferPreview();
    }

    return;
  }


  if (!lineGroupId) {
    root.className =
      "transfer-selection-bar";

    root.innerHTML =
      `<span>ตัดยอด</span><strong>เลือก LINE Group</strong>`;

    button.disabled = true;

    if (invalidatePreview) {
      clearTransferPreview();
    }

    return;
  }


  const risk =
    allocationLineGroupRiskFor(
      lineGroupId
    );

  const blockReason =
    lineGroupAllocationBlockReason(
      lineGroupId
    );


  if (blockReason) {
    const label = {
      DATA_INTEGRITY_ERROR:
        "ข้อมูลตัดยอดไม่สอดคล้อง",

      LINE_GROUP_DISABLED:
        "LINE Group ถูกปิดใช้งาน",

      UNCONFIGURED:
        "ยังตั้งค่าไม่ครบ",

      NOT_READY:
        "ยังคำนวณไม่ได้",

      RISK_MODEL_NOT_READY:
        "โมเดล Risk ยังไม่พร้อม",

      LINE_GROUP_NOT_READY:
        "ยังไม่มีข้อมูล LINE Group",

      RISK_PLAN_UNAVAILABLE:
        "รอข้อมูลแผนตัดยอด",
    }[blockReason] || blockReason;


    root.className =
      "transfer-selection-bar over";

    root.innerHTML =
      `<span>${escapeHtml(
        risk?.line_group_name
        || lineGroupId
      )}</span><strong>${escapeHtml(label)}</strong>`;

    button.disabled = true;

    if (invalidatePreview) {
      clearTransferPreview();
    }

    return;
  }


  const codes =
    selectedRecommendedCodes();

  const warehouses =
    selectedWarehouseNames();


  const wrongLineGroup =
    codes.some(
      (item) =>
        item.line_group_id
        && item.line_group_id !== lineGroupId
    );


  if (wrongLineGroup) {
    root.className =
      "transfer-selection-bar over";

    root.innerHTML =
      `<span>ข้อมูลเปลี่ยน</span><strong>โหลดใหม่ก่อนตัดยอด</strong>`;

    button.disabled = true;

    if (invalidatePreview) {
      clearTransferPreview();
    }

    return;
  }


  const selectedQty =
    codes.reduce(
      (sum, item) =>
        sum
        + Number(
          lineGroupRecommendationMapFor(
            lineGroupId,
            item.risk_pool
          ).get(
            `${item.category}|${item.code}`
          )?.recommended_transfer || 0
        ),
      0
    );


  const required =
    lineGroupAllocationRequired(
      lineGroupId
    );


  if (
    risk?.calculation_status === "WAITING_FIRST_BAND"
  ) {
    root.className =
      "transfer-selection-bar";

    root.innerHTML =
      `<span>ยังไม่ถึงรอบคำนวณ</span>`
      + `<strong>รออีก ${formatNumber(
        risk.amount_to_next_band || 0
      )}</strong>`;

  } else if (!required) {
    root.className =
      "transfer-selection-bar";

    root.innerHTML =
      `<span>ยอดปัจจุบัน</span>`
      + `<strong>ยังไม่ต้องตัด</strong>`;

  } else if (!codes.length) {
    root.className =
      "transfer-selection-bar over";

    root.innerHTML =
      `<span>ควรตัด ${formatNumber(required)}</span>`
      + `<strong>เลือกรหัส</strong>`;

  } else if (!warehouses.length) {
    root.className =
      "transfer-selection-bar over";

    root.innerHTML =
      `<span>${formatNumber(codes.length)} รหัส · `
      + `${formatNumber(selectedQty)}</span>`
      + `<strong>เลือกคลัง</strong>`;

  } else {
    root.className =
      "transfer-selection-bar ready";

    root.innerHTML =
      `<span>${formatNumber(codes.length)} รหัส · `
      + `${formatNumber(selectedQty)} หน่วย</span>`
      + `<strong>${formatNumber(
        warehouses.length
      )} คลัง</strong>`;
  }


  button.disabled =
    state.dashboardStale
    || required <= 0
    || !codes.length
    || !warehouses.length;

  button.title = "";


  if (invalidatePreview) {
    clearTransferPreview();
  }
}

function renderAllocationPoolStatus(groupId, pool) {
  const stateRow = riskPoolFor(groupId, pool);
  const plan = distributionPlanFor(groupId, pool);
  if (!stateRow) return "";
  const received = Number(stateRow.gross_received || 0);
  if (received <= 0) return "";
  const configured = pool === "MAIN" || stateRow.multiplier_configured !== false;
  const calculationFailed = plan?.calculation_status === "LIMIT";
  const pointPending = plan?.calculation_status === "NOT_READY";
  const required = Number(plan?.transfer_required_total || 0);
  const excess = Number(stateRow.excess_point_risk || 0);
  return `<div class="pool-status-card ${required > 0 ? "active" : ""} ${!configured || calculationFailed || pointPending ? "unconfigured" : ""}">
    <span>${escapeHtml(riskPoolLabel(pool))}</span>
    <strong>${calculationFailed || pointPending ? "—" : configured ? formatNumber(required) : "—"}</strong>
    <small>${calculationFailed ? "คำนวณไม่สำเร็จ" : pointPending ? "รอระบุ Point" : !configured ? "ตั้งตัวคูณ Point" : required > 0 ? "ควรตัด" : "ปกติ"}</small>
    <details><summary>รายละเอียด</summary><div><span>รับ ${formatNumber(received)}</span><span>หลังหัก ${formatNumber(stateRow.adjusted_received || 0)}</span><span>Point ${formatNumber(stateRow.risk_point_total || 0)}</span><span>เกิน ${formatNumber(excess)}</span></div></details>
  </div>`;
}

function renderOneDigitAllocationCategory(groupId, category) {
  const pool = riskPoolFor(groupId, category);
  const plan = distributionPlanFor(groupId, category);
  const profile = profileFor(category);
  const rows = codeRowsFor(groupId, category);
  const recs = recommendationMapFor(groupId, category);
  const configured = Number(profile?.special_multiplier || 0) > 0;
  const calculationFailed = plan?.calculation_status === "LIMIT";
  const pointPending = plan?.calculation_status === "NOT_READY";
  const list = rows.map((row) => {
    const qty = Number(row.order_total || 0);
    const retained = Number(row.retained_quantity ?? row.available_to_cut ?? qty);
    const rec = recs.get(`${category}|${row.code}`);
    const recommended = calculationFailed || pointPending
      ? 0
      : Math.min(retained, Number(rec?.recommended_transfer || 0));
    return `<label class="one-digit-code allocation-one-digit-code ${qty === 0 ? "zero" : ""} ${recommended > 0 ? "recommended" : ""}">
      ${recommended > 0 ? `<input class="allocation-code-select" type="checkbox" checked data-pool="${category}" data-category="${category}" data-code="${escapeHtml(row.code)}" />` : `<span class="allocation-code-spacer"></span>`}
      <strong>${category}${escapeHtml(row.code)}</strong>
      <span>${formatNumber(qty)}</span>
      <small>${calculationFailed ? "คำนวณไม่สำเร็จ" : pointPending ? "รอระบุ Point" : recommended > 0 ? `ตัด ${formatNumber(recommended)}` : Number(row.confirmed_cut||0)>0 ? `คง ${formatNumber(retained)}` : ""}</small>
    </label>`;
  }).join("");
  return `<section class="one-digit-category allocation-one-digit-category ${Number(plan?.transfer_required_total || 0)>0 ? "risk-active" : ""}">
    <div class="one-digit-head">
      <div><strong>${category}</strong></div>
      <div class="one-digit-head-metrics"><span>${configured ? `×${formatNumber(profile?.special_multiplier || 0)}` : "ยังไม่ตั้งตัวคูณ"}</span><span>รับ ${formatNumber(pool?.gross_received || 0)}</span><strong>${calculationFailed ? "คำนวณไม่สำเร็จ" : pointPending ? "รอระบุ Point" : configured ? `ตัด ${formatNumber(plan?.transfer_required_total || 0)}` : "ตั้งค่าก่อน"}</strong></div>
    </div>
    <div class="one-digit-code-grid">${list}</div>
  </section>`;
}


function renderLineGroupPoolStatus(
  lineGroupId,
  pool
) {
  const plan =
    lineGroupDistributionPlanFor(
      lineGroupId,
      pool
    );

  const risk =
    allocationLineGroupRiskFor(
      lineGroupId
    );


  if (!plan || !risk) {
    return "";
  }


  const required =
    plan.transfer_required_total == null
      ? null
      : Number(
          plan.transfer_required_total || 0
        );


  const status =
    plan.calculation_status;


  let label =
    Number(required || 0) > 0
      ? "ควรตัด"
      : "ปกติ";


  if (
    status === "WAITING_FIRST_BAND"
  ) {
    label =
      `รออีก ${formatNumber(
        risk.amount_to_next_band || 0
      )}`;

  } else if (
    status === "DATA_INTEGRITY_ERROR"
  ) {
    label =
      "ข้อมูลผิดปกติ";

  } else if (
    status === "UNCONFIGURED"
  ) {
    label =
      "ตั้งค่าไม่ครบ";

  } else if (
    status === "NOT_READY"
  ) {
    label =
      "ยังคำนวณไม่ได้";
  }


  return `
    <div class="pool-status-card ${
      Number(required || 0) > 0
        ? "active"
        : ""
    } ${
      ![
        "READY",
        "WAITING_FIRST_BAND",
      ].includes(status)
        ? "unconfigured"
        : ""
    }">

      <span>${escapeHtml(
        riskPoolLabel(pool)
      )}</span>

      <strong>${
        status === "READY"
          ? formatNumber(required || 0)
          : "—"
      }</strong>

      <small>${escapeHtml(label)}</small>

      <details>
        <summary>รายละเอียด</summary>

        <div>
          <span>
            รับ ${formatNumber(
              risk.gross_received || 0
            )}
          </span>

          <span>
            Band ${formatNumber(
              risk.calculation_band || 0
            )}
          </span>

          <span>
            งบ ${formatNumber(
              risk.risk_budget || 0
            )}
          </span>
        </div>
      </details>
    </div>
  `;
}


function topAllocationVisibleCodes(
  rows,
  limit = 20
) {
  return new Set(
    rows
      .filter(
        (row) =>
          Number(row.order_total || 0) > 0
      )
      .slice(0, limit)
      .map(
        (row) =>
          String(row.code)
      )
  );
}


function renderLineGroupAllocationCategoryColumn(
  lineGroupId,
  category,
  riskPool = "MAIN"
) {
  const rows =
    lineGroupCodeRowsFor(
      lineGroupId,
      category
    );

  const recommendations =
    lineGroupRecommendationMapFor(
      lineGroupId,
      riskPool
    );

  const visibleCodes =
    topAllocationVisibleCodes(
      rows,
      20
    );

  const renderedRows =
    rows.map((row) => {
      const qty =
        Number(
          row.order_total || 0
        );

      const retained =
        Number(
          row.retained_quantity || 0
        );

      const limit =
        Number(
          row.retention_limit || 0
        );

      const rec =
        recommendations.get(
          `${category}|${row.code}`
        );

      const recommended =
        Math.min(
          Math.max(
            0,
            retained - limit
          ),
          Number(
            rec?.recommended_transfer || 0
          )
        );

      const top =
        visibleCodes.has(
          String(row.code)
        );

      const visible =
        top || recommended > 0;

      const promotionFactor =
        promotionFactorForSummaryCode(
          row.summary_group_id
            || allocationLineGroupRiskFor(
              lineGroupId
            )?.summary_group_id,
          category,
          row.code
        );
      const promotionClass =
        promotionCodeClass(promotionFactor);
      const promotionCue =
        promotionCodeCue(promotionFactor);

      const html = `
        <label class="
          board-code-row
          allocation-code-row
          allocation-compact-row
          allocation-summary-row
          ${recommended > 0 ? "recommended" : ""}
          ${promotionClass}
        ">

          <div class="allocation-code-check">
            ${
              recommended > 0
                ? `<input
                    class="allocation-code-select"
                    type="checkbox"
                    checked
                    data-line-group="${escapeHtml(lineGroupId)}"
                    data-pool="${escapeHtml(riskPool)}"
                    data-category="${escapeHtml(category)}"
                    data-code="${escapeHtml(row.code)}"
                    aria-label="เลือก ${escapeHtml(category)}${escapeHtml(row.code)}"
                  />`
                : `<span class="allocation-code-spacer"></span>`
            }
          </div>

          <div class="allocation-compact-main allocation-summary-main">

            <strong class="allocation-compact-code">
              ${escapeHtml(row.code)}${promotionCue}
            </strong>

            <span class="allocation-compact-qty">
              ${formatNumber(qty)}
            </span>

            ${
              recommended > 0
                ? `<small class="allocation-compact-cut">
                    ตัด ${formatNumber(recommended)}
                  </small>`
                : `<span class="allocation-compact-empty"></span>`
            }

          </div>

        </label>
      `;

      return {
        html,
        top,
        visible,
        recommended,
      };
    });

  const primaryRows =
    renderedRows
      .filter((row) => row.visible)
      .map((row) => row.html);

  const overflowRows =
    renderedRows
      .filter((row) => !row.visible)
      .map((row) => row.html);

  const actionableOutsideTop =
    renderedRows.filter(
      (row) =>
        !row.top
        && row.recommended > 0
    ).length;

  return `
    <section class="board-column allocation-board-column">

      <div class="board-column-head allocation-compact-head">
        <strong>${escapeHtml(category)}</strong>
        <span>
          ${formatNumber(visibleCodes.size)} อันดับแรก${actionableOutsideTop > 0 ? ` + ต้องตัด ${formatNumber(actionableOutsideTop)}` : ""}
        </span>
      </div>

      <div class="board-code-list">
        ${primaryRows.join("")}
        ${renderRankedOverflow(overflowRows)}
      </div>

    </section>
  `;
}

function renderLineGroupOneDigitCategory(
  lineGroupId,
  category
) {
  const rows =
    lineGroupCodeRowsFor(
      lineGroupId,
      category
    );

  const recommendations =
    lineGroupRecommendationMapFor(
      lineGroupId,
      category
    );

  const visibleCodes =
    topAllocationVisibleCodes(
      rows,
      20
    );

  const renderedRows =
    rows.map((row) => {
      const qty =
        Number(
          row.order_total || 0
        );

      const retained =
        Number(
          row.retained_quantity || 0
        );

      const limit =
        Number(
          row.retention_limit || 0
        );

      const rec =
        recommendations.get(
          `${category}|${row.code}`
        );

      const recommended =
        Math.min(
          Math.max(
            0,
            retained - limit
          ),
          Number(
            rec?.recommended_transfer || 0
          )
        );

      const top =
        visibleCodes.has(
          String(row.code)
        );

      const visible =
        top || recommended > 0;

      const promotionFactor =
        promotionFactorForSummaryCode(
          row.summary_group_id
            || allocationLineGroupRiskFor(
              lineGroupId
            )?.summary_group_id,
          category,
          row.code
        );
      const promotionClass =
        promotionCodeClass(promotionFactor);
      const promotionCue =
        promotionCodeCue(promotionFactor);

      const html = `
        <label class="
          one-digit-code
          allocation-one-digit-code
          allocation-compact-row
          allocation-summary-row
          ${recommended > 0 ? "recommended" : ""}
          ${promotionClass}
        ">

          <div class="allocation-code-check">
            ${
              recommended > 0
                ? `<input
                    class="allocation-code-select"
                    type="checkbox"
                    checked
                    data-line-group="${escapeHtml(lineGroupId)}"
                    data-pool="${escapeHtml(category)}"
                    data-category="${escapeHtml(category)}"
                    data-code="${escapeHtml(row.code)}"
                    aria-label="เลือก ${escapeHtml(category)}${escapeHtml(row.code)}"
                  />`
                : `<span class="allocation-code-spacer"></span>`
            }
          </div>

          <div class="allocation-compact-main allocation-summary-main">

            <strong class="allocation-compact-code">
              ${escapeHtml(row.code)}${promotionCue}
            </strong>

            <span class="allocation-compact-qty">
              ${formatNumber(qty)}
            </span>

            ${
              recommended > 0
                ? `<small class="allocation-compact-cut">
                    ตัด ${formatNumber(recommended)}
                  </small>`
                : `<span class="allocation-compact-empty"></span>`
            }

          </div>

        </label>
      `;

      return {
        html,
        top,
        visible,
        recommended,
      };
    });

  const primaryRows =
    renderedRows
      .filter((row) => row.visible)
      .map((row) => row.html);

  const overflowRows =
    renderedRows
      .filter((row) => !row.visible)
      .map((row) => row.html);

  const actionableOutsideTop =
    renderedRows.filter(
      (row) =>
        !row.top
        && row.recommended > 0
    ).length;

  return `
    <section class="one-digit-category allocation-one-digit-category">

      <div class="one-digit-head allocation-compact-head">
        <strong>${escapeHtml(category)}</strong>

        <span>
          ${formatNumber(visibleCodes.size)} อันดับแรก${actionableOutsideTop > 0 ? ` + ต้องตัด ${formatNumber(actionableOutsideTop)}` : ""}
        </span>
      </div>

      <div class="one-digit-code-grid">
        ${primaryRows.join("")}
        ${renderRankedOverflow(overflowRows)}
      </div>

    </section>
  `;
}

function renderAllocation() {
  const riskSummary =
    $("#allocationRiskSummary");

  const board =
    $("#allocationBoard");

  const groupId =
    summaryGroupSelect.value;

  const warehouses =
    state.dashboard?.warehouse_limits || [];


  syncAllocationLineGroupOptions(
    groupId
  );


  if (
    !state.dashboard?.settlement_session
  ) {
    riskSummary.innerHTML = "";

    $("#warehouseChoices").innerHTML =
      "";

    board.innerHTML =
      `<div class="empty">ยังไม่ได้เปิดยอด</div>`;

    updateBulkDistributionSummary(false);

    return;
  }


  if (
    !groupId
    || groupId === "ALL"
  ) {
    riskSummary.innerHTML =
      `<div class="risk-notice">
        เลือก <strong>กลุ่มสรุป</strong>
        ด้านบน 1 กลุ่มก่อนตัดยอด
      </div>`;

    $("#warehouseChoices").innerHTML =
      "";

    board.innerHTML = "";

    updateBulkDistributionSummary(false);

    return;
  }


  const lineGroupId =
    allocationLineGroupSelect?.value
    || "";


  if (!lineGroupId) {
    riskSummary.innerHTML =
      `<div class="risk-notice">
        ${escapeHtml(groupName(groupId))}
        · เลือก <strong>LINE Group</strong>
        ที่ต้องการคำนวณและตัดยอด
      </div>`;

    $("#warehouseChoices").innerHTML =
      "";

    board.innerHTML = "";

    updateBulkDistributionSummary(false);

    return;
  }


  const risk =
    allocationLineGroupRiskFor(
      lineGroupId
    );


  if (!risk) {
    riskSummary.innerHTML =
      `<div class="risk-notice">
        ไม่พบสถานะความเสี่ยงของ LINE Group นี้
      </div>`;

    $("#warehouseChoices").innerHTML =
      "";

    board.innerHTML = "";

    updateBulkDistributionSummary(false);

    return;
  }


  if (
    Number(risk.gross_received || 0) <= 0
  ) {
    riskSummary.innerHTML =
      `<div class="risk-notice">
        ${escapeHtml(
          risk.line_group_name
          || lineGroupId
        )}
        ยังไม่มีออเดอร์สำหรับคำนวณ
      </div>`;

    $("#warehouseChoices").innerHTML =
      "";

    board.innerHTML = "";

    updateBulkDistributionSummary(false);

    return;
  }


  const operationalRequired =
    lineGroupAllocationRequired(
      lineGroupId
    );

  const allocationBlockReason =
    lineGroupAllocationBlockReason(
      lineGroupId
    );

  const operationalRiskTone =
    (
      risk.risk_status === "DATA_INTEGRITY_ERROR"
      || Number(
        risk.over_cut_code_count || 0
      ) > 0
    )
      ? "integrity"
      : risk.calculation_status === "WAITING_FIRST_BAND"
        ? "waiting"
        : allocationBlockReason
          ? "waiting"
          : operationalRequired > 0
            ? "required"
            : "safe";

  const operationalRiskLabel =
    operationalRiskTone === "integrity"
      ? "ต้องตรวจสอบ"
      : risk.calculation_status === "WAITING_FIRST_BAND"
        ? "รอครบ Band แรก"
        : allocationBlockReason === "RISK_PLAN_UNAVAILABLE"
          ? "ยังยืนยันสถานะตัดยอดไม่ได้"
          : allocationBlockReason
            ? "ยังไม่พร้อมตัดยอด"
            : operationalRiskTone === "required"
              ? "ต้องตัดยอด"
              : "อยู่ในเกณฑ์";

  riskSummary.innerHTML = `
    <section class="line-group-risk-hero ${operationalRiskTone}">
      <header class="risk-hero-header">
        <div>
          <span class="risk-hero-kicker">
            LINE GROUP
          </span>

          <strong>
            ${escapeHtml(
              risk.line_group_name
              || lineGroupId
            )}
          </strong>

          <small>
            ${escapeHtml(lineGroupId)}
          </small>
        </div>

        <span class="risk-state-badge ${operationalRiskTone}">
          ${escapeHtml(
            operationalRiskLabel
          )}
        </span>
      </header>

      <div class="risk-hero-grid">
        <div>
          <span>ยอดรับ</span>
          <strong>
            ${formatNumber(
              risk.gross_received || 0
            )}
          </strong>
        </div>

        <div>
          <span>Calculation Band</span>
          <strong>
            ${formatNumber(
              risk.calculation_band || 0
            )}
          </strong>
        </div>

        <div>
          <span>Risk Budget</span>
          <strong>
            ${formatNumber(
              risk.risk_budget || 0
            )}
          </strong>
          <small>
            ลดยอด ${formatNumber(
              risk.reduction_pct || 0
            )}%
          </small>
        </div>

        <div class="risk-hero-required">
          <span>ต้องตัดเพิ่ม</span>
          <strong>
            ${allocationBlockReason === "RISK_PLAN_UNAVAILABLE"
              ? "—"
              : formatNumber(
                  risk.recommended_cut_total
                  || operationalRequired
                  || 0
                )}
          </strong>
        </div>

        <div>
          <span>ตัดแล้ว</span>
          <strong>
            ${formatNumber(
              risk.confirmed_cut_total || 0
            )}
          </strong>
        </div>

        <div>
          <span>คงเหลือ</span>
          <strong>
            ${formatNumber(
              risk.retained_total || 0
            )}
          </strong>
        </div>
      </div>

      <div class="risk-pool-heading">
        สถานะตามกลุ่มความเสี่ยง
      </div>

      <section class="pool-status-strip">
        ${
          ["MAIN", "H", "L"]
            .map(
              (pool) =>
                renderLineGroupPoolStatus(
                  lineGroupId,
                  pool
                )
            )
            .join("")
        }
      </section>
    </section>
  `;


  renderWarehouseChoices(
    warehouses,
    {
      showMissingWarning:
        operationalRequired > 0
        && risk.calculation_status === "READY"
        && !lineGroupAllocationBlockReason(
          lineGroupId
        ),
    }
  );


  const mainHasOrders =
    ["A", "B", "E", "F", "G"]
      .some(
        (category) =>
          lineGroupCodeRowsFor(
            lineGroupId,
            category
          ).some(
            (row) =>
              Number(
                row.order_total || 0
              ) > 0
          )
      );


  const gRows =
    lineGroupCodeRowsFor(
      lineGroupId,
      "G"
    );


  const gRecommendations =
    lineGroupRecommendationMapFor(
      lineGroupId,
      "MAIN"
    );


  const mainBoard =
    mainHasOrders
      ? `
        <div class="allocation-pool-section">

          <div class="allocation-pool-heading">
            <strong>หมวดหลัก</strong>
            <span>คำนวณความเสี่ยงแยกตาม LINE Group</span>
          </div>

          <div class="four-column-board">
            ${
              ["A", "B", "E", "F"]
                .map(
                  (category) =>
                    renderLineGroupAllocationCategoryColumn(
                      lineGroupId,
                      category,
                      "MAIN"
                    )
                )
                .join("")
            }
          </div>

          ${
            gRows.length
              ? `
                <div class="g-board allocation-g-board">

                  <div class="category-heading">
                    <h3>หมวด G</h3>

                    <span>
                      Point ×${formatNumber(
                        profileFor("G")
                          ?.special_multiplier || 0
                      )}
                    </span>
                  </div>

                  <div class="g-code-grid">

                    ${
                      gRows.map((row) => {
                        const retained =
                          Number(
                            row.retained_quantity || 0
                          );

                        const limit =
                          Number(
                            row.retention_limit || 0
                          );

                        const rec =
                          gRecommendations.get(
                            `G|${row.code}`
                          );


                        const recommended =
                          Math.min(
                            Math.max(
                              0,
                              retained - limit
                            ),
                            Number(
                              rec?.recommended_transfer
                              || 0
                            )
                          );


                        return `
                          <label class="g-code allocation-g-code ${
                            recommended > 0
                              ? "recommended"
                              : ""
                          }">

                            ${
                              recommended > 0
                                ? `<input
                                    class="allocation-code-select"
                                    type="checkbox"
                                    checked
                                    data-line-group="${escapeHtml(lineGroupId)}"
                                    data-pool="MAIN"
                                    data-category="G"
                                    data-code="${escapeHtml(row.code)}"
                                  />`
                                : `<span></span>`
                            }

                            <strong>
                              G${escapeHtml(row.code)}
                            </strong>

                            <span>
                              รับ ${formatNumber(
                                row.order_total
                              )}
                              · คง ${formatNumber(retained)}
                              · ลิมิต ${formatNumber(limit)}
                            </span>

                            ${
                              recommended > 0
                                ? `<em>ตัด ${formatNumber(recommended)}</em>`
                                : ""
                            }

                          </label>
                        `;
                      }).join("")
                    }

                  </div>
                </div>
              `
              : ""
          }

        </div>
      `
      : "";


  const hlHasOrders =
    ["H", "L"].some(
      (category) =>
        lineGroupCodeRowsFor(
          lineGroupId,
          category
        ).some(
          (row) =>
            Number(
              row.order_total || 0
            ) > 0
        )
    );


  const hlBoard =
    hlHasOrders
      ? `
        <div class="allocation-pool-section one-digit-allocation-section">

          <div class="allocation-pool-heading">
            <strong>วิ่ง</strong>
            <span>แยกตาม LINE Group</span>
          </div>

          <div class="one-digit-board">
            ${
              ["H", "L"]
                .map(
                  (category) =>
                    renderLineGroupOneDigitCategory(
                      lineGroupId,
                      category
                    )
                )
                .join("")
            }
          </div>

        </div>
      `
      : "";


  board.innerHTML =
    `<section class="summary-group-board allocation-summary-board">
      ${mainBoard}
      ${hlBoard}
    </section>`;


  const blockReason =
    lineGroupAllocationBlockReason(
      lineGroupId
    );


  if (blockReason) {
    const message = {
      DATA_INTEGRITY_ERROR:
        "พบข้อมูลตัดยอดไม่สอดคล้อง · ระบบปิดการตัดเพิ่มจนกว่าจะตรวจสอบ",

      LINE_GROUP_DISABLED:
        "LINE Group นี้ถูกปิดใช้งาน",

      UNCONFIGURED:
        "ยังตั้งค่าตัวคูณ Point ไม่ครบ",

      NOT_READY:
        "สถานะ Risk ยังไม่พร้อมสำหรับการตัดยอด",

      RISK_MODEL_NOT_READY:
        "LINE Group นี้ยังไม่ได้ใช้โมเดล Category Retention",

      LINE_GROUP_NOT_READY:
        "ยังไม่มีข้อมูล LINE Group",

      RISK_PLAN_UNAVAILABLE:
        "ยังยืนยันสถานะตัดยอดไม่ได้ · ระบบไม่ได้ส่งแผนตัดยอดที่พร้อมตรวจสอบ",
    }[blockReason] || blockReason;


    board.insertAdjacentHTML(
      "afterbegin",
      `<div class="risk-notice">
        ${escapeHtml(message)}
      </div>`
    );

  } else if (
    risk.calculation_status
      === "WAITING_FIRST_BAND"
  ) {
    board.insertAdjacentHTML(
      "afterbegin",
      `<div class="risk-notice">
        ยังไม่ถึง 100,000 แรก
        · รออีก ${formatNumber(
          risk.amount_to_next_band || 0
        )}
        ก่อนเริ่มคำนวณ Risk
      </div>`
    );

  } else if (
    lineGroupAllocationRequired(
      lineGroupId
    ) <= 0
  ) {
    board.insertAdjacentHTML(
      "afterbegin",
      `<div class="risk-notice">
        ยังไม่ต้องตัดยอด
      </div>`
    );
  }


  $$(".allocation-code-select")
    .forEach(
      (input) =>
        input.addEventListener(
          "change",
          () =>
            updateBulkDistributionSummary(
              true
            )
        )
    );


  updateBulkDistributionSummary(false);
}


async function runBulkDistribution() {
  if (state.dashboardStale) {
    return toast(
      "ข้อมูลเปลี่ยน กรุณาอัปเดต",
      true
    );
  }


  const groupId =
    summaryGroupSelect.value;

  const lineGroupId =
    allocationLineGroupSelect?.value || "";


  if (
    !groupId
    || groupId === "ALL"
  ) {
    return toast(
      "กรุณาเลือกกลุ่มสรุป",
      true
    );
  }


  if (!lineGroupId) {
    return toast(
      "กรุณาเลือก LINE Group",
      true
    );
  }


  const risk =
    allocationLineGroupRiskFor(
      lineGroupId
    );


  if (!risk) {
    return toast(
      "ไม่พบข้อมูล Risk ของ LINE Group",
      true
    );
  }


  if (
    risk.summary_group_id !== groupId
  ) {
    setDashboardStale(true);

    return toast(
      "ข้อมูล LINE Group เปลี่ยน กรุณาอัปเดต",
      true
    );
  }


  const blockReason =
    lineGroupAllocationBlockReason(
      lineGroupId
    );


  if (blockReason) {
    const friendly = {
      DATA_INTEGRITY_ERROR:
        "พบข้อมูลตัดยอดไม่สอดคล้อง",

      LINE_GROUP_DISABLED:
        "LINE Group ถูกปิดใช้งาน",

      UNCONFIGURED:
        "ยังตั้งค่าตัวคูณ Point ไม่ครบ",

      NOT_READY:
        "สถานะ Risk ยังไม่พร้อม",

      RISK_MODEL_NOT_READY:
        "LINE Group ยังไม่ได้ใช้ Category Retention",

      LINE_GROUP_NOT_READY:
        "ยังไม่มีข้อมูล LINE Group",

      RISK_PLAN_UNAVAILABLE:
        "ยังไม่มีแผนตัดยอดที่ตรวจสอบได้",
    }[blockReason] || blockReason;


    return toast(
      `ยังตัดยอดไม่ได้: ${friendly}`,
      true
    );
  }


  if (
    risk.calculation_status
      === "WAITING_FIRST_BAND"
  ) {
    return toast(
      "ยังไม่ถึง 100,000 แรก จึงยังไม่ต้องตัดยอด",
      true
    );
  }


  const required =
    lineGroupAllocationRequired(
      lineGroupId
    );


  if (required <= 0) {
    return toast(
      "ยังไม่ต้องตัดเพิ่ม",
      true
    );
  }


  const selectedCodes =
    selectedRecommendedCodes();

  const destinations =
    selectedWarehouseNames();


  if (!selectedCodes.length) {
    return toast(
      "กรุณาเลือกรหัสที่ต้องการตัด",
      true
    );
  }


  if (!destinations.length) {
    return toast(
      "กรุณาเลือกคลังปลายทาง",
      true
    );
  }


  // Every selected checkbox rendered by the LINE Group
  // allocation board must carry the exact same LINE Group.
  if (
    selectedCodes.some(
      (item) =>
        !item.line_group_id
        || item.line_group_id !== lineGroupId
    )
  ) {
    setDashboardStale(true);

    return toast(
      "รายการที่เลือกไม่ตรงกับ LINE Group กรุณาอัปเดต",
      true
    );
  }


  const byPool =
    new Map();


  for (const item of selectedCodes) {
    const riskPool =
      item.risk_pool || "MAIN";


    if (
      !["MAIN", "H", "L"].includes(
        riskPool
      )
    ) {
      return toast(
        "ชุดความเสี่ยงไม่ถูกต้อง",
        true
      );
    }


    if (!byPool.has(riskPool)) {
      byPool.set(
        riskPool,
        []
      );
    }


    byPool.get(riskPool).push({
      category:
        item.category,

      code:
        item.code,
    });
  }


  const button =
    $("#runBulkDistributionButton");

  button.disabled = true;

  button.textContent =
    "กำลังจัดแผน...";


  try {
    const previews = [];


    for (
      const [riskPool, codes]
      of byPool.entries()
    ) {
      const preview =
        await api(
          "/api/risk-distribution-preview",
          {
            method:
              "POST",

            body:
              JSON.stringify({
                line_group_id:
                  lineGroupId,

                summary_group_id:
                  groupId,

                risk_pool:
                  riskPool,

                destinations,

                selected_codes:
                  codes,
              }),
          }
        );


      // A LINE Group request must never silently fall back
      // to the legacy Summary Group confirmation contract.
      if (
        preview.preview_mode
        !== "LINE_GROUP_CATEGORY_RETENTION"
      ) {
        throw new Error(
          "LINE_GROUP_PREVIEW_REQUIRED"
        );
      }


      if (
        preview.confirmation_token_version
        !== "v3"
      ) {
        throw new Error(
          "LINE_GROUP_CONFIRMATION_TOKEN_REQUIRED"
        );
      }


      if (!preview.confirmation_token) {
        throw new Error(
          "CONFIRMATION_TOKEN_MISSING"
        );
      }


      // Validate identity when the preview response exposes
      // these fields. The signed token remains authoritative.
      if (
        preview.line_group_id
        && preview.line_group_id
          !== lineGroupId
      ) {
        throw new Error(
          "LINE_GROUP_PREVIEW_MISMATCH"
        );
      }


      if (
        preview.summary_group_id
        && preview.summary_group_id
          !== groupId
      ) {
        throw new Error(
          "SUMMARY_GROUP_PREVIEW_MISMATCH"
        );
      }


      if (
        preview.risk_pool
        && preview.risk_pool
          !== riskPool
      ) {
        throw new Error(
          "RISK_POOL_PREVIEW_MISMATCH"
        );
      }


      previews.push(
        preview
      );
    }


    state.bulkDistributionPreview =
      previews;


    const totalQty =
      previews.reduce(
        (sum, preview) =>
          sum
          + Number(
            preview.planned_quantity || 0
          ),
        0
      );


    const totalRounds =
      previews.reduce(
        (sum, preview) =>
          sum
          + Number(
            preview.planned_rounds || 0
          ),
        0
      );


    const totalCodes =
      previews.reduce(
        (sum, preview) =>
          sum
          + Number(
            preview.selected_code_count || 0
          ),
        0
      );


    const lineGroupName =
      risk.line_group_name
      || lineGroupId;


    const poolLines =
      previews.map(
        (preview) =>
          `${riskPoolLabel(
            preview.risk_pool
          )} `
          + `${formatNumber(
            preview.planned_quantity || 0
          )}`
          + ` · ${formatNumber(
            preview.planned_rounds || 0
          )} รอบ`
      ).join("\n");


    $("#transferPreview").innerHTML = `
      <div class="preview-box ok transfer-confirm-card">

        <div class="preview-heading">

          <strong>
            พร้อมตัดยอด
          </strong>

          <span>
            ${escapeHtml(lineGroupName)}
          </span>

        </div>

        <div class="confirm-totals">

          <div>
            <span>ยอดตัด</span>
            <strong>
              ${formatNumber(totalQty)}
            </strong>
          </div>

          <div>
            <span>รอบ</span>
            <strong>
              ${formatNumber(totalRounds)}
            </strong>
          </div>

          <div>
            <span>รหัส</span>
            <strong>
              ${formatNumber(totalCodes)}
            </strong>
          </div>

        </div>

        <div class="preview-policy-note">
          Risk Band ${formatNumber(
            risk.calculation_band || 0
          )}
          · Risk Budget ${formatNumber(
            risk.risk_budget || 0
          )}
          · คำนวณเฉพาะ LINE Group นี้
        </div>

      </div>
    `;


    const confirmed =
      window.confirm(
        `ยืนยันตัดยอด?\n\n`
        + `${lineGroupName}\n`
        + `รวม ${formatNumber(
          totalQty
        )} หน่วย`
        + ` · ${formatNumber(
          totalRounds
        )} รอบ\n\n`
        + poolLines
      );


    if (!confirmed) {
      return;
    }


    button.textContent =
      "กำลังยืนยันทุกรอบ...";


    let confirmedQty = 0;


    // Confirmation intentionally sends ONLY the signed token.
    // The server derives line group, summary group, risk
    // snapshot and rounds from the verified v3 token.
    for (const preview of previews) {
      const payload =
        await api(
          "/api/risk-distribution-confirm",
          {
            method:
              "POST",

            body:
              JSON.stringify({
                confirmation_token:
                  preview.confirmation_token,
              }),
          }
        );


      confirmedQty +=
        Number(
          payload.run
            ?.confirmed_quantity || 0
        );
    }


    toast(
      `ตัดยอดสำเร็จ ${formatNumber(
        confirmedQty
      )}`
    );


    clearTransferPreview();

    await loadDashboard();

    await loadAllocationHistory();

  } catch (error) {
    const staleErrors =
      new Set([
        "RISK_STATE_STALE",
        "CONFIRMATION_EXPIRED",
        "TRANSFER_EXCEEDS_CODE_AVAILABLE",
        "DESTINATION_LIMIT_NOT_CONFIGURED",
        "RETENTION_RECOMMENDATION_MISMATCH",
        "POST_CONFIRM_RETENTION_MISMATCH",
        "LINE_GROUP_NOT_IN_SETTLEMENT",
        "LINE_GROUP_DISABLED",
        "INVALID_RISK_SNAPSHOT",
        "INVALID_TRANSFER_ITEM",
        "LINE_GROUP_MISMATCH",
        "INCONSISTENT_TRANSFER_SNAPSHOT",
        "DUPLICATE_TRANSFER_ITEM",
        "LINE_GROUP_PREVIEW_MISMATCH",
        "SUMMARY_GROUP_PREVIEW_MISMATCH",
        "RISK_POOL_PREVIEW_MISMATCH",
      ]);


    if (
      staleErrors.has(
        error.message
      )
    ) {
      setDashboardStale(true);

      toast(
        "ข้อมูลเปลี่ยน กรุณาตรวจใหม่",
        true
      );

    } else {
      const friendly = {
        NO_RISK_DISTRIBUTION_REQUIRED:
          "ยังไม่ต้องตัดเพิ่ม",

        NO_SELECTED_DISTRIBUTION_TARGETS:
          "รหัสที่เลือกไม่มีส่วนเกินตามแผนปัจจุบัน",

        WAREHOUSE_SELECTION_REQUIRED:
          "กรุณาเลือกคลังปลายทาง",

        POINT_MULTIPLIER_NOT_CONFIGURED:
          "กรุณาตั้งตัวคูณ Point ก่อน",

        DATA_INTEGRITY_ERROR:
          "ข้อมูลตัดยอดไม่สอดคล้อง กรุณาตรวจสอบก่อน",

        CONFIRMATION_REQUEST_ID_COLLISION:
          "คำขอยืนยันซ้ำไม่ตรงกับแผนเดิม",

        LINE_GROUP_PREVIEW_REQUIRED:
          "ระบบ Preview ยังไม่ได้ใช้ LINE Group model",

        LINE_GROUP_CONFIRMATION_TOKEN_REQUIRED:
          "ระบบไม่ได้รับ Confirmation Token v3",

        CONFIRMATION_TOKEN_MISSING:
          "ไม่พบ Confirmation Token",
      }[error.message]
        || error.message;


      toast(
        `ตัดยอดไม่สำเร็จ: ${friendly}`,
        true
      );
    }

  } finally {
    button.textContent =
      "ตัดยอดที่เลือก";


    // Re-evaluate using the latest visible LINE Group state.
    updateBulkDistributionSummary(
      false
    );
  }
}

function allocationHistoryLineGroupLabel(item) {
  const lineGroupId =
    item.line_group_id
    || (
      item.items || []
    ).find(
      (row) => row.line_group_id
    )?.line_group_id
    || "";

  if (!lineGroupId) {
    return "ข้อมูลเดิม";
  }

  return (
    allocationLineGroupRiskFor(
      lineGroupId
    )?.line_group_name
    || lineGroupId
  );
}


function allocationHistoryItemsHtml(item) {
  const rows =
    Array.isArray(item.items)
      ? item.items
      : [];

  if (!rows.length) {
    return `
      <div class="transfer-lines">
        ${
          (item.lines || [])
            .map(
              (line) =>
                `<div>${escapeHtml(line)}</div>`
            )
            .join("")
        }
      </div>
    `;
  }

  return `
    <div class="history-code-list">
      ${
        rows.map((row) => `
          <div class="history-code-row">
            <div class="history-code-main">
              <strong>
                ${escapeHtml(row.category)}${escapeHtml(row.code)}
              </strong>

              <span>
                ${formatNumber(row.quantity)}
              </span>
            </div>

            <div class="history-code-meta">
              <span>
                คงก่อน ${formatNumber(
                  row.retained_before || 0
                )}
              </span>

              ${
                row.retention_limit == null
                  ? ""
                  : `
                    <span>
                      Limit ${formatNumber(
                        row.retention_limit
                      )}
                    </span>
                  `
              }

              <span>
                ×${formatNumber(
                  row.effective_multiplier || 0
                )}
              </span>
            </div>
          </div>
        `).join("")
      }
    </div>
  `;
}


async function loadAllocationHistory(
  { silent = false } = {}
) {
  const root =
    $("#allocationHistoryList");

  if (root && !silent) {
    root.innerHTML =
      `<div class="empty compact">กำลังโหลด...</div>`;
  }

  try {
    const group =
      summaryGroupSelect.value || "ALL";

    const payload =
      await api(
        `/api/allocation-history?group=${encodeURIComponent(group)}`
      );

    state.allocationHistory=payload.history||[];

    renderAfterCut();

    if (!root) return;

    if (!state.allocationHistory.length) {
      root.innerHTML =
        `<div class="empty compact">
          ยังไม่มีรายการตัดยอดในชุดปัจจุบัน
        </div>`;
      return;
    }

    root.innerHTML =
      state.allocationHistory
        .map((item) => {
          const lineGroupLabel =
            allocationHistoryLineGroupLabel(
              item
            );

          const riskModelLabel =
            item.risk_model
              === "CATEGORY_RETENTION"
              ? "LINE Group Retention"
              : item.risk_model
                ? item.risk_model
                : "Legacy";

          return `
            <article class="history-card operational-history-card">
              <div class="history-head">
                <div class="history-head-main">
                  <strong>
                    ${escapeHtml(
                      item.destination
                    )}
                  </strong>

                  <span class="history-batch">
                    รอบ #${formatNumber(
                      item.batch_number
                    )}
                  </span>
                </div>

                <span>
                  ${escapeHtml(
                    formatBangkokTime(
                      item.confirmed_at
                    )
                  )}
                </span>
              </div>

              <div class="history-attribution">
                <span class="history-line-group">
                  ${escapeHtml(
                    lineGroupLabel
                  )}
                </span>

                <span class="history-model">
                  ${escapeHtml(
                    riskModelLabel
                  )}
                </span>
              </div>

              ${allocationHistoryItemsHtml(item)}

              <div class="history-meta">
                <span>
                  ตัด
                  <strong>
                    ${formatNumber(
                      item.cut_total
                    )}
                  </strong>
                </span>

                <span>
                  ลิมิตคลัง
                  ${formatNumber(
                    item.warehouse_batch_limit || 0
                  )}
                </span>

                <span>
                  ${escapeHtml(
                    item.confirmed_by || "-"
                  )}
                </span>
              </div>
            </article>
          `;
        })
        .join("");
  } catch (error) {
    if (root && !silent) {
      root.innerHTML =
        `<div class="empty compact">
          โหลดประวัติไม่สำเร็จ
        </div>`;
    }

    if (!silent) {
      toast(
        "โหลดประวัติไม่สำเร็จ",
        true
      );
    } else {
      console.warn(
        "silent allocation history refresh failed",
        error
      );
    }
  }
}

function reviewReasonsHtml(item) {
  return (item.reason_codes || []).map((reason) => `
    <div><strong>${escapeHtml(reason.code)}</strong>${reason.detail ? ` — ${escapeHtml(reason.detail)}` : ""}</div>
  `).join("") || "ต้องตรวจสอบ";
}

function reviewImageEvidenceHtml(item) {
  if (!item.image_evidence_url) {
    return "";
  }

  const url =
    escapeHtml(item.image_evidence_url);

  return `
    <div class="review-evidence">
      <div class="review-evidence-heading">
        ภาพต้นฉบับ
      </div>
      <a
        class="review-evidence-link"
        href="${url}"
        target="_blank"
        rel="noopener noreferrer"
        title="เปิดภาพต้นฉบับขนาดเต็ม"
      >
        <img
          class="review-evidence-image"
          src="${url}"
          alt="ภาพต้นฉบับ Review #${escapeHtml(item.id)}"
          loading="lazy"
        >
      </a>
      <div class="muted small-text">
        คลิกภาพเพื่อเปิดขนาดเต็ม
      </div>
    </div>`;
}


function previewItemsHtml(
  preview,
  originalTotal = null,
) {
  const statusClass =
    preview?.can_apply
      ? "ok"
      : "warn";

  const previewItems =
    Array.isArray(
      preview?.items,
    )
      ? preview.items
      : [];

  const itemCount =
    previewItems.length;

  const totalQuantity =
    previewItems.reduce(
      (sum, item) =>
        sum
        + Number(
          item?.quantity
          ?? 0,
        ),
      0,
    );

  // Preserve the original Review Preview meaning:
  // PARSED = complete total; otherwise only the readable portion.
  const totalLabel =
    preview?.status === "PARSED"
      ? "ยอดรวม"
      : "ยอดที่อ่านได้";

  const numericOriginal =
    Number(
      originalTotal,
    );

  const hasOriginal =
    originalTotal != null
    && Number.isFinite(
      numericOriginal,
    );

  const delta =
    hasOriginal
      ? (
          totalQuantity
          - numericOriginal
        )
      : null;

  const deltaLabel =
    delta == null
      ? ""
      : (
          delta > 0
            ? `+${formatNumber(delta)}`
            : formatNumber(delta)
        );

  const errors =
    (
      Array.isArray(
        preview?.errors,
      )
        ? preview.errors
        : []
    )
      .map(
        (error) =>
          `<div>${escapeHtml(
            error?.code
            ?? "",
          )}${
            error?.detail
              ? ` — ${escapeHtml(
                  error.detail,
                )}`
              : ""
          }</div>`,
      )
      .join("");

  const items =
    previewItems
      .map(
        (item) =>
          `<span class="item-chip">${escapeHtml(
            item?.category
            ?? "",
          )}${escapeHtml(
            item?.code
            ?? "",
          )} = ${formatNumber(
            item?.quantity
            ?? 0,
          )}</span>`,
      )
      .join("");

  return `
    <div class="preview-box ${statusClass}">
      <div class="preview-heading">
        ผลตรวจ
        <strong>
          ${escapeHtml(
            preview?.status
            ?? "ไม่ระบุ",
          )}
        </strong>
        <span class="muted">
          · Parser
          ${escapeHtml(
            preview?.parser_version
            || "ไม่ระบุ",
          )}
        </span>
      </div>

      <div class="review-preview-summary">
        <span>
          ${formatNumber(itemCount)}
          รายการ
        </span>

        <span>
          ${totalLabel}
          <strong>
            ${formatNumber(
              totalQuantity,
            )}
          </strong>
        </span>

        ${
          hasOriginal
            ? `
              <span>
                ยอดเดิม
                <strong>
                  ${formatNumber(
                    numericOriginal,
                  )}
                </strong>
              </span>
            `
            : ""
        }

        <span>
          ยอดใหม่
          <strong>
            ${formatNumber(
              totalQuantity,
            )}
          </strong>
        </span>

        ${
          hasOriginal
            ? `
              <span>
                ผลต่าง
                <strong>
                  ${deltaLabel}
                </strong>
              </span>
            `
            : ""
        }
      </div>

      ${
        items
          ? `
            <div class="item-chips">
              ${items}
            </div>
          `
          : ""
      }

      ${
        errors
          ? `
            <div class="preview-errors">
              ${errors}
            </div>
          `
          : ""
      }

      ${
        preview?.can_apply
          ? `
            <button
              class="button primary small apply-review"
            >
              ยืนยันใช้ผลนี้
            </button>
          `
          : `
            <div class="muted small-text">
              ยังยืนยันไม่ได้ กรุณาแก้ข้อความแล้วตรวจอีกครั้ง
            </div>
          `
      }
    </div>
  `;
}


function clearReviewPreview(card, message = "") {
  card._reviewPreview = null;
  const previewArea = card.querySelector(".review-preview");
  if (message) {
    previewArea.innerHTML = `<div class="preview-box warn">${escapeHtml(message)}</div>`;
  } else {
    previewArea.innerHTML = "";
  }
}

// ============================================================
// R2D2B-2 Review Workbench Claim Integration
// ============================================================

function reviewWorkbenchQuery() {
  const params =
    new URLSearchParams(
      selectedQuery(),
    );

  params.set(
    "limit",
    "200",
  );

  params.set(
    "offset",
    "0",
  );

  return params.toString();
}


/* Supervisor Review primary queue pagination: bounded, anchor-checked. */
function staffReviewPageQuery(offset, limit = 200) {
  const params = new URLSearchParams(reviewWorkbenchQuery());
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return params.toString();
}

function decideStaffReviewBoundaryPage({
  payload,
  requestedOffset,
  expectedLastId,
  knownIds,
  expectedStaffId,
  expectedSessionId,
}) {
  const rows = payload?.items;
  const pagination = payload?.pagination;
  if (
    !Array.isArray(rows)
    || !pagination
    || !Number.isInteger(requestedOffset)
    || requestedOffset < 0
    || Number(pagination.offset) !== requestedOffset
    || Number(pagination.limit) !== 200
    || Number(pagination.returned) !== rows.length
    || typeof pagination.has_more !== "boolean"
    || String(payload?.actor?.staff_id ?? "") !== String(expectedStaffId)
    || String(payload?.settlement_session?.id ?? "") !== String(expectedSessionId)
  ) {
    return { ok: false, error: "PAGE_CONTRACT_CHANGED" };
  }

  const ids = rows.map((row) => String(row?.id ?? ""));
  if (!ids.length || !expectedLastId || ids[0] !== expectedLastId) {
    return { ok: false, error: "PAGE_BOUNDARY_CHANGED" };
  }

  const addedIds = ids.slice(1);
  const seen = new Set(knownIds);
  for (const id of addedIds) {
    if (!id || seen.has(id)) {
      return { ok: false, error: "PAGE_DUPLICATE_OR_INVALID" };
    }
    seen.add(id);
  }

  if (pagination.has_more && rows.length !== 200) {
    return { ok: false, error: "PAGE_CONTRACT_CHANGED" };
  }

  return {
    ok: true,
    items: rows.slice(1),
    lastId: ids[ids.length - 1],
    nextOffset: requestedOffset + rows.length,
    hasMore: pagination.has_more,
  };
}

function staffLiveReviewPaginationHtml(pagerState) {
  const loaded = formatNumber(pagerState.knownIds.size);
  const notice = pagerState.invalidated
    ? "รายการตรวจอาจเปลี่ยนระหว่างโหลด · กรุณาอัปเดตจากหน้าแรกเพื่อไม่ให้ข้ามรายการ"
    : pagerState.error
      ? "โหลดหน้าถัดไปไม่สำเร็จ · สามารถลองโหลดอีกครั้ง"
      : pagerState.hasMore
        ? "ยังอาจมีรายการเพิ่มเติม · จำนวนที่แสดงไม่ใช่ยอดทั้งหมด"
        : "ถึงหน้าสุดท้ายตามข้อมูลที่อ่านล่าสุด";

  return `
    <div class="risk-notice" role="status">
      <div><strong>Review ที่โหลดแล้ว ${loaded} รายการ</strong></div>
      <div class="muted small-text">${notice}</div>
      ${pagerState.invalidated
        ? `<button type="button" class="button ghost small refresh-staff-live-reviews">อัปเดตรายการจากหน้าแรก</button>`
        : pagerState.hasMore
          ? `<button type="button" class="button ghost small load-more-staff-live-reviews">โหลดรายการเพิ่มเติม</button>`
          : ""}
    </div>
  `;
}

function mountStaffLiveReviewPagination({
  list,
  items,
  reviewPayload,
  generation,
}) {
  if (state.authMode !== "STAFF" || !list || !items?.length) return;
  const details = list.querySelector("#staffLiveReviewQueue");
  const itemsRoot = details?.querySelector(".staff-live-review-items");
  if (!details || !itemsRoot) return;

  const pagination = reviewPayload?.pagination ?? {};
  const pager = document.createElement("div");
  pager.id = "staffLiveReviewPagination";
  details.insertAdjacentElement("beforebegin", pager);

  const pagerState = {
    knownIds: new Set(items.map((item) => String(item.id))),
    lastId: String(items[items.length - 1]?.id ?? ""),
    nextOffset: Number(pagination.offset ?? 0) + Number(pagination.returned ?? items.length),
    hasMore: pagination.has_more === true,
    invalidated: false,
    error: false,
    staffId: String(reviewPayload?.actor?.staff_id ?? ""),
    sessionId: String(reviewPayload?.settlement_session?.id ?? ""),
  };

  if (
    pagerState.hasMore
    && (
      pagerState.nextOffset !== items.length
      || pagerState.nextOffset !== 200
      || !pagerState.lastId
      || !pagerState.staffId
      || !pagerState.sessionId
    )
  ) {
    pagerState.invalidated = true;
    pagerState.hasMore = false;
  }

  const renderPager = () => {
    pager.innerHTML = staffLiveReviewPaginationHtml(pagerState);
    const count = details.querySelector(".review-secondary-summary-count");
    if (count) count.textContent = `${formatNumber(pagerState.knownIds.size)} รายการที่โหลดแล้ว`;
  };
  renderPager();

  pager._invalidateAfterResolution = () => {
    if (!pager.isConnected) return;
    pagerState.knownIds = new Set(
      [...itemsRoot.querySelectorAll(".review-card")]
        .map((card) => String(card.dataset.reviewId ?? ""))
        .filter(Boolean),
    );
    pagerState.invalidated = true;
    pagerState.hasMore = false;
    renderPager();
  };

  pager.addEventListener("click", async (event) => {
    if (event.target.closest(".refresh-staff-live-reviews")) {
      await loadReviews();
      return;
    }
    const button = event.target.closest(".load-more-staff-live-reviews");
    if (!button || pagerState.invalidated || !pagerState.hasMore || button.disabled) return;

    const requestedOffset = pagerState.nextOffset - 1;
    button.disabled = true;
    pagerState.error = false;
    let wroteDom = false;
    try {
      const payload = await api(
        `/api/staff-reviews?${staffReviewPageQuery(requestedOffset, 200)}`,
      );

      // A subsequent Review refresh / new Staff session owns the UI now.
      if (
        state.authMode !== "STAFF"
        || list._staffVerificationSecondaryGeneration !== generation
        || list.querySelector("#staffLiveReviewPagination") !== pager
        || !pager.isConnected
      ) return;

      const decision = decideStaffReviewBoundaryPage({
        payload,
        requestedOffset,
        expectedLastId: pagerState.lastId,
        knownIds: pagerState.knownIds,
        expectedStaffId: pagerState.staffId,
        expectedSessionId: pagerState.sessionId,
      });

      if (!decision.ok) {
        pagerState.invalidated = true;
        pagerState.hasMore = false;
        renderPager();
        return;
      }

      const newItems = decision.items;
      const byId = new Map(newItems.map((item) => [String(item.id), item]));
      const newIds = new Set(byId.keys());
      if (newItems.length) {
        itemsRoot.insertAdjacentHTML(
          "beforeend",
          newItems.map(liveReviewCardHtml).join(""),
        );
        wroteDom = true;

        for (const card of itemsRoot.querySelectorAll(".review-card")) {
          const id = String(card.dataset.reviewId ?? "");
          if (!newIds.has(id)) continue;
          const item = byId.get(id);
          card._reviewItem = { ...item, ...reviewClaimFields(item) };
          card._workbenchActor = payload.actor;
          syncReviewCardClaimUi(card);
          card.querySelector(".preview-review")?.addEventListener("click", previewReview);
          card.querySelector(".ignore-review")?.addEventListener("click", ignoreReview);
          card.querySelector(".review-editor")?.addEventListener("input", onReviewEditorInput);
        }
        details.open = true;
      }

      for (const id of newIds) pagerState.knownIds.add(id);
      pagerState.lastId = decision.lastId;
      pagerState.nextOffset = decision.nextOffset;
      pagerState.hasMore = decision.hasMore;
      renderPager();
    } catch (error) {
      if (
        state.authMode === "STAFF"
        && list._staffVerificationSecondaryGeneration === generation
        && list.querySelector("#staffLiveReviewPagination") === pager
      ) {
        if (wroteDom) {
          pagerState.invalidated = true;
          pagerState.hasMore = false;
        } else {
          pagerState.error = true;
        }
        renderPager();
      }
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });
}

function reviewClaimFields(
  workItem,
) {
  if (!workItem) {
    return {
      message_record_id: null,
      claim_state: "UNAVAILABLE",
      claimed_by_staff_id: null,
      claimed_by_staff_code: null,
      claimed_by_display_name: null,
      claimed_at: null,
      claim_expires_at: null,
      lease_version: null,
    };
  }

  return {
    message_record_id:
      workItem.message_record_id
      ?? null,

    claim_state:
      workItem.claim_state
      ?? "AVAILABLE",

    claimed_by_staff_id:
      workItem.claimed_by_staff_id
      ?? null,

    claimed_by_staff_code:
      workItem.claimed_by_staff_code
      ?? null,

    claimed_by_display_name:
      workItem.claimed_by_display_name
      ?? null,

    claimed_at:
      workItem.claimed_at
      ?? null,

    claim_expires_at:
      workItem.claim_expires_at
      ?? null,

    lease_version:
      workItem.lease_version
      ?? null,
  };
}

function reviewActorCanWrite(actor) {
  return state.authMode === "STAFF"
    && actor?.kind === "STAFF"
    && Boolean(actor?.staff_id);
}

function reviewClaimStatusHtml(
  item,
  actor,
) {
  if (!reviewActorCanWrite(actor)) {
    return "";
  }

  const claimState =
    item?.claim_state
    ?? "UNAVAILABLE";

  if (claimState === "MINE") {
    return `
      <div class="reason">
        <strong>
          คุณกำลังดำเนินการรายการนี้
        </strong>

        ${
          item.claim_expires_at
            ? `<span class="muted">
                · สิทธิ์ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>`
            : ""
        }

        <span class="review-claim-actions">
          <button
            type="button"
            class="button ghost small renew-review-work"
          >
            ต่อเวลา
          </button>

          <button
            type="button"
            class="button ghost small release-review-work"
          >
            คืนรายการ
          </button>
        </span>
      </div>
    `;
  }

  if (
    claimState === "AVAILABLE"
    || claimState === "EXPIRED"
  ) {
    return `
      <div class="reason">
        <strong>
          รายการพร้อมรับดำเนินการ
        </strong>

        <span class="review-claim-actions">
          <button
            type="button"
            class="button primary small claim-review-work"
          >
            รับรายการ
          </button>
        </span>
      </div>
    `;
  }

  if (
    claimState
    === "CLAIMED_BY_OTHER"
  ) {
    const holder =
      item.claimed_by_display_name
      || item.claimed_by_staff_code
      || "เจ้าหน้าที่อื่น";

    return `
      <div class="reason">
        <strong>
          กำลังดำเนินการโดย
          ${escapeHtml(holder)}
        </strong>

        ${
          item.claim_expires_at
            ? `<span class="muted">
                · ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>`
            : ""
        }
      </div>
    `;
  }

  return `
    <div class="reason">
      <strong>
        รายการนี้ไม่อยู่ใน Workbench ปัจจุบัน
      </strong>
    </div>
  `;
}

function reviewCardCanMutate(
  card,
  {
    notify = true,
  } = {},
) {
  const actor =
    card?._workbenchActor;

  if (!reviewActorCanWrite(actor)) {
    if (notify) {
      toast(
        "ต้องเข้าสู่ระบบด้วย Staff Key ส่วนบุคคลเพื่อแก้ไขหรือข้ามรายการ",
        true,
      );
    }
    return false;
  }

  if (
    card?._reviewItem
      ?.claim_state
    === "MINE"
  ) {
    return true;
  }

  if (notify) {
    if (
      card?._reviewItem
        ?.claim_state
      === "CLAIMED_BY_OTHER"
    ) {
      toast(
        "รายการนี้กำลังดำเนินการโดยเจ้าหน้าที่อื่น",
        true,
      );
    } else {
      toast(
        "กรุณารับรายการก่อนดำเนินการ",
        true,
      );
    }
  }

  return false;
}

function bindReviewClaimButtons(
  card,
) {
  card
    .querySelector(
      ".claim-review-work",
    )
    ?.addEventListener(
      "click",
      () =>
        mutateReviewClaim(
          card,
          "CLAIM",
        ),
    );

  card
    .querySelector(
      ".renew-review-work",
    )
    ?.addEventListener(
      "click",
      () =>
        mutateReviewClaim(
          card,
          "CLAIM",
        ),
    );

  card
    .querySelector(
      ".release-review-work",
    )
    ?.addEventListener(
      "click",
      () =>
        mutateReviewClaim(
          card,
          "RELEASE",
        ),
    );
}

function syncReviewCardClaimUi(
  card,
) {
  if (!card) return;

  const actor =
    card._workbenchActor;

  const item =
    card._reviewItem;

  const root =
    card.querySelector(
      ".review-claim-state",
    );

  if (root) {
    root.innerHTML =
      reviewClaimStatusHtml(
        item,
        actor,
      );
  }

  if (item?.message_record_id) {
    card.dataset.messageRecordId =
      item.message_record_id;
  } else {
    delete card.dataset.messageRecordId;
  }

  if (item?.lease_version) {
    card.dataset.leaseVersion =
      String(
        item.lease_version,
      );
  } else {
    delete card.dataset.leaseVersion;
  }

  const staffCanWrite =
    reviewActorCanWrite(actor);

  const ownsClaim =
    item?.claim_state
    === "MINE";

  const locked =
    !staffCanWrite
    || !ownsClaim;

  const editor =
    card.querySelector(
      ".review-editor",
    );

  const preview =
    card.querySelector(
      ".preview-review",
    );

  const ignore =
    card.querySelector(
      ".ignore-review",
    );

  if (editor) {
    editor.disabled = locked;
  }

  if (preview) {
    preview.disabled = locked;
  }

  if (ignore) {
    ignore.disabled = locked;
  }

  bindReviewClaimButtons(
    card,
  );
}

function applyFreshClaimStateToReviewCard(
  card,
  workItem,
  actor,
) {
  if (!card) return;

  card._workbenchActor =
    actor
    ?? card._workbenchActor
    ?? null;

  card._reviewItem = {
    ...(card._reviewItem || {}),
    ...reviewClaimFields(
      workItem,
    ),
  };

  syncReviewCardClaimUi(
    card,
  );
}

async function refreshReviewClaimState(
  card,
) {
  if (!card) return;

  const reviewId =
    String(
      card.dataset.reviewId
      || "",
    );

  const payload =
    await api(
      `/api/staff-workbench?${reviewWorkbenchQuery()}`,
    );

  const fresh =
    (payload.work_items || [])
      .find(
        (item) =>
          String(item.review_id)
          === reviewId,
      );

  if (!fresh) {
    card._workbenchActor =
      payload.actor
      ?? card._workbenchActor
      ?? null;

    card._reviewItem = {
      ...(card._reviewItem || {}),
      ...reviewClaimFields(
        null,
      ),
    };

    syncReviewCardClaimUi(
      card,
    );

    return;
  }

  applyFreshClaimStateToReviewCard(
    card,
    fresh,
    payload.actor,
  );
}

async function mutateReviewClaim(
  card,
  action,
) {
  const item =
    card?._reviewItem;

  const actor =
    card?._workbenchActor;

  if (
    !card
    || !reviewActorCanWrite(actor)
  ) {
    return;
  }

  const messageRecordId =
    item?.message_record_id;

  if (!messageRecordId) {
    toast(
      "ไม่พบรหัสข้อความสำหรับรับรายการ",
      true,
    );
    return;
  }

  const buttons = [
    ...card.querySelectorAll(
      ".review-claim-actions button",
    ),
  ];

  buttons.forEach(
    (button) => {
      button.disabled = true;
    },
  );

  try {
    const body = {
      action,
      message_record_id:
        messageRecordId,
    };

    if (action === "CLAIM") {
      body.lease_seconds = 300;
    } else if (
      item?.lease_version
    ) {
      body.lease_version =
        item.lease_version;
    }

    const payload =
      await api(
        "/api/staff-work-claim",
        {
          method: "POST",
          body:
            JSON.stringify(
              body,
            ),
        },
      );

    const claim =
      payload.claim || {};

    if (action === "CLAIM") {
      card._reviewItem = {
        ...item,

        claim_state:
          "MINE",

        claimed_by_staff_id:
          actor.staff_id,

        claimed_by_staff_code:
          actor.staff_code
          ?? null,

        claimed_by_display_name:
          actor.display_name
          ?? null,

        claimed_at:
          claim.claimed_at
          ?? item.claimed_at
          ?? null,

        claim_expires_at:
          claim.claim_expires_at
          ?? null,

        lease_version:
          claim.lease_version
          ?? null,
      };

      syncReviewCardClaimUi(
        card,
      );

      toast(
        claim.status === "RENEWED"
          ? "ต่อเวลารายการแล้ว"
          : "รับรายการแล้ว",
      );
    } else {
      card._reviewItem = {
        ...item,
        ...reviewClaimFields({
          message_record_id:
            messageRecordId,
          claim_state:
            "AVAILABLE",
        }),
      };

      syncReviewCardClaimUi(
        card,
      );

      toast(
        "คืนรายการแล้ว",
      );
    }
  } catch (error) {
    try {
      await refreshReviewClaimState(
        card,
      );
    } catch (
      refreshError
    ) {
      console.warn(
        "refresh review claim state failed",
        refreshError,
      );
    }

    toast(
      `${
        action === "CLAIM"
          ? "รับ/ต่อเวลารายการ"
          : "คืนรายการ"
      } ไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    if (card.isConnected) {
      syncReviewCardClaimUi(
        card,
      );
    }
  }
}

async function releaseReviewClaimAfterCompletion(
  card,
) {
  if (
    !reviewActorCanWrite(card?._workbenchActor)
    || card?._reviewItem
      ?.claim_state !== "MINE"
    || !card?._reviewItem
      ?.message_record_id
  ) {
    return;
  }

  try {
    await api(
      "/api/staff-work-claim",
      {
        method: "POST",
        body:
          JSON.stringify({
            action:
              "RELEASE",

            message_record_id:
              card._reviewItem
                .message_record_id,

            lease_version:
              card._reviewItem
                .lease_version
              ?? undefined,
          }),
      },
    );
  } catch (error) {
    // Review resolution already succeeded.
    // Claim cleanup is best-effort.
    console.warn(
      "release completed review claim failed",
      error,
    );
  }
}


function onReviewEditorInput(event) {
  const card = event.currentTarget.closest(".review-card");
  if (!card._reviewPreview) return;
  clearReviewPreview(card, "ข้อความถูกแก้หลังจากตรวจผลแล้ว กรุณากด “ตรวจผล” ใหม่ก่อนยืนยัน");
}

async function previewReview(event) {
  const card = event.currentTarget.closest(".review-card");

  if (!reviewCardCanMutate(card)) {
    return;
  }
  const reviewId = Number(card.dataset.reviewId);
  const correctedText = card.querySelector(".review-editor").value;
  const previewArea = card.querySelector(".review-preview");
  clearReviewPreview(card);
  event.currentTarget.disabled = true;
  previewArea.innerHTML = `<div class="empty compact">กำลังตรวจ...</div>`;
  try {
    const payload = await api("/api/review-preview", {
      method: "POST",
      body: JSON.stringify({ review_id: reviewId, corrected_text: correctedText }),
    });
    const workbench =
      staffVerificationFindWorkbench(
        card,
      );

    const timelineRow =
      card.closest(
        ".verification-timeline-item[data-message-record-id]",
      );

    const originalItem =
      workbench
        ?._verificationWorkbenchItems
        ?.get(
          String(
            timelineRow
              ?.dataset
              ?.messageRecordId
            ?? "",
          ),
        )
      ?? null;

    const originalTotal =
      originalItem
        ? staffVerificationOriginalTotal(
            originalItem,
          )
        : null;

    previewArea.innerHTML =
      previewItemsHtml(
        payload.preview,
        originalTotal,
      );
    if (payload.preview?.can_apply && payload.preview_token) {
      card._reviewPreview = {
        correctedText,
        token: payload.preview_token,
        fingerprint: payload.preview_fingerprint,
        expiresAt: payload.preview_expires_at,
      };
    }
    const apply = previewArea.querySelector(".apply-review");
    if (apply) apply.addEventListener("click", () => applyReview(card));
  } catch (error) {
    clearReviewPreview(card, `ตรวจไม่สำเร็จ: ${error.message}`);
  } finally {
    event.currentTarget.disabled = false;
  }
}

function removeCompletedReviewCard(card) {
  const list = $("#reviewList");

  void releaseReviewClaimAfterCompletion(card);

  card.remove();

  if (
    list &&
    !list.querySelector(".review-card")
  ) {
    list.innerHTML =
      `<div class="empty">ไม่มีรายการ Review ที่เปิดอยู่</div>`;
  }
}


function completeReviewResolutionLocally(
  card,
  messageRecordId,
) {
  const resolvedId=
    String(
      messageRecordId
      || "",
    );

  if (!resolvedId) {
    return;
  }

  const workbench=
    staffVerificationFindWorkbench(
      card,
    )
    || $("#staffVerificationWorkbench");

  const timelineRoot=
    workbench?.querySelector(
      "[data-verification-timeline-items]",
    )
    ?? null;

  const rows=
    timelineRoot
      ? [
          ...timelineRoot.querySelectorAll(
            ".verification-timeline-item[data-message-record-id]",
          ),
        ]
      : [];

  const resolvedIndex=
    rows.findIndex(
      row =>
        String(
          row?.dataset
            ?.messageRecordId
          || "",
        ) === resolvedId,
    );

  const candidateIds=[];

  if (resolvedIndex>=0) {
    for (
      let index=
        resolvedIndex+1;
      index<rows.length;
      index+=1
    ) {
      const id=
        String(
          rows[index]?.dataset
            ?.messageRecordId
          || "",
        );

      if (
        id
        && id!==resolvedId
      ) {
        candidateIds.push(id);
      }
    }

    for (
      let index=
        resolvedIndex-1;
      index>=0;
      index-=1
    ) {
      const id=
        String(
          rows[index]?.dataset
            ?.messageRecordId
          || "",
        );

      if (
        id
        && id!==resolvedId
      ) {
        candidateIds.push(id);
      }
    }
  }

  /*
   * Canonical server resolution has already succeeded.
   * This section changes browser state only and performs
   * no additional claim-lifecycle network action.
   */
  if (
    workbench
    && workbench
      ._verificationInspectorLiveReviewCard
      === card
  ) {
    workbench
      ._verificationInspectorLiveReviewCard =
        null;
  }

  card?.classList?.remove(
    "verification-inspector-live-review-card",
  );

  card?.remove?.();

  // A successful resolution may shift the server's offset pagination.
  document.querySelector("#staffLiveReviewPagination")
    ?._invalidateAfterResolution?.();

  if (!workbench) {
    return;
  }

  workbench
    ._verificationWorkbenchItems
    ?.delete(
      resolvedId,
    );

  workbench
    ._verificationHighTotalIds
    ?.delete(
      resolvedId,
    );

  const nextId=
    candidateIds.find(
      id =>
        workbench
          ._verificationWorkbenchItems
          ?.has(id),
    )
    || "";

  workbench._selectedMessageRecordId="";

  staffVerificationRenderTimeline(
    workbench,
  );

  if (nextId) {
    selectStaffVerificationWorkbenchItem(
      workbench,
      nextId,
      {
        scroll: false,
      },
    );

    return;
  }

  const root=
    workbench.querySelector(
      "#staffVerificationQueue",
    );

  const itemsRoot=
    root?.querySelector(
      ".staff-verification-items",
    );

  const footer=
    root?.querySelector(
      ".staff-verification-footer",
    );

  if (itemsRoot) {
    itemsRoot.innerHTML=
      `<div class="empty compact">ยังไม่ได้เลือกรายการ</div>`;
  }

  if (footer) {
    staffVerificationRenderInspectorFooter(
      footer,
    );
  }
}


const REVIEW_RESOLUTION_CLAIM_CONFLICTS =
  new Set([
    "LEASE_VERSION_REQUIRED",
    "CLAIM_REQUIRED",
    "CLAIM_EXPIRED",
    "CLAIM_OWNED_BY_OTHER",
    "STALE_CLAIM_VERSION",
    "MESSAGE_OUTSIDE_CURRENT_SETTLEMENT",
    "MESSAGE_ROUND_NOT_CURRENT",
    "MESSAGE_LINE_GROUP_CONFIG_MISMATCH",
    "MESSAGE_OUTSIDE_STAFF_SCOPE",
    "STAFF_NOT_ACTIVE",
  ]);


function reviewResolutionLeaseVersion(
  card,
) {
  if (
    !card?._workbenchActor
      ?.staff_id
  ) {
    return null;
  }

  const leaseVersion =
    Number(
      card?._reviewItem
        ?.lease_version
      ?? card?.dataset
        ?.leaseVersion
      ?? null,
    );

  if (
    !Number.isInteger(
      leaseVersion,
    )
    || leaseVersion <= 0
  ) {
    return null;
  }

  return leaseVersion;
}


function withReviewResolutionLease(
  card,
  body,
) {
  if (!reviewActorCanWrite(card?._workbenchActor)) {
    throw new Error("STAFF_IDENTITY_REQUIRED");
  }

  const leaseVersion =
    reviewResolutionLeaseVersion(
      card,
    );

  if (!leaseVersion) {
    throw new Error(
      "LEASE_VERSION_REQUIRED",
    );
  }

  return {
    ...body,
    lease_version:
      leaseVersion,
  };
}


function isReviewResolutionClaimConflict(
  error,
) {
  return Boolean(
    error?.payload
      ?.claim_conflict,
  )
  || REVIEW_RESOLUTION_CLAIM_CONFLICTS
    .has(
      error?.message,
    );
}


async function refreshReviewAfterResolutionConflict(
  card,
) {
  clearReviewPreview(
    card,
    "สิทธิ์ดำเนินการรายการเปลี่ยนแล้ว กรุณาตรวจสอบสถานะใหม่",
  );

  try {
    await refreshReviewClaimState(
      card,
    );
  } catch (refreshError) {
    console.warn(
      "failed to refresh Review claim after resolution conflict",
      refreshError,
    );
  }
}


async function applyReview(card) {
  if (!reviewCardCanMutate(card)) {
    return;
  }

  const reviewId = Number(card.dataset.reviewId);
  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );
  const correctedText = card.querySelector(".review-editor").value;
  const preview = card._reviewPreview;
  if (!preview || preview.correctedText !== correctedText) {
    clearReviewPreview(card, "ผลตรวจไม่ตรงกับข้อความปัจจุบัน กรุณาตรวจผลใหม่");
    toast("กรุณาตรวจผลใหม่ก่อนยืนยัน", true);
    return;
  }
  if (!window.confirm("ยืนยันใช้ผลที่ตรวจแล้วแทนข้อมูลเดิม?")) return;
  const buttons = [...card.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const resolutionBody =
      withReviewResolutionLease(
        card,
        {
          review_id:
            reviewId,
          action:
            "CORRECT",
          corrected_text:
            correctedText,
          preview_token:
            preview.token,
        },
      );

    const payload =
      await api(
        "/api/review-resolve",
        {
          method: "POST",
          body:
            JSON.stringify(
              resolutionBody,
            ),
        },
      );
    card._reviewPreview = null;
    toast(`แก้ Review สำเร็จ ${formatNumber(payload.items?.length)} รายการ`);
    completeReviewResolutionLocally(
      card,
      messageRecordId,
    );
    if (
      state.authMode === "DASHBOARD"
    ) {
      await loadDashboard({
        silent: true,
        preserveReviewWorkbench: true,
      });
    }
  } catch (error) {
    if (
      [
        "PREVIEW_REQUIRED",
        "PREVIEW_EXPIRED",
        "PREVIEW_STALE",
        "PREVIEW_TOKEN_INVALID",
      ].includes(
        error.message,
      )
    ) {
      clearReviewPreview(
        card,
        "ข้อมูลเปลี่ยนแล้ว กรุณาตรวจผลใหม่ก่อนยืนยัน",
      );
    }

    if (
      isReviewResolutionClaimConflict(
        error,
      )
    ) {
      await refreshReviewAfterResolutionConflict(
        card,
      );
    }

    toast(
      `แก้ Review ไม่สำเร็จ: ${error.message}`,
      true,
    );
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

async function ignoreReview(event) {
  const card = event.currentTarget.closest(".review-card");

  if (!reviewCardCanMutate(card)) {
    return;
  }
  const reviewId = Number(card.dataset.reviewId);
  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );
  if (!window.confirm("ยืนยันว่าข้อความนี้ไม่ใช่ออเดอร์และให้ข้าม? ถ้ามีรายการ PARTIAL ที่เคยสร้างไว้ ระบบจะถอนรายการของข้อความนี้ออก")) return;
  event.currentTarget.disabled = true;
  try {
    const resolutionBody =
      withReviewResolutionLease(
        card,
        {
          review_id:
            reviewId,
          action:
            "IGNORE",
        },
      );

    await api(
      "/api/review-resolve",
      {
        method: "POST",
        body:
          JSON.stringify(
            resolutionBody,
          ),
      },
    );
    toast("ข้าม Review แล้ว");
    completeReviewResolutionLocally(
      card,
      messageRecordId,
    );
    if (
      state.authMode === "DASHBOARD"
    ) {
      await loadDashboard({
        silent: true,
        preserveReviewWorkbench: true,
      });
    }
  } catch (error) {
    if (
      isReviewResolutionClaimConflict(
        error,
      )
    ) {
      await refreshReviewAfterResolutionConflict(
        card,
      );
    }

    toast(
      `ข้าม Review ไม่สำเร็จ: ${error.message}`,
      true,
    );
  } finally {
    event.currentTarget.disabled = false;
  }
}



// ============================================================
// C3B-3 Human Verification Correction Browser
//
// This lifecycle is independent from live Review and
// post-close Review.
//
// Browser-controlled inputs are intentionally limited to:
// - message_record_id
// - exact observed lease_version
// - corrected_text
// - signed preview_token on correction Apply
//
// Confirm-as-is additionally echoes the exact source parser
// snapshot already returned by the authoritative Workbench.
//
// Staff identity, LINE Group scope, Settlement identity,
// corrected parser result and first_order_code stay server-side.
// ============================================================


function staffVerificationQueueQuery(
  {
    readMode = "INITIAL",
    offset = 0,
    limit = 50,
    attentionOffset = 0,
    attentionLimit = 50,
    highTotalOffset = 0,
    highTotalLimit = 50,
  } = {},
) {
  const params =
    new URLSearchParams(
      reviewWorkbenchQuery(),
    );

  params.set(
    "read_mode",
    String(readMode),
  );

  params.set(
    "verification_limit",
    String(limit),
  );

  params.set(
    "verification_offset",
    String(offset),
  );

  params.set(
    "attention_limit",
    String(attentionLimit),
  );

  params.set(
    "attention_offset",
    String(attentionOffset),
  );

  params.set(
    "high_total_limit",
    String(highTotalLimit),
  );

  params.set(
    "high_total_offset",
    String(highTotalOffset),
  );

  return params.toString();
}


function staffVerificationMessageRecordId(
  card,
) {
  return String(
    card?.dataset?.messageRecordId
    ?? card?._staffVerificationItem
      ?.message_record_id
    ?? "",
  ).trim();
}


function staffVerificationLeaseVersion(
  card,
) {
  const value =
    Number(
      card?.dataset?.leaseVersion
      ?? card?._staffVerificationItem
        ?.lease_version
      ?? 0,
    );

  if (
    !Number.isSafeInteger(value)
    || value <= 0
  ) {
    return null;
  }

  return value;
}


function staffVerificationParseReady(
  item,
) {
  return (
    String(
      item?.parse_status
      ?? "",
    )
      .trim()
      .toUpperCase()
    === "PARSED"
  );
}


function staffVerificationCanMutate(
  card,
) {
  return Boolean(
    card?._staffVerificationActor
      ?.staff_id
    && staffVerificationTimelineStatus(
      card?._staffVerificationItem,
    ) === "PENDING"
    && staffVerificationParseReady(
      card?._staffVerificationItem,
    )
    && card?._staffVerificationItem
      ?.claim_state === "MINE"
    && staffVerificationLeaseVersion(
      card,
    ),
  );
}


/*
 * Human Verification Revision Browser v1
 *
 * First-pass Human Verification remains PENDING-only.
 * Edit Again is intentionally a separate OPEN-Round flow.
 */
function staffVerificationRevisionStatusEligible(
  item,
) {
  const status =
    staffVerificationTimelineStatus(
      item,
    );

  return Boolean(
    (
      status === "HUMAN_VERIFIED"
      || status === "HUMAN_CORRECTED"
    )
    && String(
      item?.round_status
      ?? "",
    )
      .trim()
      .toUpperCase()
      .match(/^(OPEN|CLOSED)$/) !== null
  );
}


function staffVerificationRevisionEditing(
  card,
) {
  return Boolean(
    card?._staffVerificationItem
      ?._revision_editing
    === true,
  );
}


function staffVerificationRevisionNo(
  card,
) {
  const value =
    Number(
      card?._staffVerificationItem
        ?.revision_no,
    );

  return (
    Number.isSafeInteger(value)
    && value >= 1
  )
    ? value
    : null;
}


function staffVerificationCanRevise(
  card,
) {
  return Boolean(
    card?._staffVerificationActor
      ?.staff_id
    && staffVerificationRevisionStatusEligible(
      card?._staffVerificationItem,
    )
    && staffVerificationRevisionEditing(
      card,
    )
    && card?._staffVerificationItem
      ?.claim_state === "MINE"
    && staffVerificationLeaseVersion(
      card,
    )
    && staffVerificationRevisionNo(
      card,
    )
  );
}


function staffVerificationRevisionInitialText(
  item,
) {
  const currentHumanTruth =
    item?.corrected_text
    ?? item?.verified_normalized_text
    ?? null;

  if (
    currentHumanTruth != null
    && String(
      currentHumanTruth,
    ).trim()
  ) {
    return String(
      currentHumanTruth,
    );
  }

  return staffVerificationFullSourceText(
    item,
  );
}


function staffVerificationIssueText(
  issue,
) {
  if (
    typeof issue === "string"
  ) {
    return issue;
  }

  if (
    issue
    && typeof issue === "object"
  ) {
    return String(
      issue.reason
      ?? issue.code
      ?? issue.message
      ?? "รายละเอียดเพิ่มเติม",
    );
  }

  return String(
    issue
    ?? "",
  );
}


/* Review display order v3 */
let staffVerificationItemsViewSerial = 0;

const STAFF_VERIFICATION_CATEGORY_ORDER =
  new Map(
    ["A", "B", "E", "F", "G", "H", "L"]
      .map(
        (category, index) => [
          category,
          index,
        ],
      ),
  );


function staffVerificationItemKey(
  item,
) {
  return `${String(
    item?.category
    ?? "",
  )}${String(
    item?.code
    ?? "",
  )}`;
}


function staffVerificationCanonicalDisplayItems(
  items = [],
) {
  return [...(
    Array.isArray(items)
      ? items
      : []
  )]
    .sort(
      (left, right) => {
        const leftCategory =
          String(
            left?.category
            ?? "",
          );

        const rightCategory =
          String(
            right?.category
            ?? "",
          );

        const categoryDelta =
          (
            STAFF_VERIFICATION_CATEGORY_ORDER
              .get(leftCategory)
            ?? 999
          )
          - (
            STAFF_VERIFICATION_CATEGORY_ORDER
              .get(rightCategory)
            ?? 999
          );

        if (categoryDelta) {
          return categoryDelta;
        }

        return String(
          left?.code
          ?? "",
        ).localeCompare(
          String(
            right?.code
            ?? "",
          ),
          "en",
          {
            numeric: true,
          },
        );
      },
    );
}


function staffVerificationSourceCodePosition(
  code,
  sourceText,
) {
  const rawCode =
    String(
      code
      ?? "",
    ).trim();

  if (!rawCode) {
    return Number.MAX_SAFE_INTEGER;
  }

  const source =
    String(
      sourceText
      ?? "",
    );

  const escapedCode =
    rawCode.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

  const match =
    new RegExp(
      `(^|\\D)${escapedCode}(?=\\D|$)`,
      "u",
    ).exec(source);

  if (!match) {
    return Number.MAX_SAFE_INTEGER;
  }

  return (
    match.index
    + String(
      match[1]
      ?? "",
    ).length
  );
}


function staffVerificationSourceDisplayItems(
  items = [],
  sourceText = "",
) {
  const canonical =
    staffVerificationCanonicalDisplayItems(
      items,
    );

  return canonical
    .map(
      (item, canonicalIndex) => ({
        item,
        canonicalIndex,
        sourcePosition:
          staffVerificationSourceCodePosition(
            item?.code,
            sourceText,
          ),
      }),
    )
    .sort(
      (left, right) => {
        const positionDelta =
          left.sourcePosition
          - right.sourcePosition;

        if (positionDelta) {
          return positionDelta;
        }

        return (
          left.canonicalIndex
          - right.canonicalIndex
        );
      },
    )
    .map(
      ({ item }) => item,
    );
}


function staffVerificationItemRowsHtml(
  items = [],
) {
  if (
    !Array.isArray(items)
    || !items.length
  ) {
    return `
      <div class="muted small-text">
        ไม่มีรายการรหัส
      </div>
    `;
  }

  return `
    <div class="staff-verification-code-rows">
      ${items
        .map(
          (item) => `
            <div class="staff-verification-code-row">
              <strong class="staff-verification-code">
                ${escapeHtml(
                  staffVerificationItemKey(
                    item,
                  ),
                )}
              </strong>
              <span class="staff-verification-quantity">
                ${formatNumber(
                  Number(
                    item?.quantity
                    ?? 0,
                  ),
                )}
              </span>
            </div>
          `,
        )
        .join("")}
    </div>
  `;
}


function staffVerificationCategoryItemsHtml(
  items = [],
) {
  const canonical =
    staffVerificationCanonicalDisplayItems(
      items,
    );

  if (!canonical.length) {
    return `
      <div class="muted small-text">
        ไม่มีรายการรหัส
      </div>
    `;
  }

  const grouped =
    new Map();

  for (const item of canonical) {
    const category =
      String(
        item?.category
        ?? "-",
      );

    if (!grouped.has(category)) {
      grouped.set(
        category,
        [],
      );
    }

    grouped.get(category).push(item);
  }

  return `
    <div class="staff-verification-category-groups">
      ${[...grouped.entries()]
        .map(
          ([category, groupItems]) => `
            <section class="staff-verification-category-group">
              <div class="staff-verification-category-heading">
                หมวด ${escapeHtml(category)}
              </div>
              ${staffVerificationItemRowsHtml(
                groupItems,
              )}
            </section>
          `,
        )
        .join("")}
    </div>
  `;
}


function staffVerificationViewToggleHtml(
  sourceHtml,
  categoryHtml,
) {
  const serial =
    ++staffVerificationItemsViewSerial;

  const toggleId =
    `staffVerificationItemsView${serial}`;

  return `
    <div class="staff-verification-items-view">
      <input
        id="${toggleId}"
        class="staff-verification-items-toggle"
        type="checkbox"
      />

      <label
        class="staff-verification-items-switch"
        for="${toggleId}"
        title="สลับวิธีเรียงรายการ"
      >
        <span class="staff-verification-mode-source">
          ตามข้อความ
        </span>
        <span class="staff-verification-mode-category">
          ตามหมวดและรหัส
        </span>
      </label>

      <div class="staff-verification-source-order">
        ${sourceHtml}
      </div>

      <div class="staff-verification-category-order">
        ${categoryHtml}
      </div>
    </div>
  `;
}


function staffVerificationItemsHtml(
  items = [],
  sourceText = "",
) {
  const safeItems =
    Array.isArray(items)
      ? items
      : [];

  if (!safeItems.length) {
    return `
      <div class="muted small-text">
        ไม่มีรายการรหัส
      </div>
    `;
  }

  return staffVerificationViewToggleHtml(
    staffVerificationItemRowsHtml(
      staffVerificationSourceDisplayItems(
        safeItems,
        sourceText,
      ),
    ),
    staffVerificationCategoryItemsHtml(
      safeItems,
    ),
  );
}


function staffVerificationComparisonRowsHtml(
  beforeItems = [],
  afterItems = [],
  orderedItems = [],
) {
  const beforeMap =
    new Map(
      (
        Array.isArray(beforeItems)
          ? beforeItems
          : []
      ).map(
        (item) => [
          staffVerificationItemKey(
            item,
          ),
          item,
        ],
      ),
    );

  const afterMap =
    new Map(
      (
        Array.isArray(afterItems)
          ? afterItems
          : []
      ).map(
        (item) => [
          staffVerificationItemKey(
            item,
          ),
          item,
        ],
      ),
    );

  return orderedItems
    .map(
      (item) => {
        const key =
          staffVerificationItemKey(
            item,
          );

        const before =
          beforeMap.get(key)
          ?? null;

        const after =
          afterMap.get(key)
          ?? null;

        const beforeQty =
          before
            ? Number(
                before?.quantity
                ?? 0,
              )
            : null;

        const afterQty =
          after
            ? Number(
                after?.quantity
                ?? 0,
              )
            : null;

        const delta =
          (afterQty ?? 0)
          - (beforeQty ?? 0);

        let changeLabel =
          "ไม่เปลี่ยน";

        let changeClass =
          "same";

        if (
          beforeQty == null
          && afterQty != null
        ) {
          changeLabel =
            `เพิ่ม +${formatNumber(
              afterQty,
            )}`;
          changeClass =
            "added";
        } else if (
          beforeQty != null
          && afterQty == null
        ) {
          changeLabel =
            `ลบ -${formatNumber(
              beforeQty,
            )}`;
          changeClass =
            "removed";
        } else if (delta !== 0) {
          changeLabel =
            `${delta > 0 ? "+" : ""}${formatNumber(
              delta,
            )}`;
          changeClass =
            "changed";
        }

        return `
          <div class="staff-verification-compare-row">
            <div class="staff-verification-compare-cell before">
              <strong>${escapeHtml(key)}</strong>
              <span>
                ${
                  beforeQty == null
                    ? "—"
                    : formatNumber(
                        beforeQty,
                      )
                }
              </span>
            </div>

            <div class="staff-verification-compare-cell after">
              <strong>${escapeHtml(key)}</strong>
              <span>
                ${
                  afterQty == null
                    ? "—"
                    : formatNumber(
                        afterQty,
                      )
                }
              </span>
              <em class="staff-verification-change ${changeClass}">
                ${escapeHtml(
                  changeLabel,
                )}
              </em>
            </div>
          </div>
        `;
      },
    )
    .join("");
}


function staffVerificationComparisonHtml(
  beforeItems = [],
  afterItems = [],
  sourceText = "",
) {
  const union =
    new Map();

  for (const item of (
    Array.isArray(beforeItems)
      ? beforeItems
      : []
  )) {
    union.set(
      staffVerificationItemKey(
        item,
      ),
      item,
    );
  }

  for (const item of (
    Array.isArray(afterItems)
      ? afterItems
      : []
  )) {
    union.set(
      staffVerificationItemKey(
        item,
      ),
      item,
    );
  }

  const unionItems =
    [...union.values()];

  if (!unionItems.length) {
    return `
      <div class="muted small-text">
        ไม่มีรายการรหัสสำหรับเปรียบเทียบ
      </div>
    `;
  }

  const sourceRows =
    staffVerificationComparisonRowsHtml(
      beforeItems,
      afterItems,
      staffVerificationSourceDisplayItems(
        unionItems,
        sourceText,
      ),
    );

  const categoryRows =
    staffVerificationComparisonRowsHtml(
      beforeItems,
      afterItems,
      staffVerificationCanonicalDisplayItems(
        unionItems,
      ),
    );

  return `
    <div class="staff-verification-comparison">
      <div class="staff-verification-compare-head">
        <strong>ข้อมูลเดิม</strong>
        <strong>ข้อมูลหลังแก้ไข</strong>
      </div>

      ${staffVerificationViewToggleHtml(
        `
          <div class="staff-verification-compare-rows">
            ${sourceRows}
          </div>
        `,
        `
          <div class="staff-verification-compare-rows">
            ${categoryRows}
          </div>
        `,
      )}
    </div>
  `;
}


function staffVerificationClaimStatusHtml(
  item,
) {
  const verificationStatus =
    staffVerificationTimelineStatus(
      item,
    );

  if (verificationStatus !== "PENDING") {
    return `
      <div class="reason">
        <strong>
          ${escapeHtml(
            staffVerificationTimelineStatusLabel(
              item,
            ),
          )}
        </strong>
        <span class="muted">
          · อ่านอย่างเดียว
        </span>
      </div>
    `;
  }

  if (!staffVerificationParseReady(item)) {
    return `
      <div class="reason">
        <strong>
          รายการนี้ไม่พร้อมตรวจยืนยัน
        </strong>
        <span class="muted">
          · สถานะข้อความ
          ${escapeHtml(
            String(
              item?.parse_status
              ?? "-",
            ),
          )}
          · อ่านอย่างเดียว
        </span>
      </div>
    `;
  }

  const claimState =
    item?.claim_state
    ?? "AVAILABLE";

  if (claimState === "MINE") {
    return `
      <div class="reason">
        <strong>
          คุณกำลังตรวจยืนยันรายการนี้
        </strong>

        ${
          item?.claim_expires_at
            ? `
              <span class="muted">
                · สิทธิ์ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>
            `
            : ""
        }

        <span class="review-claim-actions staff-verification-claim-actions">
          <button
            type="button"
            class="button ghost small renew-staff-verification"
          >
            ต่อเวลา
          </button>

          <button
            type="button"
            class="button ghost small release-staff-verification"
          >
            คืนรายการ
          </button>
        </span>
      </div>
    `;
  }

  if (
    claimState === "AVAILABLE"
    || claimState === "EXPIRED"
  ) {
    return `
      <div class="reason">
        <strong>
          รายการพร้อมรับตรวจยืนยัน
        </strong>

        <span class="review-claim-actions staff-verification-claim-actions">
          <button
            type="button"
            class="button primary small claim-staff-verification"
          >
            เริ่มตรวจ
          </button>
        </span>
      </div>
    `;
  }

  if (
    claimState === "CLAIMED_BY_OTHER"
    || claimState === "OTHER"
  ) {
    const holder =
      item?.claimed_by_display_name
      || item?.claimed_by_staff_code
      || "เจ้าหน้าที่อื่น";

    return `
      <div class="reason">
        <strong>
          กำลังตรวจโดย
          ${escapeHtml(holder)}
        </strong>

        ${
          item?.claim_expires_at
            ? `
              <span class="muted">
                · ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>
            `
            : ""
        }
      </div>
    `;
  }

  return `
    <div class="reason">
      <strong>
        ไม่สามารถระบุสถานะการรับรายการได้
      </strong>
    </div>
  `;
}



function staffVerificationResolutionHtml(
  item,
  correctedText = null,
) {

  const status =
    staffVerificationTimelineStatus(
      item,
    );

  if (
    staffVerificationRevisionStatusEligible(
      item,
    )
  ) {
    const claimState =
      item?.claim_state
      ?? "AVAILABLE";

    if (
      claimState === "CLAIMED_BY_OTHER"
      || claimState === "OTHER"
    ) {
      return "";
    }

    const editing =
      item?._revision_editing
      === true;

    const revisionNo =
      Number(
        item?.revision_no,
      );

    if (
      editing
      && claimState === "MINE"
      && Number.isSafeInteger(
        revisionNo,
      )
      && revisionNo >= 1
    ) {
      const initialText =
        staffVerificationRevisionInitialText(
          item,
        );

      return `
        <div class="staff-verification-resolution">
          <div class="staff-verification-primary-action">
            <strong>
              แก้ไข Human Truth อีกครั้ง
            </strong>

            <span class="muted small-text">
              Revision ปัจจุบัน #${escapeHtml(
                revisionNo,
              )}
            </span>
          </div>

          <details
            class="staff-verification-correction-panel"
            open
          >
            <summary>
              แก้ไขอีกครั้ง
            </summary>

            <div class="staff-verification-correction-body">
              <div class="muted small-text">
                เริ่มจาก Human Truth ปัจจุบัน
                แก้ข้อความ แล้วตรวจผลก่อนยืนยัน
              </div>

              <label class="editor-label">
                ข้อความที่ถูกต้อง

                <textarea
                  class="review-editor staff-verification-correction"
                  rows="4"
                >${escapeHtml(initialText)}</textarea>
              </label>

              <div class="review-actions">
                <button
                  type="button"
                  class="button ghost small preview-staff-verification-correction"
                >
                  ตรวจผลที่แก้ไข
                </button>

                <button
                  type="button"
                  class="button primary small apply-staff-verification-correction"
                  disabled
                >
                  ยืนยันการแก้ไข
                </button>
              </div>

              <div class="staff-verification-preview"></div>
            </div>
          </details>
        </div>
      `;
    }

    return `
      <div class="staff-verification-resolution">
        <div class="staff-verification-primary-action">
          <button
            type="button"
            class="button primary small start-staff-verification-revision"
          >
            แก้ไขอีกครั้ง
          </button>

          <span class="muted small-text">
            ใช้เมื่อผลที่ตรวจไว้ต้องการแก้ไขอีกครั้ง
          </span>
        </div>
      </div>
    `;
  }

  if (
    staffVerificationTimelineStatus(
      item,
    ) !== "PENDING"
    || !staffVerificationParseReady(
      item,
    )
    || item?.claim_state !== "MINE"
  ) {
    return "";
  }

  const initialText =
    correctedText == null
      ? staffVerificationFullSourceText(
          item,
        )
      : String(
          correctedText,
        );

  return `
    <div class="staff-verification-resolution">
      <div class="staff-verification-primary-action">
        <button
          type="button"
          class="button primary small confirm-staff-verification"
        >
          ยืนยันถูกต้อง
        </button>

        <span class="muted small-text">
          ใช้เมื่อรหัสและยอดที่ระบบอ่านตรงกับข้อความต้นทาง
        </span>
      </div>

      <details
        class="staff-verification-correction-panel"
        ${
          item?.needs_interpretation
            ? "open"
            : ""
        }
      >
        <summary>
          แก้ไขออเดอร์
        </summary>

        <div class="staff-verification-correction-body">
          <div class="muted small-text">
            ใช้เมื่อระบบอ่านรหัสหรือยอดไม่ถูกต้อง
            แก้ข้อความให้ถูกต้อง แล้วตรวจผลก่อนยืนยัน
          </div>

          <label class="editor-label">
            ข้อความที่ถูกต้อง

            <textarea
              class="review-editor staff-verification-correction"
              rows="4"
            >${escapeHtml(initialText)}</textarea>
          </label>

          <div class="review-actions">
            <button
              type="button"
              class="button ghost small preview-staff-verification-correction"
            >
              ตรวจผลที่แก้ไข
            </button>

            <button
              type="button"
              class="button primary small apply-staff-verification-correction"
              disabled
            >
              ยืนยันการแก้ไข
            </button>
          </div>

          <div class="staff-verification-preview"></div>
        </div>
      </details>
    </div>
  `;
}


function staffVerificationImageEvidenceHtml(
  item,
  {
    compact = false,
  } = {},
) {
  const messageType =
    String(
      item?.message_type
      ?? "",
    ).toUpperCase();

  if (messageType !== "IMAGE") {
    return "";
  }

  const signedUrl =
    String(
      item?.image_evidence_url
      ?? "",
    ).trim();

  if (!signedUrl) {
    if (
      item?.has_image_evidence
      !== true
    ) {
      return "";
    }

    return `
      <div class="review-image-evidence staff-verification-image-evidence unavailable">
        <div class="muted small-text">
          🖼 มีรูปภาพต้นฉบับ แต่ไม่สามารถโหลด Preview ได้ในขณะนี้
        </div>
      </div>
    `;
  }

  const escapedUrl =
    escapeHtml(
      signedUrl,
    );

  return `
    <figure
      class="
        review-image-evidence
        staff-verification-image-evidence
        ${
          compact
            ? "compact"
            : ""
        }
      "
    >
      <a
        class="staff-verification-image-link"
        href="${escapedUrl}"
        target="_blank"
        rel="noopener noreferrer"
        title="เปิดภาพต้นฉบับขนาดเต็ม"
      >
        <img
          class="staff-verification-inline-image"
          src="${escapedUrl}"
          alt="ภาพข้อความต้นฉบับ"
          loading="lazy"
        >
      </a>

      ${
        compact
          ? ""
          : `
            <figcaption class="muted small-text">
              ภาพต้นฉบับ · กดภาพเพื่อเปิดขนาดเต็ม
            </figcaption>
          `
      }
    </figure>
  `;
}


/* Review Inspector source-first v1 */
/* Review Split View v1 */

function staffVerificationCardHtml(
  item,
) {
  const messageRecordId =
    String(
      item?.message_record_id
      ?? "",
    );

  const roundLabel =
    item?.round_no == null
      ? "ไม่ระบุรอบ"
      : `รอบ ${formatNumber(
          item.round_no,
        )}`;

  const eventTime =
    item?.event_timestamp
    || item?.message_created_at
    || item?.review_created_at
    || null;

  const sourceText =
    staffVerificationFullSourceText(
      item,
    );

  return `
    <article
      class="review-card staff-verification-card"
      data-message-record-id="${escapeHtml(
        messageRecordId,
      )}"
    >
      ${staffVerificationImageEvidenceHtml(item)}
      <div class="reason staff-verification-source verification-inspector-source-first">
        <strong>
          ข้อความต้นฉบับ
        </strong>
        <div class="staff-verification-source-text">
          ${escapeHtml(sourceText)}
        </div>
      </div>
      <div class="review-meta staff-verification-meta">
        ${
          item?.review_id
            ? `
              <span class="staff-verification-review-id">
                <strong>
                  Review #${escapeHtml(
                    item.review_id,
                  )}
                </strong>
              </span>
            `
            : ""
        }

        <span class="staff-verification-message-type">
          ${
            String(
              item?.message_type
              ?? "",
            ).toLowerCase()
            === "image"
              ? "🖼 รูปภาพ"
              : "💬 ข้อความ"
          }
        </span>
        <span>
          <strong>
            ${escapeHtml(
              item?.line_group_name
              || item?.line_group_id
              || "ไม่ระบุกลุ่ม",
            )}
          </strong>
        </span>

        <span>
          ${escapeHtml(
            item?.summary_group_name
            || item?.summary_group_id
            || "-",
          )}
        </span>

        <span>
          ${escapeHtml(roundLabel)}
        </span>

        ${
          eventTime
            ? `
                <span>
                  ${escapeHtml(
                    formatBangkokTime(
                      eventTime,
                    ),
                  )}
                </span>
              `
            : ""
        }

        <span>
          ยอด
          <strong>
            ${formatNumber(
              Number(
                item?.message_order_total
                ?? 0,
              ),
            )}
          </strong>
        </span>
      </div>

      <div class="staff-verification-claim-state">
        ${staffVerificationClaimStatusHtml(
          item,
        )}
      </div>

      <div class="reason staff-verification-result">
        <strong>
          ระบบอ่านเป็น
        </strong>

        ${staffVerificationItemsHtml(
          item?.items
          ?? [],
          sourceText,
        )}
      </div>

      <div class="staff-verification-resolution-root">
        ${staffVerificationResolutionHtml(
          item,
        )}
      </div>
    </article>
  `;
}


function hydrateStaffVerificationCards(
  root,
  items = [],
  actor = null,
) {
  if (!root) {
    return;
  }

  root._staffVerificationActor =
    actor
    ?? root._staffVerificationActor
    ?? null;

  const itemByMessageId =
    new Map(
      (items ?? [])
        .map(
          (item) => [
            String(
              item?.message_record_id
              ?? "",
            ),
            item,
          ],
        )
        .filter(
          ([messageRecordId]) =>
            Boolean(messageRecordId),
        ),
    );

  root
    .querySelectorAll(
      ".staff-verification-card",
    )
    .forEach(
      (card) => {
        const messageRecordId =
          String(
            card.dataset
              .messageRecordId
            ?? "",
          );

        const item =
          itemByMessageId.get(
            messageRecordId,
          );

        if (!item) {
          return;
        }

        card._staffVerificationItem =
          item;

        card._staffVerificationActor =
          actor
          ?? root._staffVerificationActor
          ?? null;

        const leaseVersion =
          Number(
            item?.lease_version,
          );

        if (
          Number.isSafeInteger(
            leaseVersion,
          )
          && leaseVersion > 0
        ) {
          card.dataset.leaseVersion =
            String(
              leaseVersion,
            );
        } else {
          delete card.dataset
            .leaseVersion;
        }
      },
    );
}


function staffVerificationItemsTotal(
  items = [],
) {
  if (!Array.isArray(items)) {
    return 0;
  }

  return items.reduce(
    (total, item) => {
      const quantity =
        Number(
          item?.quantity
          ?? 0,
        );

      return total + (
        Number.isFinite(quantity)
          ? quantity
          : 0
      );
    },
    0,
  );
}


function staffVerificationOriginalTotal(
  item = {},
) {
  const messageOrderTotal =
    Number(
      item?.message_order_total,
    );

  if (
    Number.isFinite(
      messageOrderTotal,
    )
  ) {
    return messageOrderTotal;
  }

  return staffVerificationItemsTotal(
    item?.items
    ?? [],
  );
}


function staffVerificationPreviewHtml(
  preview = {},
  originalItem = {},
) {
  const warnings =
    Array.isArray(
      preview?.warnings,
    )
      ? preview.warnings
      : [];

  const errors =
    Array.isArray(
      preview?.errors,
    )
      ? preview.errors
      : [];

  const previewItems =
    Array.isArray(
      preview?.items,
    )
      ? preview.items
      : [];

  const originalTotal =
    staffVerificationOriginalTotal(
      originalItem,
    );

  const previewTotal =
    staffVerificationItemsTotal(
      previewItems,
    );

  const hasPreviewTotal =
    previewItems.length > 0;

  const difference =
    previewTotal
    - originalTotal;

  const differenceLabel =
    difference > 0
      ? `+${formatNumber(
          difference,
        )}`
      : formatNumber(
          difference,
        );

  const totalSummary = `
    <div class="reason">
      <strong>
        สรุปยอดหลังแก้ไข
      </strong>

      <div class="small-text">
        ยอดเดิม:
        <strong>
          ${formatNumber(
            originalTotal,
          )}
        </strong>
      </div>

      <div class="small-text">
        ยอดใหม่:
        <strong>
          ${
            hasPreviewTotal
              ? formatNumber(
                  previewTotal,
                )
              : "-"
          }
        </strong>
      </div>

      ${
        hasPreviewTotal
          ? `
            <div class="small-text">
              ผลต่าง:
              <strong>
                ${differenceLabel}
              </strong>
            </div>
          `
          : `
            <div class="muted small-text">
              ยังไม่สามารถคำนวณยอดใหม่ได้
            </div>
          `
      }
    </div>
  `;

  const lifecycleMessage =
    preview?.round_status === "CLOSED"
      ? `
        <div class="reason">
          <strong>
            รอบนี้ปิดแล้ว
          </strong>
          <span class="muted">
            การยืนยันแก้ไขจะบันทึก Human Truth
            แต่จะไม่แก้ canonical order rows ของรอบที่ปิดแล้ว
          </span>
        </div>
      `
      : `
        <div class="reason">
          <strong>
            รอบปัจจุบันยังเปิดอยู่
          </strong>
          <span class="muted">
            หากยืนยัน ระบบสามารถปรับ canonical order rows
            ตาม Human Truth ได้
          </span>
        </div>
      `;

  return `
    <div class="preview-box">
      <div class="preview-heading">
        ผลตรวจ
        <span class="muted">
          ${escapeHtml(
            preview?.status
            ?? "ไม่ระบุสถานะ",
          )}
        </span>
      </div>

      ${totalSummary}

      ${staffVerificationComparisonHtml(
        originalItem?.items
        ?? [],
        previewItems,
        preview?.normalized_text
        ?? originalItem?.text
        ?? originalItem?.display_text
        ?? originalItem?.raw_text
        ?? originalItem?.normalized_text
        ?? "",
      )}

      ${
        warnings.length
          ? `
            <div class="reason">
              <strong>คำเตือน</strong>
              ${warnings
                .map(
                  (warning) => `
                    <div class="muted small-text">
                      ${escapeHtml(
                        staffVerificationIssueText(
                          warning,
                        ),
                      )}
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : ""
      }

      ${
        errors.length
          ? `
            <div class="reason">
              <strong>ข้อผิดพลาด</strong>
              ${errors
                .map(
                  (error) => `
                    <div class="muted small-text">
                      ${escapeHtml(
                        staffVerificationIssueText(
                          error,
                        ),
                      )}
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : ""
      }

      ${lifecycleMessage}

      ${
        preview?.can_apply
          ? `
            <div class="muted small-text">
              ผลตรวจพร้อมยืนยัน
            </div>
          `
          : `
            <div class="muted small-text">
              ยังยืนยันไม่ได้ กรุณาแก้ข้อความแล้วตรวจอีกครั้ง
            </div>
          `
      }
    </div>
  `;
}


function clearStaffVerificationPreview(
  card,
  message = "",
) {
  if (!card) {
    return;
  }

  card._staffVerificationPreview =
    null;

  const previewArea =
    card.querySelector(
      ".staff-verification-preview",
    );

  if (previewArea) {
    previewArea.innerHTML =
      message
        ? `
          <div class="muted small-text">
            ${escapeHtml(message)}
          </div>
        `
        : "";
  }

  const applyButton =
    card.querySelector(
      ".apply-staff-verification-correction",
    );

  if (applyButton) {
    applyButton.disabled =
      true;
  }
}


function staffVerificationErrorCode(
  error,
) {
  return String(
    error?.payload?.error
    ?? error?.message
    ?? "",
  );
}


const STAFF_VERIFICATION_STATE_CONFLICTS =
  new Set([
    "MESSAGE_NOT_FOUND",
    "MESSAGE_ALREADY_VERIFIED",
    "MESSAGE_NOT_VERIFIED",
    "MESSAGE_NOT_READY_FOR_REVISION",
    "VERIFICATION_MESSAGE_CONTEXT_MISMATCH",
    "STALE_VERIFICATION_REVISION",
    "REVISION_OPEN_ROUND_ONLY",
    "MESSAGE_ALREADY_UNSENT",
    "MESSAGE_NOT_READY_FOR_VERIFICATION",
    "MESSAGE_HAS_NO_ORDER_ITEMS",
    "MESSAGE_OUTSIDE_STAFF_SCOPE",
    "MESSAGE_OUTSIDE_CURRENT_SETTLEMENT",
    "MESSAGE_ROUND_NOT_CURRENT",
    "MESSAGE_LINE_GROUP_CONFIG_MISMATCH",
    "VERIFICATION_SOURCE_CHANGED",
    "CLAIM_REQUIRED",
    "CLAIM_EXPIRED",
    "CLAIM_OWNED_BY_OTHER",
    "STALE_CLAIM_VERSION",
    "CLAIM_RELEASE_FAILED",
    "SETTLEMENT_NOT_OPEN",
    "NO_OPEN_SETTLEMENT",
    "STAFF_NOT_ACTIVE",
  ]);


const STAFF_VERIFICATION_PREVIEW_ERRORS =
  new Set([
    "VERIFICATION_PREVIEW_REQUIRED",
    "VERIFICATION_PREVIEW_EXPIRED",
    "VERIFICATION_PREVIEW_STALE",
    "VERIFICATION_PREVIEW_TOKEN_INVALID",
  ]);


function isStaffVerificationStateConflict(
  error,
) {
  return STAFF_VERIFICATION_STATE_CONFLICTS
    .has(
      staffVerificationErrorCode(
        error,
      ),
    );
}


function renderStaffVerificationPage(
  root,
  {
    items = [],
    pagination = {},
    actor = null,
    append = false,
  } = {},
) {
  if (!root) {
    return;
  }

  root._staffVerificationActor =
    actor
    ?? root._staffVerificationActor
    ?? null;

  const itemsRoot =
    root.querySelector(
      ".staff-verification-items",
    );

  const footer =
    root.querySelector(
      ".staff-verification-footer",
    );

  if (
    !itemsRoot
    || !footer
  ) {
    return;
  }

  const cardsHtml =
    (items ?? [])
      .map(
        staffVerificationCardHtml,
      )
      .join("");

  if (append) {
    itemsRoot.insertAdjacentHTML(
      "beforeend",
      cardsHtml,
    );
  } else {
    itemsRoot.innerHTML =
      cardsHtml
      || `
        <div class="empty compact">
          ไม่มีออเดอร์ที่รอตรวจยืนยัน
        </div>
      `;
  }

  hydrateStaffVerificationCards(
    root,
    items,
    actor,
  );

  const total =
    Number(
      pagination?.total
      ?? 0,
    );

  const returned =
    Number(
      pagination?.returned
      ?? items.length,
    );

  const resolvedOffset =
    Number(
      pagination?.offset
      ?? 0,
    );

  const loaded =
    itemsRoot.querySelectorAll(
      ".staff-verification-card",
    ).length;

  const nextOffset =
    resolvedOffset
    + returned;

  footer.innerHTML = `
    <div class="muted small-text">
      แสดง
      ${formatNumber(loaded)}
      จาก
      ${formatNumber(total)}
      รายการ
    </div>

    ${
      pagination?.has_more
        ? `
          <button
            type="button"
            class="button ghost small load-more-staff-verifications"
            data-next-offset="${escapeHtml(
              nextOffset,
            )}"
          >
            โหลดเพิ่ม
          </button>
        `
        : ""
    }
  `;

  const loadMore =
    footer.querySelector(
      ".load-more-staff-verifications",
    );

  if (loadMore) {
    loadMore.addEventListener(
      "click",
      async (event) => {
        const next =
          Number(
            event.currentTarget
              .dataset.nextOffset
            || 0,
          );

        event.currentTarget.disabled =
          true;

        await loadStaffVerificationPage(
          root,
          {
            offset:
              next,

            append:
              true,
          },
        );
      },
    );
  }
}


async function loadStaffVerificationPage(
  root,
  {
    offset = 0,
    append = false,
  } = {},
) {
  if (
    !root
    || state.authMode !== "STAFF"
  ) {
    return;
  }

  const payload =
    await api(
      `/api/staff-workbench?${staffVerificationQueueQuery(
        {
          offset,
          limit: 50,
        },
      )}`,
    );

  renderStaffVerificationPage(
    root,
    {
      items:
        payload.verification_items
        ?? [],

      pagination:
        payload.verification_pagination
        ?? {},

      actor:
        payload.actor
        ?? null,

      append,
    },
  );
}


async function reloadStaffVerificationQueue(
  root,
) {
  const workbench =
    root?.closest?.(
      "#staffVerificationWorkbench",
    )
    ?? null;

  const selectedMessageRecordId =
    workbench
      ?._selectedMessageRecordId
    ?? null;

  await loadReviews();

  if (!selectedMessageRecordId) {
    return;
  }

  const refreshed =
    $("#staffVerificationWorkbench");

  if (
    refreshed
      ?._verificationWorkbenchItems
      ?.has(
        selectedMessageRecordId,
      )
  ) {
    selectStaffVerificationWorkbenchItem(
      refreshed,
      selectedMessageRecordId,
      {
        scroll: false,
      },
    );
  }
}

function staffVerificationApplyLocalClaimState(
  root,
  messageRecordId,
  action,
  payload,
) {
  const workbench =
    root?.closest?.(
      "#staffVerificationWorkbench",
    )
    ?? null;

  const key =
    String(
      messageRecordId
      ?? "",
    );

  const item =
    workbench
      ?._verificationWorkbenchItems
      ?.get(key)
    ?? null;

  if (
    !workbench
    || !item
  ) {
    return false;
  }

  const claim =
    payload?.claim
    ?? {};

  const actor =
    workbench
      ._verificationWorkbenchActor
    ?? {};

  const isRelease =
    action === "RELEASE";

  const nextItem =
    isRelease
      ? {
          ...item,
          claim_state:
            "AVAILABLE",
          claimed_by_staff_id:
            null,
          claimed_by_staff_code:
            null,
          claimed_by_display_name:
            null,
          claimed_at:
            null,
          claim_expires_at:
            null,
          lease_version:
            null,
        }
      : {
          ...item,
          claim_state:
            "MINE",
          claimed_by_staff_id:
            actor.staff_id
            ?? item.claimed_by_staff_id
            ?? null,
          claimed_by_staff_code:
            actor.staff_code
            ?? item.claimed_by_staff_code
            ?? null,
          claimed_by_display_name:
            actor.display_name
            ?? item.claimed_by_display_name
            ?? null,
          claimed_at:
            claim.claimed_at
            ?? item.claimed_at
            ?? null,
          claim_expires_at:
            claim.claim_expires_at
            ?? item.claim_expires_at
            ?? null,
          lease_version:
            claim.lease_version
            ?? item.lease_version
            ?? null,
        };

  workbench
    ._verificationWorkbenchItems
    .set(
      key,
      nextItem,
    );

  staffVerificationRenderTimeline(
    workbench,
  );

  selectStaffVerificationWorkbenchItem(
    workbench,
    key,
    {
      scroll: false,
    },
  );

  return true;
}


async function startStaffVerificationRevision(
  card,
  button,
) {
  const root =
    card?.closest(
      "#staffVerificationQueue",
    );

  const workbench =
    root?.closest?.(
      "#staffVerificationWorkbench",
    )
    ?? null;

  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );

  const currentItem =
    card?._staffVerificationItem
    ?? null;

  if (
    !root
    || !workbench
    || !messageRecordId
    || !workbench?._verificationWorkbenchActor?.staff_id
    || !staffVerificationRevisionStatusEligible(
      currentItem,
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    const query =
      new URLSearchParams();

    query.set(
      "message_record_id",
      messageRecordId,
    );

    const summaryGroupId =
      String(
        currentItem?.summary_group_id
        ?? "",
      ).trim();

    if (summaryGroupId) {
      query.set(
        "group",
        summaryGroupId,
      );
    }

    const exactPayload =
      await api(
        `/api/staff-verification-message?${query.toString()}`,
      );

    const exactItem =
      exactPayload?.item
      ?? null;

    if (
      String(
        exactItem?.message_record_id
        ?? "",
      ) !== messageRecordId
    ) {
      throw new Error(
        "MESSAGE_NOT_FOUND",
      );
    }

    if (
      !staffVerificationRevisionStatusEligible(
        exactItem,
      )
    ) {
      throw new Error(
        "REVISION_OPEN_ROUND_ONLY",
      );
    }

    const revisionNo =
      Number(
        exactItem?.revision_no,
      );

    if (
      !Number.isSafeInteger(
        revisionNo,
      )
      || revisionNo < 1
    ) {
      throw new Error(
        "MESSAGE_NOT_VERIFIED",
      );
    }

    const claimPayload =
      await api(
        "/api/staff-verification-claim",
        {
          method: "POST",
          body:
            JSON.stringify({
              action:
                "CLAIM",

              message_record_id:
                messageRecordId,

              revision_mode:
                true,

              revision_no:
                revisionNo,

              lease_seconds:
                300,
            }),
        },
      );

    const claim =
      claimPayload?.claim
      ?? {};

    const leaseVersion =
      Number(
        claim?.lease_version,
      );

    if (
      !Number.isSafeInteger(
        leaseVersion,
      )
      || leaseVersion < 1
    ) {
      throw new Error(
        "LEASE_VERSION_REQUIRED",
      );
    }

    const actor =
      workbench
        ._verificationWorkbenchActor
      ?? {};

    const nextItem = {
      ...currentItem,
      ...exactItem,

      _revision_editing:
        true,

      claim_state:
        "MINE",

      claimed_by_staff_id:
        actor.staff_id
        ?? exactItem?.claimed_by_staff_id
        ?? null,

      claimed_by_staff_code:
        actor.staff_code
        ?? exactItem?.claimed_by_staff_code
        ?? null,

      claimed_by_display_name:
        actor.display_name
        ?? exactItem?.claimed_by_display_name
        ?? null,

      claimed_at:
        claim?.claimed_at
        ?? exactItem?.claimed_at
        ?? null,

      claim_expires_at:
        claim?.claim_expires_at
        ?? exactItem?.claim_expires_at
        ?? null,

      lease_version:
        leaseVersion,
    };

    workbench
      ._verificationWorkbenchItems
      .set(
        messageRecordId,
        nextItem,
      );

    staffVerificationRenderTimeline(
      workbench,
    );

    selectStaffVerificationWorkbenchItem(
      workbench,
      messageRecordId,
      {
        scroll: false,
      },
    );

    toast(
      "เปิดแก้ไขอีกครั้งแล้ว",
    );

  } catch (error) {
    if (
      isStaffVerificationStateConflict(
        error,
      )
    ) {
      try {
        await reloadStaffVerificationQueue(
          root,
        );
      } catch (refreshError) {
        console.warn(
          "refresh Human Verification after revision start conflict failed",
          refreshError,
        );
      }
    }

    toast(
      `เปิดแก้ไขอีกครั้งไม่สำเร็จ: ${
        staffVerificationErrorCode(
          error,
        )
      }`,
      true,
    );

  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


async function mutateStaffVerificationClaim(
  card,
  action,
) {
  const root =
    card?.closest(
      "#staffVerificationQueue",
    );

  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );

  if (
    !root
    || !messageRecordId
  ) {
    return;
  }

  const body = {
    action,

    message_record_id:
      messageRecordId,
  };

  if (action === "CLAIM") {
    body.lease_seconds =
      300;
  } else {
    const leaseVersion =
      staffVerificationLeaseVersion(
        card,
      );

    if (!leaseVersion) {
      toast(
        "ไม่พบ lease version ปัจจุบัน",
        true,
      );

      await reloadStaffVerificationQueue(
        root,
      );

      return;
    }

    body.lease_version =
      leaseVersion;
  }

  const buttons = [
    ...card.querySelectorAll(
      ".staff-verification-claim-actions button",
    ),
  ];

  buttons.forEach(
    (button) => {
      button.disabled = true;
    },
  );

  try {
    const payload =
      await api(
        "/api/staff-verification-claim",
        {
          method: "POST",

          body:
            JSON.stringify(
              body,
            ),
        },
      );

    toast(
      action === "CLAIM"
        ? payload?.claim?.status === "RENEWED"
          ? "ต่อเวลารายการตรวจยืนยันแล้ว"
          : "รับรายการตรวจยืนยันแล้ว"
        : "คืนรายการตรวจยืนยันแล้ว",
    );

    const appliedLocally =
      staffVerificationApplyLocalClaimState(
        root,
        messageRecordId,
        action,
        payload,
      );

    if (!appliedLocally) {
      await reloadStaffVerificationQueue(
        root,
      );
    }
  } catch (error) {
    try {
      await reloadStaffVerificationQueue(
        root,
      );
    } catch (refreshError) {
      console.warn(
        "refresh Human Verification claim failed",
        refreshError,
      );
    }

    toast(
      `${
        action === "CLAIM"
          ? "รับ/ต่อเวลารายการตรวจยืนยัน"
          : "คืนรายการตรวจยืนยัน"
      } ไม่สำเร็จ: ${
        staffVerificationErrorCode(
          error,
        )
      }`,
      true,
    );
  } finally {
    if (card.isConnected) {
      buttons.forEach(
        (button) => {
          button.disabled = false;
        },
      );
    }
  }
}


async function confirmStaffVerification(
  card,
  button,
) {
  if (
    !staffVerificationCanMutate(
      card,
    )
  ) {
    return;
  }

  const root =
    card.closest(
      "#staffVerificationQueue",
    );

  const item =
    card._staffVerificationItem;

  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );

  const leaseVersion =
    staffVerificationLeaseVersion(
      card,
    );

  if (
    !root
    || !messageRecordId
    || !leaseVersion
  ) {
    return;
  }

  if (
    !window.confirm(
      "ยืนยันว่าออเดอร์นี้ถูกต้องตามผล Parser ปัจจุบัน?",
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    await api(
      "/api/staff-verification-verify",
      {
        method: "POST",

        body:
          JSON.stringify({
            message_record_id:
              messageRecordId,

            lease_version:
              leaseVersion,

            parser_version:
              item?.parser_version,

            normalized_text:
              item?.normalized_text,

            items:
              item?.items,
          }),
      },
    );

    toast(
      "ยืนยันออเดอร์แล้ว",
    );

    await reloadStaffVerificationQueuePreservingPosition(
      root,
      messageRecordId,
    );
  } catch (error) {
    if (
      isStaffVerificationStateConflict(
        error,
      )
    ) {
      try {
        await reloadStaffVerificationQueue(
          root,
        );
      } catch (refreshError) {
        console.warn(
          "refresh Human Verification after confirm conflict failed",
          refreshError,
        );
      }
    }

    toast(
      `ยืนยันออเดอร์ไม่สำเร็จ: ${
        staffVerificationErrorCode(
          error,
        )
      }`,
      true,
    );
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


/*
 * Human Verification Revision Payload Fence v1
 *
 * Revision Preview/Apply are bound to both lease_version and
 * revision_no. First-pass correction remains unchanged.
 */
async function previewStaffVerificationCorrection(
  card,
  button,
) {
  const revisionMode =
    staffVerificationRevisionEditing(
      card,
    );

  if (
    revisionMode
      ? !staffVerificationCanRevise(
          card,
        )
      : !staffVerificationCanMutate(
          card,
        )
  ) {
    return;
  }

  const root =
    card.closest(
      "#staffVerificationQueue",
    );

  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );

  const leaseVersion =
    staffVerificationLeaseVersion(
      card,
    );

  const revisionNo =
    revisionMode
      ? staffVerificationRevisionNo(
          card,
        )
      : null;

  const editor =
    card.querySelector(
      ".staff-verification-correction",
    );

  const previewArea =
    card.querySelector(
      ".staff-verification-preview",
    );

  const correctedText =
    String(
      editor?.value
      ?? "",
    );

  if (
    !root
    || !messageRecordId
    || !leaseVersion
    || !editor
    || !previewArea
  ) {
    return;
  }

  if (!correctedText.trim()) {
    toast(
      "กรุณาระบุข้อความที่ถูกต้อง",
      true,
    );

    return;
  }

  clearStaffVerificationPreview(
    card,
  );

  button.disabled = true;

  previewArea.innerHTML = `
    <div class="empty compact">
      กำลังตรวจผล...
    </div>
  `;

  try {
    const payload =
      await api(
        "/api/staff-verification-correction-preview",
        {
          method: "POST",

          body:
            JSON.stringify({
              message_record_id:
                messageRecordId,

              lease_version:
                leaseVersion,

              corrected_text:
                correctedText,

              ...(
                revisionMode
                  ? {
                      revision_mode:
                        true,

                      revision_no:
                        revisionNo,
                    }
                  : {}
              ),
            }),
        },
      );

    const preview =
      payload?.preview
      ?? {};

    if (
      revisionMode
      && (
        payload?.revision_mode
          !== true
        || Number(
          payload?.revision_no,
        )
          !== revisionNo
      )
    ) {
      throw new Error(
        "STALE_VERIFICATION_REVISION",
      );
    }

    if (
      preview?.can_apply
      && payload?.preview_token
    ) {
      card._staffVerificationPreview = {
        token:
          payload.preview_token,

        correctedText,

        leaseVersion,

        revisionMode,

        revisionNo,

        roundStatus:
          preview.round_status
          ?? null,
      };
    }

    previewArea.innerHTML =
      staffVerificationPreviewHtml(
        preview,
        card._staffVerificationItem
        ?? {},
      );

    const applyButton =
      card.querySelector(
        ".apply-staff-verification-correction",
      );

    if (applyButton) {
      applyButton.disabled =
        !(
          preview?.can_apply
          && payload?.preview_token
        );
    }
  } catch (error) {
    clearStaffVerificationPreview(
      card,
      `ตรวจผลไม่สำเร็จ: ${
        staffVerificationErrorCode(
          error,
        )
      }`,
    );

    if (
      isStaffVerificationStateConflict(
        error,
      )
    ) {
      try {
        await reloadStaffVerificationQueue(
          root,
        );
      } catch (refreshError) {
        console.warn(
          "refresh Human Verification after Preview conflict failed",
          refreshError,
        );
      }
    }
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


async function applyStaffVerificationCorrection(
  card,
  button,
) {
  const revisionMode =
    staffVerificationRevisionEditing(
      card,
    );

  if (
    revisionMode
      ? !staffVerificationCanRevise(
          card,
        )
      : !staffVerificationCanMutate(
          card,
        )
  ) {
    return;
  }

  const root =
    card.closest(
      "#staffVerificationQueue",
    );

  const messageRecordId =
    staffVerificationMessageRecordId(
      card,
    );

  const leaseVersion =
    staffVerificationLeaseVersion(
      card,
    );

  const revisionNo =
    revisionMode
      ? staffVerificationRevisionNo(
          card,
        )
      : null;

  const editor =
    card.querySelector(
      ".staff-verification-correction",
    );

  const correctedText =
    String(
      editor?.value
      ?? "",
    );

  const preview =
    card._staffVerificationPreview;

  if (
    !root
    || !messageRecordId
    || !leaseVersion
    || !editor
  ) {
    return;
  }

  if (
    !preview
    || preview.correctedText
      !== correctedText
    || preview.leaseVersion
      !== leaseVersion
    || preview.revisionMode
      !== revisionMode
    || preview.revisionNo
      !== revisionNo
  ) {
    clearStaffVerificationPreview(
      card,
      "ผลตรวจไม่ตรงกับข้อความหรือสิทธิ์ปัจจุบัน กรุณาตรวจผลใหม่",
    );

    toast(
      "กรุณาตรวจผลใหม่ก่อนยืนยัน",
      true,
    );

    return;
  }

  const confirmation =
    preview.roundStatus === "CLOSED"
      ? (
        "ยืนยันบันทึก Human Truth สำหรับรอบที่ปิดแล้ว?\n\n"
        + "ข้อมูล canonical ของรอบที่ปิดแล้วจะไม่ถูกแก้ไข"
      )
      : (
        "ยืนยันแก้ไขออเดอร์ตามผลที่ตรวจแล้ว?"
      );

  if (
    !window.confirm(
      confirmation,
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    const payload =
      await api(
        "/api/staff-verification-correct",
        {
          method: "POST",

          body:
            JSON.stringify({
              message_record_id:
                messageRecordId,

              lease_version:
                leaseVersion,

              corrected_text:
                correctedText,

              preview_token:
                preview.token,

              ...(
                revisionMode
                  ? {
                      revision_mode:
                        true,

                      revision_no:
                        revisionNo,
                    }
                  : {}
              ),
            }),
        },
      );

    const result =
      payload?.verification
      ?? {};

    if (revisionMode) {
      const nextRevisionNo =
        Number(
          payload?.revision_no
          ?? result?.revision_no,
        );

      if (
        !Number.isSafeInteger(
          nextRevisionNo,
        )
        || nextRevisionNo
          <= revisionNo
      ) {
        throw new Error(
          "STALE_VERIFICATION_REVISION",
        );
      }
    }

    clearStaffVerificationPreview(
      card,
    );

    toast(
      result?.canonical_mutation_applied
        ? "แก้ Human Truth และอัปเดตออเดอร์รอบปัจจุบันแล้ว"
        : "บันทึก Human Truth แล้ว โดยไม่แก้ canonical ของรอบที่ปิดแล้ว",
    );

    await reloadStaffVerificationQueuePreservingPosition(
      root,
      messageRecordId,
    );
  } catch (error) {
    const code =
      staffVerificationErrorCode(
        error,
      );

    if (
      STAFF_VERIFICATION_PREVIEW_ERRORS
        .has(code)
    ) {
      clearStaffVerificationPreview(
        card,
        "ผลตรวจหมดอายุหรือไม่ตรงกับข้อมูลล่าสุด กรุณาตรวจผลใหม่",
      );
    }

    if (
      isStaffVerificationStateConflict(
        error,
      )
    ) {
      try {
        await reloadStaffVerificationQueue(
          root,
        );
      } catch (refreshError) {
        console.warn(
          "refresh Human Verification after correction conflict failed",
          refreshError,
        );
      }
    }

    toast(
      `ยืนยันแก้ไขไม่สำเร็จ: ${code}`,
      true,
    );
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


function bindStaffVerificationActions(
  root,
) {
  if (!root) {
    return;
  }

  root.addEventListener(
    "click",
    (event) => {
      const button =
        event.target.closest(
          [
            ".start-staff-verification-revision",

            ".claim-staff-verification",
            ".renew-staff-verification",
            ".release-staff-verification",
            ".confirm-staff-verification",
            ".preview-staff-verification-correction",
            ".apply-staff-verification-correction",
          ].join(","),
        );

      if (
        !button
        || !root.contains(button)
      ) {
        return;
      }

      const card =
        button.closest(
          ".staff-verification-card",
        );

      if (!card) {
        return;
      }

      if (
        button.classList.contains(
          "start-staff-verification-revision",
        )
      ) {
        void startStaffVerificationRevision(
          card,
          button,
        );

        return;
      }

      if (
        button.classList.contains(
          "release-staff-verification",
        )
      ) {
        void mutateStaffVerificationClaim(
          card,
          "RELEASE",
        );

        return;
      }

      if (
        button.classList.contains(
          "claim-staff-verification",
        )
        || button.classList.contains(
          "renew-staff-verification",
        )
      ) {
        void mutateStaffVerificationClaim(
          card,
          "CLAIM",
        );

        return;
      }

      if (
        button.classList.contains(
          "confirm-staff-verification",
        )
      ) {
        void confirmStaffVerification(
          card,
          button,
        );

        return;
      }

      if (
        button.classList.contains(
          "preview-staff-verification-correction",
        )
      ) {
        void previewStaffVerificationCorrection(
          card,
          button,
        );

        return;
      }

      void applyStaffVerificationCorrection(
        card,
        button,
      );
    },
  );

  root.addEventListener(
    "input",
    (event) => {
      const editor =
        event.target.closest(
          ".staff-verification-correction",
        );

      if (
        !editor
        || !root.contains(editor)
      ) {
        return;
      }

      const card =
        editor.closest(
          ".staff-verification-card",
        );

      if (
        !card
        || !card._staffVerificationPreview
      ) {
        return;
      }

      clearStaffVerificationPreview(
        card,
        "ข้อความถูกแก้หลังจากตรวจผลแล้ว กรุณากด “ตรวจผล” ใหม่",
      );
    },
  );
}


function staffVerificationQueueBadgeHtml(
  item,
) {
  const needsInterpretation =
    item?.needs_interpretation
    === true;

  return `
    <span
      class="verification-queue-badge ${
        needsInterpretation
          ? "interpretation"
          : "system"
      }"
    >
      ${
        needsInterpretation
          ? "ต้องตีความ"
          : "ระบบ Auto"
      }
    </span>
  `;
}


function staffVerificationQueueItemHtml(
  item,
  feed,
) {
  const messageRecordId =
    String(
      item?.message_record_id
      ?? "",
    );

  const reviewId =
    String(
      item?.review_id
      ?? "",
    );

  const eventTime =
    item?.event_timestamp
    || item?.message_created_at
    || item?.review_created_at
    || null;

  const groupName =
    item?.line_group_name
    || item?.line_group_id
    || "ไม่ระบุกลุ่ม";

  const total =
    Number(
      item?.message_order_total
      ?? 0,
    );

  const actionLabel =
    item?.needs_interpretation
      ? "เปิดตรวจแก้"
      : "เริ่มตรวจ";

  return `
    <article
      class="verification-queue-item"
      data-verification-feed="${escapeHtml(
        feed,
      )}"
      data-message-record-id="${escapeHtml(
        messageRecordId,
      )}"
      data-review-id="${escapeHtml(
        reviewId,
      )}"
    >
      <div class="verification-queue-item-head">
        <strong>
          ${escapeHtml(groupName)}
        </strong>

        ${staffVerificationQueueBadgeHtml(
          item,
        )}
      </div>

      <div class="verification-queue-item-meta">
        ${
          eventTime
            ? `
              <span>
                ${escapeHtml(
                  formatBangkokTime(
                    eventTime,
                  ),
                )}
              </span>
            `
            : ""
        }

        <span>
          ยอด
          <strong>
            ${formatNumber(total)}
          </strong>
        </span>
      </div>

      <button
        type="button"
        class="button ghost small open-staff-verification-item"
        data-message-record-id="${escapeHtml(
          messageRecordId,
        )}"
      >
        ${actionLabel}
      </button>
    </article>
  `;
}


function staffVerificationQueueFooterHtml(
  feed,
  pagination,
  loaded,
) {
  const returned =
    Number(
      pagination?.returned
      ?? 0,
    );

  const offset =
    Number(
      pagination?.offset
      ?? 0,
    );

  const nextOffset =
    Number(
      pagination?.next_offset
      ?? (
        offset
        + returned
      ),
    );

  return `
    <div class="muted small-text">
      แสดง
      ${formatNumber(loaded)}
      รายการ
    </div>

    ${
      pagination?.has_more
        ? `
          <button
            type="button"
            class="button ghost small load-more-verification-feed"
            data-feed="${escapeHtml(
              feed,
            )}"
            data-next-offset="${escapeHtml(
              nextOffset,
            )}"
          >
            โหลดเพิ่ม
          </button>
        `
        : ""
    }
  `;
}


function staffVerificationQueueColumnHtml(
  {
    feed,
    title,
    subtitle,
    items = [],
    pagination = {},
  },
) {
  const cards =
    items
      .map(
        (item) =>
          staffVerificationQueueItemHtml(
            item,
            feed,
          ),
      )
      .join("");

  return `
    <section
      class="verification-queue-column"
      data-verification-column="${escapeHtml(
        feed,
      )}"
    >
      <div class="verification-queue-column-head">
        <div>
          <strong>
            ${escapeHtml(title)}
          </strong>

          <div class="muted small-text">
            ${escapeHtml(subtitle)}
          </div>
        </div>
      </div>

      <div
        class="verification-queue-items"
        data-verification-feed-items="${escapeHtml(
          feed,
        )}"
      >
        ${
          cards
          || `
            <div class="empty compact">
              ไม่มีรายการ
            </div>
          `
        }
      </div>

      <div
        class="verification-queue-footer"
        data-verification-feed-footer="${escapeHtml(
          feed,
        )}"
      >
        ${staffVerificationQueueFooterHtml(
          feed,
          pagination,
          items.length,
        )}
      </div>
    </section>
  `;
}



/* Review UX continuity v1 */
function staffVerificationFindWorkbench(
  root,
) {
  let node =
    root
    ?? null;

  while (node) {
    if (
      node._verificationWorkbenchItems
      instanceof Map
      || node._verificationTimelineFilters
      instanceof Set
    ) {
      return node;
    }

    node =
      node.parentElement
      ?? null;
  }

  return null;
}


function staffVerificationCaptureContinuity(
  root,
  messageRecordId,
) {
  const workbench =
    staffVerificationFindWorkbench(
      root,
    );

  const timeline =
    workbench?.querySelector(
      "[data-verification-timeline-items]",
    )
    ?? null;

  const rows =
    timeline
      ? Array.from(
          timeline.querySelectorAll(
            ".verification-timeline-item[data-message-record-id]",
          ),
        )
      : [];

  const resolvedId =
    String(
      messageRecordId
      ?? "",
    );

  const rowIndex =
    rows.findIndex(
      (row) =>
        String(
          row.dataset.messageRecordId
          ?? "",
        )
        === resolvedId,
    );

  const candidateIds = [];

  if (rowIndex >= 0) {
    for (
      let index = rowIndex + 1;
      index < rows.length;
      index += 1
    ) {
      const id =
        String(
          rows[index]?.dataset?.messageRecordId
          ?? "",
        );

      if (
        id
        && id !== resolvedId
      ) {
        candidateIds.push(id);
      }
    }

    for (
      let index = rowIndex - 1;
      index >= 0;
      index -= 1
    ) {
      const id =
        String(
          rows[index]?.dataset?.messageRecordId
          ?? "",
        );

      if (
        id
        && id !== resolvedId
      ) {
        candidateIds.push(id);
      }
    }
  }

  return {
    resolvedMessageRecordId:
      resolvedId,

    selectedMessageRecordId:
      String(
        workbench?._selectedMessageRecordId
        ?? "",
      ),

    candidateIds,

    rowIndex,

    timelineScrollTop:
      Number(
        timeline?.scrollTop
        ?? 0,
      ),

    pageScrollX:
      Number(
        window.scrollX
        ?? 0,
      ),

    pageScrollY:
      Number(
        window.scrollY
        ?? 0,
      ),

    filters:
      [
        ...(
          workbench?._verificationTimelineFilters
          ?? []
        ),
      ],

    sort:
      String(
        workbench?._verificationTimelineSort
        ?? "OLDEST",
      ),
  };
}


function staffVerificationRestoreContinuity(
  state,
) {
  if (!state) {
    return;
  }

  const root =
    document.querySelector(
      "#staffVerificationQueue",
    );

  const workbench =
    staffVerificationFindWorkbench(
      root,
    );

  if (!workbench) {
    window.scrollTo({
      left:
        Number(
          state.pageScrollX
          ?? 0,
        ),

      top:
        Number(
          state.pageScrollY
          ?? 0,
        ),

      behavior: "auto",
    });

    return;
  }

  workbench._verificationTimelineFilters =
    new Set(
      state.filters
      ?? [],
    );

  workbench._verificationTimelineSort =
    state.sort
    ?? "OLDEST";

  staffVerificationRenderTimeline(
    workbench,
  );

  const items =
    workbench._verificationWorkbenchItems
    ?? new Map();

  let targetId = "";

  const oldSelected =
    String(
      state.selectedMessageRecordId
      ?? "",
    );

  if (
    oldSelected
    && oldSelected
      !== state.resolvedMessageRecordId
    && items.has(oldSelected)
  ) {
    targetId = oldSelected;
  }

  if (!targetId) {
    for (
      const candidate
      of state.candidateIds
      ?? []
    ) {
      if (items.has(candidate)) {
        targetId =
          candidate;
        break;
      }
    }
  }

  if (!targetId) {
    const visible =
      staffVerificationTimelineSortedItems(
        workbench,
      );

    if (visible.length) {
      const index =
        Math.max(
          0,
          Math.min(
            Number(
              state.rowIndex
              ?? 0,
            ),
            visible.length - 1,
          ),
        );

      targetId =
        String(
          visible[index]
            ?.message_record_id
          ?? "",
        );
    }
  }

  if (targetId) {
    selectStaffVerificationWorkbenchItem(
      workbench,
      targetId,
      {
        scroll: false,
      },
    );
  }

  const restore = () => {
    const timeline =
      workbench.querySelector(
        "[data-verification-timeline-items]",
      );

    if (timeline) {
      timeline.scrollTop =
        Number(
          state.timelineScrollTop
          ?? 0,
        );
    }

    window.scrollTo({
      left:
        Number(
          state.pageScrollX
          ?? 0,
        ),

      top:
        Number(
          state.pageScrollY
          ?? 0,
        ),

      behavior: "auto",
    });
  };

  requestAnimationFrame(
    () =>
      requestAnimationFrame(
        restore,
      ),
  );
}


async function reloadStaffVerificationQueuePreservingPosition(
  root,
  messageRecordId,
) {
  const state =
    staffVerificationCaptureContinuity(
      root,
      messageRecordId,
    );

  await reloadStaffVerificationQueue(
    root,
  );

  staffVerificationRestoreContinuity(
    state,
  );
}


/* Review Timeline v1 */
function staffVerificationTimelineEventTime(
  item,
) {
  return (
    item?.event_timestamp
    || item?.message_created_at
    || item?.review_created_at
    || null
  );
}


function staffVerificationTimelineTimestamp(
  item,
) {
  const value =
    Date.parse(
      staffVerificationTimelineEventTime(
        item,
      )
      ?? "",
    );

  return Number.isFinite(value)
    ? value
    : 0;
}



// Review Inline Timeline Card Workspace v2
//
// One message must retain one authoritative full source for:
// - collapsed Timeline card
// - expanded original side
// - correction editor
// - TEXT and IMAGE/OCR
//
// normalized_text is a final fallback because it is parser-facing,
// not necessarily the closest representation of the human source.
function staffVerificationFullSourceText(
  item,
) {
  const messageType =
    String(
      item?.message_type
      ?? "",
    ).toUpperCase();

  // Follow the server-side source provenance contract.
  //
  // IMAGE:
  //   OCR is the source text produced from the image.
  //
  // TEXT:
  //   raw_text is the original LINE message.
  //
  // text/display_text are read-model fallbacks for older feeds
  // that do not expose the canonical message fields.
  const candidates =
    messageType === "IMAGE"
      ? [
          item?.ocr_text,
          item?.normalized_text,
          item?.raw_text,
          item?.text,
          item?.display_text,
        ]
      : [
          item?.raw_text,
          item?.normalized_text,
          item?.ocr_text,
          item?.text,
          item?.display_text,
        ];

  for (const value of candidates) {
    const text =
      String(
        value
        ?? "",
      );

    if (text.trim()) {
      return text;
    }
  }

  return "";
}


function staffVerificationPreferFullSourceValue(
  existingValue,
  incomingValue,
) {
  const existing =
    String(
      existingValue
      ?? "",
    );

  const incoming =
    String(
      incomingValue
      ?? "",
    );

  if (!existing.trim()) {
    return incomingValue;
  }

  if (!incoming.trim()) {
    return existingValue;
  }

  return (
    existing.length
    >= incoming.length
  )
    ? existingValue
    : incomingValue;
}



function staffVerificationTimelineSourceText(
  item,
) {
  return staffVerificationFullSourceText(
    item,
  )
    .replace(/\s+/gu, " ")
    .trim();
}


function staffVerificationTimelineMessageType(
  item,
) {
  return String(
    item?.message_type
    ?? "",
  ).toLowerCase()
    === "image"
    ? "IMAGE"
    : "TEXT";
}


function staffVerificationTimelineIsAuto(
  item,
) {
  return item?.needs_interpretation
    !== true;
}


/* Review Completed Visibility v1 */

const STAFF_VERIFICATION_STATUS_FILTERS =
  new Set([
    "PENDING",
    "HUMAN_VERIFIED",
    "HUMAN_CORRECTED",
    "HUMAN_IGNORED",
    "UNSENT",
  ]);


function staffVerificationTimelineStatus(
  item,
) {
  const value =
    String(
      item?.verification_status
      ?? "PENDING",
    )
      .trim()
      .toUpperCase();

  return STAFF_VERIFICATION_STATUS_FILTERS
    .has(value)
      ? value
      : "PENDING";
}


function staffVerificationTimelineStatusLabel(
  item,
) {
  switch (
    staffVerificationTimelineStatus(
      item,
    )
  ) {
    case "HUMAN_VERIFIED":
      return "✓ ตรวจแล้ว";

    case "HUMAN_CORRECTED":
      return "✎ แก้ไขโดยคน";

    case "HUMAN_IGNORED":
      return "ข้าม / ไม่ใช่ออเดอร์";

    case "UNSENT":
      return "ยกเลิก";

    default:
      return "ยังไม่ได้ตรวจ";
  }
}


function staffVerificationTimelineStatusBadgeHtml(
  item,
) {
  const status =
    staffVerificationTimelineStatus(
      item,
    );

  if (status === "PENDING") {
    return "";
  }

  return `
    <span class="verification-queue-badge human-status">
      ${escapeHtml(
        staffVerificationTimelineStatusLabel(
          item,
        ),
      )}
    </span>
  `;
}


function staffVerificationTimelineIssueSummary(
  item,
) {
  const candidates = [
    ...(
      Array.isArray(
        item?.reason_codes,
      )
        ? item.reason_codes
        : []
    ),
    ...(
      Array.isArray(
        item?.warnings,
      )
        ? item.warnings
        : []
    ),
  ];

  for (const candidate of candidates) {
    const label =
      String(
        staffVerificationIssueText(
          candidate,
        )
        ?? "",
      ).trim();

    if (label) {
      return label;
    }
  }

  return item?.needs_interpretation
    ? "พบข้อมูลที่ต้องตรวจสอบก่อนนำไปรวมยอด"
    : "";
}


function staffVerificationTimelineItemSummary(
  item,
) {
  // Review operational clarity v1:
  // Show all parsed codes in the same order
  // they appear in the original message.
  const items =
    Array.isArray(
      item?.items,
    )
      ? item.items
      : [];

  if (!items.length) {
    return "";
  }

  const sourceText =
    staffVerificationTimelineSourceText(
      item,
    );

  const displayItems =
    staffVerificationSourceDisplayItems(
      items,
      sourceText,
    );

  return displayItems
    .map(
      (entry) =>
        `${staffVerificationItemKey(
          entry,
        )} = ${formatNumber(
          Number(
            entry?.quantity
            ?? 0,
          ),
        )}`,
    )
    .join(" · ");
}



function staffVerificationPerCodeHighTotal(
  item,
) {
  const totals =
    new Map();

  const rows =
    Array.isArray(
      item?.items,
    )
      ? item.items
      : [];

  for (const row of rows) {
    const category =
      String(
        row?.category
        ?? "",
      )
        .trim()
        .toUpperCase();

    const code =
      String(
        row?.code
        ?? "",
      ).trim();

    const quantity =
      Number(
        row?.quantity
        ?? 0,
      );

    if (
      !category
      || !code
      || !Number.isFinite(
        quantity,
      )
    ) {
      continue;
    }

    const key =
      `${category}\u0000${code}`;

    totals.set(
      key,
      (
        totals.get(key)
        ?? 0
      )
        + quantity,
    );
  }

  let bestCategory = "";
  let bestCode = "";
  let bestTotal = 0;

  for (
    const [
      key,
      total,
    ]
    of totals
  ) {
    if (
      total <= bestTotal
    ) {
      continue;
    }

    const separator =
      key.indexOf(
        "\u0000",
      );

    bestCategory =
      key.slice(
        0,
        separator,
      );

    bestCode =
      key.slice(
        separator + 1,
      );

    bestTotal =
      total;
  }

  return {
    category:
      bestCategory,

    code:
      bestCode,

    total:
      bestTotal,
  };
}


function staffVerificationTimelineBadgesHtml(
  item,
  {
    isHighTotal = false,
  } = {},
) {
  const badges = [];

  const statusBadge =
    staffVerificationTimelineStatusBadgeHtml(
      item,
    );

  if (statusBadge) {
    badges.push(statusBadge);
  }


  if (
    item?.needs_interpretation
    === true
  ) {
    badges.push(`
      <span class="verification-queue-badge needs-fix">
        🔴 ต้องแก้ไข
      </span>
    `);
  }

  if (isHighTotal) {
    const highTotal =
      staffVerificationPerCodeHighTotal(
        item,
      );

    const highTotalLabel =
      highTotal.total > 0
        ? `${highTotal.category}${highTotal.code} · ${formatNumber(
            highTotal.total,
          )}`
        : "";

    badges.push(`
      <span class="verification-queue-badge high-total">
        🟠 ยอดสูง · ระบบอ่านแล้ว${
          highTotalLabel
            ? ` · ${escapeHtml(
                highTotalLabel,
              )}`
            : ""
        }
      </span>
    `);
  }

  if (
    staffVerificationTimelineIsAuto(
      item,
    )
  ) {
    badges.push(`
      <span class="verification-queue-badge system">
        ⚙️ ระบบ Auto
      </span>
    `);
  }

  badges.push(`
    <span class="verification-queue-badge message-type">
      ${
        staffVerificationTimelineMessageType(
          item,
        )
        === "IMAGE"
          ? "🖼 รูปภาพ"
          : "💬 ข้อความ"
      }
    </span>
  `);

  return badges.join("");
}



function staffVerificationInlineOriginalHtml(
  item,
) {
  const messageType =
    staffVerificationTimelineMessageType(
      item,
    );

  const sourceText =
    staffVerificationFullSourceText(
      item,
    );

  const issueSummary =
    staffVerificationTimelineIssueSummary(
      item,
    );

  const originalTotal =
    staffVerificationOriginalTotal(
      item,
    );

  const sourceLabel =
    messageType === "IMAGE"
      ? "OCR / ข้อความที่ระบบอ่านจากภาพ"
      : "ข้อความต้นฉบับ";

  return `
    <div class="verification-inline-original-heading">
      ข้อมูลเดิม
    </div>

    ${
      messageType === "IMAGE"
        ? staffVerificationImageEvidenceHtml(
            item,
          )
        : ""
    }

    <div class="verification-inline-source-block">
      <strong>
        ${sourceLabel}
      </strong>
      <div class="verification-inline-source-text">
        ${
          sourceText
            ? escapeHtml(sourceText)
            :
              (
                messageType === "IMAGE"
                  ? "ไม่พบข้อความจาก OCR"
                  : "ไม่มีข้อความต้นฉบับ"
              )
        }
      </div>
    </div>

    ${
      issueSummary
        ? `
          <div class="verification-inline-issue">
            <strong>
              เหตุผลที่ต้องตรวจ
            </strong>
            <div>
              ${escapeHtml(issueSummary)}
            </div>
          </div>
        `
        : ""
    }

    <div class="verification-inline-parser-result">
      <strong>
        ระบบอ่านเดิม
      </strong>

      ${staffVerificationItemsHtml(
        item?.items
        ?? [],
        sourceText,
      )}
    </div>

    <div class="verification-inline-old-total">
      <span>ยอดเดิม</span>
      <strong>
        ${formatNumber(
          originalTotal,
        )}
      </strong>
    </div>
  `;
}



/* Review Operational Card Identity + Single Visible Timeline v3 */

/* Review Source Identity + Single Working Card v5 */
function staffVerificationFirstSourceCodeLabel(
  sourceText,
) {
  const lines =
    String(
      sourceText
      ?? "",
    )
      .split(/\r?\n/u)
      .map(
        (line) =>
          line.trim(),
      )
      .filter(Boolean);

  for (const originalLine of lines) {
    /*
     * Do not accidentally promote a standalone short date
     * into an operator-facing order-code identity.
     */
    if (
      /^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$/u
        .test(originalLine)
    ) {
      continue;
    }

    const line =
      originalLine.replace(
        /^[^\p{L}\p{N}]+/u,
        "",
      );

    /*
     * Conservative source fallback:
     *
     *   338
     *   338 833 383 ...
     *   01=20
     *   A 01=20
     *   E123=10
     *   H0=5
     *
     * This value is only a visual card identity.
     * It is NOT trusted parser truth and does not mutate data.
     */
    const match =
      line.match(
        /^(?:[ABEFGHL]\s*)?(\d{1,3})(?=$|[\s=/*xX,\-])/iu,
      );

    if (match?.[1]) {
      return match[1];
    }
  }

  return "";
}


function staffVerificationTimelineCardIdentity(
  item,
) {
  const items =
    Array.isArray(
      item?.items,
    )
      ? item.items
      : [];

  const sourceText =
    staffVerificationTimelineSourceText(
      item,
    );

  const displayItems =
    staffVerificationSourceDisplayItems(
      items,
      sourceText,
    );

  const codes =
    displayItems
      .map(
        (entry) =>
          staffVerificationItemKey(
            entry,
          ),
      )
      .filter(Boolean);

  const firstCode =
    codes[0]
    ?? staffVerificationFirstSourceCodeLabel(
      sourceText,
    );

  const extraCodeCount =
    Math.max(
      0,
      codes.length - 1,
    );

  /*
   * Stable short reference for operators.
   * It identifies the source message without exposing
   * the full technical UUID and does not change when
   * Timeline sort/filter changes.
   */
  const shortRef =
    String(
      item?.message_record_id
      ?? "",
    )
      .replace(
        /[^A-Za-z0-9]/gu,
        "",
      )
      .slice(
        0,
        8,
      )
      .toUpperCase();

  return {
    shortRef:
      shortRef
      || "--------",

    firstCode,

    extraCodeCount,
  };
}


function staffVerificationTimelineItemHtml(
  item,
  workbench,
) {
  const messageRecordId =
    String(
      item?.message_record_id
      ?? "",
    );

  const reviewId =
    String(
      item?.review_id
      ?? "",
    );

  const eventTime =
    staffVerificationTimelineEventTime(
      item,
    );

  const groupName =
    item?.line_group_name
    || item?.line_group_id
    || "ไม่ระบุกลุ่ม";

  const total =
    Number(
      item?.message_order_total
      ?? 0,
    );

  // High order means ANY canonical category+code >= 500 in this message.
  // The message aggregate may be 0/missing and must not drive this badge.
  const highCode = staffVerificationPerCodeHighTotal(item);
  const isHighTotal = highCode.total >= 500;

  const messageType =
    staffVerificationTimelineMessageType(
      item,
    );

  const sourceText =
    staffVerificationFullSourceText(
      item,
    );

  const itemSummary =
    staffVerificationTimelineItemSummary(
      item,
    );

  const issueSummary =
    staffVerificationTimelineIssueSummary(
      item,
    );

  const actionLabel =
    staffVerificationTimelineStatus(
      item,
    ) !== "PENDING"
      ? "ดูรายการ"
      : item?.needs_interpretation
        ? "แก้ไขรายการ"
        : "ตรวจรายการ";

  const selected =
    String(
      workbench
        ?._selectedMessageRecordId
      ?? "",
    )
    === messageRecordId;

  const cardIdentity =
    staffVerificationTimelineCardIdentity(
      item,
    );

  let sourceContent = "";

  if (messageType === "IMAGE") {
    const itemCount =
      Array.isArray(
        item?.items,
      )
        ? item.items.length
        : 0;

    sourceContent = `
      <div class="verification-timeline-source verification-timeline-image-summary">
        ${staffVerificationImageEvidenceHtml(
          item,
          {
            compact: true,
          },
        )}

        <div>
          🖼 อ่านได้
          <strong>
            ${formatNumber(
              itemCount,
            )}
          </strong>
          รายการ
        </div>

        ${
          sourceText
            ? `
              <div class="verification-timeline-image-ocr">
                ${escapeHtml(sourceText)}
              </div>
            `
            : `
              <div class="muted small-text">
                มีรูปภาพต้นฉบับ
              </div>
            `
        }
      </div>
    `;
  } else if (sourceText) {
    sourceContent = `
      <div class="verification-timeline-source">
        ${escapeHtml(sourceText)}
      </div>
    `;
  }

  return `
    <article
      class="verification-queue-item verification-timeline-item${
        selected
          ? " selected"
          : ""
      }${
        item?.needs_interpretation
          ? " needs-fix"
          : ""
      }${
        isHighTotal
          ? " high-total"
          : ""
      }"
      data-verification-feed="TIMELINE"
      data-message-record-id="${escapeHtml(
        messageRecordId,
      )}"
      data-review-id="${escapeHtml(
        reviewId,
      )}"
    >
      <div class="verification-queue-item-head">
        <div class="verification-timeline-title">
          <div class="verification-timeline-card-identity">
            <span class="verification-card-reference">
              รายการ #${escapeHtml(
                cardIdentity.shortRef,
              )}
            </span>

            ${
              cardIdentity.firstCode
                ? `
                  <span class="verification-card-code">
                    ${escapeHtml(
                      cardIdentity.firstCode,
                    )}
                  </span>
                `
                : `
                  <span class="verification-card-code unresolved">
                    รหัสยังไม่ชัดเจน
                  </span>
                `
            }

            ${
              cardIdentity.extraCodeCount > 0
                ? `
                  <span class="verification-card-code-more">
                    +${formatNumber(
                      cardIdentity.extraCodeCount,
                    )}
                    รหัส
                  </span>
                `
                : ""
            }
          </div>

          <strong>
            ${escapeHtml(groupName)}
          </strong>

          ${
            eventTime
              ? `
                <span>
                  ${escapeHtml(
                    formatBangkokTime(
                      eventTime,
                    ),
                  )}
                </span>
              `
              : ""
          }
        </div>

        <div class="verification-timeline-badges">
          ${staffVerificationTimelineBadgesHtml(
            item,
            {
              isHighTotal,
            },
          )}
        </div>
      </div>

      <div class="verification-timeline-collapsed-body">
        ${sourceContent}

        ${
          issueSummary
            ? `
              <div class="verification-timeline-issue">
                ${escapeHtml(
                  issueSummary,
                )}
              </div>
            `
            : ""
        }

        ${
          itemSummary
            ? `
              <div class="verification-timeline-result">
                ${escapeHtml(
                  itemSummary,
                )}
              </div>
            `
            : ""
        }

        <div class="verification-timeline-bottom">
          <div class="verification-queue-item-meta">
            ${isHighTotal
              ? `<span>ยอดต่อรหัสสูงสุด <strong>${escapeHtml(highCode.category + highCode.code)} = ${formatNumber(highCode.total)}</strong></span>`
              : ""}
            <span>ยอดรวมในระบบ <strong>${formatNumber(total)}</strong></span>
          </div>

          <button
            type="button"
            class="button ghost small open-staff-verification-item"
            data-message-record-id="${escapeHtml(
              messageRecordId,
            )}"
          >
            ${actionLabel}
          </button>
        </div>
      </div>

      <div class="verification-inline-workspace">
        <section class="verification-inline-original">
          ${staffVerificationInlineOriginalHtml(
            item,
          )}
        </section>

        <section class="verification-inline-action">
          <div class="verification-inline-action-heading">
            ตรวจ / แก้ไขรายการ
          </div>

          <div
            class="verification-inline-action-host"
            data-verification-inline-action-host
          ></div>
        </section>
      </div>
    </article>
  `;
}


function staffVerificationMergeTimelineItems(
  workbench,
  items = [],
  feed = "RECENT",
) {
  if (!workbench) {
    return;
  }

  if (
    !workbench
      ._verificationWorkbenchItems
  ) {
    workbench._verificationWorkbenchItems =
      new Map();
  }

  if (
    !workbench
      ._verificationHighTotalIds
  ) {
    workbench._verificationHighTotalIds =
      new Set();
  }

  const sourceFields = [
    "text",
    "display_text",
    "raw_text",
    "ocr_text",
    "normalized_text",
  ];

  for (const item of (
    Array.isArray(items)
      ? items
      : []
  )) {
    const key =
      String(
        item?.message_record_id
        ?? "",
      );

    if (!key) {
      continue;
    }

    const existing =
      workbench
        ._verificationWorkbenchItems
        .get(key)
      ?? {};

    const merged = {
      ...existing,
      ...item,
    };

    for (const field of sourceFields) {
      merged[field] =
        staffVerificationPreferFullSourceValue(
          existing?.[field],
          item?.[field],
        );
    }

    workbench
      ._verificationWorkbenchItems
      .set(
        key,
        merged,
      );

    if (feed === "HIGH_TOTAL") {
      workbench
        ._verificationHighTotalIds
        .add(key);
    }
  }
}


function staffVerificationTimelineMatchesFilters(
  item,
  workbench,
) {
  const filter = workbench
    ?._verificationTimelineFilters
    ?.values()
    .next()
    .value
    ?? "ALL";

  if (filter === "ALL") return true;
  if (filter === "TEXT" || filter === "IMAGE") {
    return staffVerificationTimelineMessageType(item) === filter;
  }
  if (filter === "NEEDS_FIX") {
    return item?.needs_interpretation === true;
  }
  if (filter === "HIGH_TOTAL") {
    return staffVerificationPerCodeHighTotal(item).total >= 500;
  }
  return false;
}

function staffVerificationTimelineSortedItems(
  workbench,
) {
  const items = [
    ...(
      workbench
        ?._verificationWorkbenchItems
        ?.values()
      ?? []
    ),
  ];

  const filtered =
    items.filter(
      (item) =>
        staffVerificationTimelineMatchesFilters(
          item,
          workbench,
        ),
    );

  const sortMode =
    workbench
      ?._verificationTimelineSort
    ?? "OLDEST";

  filtered.sort(
    (left, right) => {
      if (sortMode === "HIGHEST") {
        const totalDelta =
          staffVerificationPerCodeHighTotal(
            right,
          ).total
          - staffVerificationPerCodeHighTotal(
              left,
            ).total;

        if (totalDelta) {
          return totalDelta;
        }
      }

      const timeDelta =
        staffVerificationTimelineTimestamp(
          right,
        )
        - staffVerificationTimelineTimestamp(
          left,
        );

      if (
        sortMode === "OLDEST"
        && timeDelta
      ) {
        return -timeDelta;
      }

      if (timeDelta) {
        return timeDelta;
      }

      return String(
        right?.message_record_id
        ?? "",
      ).localeCompare(
        String(
          left?.message_record_id
          ?? "",
        ),
      );
    },
  );

  return filtered;
}


function staffVerificationTimelineCounts(
  workbench,
) {
  const items = [
    ...(
      workbench
        ?._verificationWorkbenchItems
        ?.values()
      ?? []
    ),
  ];

  let needsFix = 0;
  let highTotal = 0;
  let auto = 0;
  let text = 0;
  let image = 0;
  let pending = 0;
  let humanVerified = 0;
  let humanCorrected = 0;
  let humanIgnored = 0;
  let unsent = 0;

  for (const item of items) {
    const status =
      staffVerificationTimelineStatus(
        item,
      );

    if (status === "PENDING") {
      pending += 1;
    } else if (
      status === "HUMAN_VERIFIED"
    ) {
      humanVerified += 1;
    } else if (
      status === "HUMAN_CORRECTED"
    ) {
      humanCorrected += 1;
    } else if (
      status === "HUMAN_IGNORED"
    ) {
      humanIgnored += 1;
    } else if (
      status === "UNSENT"
    ) {
      unsent += 1;
    }

    const key =
      String(
        item?.message_record_id
        ?? "",
      );

    if (
      item?.needs_interpretation
      === true
    ) {
      needsFix += 1;
    }

    if (staffVerificationPerCodeHighTotal(item).total >= 500) {
      highTotal += 1;
    }

    if (
      staffVerificationTimelineIsAuto(
        item,
      )
    ) {
      auto += 1;
    }

    if (
      staffVerificationTimelineMessageType(
        item,
      )
      === "IMAGE"
    ) {
      image += 1;
    } else {
      text += 1;
    }
  }

  return {
    all:
      items.length,
    needsFix,
    highTotal,
    auto,
    text,
    image,
    pending,
    humanVerified,
    humanCorrected,
    humanIgnored,
    unsent,
  };
}


function staffVerificationTimelineFooterHtml(
  workbench,
) {
  const loaded =
    workbench
      ?._verificationWorkbenchItems
      ?.size
    ?? 0;

  const hasMoreRecent =
    workbench
      ?._verificationPagination
      ?.has_more
    === true;

  const hasMoreHigh =
    workbench
      ?._highTotalPagination
      ?.has_more
    === true;

  const isHighFilter = workbench
    ?._verificationTimelineFilters
    ?.has("HIGH_TOTAL") === true;
  const isFixFilter = workbench
    ?._verificationTimelineFilters
    ?.has("NEEDS_FIX") === true;
  const hasMorePriority = workbench
    ?._attentionPagination
    ?.has_more === true;
  const hasMoreForFilter = isHighFilter
    ? hasMoreHigh
    : isFixFilter
      ? hasMorePriority
      : hasMoreRecent;

  return `
    <div class="muted small-text">
      โหลดแล้ว
      ${formatNumber(loaded)}
      รายการ · ตัวกรองนับจากรายการที่โหลดแล้ว
    </div>

    ${
      hasMoreForFilter
        ? `
          <button
            type="button"
            class="button ghost small load-more-verification-timeline load-more-verification-feed"
          >
            โหลดรายการเพิ่มเติม
          </button>
        `
        : ""
    }
  `;
}


function staffVerificationUpdateTimelineControls(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const counts =
    staffVerificationTimelineCounts(
      workbench,
    );

  const sortControl =
    workbench.querySelector(
      ".verification-timeline-sort",
    );

  if (sortControl) {
    sortControl.value =
      workbench
        ._verificationTimelineSort
      ?? "OLDEST";
  }

  const countByFilter = {
    ALL:
      counts.all,
    PENDING:
      counts.pending,
    HUMAN_VERIFIED:
      counts.humanVerified,
    HUMAN_CORRECTED:
      counts.humanCorrected,
    HUMAN_IGNORED:
      counts.humanIgnored,
    UNSENT:
      counts.unsent,
    NEEDS_FIX:
      counts.needsFix,
    HIGH_TOTAL:
      counts.highTotal,
    AUTO:
      counts.auto,
    TEXT:
      counts.text,
    IMAGE:
      counts.image,
  };

  workbench
    .querySelectorAll(
      "[data-verification-filter]",
    )
    .forEach(
      (button) => {
        const filter =
          String(
            button.dataset
              .verificationFilter
            ?? "",
          );

        const active =
          filter === "ALL"
            ? !workbench
              ._verificationTimelineFilters
              ?.size
            : workbench
              ._verificationTimelineFilters
              ?.has(filter)
              === true;

        button.classList.toggle(
          "active",
          active,
        );

        button.setAttribute(
          "aria-pressed",
          active
            ? "true"
            : "false",
        );

        const count =
          button.querySelector(
            "[data-filter-count]",
          );

        if (count) {
          const feedNotLoaded =
            (filter === "HIGH_TOTAL" && !workbench._highTotalLoaded)
            || (filter === "NEEDS_FIX" && !workbench._attentionLoaded);
          const loadedCount = countByFilter[filter] ?? 0;
          count.textContent = feedNotLoaded && loadedCount === 0
            ? "…"
            : formatNumber(loadedCount);
        }
      },
    );

  const clear =
    workbench.querySelector(
      ".clear-verification-timeline-filters",
    );

  if (clear) {
    clear.hidden =
      !workbench
        ._verificationTimelineFilters
        ?.size;
  }

}



function staffVerificationRenderTimeline(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const itemsRoot =
    workbench.querySelector(
      "[data-verification-timeline-items]",
    );

  const footer =
    workbench.querySelector(
      "[data-verification-timeline-footer]",
    );

  if (
    !itemsRoot
    || !footer
  ) {
    return;
  }

  const selectedMessageRecordId =
    String(
      workbench
        ?._selectedMessageRecordId
      ?? "",
    );

  // Move the authoritative action DOM outside the Timeline
  // before replacing Timeline HTML, so its listeners/state survive.
  staffVerificationRestoreInlineWorkspaceRoot(
    workbench,
  );

  const items =
    staffVerificationTimelineSortedItems(
      workbench,
    );

  const previousScrollTop =
    itemsRoot.scrollTop;

  itemsRoot.innerHTML =
    items.length
      ? items
        .map(
          (item) =>
            staffVerificationTimelineItemHtml(
              item,
              workbench,
            ),
        )
        .join("")
      : `
        <div class="empty compact">
          ไม่พบรายการตามตัวกรอง
        </div>
      `;

  itemsRoot.scrollTop =
    previousScrollTop;

  footer.innerHTML =
    staffVerificationTimelineFooterHtml(
      workbench,
    );

  staffVerificationUpdateTimelineControls(
    workbench,
  );

  if (selectedMessageRecordId) {
    staffVerificationMountInlineWorkspaceRoot(
      workbench,
      selectedMessageRecordId,
    );
  }
}


function staffVerificationRestoreLiveReviewInspectorCard(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const card =
    workbench
      ._verificationInspectorLiveReviewCard
    ?? null;

  if (!card) {
    return;
  }

  const stagingRoot =
    document.querySelector(
      "#staffLiveReviewQueue .staff-live-review-items",
    );

  if (stagingRoot) {
    card.querySelector(
      ".live-review-card-right > .live-review-card-pane-heading",
    )?.classList.remove("hidden");
    card.classList.remove(
      "verification-inspector-live-review-card",
    );

    stagingRoot.appendChild(
      card,
    );
  }

  workbench
    ._verificationInspectorLiveReviewCard =
    null;
}


function staffVerificationSelectTimelineRow(
  workbench,
  messageRecordId,
) {
  workbench._selectedMessageRecordId =
    String(
      messageRecordId,
    );

  workbench
    .querySelectorAll(
      ".verification-queue-item",
    )
    .forEach(
      (row) => {
        row.classList.toggle(
          "selected",
          String(
            row.dataset
              .messageRecordId
            ?? "",
          )
          === String(
            messageRecordId,
          ),
        );
      },
    );
}


function staffVerificationShouldScrollInspector() {
  return Boolean(
    window.matchMedia
    && window.matchMedia(
      "(max-width: 900px)",
    ).matches,
  );
}


function staffVerificationRenderInspectorFooter(
  footer,
  {
    liveReview = false,
  } = {},
) {
  if (!footer) {
    return;
  }

  footer.innerHTML = `
    <div class="muted small-text">
      ${
        liveReview
          ? "รายการนี้ต้องให้เจ้าหน้าที่ตรวจหรือแก้ไขก่อนนำไปใช้"
          : "ตรวจ ยืนยัน หรือแก้ไขรายการนี้จาก Inspector ด้านขวา"
      }
    </div>
  `;
}



function staffVerificationRestoreInlineWorkspaceRoot(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const root =
    workbench.querySelector(
      "#staffVerificationQueue",
    );

  const staging =
    workbench.querySelector(
      ".verification-split-view",
    );

  if (
    !root
    || !staging
  ) {
    return;
  }

  if (
    root.parentElement
    !== staging
  ) {
    staging.append(
      root,
    );
  }
}


function staffVerificationMountInlineWorkspaceRoot(
  workbench,
  messageRecordId,
) {
  if (
    !workbench
    || !messageRecordId
  ) {
    return false;
  }

  const root =
    workbench.querySelector(
      "#staffVerificationQueue",
    );

  if (!root) {
    return false;
  }

  const row =
    Array.from(
      workbench.querySelectorAll(
        ".verification-timeline-item[data-message-record-id]",
      ),
    ).find(
      (candidate) =>
        String(
          candidate.dataset.messageRecordId
          ?? "",
        )
        === String(
          messageRecordId,
        ),
    )
    ?? null;

  const host =
    row?.querySelector(
      "[data-verification-inline-action-host]",
    )
    ?? null;

  if (!host) {
    return false;
  }

  host.append(
    root,
  );

  return true;
}




/*
 * Recover a missing Live Review card only when an operator selects it.
 * Server independently rechecks OPEN Review + current Settlement/Round,
 * LINE Group authorization and message identity. Failure remains closed.
 */
async function recoverMissingLiveReviewCard(
  workbench,
  messageRecordId,
  reviewId,
  summaryGroupId,
) {
  const key = String(messageRecordId || "");
  const id = Number(reviewId);
  if (!workbench || !key || !Number.isSafeInteger(id) || id < 1) return;

  workbench._reviewExactAttempted ??= new Set();
  if (workbench._reviewExactAttempted.has(key)) return;
  workbench._reviewExactAttempted.add(key);

  const requestedGroup = String(summaryGroupId || "");
  const params = new URLSearchParams({
    review_id: String(id),
    message_record_id: key,
    group: requestedGroup,
  });

  try {
    const payload = await api(`/api/review-exact?${params.toString()}`);
    const item = payload?.item;
    if (!item
      || String(item.id) !== String(id)
      || String(item.message_record_id) !== key
      || String(item.summary_group_id) !== requestedGroup) {
      // Closed/archived/unauthorized Review: do not manufacture a card.
      const node = workbench.querySelector(".verification-live-review-missing");
      if (node && workbench._selectedMessageRecordId === key) {
        node.textContent = "Review นี้ไม่อยู่ในคิว Live ที่อนุญาตแล้ว หากปิดรอบ ให้ตรวจจากงานย้อนหลังด้วยบัญชีเจ้าหน้าที่";
      }
      return;
    }

    // Do not let a response for SOUTH replace a newer SOUTHEAST selection.
    const activeGroup = String(summaryGroupSelect.value ?? "");
    if (
      !workbench.isConnected
      || workbench._selectedMessageRecordId !== key
      || (activeGroup !== "ALL" && activeGroup !== "" && activeGroup !== requestedGroup)
    ) return;
    const list = workbench.closest("#reviewList");
    if (!list) return;
    let staging = list.querySelector("#staffLiveReviewQueue .staff-live-review-items");
    if (!staging) {
      const shell = document.createElement("div");
      shell.id = "staffLiveReviewQueue";
      shell.hidden = true;
      shell.innerHTML = '<div class="staff-live-review-items"></div>';
      list.append(shell);
      staging = shell.querySelector(".staff-live-review-items");
    }
    const probe = document.createElement("div");
    probe.innerHTML = liveReviewCardHtml(item);
    const card = probe.querySelector(".review-card[data-review-id]");
    if (!card || String(card.dataset.reviewId) !== String(id)) return;
    card._reviewItem = item;
    card._workbenchActor = workbench._verificationWorkbenchActor ?? payload.actor ?? null;
    staging.append(card);
    syncReviewCardClaimUi(card);
    card.querySelector(".preview-review")?.addEventListener("click", previewReview);
    card.querySelector(".ignore-review")?.addEventListener("click", ignoreReview);
    card.querySelector(".review-editor")?.addEventListener("input", onReviewEditorInput);

    // Keep the same selected message and re-enter the existing UI branch;
    // this only mounts a server-authorized card, not a new mutation path.
    if (workbench._selectedMessageRecordId === key) {
      selectStaffVerificationWorkbenchItem(workbench, key, { scroll: false });
    }
  } catch (error) {
    console.warn("Review exact-scope recovery unavailable", error?.message ?? error);
    // Retain original fail-closed editor, never fall into Human Verification.
  }
}

function selectStaffVerificationWorkbenchItem(
  workbench,
  messageRecordId,
  {
    scroll = true,
  } = {},
) {
  if (
    !workbench
    || !messageRecordId
  ) {
    return;
  }

  const item =
    workbench
      ?._verificationWorkbenchItems
      ?.get(
        String(
          messageRecordId,
        ),
      )
    ?? null;

  if (!item) {
    return;
  }

  // Intentionally retain the current working position.
  // Selection no longer scrolls to a separate Inspector.
  void scroll;

  staffVerificationRestoreLiveReviewInspectorCard(
    workbench,
  );

  staffVerificationRestoreInlineWorkspaceRoot(
    workbench,
  );

  staffVerificationSelectTimelineRow(
    workbench,
    messageRecordId,
  );

  const root =
    workbench.querySelector(
      "#staffVerificationQueue",
    );

  if (!root) {
    return;
  }

  const itemsRoot =
    root.querySelector(
      ".staff-verification-items",
    );

  const footer =
    root.querySelector(
      ".staff-verification-footer",
    );

  if (
    !itemsRoot
    || !footer
  ) {
    return;
  }

  if (
    item?.needs_interpretation
    && item?.review_id
  ) {
    const legacyCard =
      Array.from(
        document.querySelectorAll(
          ".review-card[data-review-id]",
        ),
      ).find(
        (card) =>
          String(
            card.dataset.reviewId
            ?? "",
          )
          === String(
            item.review_id,
          ),
      );

    if (legacyCard) {
      legacyCard.classList.add(
        "verification-inspector-live-review-card",
      );

      itemsRoot.replaceChildren(
        legacyCard,
      );

      // The Inspector already has this heading; keep it in the legacy queue.
      legacyCard.querySelector(
        ".live-review-card-right > .live-review-card-pane-heading",
      )?.classList.add("hidden");

      workbench
        ._verificationInspectorLiveReviewCard =
        legacyCard;

      staffVerificationRenderInspectorFooter(
        footer,
        {
          liveReview: true,
        },
      );

      staffVerificationMountInlineWorkspaceRoot(
        workbench,
        messageRecordId,
      );

      return;
    }
  }

  /*
   * Review Workbench Scope Bridge v9
   *
   * An interpretation Review must never fall through into the
   * Human Verification lifecycle. Human Verification requires a
   * PARSED canonical message, while this item still requires
   * parser/OCR interpretation.
   *
   * If its authoritative Live Review card cannot be found,
   * fail closed and ask the operator to refresh instead.
   */
  if (
    item?.needs_interpretation
    && item?.review_id
  ) {
    itemsRoot.innerHTML = `
      <div
        class="empty compact verification-live-review-missing"
      >
        ไม่สามารถเปิดพื้นที่แก้ไข Review รายการนี้ได้
        กรุณารีเฟรชหน้าตรวจรายการแล้วลองอีกครั้ง
      </div>
    `;

    staffVerificationRenderInspectorFooter(
      footer,
      {
        liveReview: true,
      },
    );

    staffVerificationMountInlineWorkspaceRoot(
      workbench,
      messageRecordId,
    );

    // Review exact-scope recovery: never convert PARTIAL/Review into
    // Human Verification when the first bounded Review page missed it.
    void recoverMissingLiveReviewCard(
      workbench,
      messageRecordId,
      item.review_id,
      item.summary_group_id,
    );

    return;
  }

  root._staffVerificationActor =
    workbench
      ._verificationWorkbenchActor
    ?? null;

  itemsRoot.innerHTML =
    staffVerificationCardHtml(
      item,
    );

  staffVerificationRenderInspectorFooter(
    footer,
  );

  hydrateStaffVerificationCards(
    root,
    [item],
    workbench
      ._verificationWorkbenchActor
    ?? null,
  );

  staffVerificationMountInlineWorkspaceRoot(
    workbench,
    messageRecordId,
  );
}


async function loadMoreStaffVerificationFeed(
  workbench,
  feed,
  nextOffset,
) {
  if (!workbench) {
    return;
  }

  const mode =
    feed === "HIGH_TOTAL"
      ? "HIGH_TOTAL"
      : feed === "PRIORITY"
        ? "PRIORITY"
        : "RECENT";

  const payload =
    await api(
      `/api/staff-workbench?${staffVerificationQueueQuery(
        {
          readMode: mode,

          offset:
            mode === "RECENT"
              ? nextOffset
              : 0,

          limit: 50,

          attentionOffset:
            mode === "PRIORITY"
              ? nextOffset
              : 0,

          attentionLimit: 50,

          highTotalOffset:
            mode === "HIGH_TOTAL"
              ? nextOffset
              : 0,

          highTotalLimit: 50,
        },
      )}`,
    );

  const items =
    mode === "HIGH_TOTAL"
      ? (
          payload.high_total_items
          ?? []
        )
      : mode === "PRIORITY"
        ? (
            payload.attention_items
            ?? []
          )
        : (
            payload.verification_items
            ?? []
          );

  const pagination =
    mode === "HIGH_TOTAL"
      ? (
          payload.high_total_pagination
          ?? {}
        )
      : mode === "PRIORITY"
        ? (
            payload.attention_pagination
            ?? {}
          )
        : (
            payload.verification_pagination
            ?? {}
          );

  staffVerificationMergeTimelineItems(
    workbench,
    items,
    mode,
  );

  if (mode === "HIGH_TOTAL") {
    workbench._highTotalPagination =
      pagination;
    workbench._highTotalLoaded = true;
  } else if (mode === "PRIORITY") {
    workbench._attentionPagination =
      pagination;
    workbench._attentionLoaded = true;
  } else {
    workbench._verificationPagination =
      pagination;
  }
}


async function loadMoreStaffVerificationTimeline(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const filters =
    workbench._verificationTimelineFilters
    ?? new Set();

  if (
    filters.has("NEEDS_FIX")
    && workbench
      ?._attentionPagination
      ?.has_more
  ) {
    await loadMoreStaffVerificationFeed(
      workbench,
      "PRIORITY",
      Number(
        workbench
          ._attentionPagination
          ?.next_offset
        ?? 0,
      ),
    );
  } else if (
    filters.has("HIGH_TOTAL")
    && workbench
      ?._highTotalPagination
      ?.has_more
  ) {
    await loadMoreStaffVerificationFeed(
      workbench,
      "HIGH_TOTAL",
      Number(
        workbench
          ._highTotalPagination
          ?.next_offset
        ?? 0,
      ),
    );
  } else if (
    !filters.has("HIGH_TOTAL")
    && !filters.has("NEEDS_FIX")
    && workbench
      ?._verificationPagination
      ?.has_more
  ) {
    await loadMoreStaffVerificationFeed(
      workbench,
      "RECENT",
      Number(
        workbench
          ._verificationPagination
          ?.next_offset
        ?? 0,
      ),
    );
  }

  staffVerificationRenderTimeline(
    workbench,
  );
}


function bindStaffVerificationWorkbench(
  workbench,
) {
  if (!workbench) {
    return;
  }

  const sharedRoot =
    workbench.querySelector(
      "#staffVerificationQueue",
    );

  if (sharedRoot) {
    bindStaffVerificationActions(
      sharedRoot,
    );
  }

  workbench.addEventListener(
    "click",
    async (event) => {
      /*
       * Review Inline Interaction Isolation v8
       *
       * The selected Timeline row contains the authoritative
       * Review/Verification workspace. Controls inside that
       * workspace own their own lifecycle and must not trigger
       * Timeline row selection again through event bubbling.
       */
      const inlineWorkspace =
        event.target.closest(
          ".verification-inline-workspace",
        );

      if (inlineWorkspace) {
        return;
      }


      const filterButton =
        event.target.closest(
          "[data-verification-filter]",
        );

      if (filterButton) {
        const filter =
          String(
            filterButton.dataset
              .verificationFilter
            ?? "",
          );

        if (
          filter === "NEEDS_FIX"
          && !workbench._attentionLoaded
        ) {
          filterButton.disabled = true;

          try {
            await loadMoreStaffVerificationFeed(
              workbench,
              "PRIORITY",
              0,
            );
          } catch (error) {
            console.error(
              "Priority feed load failed",
              error,
            );
            toast(
              "โหลดรายการที่ต้องแก้ไขไม่สำเร็จ",
              true,
            );
            return;
          } finally {
            filterButton.disabled = false;
          }
        }

        if (
          filter === "HIGH_TOTAL"
          && !workbench._highTotalLoaded
        ) {
          filterButton.disabled = true;

          try {
            await loadMoreStaffVerificationFeed(
              workbench,
              "HIGH_TOTAL",
              0,
            );
          } catch (error) {
            console.error(
              "High-total feed load failed",
              error,
            );
            toast(
              "โหลดรายการยอดสูงไม่สำเร็จ",
              true,
            );
            return;
          } finally {
            filterButton.disabled = false;
          }
        }

        // Exclusive navigation filters: select one category at a time.
        workbench._verificationTimelineFilters.clear();
        if (filter && filter !== "ALL") {
          workbench._verificationTimelineFilters.add(filter);
        }

        staffVerificationRenderTimeline(
          workbench,
        );

        return;
      }

      const clearFilters =
        event.target.closest(
          ".clear-verification-timeline-filters",
        );

      if (clearFilters) {
        workbench
          ._verificationTimelineFilters
          .clear();

        staffVerificationRenderTimeline(
          workbench,
        );

        return;
      }

      const openButton =
        event.target.closest(
          ".open-staff-verification-item",
        );

      const timelineRow =
        event.target.closest(
          ".verification-timeline-item[data-message-record-id]",
        );

      if (
        openButton
        || timelineRow
      ) {
        const source =
          openButton
          ?? timelineRow;

        const messageRecordId =
          String(
            source.dataset
              .messageRecordId
            ?? "",
          );

        selectStaffVerificationWorkbenchItem(
          workbench,
          messageRecordId,
        );

        return;
      }

      const loadMore =
        event.target.closest(
          ".load-more-verification-timeline",
        );

      if (!loadMore) {
        return;
      }

      loadMore.disabled = true;

      try {
        await loadMoreStaffVerificationTimeline(
          workbench,
        );
      } catch (error) {
        toast(
          error.message,
          true,
        );
      } finally {
        if (loadMore.isConnected) {
          loadMore.disabled = false;
        }
      }
    },
  );

  workbench.addEventListener(
    "change",
    (event) => {
      const sort =
        event.target.closest(
          ".verification-timeline-sort",
        );

      if (!sort) {
        return;
      }

      const value =
        String(
          sort.value
          ?? "LATEST",
        );

      if (
        ![
          "LATEST",
          "OLDEST",
          "HIGHEST",
        ].includes(value)
      ) {
        return;
      }

      workbench._verificationTimelineSort =
        value;

      staffVerificationRenderTimeline(
        workbench,
      );
    },
  );
}


function appendStaffVerificationQueue(
  list,
  workbenchPayload,
) {
  const actor =
    workbenchPayload?.actor
    ?? null;

  if (
    !list
    || !actor?.staff_id
  ) {
    return;
  }

  const verificationItems =
    workbenchPayload
      ?.verification_items
    ?? [];

  const highTotalItems =
    workbenchPayload
      ?.high_total_items
    ?? [];

  const attentionNeedsFixItems =
    (
      workbenchPayload
        ?.attention_items
      ?? []
    ).filter(
      (item) =>
        item?.needs_interpretation
        === true,
    );

  list.insertAdjacentHTML(
    "afterbegin",
    `
      <section
        id="staffVerificationWorkbench"
        class="verification-workbench verification-timeline-workbench"
      >
        <div class="verification-workbench-heading">
          <div>
            <div class="preview-heading">
              รายการตรวจ
            </div>

            <div class="muted small-text">
              Timeline แบบการ์ด · ค่าเริ่มต้นเรียงเก่าสุดก่อน
            </div>
          </div>

          <label class="verification-timeline-sort-control">
            <span>เรียง</span>
            <select class="verification-timeline-sort">
              <option value="LATEST">
                ล่าสุดก่อน
              </option>
              <option value="OLDEST">
                เก่าสุดก่อน
              </option>
              <option value="HIGHEST">
                ยอดต่อรหัสสูงสุด
              </option>
            </select>
          </label>
        </div>

        <div class="verification-timeline-filters" aria-label="ตัวกรองรายการตรวจ">
          <button type="button" class="verification-filter-chip active"
            data-verification-filter="ALL" aria-pressed="true">
            ทั้งหมด <span data-filter-count>0</span>
          </button>
          <button type="button" class="verification-filter-chip"
            data-verification-filter="TEXT" aria-pressed="false">
            💬 ข้อความ <span data-filter-count>0</span>
          </button>
          <button type="button" class="verification-filter-chip"
            data-verification-filter="IMAGE" aria-pressed="false">
            🖼 รูปภาพ <span data-filter-count>0</span>
          </button>
          <button type="button" class="verification-filter-chip"
            data-verification-filter="NEEDS_FIX" aria-pressed="false">
            🔴 ต้องแก้ไข <span data-filter-count>0</span>
          </button>
          <button type="button" class="verification-filter-chip"
            data-verification-filter="HIGH_TOTAL" aria-pressed="false">
            🟠 ยอดสูง ≥500/รหัส <span data-filter-count>0</span>
          </button>
        </div>
        <div class="muted small-text">
          ตัวเลขบนตัวกรองนับจากรายการที่โหลดแล้ว · ยอดสูงพิจารณาอย่างน้อยหนึ่งรหัส ≥500
        </div>

        <div class="verification-split-view">
          <section class="verification-timeline-shell">
            <div
              class="verification-timeline-items"
              data-verification-timeline-items
            ></div>

            <div
              class="verification-queue-footer verification-timeline-footer"
              data-verification-timeline-footer
            ></div>
          </section>

          <section
            id="staffVerificationQueue"
            class="preview-box verification-shared-workspace verification-split-inspector"
          >
            <div class="preview-heading">
              ตรวจ / แก้ไขรายการ
            </div>

            <div class="muted small-text verification-workspace-hint">
              เลือกรายการจาก Timeline ด้านซ้าย
              แล้วจัดการจากพื้นที่นี้
            </div>

            <div class="staff-verification-items">
              <div class="empty compact">
                ยังไม่ได้เลือกรายการ
              </div>
            </div>

            <div class="staff-verification-footer">
            </div>
          </section>
        </div>
      </section>
    `,
  );

  const workbench =
    list.querySelector(
      "#staffVerificationWorkbench",
    );

  if (!workbench) {
    return;
  }

  workbench._verificationWorkbenchActor =
    actor;

  workbench._verificationWorkbenchItems =
    new Map();

  workbench._verificationHighTotalIds =
    new Set();

  workbench._verificationTimelineFilters =
    new Set();

  workbench._verificationTimelineSort =
    "OLDEST";

  staffVerificationMergeTimelineItems(
    workbench,
    verificationItems,
    "RECENT",
  );

  staffVerificationMergeTimelineItems(
    workbench,
    highTotalItems,
    "HIGH_TOTAL",
  );

  staffVerificationMergeTimelineItems(
    workbench,
    attentionNeedsFixItems,
    "PRIORITY",
  );

  workbench._verificationPagination =
    workbenchPayload
      ?.verification_pagination
    ?? {};

  workbench._highTotalPagination =
    workbenchPayload
      ?.high_total_pagination
    ?? {};

  workbench._attentionPagination =
    workbenchPayload
      ?.attention_pagination
    ?? {};

  workbench._attentionLoaded = false;
  workbench._highTotalLoaded = false;

  staffVerificationRenderTimeline(
    workbench,
  );

  bindStaffVerificationWorkbench(
    workbench,
  );
}


// R2D3B-2 Staff-scoped Post-close Review Queue
//
// Presentation only:
// - Staff-only
// - historical archive read
// - no claim / lease
// - no Preview / CORRECT / IGNORE
// - no private Storage URL
// ============================================================

function postCloseReviewQueueQuery(
  {
    offset = 0,
    limit = 50,
  } = {},
) {
  // Post-close Review has no visible historical filters
  // in the Staff shell yet.
  //
  // Do not inherit Dashboard date/group state here.
  // Authorization remains server-side from current
  // Staff <-> LINE Group assignments.
  const params =
    new URLSearchParams();

  params.set(
    "limit",
    String(limit),
  );

  params.set(
    "offset",
    String(offset),
  );

  return params.toString();
}



function postCloseReviewClaimStatusHtml(
  item,
) {
  const claimState =
    item?.claim_state
    ?? "AVAILABLE";

  if (claimState === "MINE") {
    return `
      <div class="reason">
        <strong>
          คุณกำลังดำเนินการรายการนี้
        </strong>
        ${
          item?.claim_expires_at
            ? `<span class="muted">
                · สิทธิ์ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>`
            : ""
        }
        <span class="review-claim-actions post-close-review-claim-actions">
          <button
            type="button"
            class="button ghost small renew-post-close-review-work"
          >
            ต่อเวลา
          </button>

          <button
            type="button"
            class="button ghost small release-post-close-review-work"
          >
            คืนรายการ
          </button>
        </span>
      </div>
    `;
  }

  if (claimState === "AVAILABLE") {
    return `
      <div class="reason">
        <strong>
          รายการพร้อมรับดำเนินการ
        </strong>

        <span class="review-claim-actions post-close-review-claim-actions">
          <button
            type="button"
            class="button primary small claim-post-close-review-work"
          >
            รับรายการ
          </button>
        </span>
      </div>
    `;
  }

  if (claimState === "OTHER") {
    const holder =
      item?.claimed_by_display_name
      || item?.claimed_by_staff_code
      || "เจ้าหน้าที่อื่น";

    return `
      <div class="reason">
        <strong>
          กำลังดำเนินการโดย
          ${escapeHtml(holder)}
        </strong>
        ${
          item?.claim_expires_at
            ? `<span class="muted">
                · ถึง
                ${escapeHtml(
                  formatBangkokTime(
                    item.claim_expires_at,
                  ),
                )}
              </span>`
            : ""
        }
      </div>
    `;
  }

  return `
    <div class="reason">
      <strong>
        ไม่สามารถระบุสถานะการรับรายการได้
      </strong>
    </div>
  `;
}


// ============================================================
// R2D3D-2 Post-close Review Resolution Browser
//
// Historical Review resolution intentionally remains separate
// from the live Review lifecycle.
//
// Browser may submit only:
// - archive_id
// - lease_version
// - action
// - corrected_text for CORRECT
// - preview_token for CORRECT
//
// Staff identity, LINE Group scope, parser result and durable
// resolution evidence remain server authoritative.
// ============================================================


function postCloseReviewResolutionHtml(
  item,
  correctedText = null,
) {
  if (
    item?.claim_state !== "MINE"
  ) {
    return "";
  }

  const initialText =
    correctedText == null
      ? String(
          item?.text
          ?? "",
        )
      : String(
          correctedText,
        );

  return `
    <div class="review-editor-wrap">
      <div class="review-evidence-heading">
        ตรวจและแก้ไขงานย้อนหลัง
      </div>

      <textarea
        class="review-editor post-close-review-correction"
        rows="4"
      >${escapeHtml(initialText)}</textarea>

      <div class="review-actions">
        <button
          type="button"
          class="button ghost small preview-post-close-resolution"
        >
          ตรวจผล
        </button>

        <button
          type="button"
          class="button primary small apply-post-close-resolution"
          disabled
        >
          ยืนยันแก้ไข
        </button>

        <button
          type="button"
          class="button ghost small ignore-post-close-resolution"
        >
          ข้ามรายการ
        </button>
      </div>

      <div class="post-close-review-preview"></div>
    </div>
  `;
}


function postCloseReviewResolutionLeaseVersion(
  card,
) {
  const item =
    card?._postCloseReviewItem;

  const leaseVersion =
    Number(
      card?.dataset?.leaseVersion
      || item?.lease_version
      || 0,
    );

  if (
    !Number.isSafeInteger(
      leaseVersion,
    )
    || leaseVersion <= 0
  ) {
    return null;
  }

  return leaseVersion;
}


function postCloseReviewCanResolve(
  card,
) {
  if (
    state.authMode !== "STAFF"
    || !card
  ) {
    return false;
  }

  const item =
    card._postCloseReviewItem;

  if (
    item?.claim_state !== "MINE"
  ) {
    return false;
  }

  return Boolean(
    postCloseReviewResolutionLeaseVersion(
      card,
    ),
  );
}


function clearPostCloseReviewPreview(
  card,
  message = "",
) {
  if (!card) {
    return;
  }

  card._postCloseReviewPreview =
    null;

  const previewArea =
    card.querySelector(
      ".post-close-review-preview",
    );

  if (previewArea) {
    previewArea.innerHTML =
      message
        ? `<div class="muted small-text">
            ${escapeHtml(message)}
          </div>`
        : "";
  }

  const applyButton =
    card.querySelector(
      ".apply-post-close-resolution",
    );

  if (applyButton) {
    applyButton.disabled = true;
  }
}


function syncPostCloseReviewResolutionUi(
  card,
) {
  if (!card) {
    return;
  }

  const item =
    card._postCloseReviewItem;

  const resolutionRoot =
    card.querySelector(
      ".post-close-review-resolution",
    );

  if (!resolutionRoot) {
    return;
  }

  const editor =
    resolutionRoot.querySelector(
      ".post-close-review-correction",
    );

  const currentText =
    editor
      ? editor.value
      : null;

  // A claim/renew/release transition can change the exact
  // lease precondition. Any prior Preview must therefore die.
  clearPostCloseReviewPreview(
    card,
  );

  resolutionRoot.innerHTML =
    postCloseReviewResolutionHtml(
      item,
      currentText,
    );
}


function postCloseReviewArchiveId(
  card,
) {
  return String(
    card?.dataset?.archiveId
    ?? card?._postCloseReviewItem
      ?.archive_id
    ?? "",
  ).trim();
}


function isPostCloseReviewResolutionConflict(
  error,
) {
  const code =
    error?.payload?.error
    ?? error?.message
    ?? "";

  if (
    error?.payload?.claim_conflict
  ) {
    return true;
  }

  return [
    "CLAIM_REQUIRED",
    "CLAIM_EXPIRED",
    "CLAIM_OWNED_BY_OTHER",
    "STALE_CLAIM_VERSION",
    "CLAIM_RELEASE_FAILED",
    "POST_CLOSE_REVIEW_NOT_FOUND",
    "POST_CLOSE_REVIEW_ALREADY_RESOLVED",
  ].includes(
    code,
  );
}


async function previewPostCloseReview(
  card,
  button,
) {
  if (
    !postCloseReviewCanResolve(
      card,
    )
  ) {
    return;
  }

  const archiveId =
    postCloseReviewArchiveId(
      card,
    );

  const leaseVersion =
    postCloseReviewResolutionLeaseVersion(
      card,
    );

  const editor =
    card.querySelector(
      ".post-close-review-correction",
    );

  const correctedText =
    String(
      editor?.value
      ?? "",
    );

  const previewArea =
    card.querySelector(
      ".post-close-review-preview",
    );

  if (
    !archiveId
    || !leaseVersion
    || !editor
    || !previewArea
  ) {
    return;
  }

  clearPostCloseReviewPreview(
    card,
  );

  button.disabled = true;

  previewArea.innerHTML =
    `<div class="muted small-text">
      กำลังตรวจผล...
    </div>`;

  try {
    const payload =
      await api(
        "/api/staff-post-close-review-preview",
        {
          method: "POST",

          body:
            JSON.stringify({
              archive_id:
                archiveId,

              lease_version:
                leaseVersion,

              corrected_text:
                correctedText,
            }),
        },
      );

    if (
      payload.preview?.can_apply
      && payload.preview_token
    ) {
      card._postCloseReviewPreview = {
        token:
          payload.preview_token,

        correctedText,

        leaseVersion,
      };
    }

    previewArea.innerHTML =
      previewItemsHtml(
        payload.preview
        ?? {},
      );

    const applyButton =
      card.querySelector(
        ".apply-post-close-resolution",
      );

    if (applyButton) {
      applyButton.disabled =
        !(
          payload.preview?.can_apply
          && payload.preview_token
        );
    }
  } catch (error) {
    clearPostCloseReviewPreview(
      card,
      `ตรวจผลไม่สำเร็จ: ${
        error.message
      }`,
    );
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


async function applyPostCloseReview(
  card,
  button,
) {
  if (
    !postCloseReviewCanResolve(
      card,
    )
  ) {
    return;
  }

  const root =
    card.closest(
      "#postCloseReviewQueue",
    );

  const archiveId =
    postCloseReviewArchiveId(
      card,
    );

  const leaseVersion =
    postCloseReviewResolutionLeaseVersion(
      card,
    );

  const editor =
    card.querySelector(
      ".post-close-review-correction",
    );

  const correctedText =
    String(
      editor?.value
      ?? "",
    );

  const preview =
    card._postCloseReviewPreview;

  if (
    !root
    || !archiveId
    || !leaseVersion
    || !editor
  ) {
    return;
  }

  if (
    !preview
    || preview.correctedText
      !== correctedText
    || preview.leaseVersion
      !== leaseVersion
  ) {
    clearPostCloseReviewPreview(
      card,
      "ผลตรวจไม่ตรงกับข้อความหรือสิทธิ์ปัจจุบัน กรุณาตรวจผลใหม่",
    );

    toast(
      "กรุณาตรวจผลใหม่ก่อนยืนยัน",
      true,
    );

    return;
  }

  button.disabled = true;

  try {
    await api(
      "/api/staff-post-close-review-resolve",
      {
        method: "POST",

        body:
          JSON.stringify({
            archive_id:
              archiveId,

            lease_version:
              leaseVersion,

            action:
              "CORRECT",

            corrected_text:
              correctedText,

            preview_token:
              preview.token,
          }),
      },
    );

    clearPostCloseReviewPreview(
      card,
    );

    toast(
      "แก้ไขงานย้อนหลังแล้ว",
    );

    await reloadPostCloseReviewQueue(
      root,
    );
  } catch (error) {
    const requiresPreview =
      Boolean(
        error?.payload
          ?.requires_preview,
      );

    if (requiresPreview) {
      clearPostCloseReviewPreview(
        card,
        "ผลตรวจหมดอายุหรือไม่ตรงกับข้อมูลล่าสุด กรุณาตรวจผลใหม่",
      );
    }

    if (
      isPostCloseReviewResolutionConflict(
        error,
      )
    ) {
      try {
        await reloadPostCloseReviewQueue(
          root,
        );
      } catch (
        refreshError
      ) {
        console.warn(
          "refresh post-close resolution state failed",
          refreshError,
        );
      }
    }

    toast(
      `แก้ไขงานย้อนหลังไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


async function ignorePostCloseReview(
  card,
  button,
) {
  if (
    !postCloseReviewCanResolve(
      card,
    )
  ) {
    return;
  }

  const root =
    card.closest(
      "#postCloseReviewQueue",
    );

  const archiveId =
    postCloseReviewArchiveId(
      card,
    );

  const leaseVersion =
    postCloseReviewResolutionLeaseVersion(
      card,
    );

  if (
    !root
    || !archiveId
    || !leaseVersion
  ) {
    return;
  }

  if (
    !window.confirm(
      "ยืนยันว่ารายการย้อนหลังนี้ไม่ใช่ออเดอร์และให้ข้าม?",
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    await api(
      "/api/staff-post-close-review-resolve",
      {
        method: "POST",

        body:
          JSON.stringify({
            archive_id:
              archiveId,

            lease_version:
              leaseVersion,

            action:
              "IGNORE",
          }),
      },
    );

    toast(
      "ข้ามงานย้อนหลังแล้ว",
    );

    await reloadPostCloseReviewQueue(
      root,
    );
  } catch (error) {
    if (
      isPostCloseReviewResolutionConflict(
        error,
      )
    ) {
      try {
        await reloadPostCloseReviewQueue(
          root,
        );
      } catch (
        refreshError
      ) {
        console.warn(
          "refresh post-close resolution state failed",
          refreshError,
        );
      }
    }

    toast(
      `ข้ามงานย้อนหลังไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    if (button.isConnected) {
      button.disabled = false;
    }
  }
}


function bindPostCloseReviewResolutionActions(
  root,
) {
  if (!root) {
    return;
  }

  root.addEventListener(
    "click",
    (event) => {
      const button =
        event.target.closest(
          [
            ".preview-post-close-resolution",
            ".apply-post-close-resolution",
            ".ignore-post-close-resolution",
          ].join(","),
        );

      if (
        !button
        || !root.contains(
          button,
        )
      ) {
        return;
      }

      const card =
        button.closest(
          ".post-close-review-card",
        );

      if (!card) {
        return;
      }

      if (
        button.classList.contains(
          "preview-post-close-resolution",
        )
      ) {
        void previewPostCloseReview(
          card,
          button,
        );

        return;
      }

      if (
        button.classList.contains(
          "apply-post-close-resolution",
        )
      ) {
        void applyPostCloseReview(
          card,
          button,
        );

        return;
      }

      void ignorePostCloseReview(
        card,
        button,
      );
    },
  );

  root.addEventListener(
    "input",
    (event) => {
      const editor =
        event.target.closest(
          ".post-close-review-correction",
        );

      if (
        !editor
        || !root.contains(
          editor,
        )
      ) {
        return;
      }

      const card =
        editor.closest(
          ".post-close-review-card",
        );

      if (!card) {
        return;
      }

      clearPostCloseReviewPreview(
        card,
        "ข้อความถูกแก้หลังจากตรวจผลแล้ว กรุณากด “ตรวจผล” ใหม่",
      );
    },
  );
}


function syncPostCloseReviewClaimUi(
  card,
) {
  if (!card) {
    return;
  }

  const item =
    card._postCloseReviewItem;

  const claimRoot =
    card.querySelector(
      ".post-close-review-claim-state",
    );

  if (claimRoot) {
    claimRoot.innerHTML =
      postCloseReviewClaimStatusHtml(
        item,
      );
  }

  const leaseVersion =
    Number(
      item?.lease_version,
    );

  if (
    Number.isSafeInteger(
      leaseVersion,
    )
    && leaseVersion > 0
  ) {
    card.dataset.leaseVersion =
      String(
        leaseVersion,
      );
  } else {
    delete card.dataset.leaseVersion;
  }

  syncPostCloseReviewResolutionUi(
    card,
  );
}


function hydratePostCloseReviewClaimCards(
  root,
  items = [],
) {
  if (!root) {
    return;
  }

  const itemByArchiveId =
    new Map(
      (items ?? [])
        .map(
          (item) => [
            String(
              item?.archive_id
              ?? "",
            ),
            item,
          ],
        )
        .filter(
          ([archiveId]) =>
            Boolean(archiveId),
        ),
    );

  root
    .querySelectorAll(
      ".post-close-review-card",
    )
    .forEach(
      (card) => {
        const archiveId =
          String(
            card.dataset.archiveId
            ?? "",
          );

        const item =
          itemByArchiveId.get(
            archiveId,
          );

        // During Load More, existing cards are not part of the
        // newly returned page. Keep their current local state.
        if (!item) {
          return;
        }

        card._postCloseReviewItem =
          item;

        syncPostCloseReviewClaimUi(
          card,
        );
      },
    );
}


async function reloadPostCloseReviewQueue(
  root,
) {
  if (!root) {
    return;
  }

  await loadStaffPostCloseReviewPage(
    root,
    {
      offset: 0,
      append: false,
    },
  );
}


function isPostCloseReviewClaimConflict(
  error,
) {
  const code =
    error?.payload?.error
    ?? error?.message
    ?? "";

  return [
    "BUSY",
    "CLAIM_OWNED_BY_OTHER",
    "STALE_CLAIM_VERSION",
  ].includes(
    code,
  );
}


async function mutatePostCloseReviewClaim(
  card,
  action,
) {
  const item =
    card?._postCloseReviewItem;

  const root =
    card?.closest(
      "#postCloseReviewQueue",
    );

  if (
    !card
    || !item
    || !root
  ) {
    return;
  }

  const archiveId =
    String(
      card.dataset.archiveId
      ?? item?.archive_id
      ?? "",
    ).trim();

  if (!archiveId) {
    toast(
      "ไม่พบรหัสงานย้อนหลัง",
      true,
    );

    return;
  }

  const buttons = [
    ...card.querySelectorAll(
      ".post-close-review-claim-actions button",
    ),
  ];

  buttons.forEach(
    (button) => {
      button.disabled = true;
    },
  );

  try {
    const body = {
      action,
      archive_id:
        archiveId,
    };

    if (action === "CLAIM") {
      // Server decides CLAIMED vs RENEWED from
      // authoritative ownership state.
      body.lease_seconds = 300;
    }

    if (action === "RELEASE") {
      const observedLeaseVersion =
        Number(
          card.dataset.leaseVersion
          || item?.lease_version
          || 0,
        );

      if (
        !Number.isSafeInteger(
          observedLeaseVersion,
        )
        || observedLeaseVersion <= 0
      ) {
        throw new Error(
          "INVALID_LEASE_VERSION",
        );
      }

      body.lease_version =
        observedLeaseVersion;
    }

    const payload =
      await api(
        "/api/staff-post-close-review-claim",
        {
          method: "POST",
          body:
            JSON.stringify(
              body,
            ),
        },
      );

    const claim =
      payload?.claim
      || {};

    if (action === "CLAIM") {
      card._postCloseReviewItem = {
        ...item,

        claim_state:
          "MINE",

        claim_expires_at:
          claim?.claim_expires_at
          ?? item?.claim_expires_at
          ?? null,

        lease_version:
          claim?.lease_version
          ?? item?.lease_version
          ?? null,
      };

      syncPostCloseReviewClaimUi(
        card,
      );

      toast(
        claim?.status === "RENEWED"
          ? "ต่อเวลารายการย้อนหลังแล้ว"
          : "รับรายการย้อนหลังแล้ว",
      );

      return;
    }

    card._postCloseReviewItem = {
      ...item,

      claim_state:
        "AVAILABLE",

      claimed_by_staff_code:
        null,

      claimed_by_display_name:
        null,

      claim_expires_at:
        null,

      lease_version:
        null,
    };

    syncPostCloseReviewClaimUi(
      card,
    );

    toast(
      "คืนรายการย้อนหลังแล้ว",
    );
  } catch (error) {
    if (
      isPostCloseReviewClaimConflict(
        error,
      )
    ) {
      try {
        await reloadPostCloseReviewQueue(
          root,
        );
      } catch (
        refreshError
      ) {
        console.warn(
          "refresh post-close claim state failed",
          refreshError,
        );
      }

      const code =
        error?.payload?.error
        ?? error?.message;

      const message =
        code === "BUSY"
          ? "รายการนี้มีเจ้าหน้าที่อื่นรับไปแล้ว"
          : code === "CLAIM_OWNED_BY_OTHER"
            ? "ไม่สามารถคืนรายการที่เจ้าหน้าที่อื่นถืออยู่ได้"
            : "สถานะสิทธิ์ของรายการเปลี่ยนแล้ว กรุณาตรวจสอบข้อมูลล่าสุด";

      toast(
        message,
        true,
      );

      return;
    }

    toast(
      `${
        action === "CLAIM"
          ? "รับ/ต่อเวลารายการย้อนหลัง"
          : "คืนรายการย้อนหลัง"
      } ไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    if (card.isConnected) {
      syncPostCloseReviewClaimUi(
        card,
      );
    }
  }
}


function bindPostCloseReviewClaimActions(
  root,
) {
  if (!root) {
    return;
  }

  root.addEventListener(
    "click",
    (event) => {
      const button =
        event.target.closest(
          [
            ".claim-post-close-review-work",
            ".renew-post-close-review-work",
            ".release-post-close-review-work",
          ].join(","),
        );

      if (
        !button
        || !root.contains(
          button,
        )
      ) {
        return;
      }

      const card =
        button.closest(
          ".post-close-review-card",
        );

      if (!card) {
        return;
      }

      if (
        button.classList.contains(
          "release-post-close-review-work",
        )
      ) {
        void mutatePostCloseReviewClaim(
          card,
          "RELEASE",
        );

        return;
      }

      // Claim and Renew intentionally use the same
      // server CLAIM semantic.
      void mutatePostCloseReviewClaim(
        card,
        "CLAIM",
      );
    },
  );
}


function postCloseReviewCardHtml(
  item,
) {
  const sourceState =
    [
      item?.source_review_status,
      item?.source_resolution_type,
    ]
      .filter(Boolean)
      .join(" / ")
    || "รอตรวจย้อนหลัง";

  const roundLabel =
    item?.round_no == null
      ? "ไม่ระบุรอบ"
      : `รอบ ${formatNumber(
          item.round_no,
        )}`;

  const eventTime =
    item?.event_timestamp
    || item?.source_review_created_at
    || item?.archived_at
    || null;

  const imageEvidence =
    item?.has_image_evidence
      ? `
        <div class="review-evidence post-close-review-evidence">
          <div class="review-evidence-heading">
            มีภาพหลักฐานส่วนตัว
          </div>

          <button
            type="button"
            class="button ghost small post-close-review-image-button"
          >
            ดูภาพหลักฐาน
          </button>

          <div
            class="post-close-review-image-preview"
          ></div>
        </div>
      `
      : "";

  return `
    <article
      class="preview-box post-close-review-card"
      data-archive-id="${escapeHtml(
        item?.archive_id ?? "",
      )}"
    >
      <div class="review-meta">
        <span>
          <strong>
            งานย้อนหลัง · Review เดิม
            #${escapeHtml(
              item?.source_review_id
              ?? "-",
            )}
          </strong>
        </span>

        <span>
          ${escapeHtml(
            item?.summary_group_id
            || "ไม่ระบุกลุ่มสรุป",
          )}
          ·
          ${escapeHtml(
            roundLabel,
          )}
        </span>

        <span>
          ${escapeHtml(
            item?.line_group_name
            || item?.line_group_id
            || "ไม่ระบุ LINE Group",
          )}
        </span>

        <span>
          ${escapeHtml(
            item?.business_date
            || "ไม่ระบุวันที่",
          )}
        </span>

        <span>
          ${escapeHtml(
            item?.parse_status
            || "ไม่ระบุสถานะ Parse",
          )}
        </span>

        <span>
          ${escapeHtml(
            sourceState,
          )}
        </span>

        ${
          eventTime
            ? `
              <span>
                ${escapeHtml(
                  formatBangkokTime(
                    eventTime,
                  ),
                )}
              </span>
            `
            : ""
        }
      </div>

      <div class="post-close-review-claim-state">
        ${postCloseReviewClaimStatusHtml(item)}
      </div>

      <div class="post-close-review-resolution">
        ${postCloseReviewResolutionHtml(item)}
      </div>

      ${imageEvidence}

      <div class="reason">
        ${reviewReasonsHtml(item)}
      </div>

      <pre class="post-close-review-text">${escapeHtml(
        item?.text ?? "",
      )}</pre>

      <div class="muted small-text">
        ${
          item?.archive_reason
            ? `
              Archive:
              ${escapeHtml(
                item.archive_reason,
              )}
              ·
            `
            : ""
        }

        ID
        ${escapeHtml(
          item?.archive_id
          || "-",
        )}

        ${
          item?.archived_at
            ? `
              · เก็บเมื่อ
              ${escapeHtml(
                formatBangkokTime(
                  item.archived_at,
                ),
              )}
            `
            : ""
        }
      </div>
    </article>
  `;
}



function postCloseReviewImageHtml(
  imageEvidenceUrl,
  archiveId,
) {
  const url =
    escapeHtml(
      imageEvidenceUrl,
    );

  return `
    <div class="review-evidence">
      <div class="review-evidence-heading">
        ภาพหลักฐานย้อนหลัง
      </div>

      <a
        class="review-evidence-link"
        href="${url}"
        target="_blank"
        rel="noopener noreferrer"
        title="เปิดภาพหลักฐานขนาดเต็ม"
      >
        <img
          class="review-evidence-image"
          src="${url}"
          alt="ภาพหลักฐานย้อนหลัง Archive ${escapeHtml(
            archiveId,
          )}"
          loading="lazy"
        >
      </a>

      <div class="muted small-text">
        คลิกภาพเพื่อเปิดขนาดเต็ม
        · ลิงก์ภาพเป็นแบบชั่วคราว
      </div>
    </div>
  `;
}


async function loadPostCloseReviewImage(
  button,
) {
  const card =
    button?.closest(
      ".post-close-review-card",
    );

  if (!card) {
    return;
  }

  const archiveId =
    String(
      card.dataset.archiveId
      ?? "",
    ).trim();

  const preview =
    card.querySelector(
      ".post-close-review-image-preview",
    );

  if (
    !archiveId
    || !preview
  ) {
    return;
  }

  button.disabled =
    true;

  preview.innerHTML =
    `<div class="muted small-text">
      กำลังเปิดภาพหลักฐาน...
    </div>`;

  try {
    const payload =
      await api(
        `/api/staff-post-close-review-image?archive_id=${encodeURIComponent(
          archiveId,
        )}`,
      );

    if (
      !payload?.image_evidence_url
    ) {
      throw new Error(
        "IMAGE_EVIDENCE_URL_MISSING",
      );
    }

    preview.innerHTML =
      postCloseReviewImageHtml(
        payload.image_evidence_url,
        archiveId,
      );
  } catch (error) {
    console.error(
      "post-close Review image load failed",
      error,
    );

    preview.innerHTML =
      `<div class="preview-box warn">
        เปิดภาพหลักฐานไม่สำเร็จ
      </div>`;
  } finally {
    button.disabled =
      false;
  }
}


function bindPostCloseReviewImagePreview(
  root,
) {
  if (!root) {
    return;
  }

  root.addEventListener(
    "click",
    (event) => {
      const button =
        event.target.closest(
          ".post-close-review-image-button",
        );

      if (
        !button
        || !root.contains(button)
      ) {
        return;
      }

      loadPostCloseReviewImage(
        button,
      );
    },
  );
}


async function loadStaffPostCloseReviewPage(
  root,
  {
    offset = 0,
    append = false,
  } = {},
) {
  const itemsRoot =
    root.querySelector(
      ".post-close-review-items",
    );

  const footer =
    root.querySelector(
      ".post-close-review-footer",
    );

  if (
    !itemsRoot
    || !footer
  ) {
    return;
  }

  if (!append) {
    itemsRoot.innerHTML =
      `<div class="empty compact">
        กำลังโหลดงานย้อนหลัง...
      </div>`;

    footer.innerHTML = "";
  }

  try {
    const payload =
      await api(
        `/api/staff-post-close-reviews?${postCloseReviewQueueQuery(
          {
            offset,
            limit: 50,
          },
        )}`,
      );

    const items =
      payload.items || [];

    const cardsHtml =
      items
        .map(
          postCloseReviewCardHtml,
        )
        .join("");

    if (append) {
      itemsRoot.insertAdjacentHTML(
        "beforeend",
        cardsHtml,
      );
    } else {
      itemsRoot.innerHTML =
        cardsHtml
        || `<div class="empty compact">
          ไม่มีงานย้อนหลังที่รอตรวจ
        </div>`;
    }

    hydratePostCloseReviewClaimCards(
      root,
      items,
    );

    const pagination =
      payload.pagination || {};

    const total =
      Number(
        pagination.total
        || 0,
      );

    const returned =
      Number(
        pagination.returned
        ?? items.length,
      );

    const resolvedOffset =
      Number(
        pagination.offset
        ?? offset,
      );

    const loaded =
      itemsRoot.querySelectorAll(
        ".post-close-review-card",
      ).length;

    const nextOffset =
      resolvedOffset
      + returned;

    footer.innerHTML = `
      <div class="muted small-text">
        แสดง
        ${formatNumber(loaded)}
        จาก
        ${formatNumber(total)}
        รายการ
      </div>

      ${
        pagination.has_more
          ? `
            <button
              type="button"
              class="button ghost small load-more-post-close-reviews"
              data-next-offset="${escapeHtml(
                nextOffset,
              )}"
            >
              โหลดเพิ่ม
            </button>
          `
          : ""
      }
    `;

    const loadMore =
      footer.querySelector(
        ".load-more-post-close-reviews",
      );

    if (loadMore) {
      loadMore.addEventListener(
        "click",
        async (event) => {
          const next =
            Number(
              event.currentTarget
                .dataset.nextOffset
              || 0,
            );

          event.currentTarget.disabled =
            true;

          await loadStaffPostCloseReviewPage(
            root,
            {
              offset:
                next,

              append:
                true,
            },
          );
        },
      );
    }
  } catch (error) {
    console.error(
      "staff post-close Review queue failed",
      error,
    );

    if (!append) {
      itemsRoot.innerHTML =
        `<div class="empty compact">
          โหลดงานย้อนหลังไม่สำเร็จ
        </div>`;
    }

    footer.innerHTML =
      `<div class="muted small-text">
        งานรอบปัจจุบันยังใช้งานได้ตามปกติ
      </div>`;
  }
}


async function appendStaffPostCloseReviewQueue(
  list,
) {
  // Historical queue is an explicit, lazy operator action even in
  // Staff minimal mode. Never auto-fetch an archive on first paint.
  if (
    state.authMode !== "STAFF"
  ) {
    return;
  }

  if (
    list.querySelector(
      "#postCloseReviewQueue",
    )
  ) {
    return;
  }

  list.insertAdjacentHTML(
    "beforeend",
    `
      <section
        id="postCloseReviewQueue"
        class="staff-history-section"
      >
        <details class="preview-box staff-history-details">
          <summary class="staff-history-summary">
            <span>
              งานย้อนหลัง
            </span>
            <span class="muted">
              หลังปิดรอบ · เปิดดูเมื่อจำเป็น
            </span>
          </summary>

          <div class="staff-history-body">
            <div class="muted small-text">
              รายการจากรอบที่ปิดแล้ว
              ประวัติยังคงอยู่ครบและสามารถรับงาน
              ตรวจ แก้ไข หรือข้ามได้ตามสิทธิ์เดิม
            </div>

            <div class="post-close-review-items">
            </div>

            <div class="post-close-review-footer">
            </div>
          </div>
        </details>
      </section>
    `,
  );

  const root =
    list.querySelector(
      "#postCloseReviewQueue",
    );

  bindPostCloseReviewImagePreview(
    root,
  );

  bindPostCloseReviewClaimActions(
    root,
  );

  bindPostCloseReviewResolutionActions(
    root,
  );

  const details = root.querySelector("details.staff-history-details");
  if (details) {
    details.addEventListener("toggle", () => {
      if (!details.open || root._postCloseLoadStarted) return;
      if (state.authMode !== "STAFF" || !root.isConnected) return;
      root._postCloseLoadStarted = true;
      void loadStaffPostCloseReviewPage(root, {
        offset: 0,
        append: false,
      });
    });
  }
}



/* Review Scanable Cards + Unified Split Review v4 */

/* Review IMAGE inline evidence bridge v1 */
function staffVerificationFirstNonBlankValue(
  ...values
) {
  for (const value of values) {
    if (
      String(
        value
        ?? "",
      ).trim()
    ) {
      return value;
    }
  }

  return null;
}


function staffVerificationEnrichImageReviewEvidence(
  workbenchPayload,
  reviewItems = [],
) {
  if (
    !workbenchPayload
    || typeof workbenchPayload
      !== "object"
  ) {
    return workbenchPayload;
  }

  const reviewById =
    new Map(
      (
        Array.isArray(
          reviewItems,
        )
          ? reviewItems
          : []
      )
        .map(
          (review) => [
            String(
              review?.id
              ?? "",
            ),
            review,
          ],
        )
        .filter(
          ([reviewId]) =>
            Boolean(reviewId),
        ),
    );

  if (!reviewById.size) {
    return workbenchPayload;
  }

  const sourceFields = [
    "ocr_text",
    "raw_text",
    "normalized_text",
    "text",
    "display_text",
  ];

  for (
    const feedName
    of [
      "verification_items",
      "attention_items",
      "high_total_items",
    ]
  ) {
    const feed =
      workbenchPayload[
        feedName
      ];

    if (!Array.isArray(feed)) {
      continue;
    }

    workbenchPayload[
      feedName
    ] =
      feed.map(
        (item) => {
          const review =
            reviewById.get(
              String(
                item?.review_id
                ?? "",
              ),
            );

          if (!review) {
            return item;
          }

          const merged = {
            ...item,
          };

          /*
           * Keep canonical Workbench source when present.
           * Fill only missing browser presentation evidence.
           */
          for (
            const field
            of sourceFields
          ) {
            if (
              String(
                merged?.[field]
                ?? "",
              ).trim()
            ) {
              continue;
            }

            const value =
              staffVerificationFirstNonBlankValue(
                review?.[field],
              );

            if (value !== null) {
              merged[field] =
                value;
            }
          }

          const evidenceUrl =
            staffVerificationFirstNonBlankValue(
              merged
                ?.image_evidence_url,
              review
                ?.image_evidence_url,
            );

          if (
            evidenceUrl
            !== null
          ) {
            merged
              .image_evidence_url =
                evidenceUrl;

            merged
              .image_evidence_expires_in =
                merged
                  ?.image_evidence_expires_in
                ?? review
                  ?.image_evidence_expires_in
                ?? null;

            if (
              String(
                merged?.message_type
                ?? review?.message_type
                ?? "",
              )
                .toUpperCase()
              === "IMAGE"
            ) {
              merged
                .has_image_evidence =
                  true;
            }
          }

          return merged;
        },
      );
  }

  return workbenchPayload;
}



function beginStaffVerificationSecondaryGeneration(
  list,
) {
  if (!list) {
    return 0;
  }

  const generation =
    (
      Number(
        list
          ._staffVerificationSecondaryGeneration
        ?? 0,
      )
      + 1
    );

  list._staffVerificationSecondaryGeneration =
    generation;

  return generation;
}


function staffVerificationSecondaryGenerationIsCurrent(
  list,
  generation,
) {
  return Boolean(
    list
    && state.authMode
      === "STAFF"
    && Number.isInteger(
      generation,
    )
    && generation > 0
    && list
      ._staffVerificationSecondaryGeneration
      === generation
  );
}


async function appendStaffVerificationQueueFailSoft(
  list,
  generation,
) {
  if (STAFF_INCIDENT_MINIMAL_MODE) {
    return;
  }

  if (
    !staffVerificationSecondaryGenerationIsCurrent(
      list,
      generation,
    )
  ) {
    return;
  }

  /*
   * Latest-generation-wins:
   * an older SOUTH/other-group request may still finish
   * over the network, but it must never mutate the current
   * Review DOM after a newer loadReviews() has started.
   */
  try {
    const payload =
      await api(
        `/api/staff-workbench?${staffVerificationQueueQuery()}`,
      );

    if (
      !staffVerificationSecondaryGenerationIsCurrent(
        list,
        generation,
      )
    ) {
      return;
    }

    list
      .querySelector(
        "#staffVerificationWorkbench",
      )
      ?.remove();

    list
      .querySelector(
        "#staffVerificationLoadWarning",
      )
      ?.remove();

    appendStaffVerificationQueue(
      list,
      payload,
    );
  } catch (error) {
    if (
      !staffVerificationSecondaryGenerationIsCurrent(
        list,
        generation,
      )
    ) {
      return;
    }

    console.error(
      "staff verification secondary load failed",
      error,
    );

    if (
      !list.querySelector(
        "#staffVerificationLoadWarning",
      )
    ) {
      list.insertAdjacentHTML(
        "afterbegin",
        `
          <section
            id="staffVerificationLoadWarning"
            class="preview-box"
          >
            <div class="preview-heading">
              รายการตรวจเพิ่มเติมยังโหลดไม่สำเร็จ
            </div>
            <div class="muted small-text">
              รายการ Review ปัจจุบันยังใช้งานได้
            </div>
          </section>
        `,
      );
    }
  }
}


/* One authoritative Live Review card renderer, used by both the initial
 * scoped page and single-review recovery. No synthetic Review rows. */
function liveReviewCardHtml(item) {
  return `
        <article
          class="review-card"
          data-review-id="${escapeHtml(item.id)}"
        >
          <!-- Review Scanable Cards + Unified Split Review v4 -->
          <section class="live-review-card-left">
            <div class="live-review-card-pane-heading">
              ข้อมูลเดิม
            </div>

            ${reviewImageEvidenceHtml(item)}

          ${
            staffVerificationFullSourceText(item)
              ? `
                <div class="reason live-review-source verification-inspector-source-first">
                  <strong>
                    ข้อความต้นฉบับ
                  </strong>
                  <div class="live-review-source-text">
                    ${escapeHtml(staffVerificationFullSourceText(item))}
                  </div>
                </div>
              `
              : ""
          }
          <div class="review-meta">
            <span>
              <strong>
                ${escapeHtml(
                  item.line_group_name
                  || "ไม่ระบุกลุ่ม",
                )}
              </strong>
            </span>

            <span>
              ${escapeHtml(
                formatBangkokTime(
                  item.created_at,
                ),
              )}
            </span>
          </div>




          <div class="reason live-review-reason">
            <strong>
              เหตุผลที่ต้องตรวจ
            </strong>

            <div class="live-review-reason-body">
              ${reviewReasonsHtml(item)}
            </div>
          </div>

          </section>

          <section class="live-review-card-right">
            <div class="live-review-card-pane-heading">
              ตรวจ / แก้ไขรายการ
            </div>

            <!-- Review Inline Claim Control v10 -->
            <div class="review-claim-state"></div>

            ${
              state.authMode === "DASHBOARD"
                ? `<div class="muted small-text" role="note" data-review-readonly-note="true">
                    ต้องเข้าสู่ระบบด้วย Staff Key ส่วนบุคคลเพื่อแก้ไขหรือข้ามรายการ
                  </div>`
                : ""
            }

            <label class="editor-label live-review-editor-label">
            ข้อความที่ต้องตรวจ

            <textarea
              class="review-editor"
              rows="5"
              placeholder="แก้หรือกรอกข้อความออเดอร์ที่ถูกต้อง"
            >${escapeHtml(staffVerificationFullSourceText(item) || "")}</textarea>
          </label>

          <div class="review-actions">
            <button
              class="button primary small preview-review"
            >
              ตรวจผลที่แก้ไข
            </button>

            <button
              class="button ghost small ignore-review"
            >
              ไม่ใช่ออเดอร์ / ข้าม
            </button>
          </div>

          <div class="review-preview"></div>

          <details class="live-review-technical">
            <summary>
              รายละเอียดระบบ
            </summary>

            <div class="muted small-text live-review-technical-body">
              <div>
                Review #${escapeHtml(item.id)}
              </div>

              <div>
                สถานะ
                ${escapeHtml(
                  item.parse_status
                  || "ไม่ระบุสถานะ",
                )}
              </div>

              <div>
                Parser เดิม ${escapeHtml(item.parser_version || "ไม่ระบุ")}
              </div>

              <div>
                ประเภทข้อความ
                ${escapeHtml(
                  item.message_type
                  || "ไม่ระบุ",
                )}
              </div>

              <div>
                ผู้ส่ง
                ${escapeHtml(
                  item.user_id
                  || "ไม่ทราบผู้ส่ง",
                )}
              </div>
            </div>
          </details>
          </section>
        </article>
`;
}

async function loadReviews() {
  const list = $("#reviewList");

  const reviewBadge =
    $("#reviewBadge");

  if (
    state.authMode === "DASHBOARD"
    && reviewBadge
  ) {
    reviewBadge.classList.add(
      "hidden",
    );
  }

  /*
   * Invalidate every older secondary Workbench request
   * as soon as a newer Review load begins.
   */
  const staffVerificationSecondaryGeneration =
    beginStaffVerificationSecondaryGeneration(
      list,
    );

  list.innerHTML =
    `<div class="empty">กำลังโหลด...</div>`;

  try {
    const reviewReadPath =
      state.authMode === "STAFF"
        ? `/api/staff-reviews?${reviewWorkbenchQuery()}`
        : `/api/reviews?${selectedQuery()}`;

    let reviewPayload;
    let workbenchPayload;

    if (
      state.authMode
      === "STAFF"
    ) {
      /*
       * Staff Review First Paint Hotfix V1
       *
       * Render current Review from the bounded Staff Review endpoint.
       * Verification / PRIORITY / HIGH_TOTAL are secondary.
       */
      reviewPayload =
        await api(
          reviewReadPath,
        );

      workbenchPayload = {
        actor:
          reviewPayload.actor
          ?? null,

        work_items:
          (
            reviewPayload.items
            || []
          ).map(
            (item) => ({
              ...item,

              review_id:
                item.id,
            }),
          ),

        verification_items: [],
        attention_items: [],
        high_total_items: [],

        first_paint_only:
          true,
      };
    } else {
      [
        reviewPayload,
        workbenchPayload,
      ] = await Promise.all([
        api(
          reviewReadPath,
        ),

        api(
          `/api/staff-workbench?${staffVerificationQueueQuery()}`,
        ),
      ]);
    }

    /*
     * Review Workbench Scope Bridge v9
     *
     * Timeline is a union of several server-authorized Workbench
     * feeds. Live Review staging must use the same authorization
     * universe; otherwise a Review present in verification/attention
     * can appear in Timeline without its authoritative Review card.
     *
     * work_items is placed last intentionally so its claim metadata
     * remains authoritative when the same Review appears in several
     * feeds.
     */
    const reviewScopeItems = [
      ...(
        workbenchPayload.verification_items
        || []
      ),
      ...(
        workbenchPayload.attention_items
        || []
      ),
      ...(
        workbenchPayload.high_total_items
        || []
      ),
      ...(
        workbenchPayload.work_items
        || []
      ),
    ].filter(
      (item) =>
        item?.review_id !== null
        && item?.review_id !== undefined
        && String(
          item.review_id,
        ).trim(),
    );

    const workByReviewId =
      new Map(
        reviewScopeItems.map(
          (item) => [
            String(
              item.review_id,
            ),
            item,
          ],
        ),
      );

    const realStaff =
      reviewActorCanWrite(workbenchPayload.actor);

    let items =
      (
        reviewPayload.items
        || []
      ).map(
        (item) => ({
          ...item,

          ...reviewClaimFields(
            workByReviewId.get(
              String(item.id),
            ),
          ),
        }),
      );

    // Real Staff sees only assignment + current-round
    // Workbench scope.
    //
    // Legacy/shared Admin keeps the previous Review
    // visibility for compatibility.
    if (realStaff) {
      items =
        items.filter(
          (item) =>
            workByReviewId.has(
              String(item.id),
            ),
        );
    }

    staffVerificationEnrichImageReviewEvidence(
      workbenchPayload,
      items,
    );

    if (

      state.authMode === "DASHBOARD"

      && reviewBadge

    ) {

      const reviewCount =

        items.length;


      reviewBadge.textContent =

        formatNumber(

          reviewCount,

        );


      reviewBadge.classList.remove(

        "hidden",

      );


      if (

        state.dashboard

        ?.metrics

      ) {

        state.dashboard.metrics.review_open =

          reviewCount;

      }

    }


    if (!items.length) {
      list.innerHTML =
        state.authMode === "STAFF"
          ? `
              <section
                id="staffLiveReviewQueue"
                class="preview-box staff-live-review-section"
              >
                <div class="preview-heading">
                  รายการที่ต้องตรวจแก้
                </div>

                <div class="muted small-text">
                  ข้อความที่ระบบยังอ่านไม่สมบูรณ์
                  หรือจำเป็นต้องให้เจ้าหน้าที่ตีความ
                </div>

                <div class="empty compact">
                  ไม่มีรายการ Review ของรอบปัจจุบัน
                </div>
              </section>
            `
          : `<div class="empty">ไม่มีรายการ Review ที่เปิดอยู่</div>`;

      if (realStaff) {
        list.innerHTML = "";
      }

      if (realStaff) {
        appendStaffVerificationQueue(
          list,
          workbenchPayload,
        );

        void appendStaffVerificationQueueFailSoft(
          list,
          staffVerificationSecondaryGeneration,
        );

        if (
          state.authMode === "STAFF"
        ) {
          void appendStaffPostCloseReviewQueue(
            list,
          );
        }
      }

      return;
    }

    list.innerHTML =
      items
        .map(
          (item) => `
        <article
          class="review-card"
          data-review-id="${escapeHtml(item.id)}"
        >
          <!-- Review Scanable Cards + Unified Split Review v4 -->
          <section class="live-review-card-left">
            <div class="live-review-card-pane-heading">
              ข้อมูลเดิม
            </div>

            ${reviewImageEvidenceHtml(item)}

          ${
            staffVerificationFullSourceText(item)
              ? `
                <div class="reason live-review-source verification-inspector-source-first">
                  <strong>
                    ข้อความต้นฉบับ
                  </strong>
                  <div class="live-review-source-text">
                    ${escapeHtml(staffVerificationFullSourceText(item))}
                  </div>
                </div>
              `
              : ""
          }
          <div class="review-meta">
            <span>
              <strong>
                ${escapeHtml(
                  item.line_group_name
                  || "ไม่ระบุกลุ่ม",
                )}
              </strong>
            </span>

            <span>
              ${escapeHtml(
                formatBangkokTime(
                  item.created_at,
                ),
              )}
            </span>
          </div>




          <div class="reason live-review-reason">
            <strong>
              เหตุผลที่ต้องตรวจ
            </strong>

            <div class="live-review-reason-body">
              ${reviewReasonsHtml(item)}
            </div>
          </div>

          </section>

          <section class="live-review-card-right">
            <div class="live-review-card-pane-heading">
              ตรวจ / แก้ไขรายการ
            </div>

            <!-- Review Inline Claim Control v10 -->
            <div class="review-claim-state"></div>

            ${
              state.authMode === "DASHBOARD"
                ? `<div class="muted small-text" role="note" data-review-readonly-note="true">
                    ต้องเข้าสู่ระบบด้วย Staff Key ส่วนบุคคลเพื่อแก้ไขหรือข้ามรายการ
                  </div>`
                : ""
            }

            <label class="editor-label live-review-editor-label">
            ข้อความที่ต้องตรวจ

            <textarea
              class="review-editor"
              rows="5"
              placeholder="แก้หรือกรอกข้อความออเดอร์ที่ถูกต้อง"
            >${escapeHtml(staffVerificationFullSourceText(item) || "")}</textarea>
          </label>

          <div class="review-actions">
            <button
              class="button primary small preview-review"
            >
              ตรวจผลที่แก้ไข
            </button>

            <button
              class="button ghost small ignore-review"
            >
              ไม่ใช่ออเดอร์ / ข้าม
            </button>
          </div>

          <div class="review-preview"></div>

          <details class="live-review-technical">
            <summary>
              รายละเอียดระบบ
            </summary>

            <div class="muted small-text live-review-technical-body">
              <div>
                Review #${escapeHtml(item.id)}
              </div>

              <div>
                สถานะ
                ${escapeHtml(
                  item.parse_status
                  || "ไม่ระบุสถานะ",
                )}
              </div>

              <div>
                Parser เดิม ${escapeHtml(item.parser_version || "ไม่ระบุ")}
              </div>

              <div>
                ประเภทข้อความ
                ${escapeHtml(
                  item.message_type
                  || "ไม่ระบุ",
                )}
              </div>

              <div>
                ผู้ส่ง
                ${escapeHtml(
                  item.user_id
                  || "ไม่ทราบผู้ส่ง",
                )}
              </div>
            </div>
          </details>
          </section>
        </article>
      `,
        )
        .join("");

    /*
     * Review Legacy Section Collapse v13
     *
     * Raw Review cards are secondary data in both DASHBOARD and STAFF.
     * STAFF keeps Timeline as the primary workflow; both modes expose
     * this legacy data only through a folded details shell.
     */
    {

      const liveReviewCardsHtml =
        list.innerHTML;

      list.innerHTML = `
        <!-- Review Focused Secondary Queue v6 -->
        <details
          id="staffLiveReviewQueue"
          class="preview-box staff-live-review-section review-secondary-details"
        >
          <summary class="review-secondary-summary">
            <span class="review-secondary-summary-title">
              ข้อมูลเดิม · รายการตรวจเพิ่มเติม
            </span>

            <span class="review-secondary-summary-count">
              ${formatNumber(items.length)} รายการ
            </span>
          </summary>

          <div class="review-secondary-body">
            <div class="review-secondary-intro">
              <strong>
                ${
                  state.authMode === "STAFF"
                    ? "ใช้ Timeline ด้านบนเป็นพื้นที่ตรวจและแก้ไขหลัก"
                    : "ข้อมูลเดิมสำหรับเปิดตรวจสอบเมื่อจำเป็น"
                }
              </strong>

              <div class="muted small-text">
                ส่วนนี้เก็บ Live Review เดิมไว้สำหรับตรวจสอบ
                หรือใช้งานกรณีจำเป็น
              </div>
            </div>

            <div class="staff-live-review-items">
              ${liveReviewCardsHtml}
            </div>
          </div>
        </details>
      `;
    }

    const itemById =
      new Map(
        items.map(
          (item) => [
            String(item.id),
            item,
          ],
        ),
      );

    list
      .querySelectorAll(
        ".review-card",
      )
      .forEach(
        (card) => {
          card._reviewItem =
            itemById.get(
              String(
                card.dataset.reviewId,
              ),
            );

          card._workbenchActor =
            workbenchPayload.actor
            ?? null;

          syncReviewCardClaimUi(
            card,
          );
        },
      );

    $$(".preview-review")
      .forEach(
        (button) =>
          button.addEventListener(
            "click",
            previewReview,
          ),
      );

    $$(".ignore-review")
      .forEach(
        (button) =>
          button.addEventListener(
            "click",
            ignoreReview,
          ),
      );

    $$(".review-editor")
      .forEach(
        (editor) =>
          editor.addEventListener(
            "input",
            onReviewEditorInput,
          ),
      );
    if (realStaff) {
        mountStaffLiveReviewPagination({
          list,
          items,
          reviewPayload,
          generation: staffVerificationSecondaryGeneration,
        });

        appendStaffVerificationQueue(
          list,
          workbenchPayload,
        );

        void appendStaffVerificationQueueFailSoft(
          list,
          staffVerificationSecondaryGeneration,
        );

        if (
          state.authMode === "STAFF"
        ) {
          void appendStaffPostCloseReviewQueue(
            list,
          );
        }
      }

  } catch (error) {
    list.innerHTML =
      `<div class="empty">โหลด Review ไม่สำเร็จ</div>`;

    toast(
      error.message,
      true,
    );
  }
}


async function loadUnsends() {
  const body = $("#unsendBody");

  const badge =
    $("#unsendBadge");

  if (badge) {
    badge.classList.add(
      "hidden",
    );
  }

  body.innerHTML = `<tr><td colspan="5" class="empty">กำลังโหลด...</td></tr>`;
  try {
    const payload = await api(`/api/unsends?${selectedQuery()}`);
    if (badge) {
      badge.textContent =
        formatNumber(
          payload.items.length,
        );

      badge.classList.remove(
        "hidden",
      );
    }
    if (!payload.items.length) {
      body.innerHTML = `<tr><td colspan="5" class="empty">ไม่มี Unsend ในชุดยอดปัจจุบัน</td></tr>`;
      return;
    }
    body.innerHTML = payload.items.map((item) => `
      <tr>
        <td>${escapeHtml(formatBangkokTime(item.unsent_at))}</td>
        <td>${escapeHtml(item.line_group_name)}</td>
        <td>${escapeHtml(item.user_id || "-")}</td>
        <td class="num">${formatNumber(item.derived_qty_total)}</td>
        <td>${escapeHtml(item.message_id)}</td>
      </tr>`).join("");
  } catch (error) {
    body.innerHTML = `<tr><td colspan="5" class="empty">โหลด Unsend ไม่สำเร็จ</td></tr>`;
    toast(error.message, true);
  }
}

function setSummaryOptions(select, selected = "") {
  const groups = state.settings?.summary_groups || state.dashboard?.summary_groups || [];
  select.innerHTML = groups.map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === selected ? "selected" : ""}>${escapeHtml(g.name)} (${escapeHtml(g.id)})</option>`).join("");
}

function mirrorConfiguredLineGroup(
  lineGroupId,
) {
  return (
    state.settings?.line_groups
    || []
  ).find(
    (row) =>
      row.line_group_id
      === lineGroupId,
  ) || null;
}

function mirrorLineGroupName(
  lineGroupId,
) {
  const configured =
    mirrorConfiguredLineGroup(
      lineGroupId,
    );

  return (
    configured?.line_group_name
    || lineGroupId
    || "-"
  );
}

function setMirrorSourceOptions(
  select,
  selected = "",
) {
  const rows =
    state.settings?.line_groups
    || [];

  select.innerHTML = [
    `<option value="">เลือก LINE Group ต้นทาง</option>`,

    ...rows.map(
      (row) => `
        <option
          value="${escapeHtml(
            row.line_group_id,
          )}"
          ${
            row.line_group_id
              === selected
              ? "selected"
              : ""
          }
        >
          ${escapeHtml(
            row.line_group_name
            || row.line_group_id,
          )}
          ·
          ${escapeHtml(
            groupName(
              row.summary_group_id,
            ),
          )}
          ${row.enabled ? "" : " · ปิดรับยอด"}
        </option>
      `,
    ),
  ].join("");
}

function mirrorDestinationCandidates() {
  const map =
    new Map();

  for (
    const row
    of state.settings?.line_groups
      || []
  ) {
    map.set(
      row.line_group_id,
      {
        line_group_id:
          row.line_group_id,

        line_group_name:
          row.line_group_name
          || row.line_group_id,

        order_enabled:
          Boolean(
            row.enabled,
          ),
      },
    );
  }

  for (
    const row
    of state.settings?.unconfigured_line_groups
      || []
  ) {
    if (
      !map.has(
        row.line_group_id,
      )
    ) {
      map.set(
        row.line_group_id,
        {
          line_group_id:
            row.line_group_id,

          line_group_name:
            "ห้อง LINE ที่พบ",

          order_enabled:
            false,
        },
      );
    }
  }

  for (
    const route
    of state.settings?.mirror_routes
      || []
  ) {
    const id =
      route.destination_line_group_id;

    if (!map.has(id)) {
      map.set(
        id,
        {
          line_group_id:
            id,

          line_group_name:
            "Mirror destination เดิม",

          order_enabled:
            false,
        },
      );
    }
  }

  return [
    ...map.values(),
  ].sort(
    (a, b) =>
      String(
        a.line_group_name,
      ).localeCompare(
        String(
          b.line_group_name,
        ),
        "th",
      ),
  );
}

function setMirrorDestinationOptions(
  select,
  selected = "",
) {
  select.innerHTML = [
    `<option value="">เลือก LINE Group ปลายทาง</option>`,

    ...mirrorDestinationCandidates()
      .map(
        (row) => `
          <option
            value="${escapeHtml(
              row.line_group_id,
            )}"
            ${
              row.line_group_id
                === selected
                ? "selected"
                : ""
            }
          >
            ${escapeHtml(
              row.line_group_name,
            )}
            ${
              row.order_enabled
                ? " · ⚠ ห้องรับออเดอร์อยู่"
                : ""
            }
            ·
            ${escapeHtml(
              row.line_group_id,
            )}
          </option>
        `,
      ),
  ].join("");
}

function mirrorDestinationIsActiveOrderGroup(
  lineGroupId,
) {
  return Boolean(
    mirrorConfiguredLineGroup(
      lineGroupId,
    )?.enabled,
  );
}

function resetMirrorRouteForm() {
  const form =
    $("#mirrorRouteForm");

  if (!form) return;

  form.reset();

  form.elements.id.value =
    "";

  form.elements.enabled.checked =
    false;

  form.elements.max_batch_size.value =
    5;

  form.elements.flush_after_seconds.value =
    30;

  setMirrorSourceOptions(
    form.elements.source_line_group_id,
  );

  setMirrorDestinationOptions(
    form.elements.destination_line_group_id,
  );
}


function exportDestinationErrorMessage(error) {
  const text =
    String(
      error?.message
      ?? error
      ?? ""
    );

  if (
    text.includes(
      "EXPORT_DESTINATION_ACTIVE_ORDER_GROUP"
    )
  ) {
    return "ห้องนี้ยังเปิดรับออเดอร์อยู่";
  }

  if (
    text.includes(
      "EXPORT_DESTINATION_ACTIVE_OPEN_ROUND_INPUT"
    )
  ) {
    return "ห้องนี้อยู่ใน OPEN Round และยังใช้เป็นปลายทางไม่ได้";
  }

  if (
    text.includes(
      "EXPORT_DESTINATION_NOT_FOUND"
    )
  ) {
    return "ไม่พบห้อง LINE นี้ในข้อมูลที่ระบบเคยพบ";
  }

  if (
    text.includes(
      "EXPORT_DESTINATION_UNRESOLVED"
    )
    || text.includes(
      "EXPORT_DESTINATION_IN_USE"
    )
  ) {
    return "ยังมีรายการส่งที่ค้างอยู่ จึงปิดปลายทางนี้ไม่ได้";
  }

  if (
    text.includes(
      "EXPORT_DESTINATION_LABEL"
    )
  ) {
    return "กรุณาระบุชื่อปลายทางให้ถูกต้อง";
  }

  return "ไม่สามารถบันทึกกลุ่มปลายทางส่งออกได้";
}

function resetExportDestinationForm() {
  const form =
    $("#exportDestinationForm");

  if (!form) return;

  form.reset();
  form.dataset.mode = "create";

  const select =
    form.elements.line_group_id;

  const enabled =
    form.elements.enabled;

  if (select) {
    select.disabled = false;
  }

  if (enabled) {
    enabled.checked = false;
    enabled.disabled = true;
  }
}

function renderExportDestinationSettings() {
  const root =
    $("#exportDestinationsList");

  const form =
    $("#exportDestinationForm");

  const settings =
    state.settings;

  if (!root || !form || !settings) {
    return;
  }

  const rows =
    Array.isArray(
      settings.export_destinations
    )
      ? settings.export_destinations
      : [];

  const candidates =
    Array.isArray(
      settings.export_destination_candidates
    )
      ? settings.export_destination_candidates
      : [];

  const select =
    form.elements.line_group_id;

  const currentValue =
    select?.value || "";

  if (select) {
    const options = [
      '<option value="">เลือก LINE Group ปลายทาง</option>',
    ];

    for (const row of candidates) {
      const id =
        String(
          row?.line_group_id
          ?? ""
        ).trim();

      if (!id) continue;

      const blocked =
        row?.active_order_group === true
        || row?.active_open_round_input === true;

      const reason =
        row?.active_order_group === true
          ? " · กำลังรับออเดอร์"
          : row?.active_open_round_input === true
            ? " · OPEN Round"
            : "";

      options.push(
        `<option value="${escapeHtml(id)}" ${
          blocked ? "disabled" : ""
        }>${
          escapeHtml(
            String(
              row?.label
              ?? id
            )
          )
        }${escapeHtml(reason)}</option>`,
      );
    }

    select.innerHTML =
      options.join("");

    if (
      currentValue
      && candidates.some(
        (row) =>
          String(row?.line_group_id ?? "")
          === currentValue
      )
    ) {
      select.value = currentValue;
    }
  }

  root.innerHTML =
    rows.length
      ? rows
          .map((row) => {
            const id =
              String(
                row?.line_group_id
                ?? ""
              );

            const label =
              String(
                row?.label
                ?? id
              );

            const enabled =
              row?.enabled === true;

            return `
              <div class="settings-row">
                <span>
                  <strong>${escapeHtml(label)}</strong>
                  <small>${escapeHtml(id)}</small>
                </span>
                <span>
                  ${enabled ? "ใช้งาน" : "ปิด"}
                </span>
                <button
                  class="button ghost small edit-export-destination"
                  data-id="${escapeHtml(id)}"
                  type="button"
                >
                  แก้ไข
                </button>
              </div>
            `;
          })
          .join("")
      : '<div class="muted">ยังไม่ได้กำหนดกลุ่มปลายทางส่งออก</div>';

  $$(".edit-export-destination")
    .forEach((button) => {
      button.onclick = () => {
        const row =
          rows.find(
            (item) =>
              String(
                item?.line_group_id
                ?? ""
              )
              === button.dataset.id
          );

        if (!row) return;

        const id =
          String(
            row.line_group_id
            ?? ""
          );

        if (
          select
          && ![
            ...select.options,
          ].some(
            (option) =>
              option.value === id
          )
        ) {
          const option =
            document.createElement("option");

          option.value = id;
          option.textContent =
            row.label || id;

          select.appendChild(option);
        }

        form.dataset.mode = "edit";

        if (select) {
          select.value = id;
          select.disabled = true;
        }

        form.elements.label.value =
          row.label || "";

        form.elements.enabled.disabled =
          false;

        form.elements.enabled.checked =
          row.enabled === true;
      };
    });

  form.onsubmit =
    async (event) => {
      event.preventDefault();

      const lineGroupId =
        String(
          form.elements
            .line_group_id
            .value
          ?? ""
        ).trim();

      const label =
        String(
          form.elements.label.value
          ?? ""
        ).trim();

      if (!lineGroupId) {
        toast(
          "กรุณาเลือก LINE Group ปลายทาง"
        );
        return;
      }

      if (!label) {
        toast(
          "กรุณาระบุชื่อปลายทาง"
        );
        return;
      }

      try {
        await saveSetting(
          "EXPORT_DESTINATION",
          {
            line_group_id:
              lineGroupId,
            label,
            enabled:
              form.dataset.mode === "edit"
              && form.elements.enabled.checked,
          },
          form,
        );

        resetExportDestinationForm();
      } catch (error) {
        toast(
          exportDestinationErrorMessage(
            error
          )
        );
      }
    };

  const reset =
    $("#exportDestinationResetButton");

  if (reset) {
    reset.onclick =
      resetExportDestinationForm;
  }
}

function renderSettings() {
  const s = state.settings;

  renderExportDestinationSettings();
  if (!s) return;

  const unconfigured =
    s.unconfigured_line_groups
    || [];

  $("#unconfiguredGroups").innerHTML =
    unconfigured.length
      ? `
        <h3>LINE Group ที่ระบบพบ</h3>
        <p class="muted">
          ชื่ออ่านจาก LINE อัตโนมัติ ·
          กลุ่มที่ OA ออกแล้วจะแสดงไว้เพื่อตรวจสอบ แต่เพิ่มเป็นกลุ่มรับออเดอร์ไม่ได้
        </p>

        <div class="item-chips">
          ${unconfigured.map(
            (g) => {
              const name =
                g.line_group_name
                || (
                  g.membership_status
                    === "LEFT"
                    ? "ไม่ทราบชื่อกลุ่ม"
                    : "รออ่านชื่อจาก LINE"
                );

              const disabled =
                g.can_configure
                  ? ""
                  : "disabled";

              return `
                <button
                  type="button"
                  class="chip-button use-unconfigured"
                  data-id="${escapeHtml(
                    g.line_group_id,
                  )}"
                  ${disabled}
                >
                  ${escapeHtml(
                    lineGroupMembershipLabel(
                      g.membership_status,
                    ),
                  )}
                  ·
                  ${escapeHtml(name)}
                  ·
                  ${escapeHtml(
                    g.line_group_id,
                  )}
                  ·
                  ${escapeHtml(
                    formatBangkokTime(
                      g.last_seen_at,
                    ),
                  )}
                </button>
              `;
            },
          ).join("")}
        </div>
      `
      : `<div class="muted">ไม่พบ LINE Group ที่ยังไม่ได้ตั้งค่า</div>`;

  $$(".use-unconfigured")
    .forEach(
      (button) =>
        button.addEventListener(
          "click",
          () => {
            const row =
              unconfigured.find(
                (item) =>
                  item.line_group_id
                  === button.dataset.id,
              );

            if (
              !row
              || !row.can_configure
              || !row.line_group_name
            ) {
              return;
            }

            const form =
              $("#lineGroupForm");

            form.elements.line_group_id.value =
              row.line_group_id;

            form.elements.line_group_name.value =
              row.line_group_name;

            form.elements.summary_group_id.focus();
          },
        ),
    );

  setSummaryOptions($("#lineGroupForm").elements.summary_group_id);
  setSummaryOptions($("#riskBudgetForm").elements.summary_group_id);

  setMirrorSourceOptions(
    $("#mirrorRouteForm").elements.source_line_group_id,
  );

  setMirrorDestinationOptions(
    $("#mirrorRouteForm").elements.destination_line_group_id,
  );

  $("#mirrorTransportStatus").innerHTML =
    s.mirror_transport_enabled
      ? `<strong>Mirror transport พร้อมใช้งาน</strong> · สามารถเปิด route ที่ผ่านเงื่อนไขความปลอดภัยได้`
      : `<strong>Mirror transport ทั้งระบบยังปิดอยู่</strong> · สามารถเตรียม route แบบปิดได้ แต่ยังเปิด route ไม่ได้`;

  $("#summaryGroupsList").innerHTML = s.summary_groups.map((row) => `
    <div class="settings-row"><span><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.id)}</small></span><span>${row.enabled ? "ใช้งาน" : "ปิด"}</span><button class="button ghost small edit-summary" data-id="${escapeHtml(row.id)}">แก้ไข</button></div>`).join("");

  // Configured order LINE Groups: disabled entries stay editable but are not
  // mixed into the active list. No data is deleted and Mirror is unchanged.
  const configuredLineGroups = s.line_groups || [];
  const activeLineGroups = configuredLineGroups.filter((row) => row.enabled);
  const disabledLineGroups = configuredLineGroups.filter((row) => !row.enabled);

  const renderConfiguredLineGroupRows = (rows) =>
    rows.map(
      (row) => {
        const displayName =
          row.observed_group_name
          || row.line_group_name
          || row.line_group_id;

        return `
          <div class="settings-row">
            <span>
              <strong>${escapeHtml(displayName)}</strong>
              <small>${escapeHtml(row.line_group_id)}</small>
            </span>

            <span>
              ${escapeHtml(
                lineGroupMembershipLabel(
                  row.membership_status,
                ),
              )}
              ·
              ${escapeHtml(
                groupName(
                  row.summary_group_id,
                ),
              )}
              · ลด ${formatNumber(row.reduction_pct || 0)}%
              · ${row.enabled ? "ใช้งาน" : "ปิด"}
            </span>

            <button
              class="button ghost small edit-line"
              data-id="${escapeHtml(row.line_group_id)}"
            >
              แก้ไข
            </button>
          </div>
        `;
      },
    ).join("");

  $("#lineGroupsList").innerHTML = `
    ${activeLineGroups.length
      ? renderConfiguredLineGroupRows(activeLineGroups)
      : `<div class="muted">ไม่มีกลุ่ม LINE ที่เปิดใช้งาน</div>`}
    ${disabledLineGroups.length
      ? `<details class="disabled-line-group-history">
          <summary>กลุ่ม LINE ที่ปิดใช้งาน (${disabledLineGroups.length}) — แสดง / แก้ไข</summary>
          ${renderConfiguredLineGroupRows(disabledLineGroups)}
        </details>`
      : ""}
  `;

  $("#mirrorRoutesList").innerHTML =
    (s.mirror_routes || []).length
      ? (s.mirror_routes || [])
          .map(
            (row) => {
              const unsafeDestination =
                mirrorDestinationIsActiveOrderGroup(
                  row.destination_line_group_id,
                );

              return `
                <div class="settings-row">
                  <span>
                    <strong>
                      ${escapeHtml(
                        mirrorLineGroupName(
                          row.source_line_group_id,
                        ),
                      )}
                      →
                      ${escapeHtml(
                        mirrorLineGroupName(
                          row.destination_line_group_id,
                        ),
                      )}
                    </strong>

                    <small>
                      ${escapeHtml(
                        row.source_line_group_id,
                      )}
                      →
                      ${escapeHtml(
                        row.destination_line_group_id,
                      )}
                    </small>

                    ${
                      unsafeDestination
                        ? `<small>⚠ ปลายทางยังเป็นห้องรับออเดอร์ — ห้ามเปิด Mirror</small>`
                        : ""
                    }
                  </span>

                  <span>
                    ${row.enabled ? "เปิด" : "ปิด"}
                    · ชุดละ
                    ${formatNumber(
                      row.max_batch_size,
                    )}
                    ·
                    ${formatNumber(
                      row.flush_after_seconds,
                    )}
                    วินาที
                  </span>

                  <button
                    type="button"
                    class="button ghost small edit-mirror-route"
                    data-id="${escapeHtml(
                      row.id,
                    )}"
                  >
                    แก้ไข
                  </button>
                </div>
              `;
            },
          )
          .join("")
      : `<div class="muted">ยังไม่มีเส้นทาง Mirror</div>`;

  $("#pointProfilesList").innerHTML = (s.point_profiles || []).map((row) => `
    <div class="settings-row"><span><strong>${escapeHtml(row.category)} ${Number(row.special_multiplier)>0?`×${formatNumber(row.special_multiplier)}`:"ยังไม่ตั้งตัวคูณ"}</strong><small>Point พิเศษสูงสุด ${formatNumber(row.max_special_codes)} รหัส</small></span><span></span><button class="button ghost small edit-profile" data-id="${escapeHtml(row.category)}">แก้ไข</button></div>`).join("");

  $("#riskBudgetList").innerHTML = (s.risk_budgets || []).map((row) => `
    <div class="settings-row"><span><strong>${escapeHtml(groupName(row.summary_group_id))} · ${escapeHtml(riskPoolLabel(row.risk_pool || "MAIN"))}</strong><small>ยอมขาดทุน ${formatNumber(row.point_loss_tolerance)} Point</small></span><span></span><button class="button ghost small edit-risk-budget" data-group="${escapeHtml(row.summary_group_id)}" data-pool="${escapeHtml(row.risk_pool || "MAIN")}">แก้ไข</button></div>`).join("");

  $("#warehouseLimitList").innerHTML = (s.warehouse_limits || []).map((row) => `
    <div class="settings-row"><span><strong>${escapeHtml(row.destination)}</strong><small>สูงสุด ${formatNumber(row.max_batch_quantity)} ต่อรอบ</small></span><span>${row.enabled ? "ใช้งาน" : "ปิด"}</span><button class="button ghost small edit-warehouse-limit" data-id="${escapeHtml(row.destination)}">แก้ไข</button></div>`).join("");

  $("#aliasesList").innerHTML = s.category_aliases.map((row) => `
    <div class="settings-row"><span><strong>${escapeHtml(row.alias)} → ${escapeHtml(aliasTargetLabel(row.canonical_category))}</strong></span><span>${row.enabled ? "ใช้งาน" : "ปิด"}</span><button class="button ghost small edit-alias" data-id="${escapeHtml(row.alias)}">แก้ไข</button></div>`).join("");

  $$(".edit-summary").forEach((button) => button.addEventListener("click", () => {
    const row = s.summary_groups.find((x) => x.id === button.dataset.id); const form = $("#summaryGroupForm");
    form.elements.id.value = row.id; form.elements.name.value = row.name; form.elements.enabled.checked = row.enabled;
  }));
  $$(".edit-line").forEach((button) => button.addEventListener("click", () => {
    const row = s.line_groups.find((x) => x.line_group_id === button.dataset.id); const form = $("#lineGroupForm");
    form.elements.line_group_id.value = row.line_group_id; form.elements.line_group_name.value = row.observed_group_name || row.line_group_name || ""; setSummaryOptions(form.elements.summary_group_id, row.summary_group_id); form.elements.reduction_pct.value = row.reduction_pct || 0; form.elements.enabled.checked = row.enabled;
  }));

  $$(".edit-mirror-route").forEach(
    (button) =>
      button.addEventListener(
        "click",
        () => {
          const row =
            (s.mirror_routes || [])
              .find(
                (item) =>
                  item.id
                  === button.dataset.id,
              );

          if (!row) return;

          const form =
            $("#mirrorRouteForm");

          form.elements.id.value =
            row.id;

          setMirrorSourceOptions(
            form.elements.source_line_group_id,
            row.source_line_group_id,
          );

          setMirrorDestinationOptions(
            form.elements.destination_line_group_id,
            row.destination_line_group_id,
          );

          form.elements.max_batch_size.value =
            row.max_batch_size;

          form.elements.flush_after_seconds.value =
            row.flush_after_seconds;

          form.elements.enabled.checked =
            Boolean(
              row.enabled,
            );
        },
      ),
  );
  $$(".edit-profile").forEach((button)=>button.addEventListener("click",()=>{
    const row=(s.point_profiles||[]).find((x)=>x.category===button.dataset.id);const form=$("#pointProfileForm");
    form.elements.category.value=row.category;form.elements.special_multiplier.value=row.special_multiplier;form.elements.max_special_codes.value=row.max_special_codes;syncPointProfileFormSlots(form);
  }));
  $$(".edit-risk-budget").forEach((button)=>button.addEventListener("click",()=>{
    const row=(s.risk_budgets||[]).find((x)=>x.summary_group_id===button.dataset.group&&(x.risk_pool||"MAIN")===button.dataset.pool);const form=$("#riskBudgetForm");
    setSummaryOptions(form.elements.summary_group_id,row.summary_group_id);form.elements.risk_pool.value=row.risk_pool||"MAIN";form.elements.point_loss_tolerance.value=row.point_loss_tolerance;
  }));
  $$(".edit-warehouse-limit").forEach((button)=>button.addEventListener("click",()=>{
    const row=(s.warehouse_limits||[]).find((x)=>x.destination===button.dataset.id);const form=$("#warehouseLimitForm");
    form.elements.destination.value=row.destination;form.elements.max_batch_quantity.value=row.max_batch_quantity;form.elements.enabled.checked=row.enabled;
  }));
  $$(".edit-alias").forEach((button) => button.addEventListener("click", () => {
    const row = s.category_aliases.find((x) => x.alias === button.dataset.id); const form = $("#aliasForm");
    form.elements.alias.value = row.alias; form.elements.canonical_category.value = row.canonical_category; form.elements.enabled.checked = row.enabled;
  }));
}


function staffSettingsRoleLabel(role) {
  return {
    ADMIN: "Admin",
    SUPERVISOR: "Supervisor",
    STAFF: "Staff",
  }[String(role ?? "").toUpperCase()]
    || String(role ?? "");
}

function setStaffSettingsMessage(
  message = "",
  isError = false,
) {
  const root =
    $("#staffSettingsMessage");

  if (!root) return;

  root.textContent =
    String(message ?? "");

  root.classList.toggle(
    "staff-settings-error",
    Boolean(message) && isError,
  );
}

function hideIssuedStaffKey() {
  const notice =
    $("#staffIssuedKeyNotice");

  const input =
    $("#staffIssuedKey");

  if (input) {
    input.value = "";
  }

  notice?.classList.add(
    "hidden",
  );
}

function showIssuedStaffKey(
  accessKey,
  staffCode,
) {
  const notice =
    $("#staffIssuedKeyNotice");

  const input =
    $("#staffIssuedKey");

  if (
    !notice
    || !input
    || !accessKey
  ) {
    return;
  }

  input.value =
    String(accessKey);

  notice.classList.remove(
    "hidden",
  );

  setStaffSettingsMessage(
    `ออก Access Key ใหม่สำหรับ ${staffCode} แล้ว — กรุณาบันทึก Key ก่อนปิด`,
  );
}

function staffAssignmentsFor(
  staffId,
) {
  return (
    state.staffSettings
      ?.assignments
    || []
  ).filter(
    (row) =>
      row.staff_id === staffId
      && row.enabled === true,
  );
}

function staffAssignmentRoleFor(
  staffId,
  lineGroupId,
) {
  const assignment =
    (
      state.staffSettings
        ?.assignments
      || []
    ).find(
      (row) =>
        row.staff_id === staffId
        && row.line_group_id
          === lineGroupId
        && row.enabled === true,
    );

  return (
    assignment
      ?.assignment_role
    || "REVIEWER"
  );
}

function renderStaffSettings() {
  const root =
    $("#staffAccountsList");

  if (!root) return;

  const staff =
    state.staffSettings?.staff
    || [];

  const lineGroups =
    state.staffSettings
      ?.line_groups
    || [];

  if (!staff.length) {
    root.innerHTML =
      `<div class="muted small-text">ยังไม่มี Staff</div>`;
    return;
  }

  root.innerHTML =
    staff.map((account) => {
      const assignments =
        staffAssignmentsFor(
          account.id,
        );

      const isAdmin =
        account.role === "ADMIN";

      const scopeText =
        isAdmin
          ? "ทุก LINE Group ที่เปิดใช้งาน"
          : `${assignments.length} กลุ่ม`;

      const assignmentHtml =
        isAdmin
          ? `
            <div class="muted small-text">
              Admin เห็นทุก LINE Group ที่เปิดใช้งาน
              จึงไม่ต้องกำหนด assignment รายกลุ่ม
            </div>
          `
          : lineGroups.length
            ? `
              <div class="staff-assignment-list">
                ${lineGroups.map((group) => {
                  const checked =
                    assignments.some(
                      (row) =>
                        row.line_group_id
                          === group.line_group_id,
                    );

                  const role =
                    staffAssignmentRoleFor(
                      account.id,
                      group.line_group_id,
                    );

                  return `
                    <label class="staff-assignment-row">
                      <input
                        type="checkbox"
                        class="staff-assignment-toggle"
                        data-staff-id="${escapeHtml(account.id)}"
                        data-line-group-id="${escapeHtml(group.line_group_id)}"
                        data-assignment-role="${escapeHtml(role)}"
                        ${checked ? "checked" : ""}
                      />
                      <span>
                        ${escapeHtml(
                          group.line_group_name
                          || group.line_group_id,
                        )}
                        <small>
                          ${escapeHtml(
                            group.summary_group_id
                            || "",
                          )}
                        </small>
                      </span>
                    </label>
                  `;
                }).join("")}
              </div>
            `
            : `
              <div class="muted small-text">
                ยังไม่มี LINE Group ที่เปิดใช้งาน
              </div>
            `;

      return `
        <article class="staff-account-card">
          <div class="staff-account-head">
            <div>
              <strong>
                ${escapeHtml(account.staff_code)}
                ·
                ${escapeHtml(account.display_name)}
              </strong>
              <small>
                ${escapeHtml(
                  staffSettingsRoleLabel(
                    account.role,
                  ),
                )}
                ·
                ${account.enabled ? "ใช้งาน" : "ปิดใช้งาน"}
                ·
                ${escapeHtml(scopeText)}
              </small>
            </div>

            <div class="staff-account-actions">
              <button
                type="button"
                class="button ghost small staff-reset-key"
                data-staff-id="${escapeHtml(account.id)}"
                data-staff-code="${escapeHtml(account.staff_code)}"
              >
                ออก Key ใหม่
              </button>

              <button
                type="button"
                class="button ghost small staff-toggle-enabled"
                data-staff-id="${escapeHtml(account.id)}"
                data-next-enabled="${account.enabled ? "false" : "true"}"
              >
                ${account.enabled ? "ปิดใช้งาน" : "เปิดใช้งาน"}
              </button>
            </div>
          </div>

          <details class="staff-assignment-details">
            <summary>
              LINE Group ที่รับผิดชอบ
            </summary>
            ${assignmentHtml}
          </details>
        </article>
      `;
    }).join("");
}

async function loadStaffSettingsOnly() {
  const payload =
    await api(
      "/api/staff-settings",
    );

  state.staffSettings =
    payload;

  renderStaffSettings();

  return payload;
}

async function staffSettingsPost(
  action,
  values,
) {
  return api(
    "/api/staff-settings",
    {
      method: "POST",
      body: JSON.stringify({
        action,
        values,
      }),
    },
  );
}

async function createStaffAccount(
  event,
) {
  event.preventDefault();

  const form =
    event.currentTarget;

  const data =
    new FormData(form);

  setStaffSettingsMessage(
    "กำลังเพิ่ม Staff…",
  );

  try {
    const payload =
      await staffSettingsPost(
        "CREATE",
        {
          staff_code:
            data.get(
              "staff_code",
            ),

          display_name:
            data.get(
              "display_name",
            ),

          role:
            data.get(
              "role",
            ),
        },
      );

    form.reset();

    await loadStaffSettingsOnly();

    showIssuedStaffKey(
      payload.access_key,
      payload.staff
        ?.staff_code
        || "Staff",
    );
  } catch (error) {
    setStaffSettingsMessage(
      error.message
      || "เพิ่ม Staff ไม่สำเร็จ",
      true,
    );
  }
}

async function handleStaffSettingsClick(
  event,
) {
  const resetButton =
    event.target.closest(
      ".staff-reset-key",
    );

  if (resetButton) {
    const staffId =
      resetButton.dataset.staffId;

    const staffCode =
      resetButton.dataset.staffCode
      || "Staff";

    if (
      !window.confirm(
        `ออก Access Key ใหม่ให้ ${staffCode} ?\nKey เดิมจะใช้ไม่ได้ทันที`,
      )
    ) {
      return;
    }

    resetButton.disabled =
      true;

    try {
      const payload =
        await staffSettingsPost(
          "RESET_KEY",
          {
            staff_id:
              staffId,
          },
        );

      await loadStaffSettingsOnly();

      showIssuedStaffKey(
        payload.access_key,
        payload.staff
          ?.staff_code
          || staffCode,
      );
    } catch (error) {
      setStaffSettingsMessage(
        error.message
        || "ออก Key ใหม่ไม่สำเร็จ",
        true,
      );
    } finally {
      resetButton.disabled =
        false;
    }

    return;
  }

  const toggleButton =
    event.target.closest(
      ".staff-toggle-enabled",
    );

  if (!toggleButton) {
    return;
  }

  const enabled =
    toggleButton
      .dataset
      .nextEnabled
      === "true";

  toggleButton.disabled =
    true;

  try {
    await staffSettingsPost(
      "SET_ENABLED",
      {
        staff_id:
          toggleButton
            .dataset
            .staffId,

        enabled,
      },
    );

    await loadStaffSettingsOnly();

    setStaffSettingsMessage(
      enabled
        ? "เปิดใช้งาน Staff แล้ว"
        : "ปิดใช้งาน Staff แล้ว",
    );
  } catch (error) {
    setStaffSettingsMessage(
      error.message
      || "เปลี่ยนสถานะ Staff ไม่สำเร็จ",
      true,
    );
  } finally {
    toggleButton.disabled =
      false;
  }
}

async function handleStaffAssignmentChange(
  event,
) {
  const checkbox =
    event.target.closest(
      ".staff-assignment-toggle",
    );

  if (!checkbox) {
    return;
  }

  checkbox.disabled =
    true;

  try {
    await staffSettingsPost(
      "SET_ASSIGNMENT",
      {
        staff_id:
          checkbox
            .dataset
            .staffId,

        line_group_id:
          checkbox
            .dataset
            .lineGroupId,

        assignment_role:
          checkbox
            .dataset
            .assignmentRole
          || "REVIEWER",

        enabled:
          checkbox.checked,
      },
    );

    await loadStaffSettingsOnly();

    setStaffSettingsMessage(
      "บันทึก LINE Group ที่รับผิดชอบแล้ว",
    );
  } catch (error) {
    checkbox.checked =
      !checkbox.checked;

    setStaffSettingsMessage(
      error.message
      || "บันทึก assignment ไม่สำเร็จ",
      true,
    );
  } finally {
    checkbox.disabled =
      false;
  }
}

async function copyIssuedStaffKey() {
  const input =
    $("#staffIssuedKey");

  const value =
    String(
      input?.value
      ?? "",
    );

  if (!value) return;

  try {
    await navigator
      .clipboard
      .writeText(value);

    setStaffSettingsMessage(
      "คัดลอก Access Key แล้ว",
    );
  } catch {
    input.focus();
    input.select();

    setStaffSettingsMessage(
      "เลือก Key แล้ว กรุณาคัดลอกด้วยตนเอง",
    );
  }
}

async function loadSettings() {
  $("#reloadSettingsButton").disabled = true;
  try {
    const [
      payload,
      staffPayload,
    ] = await Promise.all([
      api("/api/settings"),
      api("/api/staff-settings"),
    ]);
    state.settings = payload.settings;
    state.staffSettings = staffPayload;
    renderSettings();
    renderStaffSettings();
  } catch (error) {
    toast(`โหลด Settings ไม่สำเร็จ: ${error.message}`, true);
  } finally {
    $("#reloadSettingsButton").disabled = false;
  }
}

async function saveSetting(entity, values, form) {
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ entity, values }) });
    toast("บันทึกการตั้งค่าแล้ว");
    form.reset();

    const checkbox =
      form.querySelector(
        'input[type="checkbox"][name="enabled"]',
      );

    if (checkbox) {
      checkbox.checked =
        entity === "MIRROR_ROUTE"
          ? false
          : true;
    }

    if (
      entity === "MIRROR_ROUTE"
      && form.elements.id
    ) {
      form.elements.id.value = "";
    }

    await loadSettings();

    if (entity === "MIRROR_ROUTE") {
      resetMirrorRouteForm();
    }

    state.groupsLoaded = false;
    summaryGroupSelect.innerHTML = "";
    await loadDashboard();
  } catch (error) {
    toast(`บันทึกไม่สำเร็จ: ${error.message}`, true);
  }
}

function syncPointProfileFormSlots(form = $("#pointProfileForm")) {
  if (!form) return;
  const category = String(form.elements.category.value || "").toUpperCase();
  const input = form.elements.max_special_codes;
  if (category === "H") {
    input.value = 3;
    input.readOnly = true;
    input.title = "H ใช้ Point พิเศษ 3 รหัส";
  } else if (category === "L") {
    input.value = 2;
    input.readOnly = true;
    input.title = "L ใช้ Point พิเศษ 2 รหัส";
  } else {
    input.readOnly = false;
    input.title = "";
  }
}

function bindSettingForms() {
  $("#summaryGroupForm").addEventListener("submit", (event) => {
    event.preventDefault(); const f = event.currentTarget;
    saveSetting("SUMMARY_GROUP", { id: f.elements.id.value, name: f.elements.name.value, enabled: f.elements.enabled.checked }, f);
  });

  $("#lineGroupForm").addEventListener("submit", (event) => {
    event.preventDefault(); const f = event.currentTarget;
    saveSetting("LINE_GROUP", { line_group_id: f.elements.line_group_id.value, line_group_name: f.elements.line_group_name.value, summary_group_id: f.elements.summary_group_id.value, reduction_pct: Number(f.elements.reduction_pct.value || 0), enabled: f.elements.enabled.checked }, f);
  });

  $("#mirrorRouteForm").addEventListener(
    "submit",
    (event) => {
      event.preventDefault();

      const f =
        event.currentTarget;

      const source =
        f.elements.source_line_group_id.value;

      const destination =
        f.elements.destination_line_group_id.value;

      if (
        source
        && source === destination
      ) {
        toast(
          "ต้นทางและปลายทาง Mirror ต้องเป็นคนละ LINE Group",
          true,
        );

        return;
      }

      if (
        f.elements.enabled.checked
        && !state.settings?.mirror_transport_enabled
      ) {
        toast(
          "ยังเปิด route ไม่ได้: Mirror transport ทั้งระบบยังปิดอยู่",
          true,
        );

        return;
      }

      if (
        f.elements.enabled.checked
        && mirrorDestinationIsActiveOrderGroup(
          destination,
        )
      ) {
        toast(
          "เปิด Mirror ไม่ได้: ห้องปลายทางยังเป็นห้องรับออเดอร์ของระบบ",
          true,
        );

        return;
      }

      saveSetting(
        "MIRROR_ROUTE",
        {
          id:
            f.elements.id.value,

          source_line_group_id:
            source,

          destination_line_group_id:
            destination,

          max_batch_size:
            Number(
              f.elements.max_batch_size.value,
            ),

          flush_after_seconds:
            Number(
              f.elements.flush_after_seconds.value,
            ),

          enabled:
            f.elements.enabled.checked,
        },
        f,
      );
    },
  );

  $("#mirrorRouteResetButton").addEventListener(
    "click",
    resetMirrorRouteForm,
  );

  $("#pointProfileForm").elements.category.addEventListener("change", (event) => syncPointProfileFormSlots(event.currentTarget.form));
  syncPointProfileFormSlots();

  $("#pointProfileForm").addEventListener("submit", (event)=>{
    event.preventDefault();const f=event.currentTarget;
    saveSetting("POINT_PROFILE",{category:f.elements.category.value,special_multiplier:Number(f.elements.special_multiplier.value),max_special_codes:Number(f.elements.max_special_codes.value)},f);
  });

  $("#riskBudgetForm").addEventListener("submit", (event)=>{
    event.preventDefault();const f=event.currentTarget;
    saveSetting("RISK_BUDGET",{summary_group_id:f.elements.summary_group_id.value,risk_pool:f.elements.risk_pool.value,point_loss_tolerance:Number(f.elements.point_loss_tolerance.value)},f);
  });

  $("#warehouseLimitForm").addEventListener("submit", (event)=>{
    event.preventDefault();const f=event.currentTarget;
    saveSetting("WAREHOUSE_LIMIT",{destination:f.elements.destination.value,max_batch_quantity:Number(f.elements.max_batch_quantity.value),enabled:f.elements.enabled.checked},f);
  });

  $("#aliasForm").addEventListener("submit", (event) => {
    event.preventDefault(); const f = event.currentTarget;
    saveSetting("CATEGORY_ALIAS", { alias: f.elements.alias.value, canonical_category: f.elements.canonical_category.value, enabled: f.elements.enabled.checked }, f);
  });

  $("#reloadSettingsButton").addEventListener("click", loadSettings);

  $("#staffCreateForm")?.addEventListener(
    "submit",
    createStaffAccount,
  );

  $("#staffAccountsList")?.addEventListener(
    "click",
    handleStaffSettingsClick,
  );

  $("#staffAccountsList")?.addEventListener(
    "change",
    handleStaffAssignmentChange,
  );

  $("#copyStaffKeyButton")?.addEventListener(
    "click",
    copyIssuedStaffKey,
  );

  $("#dismissStaffKeyButton")?.addEventListener(
    "click",
    hideIssuedStaffKey,
  );
}


function todayBangkok() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function renderProfileStrip(target, profiles = []) {
  const root=$(target); if(!root)return;
  root.innerHTML=(profiles||[]).map((p)=>`<span class="profile-chip"><strong>${escapeHtml(p.category)} ×${formatNumber(p.special_multiplier)}</strong><small>${escapeHtml(p.category)==="F"?`สูงสุด ${formatNumber(p.max_special_codes)} รหัส`:escapeHtml(p.category)==="G"?`${formatNumber(p.max_special_codes)} รหัส`:`${formatNumber(p.max_special_codes)} รหัส`}</small></span>`).join("");
}

function promotionSummaryGroups(
  payload = state.settlement,
) {
  const sessionGroups =
    Array.isArray(payload?.summary_group_states)
    && payload.summary_group_states.length
      ? payload.summary_group_states
        .filter(
          (item) =>
            item?.has_enabled_mapping
            !== false,
        )
        .map(
          (item) => ({
            id: String(
              item.summary_group_id || "",
            ),
            name:
              groupName(
                String(
                  item.summary_group_id || "",
                ),
              ),
          }),
        )
      : [];

  const source =
    sessionGroups.length
      ? sessionGroups
      : (
          state.dashboard?.summary_groups
          || state.settings?.summary_groups
          || []
        );

  const seen = new Set();

  return source
    .map((item) => ({
      id: String(
        item.id
        || item.summary_group_id
        || "",
      ),
      name:
        item.name
        || groupName(
          String(
            item.id
            || item.summary_group_id
            || "",
          ),
        ),
    }))
    .filter((item) => {
      if (!item.id || seen.has(item.id)) {
        return false;
      }

      seen.add(item.id);
      return true;
    });
}


function promotionGroupOptions(
  groups,
  selected = "",
) {
  return [
    `<option value="">เลือกกลุ่มสรุป</option>`,
    ...groups.map(
      (item) =>
        `<option value="${escapeHtml(item.id)}" ${
          item.id === selected
            ? "selected"
            : ""
        }>${escapeHtml(
          item.name || item.id,
        )}</option>`,
    ),
  ].join("");
}


function syncPromotionDraftGroupSelect() {
  const select =
    $("#promotionDraftForm")
      ?.elements
      ?.summary_group_id;

  if (!select) return;

  const current = select.value;

  select.innerHTML =
    promotionGroupOptions(
      promotionSummaryGroups(),
      current,
    );
}


function renderPromotionDrafts() {
  const list = $("#promotionDraftList");

  renderProfileStrip(
    "#openingPointProfiles",
    state.settlement?.company_point_profiles
      || state.settlement?.point_profiles
      || [],
  );

  syncPromotionDraftGroupSelect();

  if (!state.promotionDrafts.length) {
    list.innerHTML =
      `<div class="muted">ไม่มี Promotion — ถ้ารหัสใดถูก Point พิเศษ จะใช้ตัวคูณเต็มของหมวด</div>`;
    return;
  }

  const profileMap =
    new Map(
      (
        state.settlement?.company_point_profiles
        || state.settlement?.point_profiles
        || []
      ).map(
        (p) => [
          p.category,
          Number(p.special_multiplier),
        ],
      ),
    );

  list.innerHTML =
    state.promotionDrafts
      .map((r, i) => {
        const effective =
          (profileMap.get(r.category) || 0)
          * Number(
            r.point_factor_pct || 0,
          )
          / 100;

        return `
          <div class="settings-row">
            <span>
              <strong>
                ${escapeHtml(
                  groupName(
                    r.summary_group_id,
                  ),
                )}
                · ${escapeHtml(r.category)}${escapeHtml(r.code)}
                · ${formatNumber(r.point_factor_pct)}% ของ Point
              </strong>
              <small>
                ถ้าได้ Point พิเศษ →
                ×${formatNumber(effective)}
              </small>
            </span>
            <span></span>
            <button
              class="button ghost small remove-promo"
              data-i="${i}"
              type="button"
            >
              ลบ
            </button>
          </div>
        `;
      })
      .join("");

  $$(".remove-promo").forEach(
    (button) =>
      button.addEventListener(
        "click",
        () => {
          state.promotionDrafts.splice(
            Number(button.dataset.i),
            1,
          );

          renderPromotionDrafts();
        },
      ),
  );
}


function promotionTargetLabel(
  item,
  eligibleLineGroups,
) {
  const scope =
    String(
      item?.target_scope || "ALL",
    ).toUpperCase();

  if (scope !== "SELECTED") {
    return "ทุก LINE Group";
  }

  const nameById =
    new Map(
      (eligibleLineGroups || []).map(
        (group) => [
          String(group.line_group_id || ""),
          String(
            group.line_group_name
            || group.line_group_id
            || "",
          ),
        ],
      ),
    );

  const ids =
    Array.isArray(item?.line_group_ids)
      ? item.line_group_ids
      : [];

  const labels =
    ids.map(
      (id) =>
        nameById.get(String(id))
        || String(id),
    );

  return labels.length
    ? `เฉพาะ ${labels.join(", ")}`
    : "เฉพาะ LINE Group";
}


function syncLivePromotionTargetVisibility(
  form,
) {
  if (!form) return;

  const selector =
    form.querySelector(
      "[data-promotion-line-groups]",
    );

  if (!selector) return;

  const scope =
    String(
      form.elements.target_scope?.value
      || "ALL",
    ).toUpperCase();

  selector.classList.toggle(
    "hidden",
    scope !== "SELECTED",
  );
}


function renderSettlementPromotionControls(
  payload,
) {
  const root =
    $("#settlementPromotionControls");

  if (!root) return;

  const session =
    payload?.session || null;

  const summaryGroupId =
    String(
      payload?.selected_summary_group
      || "",
    );

  const roundId =
    payload?.round_id || null;

  const roundNo =
    payload?.round_no ?? null;

  const roundStatus =
    payload?.round_status || null;

  const eligibleLineGroups =
    Array.isArray(
      payload?.eligible_line_groups,
    )
      ? [...payload.eligible_line_groups]
      : [];

  const promotions =
    Array.isArray(payload?.promotions)
      ? [...payload.promotions]
      : [];

  if (
    !session?.id
    || !summaryGroupId
  ) {
    root.innerHTML = "";
    root.classList.add("hidden");
    return;
  }

  root.classList.remove("hidden");

  if (!roundId) {
    root.innerHTML = `
      <div class="settlement-promotion-head">
        <div>
          <strong>Promotion Point</strong>
          <span>
            ${escapeHtml(
              groupName(summaryGroupId),
            )}
          </span>
        </div>
      </div>
      <div class="muted">
        กลุ่มนี้ยังไม่มีรอบปัจจุบัน
        จึงยังแก้ไข Promotion ไม่ได้
      </div>
    `;
    return;
  }

  promotions.sort(
    (a, b) =>
      String(a.category || "")
        .localeCompare(
          String(b.category || ""),
        )
      || String(a.code || "")
        .localeCompare(
          String(b.code || ""),
        ),
  );

  const lineGroupOptions =
    eligibleLineGroups
      .map(
        (group) => `
          <label class="promotion-line-group-option">
            <input
              type="checkbox"
              name="line_group_ids"
              value="${escapeHtml(
                group.line_group_id,
              )}"
            />
            <span>
              ${escapeHtml(
                group.line_group_name
                || group.line_group_id,
              )}
            </span>
          </label>
        `,
      )
      .join("");

  root.innerHTML = `
    <div class="settlement-promotion-head">
      <div>
        <strong>Promotion Point</strong>
        <span>
          ${escapeHtml(
            groupName(summaryGroupId),
          )}
          · รอบ ${formatNumber(roundNo)}
          · ${escapeHtml(roundStatus)}
        </span>
        <span>
          แก้ไขได้ทั้งรอบ OPEN และ CLOSED
          จนกว่าจะเปิดรอบถัดไป
        </span>
      </div>

      <small>
        ${formatNumber(promotions.length)} รายการ
      </small>
    </div>

    <form
      id="livePromotionForm"
      class="compact-form inline-form round-promotion-form"
    >
      <select name="category">
        <option>A</option>
        <option>B</option>
        <option>E</option>
        <option>F</option>
        <option>G</option>
        <option>H</option>
        <option>L</option>
      </select>

      <input
        name="code"
        placeholder="รหัส เช่น 01 / 125"
        required
      />

      <input
        name="point_factor_pct"
        type="number"
        min="0"
        max="100"
        step="0.1"
        placeholder="% Point เช่น 50"
        required
      />

      <div
        class="promotion-target-scope"
        role="group"
        aria-label="เป้าหมาย Promotion"
      >
        <span>เป้าหมาย</span>

        <label class="check">
          <input
            type="radio"
            name="target_scope"
            value="ALL"
            checked
          />
          ทุก LINE Group
        </label>

        <label class="check">
          <input
            type="radio"
            name="target_scope"
            value="SELECTED"
          />
          เลือกเฉพาะ LINE Group
        </label>
      </div>

      <div
        class="promotion-line-group-selector hidden"
        data-promotion-line-groups
      >
        ${
          lineGroupOptions
          || `<div class="muted">
                ไม่มี LINE Group ที่เปิดใช้งาน
              </div>`
        }
      </div>

      <button
        class="button primary small"
        type="submit"
      >
        บันทึก Promotion
      </button>
    </form>

    <div class="settings-list live-promotion-list">
      ${
        promotions.length
          ? promotions
              .map(
                (item) => {
                  const lineGroupIds =
                    Array.isArray(
                      item.line_group_ids,
                    )
                      ? item.line_group_ids
                      : [];

                  return `
                    <div class="settings-row">
                      <span>
                        <strong>
                          ${escapeHtml(item.category)}
                          ${escapeHtml(item.code)}
                          · ${formatNumber(
                            item.point_factor_pct,
                          )}% ของ Point
                        </strong>
                        <small>
                          ${escapeHtml(
                            promotionTargetLabel(
                              item,
                              eligibleLineGroups,
                            ),
                          )}
                        </small>
                      </span>

                      <button
                        type="button"
                        class="button ghost small edit-live-promotion"
                        data-summary-group-id="${escapeHtml(
                          summaryGroupId,
                        )}"
                        data-category="${escapeHtml(
                          item.category,
                        )}"
                        data-code="${escapeHtml(
                          item.code,
                        )}"
                        data-factor="${escapeHtml(
                          item.point_factor_pct,
                        )}"
                        data-target-scope="${escapeHtml(
                          item.target_scope
                          || "ALL",
                        )}"
                        data-line-group-ids="${escapeHtml(
                          JSON.stringify(
                            lineGroupIds,
                          ),
                        )}"
                      >
                        แก้ไข
                      </button>

                      <button
                        type="button"
                        class="button ghost small delete-live-promotion"
                        data-summary-group-id="${escapeHtml(
                          summaryGroupId,
                        )}"
                        data-category="${escapeHtml(
                          item.category,
                        )}"
                        data-code="${escapeHtml(
                          item.code,
                        )}"
                      >
                        ลบ
                      </button>
                    </div>
                  `;
                },
              )
              .join("")
          : `<div class="muted">
              ยังไม่มี Promotion ในรอบนี้
            </div>`
      }
    </div>
  `;

  const form =
    $("#livePromotionForm");

  form?.addEventListener(
    "submit",
    saveLivePromotion,
  );

  form
    ?.querySelectorAll(
      'input[name="target_scope"]',
    )
    .forEach(
      (input) =>
        input.addEventListener(
          "change",
          () =>
            syncLivePromotionTargetVisibility(
              form,
            ),
        ),
    );

  syncLivePromotionTargetVisibility(
    form,
  );

  $$(".edit-live-promotion")
    .forEach(
      (button) =>
        button.addEventListener(
          "click",
          () =>
            editLivePromotion(button),
        ),
    );

  $$(".delete-live-promotion")
    .forEach(
      (button) =>
        button.addEventListener(
          "click",
          () =>
            deleteLivePromotion(button),
        ),
    );
}


function editLivePromotion(button) {
  const form =
    $("#livePromotionForm");

  if (!form) return;

  const summaryGroupId =
    button.dataset.summaryGroupId || "";

  if (
    summaryGroupId
    !== state.specialPointSummaryGroupId
  ) {
    return toast(
      "Promotion นี้ไม่ตรงกับกลุ่มสรุปที่กำลังเปิด",
      true,
    );
  }

  form.elements.category.value =
    button.dataset.category || "A";

  form.elements.code.value =
    button.dataset.code || "";

  form.elements.point_factor_pct.value =
    button.dataset.factor || "";

  const scope =
    String(
      button.dataset.targetScope || "ALL",
    ).toUpperCase();

  form.elements.target_scope.value =
    scope === "SELECTED"
      ? "SELECTED"
      : "ALL";

  let selectedIds = [];

  try {
    const parsed =
      JSON.parse(
        button.dataset.lineGroupIds
        || "[]",
      );

    selectedIds =
      Array.isArray(parsed)
        ? parsed.map(String)
        : [];
  } catch {
    selectedIds = [];
  }

  const selectedSet =
    new Set(selectedIds);

  form
    .querySelectorAll(
      'input[name="line_group_ids"]',
    )
    .forEach(
      (input) => {
        input.checked =
          selectedSet.has(input.value);
      },
    );

  syncLivePromotionTargetVisibility(
    form,
  );

  form.elements.code.focus();
}


async function refreshAfterPromotionChange(
  settlementSessionId,
  summaryGroupId,
) {
  await loadSpecialPoints(
    settlementSessionId,
    summaryGroupId,
  );
}


async function saveLivePromotion(event) {
  event.preventDefault();

  const form =
    event.currentTarget;

  const settlementSessionId =
    state.specialPointSessionId;

  const summaryGroupId =
    state.specialPointSummaryGroupId;

  const roundId =
    state.specialPointRoundId;

  if (
    !settlementSessionId
    || !summaryGroupId
    || !roundId
  ) {
    return toast(
      "รอบนี้ยังไม่พร้อมแก้ Promotion",
      true,
    );
  }

  const category =
    String(
      form.elements.category.value
      || "",
    );

  const code =
    String(
      form.elements.code.value
      || "",
    ).trim();

  const factor =
    Number(
      form.elements.point_factor_pct.value,
    );

  const targetScope =
    String(
      form.elements.target_scope?.value
      || "ALL",
    ).toUpperCase();

  const expectedLength =
    categoryCodeLength(category);

  if (
    !new RegExp(
      `^\\d{${expectedLength}}$`,
    ).test(code)
  ) {
    return toast(
      `รหัส ${category} ต้องเป็น ${expectedLength} หลัก`,
      true,
    );
  }

  if (
    !Number.isFinite(factor)
    || factor < 0
    || factor > 100
  ) {
    return toast(
      "Promotion ต้องอยู่ระหว่าง 0–100%",
      true,
    );
  }

  if (
    !["ALL", "SELECTED"].includes(
      targetScope,
    )
  ) {
    return toast(
      "รูปแบบเป้าหมาย Promotion ไม่ถูกต้อง",
      true,
    );
  }

  const selectedLineGroupIds =
    [
      ...new Set(
        Array.from(
          form.querySelectorAll(
            'input[name="line_group_ids"]:checked',
          ),
        )
          .map(
            (input) =>
              String(
                input.value || "",
              ).trim(),
          )
          .filter(Boolean),
      ),
    ].sort();

  if (
    targetScope === "SELECTED"
    && !selectedLineGroupIds.length
  ) {
    return toast(
      "กรุณาเลือกอย่างน้อย 1 LINE Group",
      true,
    );
  }

  const lineGroupIds =
    targetScope === "SELECTED"
      ? selectedLineGroupIds
      : [];

  const submit =
    form.querySelector(
      'button[type="submit"]',
    );

  submit.disabled = true;

  try {
    await api(
      "/api/settlement",
      {
        method: "POST",
        body: JSON.stringify({
          action:
            "SET_ROUND_PROMOTION",
          settlement_session_id:
            settlementSessionId,
          summary_group_id:
            summaryGroupId,
          category,
          code,
          point_factor_pct:
            factor,
          target_scope:
            targetScope,
          line_group_ids:
            lineGroupIds,
        }),
      },
    );

    await refreshAfterPromotionChange(
      settlementSessionId,
      summaryGroupId,
    );

    toast(
      `บันทึก Promotion ${
        groupName(summaryGroupId)
      } ${category}${code} แล้ว`,
    );
  } catch (error) {
    toast(
      `บันทึก Promotion ไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    submit.disabled = false;
  }
}


async function deleteLivePromotion(
  button,
) {
  const settlementSessionId =
    state.specialPointSessionId;

  const summaryGroupId =
    state.specialPointSummaryGroupId;

  const roundId =
    state.specialPointRoundId;

  if (
    !settlementSessionId
    || !summaryGroupId
    || !roundId
  ) {
    return;
  }

  const itemSummaryGroupId =
    button.dataset.summaryGroupId || "";

  const category =
    button.dataset.category || "";

  const code =
    button.dataset.code || "";

  if (
    itemSummaryGroupId
    !== summaryGroupId
  ) {
    return toast(
      "Promotion นี้ไม่ตรงกับกลุ่มสรุปที่กำลังเปิด",
      true,
    );
  }

  if (
    !window.confirm(
      `ลบ Promotion ${
        groupName(summaryGroupId)
      } ${category}${code}?\n`
      + `ค่าของรหัสนี้จะกลับเป็น Point ปกติ 100%`,
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    await api(
      "/api/settlement",
      {
        method: "POST",
        body: JSON.stringify({
          action:
            "DELETE_ROUND_PROMOTION",
          settlement_session_id:
            settlementSessionId,
          summary_group_id:
            summaryGroupId,
          category,
          code,
        }),
      },
    );

    await refreshAfterPromotionChange(
      settlementSessionId,
      summaryGroupId,
    );

    toast(
      `ลบ Promotion ${
        groupName(summaryGroupId)
      } ${category}${code} แล้ว`,
    );
  } catch (error) {
    toast(
      `ลบ Promotion ไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    button.disabled = false;
  }
}


function formatBusinessDateThai(value) {
  const text =
    String(value || "").trim();

  const match =
    /^(\d{4})-(\d{2})-(\d{2})$/
      .exec(text);

  if (!match) {
    return text;
  }

  const date =
    new Date(
      Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
      ),
    );

  return new Intl.DateTimeFormat(
    "th-TH",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Bangkok",
    },
  ).format(date);
}


function renderSettlementGroupControls(payload) {
  const root = $("#settlementGroupControls");
  if (!root) return;

  const open = payload?.open_session;
  const groups = Array.isArray(
    payload?.summary_group_states,
  )
    ? payload.summary_group_states
    : [];

  if (!open) {
    root.innerHTML = "";
    root.classList.add("hidden");
    return;
  }

  root.classList.remove("hidden");

  if (!groups.length) {
    root.innerHTML = `
      <div class="settlement-group-controls-head">
        <div>
          <strong>การรับยอดรายกลุ่ม</strong>
          <span>ไม่พบกลุ่มสรุปในยอดนี้</span>
        </div>
      </div>
    `;
    return;
  }

  const acceptingCount =
    groups.filter(
      (item) =>
        item.accepting_orders !== false,
    ).length;

  root.innerHTML = `
    <div class="settlement-group-controls-head">
      <div>
        <strong>การรับยอดรายกลุ่ม</strong>
        <span>
          เปิดรับ ${formatNumber(acceptingCount)}
          / ${formatNumber(groups.length)} กลุ่ม
        </span>
      </div>
      <small>
        เปิด–ปิดรับยอดแยกอิสระในแต่ละกลุ่ม
      </small>
    </div>

    <div class="settlement-group-control-list">
      ${groups.map((item) => {
        const accepting =
          item.accepting_orders === true;

        const hasPreviousRound =
          item.has_previous_round === true;

        const hasEnabledMapping =
          item.has_enabled_mapping !== false;

        const mappedLineGroupCount =
          Number(
            item.mapped_line_group_count
            || 0,
          );

        const internalRoundNo =
          Number(item.round_no || 0);

        const dailyRoundNo =
          Number(
            item.daily_round_no
            || internalRoundNo
            || 0,
          );

        const businessDate =
          String(
            item.business_date || "",
          );

        const businessDateText =
          formatBusinessDateThai(
            businessDate,
          );

        const roundText =
          dailyRoundNo > 0
            ? `รอบ ${formatNumber(dailyRoundNo)}`
            : "ยังไม่ทราบรอบ";

        const identityText =
          businessDateText
            ? `${businessDateText} · ${roundText}`
            : roundText;

        const staleOpen =
          accepting
          && Boolean(businessDate)
          && businessDate !== todayBangkok();

        const id =
          String(
            item.summary_group_id || "",
          );

        const label =
          item.summary_group_name
          || groupName(id)
          || id;

        const stateText =
          accepting
            ? `เปิดรับยอด · ${identityText}`
            : hasPreviousRound
              ? `ปิดรับยอด · ${identityText}`
              : "ยังไม่เปิดรอบ";

        const mappingText =
          hasEnabledMapping
            ? (
                mappedLineGroupCount > 0
                  ? ` · LINE Group ${formatNumber(
                      mappedLineGroupCount,
                    )} กลุ่ม`
                  : ""
              )
            : " · ยังไม่มี LINE Group ที่เปิดใช้งาน";

        const staleText =
          staleOpen
            ? " · ⚠ เปิดรับยอดข้ามวัน"
            : "";

        const changedText =
          !accepting
          && hasPreviousRound
          && item.closed_at
            ? ` · ปิด ${formatBangkokTime(
                item.closed_at,
              )}`
            : "";

        return `
          <div class="settlement-group-control-row">
            <div class="settlement-group-control-name">
              <strong>${escapeHtml(label)}</strong>
              <small>${escapeHtml(id)}</small>
            </div>

            <span
              class="settlement-group-state ${
                accepting ? "open" : "closed"
              }"
            >
              ${escapeHtml(stateText)}${escapeHtml(mappingText)}${escapeHtml(staleText)}${escapeHtml(changedText)}
            </span>

            <button
              type="button"
              class="button ${
                accepting ? "ghost" : "primary"
              } small settlement-group-toggle"
              data-summary-group-id="${escapeHtml(id)}"
              data-accepting="${
                accepting ? "true" : "false"
              }"
              data-has-previous-round="${
                hasPreviousRound ? "true" : "false"
              }"
              ${
                !accepting
                && !hasEnabledMapping
                  ? `disabled
                     title="ต้องผูก LINE Group ที่เปิดใช้งานก่อน"`
                  : ""
              }
            >
              ${
                !accepting
                && !hasEnabledMapping
                  ? "รอผูก LINE Group"
                  : accepting
                    ? "ปิดรับยอด"
                    : hasPreviousRound
                      ? (
                          businessDate
                          && businessDate !== todayBangkok()
                            ? "เปิดรับยอดวันนี้"
                            : "เปิดรอบใหม่"
                        )
                      : "เปิดรอบแรก"
              }
            </button>
          </div>
        `;
      }).join("")}
    </div>
  `;

  $$(".settlement-group-toggle")
    .forEach(
      (button) =>
        button.addEventListener(
          "click",
          () =>
            changeSettlementSummaryGroup(
              button,
            ),
        ),
    );
}


async function changeSettlementSummaryGroup(
  button,
) {
  const open =
    state.settlement?.open_session;

  if (!open?.id) {
    return toast(
      "ยังไม่ได้เปิดยอด",
      true,
    );
  }

  const summaryGroupId =
    String(
      button.dataset.summaryGroupId
      || "",
    );

  if (!summaryGroupId) {
    return;
  }

  const currentlyAccepting =
    button.dataset.accepting === "true";

  const nextAccepting =
    !currentlyAccepting;

  const hasPreviousRound =
    button.dataset.hasPreviousRound === "true";

  const label =
    groupName(summaryGroupId)
    || summaryGroupId;

  const currentGroupState =
    (
      state.settlement?.summary_group_states
      || []
    ).find(
      (item) =>
        String(
          item?.summary_group_id
          || "",
        ) === summaryGroupId,
    )
    || null;

  if (
    !currentlyAccepting
    && currentGroupState?.has_enabled_mapping
      === false
  ) {
    toast(
      `ยังเปิดรับยอด ${label} ไม่ได้: `
      + `ยังไม่มี LINE Group ที่เปิดใช้งานผูกกับกลุ่มนี้`,
      true,
    );

    return;
  }

  if (
    currentlyAccepting
    && !window.confirm(
      `ปิดรับยอด ${label}?\n`
      + `ข้อความใหม่ของกลุ่มนี้จะไม่เข้ายอด `
      + `จนกว่าจะเปิดรับยอดอีกครั้ง`,
    )
  ) {
    return;
  }

    const previousGroupState =
    (
      state.settlement?.summary_group_states
      || []
    ).find(
      (item) =>
        String(item.summary_group_id || "")
        === summaryGroupId,
    )
    || null;

  const previousBusinessDate =
    String(
      previousGroupState?.business_date
      || "",
    );

  const todayBusinessDate =
    todayBangkok();

  const openingNewBusinessDate =
    !currentlyAccepting
    && hasPreviousRound
    && Boolean(previousBusinessDate)
    && previousBusinessDate !== todayBusinessDate;

  if (
    !currentlyAccepting
    && hasPreviousRound
  ) {
    const openingTitle =
      openingNewBusinessDate
        ? `เปิดรับยอดวันนี้ ${label}?`
        : `เปิดรอบใหม่ ${label}?`;

    const openingIdentity =
      openingNewBusinessDate
        ? `ระบบจะเริ่ม ${formatBusinessDateThai(
            todayBusinessDate,
          )} · รอบ 1
`
        : `ระบบจะเปิดรอบถัดไปของ ${formatBusinessDateThai(
            todayBusinessDate,
          )}
`;

    if (
      !window.confirm(
        openingTitle
        + `
`
        + openingIdentity
        + `ระบบจะเก็บสรุปรอบก่อนหน้า แล้วล้างข้อมูลปฏิบัติการ`
        + `ของกลุ่มนี้ก่อนเริ่มนับใหม่จาก 0
`
        + `กลุ่มอื่นจะไม่ถูกกระทบ`,
      )
    ) {
      return;
    }
  }

  if (
    !currentlyAccepting
    && !hasPreviousRound
    && !window.confirm(
      `เปิดรอบแรก ${label}?\n`
      + `ระบบจะเริ่มนับยอดของกลุ่มนี้จาก 0\n`
      + `กลุ่มอื่นจะยังไม่เปิดจนกว่าจะสั่งเปิดแยก`,
    )
  ) {
    return;
  }

  button.disabled = true;

  try {
    await api(
      "/api/settlement",
      {
        method: "POST",
        body: JSON.stringify({
          action:
            nextAccepting
              ? "OPEN_GROUP"
              : "CLOSE_GROUP",

          settlement_session_id:
            open.id,

          summary_group_id:
            summaryGroupId,
        }),
      },
    );

    await loadSettlement();

    toast(
      nextAccepting
        ? `เปิดรับยอด ${label} แล้ว`
        : `ปิดรับยอด ${label} แล้ว`,
    );
  } catch (error) {
    // After a 504/network timeout the OPEN RPC may already have committed.
    // Read the authoritative Round cursor before allowing a retry.
    if (nextAccepting && /504|timeout|gateway|network|fetch/i.test(String(error.message))) {
      try {
        const verified = await api(
          `/api/round-open-status?summary_group_id=${encodeURIComponent(summaryGroupId)}`,
        );
        if (
          verified.round_status === "OPEN"
          && verified.settlement_session_id === open.id
        ) {
          const row = (state.settlement?.summary_group_states || []).find(
            item => String(item.summary_group_id || "") === summaryGroupId,
          );
          if (row) {
            row.accepting_orders = true;
            row.round_status = "OPEN";
            row.round_id = verified.round_id;
            row.business_date = verified.business_date;
            row.daily_round_no = verified.daily_round_no;
            row.changed_at = verified.opened_at;
            row.closed_at = null;
            renderSettlementStatus(state.settlement);
          }
          toast(`เปิดรับยอด ${label} สำเร็จแล้ว (ตรวจยืนยันจากฐานข้อมูล)`);
          return;
        }
        toast(
          `ยังไม่ยืนยันการเปิดรับยอด ${label}: ${error.message} — ตรวจสถานะก่อนกด OPEN ซ้ำ`,
          true,
        );
        return;
      } catch (verificationError) {
        console.warn("OPEN status readback unavailable", verificationError);
        toast(
          `ยังไม่ทราบผลการเปิดรับยอด ${label}: ${error.message} — ห้ามกดซ้ำก่อนตรวจสถานะ`,
          true,
        );
        return;
      }
    }
    toast(
      `${
        nextAccepting
          ? "เปิด"
          : "ปิด"
      }รับยอดไม่สำเร็จ: ${
        error.message
      }`,
      true,
    );
  } finally {
    button.disabled = false;
  }
}



function settlementRoundBusinessDates(
  payload,
) {
  return [
    ...new Set(
      (
        payload?.summary_group_states
        || []
      )
        .map(
          item =>
            String(
              item?.business_date
              || "",
            ).trim(),
        )
        .filter(Boolean),
    ),
  ].sort();
}


function settlementSelectedRoundBusinessDate(
  payload,
) {
  const selected=
    String(
      summaryGroupSelect?.value
      || "ALL",
    );

  if (
    selected
    && selected !== "ALL"
  ) {
    const groupState=
      (
        payload?.summary_group_states
        || []
      ).find(
        item =>
          String(
            item?.summary_group_id
            || "",
          ) === selected
          && item?.business_date,
      );

    if (groupState?.business_date) {
      return String(
        groupState.business_date,
      );
    }
  }

  const dates=
    settlementRoundBusinessDates(
      payload,
    );

  return dates.length===1
    ? dates[0]
    : "";
}


function settlementRoundBusinessDateLabel(
  payload,
) {
  const dates=
    settlementRoundBusinessDates(
      payload,
    );

  if (dates.length===1) {
    return dates[0];
  }

  if (dates.length>1) {
    return `หลายวัน ${
      dates.join(" / ")
    }`;
  }

  return "ไม่ทราบวันที่";
}



// Restore operational group navigation independently of Dashboard Risk.
// The current Summary Group Round owns the business date, not the calendar.
function syncSettlementSummaryGroupOptions(payload) {
  if (!payload?.open_session || !Array.isArray(payload.summary_group_states)) return;
  const seen = new Set();
  const groups = payload.summary_group_states
    .filter(group => {
      const id = String(group?.summary_group_id || "").trim();
      if (!id || seen.has(id)) return false;
      if (group.summary_group_enabled === false && !group.has_previous_round) return false;
      seen.add(id);
      return true;
    })
    .map(group => ({
      id: String(group.summary_group_id).trim(),
      name: String(group.summary_group_name || group.summary_group_id),
    }));
  if (!groups.length) return;
  const previous = summaryGroupSelect.value;
  const current = Array.from(summaryGroupSelect.options, option => [option.value, option.textContent]);
  const needsUpdate = current.length !== groups.length || groups.some((group, i) =>
    current[i]?.[0] !== group.id || current[i]?.[1] !== group.name);
  if (needsUpdate) {
    const options = groups.map(group => {
      const option = document.createElement("option");
      option.value = group.id;
      option.textContent = group.name;
      return option;
    });
    summaryGroupSelect.replaceChildren(...options);
  }
  summaryGroupSelect.value = groups.some(group => group.id === previous)
    ? previous : groups[0].id;
  state.groupsLoaded = true;
}

// Date picker navigates only to a known latest Round date; it cannot assign
// an arbitrary date to active order totals or mutate any Round identity.
function selectSummaryGroupForReferenceDate(date) {
  const requested = String(date || "").trim();
  if (!requested) return false;
  const available = new Set(Array.from(summaryGroupSelect.options, option => option.value));
  const matching = (state.settlement?.summary_group_states || [])
    .filter(group => String(group?.business_date || "") === requested &&
      available.has(String(group.summary_group_id || "")));
  if (!matching.length) return false;
  if (!matching.some(group => group.summary_group_id === summaryGroupSelect.value)) {
    summaryGroupSelect.value = matching[0].summary_group_id;
  }
  return true;
}

function renderSettlementStatus(payload) {
  state.settlement=payload;
  renderSettlementGroupControls(payload);
  const open=payload.open_session;
  const roundBusinessDates=
    settlementRoundBusinessDates(
      payload,
    );
  const selectedRoundBusinessDate=
    settlementSelectedRoundBusinessDate(
      payload,
    );
  $("#prepareOpenButton").classList.toggle("hidden",Boolean(open));
  if(open){
    businessDateInput.value=
      selectedRoundBusinessDate
      || (
        roundBusinessDates.length===1
          ? roundBusinessDates[0]
          : ""
      );
    businessDateInput.disabled=false;
    businessDateInput.title="เลือกเฉพาะวันที่ของรอบล่าสุด ระบบจะเปลี่ยนกลุ่มสรุปให้ตรงกับวันที่";
    $("#settlementStatus").textContent="พร้อมรับยอดรายกลุ่ม";
    const roundDateMeta=
      roundBusinessDates.length
        ? ` · วันที่อ้างอิง ${
            roundBusinessDates.length===1
              ? roundBusinessDates[0]
              : `หลายวัน ${
                  roundBusinessDates.join(
                    " / ",
                  )
                }`
          }`
        : "";

    $("#settlementMeta").textContent=
      `เปิด–ปิดรับยอดจากแต่ละกลุ่มด้านล่าง · ${
        payload.actual_point_status
          ?.actual_codes_ready
          ? "Point ครบ"
          : "Point ยังไม่ครบ"
      }${roundDateMeta}`;
    $("#openSettlementEditor").classList.add("hidden");
  }else{
    businessDateInput.disabled=false;if(!businessDateInput.value)businessDateInput.value=todayBangkok();
    $("#settlementStatus").textContent="ยังไม่ได้เปิดยอด";
    $("#settlementMeta").textContent="กำหนด Promotion (% ของ Point พิเศษ) ก่อนเปิดยอด แล้วระบบเริ่มนับใหม่จาก 0 แม้เป็นวันที่เดิม";
  }
}

async function loadSettlement() {
  if (state.authMode === "STAFF") {
    const payload =
      await api(
        "/api/staff-report-sessions",
      );

    const select =
      $("#reportSessionSelect");

    const previousSessionId =
      select.value;

    const sessions = [
      payload.open_session,
      ...(payload.closed_sessions || []),
    ].filter(Boolean);
    sessions.splice(1);

    select.innerHTML =
      sessions
        .map(
          (session) => `
            <option value="${escapeHtml(session.id)}">
              ${
                session.status === "OPEN"
                  ? "ยอดปัจจุบัน"
                  : `ปิด ${formatBangkokTime(session.closed_at)} · ${escapeHtml(session.business_date)}`
              }
            </option>
          `,
        )
        .join("")
      || `<option value="">ยังไม่มีรายงาน</option>`;

    const reportSessionId =
      previousSessionId
      && sessions.some(
        (session) =>
          session.id ===
          previousSessionId,
      )
        ? previousSessionId
        : payload.open_session?.id
          || payload.closed_sessions?.[0]?.id
          || "";

    if (reportSessionId) {
      select.value =
        reportSessionId;
    }

    const lineSelect =
      $("#reportLineGroupSelect");
    const previousLineGroupId = lineSelect.value;

    lineSelect.innerHTML =
      `<option value="ALL">ทุก LINE Group</option>`
      + (
        payload.line_groups
        || []
      )
        .map(
          (group) =>
            `<option value="${escapeHtml(group.line_group_id)}">${escapeHtml(group.line_group_name)}</option>`,
        )
        .join("");
    lineSelect.value = [...lineSelect.options].some(
      (option) => option.value === previousLineGroupId,
    ) ? previousLineGroupId : "ALL";

    return payload;
  }

  const payload=await api("/api/settlement");
  syncSettlementSummaryGroupOptions(payload);
  renderSettlementStatus(payload);
  const select=$("#reportSessionSelect");const previousSessionId=select.value;const sessions=[payload.open_session,...(payload.closed_sessions||[])].filter(Boolean);sessions.splice(1);
  const currentOpenRoundDateLabel=
    settlementRoundBusinessDateLabel(
      payload,
    );

  select.innerHTML=
    sessions
      .map(
        s=>{
          const isCurrentOpen=
            s.status==="OPEN"
            && s.id===
              payload.open_session?.id;

          const dateLabel=
            isCurrentOpen
              ? currentOpenRoundDateLabel
              : String(
                  s.business_date
                  || "",
                );

          return `<option value="${escapeHtml(s.id)}">${
            s.status==="OPEN"
              ? "ยอดปัจจุบัน"
              : "ปิด "
                + formatBangkokTime(
                  s.closed_at,
                )
          } · ${escapeHtml(dateLabel)}</option>`;
        },
      )
      .join("")
    || `<option value="">ยังไม่มีรายงาน</option>`;

  const reportSessionId=
    previousSessionId && sessions.some(s=>s.id===previousSessionId)
      ? previousSessionId
      : payload.open_session?.id || payload.closed_sessions?.[0]?.id || "";

  if(reportSessionId)select.value=reportSessionId;
  renderProfileStrip("#openingPointProfiles",payload.company_point_profiles||payload.point_profiles||[]);
  return payload;
}

function focusCurrentSettlement() {
  const panel = $("#settlementPanel");
  if (!panel) return;
  panel.classList.remove("settlement-attention");
  // Force a reflow so repeated conflict recovery replays the highlight.
  void panel.offsetWidth;
  panel.classList.add("settlement-attention");
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  setTimeout(() => panel.classList.remove("settlement-attention"), 1800);
}

async function recoverAlreadyOpenSettlement(error = null) {
  try {
    await loadSettlement();
    await loadDashboard();
  } catch (reloadError) {
    console.warn("failed to refresh current settlement after open conflict", reloadError);
  }
  const open = state.settlement?.open_session || error?.payload?.current_open_session || null;
  const dateText = open?.business_date ? ` (${open.business_date})` : "";
  toast(`มียอดเปิดอยู่${dateText}`, true);
  focusCurrentSettlement();
}

async function openSettlement() {
  if (state.settlement?.open_session) {
    await recoverAlreadyOpenSettlement();
    return;
  }
  const date=businessDateInput.value||todayBangkok();
  if(!window.confirm(`เปิดยอดใหม่วันที่ ${date}?\nยอดทั้งหมดจะเริ่มนับใหม่จาก 0`))return;
  $("#openSettlementButton").disabled=true;
  try{
    await api("/api/settlement",{
      method:"POST",
      body:JSON.stringify({
        action:"OPEN",
        business_date:date,
        promotions:state.promotionDrafts
      })
    });

    state.promotionDrafts=[];
    renderPromotionDrafts();
    toast("เปิดยอดแล้ว");

    await loadSettlement();

    // A newly opened settlement becomes the current operational context.
    // Keep Dashboard and Report on the same session immediately after OPEN.
    const openSession=state.settlement?.open_session;
    const reportSelect=$("#reportSessionSelect");

    if(openSession && reportSelect){
      reportSelect.value=openSession.id;
    }

    await loadDashboard();

    if(openSession){
      await loadReport({silent:true});
    }
  }
  catch(error){if(error.message==="SETTLEMENT_ALREADY_OPEN")await recoverAlreadyOpenSettlement(error);else toast(`เปิดยอดไม่สำเร็จ: ${error.payload?.user_message||error.message}`,true);}finally{$("#openSettlementButton").disabled=false;}
}

async function closeSettlement() {
  const open=state.settlement?.open_session;if(!open)return;
  const reviewCount=Number(state.dashboard?.metrics?.review_open||0);
  const reviewNote=reviewCount>0
    ? `\nมีรายการรอตรวจ ${formatNumber(reviewCount)} รายการ — ระบบจะบันทึกเป็น DEFERRED และไม่รวมในยอดที่ปิด`
    : "";

  const acceptingGroupCount=
    (state.settlement?.summary_group_states||[])
      .filter(
        (item)=>
          item.accepting_orders!==false
      )
      .length;

  const groupNote=acceptingGroupCount>0
    ? `\nยังมี ${formatNumber(acceptingGroupCount)} กลุ่มเปิดรับยอด — การปิดยอดทั้งหมดจะจบรอบนี้ทันที`
    : "";

  if(!window.confirm(`ปิดยอดทั้งหมดของรอบนี้?${groupNote}${reviewNote}\nหลังปิดยังระบุ Point ได้`))return;
  $("#closeSettlementButton").disabled=true;
  try{
    await api("/api/settlement",{method:"POST",body:JSON.stringify({action:"CLOSE",settlement_session_id:open.id})});
    toast("ปิดยอดแล้ว");
    state.specialPointSessionId=null;
    await loadSettlement();
    await loadDashboard();
    if($("#reportSessionSelect").value) await loadReport();
  }
  catch(error){toast(`ปิดยอดไม่สำเร็จ: ${error.message}`,true);}finally{$("#closeSettlementButton").disabled=false;}
}

function pointProfileMap() { return new Map((state.specialPointProfiles||[]).map(p=>[p.category,p])); }
function promotionMap() { return new Map((state.specialPointPromotions||[]).map(p=>[`${p.category}|${p.code}`,Number(p.point_factor_pct)])); }

function pointDraftReady() {
  const counts=new Map();for(const r of state.specialPointRules)counts.set(r.category,(counts.get(r.category)||0)+1);
  const activeMap=state.specialPointStatus?.category_counts||{};
  for(const p of state.specialPointProfiles||[]){
    if(activeMap[p.category]?.active===false)continue;
    const count=counts.get(p.category)||0;
    if(["A","B","E"].includes(p.category) && count!==1)return false;
    if(["G","H","L"].includes(p.category) && count!==Number(p.max_special_codes||0))return false;
    if(p.category==="F" && count>Number(p.max_special_codes||0))return false;
  }
  return Boolean((state.specialPointProfiles||[]).length);
}

function renderSpecialPoints() {
  renderProfileStrip("#specialPointProfiles",state.specialPointProfiles);
  const profileMap=pointProfileMap();const promo=promotionMap();
  const counts=new Map();for(const r of state.specialPointRules)counts.set(r.category,(counts.get(r.category)||0)+1);
  const requirements=(state.specialPointProfiles||[]).filter(p=>state.specialPointStatus?.category_counts?.[p.category]?.active!==false).map(p=>`${p.category} ${formatNumber(counts.get(p.category)||0)}/${formatNumber(p.max_special_codes)}`).join(" · ");
  const ready=pointDraftReady();
  $("#specialPointStatus").innerHTML=`<div class="point-status-line ${ready?"ready":"pending"}"><strong>${ready?"Point ครบ":"รอ Point"}</strong><span>${escapeHtml(requirements)}</span></div>`;
  const list=$("#specialPointRules");
  if(!state.specialPointRules.length){list.innerHTML=`<div class="muted">ยังไม่ได้ระบุ Point</div>`;return;}
  list.innerHTML=state.specialPointRules.map((r,i)=>{const p=profileMap.get(r.category);const factor=promo.get(`${r.category}|${r.code}`)??100;const effective=Number(p?.special_multiplier||0)*factor/100;return `<div class="settings-row"><span><strong>★ ${escapeHtml(r.category)}${escapeHtml(r.code)}</strong><small>×${formatNumber(effective)}${factor<100?` · Promotion ${formatNumber(factor)}%`:""}</small></span><span></span><button class="button ghost small remove-point" data-i="${i}">ลบ</button></div>`;}).join("");
  $$(".remove-point").forEach(b=>b.addEventListener("click",()=>{state.specialPointRules.splice(Number(b.dataset.i),1);renderSpecialPoints();}));
}

async function loadSpecialPoints(
  sessionId = null,
  summaryGroupId = null,
) {
  const targetId=
    sessionId
    || state.settlement?.open_session?.id
    || $("#reportSessionSelect")?.value
    || state.specialPointSessionId
    || "";

  const requestedSummaryGroup=
    summaryGroupId
    || summaryGroupSelect.value
    || "ALL";

  const params=new URLSearchParams();

  if(targetId){
    params.set(
      "session_id",
      targetId,
    );
  }

  params.set(
    "group",
    requestedSummaryGroup,
  );

  const query=
    params.toString()
      ? `?${params.toString()}`
      : "";

  const payload=
    await api(
      `/api/special-points${query}`,
    );

  state.specialPointSession=
    payload.session||null;

  state.specialPointSessionId=
    payload.session?.id||null;

  state.specialPointSummaryGroupId=
    payload.selected_summary_group||null;

  state.specialPointStatus=
    payload.status||null;

  state.specialPointProfiles=
    payload.profiles||[];

  state.specialPointPromotions=
    payload.promotions||[];

  state.specialPointEligibleLineGroups=
    payload.eligible_line_groups||[];

  state.specialPointRoundId=
    payload.round_id||null;

  state.specialPointRoundNo=
    payload.round_no??null;

  state.specialPointBusinessDate=
    payload.business_date||null;

  state.specialPointDailyRoundNo=
    payload.daily_round_no??null;

  state.specialPointRoundStatus=
    payload.round_status||null;

  state.specialPointRules=
    (payload.codes||[]).map(
      r=>({
        category:r.category,
        code:r.code,
      }),
    );

  renderSpecialPoints();
  renderSettlementPromotionControls(
    payload,
  );

  const enabled=
    Boolean(
      payload.session
      && payload.selected_summary_group,
    );

  $("#specialPointForm")
    .querySelectorAll(
      "input,select,button",
    )
    .forEach(
      el=>{
        el.disabled=!enabled;
      },
    );

  $("#saveSpecialPointsButton")
    .disabled=!enabled;

  const context=
    $("#specialPointContext");

  const pointRoundContext=
    payload.round_id
      ? reportRoundIdentityLabel({
          business_date:
            payload.business_date,
          daily_round_no:
            payload.daily_round_no,
          round_status:
            payload.round_status,
        })
      : "ข้อมูลเดิม · ยังไม่มี Round";

  if(context){
    if(!payload.session){
      context.textContent=
        "ยังไม่มีชุดยอด";
    }else if(
      !payload.selected_summary_group
    ){
      context.textContent=
        "เลือกกลุ่มสรุปจากตัวกรองด้านบน";
    }else{
      context.textContent=
        `${pointRoundContext} · ${groupName(payload.selected_summary_group)}`;
    }
  }
}

async function saveSpecialPoints() {
  const sessionId=
    state.specialPointSessionId;

  const summaryGroupId=
    state.specialPointSummaryGroupId;

  const editingStatus=
    state.specialPointRoundStatus;

  if(!sessionId){
    return toast(
      "ยังไม่มีชุดยอด",
      true,
    );
  }

  if(!summaryGroupId){
    return toast(
      "กรุณาเลือกกลุ่มสรุป",
      true,
    );
  }

  try{
    await api(
      "/api/special-points",
      {
        method:"POST",
        body:JSON.stringify({
          settlement_session_id:
            sessionId,
          summary_group_id:
            summaryGroupId,
          codes:
            state.specialPointRules,
        }),
      },
    );

    toast(
      `บันทึก Point ${groupName(summaryGroupId)} แล้ว`,
    );

    await loadSpecialPoints(
      sessionId,
      summaryGroupId,
    );

    await loadSettlement();

    if(editingStatus==="OPEN"){
      await loadDashboard();
    }

    await loadReport();
  }catch(error){
    toast(
      `บันทึก Point ไม่สำเร็จ: ${error.message}`,
      true,
    );
  }
}

function editReportPoints(
  sessionId,
  summaryGroupId,
) {
  if(!sessionId)return;

  if(
    summaryGroupId
    && [...summaryGroupSelect.options]
      .some(
        option=>
          option.value===summaryGroupId,
      )
  ){
    summaryGroupSelect.value=
      summaryGroupId;
  }

  state.specialPointSessionId=
    sessionId;

  state.specialPointSummaryGroupId=
    summaryGroupId||null;

  activateTab(
    "points",
    {
      pointSessionId:
        sessionId,
      pointSummaryGroupId:
        summaryGroupId||null,
    },
  );
}

/* Report -> Review Message Bridge v1 */


/* Report -> Review -> Report continuity v1 */
let reportReturnContext = null;

function captureReportReturnContext(messageRecordId) {
  if (state.authMode !== "STAFF") return;

  const lineGroupId =
    $("#reportLineGroupSelect")?.value || "";

  if (
    !messageRecordId
    || !state.reportPayload?.session
    || !lineGroupId
    || lineGroupId === "ALL"
  ) {
    return;
  }

  reportReturnContext = {
    payload: state.reportPayload,
    messageRecordId: String(messageRecordId),
    lineGroupId,
    summaryGroupId:
      summaryGroupSelect.value || "ALL",
    sessionId:
      $("#reportSessionSelect")?.value
      || state.reportPayload.session.id
      || "",
    scrollY: window.scrollY || 0,
  };
}

function restoreReportReturnContext() {
  const context = reportReturnContext;

  if (!context) return false;

  reportReturnContext = null;

  const lineSelect =
    $("#reportLineGroupSelect");

  if (
    lineSelect
    && [...lineSelect.options].some(
      option =>
        option.value === context.lineGroupId,
    )
  ) {
    lineSelect.value = context.lineGroupId;
  }

  if (
    [...(summaryGroupSelect?.options || [])].some(
      option =>
        option.value === context.summaryGroupId,
    )
  ) {
    summaryGroupSelect.value =
      context.summaryGroupId;
  }

  const sessionSelect =
    $("#reportSessionSelect");

  if (
    sessionSelect
    && context.sessionId
    && [...sessionSelect.options].some(
      option =>
        option.value === context.sessionId,
    )
  ) {
    sessionSelect.value = context.sessionId;
  }

  const restorePosition = () => {
    const button =
      [...document.querySelectorAll(
        ".report-review-message[data-message-record-id]",
      )].find(
        el =>
          el.dataset.messageRecordId
          === context.messageRecordId,
      );

    const row =
      button?.closest("tr");

    if (row) {
      row.scrollIntoView({
        block: "center",
        behavior: "auto",
      });
    } else {
      window.scrollTo(
        0,
        Number(context.scrollY || 0),
      );
    }
  };

  /* Paint the cached Report immediately. */
  renderReport(context.payload);

  /*
   * Cached return must retain the same Staff
   * read-only boundary as normal loadReport().
   */
  if (state.authMode === "STAFF") {
    $$(".edit-report-points")
      .forEach(
        button => button.remove(),
      );
  }

  restorePosition();

  /* Reconcile only after the operator can continue working. */
  loadReport({
    silent: true,
  }).then(() => {
    if (!state.reportPayload) {
      state.reportPayload =
        context.payload;
    }

    restorePosition();
  });

  return true;
}

async function openCodeAuditReviewTarget() {
  const key = "locCodeAuditReviewTargetV1";
  const raw = sessionStorage.getItem(key);
  if (!raw) return;
  sessionStorage.removeItem(key); // one-shot; no replay
  let target;
  try { target = JSON.parse(raw); } catch { return; }
  const valid = target
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(target.message_record_id || ""))
    && /^[A-Z0-9_-]{1,64}$/.test(String(target.summary_group_id || ""))
    && typeof target.line_group_id === "string"
    && target.line_group_id.length > 0
    && Number.isSafeInteger(target.created_at)
    && target.created_at <= Date.now()
    && Date.now() - target.created_at <= 5 * 60 * 1000;
  if (!valid || state.authMode !== "STAFF" ||
      !["ADMIN", "SUPERVISOR", "STAFF"].includes(String(state.actor?.role || "").toUpperCase())) return;

  // Classification-only login deliberately returns no LINE groups.
  // Resolve fresh, server-authorized personal Staff scope for this one-shot
  // handoff rather than interpreting classification metadata as an ACL.
  let permittedLines;
  try {
    const response = await fetch("/api/staff-me", {
      method: "GET",
      headers: { "x-staff-key": state.accessKey },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("STAFF_SCOPE_UNAVAILABLE");
    const payload = await response.json();
    if (payload?.ok !== true ||
        payload.actor?.kind !== "STAFF" ||
        !state.actor?.staff_id ||
        payload.actor.staff_id !== state.actor.staff_id ||
        !["ADMIN", "SUPERVISOR", "STAFF"].includes(String(payload.actor.role || "").toUpperCase()) ||
        !Array.isArray(payload.line_groups)) {
      throw new Error("STAFF_SCOPE_INVALID");
    }
    permittedLines = payload.line_groups;
  } catch {
    toast("ตรวจสิทธิ์ LINE Group ล่าสุดไม่สำเร็จ", true);
    return;
  }

  if (!permittedLines.some(group =>
      String(group?.line_group_id || "") === target.line_group_id &&
      String(group?.summary_group_id || "") === target.summary_group_id)) {
    toast("ไม่สามารถเปิดรายการนี้ได้: ไม่มีสิทธิ์เข้าถึง LINE Group", true);
    return;
  }

  // Populate only the existing Staff Report selector, using verified scope.
  // The existing exact-message API still independently enforces the current
  // OPEN settlement and matching LINE Group before permitting any Review.
  configureStaffReportScope(permittedLines);
  const select = $("#reportLineGroupSelect");
  if (!select || ![...select.options].some(option => option.value === target.line_group_id)) {
    toast("ไม่สามารถเปิดรายการนี้ได้: ไม่มีสิทธิ์เข้าถึง LINE Group", true);
    return;
  }
  select.value = target.line_group_id;
  // Load exactly the authorized LINE Group in the current settlement.
  await loadReport();
  if (!state.reportPayload) {
    toast("ไม่พบรอบปัจจุบันสำหรับรายการที่จะตรวจ", true);
    return;
  }
  await openReportMessageInReview(target.message_record_id, target.summary_group_id);
}

async function openReportMessageInReview(
  messageRecordId,
  summaryGroupId = null,
) {
  const targetId =
    String(messageRecordId ?? "").trim();

  if (!targetId) {
    toast(
      "ไม่พบรายการต้นทางของออเดอร์นี้",
      true,
    );
    return;
  }

  const targetSummaryGroup =
    String(summaryGroupId ?? "").trim();

  if (
    targetSummaryGroup
    && [...summaryGroupSelect.options]
      .some(
        (option) =>
          option.value === targetSummaryGroup,
      )
  ) {
    summaryGroupSelect.value =
      targetSummaryGroup;
  }

  /* Report historical-session mutation guard v1
   *
   * The existing Review/Human Truth APIs intentionally resolve
   * the current OPEN settlement server-side.
   *
   * Do not navigate a historical settlement into that mutation
   * workflow. A CLOSED latest Summary Group Round inside the
   * current OPEN settlement remains eligible according to the
   * existing server/DB guards.
   */
  const reportSessionId =
    String(
      (
        state.authMode === "STAFF"
          ? state.reportPayload?.session?.id
          : (
              $("#reportSessionSelect")?.value
              || state.settlement?.open_session?.id
            )
      ) || "",
    ).trim();

  const currentOpenSessionId =
    String(
      (
        state.authMode === "STAFF"
          ? (
              state.reportPayload?.session?.status === "OPEN"
                ? state.reportPayload?.session?.id
                : ""
            )
          : state.settlement?.open_session?.id
      ) || "",
    ).trim();

  if (
    !currentOpenSessionId
    || !reportSessionId
    || reportSessionId
      !== currentOpenSessionId
  ) {
    toast(
      "รายการนี้เป็นรายงานย้อนหลัง จึงไม่เปิดเข้าสู่การตรวจ/แก้ไขของรอบปัจจุบัน",
      true,
    );
    return;
  }

  captureReportReturnContext(
    targetId,
  );

  /*
   * activateTab("review") starts loadReviews without await.
   * Direct navigation must wait for authoritative Workbench data.
   */
  selectTabUi("review");

  try {
    await loadReviews();

    const workbench =
      $("#staffVerificationWorkbench");

    if (!workbench) {
      throw new Error(
        "REVIEW_WORKBENCH_NOT_AVAILABLE",
      );
    }

    /*
     * Report direct lookup v3
     *
     * Report already carries the exact message UUID. Do not walk
     * RECENT/HIGH_TOTAL pagination through the full Workbench read
     * model merely to locate that UUID.
     *
     * First reuse an already materialized Timeline row. If absent,
     * request one bounded, current-scope message from the dedicated
     * read-only endpoint, merge it into the existing Workbench union,
     * render once, then select + scroll.
     */
    const findTargetTimelineRow = () =>
      Array.from(
        workbench.querySelectorAll(
          ".verification-timeline-item[data-message-record-id]",
        ),
      ).find(
        (row) =>
          String(
            row.dataset.messageRecordId
              ?? "",
          ) === targetId,
      )
      ?? null;

    workbench
      ._verificationTimelineFilters
      ?.clear();

    staffVerificationRenderTimeline(
      workbench,
    );

    let targetRow =
      findTargetTimelineRow();

    if (!targetRow) {
      const exactQuery =
        new URLSearchParams();

      exactQuery.set(
        "message_record_id",
        targetId,
      );

      if (targetSummaryGroup) {
        exactQuery.set(
          "group",
          targetSummaryGroup,
        );
      }

      const exactPayload =
        await api(
          `/api/staff-verification-message?${exactQuery.toString()}`,
        );

      const exactItem =
        exactPayload?.item
        ?? null;

      if (
        String(
          exactItem?.message_record_id
          ?? "",
        ) !== targetId
      ) {
        toast(
          "ไม่พบรายการนี้ในรอบตรวจปัจจุบัน",
          true,
        );
        return;
      }

      staffVerificationMergeTimelineItems(
        workbench,
        [
          exactItem,
        ],
        "RECENT",
      );

      workbench
        ._verificationTimelineFilters
        ?.clear();

      staffVerificationRenderTimeline(
        workbench,
      );

      targetRow =
        findTargetTimelineRow();
    }

    if (!targetRow) {
      toast(
        "ไม่พบรายการนี้ในรอบตรวจปัจจุบัน",
        true,
      );
      return;
    }

    selectStaffVerificationWorkbenchItem(
      workbench,
      targetId,
      {
        scroll: false,
      },
    );

    /*
     * Selection can alter Timeline DOM state. Resolve the row again
     * while retaining the materialized target as a fallback.
     */
    targetRow =
      findTargetTimelineRow()
      ?? targetRow;

    targetRow.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });

  } catch (error) {
    console.error(
      "Report -> Review message bridge failed",
      error,
    );

    toast(
      "เปิดรายการตรวจไม่สำเร็จ",
      true,
    );
  }
}


function bindReportReviewMessageBridge() {
  const root =
    $("#reportContent");

  if (
    !root
    || root.dataset
      .reviewMessageBridgeBound
      === "true"
  ) {
    return;
  }

  root.dataset
    .reviewMessageBridgeBound =
      "true";

  root.addEventListener(
    "click",
    async (event) => {
      const button =
        event.target.closest(
          ".report-review-message",
        );

      if (!button) {
        return;
      }

      const messageRecordId =
        String(
          button.dataset.messageRecordId
          ?? "",
        );

      const summaryGroupId =
        String(
          button.dataset.summaryGroupId
          ?? "",
        );

      button.disabled = true;

      try {
        await openReportMessageInReview(
          messageRecordId,
          summaryGroupId,
        );
      } finally {
        if (button.isConnected) {
          button.disabled = false;
        }
      }
    },
  );
}


function renderReport(payload) {
  const root=$("#reportContent");

  bindReportReviewMessageBridge();

  state.reportPayload=payload;

  const summaryOnly=
    payload?.summary_only===true;

  const exportButton=
    $("#exportReportCsvButton");

  if(exportButton){
    exportButton.disabled=
      summaryOnly
      || !payload?.session
      || !(payload?.groups||[]).length;
  }

  if(!payload.session){
    root.innerHTML=
      `<div class="empty">ยังไม่มีชุดยอดสำหรับรายงาน</div>`;
    return;
  }

  if(!payload.groups.length){
    root.innerHTML=
      `<div class="empty">ยังไม่มีข้อมูลในชุดยอดนี้</div>`;
    return;
  }

  const reportSummaryIds=[
    ...new Set(
      payload.groups.map(
        g=>g.summary_group_id,
      ),
    ),
  ];

  const statusMap=
    new Map(
      (payload.actual_point_statuses||[])
        .map(
          row=>[
            row.summary_group_id,
            row,
          ],
        ),
    );

  const actualSummarySet=
    new Set(
      (payload.actual_special_codes||[])
        .map(
          row=>
            row.summary_group_id,
        ),
    );

  const readyCount=
    reportSummaryIds.filter(
      id=>
        statusMap.get(id)
          ?.actual_codes_ready===true,
    ).length;

  const allReady=
    reportSummaryIds.length>0
    && readyCount===
       reportSummaryIds.length;

  const anyPoint=
    reportSummaryIds.some(
      id=>
        actualSummarySet.has(id),
    );

  const singleSummaryId=
    reportSummaryIds.length===1
      ? reportSummaryIds[0]
      : null;

  const reportBusinessDates=[
    ...new Set(
      payload.groups
        .map(g=>g.business_date)
        .filter(Boolean),
    ),
  ];

  const reportRoundStatuses=[
    ...new Set(
      payload.groups
        .map(g=>g.round_status)
        .filter(Boolean),
    ),
  ];

  const hasClosedRound=
    reportRoundStatuses.includes("CLOSED");

  const reportDateLabel=
    reportBusinessDates.length===1
      ? formatThaiDate(reportBusinessDates[0])
      : reportBusinessDates.length>1
        ? `หลายวัน · ${reportBusinessDates.map(formatThaiDate).join(" / ")}`
        : "ไม่ทราบวันที่";

  const reportRoundStatusLabel=
    reportRoundStatuses.length===1
      ? reportStatusLabel(reportRoundStatuses[0])
      : reportRoundStatuses.length>1
        ? "หลายสถานะ"
        : "ไม่ทราบสถานะ";

  const pointStateLabel=
    allReady
      ? "Point ครบ"
      : anyPoint
        ? `Point ครบ ${formatNumber(readyCount)}/${formatNumber(reportSummaryIds.length)} กลุ่ม`
        : "รอ Point";

  const pointAction=
    singleSummaryId
      ? `<button class="button ghost small edit-report-points" data-session-id="${escapeHtml(payload.session.id)}" data-summary-group-id="${escapeHtml(singleSummaryId)}">${actualSummarySet.has(singleSummaryId)?"แก้ไข Point":"ระบุ Point"}</button>`
      : `<span class="muted">เลือกกลุ่มสรุปเพื่อระบุ/แก้ไข Point</span>`;

  const pointNotice=
    `<div class="report-point-state ${allReady?"ready":"pending"}"><span><strong>${escapeHtml(pointStateLabel)}</strong>${hasClosedRound&&!allReady?" · มีรอบปิดแล้ว ระบุ/แก้ไขภายหลังได้":""}</span>${pointAction}</div>`;

  const overallByBusinessDate=
    new Map();

  for (
    const group
    of payload.groups
  ) {
    const businessDate=
      String(
        group?.business_date
        || "UNKNOWN",
      );

    if (
      !overallByBusinessDate
        .has(businessDate)
    ) {
      overallByBusinessDate.set(
        businessDate,
        {
          received_total: 0,
          after_reduction: 0,
          special_point_total: 0,
          reconciliation_total: 0,
          room_count: 0,
          ready: true,
        },
      );
    }

    const total=
      overallByBusinessDate.get(
        businessDate,
      );

    total.received_total +=
      Number(
        group?.received_total
        || 0,
      );

    total.after_reduction +=
      Number(
        group?.after_reduction
        || 0,
      );

    total.special_point_total +=
      Number(
        group?.special_point_total
        || 0,
      );

    total.reconciliation_total +=
      Number(
        group?.reconciliation_total
        || 0,
      );

    total.room_count += 1;

    const groupReady=
      Boolean(
        group?.point_specified
        ?? actualSummarySet.has(
          group?.summary_group_id,
        ),
      );

    total.ready=
      total.ready
      && groupReady;
  }

  const overallSummaryHtml=
    summaryOnly
      ? [
          ...overallByBusinessDate
            .entries(),
        ]
          .map(
            (
              [
                businessDate,
                total,
              ],
            )=>{
              const dateLabel=
                businessDate==="UNKNOWN"
                  ? "ไม่ทราบวันที่"
                  : formatThaiDate(
                      businessDate,
                    );

              return `
                <section class="report-card report-overall-card">
                  <div class="report-title">
                    <div>
                      <h3>สรุปรวมทุกห้อง</h3>
                      <span>
                        ${escapeHtml(dateLabel)}
                        · ${formatNumber(total.room_count)} ห้อง
                      </span>
                    </div>
                  </div>

                  <div class="report-metrics report-overall-metrics">
                    <div>
                      <span>ยอดซื้อรวม</span>
                      <strong>${formatNumber(total.received_total)}</strong>
                    </div>

                    <div>
                      <span>ยอดหลังลด %</span>
                      <strong>${formatNumber(total.after_reduction)}</strong>
                    </div>

                    <div>
                      <span>Point พิเศษ</span>
                      <strong>${
                        total.ready
                          ? formatNumber(
                              total.special_point_total,
                            )
                          : "รอระบุ"
                      }</strong>
                    </div>

                    <div class="net">
                      <span>ยอดคงเหลือ</span>
                      <strong>${
                        total.ready
                          ? formatNumber(
                              total.reconciliation_total,
                            )
                          : "—"
                      }</strong>
                    </div>
                  </div>
                </section>
              `;
            },
          )
          .join("")
      : "";

  root.innerHTML=
    `<div class="report-session-heading"><strong>รายงานประจำวัน ${escapeHtml(reportDateLabel)}</strong><span>${escapeHtml(reportRoundStatusLabel)}</span></div>${pointNotice}${overallSummaryHtml}`
    + payload.groups.map(g=>{
      const pointSpecified=
        Boolean(
          g.point_specified
          ?? actualSummarySet.has(
            g.summary_group_id,
          ),
        );

      const finalReady=
        Boolean(
          g.actual_point_status
            ?.actual_codes_ready
          ?? statusMap.get(
            g.summary_group_id,
          )?.actual_codes_ready,
        );

      const roundIdentity=
        reportRoundIdentityLabel(g);

      if(summaryOnly){
        return `<section class="report-card">
          <div class="report-title">
            <div>
              <h3>${escapeHtml(g.line_group_name)}</h3>
              <span>${escapeHtml(groupName(g.summary_group_id))} · ${escapeHtml(roundIdentity)}</span>
            </div>
            <span>${formatNumber(g.message_count)} ข้อความ</span>
          </div>

          <div class="report-metrics">
            <div>
              <span>ยอดรับจริง</span>
              <strong>${formatNumber(g.received_total)}</strong>
            </div>

            <div>
              <span>ลด</span>
              <strong>${formatNumber(g.reduction_pct)}%</strong>
            </div>

            <div>
              <span>ยอดหลังลด</span>
              <strong>${formatNumber(g.after_reduction)}</strong>
            </div>

            <div>
              <span>Point พิเศษ</span>
              <strong>${pointSpecified?formatNumber(g.special_point_total):"รอระบุ"}</strong>
            </div>

            <div class="net">
              <span>ยอดสุทธิเทียบ</span>
              <strong>${finalReady?formatNumber(g.reconciliation_total):"—"}</strong>
            </div>
          </div>

          <div class="muted">
            เลือก LINE Group ด้านบนเพื่อดูรายการข้อความและรายละเอียด Point
          </div>
        </section>`;
      }

      return `<section class="report-card">
        <div class="report-title"><div><h3>${escapeHtml(g.line_group_name)}</h3><span>${escapeHtml(groupName(g.summary_group_id))} · ${escapeHtml(roundIdentity)}</span></div><span>${formatNumber(g.message_count)} ข้อความ</span></div>
        <div class="report-metrics"><div><span>ยอดรับจริง</span><strong>${formatNumber(g.received_total)}</strong></div><div><span>Point พิเศษ</span><strong>${pointSpecified?formatNumber(g.special_point_total):"รอระบุ"}</strong></div></div>
        <div class="special-summary"><h4>Point พิเศษ</h4>${g.special_point_codes.length?`<div class="table-wrap"><table><thead><tr><th>รหัส</th><th class="num">จำนวนรวม</th><th class="num">ตัวคูณ</th><th class="num">Point</th></tr></thead><tbody>${g.special_point_codes.map(x=>`<tr><td><strong>${escapeHtml(x.category)}${escapeHtml(x.code)}</strong></td><td class="num">${formatNumber(x.quantity)}</td><td class="num">×${formatNumber(x.multiplier)}</td><td class="num">${formatNumber(x.points)}</td></tr>`).join("")}</tbody></table></div>`:`<div class="muted">${pointSpecified?"ยังไม่มียอดตรงรหัส Point ที่ระบุ":"รอระบุ"}</div>`}</div>
        <div class="table-wrap"><table><thead><tr><th>ลำดับ</th><th>เวลา</th><th>รหัสแรก</th><th class="num">สรุปจำนวน</th><th>Point พิเศษ</th><th>ตรวจ</th></tr></thead><tbody>${g.ledger.map(row=>`<tr><td>${String(row.sequence).padStart(3,"0")}</td><td>${escapeHtml(new Intl.DateTimeFormat("th-TH",{timeZone:"Asia/Bangkok",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date(row.event_timestamp)))}</td><td class="report-first-code"><strong>${escapeHtml(row.first_code||"-")}</strong></td><td class="num"><strong>${formatNumber(row.summary_quantity)}</strong></td><td>${row.special_points.length?`★ ${row.special_points.map(x=>`${escapeHtml(x.category)}${escapeHtml(x.code)}=${formatNumber(x.quantity)} ×${formatNumber(x.multiplier)}`).join(", ")}`:""}</td><td><button type="button" class="button ghost small report-review-message" data-message-record-id="${escapeHtml(row.message_record_id||"")}" data-summary-group-id="${escapeHtml(g.summary_group_id||"")}">ตรวจรายการนี้</button></td></tr>`).join("")}</tbody><tfoot><tr><th colspan="3">รวม</th><th class="num">${formatNumber(g.received_total)}</th><th></th><th></th></tr></tfoot></table></div>
      </section>`;
    }).join("");

  $$(".edit-report-points")
    .forEach(
      button=>
        button.addEventListener(
          "click",
          ()=>editReportPoints(
            button.dataset.sessionId,
            button.dataset.summaryGroupId,
          ),
        ),
    );
}

let reportLoadVersion = 0;

async function loadReport(options = {}) {
  const silent = options?.silent === true;
  const loadVersion = ++reportLoadVersion;

  const sessionId =
    $("#reportSessionSelect").value
    || state.settlement?.open_session?.id;

  if (
    !sessionId
    && state.authMode !== "STAFF"
  ) {
    renderReport({
      session: null,
      groups: [],
    });
    return;
  }

  const reportSummaryGroup =
    summaryGroupSelect.value || "ALL";

  const reportLineGroup =
    $("#reportLineGroupSelect").value
    || "ALL";

  /*
   * Detail-first Report:
   * ALL is selector-only and must never trigger
   * the expensive cross-LINE-Group Accounting summary.
   */
  if (reportLineGroup === "ALL") {
    state.reportPayload = null;

    const exportButton =
      $("#exportReportCsvButton");

    if (exportButton) {
      exportButton.disabled = true;
    }

    $("#reportContent").innerHTML =
      `<div class="empty">
        เลือก LINE Group เพื่อดูและตรวจรายละเอียด
      </div>`;

    return;
  }

  try {
    const reportPath =
      sessionId
        ? `/api/accounting-report?session_id=${encodeURIComponent(
            sessionId,
          )}&group=${encodeURIComponent(
            reportSummaryGroup,
          )}&line_group=${encodeURIComponent(
            reportLineGroup,
          )}`
        : `/api/accounting-report?group=${encodeURIComponent(
            reportSummaryGroup,
          )}&line_group=${encodeURIComponent(
            reportLineGroup,
          )}`;

    const payload =
      await api(reportPath);

    if (
      loadVersion !== reportLoadVersion
    ) {
      return;
    }

    renderReport(payload);

    /*
     * STAFF Report remains read-only.
     * Point editing remains Dashboard/Admin only.
     */
    if (state.authMode === "STAFF") {
      $$(".edit-report-points")
        .forEach(
          (button) =>
            button.remove(),
        );
    }
  } catch (error) {
    if (
      loadVersion !== reportLoadVersion
    ) {
      return;
    }

    state.reportPayload = null;

    const exportButton =
      $("#exportReportCsvButton");

    if (exportButton) {
      exportButton.disabled = true;
    }

    if (silent) {
      console.warn(
        "silent report refresh failed",
        error,
      );
    } else {
      $("#reportContent").innerHTML =
        `<div class="empty">
          โหลดรายงานไม่สำเร็จ
        </div>`;
    }
  }
}


function bindV5Controls() {
  $("#prepareOpenButton").addEventListener("click",()=>{
    $("#openSettlementEditor").classList.remove("hidden");renderPromotionDrafts();
  });
  $("#cancelOpenSettlementButton").addEventListener("click",()=>$("#openSettlementEditor").classList.add("hidden"));
  $("#promotionDraftForm").addEventListener("submit",event=>{
    event.preventDefault();const f=event.currentTarget;const summary_group_id=f.elements.summary_group_id.value;const category=f.elements.category.value;const code=f.elements.code.value.trim();const point_factor_pct=Number(f.elements.point_factor_pct.value);
    if(!summary_group_id)return toast("กรุณาเลือกกลุ่มสรุป",true);
    const expectedLength=categoryCodeLength(category);if(!new RegExp(`^\\d{${expectedLength}}$`).test(code))return toast(`รหัส ${category} ต้องเป็น ${expectedLength} หลัก`,true);
    if(!Number.isFinite(point_factor_pct)||point_factor_pct<0||point_factor_pct>100)return toast("Promotion ต้องอยู่ระหว่าง 0–100%",true);
    const rule={summary_group_id,category,code,point_factor_pct};const existing=state.promotionDrafts.findIndex(x=>x.summary_group_id===summary_group_id&&x.category===category&&x.code===code);if(existing>=0)state.promotionDrafts[existing]=rule;else state.promotionDrafts.push(rule);
    f.elements.code.value="";f.elements.point_factor_pct.value="";renderPromotionDrafts();
  });
  $("#openSettlementButton").addEventListener("click",openSettlement);
  $("#specialPointForm").addEventListener("submit",event=>{
    event.preventDefault();const f=event.currentTarget;const category=f.elements.category.value;const code=f.elements.code.value.trim();const p=pointProfileMap().get(category);const expectedLength=categoryCodeLength(category);
    if(!new RegExp(`^\\d{${expectedLength}}$`).test(code))return toast(`รหัส ${category} ต้องเป็น ${expectedLength} หลัก`,true);
    if(state.specialPointRules.some(x=>x.category===category&&x.code===code))return toast("มีรหัสนี้แล้ว",true);
    if(state.specialPointRules.filter(x=>x.category===category).length>=Number(p?.max_special_codes||1))return toast(`${category} กำหนดได้สูงสุด ${formatNumber(p?.max_special_codes||1)} รหัส`,true);
    state.specialPointRules.push({category,code});f.elements.code.value="";renderSpecialPoints();
  });
  $("#saveSpecialPointsButton").addEventListener("click",saveSpecialPoints);
  $("#selectAllRecommendedButton").addEventListener("click",()=>setRecommendedSelection(true));
  $("#clearRecommendedButton").addEventListener("click",()=>setRecommendedSelection(false));

  allocationLineGroupSelect.addEventListener("change",()=>{
    clearTransferPreview();
    renderAllocation();
  });

  $("#runBulkDistributionButton").addEventListener("click",runBulkDistribution);
  $("#reportSessionSelect").addEventListener("change",loadReport);$("#reportLineGroupSelect").addEventListener("change",loadReport);
  $("#exportReportCsvButton").addEventListener("click",exportDailyReportCsv);
}


let exportPreparationReadGeneration = 0;

function exportPreparationNumber(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number >= 0
    ? number
    : 0;
}

function exportPreparationCycleLabel(status) {
  switch (String(status || "").toUpperCase()) {
    case "DRAFT":
      return "ร่าง";
    case "READY":
      return "พร้อมส่ง";
    case "SENT":
      return "ส่งแล้ว";
    default:
      return String(status || "-");
  }
}

function exportPreparationTime(value) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function clearExportPreparationReadOnly(status, message) {
  const statusRoot = $("#exportPreparationReadOnlyStatus");
  const summaryRoot = $("#exportPreparationReadOnlySummary");
  const codesRoot = $("#exportPreparationReadOnlyCodes");
  const cyclesRoot = $("#exportPreparationReadOnlyCycles");

  if (statusRoot) statusRoot.textContent = status || "";
  if (summaryRoot) summaryRoot.innerHTML = "";

  if (codesRoot) {
    codesRoot.innerHTML = message
      ? `<div class="export-preparation-empty">${escapeHtml(message)}</div>`
      : "";
  }

  if (cyclesRoot) cyclesRoot.innerHTML = "";
}

function renderExportPreparationReadOnly(payload, groupId) {
  const statusRoot = $("#exportPreparationReadOnlyStatus");
  const summaryRoot = $("#exportPreparationReadOnlySummary");
  const codesRoot = $("#exportPreparationReadOnlyCodes");
  const cyclesRoot = $("#exportPreparationReadOnlyCycles");

  if (!statusRoot || !summaryRoot || !codesRoot || !cyclesRoot) {
    return;
  }

  const items = Array.isArray(payload?.items)
    ? payload.items
    : [];

  const cycles = Array.isArray(payload?.cycles)
    ? payload.cycles
    : [];

  const totals = payload?.totals || {};

  const current = exportPreparationNumber(
    totals.current_effective_quantity,
  );

  const overCeiling = exportPreparationNumber(
    totals.over_ceiling_quantity,
  );

  const sent = exportPreparationNumber(
    totals.sent_cumulative_quantity,
  );

  const exportRemaining = exportPreparationNumber(
    totals.export_remaining_quantity,
  );

  const overSent = exportPreparationNumber(
    totals.over_sent_quantity,
  );

  const reconciliation = exportPreparationNumber(
    totals.reconciliation_required_count,
  );

  const roundNo = payload?.round?.round_no ?? null;

  const formatExportPreparationCell =
    (value) => {
      const numeric =
        exportPreparationNumber(value);

      return numeric === 0
        ? "-"
        : formatNumber(numeric);
    };

  const formatExportPreparationOverCeiling =
    (value) => {
      const numeric =
        exportPreparationNumber(value);

      return numeric === 0
        ? "-"
        : `(+${formatNumber(numeric)})`;
    };

  statusRoot.innerHTML = `
    <span class="export-preparation-read-badge">อ่านอย่างเดียว</span>
    <strong>
      ${escapeHtml(groupName(groupId))}
      ${roundNo ? ` · รอบ ${escapeHtml(String(roundNo))}` : ""}
    </strong>
  `;

  summaryRoot.innerHTML = `
    <div class="export-preparation-metric">
      <span>ยอดออเดอร์รวม</span>
      <strong>${formatNumber(current)}</strong>
    </div>

    <div class="export-preparation-metric">
      <span>เกินเพดานรวม</span>
      <strong>${formatNumber(overCeiling)}</strong>
    </div>

    <div class="export-preparation-metric">
      <span>ส่งแล้วสะสม</span>
      <strong>${formatNumber(sent)}</strong>
    </div>

    <div class="export-preparation-metric">
      <span>คงเหลือส่งออก</span>
      <strong>${formatNumber(exportRemaining)}</strong>
    </div>
  `;

  if (reconciliation > 0) {
    summaryRoot.insertAdjacentHTML(
      "beforeend",
      `
        <div class="export-preparation-warning">
          ต้องตรวจสอบ ${formatNumber(reconciliation)} รหัส
          · ส่งสะสมสูงกว่ายอดปัจจุบัน ${formatNumber(overSent)}
        </div>
      `,
    );
  }

  const categoryOrder =
    new Map(
      [
        "A",
        "B",
        "E",
        "F",
        "G",
        "H",
        "L",
      ].map(
        (category, index) => [
          category,
          index,
        ],
      ),
    );

  const groupedItems =
    new Map();

  for (const item of items) {
    const category =
      String(
        item?.category || "",
      )
        .trim()
        .toUpperCase();

    if (!category) continue;

    if (
      !groupedItems.has(category)
    ) {
      groupedItems.set(
        category,
        [],
      );
    }

    groupedItems
      .get(category)
      .push(item);
  }

  const sortedCategories =
    [...groupedItems.keys()]
      .sort((a, b) => {
        const aRank =
          categoryOrder.has(a)
            ? categoryOrder.get(a)
            : 999;

        const bRank =
          categoryOrder.has(b)
            ? categoryOrder.get(b)
            : 999;

        return (
          aRank - bRank
          || a.localeCompare(b)
        );
      });

  const riskSortRank =
    new Map([
      ["RED", 0],
      ["YELLOW", 1],
      ["GREEN", 2],
      ["UNKNOWN", 3],
    ]);

  for (
    const category
    of sortedCategories
  ) {
    groupedItems
      .get(category)
      .sort((a, b) => {
        const exportRemainingDifference =
          exportPreparationNumber(
            b?.export_remaining_quantity,
          )
          - exportPreparationNumber(
            a?.export_remaining_quantity,
          );

        if (
          exportRemainingDifference
        ) {
          return exportRemainingDifference;
        }

        const overCeilingDifference =
          exportPreparationNumber(
            b?.over_ceiling_quantity,
          )
          - exportPreparationNumber(
            a?.over_ceiling_quantity,
          );

        if (
          overCeilingDifference
        ) {
          return overCeilingDifference;
        }

        const aBand =
          String(
            a?.risk_band || "UNKNOWN",
          )
            .trim()
            .toUpperCase();

        const bBand =
          String(
            b?.risk_band || "UNKNOWN",
          )
            .trim()
            .toUpperCase();

        const riskDifference =
          (riskSortRank.get(aBand) ?? 99)
          - (riskSortRank.get(bBand) ?? 99);

        if (riskDifference) {
          return riskDifference;
        }

        return String(
          a?.code || "",
        ).localeCompare(
          String(
            b?.code || "",
          ),
          undefined,
          {
            numeric: true,
          },
        );
      });
  }

  if (
    !sortedCategories.length
  ) {
    codesRoot.innerHTML =
      '<div class="export-preparation-empty">'
      + "ยังไม่มียอดสำหรับเตรียมส่งออก"
      + "</div>";
  } else {
    codesRoot.innerHTML = `
      <div class="export-preparation-category-grid">
        ${sortedCategories.map((category) => {
          const categoryItems =
            groupedItems.get(category)
            || [];

          const visibleLimit =
            20;

          const hiddenCount =
            Math.max(
              0,
              categoryItems.length
              - visibleLimit,
            );

          return `
            <section class="export-preparation-category-card">
              <div class="export-preparation-category-heading">
                หมวด ${escapeHtml(category)}
              </div>

              <div class="table-wrap">
                <table class="export-preparation-table">
                  <thead>
                    <tr>
                      <th>รหัส</th>
                      <th class="num">ยอดออเดอร์</th>
                      <th class="num">เกินเพดาน</th>
                      <th class="num">ส่งแล้ว</th>
                      <th class="num">คงเหลือส่งออก</th>
                      <th class="num">ออเดอร์คงเหลือ</th>
                    </tr>
                  </thead>

                  <tbody>
                    ${categoryItems.map((item, itemIndex) => {
                      const rowCurrent =
                        exportPreparationNumber(
                          item?.current_effective_quantity,
                        );

                      const rowOverCeiling =
                        exportPreparationNumber(
                          item?.over_ceiling_quantity,
                        );

                      const rowSent =
                        exportPreparationNumber(
                          item?.sent_cumulative_quantity,
                        );

                      const rowExportRemaining =
                        exportPreparationNumber(
                          item?.export_remaining_quantity,
                        );

                      const rowOrderRemaining =
                        exportPreparationNumber(
                          item?.order_remaining_quantity
                          ?? item?.available_quantity,
                        );

                      const rowOverSent =
                        exportPreparationNumber(
                          item?.over_sent_quantity,
                        );

                      const requiresReconciliation =
                        item?.reconciliation_required
                          === true
                        || rowOverSent > 0;

                      const riskBand =
                        String(
                          item?.risk_band
                          || "UNKNOWN",
                        )
                          .trim()
                          .toUpperCase();

                      const riskClass =
                        riskBand === "RED"
                          ? "export-preparation-risk-red"
                          : riskBand === "YELLOW"
                            ? "export-preparation-risk-yellow"
                            : riskBand === "GREEN"
                              ? "export-preparation-risk-green"
                              : "export-preparation-risk-unknown";

                      const reconciliationClass =
                        requiresReconciliation
                          ? " export-preparation-reconciliation-row"
                          : "";

                      const visibilityClass =
                        itemIndex >= visibleLimit
                          ? " export-preparation-extra-row"
                          : "";

                      const code =
                        String(
                          item?.code || "",
                        );

                      return `
                        <tr class="${riskClass}${reconciliationClass}${visibilityClass}">
                          <td>
                            <strong>${escapeHtml(code)}</strong>
                          </td>

                          <td class="num">
                            ${formatExportPreparationCell(rowCurrent)}
                          </td>

                          <td class="num">
                            ${formatExportPreparationOverCeiling(rowOverCeiling)}
                          </td>

                          <td class="num">
                            ${formatExportPreparationCell(rowSent)}
                          </td>

                          <td class="num">
                            <strong>
                              ${formatExportPreparationCell(rowExportRemaining)}
                            </strong>
                          </td>

                          <td class="num">
                            ${formatExportPreparationCell(rowOrderRemaining)}
                          </td>
                        </tr>
                      `;
                    }).join("")}
                  </tbody>
                </table>
              </div>

              ${
                hiddenCount > 0
                  ? `
                    <div class="export-preparation-category-more">
                      <button
                        type="button"
                        class="button ghost small export-preparation-more-toggle"
                        data-hidden-count="${hiddenCount}"
                        aria-expanded="false"
                      >
                        ดูอีก ${formatNumber(hiddenCount)} รหัส
                      </button>
                    </div>
                  `
                  : ""
              }
            </section>
          `;
        }).join("")}
      </div>
    `;
  }

  for (
    const button
    of codesRoot.querySelectorAll(
      ".export-preparation-more-toggle",
    )
  ) {
    button.addEventListener(
      "click",
      () => {
        const card =
          button.closest(
            ".export-preparation-category-card",
          );

        if (!card) return;

        const expanded =
          card.classList.toggle(
            "expanded",
          );

        button.setAttribute(
          "aria-expanded",
          expanded
            ? "true"
            : "false",
        );

        const hiddenCount =
          exportPreparationNumber(
            button.dataset.hiddenCount,
          );

        button.textContent =
          expanded
            ? "ย่อรายการ"
            : `ดูอีก ${formatNumber(hiddenCount)} รหัส`;
      },
    );
  }

  const sortedCycles = [...cycles].sort(
    (a, b) =>
      Number(b?.cycle_no || 0)
      - Number(a?.cycle_no || 0),
  );

  if (!sortedCycles.length) {
    cyclesRoot.innerHTML =
      '<div class="export-preparation-cycle-empty">'
      + "ยังไม่มีชุดส่งออกในรอบนี้"
      + "</div>";
    return;
  }

  cyclesRoot.innerHTML = `
    <div class="export-preparation-cycle-heading">
      ชุดส่งออกในรอบนี้
    </div>

    <div class="export-preparation-cycle-list">
      ${sortedCycles.map((cycle) => {
        const rawStatus =
          String(cycle?.status || "").toUpperCase();

        const destination =
          cycle?.destination_label
          || cycle?.destination_line_group_id
          || "-";

        const eventTime =
          cycle?.sent_at
          || cycle?.ready_at
          || cycle?.created_at
          || cycle?.snapshot_at;

        return `
          <div class="export-preparation-cycle">
            <div>
              <strong>
                ชุดส่งออกที่ ${escapeHtml(String(cycle?.cycle_no ?? "-"))}
              </strong>
              <span class="export-preparation-cycle-status">
                ${escapeHtml(exportPreparationCycleLabel(rawStatus))}
              </span>
            </div>

            <small>
              ${escapeHtml(String(destination))}
              ·
              ${escapeHtml(exportPreparationTime(eventTime))}
            </small>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

async function loadExportPreparationReadOnly() {
  const panel = $("#exportPreparationReadOnlyPanel");

  if (!panel) return;

  const groupId =
    summaryGroupSelect?.value || "ALL";

  const generation =
    ++exportPreparationReadGeneration;

  // A normal Dashboard payload already contains the current Round truth.
  // Do not GET Export Preparation when the selected Round is CLOSED.
  const roundGate = exportPreparationReadGate(state.dashboard, groupId);
  if (!roundGate.request) {
    clearExportPreparationReadOnly(roundGate.status, roundGate.message);
    return;
  }

  clearExportPreparationReadOnly(
    "กำลังโหลด…",
    "กำลังอ่านยอดของรอบปัจจุบัน",
  );

  try {
    const payload = await api(
      "/api/export-preparation"
      + "?group="
      + encodeURIComponent(groupId),
    );

    if (
      generation
      !== exportPreparationReadGeneration
    ) {
      return;
    }

    if (
      payload?.summary_group_id
      && payload.summary_group_id !== groupId
    ) {
      throw new Error(
        "EXPORT_PREPARATION_GROUP_MISMATCH",
      );
    }

    renderExportPreparationReadOnly(
      payload,
      groupId,
    );
  } catch (error) {
    if (
      generation
      !== exportPreparationReadGeneration
    ) {
      return;
    }

    const code = String(error?.message || "");

    // The Round can close between Dashboard refresh and the GET request.
    const roundConflict = exportPreparationReadConflict(code);
    if (roundConflict) {
      clearExportPreparationReadOnly(roundConflict.status, roundConflict.message);
      return;
    }

    const noOpenRound =
      code.includes("ROUND_NOT_FOUND")
      || code.includes("ROUND_NOT_OPEN")
      || code.includes("NO_OPEN");

    clearExportPreparationReadOnly(
      "ยังไม่พร้อม",
      noOpenRound
        ? "กลุ่มสรุปนี้ยังไม่มีรอบที่เปิดอยู่"
        : "ไม่สามารถอ่านข้อมูลเตรียมส่งออกได้",
    );
  }
}


async function loadAbAdvisoryPreviewReadOnly() {
  const groupId =
    String(
      summaryGroupSelect.value || ""
    ).trim();

  if (
    !groupId
    || groupId === "ALL"
  ) {
    renderAbAdvisoryPreview({
      dashboard:
        state.dashboard,

      selectedSummaryGroup:
        groupId || "ALL",
    });

    return;
  }

  /*
   * Emergency A/B live Round duplicate-RPC relief v1.
   *
   * Settlement is authoritative even if an INCIDENT dashboard
   * returns HTTP 200 with settlement_session:null and
   * ab_advisory:null. Do not call /api/ab-advisory-preview
   * for an OPEN Settlement: it reruns dashboard_risk_snapshot.
   *
   * Missing advisory is unavailable, never an empty/zero plan.
   * Only the no-open-Settlement historical preview may fetch.
   */
  if (
    state.settlement?.open_session
    || state.dashboard?.settlement_session
  ) {
    const visibleDashboard =
      state.dashboard?.ab_advisory
        ? state.dashboard
        : {
            ...(state.dashboard || {}),
            ab_advisory: {
              calculation_status: "ERROR",
              calculation_error: "LIVE_AB_ADVISORY_UNAVAILABLE",
              summary_groups: [],
              line_groups: [],
            },
          };

    renderAbAdvisoryPreview({
      dashboard: visibleDashboard,
      selectedSummaryGroup: groupId,
    });
    return;
  }

  try {
    const payload =
      await api(
        `/api/ab-advisory-preview?group=${
          encodeURIComponent(
            groupId
          )
        }`
      );

    state.dashboard = {
      ...(state.dashboard || {}),

      generated_at:
        payload?.generated_at
        ?? state.dashboard
          ?.generated_at
        ?? new Date()
          .toISOString(),

      ab_advisory:
        payload?.ab_advisory
        ?? null,
    };
  } catch (error) {
    console.warn(
      "A/B advisory preview fallback failed",
      error,
    );

    state.dashboard = {
      ...(state.dashboard || {}),

      ab_advisory: {
        calculation_status:
          "ERROR",

        calculation_error:
          error?.message
          ?? String(error),

        summary_groups: [],
        line_groups: [],
      },
    };
  }

  renderAbAdvisoryPreview({
    dashboard:
      state.dashboard,

    selectedSummaryGroup:
      groupId,
  });
}


let reportAllowedLineGroups = [];

function syncReportLineGroupOptionsFromServer(lineGroups) {
  const select = $("#reportLineGroupSelect");
  if (!select) return;

  const previousLineGroupId = select.value;
  const summaryGroupId = summaryGroupSelect.value || "ALL";
  const enabledGroups = (Array.isArray(lineGroups) ? lineGroups : [])
    .filter(group =>
      summaryGroupId === "ALL" || group.summary_group_id === summaryGroupId,
    );

  select.innerHTML = `<option value="ALL">ทุก LINE Group</option>`
    + enabledGroups.map(group =>
      `<option value="${escapeHtml(group.line_group_id)}">${escapeHtml(group.line_group_name)}</option>`,
    ).join("");

  select.value = [...select.options].some(option =>
    option.value === previousLineGroupId,
  ) ? previousLineGroupId : "ALL";
}

async function loadDashboard({
  silent = false,
  preserveReviewWorkbench = false,
  refreshSettlementFirst = true,
  deferActiveReportLoad = false,
} = {}) {
  if (!preserveReviewWorkbench) {
    hideReviewBadgeUntilLoaded();
  }

  hideUnsendBadgeUntilLoaded();

  const freshness =
    $("#freshness");

  let dashboardMetricsRendered =
    false;

  if (!silent && freshness) {
    freshness.textContent =
      state.dashboard
        ? "กำลังอัปเดตข้อมูล..."
        : "กำลังโหลดข้อมูล...";
  }

  if (!silent) {
    refreshButton.disabled = true;
    refreshButton.textContent = "กำลังอัปเดต...";
  }
  try {
    // Operational Round identity is authoritative and must not depend on
    // Dashboard Risk/Advisory queries completing successfully.
    if (refreshSettlementFirst && state.authMode === "DASHBOARD") {
      try {
        await loadSettlement();
      } catch (roundError) {
        console.error("dashboard round-status read failed", roundError);
        if (!state.settlement) {
          $("#settlementStatus").textContent = "โหลดสถานะรอบไม่สำเร็จ";
          $("#settlementMeta").textContent = "ยังไม่สามารถยืนยันรอบล่าสุดได้ กรุณาอัปเดตอีกครั้ง";
          businessDateInput.value = "";
          businessDateInput.disabled = true;
        }
      }
    }

    const payload = await api(`/api/dashboard?${selectedQuery()}`);

    if (payload.selection_required === true) {
      const groups =
        Array.isArray(payload.summary_groups)
          ? payload.summary_groups
          : [];

      const preferred =
        summaryGroupSelect.value;

      summaryGroupSelect.innerHTML = "";

      for (const group of groups) {
        const option =
          document.createElement("option");

        option.value = group.id;
        option.textContent = group.name;

        summaryGroupSelect.append(option);
      }

      if (
        summaryGroupSelect.options.length === 0
      ) {
        throw new Error(
          "ยังไม่มีกลุ่มสรุปที่เปิดใช้งาน"
        );
      }

      if (
        preferred
        && preferred !== "ALL"
        && [...summaryGroupSelect.options]
          .some(
            (option) =>
              option.value === preferred,
          )
      ) {
        summaryGroupSelect.value =
          preferred;
      } else {
        summaryGroupSelect.selectedIndex =
          0;
      }

      state.groupsLoaded = true;

      return await loadDashboard({
        silent,
        preserveReviewWorkbench,
        refreshSettlementFirst: false,
        deferActiveReportLoad,
      });
    }

    state.dashboard = payload;
    // Report LINE Group options are owned by /api/staff-report-sessions only.
    // Incident Dashboard risk snapshots may include inactive historical groups.
    state.freshnessVersion = payload.freshness?.version ?? null;
    setDashboardStale(false);
    // Never invent today's date for an active multi-date Round scope.
    if (state.settlement && !state.settlement.open_session && !businessDateInput.value) {
      businessDateInput.value = payload.business_date || todayBangkok();
    }
    if (!state.groupsLoaded) {
      const current = summaryGroupSelect.value;
      summaryGroupSelect.innerHTML = "";
      for (const group of payload.summary_groups) {
        const option = document.createElement("option");
        option.value = group.id;
        option.textContent = group.name;
        summaryGroupSelect.append(option);
      }
      if (
        current
        && [...summaryGroupSelect.options]
          .some((o) => o.value === current)
      ) {
        summaryGroupSelect.value = current;
      } else if (
        summaryGroupSelect.options.length > 0
      ) {
        summaryGroupSelect.selectedIndex = 0;
      }
      state.groupsLoaded = true;
    }
    // A metadata-only bootstrap may have selected a real group after the
    // Round read; recompute its reference date from the same trusted payload.
    if (state.settlement?.open_session) renderSettlementStatus(state.settlement);
    renderMetrics(payload.metrics);

    dashboardMetricsRendered =
      true;

    renderSummary();
    renderAllocation();
    void loadExportPreparationReadOnly();

    await loadAbAdvisoryPreviewReadOnly();
    renderAfterCut();
    const activeTab = $(".tab.active")?.dataset.tab;
    if (activeTab === "allocation") await loadAllocationHistory();
    if (activeTab === "postcut") await loadAllocationHistory({ silent });
    if (
      activeTab === "review" &&
      !preserveReviewWorkbench
    ) {
      await loadReviews();
    }
    if (activeTab === "unsend") await loadUnsends();
    if (activeTab === "settings") await loadSettings();
    if (activeTab === "points") await loadSpecialPoints();
    if (activeTab === "report" && !deferActiveReportLoad) await loadReport();
  } catch (error) {
    if (error.message !== "UNAUTHORIZED") {
      if (
        !silent
        && !dashboardMetricsRendered
        && freshness
      ) {
        freshness.textContent =
          "โหลดข้อมูลไม่สำเร็จ";
      }

      if (silent) console.warn("silent dashboard refresh failed", error);
      else toast("อัปเดตข้อมูลไม่สำเร็จ", true);
    }
  } finally {
    if (!silent) {
      refreshButton.disabled = false;
      refreshButton.textContent = "อัปเดต";
    }
  }
}

function activateTab(name, options = {}) {
  if (
    state.authMode === "STAFF"
    && name !== "review"
    && name !== "report"
  ) {
    return;
  }

  selectTabUi(name);

  if (name === "allocation") loadAllocationHistory();
  if (name === "postcut") loadAllocationHistory();
  if (name === "review") loadReviews();
  if (name === "unsend") loadUnsends();
  if (name === "settings") loadSettings();
  if (name === "points") loadSpecialPoints(options.pointSessionId || null, options.pointSummaryGroupId || null);
  if (name === "report") {
    if (
      state.authMode === "STAFF"
      && restoreReportReturnContext()
    ) {
      return;
    }

    if (state.authMode === "STAFF") {
      loadSettlement()
        .then(
          () => loadReport(),
        )
        .catch(
          (error) => {
            console.error(
              "Staff report startup failed",
              error,
            );

            toast(
              "โหลดรายงานไม่สำเร็จ",
              true,
            );
          },
        );
    } else {
      // Refresh Report scope from the server's enabled-only master +
      // active-settlement route list, not a cached Dashboard snapshot.
      // LINE OA membership is deliberately not a visibility criterion.
      api("/api/staff-report-sessions")
        .then((payload) => {
          reportAllowedLineGroups = Array.isArray(payload.line_groups)
            ? payload.line_groups : [];
          syncReportLineGroupOptionsFromServer(reportAllowedLineGroups);
          return loadReport();
        })
        .catch((error) => {
          // Never retain stale choices if the authoritative read fails.
          reportAllowedLineGroups = [];
          syncReportLineGroupOptionsFromServer([]);
          void loadReport();
          console.error("report line group scope refresh failed", error);
          toast("โหลดกลุ่ม LINE ที่เปิดใช้งานไม่สำเร็จ", true);
        });
    }
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const candidate =
    accessKeyInput.value.trim();

  const submitButton =
    loginForm.querySelector(
      'button[type="submit"]',
    );

  if (submitButton) {
    submitButton.disabled = true;
  }

  loginError.classList.add(
    "hidden",
  );

  try {
    await authenticateAndEnter(
      candidate,
    );
  } catch (error) {
    if (
      error.message === "UNAUTHORIZED"
      || error.status === 401
    ) {
      clearBrowserAuthSession();

      showLogin(
        "Access Key ไม่ถูกต้อง",
      );
    } else if (
      error.message
      === "ACCESS_KEY_REQUIRED"
    ) {
      showLogin(
        "กรุณากรอก Access Key",
      );
    } else {
      console.error(
        "Access Key classification failed",
        error,
      );

      showLogin(
        `ตรวจสอบ Access Key ไม่สำเร็จ: ${error.message}`,
      );
    }
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
    }
  }
});

logoutButton.addEventListener("click", () => {
  stopFreshnessPolling();
  clearBrowserAuthSession();
  state.freshnessVersion = null;
  state.dashboard = null;
  setDashboardStale(false);
  accessKeyInput.value = "";
  showLogin();
});

refreshButton.addEventListener(
  "click",
  () => {
    if (
      state.authMode === "STAFF"
    ) {
      loadReviews();
      return;
    }

    loadDashboard();
  },
);
$("#staleRefreshButton").addEventListener("click", loadDashboard);
$("#reloadAllocationHistoryButton").addEventListener("click", loadAllocationHistory);
businessDateInput.addEventListener("change", () => {
  if (!state.settlement?.open_session) {
    renderSettlementStatus(state.settlement || {open_session:null,promotions:[],closed_sessions:[]});
    return;
  }
  const before = summaryGroupSelect.value;
  if (!selectSummaryGroupForReferenceDate(businessDateInput.value)) {
    renderSettlementStatus(state.settlement);
    toast("วันที่นี้ไม่มีรอบล่าสุดในกลุ่มสรุป กรุณาเลือกวันที่ตามรอบ", true);
    return;
  }
  renderSettlementStatus(state.settlement);
  if (summaryGroupSelect.value !== before) void loadDashboard();
});
summaryGroupSelect.addEventListener("change", async () => {
  if (
    state.authMode === "STAFF"
  ) {
    return;
  }

  // This handler owns the Report request even if the Dashboard read fails.
  await loadDashboard({ deferActiveReportLoad: true });
  const activeTab = $(".tab.active")?.dataset.tab;
  if (activeTab === "report") {
    syncReportLineGroupOptionsFromServer(reportAllowedLineGroups);
    await loadReport();
  }
  if (activeTab === "points") await loadSpecialPoints();
});
$$(".tab").forEach((tab) => tab.addEventListener("click", () => activateTab(tab.dataset.tab)));
bindSettingForms();
bindV5Controls();
bindAbAdvisoryPreviewControls({
  getDashboard: () =>
    state.dashboard,

  getSelectedSummaryGroup: () =>
    summaryGroupSelect.value || "ALL",

  notify: (message, isError = false) =>
    toast(message, isError),
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkFreshness();
});

if (state.accessKey) {
  const savedAccessKey =
    state.accessKey;

  showLogin();

  authenticateAndEnter(
    savedAccessKey,
  ).catch((error) => {
    if (
      error.message === "UNAUTHORIZED"
      || error.status === 401
    ) {
      clearBrowserAuthSession();

      showLogin(
        "Access Key ไม่ถูกต้อง",
      );

      return;
    }

    console.error(
      "saved Access Key classification failed",
      error,
    );

    showLogin(
      `ตรวจสอบ Access Key ไม่สำเร็จ: ${error.message}`,
    );
  });
} else {
  showLogin();
}
