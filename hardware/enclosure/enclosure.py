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
    Bind_XLR, Bind_USB, Bind_NanoPcb, Bind_Headers, Bind_LED1, Bind_LED2
                    one SubShapeBinder per component the enclosure depends on
    Params          spreadsheet: design parameters (wall thickness,
                    clearances...) and interface values read from the
                    binders (component bounding boxes)
  Base, Couvercle   PartDesign Bodies made only of primitives attached to the
                    body origin. Every size and position is an expression on
                    Params. No feature references a face or an edge, so the
                    model is immune to topological naming problems.

Design: two shells joined in the horizontal plane of the XLR nose axis.
  * Base (lower shell): floor and four walls up to the joint plane. Its front
    wall holds the lower half of the round XLR hole and the lower XLR screw.
    Ribs along the side walls carry the PCB edges. Above the joint plane,
    lips on the side walls (with snap ridges) go into the lid. Its rear wall,
    flush with the PCB edge, rises up to the USB-C axis: the USB-C socket goes
    through the wall thickness, its face flush with the outer face, and the
    wall holds the lower half of a hole fitted to the socket shell.
  * Lid (Couvercle, upper shell): top and four walls down to the joint
    plane. Its front wall holds the upper half of the XLR hole and the upper
    XLR screw; its rear wall, above the USB-C axis, the upper half of the
    USB-C hole. Grooves in the side walls snap
    onto the ridges of the base. Pads clamp the PCB edges from above. The LED
    holes follow the LED domes and open as small chamfered windows.
  Assembly: lower the PCB into the base (the XLR latch stays in front of the
  wall, the nose and the USB-C socket drop into their half holes), lower the lid until it snaps,
  then fit the two XLR screws. Each screw goes through one shell into the
  XLR, so the screws also hold the two shells together at the front.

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
    ("nano_x0", "=Bind_NanoPcb.Shape.BoundBox.XMin", "Nano board left"),
    ("nano_x1", "=Bind_NanoPcb.Shape.BoundBox.XMax", "Nano board right"),
    ("nano_y0", "=Bind_NanoPcb.Shape.BoundBox.YMin", "Nano board rear end (overhangs the PCB)"),
    ("nano_z0", "=Bind_NanoPcb.Shape.BoundBox.ZMin", "Nano board bottom"),
    ("hdr_z1", "=Bind_Headers.Shape.BoundBox.ZMax", "Highest part under the lid (headers)"),
    ("led1_x", "=Bind_LED1.Shape.CenterOfGravity.x", "LED 1 axis x (the flange flat offsets the bounding box)"),
    ("led1_y", "=Bind_LED1.Shape.CenterOfGravity.y", "LED 1 axis y (the flange flat offsets the bounding box)"),
    ("led2_x", "=Bind_LED2.Shape.CenterOfGravity.x", "LED 2 axis x (the flange flat offsets the bounding box)"),
    ("led2_y", "=Bind_LED2.Shape.CenterOfGravity.y", "LED 2 axis y (the flange flat offsets the bounding box)"),
    ("led1_z1", "=Bind_LED1.Shape.BoundBox.ZMax", "LED 1 dome top"),
    ("led2_z1", "=Bind_LED2.Shape.BoundBox.ZMax", "LED 2 dome top"),
    ("# Component model constants (Neutrik NC3FAH, USB-C socket, 5 mm LEDs)", None, None),
    ("xlr_nose_r", 11.0, "XLR nose radius"),
    ("xlr_nose_dx", 12.85, "Nose axis from the housing left side"),
    ("xlr_nose_dz", 16.65, "Nose axis above the latch bottom"),
    ("xlr_face_dy", 6.9, "Housing front face behind the latch front"),
    ("xlr_screw_d", 9.9, "Screw holes: diagonal offset from the nose axis (x and z)"),
    ("usb_shell_w", 8.94, "USB-C socket shell width"),
    ("usb_shell_h", 3.16, "USB-C socket shell height (from the socket top)"),
    ("usb_shell_r", 1.28, "USB-C socket shell corner radius"),
    ("led_r", 2.45, "LED body and dome radius"),
    ("# Design parameters", None, None),
    ("clr", 0.3, "PCB to wall clearance"),
    ("t_side", 2.6, "Side wall thickness"),
    ("t_front", 2.3, "Front wall (XLR nose sticks out 0.45 mm)"),
    ("t_floor", 2.0, "Floor thickness"),
    ("t_top", 2.0, "Top thickness"),
    ("floor_clr", 0.3, "Box bottom below the XLR latch"),
    ("lid_gap", 1.06, "Lid inner face above the headers"),
    ("fit", 0.15, "Clearance between the shells (lips, skirts)"),
    ("face_gap", 0.1, "XLR housing face to front wall"),
    ("lip_h", 4.0, "Lips of the base above the joint plane"),
    ("lip_t", 1.2, "Lip thickness"),
    ("rib_w", 1.3, "PCB support ribs: width under the board edges"),
    ("clamp_w", 1.5, "Lid pads on the PCB edges: width"),
    ("clamp_l", 8.0, "Lid pads: length"),
    ("clamp_gap", 0.1, "Lid pads to board top"),
    ("clamp1_y", 6.0, "Pad 1 start, from the board rear edge"),
    ("clamp2_y", 30.0, "Pad 2 start, from the board rear edge"),
    ("clamp3_y", 56.0, "Pad 3 start, from the board rear edge"),
    ("snap_r", 0.5, "Snap ridge radius (base lips)"),
    ("groove_r", 0.6, "Snap groove radius (lid)"),
    ("snap_dz", 2.0, "Snap axis above the joint plane"),
    ("snap_y0", 8.0, "Snap start, from the board rear edge"),
    ("snap_y1", 58.0, "Snap end, from the board rear edge"),
    ("nose_clr", 0.2, "XLR nose to its hole"),
    ("screw_hole_d", 3.2, "Holes for the XLR screws"),
    ("usb_clr", 0.15, "USB-C socket shell to its hole"),
    ("usb_recess", 0.0, "USB-C socket face behind the rear outer face"),
    ("led_clr", 0.15, "LED body and dome to their pocket"),
    ("led_win_d", 2.5, "LED window diameter in the top face"),
    ("led_chamfer", 0.4, "LED window chamfer (45 deg)"),
    ("pry_w", 6.0, "Opening notch width"),
    ("pry_h", 1.0, "Opening notch height"),
    ("pry_y", 5.0, "Opening notch centre, from the board rear edge"),
    ("# Derived values (do not edit)", None, None),
    ("xlr_cx", "=xlr_x0 + xlr_nose_dx", "XLR nose axis x"),
    ("xlr_cz", "=xlr_z0 + xlr_nose_dz", "XLR nose axis z = joint plane"),
    ("xlr_face", "=xlr_y1 - xlr_face_dy", "XLR housing front face"),
    ("usb_cx", "=(usb_x0 + usb_x1) / 2", "USB axis x"),
    ("usb_cz", "=usb_z1 - usb_shell_h / 2", "USB axis z = rear joint plane"),
    ("usb_hw", "=usb_shell_w / 2 + usb_clr", "USB-C hole half width"),
    ("usb_hh", "=usb_shell_h / 2 + usb_clr", "USB-C hole half height"),
    ("usb_hr", "=usb_shell_r + usb_clr", "USB-C hole corner radius"),
    ("xi0", "=pcb_x0 - clr", "Inner face, left"),
    ("xi1", "=pcb_x1 + clr", "Inner face, right"),
    ("yi0", "=pcb_y0 - clr", "Inner face, rear (at the PCB edge)"),
    ("yi1", "=xlr_face + face_gap", "Inner face, front"),
    ("xo0", "=xi0 - t_side", "Outer face, left"),
    ("xo1", "=xi1 + t_side", "Outer face, right"),
    ("yo0", "=usb_y0 - usb_recess", "Outer face, rear (USB-C socket face)"),
    ("yo1", "=yi1 + t_front", "Outer face, front"),
    ("z_bot", "=env_zmin - floor_clr", "Box bottom"),
    ("z_floor", "=z_bot + t_floor", "Floor top"),
    ("z_joint", "=xlr_cz", "Joint plane between the shells"),
    ("z_lip", "=z_joint + lip_h", "Lip top"),
    ("z_top_in", "=hdr_z1 + lid_gap", "Lid inner face"),
    ("z_top", "=z_top_in + t_top", "Box top"),
    ("z_snap", "=z_joint + snap_dz", "Snap axis"),
    ("xr0", "=xi0 - lip_t", "Lip outer face, left"),
    ("xr1", "=xi1 + lip_t", "Lip outer face, right"),
    ("nose_r", "=xlr_nose_r + nose_clr", "XLR hole radius"),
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

    def sphere(self, name, additive, x, y, z, r):
        kind = "PartDesign::AdditiveSphere" if additive else "PartDesign::SubtractiveSphere"
        f = self.body.newObject(kind, name)
        self._attach(f, x, y, z)
        f.setExpression("Radius", r)
        return f

    def cone_z(self, name, additive, x, y, z0, r0, r1, h):
        """Cone of axis Z from z0 (radius r0) up to z0 + h (radius r1)."""
        kind = "PartDesign::AdditiveCone" if additive else "PartDesign::SubtractiveCone"
        f = self.body.newObject(kind, name)
        self._attach(f, x, y, z0)
        f.setExpression("Radius1", r0)
        f.setExpression("Radius2", r1)
        f.setExpression("Height", h)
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
def usb_hole(b):
    """Hole fitted to the USB-C socket shell (rounded rectangle) through the
    rear wall. Each shell gets the half it holds."""
    y0, y1 = p("yo0 - 1"), p("yi0 + 1")
    b.box("UsbHoleWide", False, p("usb_cx - usb_hw"), p("usb_cx + usb_hw"), y0, y1,
          p("usb_cz - usb_hh + usb_hr"), p("usb_cz + usb_hh - usb_hr"))
    b.box("UsbHoleTall", False, p("usb_cx - usb_hw + usb_hr"), p("usb_cx + usb_hw - usb_hr"),
          y0, y1, p("usb_cz - usb_hh"), p("usb_cz + usb_hh"))
    for sx in ("-", "+"):
        for sz in ("-", "+"):
            name = "UsbHole%s%s" % ("L" if sx == "-" else "R", "B" if sz == "-" else "T")
            b.cyl_y(name, False, p("usb_cx %s (usb_hw - usb_hr)" % sx),
                    p("usb_cz %s (usb_hh - usb_hr)" % sz), p("usb_hr"), y0, y1)


def make_base(doc):
    body = doc.addObject("PartDesign::Body", "Base")
    body.Label = "Base"
    b = Builder(body)
    b.box("Shell", True, p("xo0"), p("xo1"), p("yo0"), p("yo1"), p("z_bot"), p("z_joint"))
    b.box("Cavity", False, p("xi0"), p("xi1"), p("yi0"), p("yi1"), p("z_floor"),
          p("z_joint + 1"))
    # Rear wall, up to the USB-C axis.
    b.box("RearWall", True, p("xo0"), p("xo1"), p("yo0"), p("yi0 + 0.01"),
          p("z_joint - 0.01"), p("usb_cz"))
    # Lips above the joint plane on the sides, with the snap ridges. None at
    # the front, where the XLR nose is.
    b.box("LipLeft", True, p("xr0"), p("xi0 + 0.01"), p("yi0 - 0.01"), p("yi1 - fit"),
          p("z_joint - 0.01"), p("z_lip"))
    b.box("LipRight", True, p("xi1 - 0.01"), p("xr1"), p("yi0 - 0.01"), p("yi1 - fit"),
          p("z_joint - 0.01"), p("z_lip"))
    b.cyl_y("SnapLeft", True, p("xr0"), p("z_snap"), p("snap_r"),
            p("pcb_y0 + snap_y0"), p("pcb_y0 + snap_y1"))
    b.cyl_y("SnapRight", True, p("xr1"), p("z_snap"), p("snap_r"),
            p("pcb_y0 + snap_y0"), p("pcb_y0 + snap_y1"))
    # Ribs carrying the PCB edges, from the floor to the board bottom.
    # Above the lips they stand clear of the wall, which belongs to the lid there.
    b.box("RibLeft", True, p("xi0 - 0.01"), p("xi0 + rib_w"), p("yi0"), p("yi1"),
          p("z_floor - 0.01"), p("z_lip"))
    b.box("RibLeftTop", True, p("xi0 + fit"), p("xi0 + rib_w"), p("yi0"), p("yi1"),
          p("z_lip - 0.01"), p("pcb_bot"))
    b.box("RibRight", True, p("xi1 - rib_w"), p("xi1 + 0.01"), p("yi0"), p("yi1"),
          p("z_floor - 0.01"), p("z_lip"))
    b.box("RibRightTop", True, p("xi1 - rib_w"), p("xi1 - fit"), p("yi0"), p("yi1"),
          p("z_lip - 0.01"), p("pcb_bot"))
    # Lower half of the XLR hole, lower XLR screw.
    b.cyl_y("NoseHole", False, p("xlr_cx"), p("xlr_cz"), p("nose_r"),
            p("yi1 - 1"), p("yo1 + 1"))
    b.cyl_y("ScrewHole", False, p("xlr_cx - xlr_screw_d"), p("xlr_cz - xlr_screw_d"),
            p("screw_hole_d / 2"), p("yi1 - 1"), p("yo1 + 1"))
    # Lower half of the USB-C hole; pocket for the end of the Nano board,
    # open at the top so that the PCB drops in.
    usb_hole(b)
    b.box("NanoPocket", False, p("nano_x0 - clr"), p("nano_x1 + clr"), p("nano_y0 - clr"),
          p("yi0 + 1"), p("nano_z0 - clr"), p("usb_cz + 1"))
    return body


def make_lid(doc):
    body = doc.addObject("PartDesign::Body", "Couvercle")
    body.Label = "Couvercle"
    b = Builder(body)
    b.box("Shell", True, p("xo0"), p("xo1"), p("yo0"), p("yo1"), p("z_joint"), p("z_top"))
    # Room for the rear wall of the base, below the USB-C axis.
    b.box("RearWallRoom", False, p("xo0 - 1"), p("xo1 + 1"), p("yo0 - 1"), p("yi0 + fit"),
          p("z_joint - 1"), p("usb_cz"))
    b.box("Cavity", False, p("xi0"), p("xi1"), p("yi0"), p("yi1"), p("z_joint - 1"),
          p("z_top_in"))
    # Room for the lips of the base.
    b.box("LipRecess", False, p("xr0 - fit"), p("xr1 + fit"), p("yi0 - fit"), p("yi1"),
          p("z_joint - 1"), p("z_lip + fit"))
    b.cyl_y("GrooveLeft", False, p("xr0"), p("z_snap"), p("groove_r"),
            p("pcb_y0 + snap_y0 - 1"), p("pcb_y0 + snap_y1 + 1"))
    b.cyl_y("GrooveRight", False, p("xr1"), p("z_snap"), p("groove_r"),
            p("pcb_y0 + snap_y0 - 1"), p("pcb_y0 + snap_y1 + 1"))
    # PCB clamp pads.
    for i in (1, 2, 3):
        y0 = p("pcb_y0 + clamp%d_y" % i)
        y1 = p("pcb_y0 + clamp%d_y + clamp_l" % i)
        z0 = p("pcb_top + clamp_gap")
        z1 = p("z_top_in + 0.1")
        b.box("PadLeft%d" % i, True, p("xi0"), p("xi0 + clamp_w"), y0, y1, z0, z1)
        b.box("PadRight%d" % i, True, p("xi1 - clamp_w"), p("xi1"), y0, y1, z0, z1)
    # Upper half of the XLR hole, upper XLR screw.
    b.cyl_y("NoseHole", False, p("xlr_cx"), p("xlr_cz"), p("nose_r"),
            p("yi1 - 1"), p("yo1 + 1"))
    b.cyl_y("ScrewHole", False, p("xlr_cx + xlr_screw_d"), p("xlr_cz + xlr_screw_d"),
            p("screw_hole_d / 2"), p("yi1 - 1"), p("yo1 + 1"))
    # Upper half of the USB-C hole.
    usb_hole(b)
    # LEDs: a pocket that follows the body and the dome, then a small window
    # with a 45 deg chamfer in the top face.
    for i in (1, 2):
        x, y = p("led%d_x" % i), p("led%d_y" % i)
        dome = p("led%d_z1 - led_r" % i)
        b.cyl_z("LedPocket%d" % i, False, x, y, p("led_r + led_clr"), p("z_top_in - 1"),
                dome)
        b.sphere("LedDome%d" % i, False, x, y, dome, p("led_r + led_clr"))
        b.cyl_z("LedWindow%d" % i, False, x, y, p("led_win_d / 2"), dome, p("z_top + 1"))
        b.cone_z("LedChamfer%d" % i, False, x, y, p("z_top - led_chamfer"),
                 p("led_win_d / 2"), p("led_win_d / 2 + led_chamfer + 1"),
                 p("led_chamfer + 1"))
    # Opening notches at the bottom of the side walls, at the rear.
    y0, y1 = p("pcb_y0 + pry_y - pry_w / 2"), p("pcb_y0 + pry_y + pry_w / 2")
    b.box("PryLeft", False, p("xo0 - 1"), p("xr0 - fit + 0.01"), y0, y1,
          p("z_joint - 1"), p("z_joint + pry_h"))
    b.box("PryRight", False, p("xr1 + fit - 0.01"), p("xo1 + 1"), y0, y1,
          p("z_joint - 1"), p("z_joint + pry_h"))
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
        "Bind_NanoPcb": sub_path(board, label_starts("pcb chinese nano")),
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
