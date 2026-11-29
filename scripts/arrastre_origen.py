"""Ventanita que arrastra un archivo con el arrastre de Windows (hace de Explorador en la prueba)."""
import sys

import webview.platforms.winforms  # noqa: F401  carga pythonnet
import clr  # noqa: F401
from System import Array, String
from System.Drawing import Point, Size
from System.Windows.Forms import Application, DataFormats, DataObject, DragDropEffects, Form, FormStartPosition, Label

path = sys.argv[1]
f = Form()
f.Text = "origen-arrastre"
f.StartPosition = FormStartPosition.Manual
f.Location = Point(1500, 700)
f.Size = Size(300, 200)
lab = Label()
lab.Text = "arrastra"
from System.Windows.Forms import DockStyle
lab.Dock = DockStyle.Fill


def down(_s, _e):
    print("down", flush=True)
    r = lab.DoDragDrop(DataObject(DataFormats.FileDrop, Array[String]([path])), DragDropEffects.Copy)
    print("result", r, flush=True)


lab.MouseDown += down
f.Controls.Add(lab)
from System.Threading import ApartmentState, Thread, ThreadStart
t = Thread(ThreadStart(lambda: Application.Run(f)))
t.SetApartmentState(ApartmentState.STA)  # el arrastre de Windows (OLE) solo funciona en un hilo STA
t.Start()
t.Join()
