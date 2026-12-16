# -*- coding: utf-8 -*-
"""
StageCraft DMX interface enclosure - parametric generator (FreeCAD 1.0+).

Screwless two-part enclosure for the current PCB (no mounting holes):

  * Base  (Base): floor, side walls, front panel and rear wall up to the
    split plane Z_SPLIT. The PCB rests on two side ledges (z = 0). The XLR
    nose drops into a U-slot in the front panel; the XLR housing face bears
    on the inside of the front panel, the PCB rear edge on the rear wall.
  * Lid (Couvercle): top plate with the two LED holes, walls down to the
    split plane, a skirt that overlaps a rebate on the base (sides + front),
    a tab that closes the U-slot above the XLR nose, the USB window, and
    pads that clamp the PCB edges onto the ledges.
  * The lid snaps onto the base: ridges on the base rebate (long sides)
    engage grooves inside the lid skirt. Two small notches at the rear of
    the skirt take a fingernail or a flat screwdriver to open it.

Coordinates are those of the KiCad STEP export of hardware/pcb
(x right, y towards the XLR, z up, PCB bottom face at z = 0), so the
enclosure can be checked directly against the board 3D model.

Usage (from the repository root):
    "<FreeCAD>/bin/freecadcmd.exe" -c "exec(open('hardware/enclosure/enclosure.py').read())"
or open it as a macro in FreeCAD. It writes, next to this file:
    Modele3D.FCStd  - model: Base, Couvercle and the PCB (reference, if found)
    Boitier3D.3mf   - both parts, in print orientation, for the slicer
The PCB reference is read from hardware/pcb/circuit.step (re-export it from
KiCad after a PCB change: kicad-cli pcb export step --subst-models).
"""

import os

import FreeCAD as App
import Mesh
import Part

V = App.Vector

# --------------------------------------------------------------------------
# Paths
# --------------------------------------------------------------------------
if "__file__" in globals():
    HERE = os.path.dirname(os.path.abspath(__file__))
else:  # exec() from the repository root
    HERE = os.path.join(os.getcwd(), "hardware", "enclosure")
PCB_STEP = os.path.normpath(os.path.join(HERE, "..", "pcb", "circuit.step"))
OUT_FCSTD = os.path.join(HERE, "Modele3D.FCStd")
OUT_3MF = os.path.join(HERE, "Boitier3D.3mf")

# --------------------------------------------------------------------------
# PCB and components (mm, STEP coordinates; from hardware/pcb)
# --------------------------------------------------------------------------
PCB_X0, PCB_X1 = 206.5, 244.5  # board edges (38 mm)
PCB_Y_REAR, PCB_Y_FRONT = -126.0, -57.5  # USB end, XLR end (68.5 mm)
PCB_T = 1.6

XLR_CX, XLR_CZ = 225.75, -12.59  # NC3FAH nose axis
XLR_NOSE_R = 11.0  # nose radius
XLR_FACE_Y = -57.25  # housing front face; the nose ends at -54.5, the latch
# hangs in front of it (y -54.5 to -50.3, down to z = -29.2)
XLR_BODY = (212.9, 238.2, -76.8, -57.5, -25.4)  # x0, x1, y0, y1, z bottom

USB_CX, USB_CZ = 225.55, 7.3  # Nano mini-USB, faces the rear
# The Nano board overhangs the PCB rear edge down to y = -126.9
NANO_X0, NANO_X1, NANO_Y, NANO_Z1 = 216.67, 234.52, -126.9, 5.74
LEDS = [(212.5, -120.3), (239.5, -120.3)]  # 5 mm LEDs, top at z = 12.7
TOP_COMPONENTS_Z = 10.1  # highest part under the lid (Nano headers)

# --------------------------------------------------------------------------
# Enclosure parameters
# --------------------------------------------------------------------------
CLR = 0.3  # PCB to wall clearance
T_SIDE = 2.6  # side wall thickness
T_FRONT = 2.3  # front panel: the XLR nose sticks out 0.35 mm, latch clears it
T_REAR = 2.0  # rear wall: the USB socket ends 0.2 mm behind its face
T_FLOOR = 2.0
T_TOP = 2.0

Z_BOTTOM = -30.0  # outer bottom (below the XLR latch, z = -29.2)
Z_SPLIT = 3.5  # base / lid split plane (below the USB socket, z = 5.7)
Z_TOP_IN = 11.2  # lid inner face (headers at 10.1, LED domes go through)

REBATE_T = 1.2  # inner part of the base wall kept in the rebate
REBATE_Z0 = -0.5  # bottom of the rebate / of the lid skirt
FIT = 0.15  # clearance between skirt and rebate

LEDGE_W = 1.3  # PCB support ledge width (from the wall)
CLAMP_W = 1.5  # lid pads on the PCB edges
CLAMP_GAP = 0.1  # pad to PCB top surface
CLAMP_Y = [(-70.0, -62.0), (-96.0, -88.0), (-120.0, -112.0)]

SNAP_R = 0.5  # ridge radius on the base
SNAP_GROOVE_R = 0.6  # groove radius in the skirt
SNAP_Z = 1.5
SNAP_Y = (-113.0, -72.0)

SLOT_CLR = 0.2  # XLR nose to front panel
TAB_CLR = 0.15  # lid tab to slot sides
TAB_NOSE_CLR = 0.35  # lid tab to XLR nose
TAB_Z_MIN = -6.5  # tab ends here (no paper-thin horns)

USB_W, USB_Z1 = 12.0, 11.0  # USB window width, top (bottom = Z_SPLIT)
LED_HOLE_D = 5.4

PRY_W, PRY_H, PRY_Y = 6.0, 1.0, -121.0  # opening notches in the skirt

# Derived
XI0, XI1 = PCB_X0 - CLR, PCB_X1 + CLR  # inner faces
YI_REAR = PCB_Y_REAR - CLR
YI_FRONT = XLR_FACE_Y + 0.1  # XLR housing face bears on the panel
XO0, XO1 = XI0 - T_SIDE, XI1 + T_SIDE
YO_REAR, YO_FRONT = YI_REAR - T_REAR, YI_FRONT + T_FRONT
Z_FLOOR_IN = Z_BOTTOM + T_FLOOR
Z_TOP = Z_TOP_IN + T_TOP

assert Z_TOP_IN - TOP_COMPONENTS_Z >= 0.8, "lid too close to the Nano headers"
assert XLR_BODY[4] - Z_FLOOR_IN >= 2.0, "floor too close to the XLR body"


def box(x0, x1, y0, y1, z0, z1):
    return Part.makeBox(x1 - x0, y1 - y0, z1 - z0, V(x0, y0, z0))


def cyl_y(x, z, r, y0, y1):
    return Part.makeCylinder(r, y1 - y0, V(x, y0, z), V(0, 1, 0))


def cyl_z(x, y, r, z0, z1):
    return Part.makeCylinder(r, z1 - z0, V(x, y, z0), V(0, 0, 1))


def prism_xz(points, y0, y1):
    """Polygon in the XZ plane (list of (x, z)), extruded from y0 to y1."""
    pts = [V(x, y0, z) for x, z in points]
    face = Part.Face(Part.makePolygon(pts + [pts[0]]))
    return face.extrude(V(0, y1 - y0, 0))


def fuse(shapes):
    out = shapes[0]
    for s in shapes[1:]:
        out = out.fuse(s)
    return out.removeSplitter()


def xlr_slot(y0, y1, clr, z_top):
    """U-slot for the XLR nose: circle + straight sides up to z_top."""
    r = XLR_NOSE_R + clr
    return cyl_y(XLR_CX, XLR_CZ, r, y0, y1).fuse(
        box(XLR_CX - r, XLR_CX + r, y0, y1, XLR_CZ, z_top)
    )


# --------------------------------------------------------------------------
# Base
# --------------------------------------------------------------------------
def make_base():
    shell = box(XO0, XO1, YO_REAR, YO_FRONT, Z_BOTTOM, Z_SPLIT)
    shell = shell.cut(box(XI0, XI1, YI_REAR, YI_FRONT, Z_FLOOR_IN, Z_SPLIT + 1))

    # Rebate: outer part of the side walls and front panel removed.
    rebate = box(XO0 - 1, XO1 + 1, YO_REAR - 1, YO_FRONT + 1, REBATE_Z0, Z_SPLIT + 1)
    rebate = rebate.cut(
        box(XI0 - REBATE_T, XI1 + REBATE_T, YO_REAR - 2, YI_FRONT + REBATE_T,
            REBATE_Z0 - 1, Z_SPLIT + 2)
    )
    shell = shell.cut(rebate)

    # XLR nose slot through the front panel, open towards the lid.
    shell = shell.cut(xlr_slot(YI_FRONT - 1, YO_FRONT + 1, SLOT_CLR, Z_SPLIT + 1))

    parts = [shell]
    # PCB ledges with a 45 degree chamfer underneath (printable, no support).
    for x_wall, d in ((XI0, 1), (XI1, -1)):
        pts = [
            (x_wall, -1.0 - LEDGE_W),
            (x_wall + d * LEDGE_W, -1.0),
            (x_wall + d * LEDGE_W, 0.0),
            (x_wall, 0.0),
        ]
        parts.append(prism_xz(pts, YI_REAR, YI_FRONT))

    # Pedestal under the XLR housing (takes cable loads off the PCB).
    x0, x1, y0, y1, zb = XLR_BODY
    parts.append(box(x0 + 3, x1 - 3, y0 + 3, y1 - 3, Z_FLOOR_IN - 0.1, zb - 0.2))

    # Snap ridges on the rebate (long sides).
    for x in (XI0 - REBATE_T, XI1 + REBATE_T):
        parts.append(cyl_y(x, SNAP_Z, SNAP_R, *SNAP_Y))

    return fuse(parts)


# --------------------------------------------------------------------------
# Lid
# --------------------------------------------------------------------------
def make_lid():
    lid = box(XO0, XO1, YO_REAR, YO_FRONT, REBATE_Z0, Z_TOP)
    lid = lid.cut(box(XI0, XI1, YI_REAR, YI_FRONT, REBATE_Z0 - 1, Z_TOP_IN))

    # Below the split plane only the outer skirt remains (sides + front).
    lid = lid.cut(
        box(XI0 - REBATE_T - FIT, XI1 + REBATE_T + FIT, YO_REAR - 1,
            YI_FRONT + REBATE_T + FIT, REBATE_Z0 - 1, Z_SPLIT)
    )

    # Tab that closes the XLR slot above the nose.
    r = XLR_NOSE_R + SLOT_CLR - TAB_CLR
    tab = box(XLR_CX - r, XLR_CX + r, YI_FRONT, YO_FRONT, TAB_Z_MIN, Z_SPLIT + 0.5)
    tab = tab.cut(cyl_y(XLR_CX, XLR_CZ, XLR_NOSE_R + TAB_NOSE_CLR,
                        YI_FRONT - 1, YO_FRONT + 1))
    # The skirt around the tab must not close the slot below Z_SPLIT except
    # through the tab itself: cut the slot from the skirt, then add the tab.
    lid = lid.cut(xlr_slot(YI_FRONT - 1, YO_FRONT + 1, SLOT_CLR, Z_SPLIT))
    lid = lid.fuse(tab)

    # PCB clamp pads.
    pads = []
    for y0, y1 in CLAMP_Y:
        z0 = PCB_T + CLAMP_GAP
        pads.append(box(XI0, XI0 + CLAMP_W, y0, y1, z0, Z_TOP_IN + 0.1))
        pads.append(box(XI1 - CLAMP_W, XI1, y0, y1, z0, Z_TOP_IN + 0.1))
    lid = fuse([lid] + pads)

    # USB window, open at the split plane.
    lid = lid.cut(box(USB_CX - USB_W / 2, USB_CX + USB_W / 2, YO_REAR - 1,
                      YI_REAR + 1, Z_SPLIT - 1, USB_Z1))
    # Pocket for the Nano board overhang, open at the split plane.
    lid = lid.cut(box(NANO_X0 - CLR, NANO_X1 + CLR, NANO_Y - CLR, YI_REAR + 1,
                      Z_SPLIT - 1, NANO_Z1 + 0.5))
    # LED holes.
    for x, y in LEDS:
        lid = lid.cut(cyl_z(x, y, LED_HOLE_D / 2, Z_TOP_IN - 1, Z_TOP + 1))
    # Snap grooves in the skirt.
    for x in (XI0 - REBATE_T, XI1 + REBATE_T):
        lid = lid.cut(cyl_y(x, SNAP_Z, SNAP_GROOVE_R, SNAP_Y[0] - 1, SNAP_Y[1] + 1))
    # Opening notches at the bottom of the skirt.
    for xa, xb in ((XO0 - 1, XI0 - REBATE_T - FIT + 0.01),
                   (XI1 + REBATE_T + FIT - 0.01, XO1 + 1)):
        lid = lid.cut(box(xa, xb, PRY_Y - PRY_W / 2, PRY_Y + PRY_W / 2,
                          REBATE_Z0 - 1, REBATE_Z0 + PRY_H))
    return lid.removeSplitter()


# --------------------------------------------------------------------------
# Document
# --------------------------------------------------------------------------
def build():
    doc = App.newDocument("Boitier")
    base = make_base()
    lid = make_lid()
    for name, shape in (("Base", base), ("Couvercle", lid)):
        if not shape.isValid():
            raise RuntimeError(name + " is not a valid solid")

    o_base = doc.addObject("Part::Feature", "Base")
    o_base.Shape = base
    o_lid = doc.addObject("Part::Feature", "Couvercle")
    o_lid.Shape = lid

    if os.path.exists(PCB_STEP):
        import Import

        before = set(o.Name for o in doc.Objects)
        Import.insert(PCB_STEP, doc.Name)
        new = [o for o in doc.Objects if o.Name not in before]
        grp = doc.addObject("App::DocumentObjectGroup", "PCB_reference")
        for o in new:
            if not o.InList:
                grp.addObject(o)

    # Colours, when the GUI is up (ignored by freecadcmd).
    if App.GuiUp:
        o_base.ViewObject.ShapeColor = (0.15, 0.15, 0.17)
        o_lid.ViewObject.ShapeColor = (0.55, 0.57, 0.6)
        o_lid.ViewObject.Transparency = 40

    doc.recompute()
    doc.saveAs(OUT_FCSTD)

    # Print orientation: base on its floor, lid on its top face.
    b = base.copy()
    b.translate(V(-XO0, -YO_REAR, -Z_BOTTOM))
    l = lid.copy()
    l.rotate(V(0, 0, 0), V(1, 0, 0), 180)
    bb = l.BoundBox
    l.translate(V(-bb.XMin + (XO1 - XO0) + 10, -bb.YMin, -bb.ZMin))
    pb = doc.addObject("Part::Feature", "Base_print")
    pb.Shape = b
    pl = doc.addObject("Part::Feature", "Couvercle_print")
    pl.Shape = l
    Mesh.export([pb, pl], OUT_3MF, tolerance=0.02)
    doc.removeObject(pb.Name)
    doc.removeObject(pl.Name)

    print("Base      : %.1f x %.1f x %.1f mm, %.1f cm3"
          % (XO1 - XO0, YO_FRONT - YO_REAR, Z_SPLIT - Z_BOTTOM, base.Volume / 1000))
    print("Couvercle : %.1f cm3" % (lid.Volume / 1000))
    print("Enclosure : %.1f x %.1f x %.1f mm"
          % (XO1 - XO0, YO_FRONT - YO_REAR, Z_TOP - Z_BOTTOM))
    print("Written   : %s, %s" % (OUT_FCSTD, OUT_3MF))
    return doc


build()
