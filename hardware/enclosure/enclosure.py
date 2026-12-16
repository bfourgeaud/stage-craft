# -*- coding: utf-8 -*-
"""
StageCraft DMX interface enclosure - builds the parametric model (FreeCAD 1.0+).

The model lives in Modele3D.FCStd, next to this file. That document holds the
PCB imported from KiCad with the KiCad StepUp workbench (App::Part "circuit",
board top face at z = 0). This script adds, or rebuilds, the parametric
enclosure around it, following the usual skeleton / master-model approach:

  Skeleton (group)
    PCB_Binder      SubShapeBinder of the whole board (yours, kept as is)
    Bind_Board      SubShapeBinder of the bare board (outline, top face)
    Bind_XLR, Bind_USB, Bind_Headers, Bind_LED1, Bind_LED2
                    one SubShapeBinder per component the enclosure depends on
    Params          spreadsheet: design parameters (wall thickness,
                    clearances...) and interface values read from the
                    binders (component bounding boxes)
  Base, Couvercle   PartDesign Bodies made only of primitives attached to the
                    body origin. Every size and position is an expression on
                    Params. No feature references a face or an edge, so the
                    model is immune to topological naming problems.

Design:
  * Base: floor, side walls up to the split plane, and a full height front
    panel. The XLR (Neutrik NC3FAH) is screwed to the front panel with its
    two diagonal screws; its nose and latch go through the panel. The rear is
    open: the PCB is lowered onto the side ledges about 7 mm behind its
    place, then slid forward until the XLR face meets the panel.
  * Lid (Couvercle), four faces: top, left, right, rear. It is lowered
    vertically and snaps onto a rebate of the side walls (ridges on the base,
    grooves in the lid skirt). Below the split plane the rear face is a plug
    that fits between the side walls, down to the floor. The rear face has
    the USB window; the top, the LED holes; pads clamp the PCB edges.

Changing the PCB in KiCad, then updating it with StepUp and recomputing
(Ctrl+R), moves and resizes the enclosure. If StepUp recreates the board with
new object names, re-point the binders (or run this script again: it finds
the components by reference designator). Design changes are made in Params,
not in the features.

The script is the reproducible recipe of the tree, not the source of truth:
after it has run, Modele3D.FCStd is the model. Run it again only to rebuild
the tree from scratch (it replaces Skeleton, Base and Couvercle, and keeps the
PCB import and PCB_Binder). It must run with the FreeCAD GUI, otherwise the
display data of the document (visibility, colours) is lost on save:
    "<FreeCAD>/bin/FreeCAD.exe" hardware/enclosure/enclosure.py
(from the repository root), or Macro > Macros... > Execute in FreeCAD.
Export for the slicer with export_print.py.
"""

import os

import FreeCAD as App

V = App.Vector

if "__file__" in globals():
    HERE = os.path.dirname(os.path.abspath(__file__))
else:  # exec() from the repository root
    HERE = os.path.join(os.getcwd(), "hardware", "enclosure")
FCSTD = os.path.join(HERE, "Modele3D.FCStd")

# --------------------------------------------------------------------------
# Spreadsheet content: (alias, value or =expression, description)
# Interface values come first: they are the only cells that read the PCB.
# --------------------------------------------------------------------------
PARAMS = [
    ("# PCB interface (read from the binders, do not edit)", None, None),
    ("pcb_x0", "=Bind_Board.Shape.BoundBox.XMin", "Board left edge"),
    ("pcb_x1", "=Bind_Board.Shape.BoundBox.XMax", "Board right edge"),
    ("pcb_y0", "=Bind_Board.Shape.BoundBox.YMin", "Board rear edge (USB side)"),
    ("pcb_y1", "=Bind_Board.Shape.BoundBox.YMax", "Board front edge (XLR side)"),
    ("pcb_top", "=Bind_Board.Shape.BoundBox.ZMax", "Board top face"),
    ("pcb_bot", "=Bind_Board.Shape.BoundBox.ZMin", "Board bottom face (ledges)"),
    ("env_zmin", "=PCB_Binder.Shape.BoundBox.ZMin", "Lowest point of the assembly (XLR latch)"),
    ("xlr_x0", "=Bind_XLR.Shape.BoundBox.XMin", "XLR housing left side"),
    ("xlr_y1", "=Bind_XLR.Shape.BoundBox.YMax", "XLR latch front"),
    ("xlr_z0", "=Bind_XLR.Shape.BoundBox.ZMin", "XLR latch bottom"),
    ("usb_x0", "=Bind_USB.Shape.BoundBox.XMin", "USB socket left"),
    ("usb_x1", "=Bind_USB.Shape.BoundBox.XMax", "USB socket right"),
    ("usb_y0", "=Bind_USB.Shape.BoundBox.YMin", "USB socket rear (overhangs the PCB)"),
    ("usb_z1", "=Bind_USB.Shape.BoundBox.ZMax", "USB socket top"),
    ("hdr_z1", "=Bind_Headers.Shape.BoundBox.ZMax", "Highest part under the lid (headers)"),
    ("led1_x", "=Bind_LED1.Shape.BoundBox.Center.x", "LED 1 axis x"),
    ("led1_y", "=Bind_LED1.Shape.BoundBox.Center.y", "LED 1 axis y"),
    ("led2_x", "=Bind_LED2.Shape.BoundBox.Center.x", "LED 2 axis x"),
    ("led2_y", "=Bind_LED2.Shape.BoundBox.Center.y", "LED 2 axis y"),
    ("# Component model constants (Neutrik NC3FAH, USB-C socket)", None, None),
    ("xlr_nose_r", 11.0, "XLR nose radius"),
    ("xlr_nose_dx", 12.85, "Nose axis from the housing left side"),
    ("xlr_nose_dz", 16.65, "Nose axis above the latch bottom"),
    ("xlr_face_dy", 6.9, "Housing front face behind the latch front"),
    ("xlr_latch_w", 10.0, "Latch width (centred on the nose axis)"),
    ("xlr_screw_d", 9.9, "Screw holes: diagonal offset from the nose axis (x and z)"),
    ("usb_mouth_dz", 1.6, "USB-C mouth axis below the socket top"),
    ("# Design parameters", None, None),
    ("clr", 0.3, "PCB to wall clearance"),
    ("t_side", 2.6, "Side wall thickness"),
    ("t_front", 2.3, "Front panel (XLR nose sticks out 0.45 mm)"),
    ("t_rear", 2.0, "Rear face thickness"),
    ("t_floor", 2.0, "Floor thickness"),
    ("t_top", 2.0, "Top thickness"),
    ("floor_clr", 0.3, "Floor top below the XLR latch (it slides over the floor)"),
    ("split_h", 1.9, "Base/lid split plane above the board top"),
    ("lid_gap", 1.06, "Lid inner face above the headers"),
    ("rebate_t", 1.2, "Base wall kept in the rebate"),
    ("rebate_d", 2.1, "Rebate / skirt bottom below the board top"),
    ("fit", 0.15, "Lid to base clearance (skirt, rear plug, front panel)"),
    ("face_gap", 0.1, "XLR housing face to front panel"),
    ("ledge_w", 1.3, "PCB ledge width"),
    ("ledge_h", 1.0, "PCB ledge height (plus 45 deg chamfer)"),
    ("clamp_w", 1.5, "Lid pads on the PCB edges: width"),
    ("clamp_l", 8.0, "Lid pads: length"),
    ("clamp_gap", 0.1, "Lid pads to board top"),
    ("clamp1_y", 6.0, "Pad 1 start, from the board rear edge"),
    ("clamp2_y", 30.0, "Pad 2 start, from the board rear edge"),
    ("clamp3_y", 56.0, "Pad 3 start, from the board rear edge"),
    ("snap_r", 0.5, "Snap ridge radius (base)"),
    ("groove_r", 0.6, "Snap groove radius (lid)"),
    ("snap_dz", -0.1, "Snap axis above the board top"),
    ("snap_y0", 13.0, "Snap start, from the board rear edge"),
    ("snap_y1", 54.0, "Snap end, from the board rear edge"),
    ("nose_clr", 0.2, "XLR nose to front panel hole"),
    ("latch_clr", 0.3, "XLR latch to its notch"),
    ("screw_hole_d", 3.2, "Front panel holes for the XLR screws"),
    ("usb_w", 13.0, "USB window width (USB-C plug overmold)"),
    ("usb_h", 7.5, "USB window height"),
    ("led_hole_d", 5.4, "LED hole diameter"),
    ("pry_w", 6.0, "Opening notch width"),
    ("pry_h", 1.0, "Opening notch height"),
    ("pry_y", 5.0, "Opening notch centre, from the board rear edge"),
    ("# Derived values (do not edit)", None, None),
    ("xlr_cx", "=xlr_x0 + xlr_nose_dx", "XLR nose axis x"),
    ("xlr_cz", "=xlr_z0 + xlr_nose_dz", "XLR nose axis z"),
    ("xlr_face", "=xlr_y1 - xlr_face_dy", "XLR housing front face"),
    ("usb_cx", "=(usb_x0 + usb_x1) / 2", "USB axis x"),
    ("usb_cz", "=usb_z1 - usb_mouth_dz", "USB axis z"),
    ("xi0", "=pcb_x0 - clr", "Inner face, left"),
    ("xi1", "=pcb_x1 + clr", "Inner face, right"),
    ("yi0", "=usb_y0 - clr", "Inner face, rear (behind the USB socket)"),
    ("yi1", "=xlr_face + face_gap", "Inner face of the front panel"),
    ("xo0", "=xi0 - t_side", "Outer face, left"),
    ("xo1", "=xi1 + t_side", "Outer face, right"),
    ("yo0", "=yi0 - t_rear", "Outer face, rear"),
    ("yo1", "=yi1 + t_front", "Outer face, front"),
    ("z_floor", "=env_zmin - floor_clr", "Floor top"),
    ("z_bot", "=z_floor - t_floor", "Box bottom"),
    ("z_split", "=pcb_top + split_h", "Split plane"),
    ("z_top_in", "=hdr_z1 + lid_gap", "Lid inner face"),
    ("z_top", "=z_top_in + t_top", "Box top"),
    ("z_reb", "=pcb_top - rebate_d", "Rebate / skirt bottom"),
    ("z_snap", "=pcb_top + snap_dz", "Snap axis"),
    ("xr0", "=xi0 - rebate_t", "Rebate outer face, left"),
    ("xr1", "=xi1 + rebate_t", "Rebate outer face, right"),
    ("nose_r", "=xlr_nose_r + nose_clr", "Front panel hole radius"),
    ("slide", "=xlr_y1 - yi1 + clr", "PCB slide needed at assembly"),
]


# --------------------------------------------------------------------------
# Locating the KiCad StepUp import
# --------------------------------------------------------------------------
def find_board(doc):
    for o in doc.Objects:
        if o.TypeId == "App::Part" and o.Name.startswith("Board_") and \
                not o.Name.startswith("Board_Geoms"):
            return o
    raise RuntimeError("No KiCad StepUp board (App::Part 'Board_...') found")


def sub_path(root, pred):
    """Subname (from root) of the first descendant matching pred()."""
    def walk(obj, prefix):
        for child in getattr(obj, "Group", []) or []:
            path = prefix + child.Name + "."
            if pred(child):
                return path
            found = walk(child, path)
            if found:
                return found
        return None

    path = walk(root, "")
    if not path:
        raise RuntimeError("Component not found under " + root.Label)
    return path


def label_starts(*prefixes):
    return lambda o: any(o.Label.startswith(p) for p in prefixes)


# --------------------------------------------------------------------------
# Building blocks
# --------------------------------------------------------------------------
def make_binder(doc, group, name, board, subname):
    b = doc.addObject("PartDesign::SubShapeBinder", name)
    b.Support = [(board, (subname,))]
    b.BindMode = "Synchronized"
    group.addObject(b)
    return b


def make_params(doc, group):
    sheet = doc.addObject("Spreadsheet::Sheet", "Params")
    group.addObject(sheet)
    sheet.set("A1", "Alias")
    sheet.set("B1", "Value (mm)")
    sheet.set("C1", "Description")
    sheet.setStyle("A1:C1", "bold")
    row = 2
    for alias, value, desc in PARAMS:
        if value is None:  # section title
            sheet.set("A%d" % row, alias.lstrip("# "))
            sheet.setStyle("A%d" % row, "bold")
        else:
            sheet.set("A%d" % row, alias)
            sheet.set("B%d" % row, value if isinstance(value, str) else repr(value))
            sheet.set("C%d" % row, desc)
            sheet.setAlias("B%d" % row, alias)
        row += 1
    sheet.setColumnWidth("A", 120)
    sheet.setColumnWidth("C", 320)
    return sheet


class Builder:
    """Adds origin-attached PartDesign primitives driven by Params."""

    def __init__(self, body):
        self.body = body
        self.xy = [f for f in body.Origin.OriginFeatures if f.Role == "XY_Plane"][0]

    def _attach(self, feat, x, y, z, rot=None):
        feat.AttachmentSupport = [(self.xy, "")]
        feat.MapMode = "ObjectXY"
        if rot is not None:
            feat.AttachmentOffset = App.Placement(V(0, 0, 0), rot)
        feat.setExpression(".AttachmentOffset.Base.x", x)
        feat.setExpression(".AttachmentOffset.Base.y", y)
        feat.setExpression(".AttachmentOffset.Base.z", z)

    def box(self, name, additive, x0, x1, y0, y1, z0, z1):
        kind = "PartDesign::AdditiveBox" if additive else "PartDesign::SubtractiveBox"
        f = self.body.newObject(kind, name)
        self._attach(f, x0, y0, z0)
        f.setExpression("Length", "(%s) - (%s)" % (x1, x0))
        f.setExpression("Width", "(%s) - (%s)" % (y1, y0))
        f.setExpression("Height", "(%s) - (%s)" % (z1, z0))
        return f

    def cyl_y(self, name, additive, x, z, r, y0, y1):
        """Cylinder of axis Y, from y0 to y1."""
        kind = "PartDesign::AdditiveCylinder" if additive else \
            "PartDesign::SubtractiveCylinder"
        f = self.body.newObject(kind, name)
        self._attach(f, x, y0, z, App.Rotation(V(1, 0, 0), -90))
        f.setExpression("Radius", r)
        f.setExpression("Height", "(%s) - (%s)" % (y1, y0))
        return f

    def cyl_z(self, name, additive, x, y, r, z0, z1):
        kind = "PartDesign::AdditiveCylinder" if additive else \
            "PartDesign::SubtractiveCylinder"
        f = self.body.newObject(kind, name)
        self._attach(f, x, y, z0)
        f.setExpression("Radius", r)
        f.setExpression("Height", "(%s) - (%s)" % (z1, z0))
        return f

    def chamfer_y(self, name, x, z, d, y0, y1):
        """45 deg support under a ledge: a square prism of axis Y turned
        45 deg about Y, centred on (x, z), half diagonal d. The half inside
        the wall merges with it; the other half is the chamfer."""
        f = self.body.newObject("PartDesign::AdditiveBox", name)
        self._attach(f, x, y0, z, App.Rotation(V(0, 1, 0), -45))
        side = "(%s) * sqrt(2)" % d
        f.setExpression("Length", side)
        f.setExpression("Width", "(%s) - (%s)" % (y1, y0))
        f.setExpression("Height", side)
        # The box corner is the bottom vertex of the square.
        f.setExpression(".AttachmentOffset.Base.z", "(%s) - (%s)" % (z, d))
        return f


P = "Params."


def p(expr):
    """Prefix every alias of a simple expression with 'Params.'."""
    out, token = [], ""
    for ch in expr + " ":
        if ch.isalnum() or ch == "_":
            token += ch
            continue
        if token:
            out.append(P + token if not token[0].isdigit() else token)
            token = ""
        out.append(ch)
    return "".join(out).strip()


# --------------------------------------------------------------------------
# Bodies
# --------------------------------------------------------------------------
def make_base(doc):
    body = doc.addObject("PartDesign::Body", "Base")
    body.Label = "Base"
    b = Builder(body)
    b.box("Shell", True, p("xo0"), p("xo1"), p("yo0"), p("yo1"), p("z_bot"), p("z_split"))
    b.box("FrontPanel", True, p("xo0"), p("xo1"), p("yi1"), p("yo1"),
          p("z_split - 0.01"), p("z_top"))
    # Open at the rear: the PCB slides in from there.
    b.box("Cavity", False, p("xi0"), p("xi1"), p("yo0 - 1"), p("yi1"), p("z_floor"),
          p("z_split + 1"))
    # Rebate: outer part of the side walls, up to the front panel.
    b.box("RebateLeft", False, p("xo0 - 1"), p("xr0"), p("yo0 - 1"), p("yi1"),
          p("z_reb"), p("z_split + 1"))
    b.box("RebateRight", False, p("xr1"), p("xo1 + 1"), p("yo0 - 1"), p("yi1"),
          p("z_reb"), p("z_split + 1"))
    # XLR: nose hole, latch notch down to the floor, two screw holes.
    b.cyl_y("NoseHole", False, p("xlr_cx"), p("xlr_cz"), p("nose_r"),
            p("yi1 - 1"), p("yo1 + 1"))
    b.box("LatchNotch", False, p("xlr_cx - xlr_latch_w / 2 - latch_clr"),
          p("xlr_cx + xlr_latch_w / 2 + latch_clr"), p("yi1 - 1"), p("yo1 + 1"),
          p("z_floor"), p("xlr_cz"))
    b.cyl_y("ScrewHoleTop", False, p("xlr_cx + xlr_screw_d"), p("xlr_cz + xlr_screw_d"),
            p("screw_hole_d / 2"), p("yi1 - 1"), p("yo1 + 1"))
    b.cyl_y("ScrewHoleBottom", False, p("xlr_cx - xlr_screw_d"),
            p("xlr_cz - xlr_screw_d"), p("screw_hole_d / 2"), p("yi1 - 1"), p("yo1 + 1"))
    # PCB ledges (slide rails) with a 45 deg chamfer underneath.
    b.box("LedgeLeft", True, p("xi0 - 0.01"), p("xi0 + ledge_w"), p("yi0"), p("yi1"),
          p("pcb_bot - ledge_h"), p("pcb_bot"))
    b.chamfer_y("LedgeLeftChamfer", p("xi0"), p("pcb_bot - ledge_h"), p("ledge_h"),
                p("yi0"), p("yi1"))
    b.box("LedgeRight", True, p("xi1 - ledge_w"), p("xi1 + 0.01"), p("yi0"), p("yi1"),
          p("pcb_bot - ledge_h"), p("pcb_bot"))
    b.chamfer_y("LedgeRightChamfer", p("xi1"), p("pcb_bot - ledge_h"), p("ledge_h"),
                p("yi0"), p("yi1"))
    # Snap ridges.
    b.cyl_y("SnapLeft", True, p("xr0"), p("z_snap"), p("snap_r"),
            p("pcb_y0 + snap_y0"), p("pcb_y0 + snap_y1"))
    b.cyl_y("SnapRight", True, p("xr1"), p("z_snap"), p("snap_r"),
            p("pcb_y0 + snap_y0"), p("pcb_y0 + snap_y1"))
    return body


def make_lid(doc):
    body = doc.addObject("PartDesign::Body", "Couvercle")
    body.Label = "Couvercle"
    b = Builder(body)
    # Top, sides and rear; stops against the front panel.
    b.box("Shell", True, p("xo0"), p("xo1"), p("yo0"), p("yi1 - fit"), p("z_reb"),
          p("z_top"))
    b.box("Cavity", False, p("xi0"), p("xi1"), p("yi0"), p("yi1 + 1"), p("z_reb - 1"),
          p("z_top_in"))
    # Below the split plane only the side skirts remain...
    b.box("SkirtInside", False, p("xr0 - fit"), p("xr1 + fit"), p("yo0 - 1"),
          p("yi1 + 1"), p("z_reb - 1"), p("z_split"))
    # ...and the rear face goes on down to the floor, between the side walls.
    b.box("RearPlug", True, p("xi0 + fit"), p("xi1 - fit"), p("yo0"), p("yi0"),
          p("z_floor"), p("z_split + 0.01"))
    # PCB clamp pads.
    for i in (1, 2, 3):
        y0 = p("pcb_y0 + clamp%d_y" % i)
        y1 = p("pcb_y0 + clamp%d_y + clamp_l" % i)
        z0 = p("pcb_top + clamp_gap")
        z1 = p("z_top_in + 0.1")
        b.box("PadLeft%d" % i, True, p("xi0"), p("xi0 + clamp_w"), y0, y1, z0, z1)
        b.box("PadRight%d" % i, True, p("xi1 - clamp_w"), p("xi1"), y0, y1, z0, z1)
    # USB window and LED holes.
    b.box("UsbWindow", False, p("usb_cx - usb_w / 2"), p("usb_cx + usb_w / 2"),
          p("yo0 - 1"), p("yi0 + 1"), p("usb_cz - usb_h / 2"), p("usb_cz + usb_h / 2"))
    for i in (1, 2):
        b.cyl_z("LedHole%d" % i, False, p("led%d_x" % i), p("led%d_y" % i),
                p("led_hole_d / 2"), p("z_top_in - 1"), p("z_top + 1"))
    # Snap grooves.
    b.cyl_y("GrooveLeft", False, p("xr0"), p("z_snap"), p("groove_r"),
            p("pcb_y0 + snap_y0 - 1"), p("pcb_y0 + snap_y1 + 1"))
    b.cyl_y("GrooveRight", False, p("xr1"), p("z_snap"), p("groove_r"),
            p("pcb_y0 + snap_y0 - 1"), p("pcb_y0 + snap_y1 + 1"))
    # Opening notches at the bottom of the skirt.
    y0, y1 = p("pcb_y0 + pry_y - pry_w / 2"), p("pcb_y0 + pry_y + pry_w / 2")
    b.box("PryLeft", False, p("xo0 - 1"), p("xr0 - fit + 0.01"), y0, y1,
          p("z_reb - 1"), p("z_reb + pry_h"))
    b.box("PryRight", False, p("xr1 + fit - 0.01"), p("xo1 + 1"), y0, y1,
          p("z_reb - 1"), p("z_reb + pry_h"))
    return body


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------
def remove_tree(doc, name):
    obj = doc.getObject(name)
    if obj is None:
        return
    if obj.TypeId == "PartDesign::Body":
        obj.removeObjectsFromDocument()
    elif obj.TypeId == "App::DocumentObjectGroup" and name == "Skeleton":
        for child in list(obj.Group):
            if child.Name != "Binder":  # keep the user's PCB_Binder
                obj.removeObject(child)
                doc.removeObject(child.Name)
    doc.removeObject(name)


def set_visibility(doc, board, skeleton):
    """Default display: the PCB with all its components, and the two bodies
    (their Tip only); binders, origins and intermediate features hidden."""
    stack = [board]
    while stack:
        obj = stack.pop()
        obj.Visibility = obj.TypeId != "App::Origin"
        stack.extend(getattr(obj, "Group", []) or [])
    for grp in (doc.getObject("PCB_reference"), skeleton):
        if grp is not None:
            grp.Visibility = True
    for obj in skeleton.Group:  # PCB_Binder and Bind_*: copies of the board
        obj.Visibility = False
    for name in ("Base", "Couvercle"):
        body = doc.getObject(name)
        for feat in body.Group:
            feat.Visibility = feat == body.Tip
        body.Visibility = True
    for obj in doc.Objects:  # origins of the bodies and of the StepUp parts
        if obj.TypeId in ("App::Origin", "App::Line", "App::Plane", "App::Point"):
            obj.Visibility = False
    if App.GuiUp:
        doc.getObject("Base").ViewObject.ShapeColor = (0.15, 0.15, 0.17)
        lid = doc.getObject("Couvercle").ViewObject
        lid.ShapeColor = (0.55, 0.57, 0.6)
        lid.Transparency = 40


def build(path=FCSTD):
    if not App.GuiUp:
        raise RuntimeError(
            "Run this script with the FreeCAD GUI (FreeCAD.exe, not freecadcmd): "
            "saving without the GUI drops the display data of the document.")
    doc = App.openDocument(path)
    board = find_board(doc)

    for name in ("Base", "Couvercle", "Skeleton"):
        remove_tree(doc, name)

    skeleton = doc.addObject("App::DocumentObjectGroup", "Skeleton")
    pcb_binder = doc.getObject("Binder")
    if pcb_binder is None:
        pcb_binder = make_binder(doc, skeleton, "Binder", board, "")
        pcb_binder.Label = "PCB_Binder"
    else:
        skeleton.addObject(pcb_binder)
    if pcb_binder.Label != "PCB_Binder":
        raise RuntimeError("Object 'Binder' is expected to be PCB_Binder")

    models = "Step_Models_" + board.Name[len("Board_"):]
    comps = {
        "Bind_Board": sub_path(board, lambda o: o.Name.startswith("Pcb_")),
        "Bind_XLR": sub_path(board, label_starts("J1_")),
        "Bind_USB": sub_path(board, label_starts("usb")),
        "Bind_Headers": sub_path(board, label_starts("A1_PinHeader")),
        "Bind_LED1": sub_path(board, label_starts("D3_")),
        "Bind_LED2": sub_path(board, label_starts("D4_")),
    }
    for name, subname in comps.items():
        if name != "Bind_Board" and not subname.startswith(models):
            raise RuntimeError("%s: unexpected path %s" % (name, subname))
        make_binder(doc, skeleton, name, board, subname)

    make_params(doc, skeleton)
    doc.recompute()
    make_base(doc)
    make_lid(doc)
    doc.recompute()

    for name in ("Base", "Couvercle"):
        body = doc.getObject(name)
        bad = [f.Name for f in body.Group if "Invalid" in f.State or "Error" in f.State]
        if bad or not body.Shape.isValid() or len(body.Shape.Solids) != 1:
            raise RuntimeError("%s failed to build: %s" % (name, bad))

    set_visibility(doc, board, skeleton)
    doc.save()
    sheet = doc.getObject("Params")
    print("Enclosure : %.1f x %.1f x %.1f mm" % (
        sheet.xo1 - sheet.xo0, sheet.yo1 - sheet.yo0, sheet.z_top - sheet.z_bot))
    print("Saved     : " + path)
    return doc


if __name__ == "__main__" or "__file__" not in globals():
    build()
