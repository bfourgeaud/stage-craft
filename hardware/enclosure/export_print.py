# -*- coding: utf-8 -*-
"""
Exports Boitier3D.3mf from Modele3D.FCStd: the Base and Couvercle bodies,
in print orientation (base on its floor, lid upside down on its top face),
side by side. Recomputes the model first, so the export always matches the
current PCB and parameters.

    "<FreeCAD>/bin/freecadcmd.exe" -c "exec(open('hardware/enclosure/export_print.py').read())"
"""

import os

import FreeCAD as App
import Mesh

V = App.Vector

if "__file__" in globals():
    HERE = os.path.dirname(os.path.abspath(__file__))
else:  # exec() from the repository root
    HERE = os.path.join(os.getcwd(), "hardware", "enclosure")
FCSTD = os.path.join(HERE, "Modele3D.FCStd")
OUT_3MF = os.path.join(HERE, "Boitier3D.3mf")
GAP = 10.0  # mm between the two parts on the plate


def export(path=FCSTD, out=OUT_3MF):
    doc = App.openDocument(path)
    doc.recompute()
    base = doc.getObject("Base").Shape.copy()
    lid = doc.getObject("Couvercle").Shape.copy()
    for name, shape in (("Base", base), ("Couvercle", lid)):
        if not shape.isValid() or len(shape.Solids) != 1:
            raise RuntimeError(name + " is not a single valid solid")

    bb = base.BoundBox
    base.translate(V(-bb.XMin, -bb.YMin, -bb.ZMin))
    lid.rotate(V(0, 0, 0), V(1, 0, 0), 180)
    lb = lid.BoundBox
    lid.translate(V(-lb.XMin + bb.XLength + GAP, -lb.YMin, -lb.ZMin))

    tmp = App.newDocument("PrintExport")
    try:
        parts = []
        for name, shape in (("Base", base), ("Couvercle", lid)):
            o = tmp.addObject("Part::Feature", name)
            o.Shape = shape
            parts.append(o)
        Mesh.export(parts, out, tolerance=0.02)
    finally:
        App.closeDocument(tmp.Name)
    print("Written: " + out)


if __name__ == "__main__" or "__file__" not in globals():
    export()
