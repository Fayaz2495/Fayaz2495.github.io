"""Unit tests for the pyRevit QA/QC exporter using lightweight Revit API mocks."""

import importlib.util
import json
import os
import sys
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT_PATH = os.path.join(
    REPO_ROOT,
    "pyrevit",
    "RevitQAQC.extension",
    "QAQC.tab",
    "Export.panel",
    "ExportDashboard.pushbutton",
    "script.py",
)

spec = importlib.util.spec_from_file_location("pyrevit_qaqc_exporter", SCRIPT_PATH)
exporter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exporter)


class FakeId:
    def __init__(self, value, use_modern=True):
        if use_modern:
            self.Value = value
        else:
            self.IntegerValue = value


class FakeParam:
    def __init__(self, value):
        self._value = value
        self.HasValue = value is not None and value != ""

    def AsString(self):
        return self._value

    def AsValueString(self):
        return str(self._value) if self._value is not None else None


class FakeCategory:
    def __init__(self, name):
        self.Name = name


class FakeElement:
    def __init__(self, eid, name="", category=None, level_id=None, params=None, type_id=None, **extra):
        self.Id = FakeId(eid)
        self.Name = name
        self.Category = FakeCategory(category) if category else None
        self.LevelId = level_id
        self._params = params or {}
        self._type_id = type_id
        for k, v in extra.items():
            setattr(self, k, v)

    def LookupParameter(self, name):
        if name in self._params:
            return FakeParam(self._params[name])
        return None

    def GetTypeId(self):
        return self._type_id


class FakeWarning:
    def __init__(self, desc, failing_ids):
        self._desc = desc
        self._ids = failing_ids

    def GetDescriptionText(self):
        return self._desc

    def GetFailingElements(self):
        return self._ids


class FakeBuiltInCategory:
    OST_Rooms = "OST_Rooms"
    OST_Doors = "OST_Doors"
    OST_Windows = "OST_Windows"
    OST_Sheets = "OST_Sheets"
    OST_Views = "OST_Views"


class FakeImportInstance:
    pass


class FakeCollector:
    def __init__(self, doc):
        self._doc = doc
        self._items = list(doc.all_elements)

    def OfCategory(self, bic):
        self._items = self._doc.by_category.get(bic, [])
        return self

    def OfClass(self, cls):
        self._items = self._doc.by_class.get(cls, [])
        return self

    def WhereElementIsNotElementType(self):
        return self

    def ToElements(self):
        return list(self._items)

    def GetElementCount(self):
        return len(self._items)


class FakeDB:
    BuiltInCategory = FakeBuiltInCategory
    ImportInstance = FakeImportInstance
    FilteredElementCollector = FakeCollector


class FakeProjectInfo:
    Name = "Test Civic Hall"


class FakeDoc:
    Title = "TCH-ARC-MOD-001.rvt"
    ProjectInformation = FakeProjectInfo()

    def __init__(self):
        lvl1 = FakeElement(10, name="Level 01")
        wall_type = FakeElement(20, name="Concrete 300mm", FamilyName="Basic Wall")
        wall = FakeElement(101, name="Wall", category="Structural Walls", level_id=lvl1.Id, type_id=wall_type.Id)
        room_unplaced = FakeElement(201, params={"Number": "101", "Name": "Lobby"}, Location=None, Area=0)
        room_unbounded = FakeElement(202, params={"Number": "102", "Name": "Hall"}, Location=(0, 0), Area=0)
        room_ok = FakeElement(203, params={"Number": "103", "Name": "Office"}, Location=(1, 1), Area=24.5)

        door_type = FakeElement(30, name="900x2100", FamilyName="Single-Flush")
        door_1 = FakeElement(301, type_id=door_type.Id, level_id=lvl1.Id, params={"Mark": "D-101", "Fire Rating": "45 min"})
        door_2 = FakeElement(302, type_id=door_type.Id, level_id=lvl1.Id, params={"Mark": "D-101", "Fire Rating": ""})

        cad_imported = FakeElement(401, name="old.dwg", IsLinked=False)
        cad_linked = FakeElement(402, name="site.dwg", IsLinked=True)

        view_placed = FakeElement(501, name="Level 01 Plan", IsTemplate=False)
        view_unplaced = FakeElement(502, name="Working 3D", IsTemplate=False)
        view_template = FakeElement(503, name="Arch Plan Template", IsTemplate=True)

        sheet_ok = FakeElement(
            601,
            name="Ground Floor Plan",
            SheetNumber="A101",
            params={"Drawn By": "FA", "Checked By": "SR", "Current Revision": "P1"},
            GetAllPlacedViews=lambda: [view_placed.Id],
        )
        sheet_bad = FakeElement(
            602,
            name="Temp Layout",
            SheetNumber="A105-WIP",
            params={"Drawn By": "FA", "Checked By": "", "Current Revision": ""},
            GetAllPlacedViews=lambda: [],
        )

        self._elements = {
            10: lvl1,
            20: wall_type,
            30: door_type,
            101: wall,
        }
        self._warnings = [
            FakeWarning("Highlighted walls overlap.", [wall.Id]),
            FakeWarning("Minor room separation hint.", [wall.Id]),
        ]
        self.by_category = {
            FakeBuiltInCategory.OST_Rooms: [room_unplaced, room_unbounded, room_ok],
            FakeBuiltInCategory.OST_Doors: [door_1, door_2],
            FakeBuiltInCategory.OST_Windows: [],
            FakeBuiltInCategory.OST_Sheets: [sheet_ok, sheet_bad],
            FakeBuiltInCategory.OST_Views: [view_placed, view_unplaced, view_template],
        }
        self.by_class = {
            FakeImportInstance: [cad_imported, cad_linked],
        }
        self.all_elements = [wall, room_unplaced, room_unbounded, room_ok, door_1, door_2, cad_imported, cad_linked, view_placed, view_unplaced, sheet_ok, sheet_bad]

    def GetElement(self, eid):
        if eid is None:
            return None
        key = getattr(eid, "Value", getattr(eid, "IntegerValue", None))
        return self._elements.get(key)

    def GetWarnings(self):
        return self._warnings


class TestPyRevitExporter(unittest.TestCase):
    def test_element_id_compat(self):
        self.assertEqual(exporter.get_element_id_value(FakeId(42, use_modern=True)), "42")
        self.assertEqual(exporter.get_element_id_value(FakeId(99, use_modern=False)), "99")
        self.assertEqual(exporter.get_element_id_value(None), "")

    def test_audit_document_full_snapshot(self):
        doc = FakeDoc()
        payload = exporter.audit_document(doc, FakeDB, app_version="Revit 2025")

        # Valid JSON serializable
        raw_json = json.dumps(payload)
        self.assertTrue(len(raw_json) > 100)

        meta = payload["meta"]
        self.assertEqual(meta["projectName"], "Test Civic Hall")
        self.assertEqual(meta["modelName"], "TCH-ARC-MOD-001.rvt")
        self.assertEqual(meta["revitVersion"], "Revit 2025")
        self.assertEqual(meta["unplacedRooms"], 2)
        self.assertEqual(meta["duplicateMarks"], 1)
        self.assertEqual(meta["unplacedViews"], 1)  # view_template excluded

        checks = [i["check"] for i in payload["issues"]]
        self.assertIn("Unplaced Room", checks)
        self.assertIn("Room Not Enclosed", checks)
        self.assertIn("Duplicate Mark", checks)
        self.assertIn("Missing Fire Rating", checks)
        self.assertIn("Imported CAD File", checks)
        self.assertIn("Sheet Naming Non-Compliant", checks)
        self.assertIn("Missing Checked By", checks)

        # Linked CAD should not be flagged
        cad_issues = [i for i in payload["issues"] if i["category"] == "CAD Imports"]
        self.assertEqual(len(cad_issues), 1)
        self.assertEqual(cad_issues[0]["elementId"], "401")

        # Warning classification
        overlap_issue = [i for i in payload["issues"] if "overlap" in i["message"].lower()][0]
        self.assertEqual(overlap_issue["severity"], "Critical")
        self.assertEqual(overlap_issue["discipline"], "Structure")
        self.assertEqual(overlap_issue["level"], "Level 01")

        # Sheets output
        self.assertEqual(len(payload["sheets"]), 2)
        self.assertTrue(payload["sheets"][0]["namingCompliant"])
        self.assertFalse(payload["sheets"][1]["namingCompliant"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
