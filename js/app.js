/**
 * Revit QA/QC Dashboard — UI & Visualization Controller
 */
(function () {
  'use strict';

  const parser = window.QAQCParser;
  const PAGE_SIZE = 12;

  const state = {
    dataset: null,
    activeTab: 'overview',
    filters: {
      search: '',
      discipline: 'All',
      level: 'All',
      severity: 'All',
      category: 'All',
    },
    sort: {
      key: 'severity',
      dir: 'asc',
    },
    page: 1,
    selectedIssue: null,
    dragDepth: 0,
  };

  const SEVERITY_RANK = { Critical: 0, Warning: 1, Info: 2 };

  const $ = (id) => document.getElementById(id);

  function escapeHTML(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, isError = false) {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast' + (isError ? ' error' : '');
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function formatDate(iso) {
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return String(iso);
    }
  }

  /* ------------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------------ */
  function initTheme() {
    const saved = localStorage.getItem('qaqc-theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('qaqc-theme', theme);
    const btn = $('themeToggleBtn');
    if (btn) {
      btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      btn.setAttribute('title', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      btn.innerHTML =
        theme === 'dark'
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
    }
  }

  /* ------------------------------------------------------------------------
     Data Filtering & Sorting
     ------------------------------------------------------------------------ */
  function getFilteredIssues() {
    const issues = state.dataset ? state.dataset.issues : [];
    const { search, discipline, level, severity, category } = state.filters;
    const q = search.trim().toLowerCase();

    return issues.filter((i) => {
      if (discipline !== 'All' && i.discipline !== discipline) return false;
      if (level !== 'All' && i.level !== level) return false;
      if (severity !== 'All' && i.severity !== severity) return false;
      if (category !== 'All' && i.category !== category) return false;
      if (q) {
        const hay = `${i.id} ${i.category} ${i.discipline} ${i.level} ${i.elementId} ${i.familyType} ${i.check} ${i.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredSheets() {
    const sheets = state.dataset ? state.dataset.sheets : [];
    const { search, discipline } = state.filters;
    const q = search.trim().toLowerCase();

    return sheets.filter((s) => {
      if (discipline !== 'All' && s.discipline !== discipline) return false;
      if (q) {
        const hay = `${s.number} ${s.name} ${s.discipline} ${s.drawnBy} ${s.checkedBy} ${s.revision}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function sortIssues(list) {
    const { key, dir } = state.sort;
    const mult = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (key === 'severity') {
        const diff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
        return diff !== 0 ? diff * mult : a.id.localeCompare(b.id);
      }
      const av = String(a[key] || '');
      const bv = String(b[key] || '');
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * mult;
    });
  }

  /* ------------------------------------------------------------------------
     Populate Select Filters
     ------------------------------------------------------------------------ */
  function populateFilterOptions() {
    const issues = state.dataset.issues;
    const sheets = state.dataset.sheets || [];
    const disciplines = Array.from(new Set([...issues.map((i) => i.discipline), ...sheets.map((s) => s.discipline)])).sort();
    const levels = Array.from(new Set(issues.map((i) => i.level))).sort();
    const categories = Array.from(new Set(issues.map((i) => i.category))).sort();

    fillSelect($('filterDiscipline'), disciplines, state.filters.discipline, 'All Disciplines');
    fillSelect($('filterLevel'), levels, state.filters.level, 'All Levels');
    fillSelect($('filterCategory'), categories, state.filters.category, 'All Categories');
  }

  function fillSelect(el, items, current, allLabel) {
    const validCurrent = items.includes(current) ? current : 'All';
    el.innerHTML =
      `<option value="All">${escapeHTML(allLabel)}</option>` +
      items.map((item) => `<option value="${escapeHTML(item)}"${item === validCurrent ? ' selected' : ''}>${escapeHTML(item)}</option>`).join('');
    if (validCurrent !== current && el.id === 'filterDiscipline') state.filters.discipline = 'All';
    if (validCurrent !== current && el.id === 'filterLevel') state.filters.level = 'All';
    if (validCurrent !== current && el.id === 'filterCategory') state.filters.category = 'All';
  }

  /* ------------------------------------------------------------------------
     Render Functions
     ------------------------------------------------------------------------ */
  function renderHeader() {
    const { meta, issues, sheets } = state.dataset;
    $('projectTitle').textContent = meta.projectName || 'Revit QA/QC';
    $('modelNameLabel').textContent = meta.modelName || 'model.rvt';
    $('revitVersionLabel').textContent = meta.revitVersion || 'Unknown';
    $('exportDateLabel').textContent = `Exported ${formatDate(meta.exportedAt)}`;
    $('issuesTabCount').textContent = issues.length;
    $('sheetsTabCount').textContent = sheets.length;
    $('sourceSummaryLabel').textContent = `${meta.totalElements.toLocaleString()} elements audited`;
  }

  function renderKPIs(metrics) {
    const { meta } = state.dataset;
    const score = metrics.healthScore;
    const r = 32;
    const c = 2 * Math.PI * r;
    const dashOffset = c * (1 - score / 100);
    const strokeVar =
      metrics.gradeClass === 'pass'
        ? 'var(--pass)'
        : metrics.gradeClass === 'info'
          ? 'var(--accent)'
          : metrics.gradeClass === 'warning'
            ? 'var(--warn)'
            : 'var(--critical)';

    $('scoreRingFill').setAttribute('stroke', strokeVar);
    $('scoreRingFill').setAttribute('stroke-dasharray', c.toFixed(2));
    $('scoreRingFill').setAttribute('stroke-dashoffset', dashOffset.toFixed(2));
    $('scoreRingValue').textContent = score;
    $('scoreGradeBadge').className = `badge badge-${metrics.gradeClass}`;
    $('scoreGradeBadge').textContent = `Grade ${metrics.grade} · ${metrics.gradeLabel}`;
    $('scoreSubText').textContent = `${metrics.totalIssues} active findings`;

    $('kpiCritical').textContent = metrics.bySeverity.Critical;
    $('kpiCriticalSub').textContent = `${metrics.bySeverity.Warning} warnings · ${metrics.bySeverity.Info} info`;

    $('kpiMissingParams').textContent = metrics.missingParams;
    $('kpiMissingSub').textContent = 'Blank required metadata fields';

    $('kpiRoomDup').textContent = metrics.roomIssues + metrics.duplicateMarks;
    $('kpiRoomDupSub').textContent = `${metrics.roomIssues} room issues · ${metrics.duplicateMarks} duplicate marks`;

    const sheetCount = (state.dataset.sheets || []).length;
    $('kpiUnplaced').textContent = meta.unplacedViews;
    $('kpiUnplacedSub').textContent = sheetCount ? `${sheetCount} sheets audited` : 'From model snapshot';
  }

  function renderCategoryBars(metrics) {
    const container = $('categoryBars');
    const entries = Object.entries(metrics.byCategory).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      container.innerHTML = '<div class="empty-state">No issues match the current filters.</div>';
      return;
    }
    const max = entries[0][1] || 1;
    container.innerHTML = entries
      .slice(0, 8)
      .map(([cat, count]) => {
        const pct = Math.max(6, Math.round((count / max) * 100));
        const activeColor = state.filters.category === cat ? 'var(--accent-hover)' : 'var(--chart-1)';
        return `
          <div class="bar-row" data-category="${escapeHTML(cat)}" title="Filter by ${escapeHTML(cat)}">
            <span class="bar-label">${escapeHTML(cat)}</span>
            <div class="bar-track">
              <div class="bar-fill" style="width:${pct}%;background:${activeColor}"></div>
            </div>
            <span class="bar-value mono">${count}</span>
          </div>`;
      })
      .join('');

    container.querySelectorAll('.bar-row').forEach((row) => {
      row.addEventListener('click', () => {
        const cat = row.getAttribute('data-category');
        state.filters.category = state.filters.category === cat ? 'All' : cat;
        $('filterCategory').value = state.filters.category;
        state.page = 1;
        renderAll();
      });
    });
  }

  function renderSeverityDonut(metrics) {
    const total = metrics.totalIssues || 0;
    const segments = [
      { label: 'Critical', value: metrics.bySeverity.Critical, color: 'var(--critical)' },
      { label: 'Warning', value: metrics.bySeverity.Warning, color: 'var(--warn)' },
      { label: 'Info', value: metrics.bySeverity.Info, color: 'var(--info)' },
    ];

    const r = 64;
    const circumference = 2 * Math.PI * r;
    let offset = 0;

    const svgCircles =
      total === 0
        ? `<circle cx="85" cy="85" r="${r}" fill="none" stroke="var(--surface-hover)" stroke-width="20"/>`
        : segments
            .map((seg) => {
              if (!seg.value) return '';
              const frac = seg.value / total;
              const dash = frac * circumference;
              const circle = `<circle cx="85" cy="85" r="${r}" fill="none" stroke="${seg.color}" stroke-width="20" stroke-dasharray="${dash.toFixed(2)} ${circumference.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 85 85)"/>`;
              offset += dash;
              return circle;
            })
            .join('');

    $('severityDonutSvg').innerHTML = svgCircles;
    $('donutTotalValue').textContent = total;
    $('severityLegend').innerHTML = segments
      .map((seg) => {
        const pct = total ? Math.round((seg.value / total) * 100) : 0;
        return `
          <div class="legend-item">
            <span class="legend-left">
              <span class="legend-swatch" style="background:${seg.color}"></span>
              <span>${seg.label}</span>
            </span>
            <span class="legend-val mono">${seg.value} <span style="color:var(--text-muted);font-weight:400">(${pct}%)</span></span>
          </div>`;
      })
      .join('');
  }

  function renderDisciplineChart(issues) {
    const container = $('disciplineChartWrap');
    const grouped = {};
    for (const i of issues) {
      if (!grouped[i.discipline]) grouped[i.discipline] = { Critical: 0, Warning: 0, Info: 0, total: 0 };
      grouped[i.discipline][i.severity] = (grouped[i.discipline][i.severity] || 0) + 1;
      grouped[i.discipline].total++;
    }
    const entries = Object.entries(grouped).sort((a, b) => b[1].total - a[1].total);
    if (!entries.length) {
      container.innerHTML = '<div class="empty-state">No discipline data to display.</div>';
      return;
    }

    const w = 560;
    const h = 230;
    const pad = { top: 18, right: 16, bottom: 38, left: 36 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const rawMax = Math.max(...entries.map((e) => e[1].total), 1);
    const ticks = 4;
    const step = Math.max(1, Math.ceil(rawMax / ticks));
    const maxVal = step * ticks;
    const barSlot = plotW / entries.length;
    const barW = Math.min(46, barSlot * 0.56);

    let grid = '';
    for (let t = 0; t <= ticks; t++) {
      const val = t * step;
      const y = pad.top + plotH - (val / maxVal) * plotH;
      grid += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="var(--chart-grid)" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${val}</text>`;
    }

    const bars = entries
      .map(([disc, counts], idx) => {
        const x = pad.left + idx * barSlot + (barSlot - barW) / 2;
        let currentY = pad.top + plotH;
        const order = [
          { key: 'Critical', color: 'var(--critical)' },
          { key: 'Warning', color: 'var(--warn)' },
          { key: 'Info', color: 'var(--info)' },
        ];
        let rects = '';
        for (const s of order) {
          const v = counts[s.key] || 0;
          if (!v) continue;
          const bh = (v / maxVal) * plotH;
          currentY -= bh;
          rects += `<rect x="${x}" y="${currentY}" width="${barW}" height="${bh}" rx="2" fill="${s.color}"><title>${escapeHTML(disc)} — ${s.key}: ${v}</title></rect>`;
        }
        const shortLabel = disc.length > 14 ? disc.slice(0, 13) + '…' : disc;
        return (
          rects +
          `<text x="${x + barW / 2}" y="${pad.top + plotH + 18}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">${escapeHTML(shortLabel)}</text>` +
          `<text x="${x + barW / 2}" y="${Math.max(pad.top - 4, currentY - 6)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${counts.total}</text>`
        );
      })
      .join('');

    container.innerHTML = `<svg class="svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Issues by discipline">${grid}${bars}</svg>`;
  }

  function renderTrendChart() {
    const container = $('trendChartWrap');
    const history = state.dataset.history || [];
    if (history.length < 2) {
      container.innerHTML = '<div class="empty-state">Trend line appears when the snapshot includes 2 or more history points.</div>';
      return;
    }

    const w = 480;
    const h = 230;
    const pad = { top: 20, right: 20, bottom: 38, left: 36 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const minY = 40;
    const maxY = 100;

    let grid = '';
    [40, 60, 80, 100].forEach((val) => {
      const y = pad.top + plotH - ((val - minY) / (maxY - minY)) * plotH;
      grid += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="var(--chart-grid)" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${val}</text>`;
    });

    const pts = history.map((pt, i) => {
      const x = pad.left + (i / (history.length - 1)) * plotW;
      const clamped = Math.max(minY, Math.min(maxY, Number(pt.score) || 0));
      const y = pad.top + plotH - ((clamped - minY) / (maxY - minY)) * plotH;
      return { x, y, ...pt };
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${pad.top + plotH} L${pts[0].x.toFixed(1)},${pad.top + plotH} Z`;

    const dots = pts
      .map(
        (p) => `
        <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.5">
          <title>${escapeHTML(p.date)}: Score ${p.score} (${p.critical ?? 0} critical)</title>
        </circle>
        <text x="${p.x}" y="${p.y - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${p.score}</text>
        <text x="${p.x}" y="${pad.top + plotH + 18}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">${escapeHTML(p.date)}</text>`
      )
      .join('');

    container.innerHTML = `
      <svg class="svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Health score trend">
        <defs>
          <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${grid}
        <path d="${areaPath}" fill="url(#trendGrad)"/>
        <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>`;
  }

  function renderIssuesTable(filtered) {
    const sorted = sortIssues(filtered);
    const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = sorted.slice(start, start + PAGE_SIZE);

    document.querySelectorAll('#issuesTable thead th.sortable').forEach((th) => {
      const k = th.getAttribute('data-sort');
      th.classList.toggle('sorted', k === state.sort.key);
      const arrow = th.querySelector('.sort-arrow');
      if (arrow) {
        arrow.textContent = k === state.sort.key ? (state.sort.dir === 'asc' ? '▲' : '▼') : '↕';
      }
    });

    const tbody = $('issuesTableBody');
    if (!pageItems.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state">No issues match the current filters. Try resetting filters or importing a new report.</div></td></tr>`;
    } else {
      tbody.innerHTML = pageItems
        .map((i) => {
          const sevClass = i.severity === 'Critical' ? 'critical' : i.severity === 'Warning' ? 'warning' : 'info';
          return `
            <tr class="clickable" data-issue-id="${escapeHTML(i.id)}">
              <td><span class="badge badge-${sevClass}">${escapeHTML(i.severity)}</span></td>
              <td class="mono">${escapeHTML(i.elementId)}</td>
              <td>${escapeHTML(i.category)}</td>
              <td>${escapeHTML(i.discipline)}</td>
              <td>${escapeHTML(i.level)}</td>
              <td><strong>${escapeHTML(i.check)}</strong></td>
              <td class="cell-detail">${escapeHTML(i.familyType)}</td>
            </tr>`;
        })
        .join('');

      tbody.querySelectorAll('tr[data-issue-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const id = row.getAttribute('data-issue-id');
          const issue = state.dataset.issues.find((x) => x.id === id);
          if (issue) openDrawer(issue);
        });
      });
    }

    const showingFrom = sorted.length ? start + 1 : 0;
    const showingTo = Math.min(start + PAGE_SIZE, sorted.length);
    $('tableRangeLabel').textContent = `Showing ${showingFrom}–${showingTo} of ${sorted.length} issues`;
    $('pageIndicator').textContent = `Page ${state.page} / ${totalPages}`;
    $('prevPageBtn').disabled = state.page <= 1;
    $('nextPageBtn').disabled = state.page >= totalPages;
  }

  function renderSheetsTab() {
    const sheets = getFilteredSheets();
    const total = sheets.length;
    const compliant = sheets.filter((s) => s.namingCompliant).length;
    const missingMeta = sheets.filter((s) => s.missingFields.length > 0).length;
    const totalViews = sheets.reduce((sum, s) => sum + (s.viewsCount || 0), 0);

    $('sheetsTotalKpi').textContent = total;
    $('sheetsComplianceKpi').textContent = total ? `${Math.round((compliant / total) * 100)}%` : '—';
    $('sheetsMissingKpi').textContent = missingMeta;
    $('sheetsViewsKpi').textContent = totalViews;

    const tbody = $('sheetsTableBody');
    if (!sheets.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state">No sheet records found. Import a pyRevit JSON snapshot to audit sheets.</div></td></tr>`;
      return;
    }

    tbody.innerHTML = sheets
      .map((s) => {
        const namingBadge = s.namingCompliant
          ? '<span class="badge badge-pass">Compliant</span>'
          : '<span class="badge badge-warning">Non-Compliant</span>';
        const missingBadge =
          s.missingFields.length === 0
            ? '<span class="badge badge-pass">Complete</span>'
            : `<span class="badge badge-critical">Missing: ${escapeHTML(s.missingFields.join(', '))}</span>`;
        return `
          <tr>
            <td class="mono"><strong>${escapeHTML(s.number)}</strong></td>
            <td>${escapeHTML(s.name)}</td>
            <td>${escapeHTML(s.discipline)}</td>
            <td class="mono">${escapeHTML(s.revision || '—')}</td>
            <td class="mono">${s.viewsCount}</td>
            <td>${namingBadge}</td>
            <td>${missingBadge}</td>
          </tr>`;
      })
      .join('');
  }

  function renderAll() {
    if (!state.dataset) return;
    renderHeader();
    const filtered = getFilteredIssues();
    const metrics = parser.computeMetrics(filtered, state.dataset.meta);
    renderKPIs(metrics);
    renderCategoryBars(metrics);
    renderSeverityDonut(metrics);
    renderDisciplineChart(filtered);
    renderTrendChart();
    renderIssuesTable(filtered);
    renderSheetsTab();

    document.querySelectorAll('.pill-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-severity') === state.filters.severity);
    });
  }

  /* ------------------------------------------------------------------------
     Drawer
     ------------------------------------------------------------------------ */
  function openDrawer(issue) {
    state.selectedIssue = issue;
    const sevClass = issue.severity === 'Critical' ? 'critical' : issue.severity === 'Warning' ? 'warning' : 'info';
    $('drawerSeverity').className = `badge badge-${sevClass}`;
    $('drawerSeverity').textContent = issue.severity;
    $('drawerTitle').textContent = issue.check;
    $('drawerElementId').textContent = issue.elementId;
    $('drawerCategory').textContent = issue.category;
    $('drawerDiscipline').textContent = issue.discipline;
    $('drawerLevel').textContent = issue.level;
    $('drawerFamilyType').textContent = issue.familyType;
    $('drawerStatus').textContent = issue.status;
    $('drawerMessage').textContent = issue.message;
    $('drawerRecommendation').textContent = issue.recommendation;

    $('drawerBackdrop').classList.add('open');
    $('issueDrawer').classList.add('open');
    $('issueDrawer').setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    $('drawerBackdrop').classList.remove('open');
    $('issueDrawer').classList.remove('open');
    $('issueDrawer').setAttribute('aria-hidden', 'true');
  }

  /* ------------------------------------------------------------------------
     File Import
     ------------------------------------------------------------------------ */
  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const next = parser.parseDataset(String(reader.result || ''), file.name);
        state.dataset = next;
        state.filters = { search: '', discipline: 'All', level: 'All', severity: 'All', category: 'All' };
        $('searchInput').value = '';
        state.page = 1;
        populateFilterOptions();
        renderAll();
        showToast(`Loaded ${next.issues.length} issues from ${file.name}`);
      } catch (err) {
        showToast(err.message || 'Could not parse imported file.', true);
      }
    };
    reader.onerror = () => showToast('Failed to read file.', true);
    reader.readAsText(file);
  }

  /* ------------------------------------------------------------------------
     Tabs & Events
     ------------------------------------------------------------------------ */
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.getAttribute('data-tab') === tabName));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    const showFilters = tabName !== 'exporter';
    $('globalFilterBar').style.display = showFilters ? 'flex' : 'none';
  }

  function bindEvents() {
    $('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    $('searchInput').addEventListener('input', (e) => {
      state.filters.search = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('filterDiscipline').addEventListener('change', (e) => {
      state.filters.discipline = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('filterLevel').addEventListener('change', (e) => {
      state.filters.level = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('filterCategory').addEventListener('change', (e) => {
      state.filters.category = e.target.value;
      state.page = 1;
      renderAll();
    });

    document.querySelectorAll('.pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.severity = btn.getAttribute('data-severity');
        state.page = 1;
        renderAll();
      });
    });

    $('resetFiltersBtn').addEventListener('click', () => {
      state.filters = { search: '', discipline: 'All', level: 'All', severity: 'All', category: 'All' };
      $('searchInput').value = '';
      $('filterDiscipline').value = 'All';
      $('filterLevel').value = 'All';
      $('filterCategory').value = 'All';
      state.page = 1;
      renderAll();
    });

    document.querySelectorAll('#issuesTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.sort.key === key) {
          state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort.key = key;
          state.sort.dir = 'asc';
        }
        renderIssuesTable(getFilteredIssues());
      });
    });

    $('prevPageBtn').addEventListener('click', () => {
      if (state.page > 1) {
        state.page--;
        renderIssuesTable(getFilteredIssues());
      }
    });

    $('nextPageBtn').addEventListener('click', () => {
      state.page++;
      renderIssuesTable(getFilteredIssues());
    });

    $('importBtn').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', (e) => {
      handleFile(e.target.files[0]);
      e.target.value = '';
    });

    $('exportCsvBtn').addEventListener('click', () => {
      const filtered = getFilteredIssues();
      const csv = parser.issuesToCSV(filtered);
      const modelSlug = (state.dataset.meta.modelName || 'revit-model').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
      downloadFile(`${modelSlug}_qaqc_report.csv`, csv, 'text/csv;charset=utf-8');
      showToast(`Exported ${filtered.length} issues to CSV`);
    });

    $('downloadSampleJsonBtn').addEventListener('click', () => {
      downloadFile('sample-revit-qaqc.json', JSON.stringify(window.SAMPLE_QAQC_DATA, null, 2), 'application/json');
      showToast('Downloaded sample-revit-qaqc.json');
    });

    $('closeDrawerBtn').addEventListener('click', closeDrawer);
    $('drawerBackdrop').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDrawer();
    });

    $('copyElementIdBtn').addEventListener('click', async () => {
      if (!state.selectedIssue) return;
      try {
        await navigator.clipboard.writeText(state.selectedIssue.elementId);
        showToast(`Copied Element ID ${state.selectedIssue.elementId} for Revit "Select by ID"`);
      } catch {
        showToast(`Element ID: ${state.selectedIssue.elementId}`);
      }
    });

    document.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = $(btn.getAttribute('data-copy-target'));
        if (!target) return;
        try {
          await navigator.clipboard.writeText(target.textContent);
          showToast('Copied to clipboard');
        } catch {
          showToast('Copy failed — select text manually', true);
        }
      });
    });

    // Global drag & drop import
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      state.dragDepth++;
      $('dropOverlay').classList.add('active');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) $('dropOverlay').classList.remove('active');
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      state.dragDepth = 0;
      $('dropOverlay').classList.remove('active');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleFile(file);
    });
  }

  function init() {
    initTheme();
    state.dataset = parser.parseDataset(window.SAMPLE_QAQC_DATA, 'sample-revit-qaqc.json');
    populateFilterOptions();
    bindEvents();
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
