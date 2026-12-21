# -*- coding: utf-8 -*-
"""Export a Revit QA/QC model health snapshot to JSON for the web dashboard.

Compatible with pyRevit on IronPython 2.7 and CPython 3, and Revit 2021-2026+.
Drop the parent `RevitQAQC.extension` folder into %APPDATA%\\pyRevit\\Extensions
and reload pyRevit.
"""

import datetime
import json
import os
import re

SHEET_NUMBER_PATTERN = re.compile(r"^[A-Z]{1,2}\d{3,4}(?:\.\d+)?$")

CRITICAL_WARNING_KEYWORDS = (
    "identical instances",
    "overlap",
    "not enclosed",
    "duplicate",
    "slightly off axis",
    "cannot be made",
    "conflict",
)

DISCIPLINE_PREFIX_MAP = {
    "A": "Architecture",
    "S": "Structure",
    "M": "Mechanical",
    "E": "Electrical",
    "P": "Plumbing",
    "G": "General",
    "C": "Civil",
}


def get_element_id_value(element_id):
    """Return integer/string value compatible with Revit <=2023 and 2024+."""
    if element_id is None:
        return ""
    if hasattr(element_id, "Value"):
        return str(element_id.Value)
    if hasattr(element_id, "IntegerValue"):
        return str(element_id.IntegerValue)
    return str(element_id)


def safe_str(val, fallback=""):
    if val is None:
        return fallback
    try:
        text = str(val).strip()
        return text if text else fallback
    except Exception:
        return fallback


def infer_discipline_from_category(category_name):
    cat = safe_str(category_name).lower()
    if any(k in cat for k in ("structural", "rebar", "foundation")):
        return "Structure"
    if any(k in cat for k in ("duct", "mechanical", "air terminal", "hvac")):
        return "Mechanical"
    if any(k in cat for k in ("pipe", "plumbing", "sprinkler")):
        return "Plumbing"
    if any(k in cat for k in ("electrical", "lighting", "conduit", "cable tray", "panel")):
        return "Electrical"
    if any(k in cat for k in ("cad", "import")):
        return "General"
    return "Architecture"


def infer_discipline_from_sheet(sheet_number):
    num = safe_str(sheet_number).upper()
    if not num:
        return "General"
    return DISCIPLINE_PREFIX_MAP.get(num[0], "General")


def classify_warning_severity(description):
    text = safe_str(description).lower()
    for kw in CRITICAL_WARNING_KEYWORDS:
        if kw in text:
            return "Critical"
    return "Warning"


def get_param_text(element, param_name):
    try:
        param = element.LookupParameter(param_name)
        if param is None or not param.HasValue:
            return ""
        val = param.AsString()
        if val is None:
            val = param.AsValueString()
        return safe_str(val)
    except Exception:
        return ""


def get_level_name(doc, element):
    try:
        level_id = getattr(element, "LevelId", None)
        if level_id is not None:
            id_val = get_element_id_value(level_id)
            if id_val and id_val != "-1":
                level_elem = doc.GetElement(level_id)
                if level_elem is not None and getattr(level_elem, "Name", None):
                    return safe_str(level_elem.Name, "Unassigned")
    except Exception:
        pass
    return "Unassigned"


def get_family_type_label(doc, element):
    try:
        name = safe_str(getattr(element, "Name", ""))
        type_id = element.GetTypeId() if hasattr(element, "GetTypeId") else None
        if type_id is not None:
            type_elem = doc.GetElement(type_id)
            if type_elem is not None:
                fam_name = safe_str(getattr(type_elem, "FamilyName", ""))
                type_name = safe_str(getattr(type_elem, "Name", name))
                if fam_name and type_name:
                    return "{0}: {1}".format(fam_name, type_name)
                if type_name:
                    return type_name
        return name or "Unknown"
    except Exception:
        return "Unknown"


def make_issue(counter, severity, category, discipline, level, element_id, family_type, check, message, recommendation):
    return {
        "id": "QA-{0:03d}".format(counter),
        "severity": severity,
        "category": safe_str(category, "General"),
        "discipline": safe_str(discipline, "Architecture"),
        "level": safe_str(level, "Unassigned"),
        "elementId": safe_str(element_id, "—"),
        "familyType": safe_str(family_type, "Unknown"),
        "check": safe_str(check, "QA/QC Check"),
        "message": safe_str(message, "No details provided."),
        "recommendation": safe_str(
            recommendation,
            "Inspect the element in Revit using Select by ID and resolve the flagged condition.",
        ),
        "status": "Open",
    }


def audit_document(doc, db_module, app_version="Unknown", exported_by="pyRevit QA/QC Exporter 1.0"):
    """Collect QA/QC metrics, issues, and sheets from a Revit Document.

    Parameters
    ----------
    doc : Autodesk.Revit.DB.Document
        Active Revit document (or compatible mock object for unit testing).
    db_module : module
        Autodesk.Revit.DB module providing FilteredElementCollector and BuiltInCategory.
    """
    issues = []
    sheets_data = []
    next_id = [1]

    def add_issue(severity, category, discipline, level, element_id, family_type, check, message, recommendation):
        issues.append(
            make_issue(
                next_id[0],
                severity,
                category,
                discipline,
                level,
                element_id,
                family_type,
                check,
                message,
                recommendation,
            )
        )
        next_id[0] += 1

    # Total model elements (non-type)
    total_elements = 0
    try:
        total_elements = (
            db_module.FilteredElementCollector(doc)
            .WhereElementIsNotElementType()
            .GetElementCount()
        )
    except Exception:
        total_elements = 0

    # 1. Warnings
    if hasattr(doc, "GetWarnings"):
        try:
            for warn in doc.GetWarnings():
                desc = safe_str(warn.GetDescriptionText(), "Revit Warning")
                failing_ids = list(warn.GetFailingElements())
                first_id = failing_ids[0] if failing_ids else None
                elem = doc.GetElement(first_id) if first_id is not None else None
                cat_name = elem.Category.Name if (elem is not None and elem.Category is not None) else "Warnings"
                sev = classify_warning_severity(desc)
                add_issue(
                    sev,
                    "Warnings",
                    infer_discipline_from_category(cat_name),
                    get_level_name(doc, elem) if elem is not None else "Unassigned",
                    get_element_id_value(first_id),
                    get_family_type_label(doc, elem) if elem is not None else cat_name,
                    desc[:64],
                    desc,
                    "Use Manage -> Review Warnings or Select by ID in Revit to resolve this warning.",
                )
        except Exception:
            pass

    # 2. Rooms (unplaced / not enclosed)
    unplaced_rooms = 0
    try:
        rooms = (
            db_module.FilteredElementCollector(doc)
            .OfCategory(db_module.BuiltInCategory.OST_Rooms)
            .WhereElementIsNotElementType()
            .ToElements()
        )
        for room in rooms:
            area = getattr(room, "Area", 0) or 0
            loc = getattr(room, "Location", None)
            num = get_param_text(room, "Number")
            name = get_param_text(room, "Name")
            label = "Room: {0}".format(" - ".join([p for p in (num, name) if p]) or "Unnamed")
            if loc is None:
                unplaced_rooms += 1
                add_issue(
                    "Critical",
                    "Rooms",
                    "Architecture",
                    get_level_name(doc, room),
                    get_element_id_value(room.Id),
                    label,
                    "Unplaced Room",
                    "{0} exists in the schedule but is not placed in the model.".format(label),
                    "Place the room in its floor plan view or delete it from the Room Schedule.",
                )
            elif area <= 0:
                unplaced_rooms += 1
                add_issue(
                    "Critical",
                    "Rooms",
                    "Architecture",
                    get_level_name(doc, room),
                    get_element_id_value(room.Id),
                    label,
                    "Room Not Enclosed",
                    "{0} is placed but has zero enclosed area.".format(label),
                    "Verify Room Bounding walls or add a Room Separation Line to close the boundary.",
                )
    except Exception:
        pass

    # 3. Duplicate Marks on Doors & Windows + Missing Fire Rating on Doors
    duplicate_marks = 0
    mark_buckets = {}
    for bic, cat_label in (
        (db_module.BuiltInCategory.OST_Doors, "Doors"),
        (db_module.BuiltInCategory.OST_Windows, "Windows"),
    ):
        try:
            elements = (
                db_module.FilteredElementCollector(doc)
                .OfCategory(bic)
                .WhereElementIsNotElementType()
                .ToElements()
            )
            for elem in elements:
                mark = get_param_text(elem, "Mark")
                if mark:
                    key = (cat_label, mark)
                    mark_buckets.setdefault(key, []).append(elem)
                if cat_label == "Doors":
                    fire_rating = get_param_text(elem, "Fire Rating")
                    if not fire_rating:
                        add_issue(
                            "Warning",
                            "Doors",
                            "Architecture",
                            get_level_name(doc, elem),
                            get_element_id_value(elem.Id),
                            get_family_type_label(doc, elem),
                            "Missing Fire Rating",
                            'Required parameter "Fire Rating" is blank on door {0}.'.format(mark or get_element_id_value(elem.Id)),
                            "Assign the required fire rating from the Life Safety Plan.",
                        )
        except Exception:
            pass

    for (cat_label, mark), elems in sorted(mark_buckets.items()):
        if len(elems) > 1:
            duplicate_marks += 1
            first = elems[0]
            add_issue(
                "Critical",
                cat_label,
                "Architecture",
                get_level_name(doc, first),
                get_element_id_value(first.Id),
                get_family_type_label(doc, first),
                "Duplicate Mark",
                'Mark "{0}" is assigned to {1} separate {2} instances.'.format(mark, len(elems), cat_label.lower()),
                "Renumber duplicate marks so tags and schedules stay unique.",
            )

    # 4. Imported CAD files (prefer linked CAD)
    try:
        imports = (
            db_module.FilteredElementCollector(doc)
            .OfClass(db_module.ImportInstance)
            .ToElements()
        )
        for imp in imports:
            if not getattr(imp, "IsLinked", False):
                add_issue(
                    "Info",
                    "CAD Imports",
                    "General",
                    get_level_name(doc, imp),
                    get_element_id_value(imp.Id),
                    get_family_type_label(doc, imp),
                    "Imported CAD File",
                    "DWG is imported directly instead of linked, which bloats the central file.",
                    "Replace with a Linked CAD file pinned to the Internal Origin.",
                )
    except Exception:
        pass

    # 5. Sheets & placed views
    placed_view_ids = set()
    try:
        sheets = (
            db_module.FilteredElementCollector(doc)
            .OfCategory(db_module.BuiltInCategory.OST_Sheets)
            .WhereElementIsNotElementType()
            .ToElements()
        )
        for sheet in sheets:
            number = safe_str(getattr(sheet, "SheetNumber", ""))
            name = safe_str(getattr(sheet, "Name", ""))
            drawn_by = get_param_text(sheet, "Drawn By")
            checked_by = get_param_text(sheet, "Checked By")
            revision = get_param_text(sheet, "Current Revision")
            view_ids = list(sheet.GetAllPlacedViews()) if hasattr(sheet, "GetAllPlacedViews") else []
            for vid in view_ids:
                placed_view_ids.add(get_element_id_value(vid))
            compliant = bool(SHEET_NUMBER_PATTERN.match(number))
            discipline = infer_discipline_from_sheet(number)

            sheets_data.append(
                {
                    "number": number,
                    "name": name,
                    "discipline": discipline,
                    "drawnBy": drawn_by,
                    "checkedBy": checked_by,
                    "revision": revision,
                    "viewsCount": len(view_ids),
                    "namingCompliant": compliant,
                }
            )

            if not compliant:
                add_issue(
                    "Info",
                    "Sheets",
                    discipline,
                    "Unassigned",
                    get_element_id_value(sheet.Id),
                    "Sheet: {0} - {1}".format(number, name),
                    "Sheet Naming Non-Compliant",
                    'Sheet number "{0}" does not match the project numbering pattern.'.format(number),
                    "Rename the sheet number to match standard convention (e.g. A101, M201).",
                )
            if not checked_by:
                add_issue(
                    "Info",
                    "Sheets",
                    discipline,
                    "Unassigned",
                    get_element_id_value(sheet.Id),
                    "Sheet: {0} - {1}".format(number, name),
                    "Missing Checked By",
                    'Title block field "Checked By" is empty on sheet {0}.'.format(number),
                    "Populate Checked By before issuing the drawing package.",
                )
    except Exception:
        pass

    sheets_data.sort(key=lambda s: s["number"])

    # 6. Unplaced views
    unplaced_views = 0
    try:
        views = (
            db_module.FilteredElementCollector(doc)
            .OfCategory(db_module.BuiltInCategory.OST_Views)
            .WhereElementIsNotElementType()
            .ToElements()
        )
        for view in views:
            if getattr(view, "IsTemplate", False):
                continue
            vid = get_element_id_value(view.Id)
            if vid not in placed_view_ids:
                unplaced_views += 1
    except Exception:
        pass

    project_name = safe_str(getattr(getattr(doc, "ProjectInformation", None), "Name", ""), "")
    model_name = safe_str(getattr(doc, "Title", ""), "Untitled.rvt")
    if not project_name:
        project_name = model_name

    if hasattr(datetime, "timezone"):
        exported_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    else:
        exported_at = datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")

    return {
        "schemaVersion": "1.0",
        "meta": {
            "projectName": project_name,
            "modelName": model_name,
            "revitVersion": safe_str(app_version, "Unknown"),
            "exportedAt": exported_at,
            "exportedBy": exported_by,
            "totalElements": total_elements,
            "unplacedViews": unplaced_views,
            "duplicateMarks": duplicate_marks,
            "unplacedRooms": unplaced_rooms,
        },
        "history": [],
        "issues": issues,
        "sheets": sheets_data,
    }


def main():
    from Autodesk.Revit import DB
    from pyrevit import forms, revit

    doc = revit.doc
    if doc is None:
        forms.alert("No active Revit document found.", exitscript=True)

    app_version = "Revit {0}".format(doc.Application.VersionNumber)
    default_name = "{0}_qaqc.json".format(re.sub(r"[^a-zA-Z0-9_-]+", "_", doc.Title or "revit_model"))
    output_path = forms.save_file(file_ext="json", default_name=default_name, title="Save Revit QA/QC Snapshot")
    if not output_path:
        return

    payload = audit_document(doc, DB, app_version=app_version)
    with open(output_path, "w") as handle:
        json.dump(payload, handle, indent=2)

    forms.alert(
        "Exported {0} QA/QC findings and {1} sheets to:\n{2}\n\n"
        "Drag and drop this JSON file into https://fayaz2495.github.io/ to view the dashboard.".format(
            len(payload["issues"]),
            len(payload["sheets"]),
            output_path,
        ),
        title="Revit QA/QC Export Complete",
    )


if __name__ == "__main__":
    main()
