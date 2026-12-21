# Revit QA/QC Dashboard & pyRevit Exporter

A zero-dependency, browser-based **Autodesk Revit QA/QC model health dashboard** paired with a **pyRevit exporter extension**. All imported JSON and CSV files are parsed locally in the browser—no backend or file uploads required.

**Live site:** <https://fayaz2495.github.io/>

## Features

- **Model Health Score (0–100)** with grade badge, critical/warning/info counts, missing parameters, room issues, duplicate marks, and unplaced views.
- **Interactive SVG Charts** — issues by category (click to cross-filter), severity donut, stacked discipline breakdown, and health score trend line.
- **Issues Explorer** — sortable, filterable, searchable table with pagination and a slide-over detail drawer featuring one-click **Copy Element ID** for Revit's *Select by ID*.
- **Sheets & Views Audit** — validates sheet numbering against `^[A-Z]{1,2}\d{3,4}(?:\.\d+)?$` and checks required title block fields (`Drawn By`, `Checked By`, `Revision`).
- **Drag-and-Drop Import / CSV Export** — loads pyRevit JSON snapshots (`.json`) or generic CSV warning/schedule exports (`.csv`) and exports filtered findings back to CSV.
- **Light & Dark Themes** — automatically respects system preference and persists your choice.

## Repository Structure

```text
Fayaz2495.github.io/
├── index.html                          # Dashboard UI (GitHub Pages entry point)
├── css/styles.css                      # Responsive light/dark design system
├── js/
│   ├── sample-data.js                  # Built-in sample Revit snapshot
│   ├── parser.js                       # CSV/JSON parser & QA/QC metrics engine
│   └── app.js                          # Charts, filters, table, drawer, import/export
├── data/sample-revit-qaqc.json         # Example JSON snapshot matching schema v1.0
├── pyrevit/
│   └── RevitQAQC.extension/
│       └── QAQC.tab/Export.panel/ExportDashboard.pushbutton/
│           ├── bundle.yaml             # Ribbon metadata
│           └── script.py               # pyRevit exporter (IronPython 2.7 / CPython 3)
└── scripts/
    ├── test_parser.mjs                 # Node unit tests for JS parser & scoring
    └── test_exporter.py                # Python unit tests for pyRevit audit logic
```

## Installing the pyRevit Exporter (Windows)

1. Copy `pyrevit/RevitQAQC.extension` into `%APPDATA%\pyRevit\Extensions\` (or add the `pyrevit` folder under **pyRevit → Settings → Custom Extension Directories**).
2. Reload pyRevit in Revit.
3. Click **QAQC → Export → Export Dashboard** to generate a `<model>_qaqc.json` snapshot.
4. Drag and drop the JSON file onto <https://fayaz2495.github.io/>.

## Running Tests Locally

```bash
node scripts/test_parser.mjs
python3 scripts/test_exporter.py
```

## Local Preview

```bash
python3 -m http.server 8000
# Open http://localhost:8000
```