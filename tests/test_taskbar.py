"""Comprueba las propiedades que Windows usa al anclar Navaja."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from navaja import brand  # noqa: E402


@unittest.skipUnless(sys.platform == "win32", "Integración con Windows")
class TaskbarTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import pythoncom

        pythoncom.CoInitialize()

    def assert_identity(self, store):
        from win32com.propsys import pscon
        from navaja import winshell

        for key, value in [
            (pscon.PKEY_AppUserModel_ID, winshell.APP_ID),
            (pscon.PKEY_AppUserModel_RelaunchIconResource, f"{winshell.ICON},0"),
            (pscon.PKEY_AppUserModel_RelaunchDisplayNameResource, "Navaja"),
            (pscon.PKEY_AppUserModel_RelaunchCommand, subprocess.list2cmdline(brand.launch_command())),
        ]:
            self.assertEqual(store.GetValue(key).GetValue(), value)

    def test_shortcut_persists_identity_icon_and_launch_arguments(self):
        import pythoncom
        from win32com.propsys import propsys
        from win32com.shell import shell
        from navaja import winshell

        with tempfile.TemporaryDirectory(prefix="navaja-link-") as folder:
            path = Path(folder) / "Navaja.lnk"
            winshell._create_shortcut(path)
            link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
            link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path))
            self.assert_identity(link.QueryInterface(propsys.IID_IPropertyStore))
            self.assertEqual(link.GetArguments(), subprocess.list2cmdline(brand.launch_command()[1:]))
            self.assertEqual(link.GetIconLocation(), (str(winshell.ICON), 0))

    def test_window_has_the_same_pinning_properties(self):
        import win32gui
        from win32com.propsys import propsys
        from navaja import winshell

        # Ventana oculta, sin abrir ni modificar la app del usuario.
        hwnd = win32gui.CreateWindowEx(0, "STATIC", "Navaja test", 0, 0, 0, 1, 1, 0, 0, 0, None)
        try:
            winshell.configure_taskbar(hwnd)
            self.assert_identity(propsys.SHGetPropertyStoreForWindow(hwnd, propsys.IID_IPropertyStore))
        finally:
            win32gui.DestroyWindow(hwnd)


if __name__ == "__main__":
    unittest.main()
