/**
 * Revit QA/QC Parser & Metrics Engine
 * Works in both the browser (window.QAQCParser) and Node.js (CommonJS/ESM).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.QAQCParser = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VALID_SEVERITIES = ['Critical', 'Warning', 'Info'];
  const DEFAULT_SHEET_PATTERN = /^[A-Z]{1,2}\d{3,4}(?:\.\d+)?$/;

  /**
   * Parse an RFC-4180-compatible CSV string into an array of objects.
   */
  function parseCSV(text) {
    if (typeof text !== 'string') return [];
    const cleaned = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field.trim());
          field = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(field.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = [];
          field = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(field.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }

    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);

    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).map((vals) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = vals[idx] !== undefined ? vals[idx] : '';
      });
      return obj;
    });
  }

  function normalizeSeverity(value) {
    const v = String(value || '').trim().toLowerCase();
    if (v === 'critical' || v === 'error' || v === 'high' || v === 'fail') return 'Critical';
    if (v === 'warning' || v === 'warn' || v === 'medium') return 'Warning';
    if (v === 'info' || v === 'low' || v === 'note') return 'Info';
    return 'Warning';
  }

  function pickField(obj, candidates, fallback = '') {
    const keys = Object.keys(obj || {});
    for (const candidate of candidates) {
      const target = candidate.toLowerCase();
      const found = keys.find((k) => k.toLowerCase().replace(/[\s_-]+/g, '') === target.replace(/[\s_-]+/g, ''));
      if (found && obj[found] !== undefined && obj[found] !== null && String(obj[found]).trim() !== '') {
        return obj[found];
      }
    }
    return fallback;
  }

  function normalizeIssue(raw, index) {
    return {
      id: String(pickField(raw, ['id', 'issueId'], `ISS-${String(index + 1).padStart(3, '0')}`)),
      severity: normalizeSeverity(pickField(raw, ['severity', 'priority', 'levelOfSeverity'], 'Warning')),
      category: String(pickField(raw, ['category', 'checkCategory', 'revitCategory'], 'General')),
      discipline: String(pickField(raw, ['discipline', 'trade'], 'Architecture')),
      level: String(pickField(raw, ['level', 'storey', 'floor'], 'Unassigned')),
      elementId: String(pickField(raw, ['elementId', 'element_id', 'revitId', 'idRef'], '—')),
      familyType: String(pickField(raw, ['familyType', 'family', 'type', 'elementName'], 'Unknown')),
      check: String(pickField(raw, ['check', 'rule', 'parameter', 'issueType'], 'QA/QC Check')),
      message: String(pickField(raw, ['message', 'description', 'details', 'warning'], 'No description provided.')),
      recommendation: String(
        pickField(raw, ['recommendation', 'fix', 'resolution'], 'Inspect the element in Revit using Select by ID and correct the flagged property.')
      ),
      status: String(pickField(raw, ['status'], 'Open')),
    };
  }

  function normalizeSheet(raw) {
    const number = String(pickField(raw, ['number', 'sheetNumber', 'sheet_number'], '')).trim();
    const name = String(pickField(raw, ['name', 'sheetName', 'sheet_name'], '')).trim();
    const drawnBy = String(pickField(raw, ['drawnBy', 'drawn_by'], '')).trim();
    const checkedBy = String(pickField(raw, ['checkedBy', 'checked_by'], '')).trim();
    const revision = String(pickField(raw, ['revision', 'currentRevision'], '')).trim();
    const discipline = String(pickField(raw, ['discipline'], inferDiscipline(number))).trim();
    const viewsCount = Number(pickField(raw, ['viewsCount', 'views_count', 'viewCount'], 0)) || 0;
    const namingCompliant =
      typeof raw.namingCompliant === 'boolean'
        ? raw.namingCompliant
        : DEFAULT_SHEET_PATTERN.test(number);

    return {
      number,
      name,
      discipline,
      drawnBy,
      checkedBy,
      revision,
      viewsCount,
      namingCompliant,
      missingFields: getSheetMissingFields({ drawnBy, checkedBy, revision }),
    };
  }

  function getSheetMissingFields(sheet) {
    const missing = [];
    if (!sheet.drawnBy) missing.push('Drawn By');
    if (!sheet.checkedBy) missing.push('Checked By');
    if (!sheet.revision) missing.push('Revision');
    return missing;
  }

  function inferDiscipline(sheetNumber) {
    const prefix = String(sheetNumber || '').trim().toUpperCase().charAt(0);
    const map = {
      A: 'Architecture',
      S: 'Structure',
      M: 'Mechanical',
      E: 'Electrical',
      P: 'Plumbing',
      G: 'General',
      C: 'Civil',
    };
    return map[prefix] || 'General';
  }

  /**
   * Parse either a JSON string/object matching the pyRevit schema or a CSV string.
   */
  function parseDataset(input, sourceName) {
    let parsed;
    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (!trimmed) {
        throw new Error('The imported file is empty.');
      }
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          parsed = JSON.parse(trimmed);
        } catch (err) {
          throw new Error('Invalid JSON file: ' + err.message);
        }
      } else {
        const rows = parseCSV(trimmed);
        if (!rows.length) {
          throw new Error('No data rows found in the CSV file.');
        }
        return {
          meta: {
            projectName: sourceName ? sourceName.replace(/\.[^.]+$/, '') : 'Imported CSV Report',
            modelName: sourceName || 'import.csv',
            revitVersion: 'CSV Import',
            exportedAt: new Date().toISOString(),
            exportedBy: 'Browser CSV Import',
            totalElements: rows.length,
            unplacedViews: 0,
            duplicateMarks: rows.filter((r) => /duplicate/i.test(JSON.stringify(r))).length,
            unplacedRooms: rows.filter((r) => /unplaced.*room|redundant.*room/i.test(JSON.stringify(r))).length,
          },
          issues: rows.map(normalizeIssue),
          sheets: [],
          history: [],
        };
      }
    } else if (input && typeof input === 'object') {
      parsed = input;
    } else {
      throw new Error('Unsupported data format.');
    }

    if (Array.isArray(parsed)) {
      return {
        meta: {
          projectName: sourceName ? sourceName.replace(/\.[^.]+$/, '') : 'Imported JSON List',
          modelName: sourceName || 'import.json',
          revitVersion: 'JSON Import',
          exportedAt: new Date().toISOString(),
          exportedBy: 'Browser JSON Import',
          totalElements: parsed.length,
          unplacedViews: 0,
          duplicateMarks: 0,
          unplacedRooms: 0,
        },
        issues: parsed.map(normalizeIssue),
        sheets: [],
        history: [],
      };
    }

    if (!parsed.issues || !Array.isArray(parsed.issues)) {
      throw new Error('JSON snapshot must contain an "issues" array.');
    }

    const meta = parsed.meta || {};
    const issues = parsed.issues.map(normalizeIssue);
    const sheets = Array.isArray(parsed.sheets) ? parsed.sheets.map(normalizeSheet) : [];
    const history = Array.isArray(parsed.history) ? parsed.history : [];

    return {
      meta: {
        projectName: meta.projectName || 'Untitled Revit Project',
        modelName: meta.modelName || sourceName || 'model.rvt',
        revitVersion: meta.revitVersion || 'Unknown',
        exportedAt: meta.exportedAt || new Date().toISOString(),
        exportedBy: meta.exportedBy || 'pyRevit Exporter',
        totalElements: Number(meta.totalElements) || Math.max(issues.length * 40, 100),
        unplacedViews: Number(meta.unplacedViews) || 0,
        duplicateMarks:
          meta.duplicateMarks !== undefined
            ? Number(meta.duplicateMarks)
            : issues.filter((i) => /duplicate mark/i.test(i.check + ' ' + i.message)).length,
        unplacedRooms:
          meta.unplacedRooms !== undefined
            ? Number(meta.unplacedRooms)
            : issues.filter((i) => /unplaced|not placed|redundant/i.test(i.check + ' ' + i.message) && /room/i.test(i.category + ' ' + i.message)).length,
      },
      issues,
      sheets,
      history,
    };
  }

  /**
   * Compute aggregate QA/QC metrics and a 0-100 health score.
   */
  function computeMetrics(issues, meta) {
    const safeIssues = Array.isArray(issues) ? issues : [];
    const totalElements = Math.max(Number(meta && meta.totalElements) || 0, 1);

    const bySeverity = { Critical: 0, Warning: 0, Info: 0 };
    const byCategory = {};
    const byDiscipline = {};
    const byLevel = {};

    let missingParams = 0;
    let duplicateMarks = 0;
    let roomIssues = 0;

    for (const issue of safeIssues) {
      const sev = VALID_SEVERITIES.includes(issue.severity) ? issue.severity : 'Warning';
      bySeverity[sev]++;

      byCategory[issue.category] = (byCategory[issue.category] || 0) + 1;
      byDiscipline[issue.discipline] = (byDiscipline[issue.discipline] || 0) + 1;
      byLevel[issue.level] = (byLevel[issue.level] || 0) + 1;

      const text = (issue.check + ' ' + issue.message).toLowerCase();
      if (text.includes('missing') || text.includes('empty') || text.includes('blank')) {
        missingParams++;
      }
      if (text.includes('duplicate')) {
        duplicateMarks++;
      }
      if (issue.category.toLowerCase().includes('room') && (text.includes('unplaced') || text.includes('redundant') || text.includes('not enclosed'))) {
        roomIssues++;
      }
    }

    // Weighted penalty scaled gently against model size so large models aren't unfairly penalized.
    const weightedPenalty = bySeverity.Critical * 4.5 + bySeverity.Warning * 1.4 + bySeverity.Info * 0.35;
    const scaleFactor = Math.max(1, Math.log10(totalElements) / 3.2);
    const rawScore = Math.round(Math.max(0, Math.min(100, 100 - weightedPenalty / scaleFactor)));

    let grade = 'A';
    let gradeLabel = 'Healthy';
    let gradeClass = 'pass';
    if (rawScore < 60) {
      grade = 'D';
      gradeLabel = 'Needs Action';
      gradeClass = 'critical';
    } else if (rawScore < 75) {
      grade = 'C';
      gradeLabel = 'Fair';
      gradeClass = 'warning';
    } else if (rawScore < 90) {
      grade = 'B';
      gradeLabel = 'Good';
      gradeClass = 'info';
    }

    return {
      totalIssues: safeIssues.length,
      bySeverity,
      byCategory,
      byDiscipline,
      byLevel,
      missingParams,
      duplicateMarks,
      roomIssues,
      healthScore: rawScore,
      grade,
      gradeLabel,
      gradeClass,
    };
  }

  /**
   * Escape a CSV field value safely.
   */
  function escapeCSV(val) {
    const str = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  /**
   * Convert an array of issues to downloadable CSV text.
   */
  function issuesToCSV(issues) {
    const headers = [
      'ID',
      'Severity',
      'Category',
      'Discipline',
      'Level',
      'ElementId',
      'FamilyType',
      'Check',
      'Message',
      'Recommendation',
      'Status',
    ];
    const lines = [headers.join(',')];
    for (const i of issues || []) {
      lines.push(
        [
          i.id,
          i.severity,
          i.category,
          i.discipline,
          i.level,
          i.elementId,
          i.familyType,
          i.check,
          i.message,
          i.recommendation,
          i.status,
        ]
          .map(escapeCSV)
          .join(',')
      );
    }
    return lines.join('\n');
  }

  return {
    VALID_SEVERITIES,
    DEFAULT_SHEET_PATTERN,
    parseCSV,
    parseDataset,
    normalizeSeverity,
    normalizeIssue,
    normalizeSheet,
    computeMetrics,
    escapeCSV,
    issuesToCSV,
  };
});
