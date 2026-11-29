"""Aviso de versiones y comportamiento de la edición Microsoft Store."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from navaja import brand, updates, winshell
from navaja.api import Api


class UpdatesTest(unittest.TestCase):
    def test_compare(self) -> None:
        self.assertTrue(updates.newer("v1.0.1", "1.0.0"))
        self.assertTrue(updates.newer("1.10.0", "1.9.9"))
        self.assertFalse(updates.newer("1.0.0", "1.0.0"))
        self.assertFalse(updates.newer("", "1.0.0"))

    def test_check_caches_and_survives_offline(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            u = updates.Updates(Path(d))
            latest = {"version": "9.0.0", "url": "https://example.com", "setup": None, "notes": "", "published": None}
            with mock.patch.object(updates, "fetch", return_value=latest) as f:
                self.assertTrue(u.check()["available"])
                u.check()
                self.assertEqual(f.call_count, 1)  # una vez al día
            with mock.patch.object(updates, "fetch", return_value=None):
                res = u.check(force=True)
            self.assertTrue(res["available"])  # se recuerda la última conocida
            self.assertFalse(res["reachable"])


class StoreTest(unittest.TestCase):
    def test_store_override_and_managed_features(self) -> None:
        with mock.patch.dict(os.environ, {"NAVAJA_STORE": "0"}):
            self.assertFalse(brand._packaged())
        with mock.patch.dict(os.environ, {"NAVAJA_STORE": "1"}):
            self.assertTrue(brand._packaged())

        api = Api.__new__(Api)
        api._closing = False
        api._remote = mock.Mock(enabled=False)
        api._settings = {"check_updates": True, "lang": "es"}
        api._updates = mock.Mock()

        with (mock.patch.object(brand, "IS_STORE", True),
              mock.patch("navaja.api.time.sleep"),
              mock.patch.object(winshell, "install") as install):
            api._background_start()
            self.assertTrue(api.app_info()["store_edition"])
            self.assertEqual(api.update_check(force=True),
                             {"current": brand.VERSION, "available": False,
                              "reachable": False, "store_edition": True})
            self.assertEqual(api.windows_integration("install"), {"menu": False, "unavailable": True})
            api._updates.check.assert_not_called()
            install.assert_not_called()


if __name__ == "__main__":
    unittest.main()
