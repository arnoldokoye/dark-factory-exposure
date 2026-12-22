export const DASHBOARD_CSP =
  "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

export const DASHBOARD_HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fleet Exposure Dashboard</title>
<style>
  :root {
    --bg: #f1f5f9;
    --surface: #ffffff;
    --surface-subtle: #f8fafc;
    --border: #cbd5e1;
    --border-strong: #94a3b8;
    --text: #0f172a;
    --text-muted: #475569;
    --primary: #1d4ed8;
    --primary-hover: #1e40af;
    --primary-text: #ffffff;
    --danger-bg: #fef2f2;
    --danger-border: #fca5a5;
    --danger-text: #991b1b;
    --warn-bg: #fffbeb;
    --warn-border: #fcd34d;
    --warn-text: #92400e;
    --open-bg: #eff6ff;
    --open-border: #93c5fd;
    --open-text: #1e40af;
    --ok-bg: #f0fdf4;
    --ok-border: #86efac;
    --ok-text: #166534;
    --focus: #2563eb;
    --radius: 10px;
    --shadow: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.04);
  }

  * {
    box-sizing: border-box;
  }

  [hidden] {
    display: none !important;
  }

  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }

  .shell {
    max-width: 1200px;
    margin: 0 auto;
    padding: 20px 16px 40px;
  }

  .topbar {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px 20px;
    margin-bottom: 18px;
  }

  .topbar-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
    margin-bottom: 14px;
  }

  .topbar h1 {
    margin: 0;
    font-size: 1.35rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text);
  }

  .topbar-sub {
    margin: 2px 0 0;
    font-size: 0.9rem;
    color: var(--text-muted);
  }

  .token-form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1 1 260px;
    min-width: 0;
  }

  .field label {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text);
  }

  input[type="password"],
  input[type="text"],
  select {
    font: inherit;
    font-size: 0.95rem;
    padding: 9px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    min-height: 40px;
    max-width: 100%;
  }

  input:focus-visible,
  select:focus-visible,
  button:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: 2px;
  }

  .btn {
    font: inherit;
    font-size: 0.92rem;
    font-weight: 600;
    padding: 9px 16px;
    min-height: 40px;
    border-radius: 8px;
    border: 1px solid transparent;
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease;
    white-space: nowrap;
  }

  .btn-primary {
    background: var(--primary);
    color: var(--primary-text);
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--primary-hover);
  }

  .btn-secondary {
    background: var(--surface);
    color: var(--text);
    border-color: var(--border-strong);
  }

  .btn-secondary:hover:not(:disabled) {
    background: var(--surface-subtle);
  }

  .btn:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  .alert-error {
    margin-top: 12px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--danger-border);
    background: var(--danger-bg);
    color: var(--danger-text);
    font-size: 0.92rem;
    font-weight: 600;
  }

  .status-line {
    margin-top: 10px;
    font-size: 0.85rem;
    color: var(--text-muted);
    min-height: 1.2em;
  }

  .attention-banner {
    padding: 12px 16px;
    border-radius: var(--radius);
    margin-bottom: 16px;
    font-size: 0.92rem;
    font-weight: 600;
    border: 1px solid;
  }

  .attention-banner.critical {
    background: var(--danger-bg);
    border-color: var(--danger-border);
    color: var(--danger-text);
  }

  .attention-banner.warning {
    background: var(--warn-bg);
    border-color: var(--warn-border);
    color: var(--warn-text);
  }

  .attention-banner.calm {
    background: var(--ok-bg);
    border-color: var(--ok-border);
    color: var(--ok-text);
  }

  .summary-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 18px;
  }

  .kpi-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .kpi-card.emphasis-risk {
    border-left: 4px solid var(--primary);
  }

  .kpi-card.emphasis-danger {
    border-left: 4px solid var(--danger-text);
    background: var(--danger-bg);
  }

  .kpi-card.emphasis-warn {
    border-left: 4px solid var(--warn-text);
    background: var(--warn-bg);
  }

  .kpi-label {
    font-size: 0.78rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .kpi-value {
    font-size: 1.6rem;
    font-weight: 800;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .kpi-card.emphasis-danger .kpi-value {
    color: var(--danger-text);
  }

  .kpi-card.emphasis-warn .kpi-value {
    color: var(--warn-text);
  }

  .kpi-help {
    font-size: 0.78rem;
    color: var(--text-muted);
    line-height: 1.35;
  }

  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    overflow: hidden;
  }

  .panel-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-subtle);
  }

  .panel-title-wrap {
    min-width: 0;
  }

  .panel-title {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 700;
  }

  .panel-subtitle {
    margin: 2px 0 0;
    font-size: 0.82rem;
    color: var(--text-muted);
  }

  .toolbar-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .filter-group {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .filter-group label {
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
  }

  .notice-bar {
    padding: 10px 18px;
    background: var(--open-bg);
    border-bottom: 1px solid var(--open-border);
    color: var(--open-text);
    font-size: 0.86rem;
    font-weight: 600;
  }

  .empty-state {
    padding: 36px 20px;
    text-align: center;
    color: var(--text-muted);
    font-size: 0.95rem;
  }

  .table-wrap {
    width: 100%;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: auto;
  }

  thead th {
    text-align: left;
    font-size: 0.78rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    padding: 11px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-subtle);
  }

  tbody td {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
    font-size: 0.9rem;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  tbody tr:last-child td {
    border-bottom: none;
  }

  tbody tr:hover {
    background: var(--surface-subtle);
  }

  .dep-id {
    font-weight: 700;
    color: var(--text);
  }

  .adv-id {
    font-size: 0.82rem;
    color: var(--text-muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.88rem;
  }

  .num {
    font-variant-numeric: tabular-nums;
  }

  .state-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    border: 1px solid;
  }

  .badge-exploited {
    background: var(--danger-bg);
    border-color: var(--danger-border);
    color: var(--danger-text);
  }

  .badge-overdue {
    background: var(--warn-bg);
    border-color: var(--warn-border);
    color: var(--warn-text);
  }

  .badge-open {
    background: var(--open-bg);
    border-color: var(--open-border);
    color: var(--open-text);
  }

  .badge-sub {
    background: var(--warn-bg);
    border-color: var(--warn-border);
    color: var(--warn-text);
    font-size: 0.72rem;
    padding: 2px 7px;
  }

  .badge-accepted {
    background: var(--surface-subtle);
    border-color: var(--border);
    color: var(--text-muted);
    font-size: 0.72rem;
    padding: 2px 7px;
  }

  .via-meta {
    margin-top: 2px;
    font-size: 0.78rem;
    color: var(--text-muted);
    line-height: 1.3;
  }

  .topbar.is-open {
    padding: 10px 16px;
    margin-bottom: 14px;
  }

  .topbar.is-open .topbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 14px;
  }

  .topbar.is-open .topbar-head {
    margin-bottom: 0;
  }

  .topbar.is-open h1 {
    font-size: 1.05rem;
  }

  .topbar.is-open .topbar-sub {
    display: none;
  }

  .topbar.is-open .token-form {
    flex: 1 1 320px;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
  }

  .topbar.is-open .field {
    flex: 0 1 240px;
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }

  .topbar.is-open .field label {
    font-size: 0.78rem;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .topbar.is-open input[type="password"] {
    min-height: 34px;
    padding: 5px 10px;
    font-size: 0.86rem;
    width: 100%;
  }

  .topbar.is-open .btn-primary {
    min-height: 34px;
    padding: 5px 12px;
    font-size: 0.84rem;
  }

  .topbar.is-open .status-line {
    margin-top: 6px;
    font-size: 0.8rem;
  }

  @media (max-width: 980px) {
    .summary-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .kpi-card.emphasis-risk {
      grid-column: 1 / -1;
    }
  }

  @media (max-width: 720px) {
    .shell {
      padding: 12px 10px 28px;
    }

    .topbar {
      padding: 12px 14px;
    }

    .topbar.is-open {
      padding: 10px 12px;
    }

    .topbar.is-open .token-form {
      flex: 1 1 100%;
      justify-content: flex-start;
    }

    .topbar.is-open .field {
      flex: 1 1 160px;
    }

    .summary-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }

    .kpi-card {
      padding: 10px 12px;
      gap: 2px;
    }

    .kpi-card.emphasis-risk {
      grid-column: 1 / -1;
    }

    .kpi-value {
      font-size: 1.32rem;
    }

    .kpi-help {
      font-size: 0.72rem;
      line-height: 1.25;
    }

    .panel-toolbar {
      padding: 12px 14px;
    }

    .toolbar-controls {
      width: 100%;
    }

    .filter-group {
      flex: 1 1 auto;
      min-width: 0;
    }

    .filter-group select {
      flex: 1 1 auto;
      min-width: 0;
    }

    table,
    tbody {
      display: block;
      width: 100%;
    }

    thead {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    tbody tr {
      display: block;
      padding: 12px 14px;
      border-bottom: 1px solid var(--border);
    }

    tbody td {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      padding: 5px 0;
      border-bottom: none;
      text-align: right;
    }

    tbody td::before {
      content: attr(data-label);
      font-size: 0.76rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--text-muted);
      text-align: left;
      flex: 0 0 auto;
    }

    .state-cell {
      justify-content: flex-end;
    }
  }
</style>
</head>
<body>
<div class="shell">
  <header id="topbar" class="topbar">
    <div class="topbar-row">
      <div class="topbar-head">
        <div>
          <h1>Fleet Exposure Dashboard</h1>
          <p class="topbar-sub">Monitor fleet vulnerability risk, exploited advisories, and SLA deadlines across ecosystems.</p>
        </div>
      </div>

      <form id="token-form" class="token-form" novalidate>
        <div class="field">
          <label for="token-input">Operations token</label>
          <input
            id="token-input"
            data-testid="dashboard-token"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="Paste active ops bearer token"
          >
        </div>
        <button id="open-btn" data-testid="dashboard-open" type="submit" class="btn btn-primary">
          Open dashboard
        </button>
      </form>
    </div>

    <div id="error-box" data-testid="dashboard-error" class="alert-error" role="alert" aria-live="polite" hidden></div>
    <div id="status-line" class="status-line" aria-live="polite">Enter an active operations token to load the fleet view.</div>
  </header>

  <main id="fleet-view" hidden>
    <div id="attention-banner" class="attention-banner calm" role="status"></div>

    <section class="summary-grid" aria-label="Fleet summary">
      <article id="card-risk" class="kpi-card emphasis-risk">
        <span class="kpi-label">Total Risk</span>
        <span class="kpi-value" data-testid="summary-risk"></span>
        <span class="kpi-help">Weighted risk (10&times; exploited, 5&times; overdue). Accepted risk counts 0.</span>
      </article>

      <article id="card-exploited" class="kpi-card">
        <span class="kpi-label">Exploited Open</span>
        <span class="kpi-value" data-testid="summary-exploited-open"></span>
        <span class="kpi-help">Active exploitation; fix first.</span>
      </article>

      <article id="card-overdue" class="kpi-card">
        <span class="kpi-label">Overdue</span>
        <span class="kpi-value" data-testid="summary-overdue"></span>
        <span class="kpi-help">Past SLA fix-by day.</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Open Exposures</span>
        <span class="kpi-value" data-testid="summary-open-exposures"></span>
        <span class="kpi-help">Unresolved pairs.</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Current Day</span>
        <span class="kpi-value" data-testid="summary-day"></span>
        <span class="kpi-help">Latest accepted day.</span>
      </article>
    </section>

    <section class="panel" aria-label="Open exposures">
      <div class="panel-toolbar">
        <div class="panel-title-wrap">
          <h2 class="panel-title">Open Exposures</h2>
          <p id="exposures-count-caption" class="panel-subtitle">Up to 50 exposures ordered by deployment and advisory.</p>
        </div>

        <div class="toolbar-controls">
          <div class="filter-group">
            <label for="eco-select">Ecosystem</label>
            <select id="eco-select" data-testid="exposures-ecosystem">
              <option value="">All ecosystems</option>
              <option value="plain">plain</option>
              <option value="wren">wren</option>
              <option value="heron">heron</option>
              <option value="crane">crane</option>
            </select>
          </div>
          <button id="refresh-btn" data-testid="dashboard-refresh" type="button" class="btn btn-secondary">
            Refresh
          </button>
        </div>
      </div>

      <div id="exposures-notice" class="notice-bar" hidden>
        Showing the first 50 matching exposures; additional exposures exist. Narrow by ecosystem to inspect specific stacks.
      </div>

      <div id="table-wrap" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Deployment / Advisory</th>
              <th scope="col">Package</th>
              <th scope="col">Version</th>
              <th scope="col">Fix-by Day</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody id="exposures-body" data-testid="exposures"></tbody>
        </table>
      </div>

      <div id="exposures-empty" class="empty-state" hidden></div>
    </section>
  </main>
</div>

<script>
(function () {
  'use strict';

  const PLAIN_INT_RE = /^-?(0|[1-9][0-9]*)$/;
  let supportsReviverSource = false;
  try {
    JSON.parse('1', function (_k, _v, ctx) {
      if (ctx && ctx.source === '1') supportsReviverSource = true;
      return 1;
    });
  } catch (_) {
    supportsReviverSource = false;
  }

  function parseExactJson(text) {
    if (supportsReviverSource) {
      return JSON.parse(text, function (_k, v, ctx) {
        if (typeof v === 'number' && ctx && typeof ctx.source === 'string' && PLAIN_INT_RE.test(ctx.source)) {
          return ctx.source;
        }
        return v;
      });
    }
    const quoted = text.replace(
      /"(?:\\.|[^"\\])*"|:\s*(-?(?:0|[1-9][0-9]*))(?=[,}\]\s])/g,
      function (match, num) {
        return num !== undefined ? ': "' + num + '"' : match;
      }
    );
    return JSON.parse(quoted);
  }

  const topbar = document.getElementById('topbar');
  const form = document.getElementById('token-form');
  const tokenInput = document.getElementById('token-input');
  const openBtn = document.getElementById('open-btn');
  const refreshBtn = document.getElementById('refresh-btn');
  const ecoSelect = document.getElementById('eco-select');
  const errorBox = document.getElementById('error-box');
  const statusLine = document.getElementById('status-line');
  const fleetView = document.getElementById('fleet-view');
  const attentionBanner = document.getElementById('attention-banner');
  const cardExploited = document.getElementById('card-exploited');
  const cardOverdue = document.getElementById('card-overdue');

  const summaryDayEl = document.querySelector('[data-testid="summary-day"]');
  const summaryOpenEl = document.querySelector('[data-testid="summary-open-exposures"]');
  const summaryOverdueEl = document.querySelector('[data-testid="summary-overdue"]');
  const summaryExploitedEl = document.querySelector('[data-testid="summary-exploited-open"]');
  const summaryRiskEl = document.querySelector('[data-testid="summary-risk"]');

  const exposuresNotice = document.getElementById('exposures-notice');
  const exposuresEmpty = document.getElementById('exposures-empty');
  const exposuresCaption = document.getElementById('exposures-count-caption');
  const exposuresBody = document.getElementById('exposures-body');

  let activeToken = '';
  let hasOpened = false;
  let loadSeq = 0;
  let activeController = null;

  function setBusy(busy) {
    openBtn.disabled = busy;
    refreshBtn.disabled = busy;
    ecoSelect.disabled = busy;
    openBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function clearFleet() {
    fleetView.hidden = true;
    topbar.classList.remove('is-open');
    ecoSelect.value = '';
    summaryDayEl.textContent = '';
    summaryOpenEl.textContent = '';
    summaryOverdueEl.textContent = '';
    summaryExploitedEl.textContent = '';
    summaryRiskEl.textContent = '';
    exposuresBody.textContent = '';
    exposuresNotice.hidden = true;
    exposuresEmpty.hidden = true;
    attentionBanner.textContent = '';
  }

  function showError(message) {
    const wasOpen = hasOpened;
    hasOpened = false;
    activeToken = '';
    clearFleet();
    errorBox.textContent = message;
    errorBox.hidden = false;
    statusLine.textContent = wasOpen ? 'Fleet view closed.' : '';
  }

  function hideError() {
    errorBox.textContent = '';
    errorBox.hidden = true;
  }

  function isPositiveDecimal(str) {
    return typeof str === 'string' && /^[1-9][0-9]*$/.test(str);
  }

  function renderSummary(summary) {
    const dayStr = String(summary.day);
    const openStr = String(summary.open_exposures);
    const overdueStr = String(summary.overdue);
    const exploitedStr = String(summary.exploited_open);
    const riskStr = String(summary.risk);

    summaryDayEl.textContent = dayStr;
    summaryOpenEl.textContent = openStr;
    summaryOverdueEl.textContent = overdueStr;
    summaryExploitedEl.textContent = exploitedStr;
    summaryRiskEl.textContent = riskStr;

    const hasExploited = isPositiveDecimal(exploitedStr);
    const hasOverdue = isPositiveDecimal(overdueStr);
    const hasOpen = isPositiveDecimal(openStr);

    cardExploited.className = hasExploited ? 'kpi-card emphasis-danger' : 'kpi-card';
    cardOverdue.className = hasOverdue ? 'kpi-card emphasis-warn' : 'kpi-card';

    if (hasExploited) {
      attentionBanner.className = 'attention-banner critical';
      attentionBanner.textContent =
        'Immediate attention required: ' +
        exploitedStr +
        ' exploited open exposure' +
        (exploitedStr === '1' ? '' : 's') +
        (hasOverdue ? ' and ' + overdueStr + ' overdue.' : '.');
    } else if (hasOverdue) {
      attentionBanner.className = 'attention-banner warning';
      attentionBanner.textContent =
        'SLA attention needed: ' +
        overdueStr +
        ' overdue exposure' +
        (overdueStr === '1' ? '' : 's') +
        ' past fix-by day.';
    } else if (hasOpen) {
      attentionBanner.className = 'attention-banner calm';
      attentionBanner.textContent =
        openStr + ' open exposure' + (openStr === '1' ? '' : 's') + ' tracked within SLA; none exploited or overdue.';
    } else {
      attentionBanner.className = 'attention-banner calm';
      attentionBanner.textContent = 'All clear: no open exposures across the fleet on day ' + dayStr + '.';
    }
  }

  function renderExposures(payload, ecosystem) {
    const rows = Array.isArray(payload.exposures) ? payload.exposures : [];
    const hasMore = Boolean(payload.has_more);

    exposuresBody.textContent = '';

    if (rows.length === 0) {
      exposuresNotice.hidden = true;
      exposuresEmpty.hidden = false;
      exposuresEmpty.textContent = ecosystem
        ? 'No open exposures found for ecosystem "' + ecosystem + '".'
        : 'No open exposures across the fleet.';
      exposuresCaption.textContent = ecosystem
        ? 'Filtered to ecosystem: ' + ecosystem + ' (0 shown).'
        : 'Showing 0 exposures.';
      return;
    }

    exposuresEmpty.hidden = true;
    exposuresNotice.hidden = !hasMore;
    exposuresCaption.textContent =
      'Showing ' +
      rows.length +
      (hasMore ? ' (capped at first 50)' : '') +
      (ecosystem ? ' in ecosystem "' + ecosystem + '"' : ' across all ecosystems') +
      '.';

    const frag = document.createDocumentFragment();
    for (let i = 0; i < rows.length; i++) {
      const exp = rows[i];
      const baseId = 'exposure-' + exp.deployment_id + '/' + exp.advisory_id;

      const tr = document.createElement('tr');
      tr.setAttribute('data-testid', baseId);

      // Column 1: Deployment / Advisory
      const tdId = document.createElement('td');
      tdId.setAttribute('data-label', 'Deployment / Advisory');
      const idWrap = document.createElement('div');
      const depEl = document.createElement('div');
      depEl.className = 'dep-id';
      depEl.textContent = String(exp.deployment_id);
      const advEl = document.createElement('div');
      advEl.className = 'adv-id';
      advEl.textContent = String(exp.advisory_id);
      idWrap.appendChild(depEl);
      idWrap.appendChild(advEl);
      tdId.appendChild(idWrap);
      tr.appendChild(tdId);

      // Column 2: Ecosystem + Package (plus supplemental via reachability)
      const tdPkg = document.createElement('td');
      tdPkg.setAttribute('data-label', 'Package');
      const pkgWrap = document.createElement('div');
      const pkgSpan = document.createElement('span');
      pkgSpan.className = 'mono';
      pkgSpan.setAttribute('data-testid', baseId + '-package');
      pkgSpan.textContent = String(exp.ecosystem) + ' ' + String(exp.package);
      pkgWrap.appendChild(pkgSpan);
      if (Array.isArray(exp.via)) {
        const viaEl = document.createElement('div');
        viaEl.className = 'via-meta';
        viaEl.textContent = exp.via.length > 0 ? 'via: ' + exp.via.join(', ') : 'via: none';
        pkgWrap.appendChild(viaEl);
      }
      tdPkg.appendChild(pkgWrap);
      tr.appendChild(tdPkg);

      // Column 3: Version
      const tdVer = document.createElement('td');
      tdVer.setAttribute('data-label', 'Version');
      const verSpan = document.createElement('span');
      verSpan.className = 'mono';
      verSpan.setAttribute('data-testid', baseId + '-version');
      verSpan.textContent = String(exp.version);
      tdVer.appendChild(verSpan);
      tr.appendChild(tdVer);

      // Column 4: Fix-by Day
      const tdDue = document.createElement('td');
      tdDue.setAttribute('data-label', 'Fix-by Day');
      const dueSpan = document.createElement('span');
      dueSpan.className = 'num mono';
      dueSpan.setAttribute('data-testid', baseId + '-due');
      dueSpan.textContent = String(exp.fix_by);
      tdDue.appendChild(dueSpan);
      tr.appendChild(tdDue);

      // Column 5: State
      const tdState = document.createElement('td');
      tdState.setAttribute('data-label', 'State');
      const stateWrap = document.createElement('div');
      stateWrap.className = 'state-cell';

      const stateText = exp.exploited ? 'exploited' : exp.overdue ? 'overdue' : 'open';
      const stateSpan = document.createElement('span');
      stateSpan.className = 'badge badge-' + stateText;
      stateSpan.setAttribute('data-testid', baseId + '-state');
      stateSpan.textContent = stateText;
      stateWrap.appendChild(stateSpan);

      if (exp.exploited && exp.overdue) {
        const subBadge = document.createElement('span');
        subBadge.className = 'badge badge-sub';
        subBadge.textContent = '+ overdue';
        stateWrap.appendChild(subBadge);
      }

      if (exp.accepted_until !== null && exp.accepted_until !== undefined) {
        const acceptedBadge = document.createElement('span');
        acceptedBadge.className = 'badge badge-accepted';
        acceptedBadge.setAttribute('data-testid', baseId + '-accepted');
        acceptedBadge.textContent = 'risk accepted until day ' + String(exp.accepted_until);
        stateWrap.appendChild(acceptedBadge);
      }

      tdState.appendChild(stateWrap);
      tr.appendChild(tdState);

      frag.appendChild(tr);
    }

    exposuresBody.appendChild(frag);
  }

  async function fetchFleet(token, ecosystem) {
    const seq = ++loadSeq;
    if (activeController) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;

    hideError();
    setBusy(true);
    statusLine.textContent = 'Loading fleet summary and exposures...';

    const expUrl = ecosystem
      ? '/exposures?limit=50&ecosystem=' + encodeURIComponent(ecosystem)
      : '/exposures?limit=50';

    const headers = { Authorization: 'Bearer ' + token };

    try {
      const responses = await Promise.all([
        fetch('/summary', { method: 'GET', headers: headers, cache: 'no-store', signal: controller.signal }),
        fetch(expUrl, { method: 'GET', headers: headers, cache: 'no-store', signal: controller.signal }),
      ]);

      if (seq !== loadSeq) return;

      const sumRes = responses[0];
      const expRes = responses[1];

      if (sumRes.status === 401 || sumRes.status === 403 || expRes.status === 401 || expRes.status === 403) {
        showError('Access denied: provide a valid, active operations token.');
        return;
      }

      if (!sumRes.ok || !expRes.ok) {
        const code = !sumRes.ok ? sumRes.status : expRes.status;
        showError('Service error (HTTP ' + code + '). Please retry in a moment.');
        return;
      }

      const texts = await Promise.all([sumRes.text(), expRes.text()]);
      if (seq !== loadSeq) return;

      const summary = parseExactJson(texts[0]);
      const exposures = parseExactJson(texts[1]);

      activeToken = token;
      hasOpened = true;
      hideError();
      renderSummary(summary);
      renderExposures(exposures, ecosystem);
      topbar.classList.add('is-open');
      fleetView.hidden = false;
      statusLine.textContent = 'Fleet view loaded for day ' + String(summary.day) + '.';
    } catch (err) {
      if (seq !== loadSeq) return;
      if (err && err.name === 'AbortError') return;
      showError('Connection error: unable to reach the service. Check network connectivity and retry.');
    } finally {
      if (seq === loadSeq) {
        setBusy(false);
        if (activeController === controller) {
          activeController = null;
        }
      }
    }
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    const token = tokenInput.value.trim();
    if (!token) {
      loadSeq++;
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
      setBusy(false);
      showError('Enter an operations token to open the dashboard.');
      return;
    }
    fetchFleet(token, ecoSelect.value);
  });

  refreshBtn.addEventListener('click', function () {
    if (!activeToken) {
      showError('Enter an operations token to open the dashboard.');
      return;
    }
    fetchFleet(activeToken, ecoSelect.value);
  });

  ecoSelect.addEventListener('change', function () {
    if (!activeToken) return;
    fetchFleet(activeToken, ecoSelect.value);
  });
})();
</script>
</body>
</html>
`;
