"""Licencia (Lemon Squeezy simulado) y aviso de versiones.

    python -m unittest tests.test_license
"""
from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from navaja import brand, license as lic, updates  # noqa: E402

OK_META = {"store_id": 11, "product_id": 22, "product_name": "Navaja", "variant_name": "Licencia",
           "customer_name": "Ana", "customer_email": "ana@example.com"}


def answer(responses):
    """Sustituye a la API: responde según la acción y apunta lo que se envía."""
    sent = []

    def fake(action, data, timeout=12):
        sent.append((action, data))
        res = responses[action]
        if isinstance(res, Exception):
            raise res
        return res

    return fake, sent


class LicenseTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        patcher = mock.patch.multiple(brand, LEMON_STORE_ID=11, LEMON_PRODUCT_ID=22)
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_trial_then_activate_and_release(self) -> None:
        L = lic.License(self.dir)
        self.assertFalse(L.status()["valid"])
        self.assertFalse(L.status()["nag"])
        fake, sent = answer({
            "activate": {"activated": True, "license_key": {"activation_usage": 1, "activation_limit": 3},
                         "instance": {"id": "inst-1"}, "meta": OK_META},
            "deactivate": {"deactivated": True},
        })
        with mock.patch.object(lic, "_post", fake):
            res = L.activate("  KEY-1234-5678-ABCD  ")
            self.assertTrue(res["ok"], res)
            st = L.status()
            self.assertTrue(st["valid"])
            self.assertEqual((st["name"], st["activations"], st["limit"]), ("Ana", 1, 3))
            self.assertEqual(sent[0][1]["license_key"], "KEY-1234-5678-ABCD")
            self.assertNotIn("KEY-1234-5678-ABCD", st["key_hint"])
            # Sigue activada al volver a abrir Navaja
            self.assertTrue(lic.License(self.dir).status()["valid"])
            res = L.deactivate()
            self.assertEqual(sent[-1], ("deactivate", {"license_key": "KEY-1234-5678-ABCD", "instance_id": "inst-1"}))
            self.assertFalse(res["status"]["valid"])

    def test_foreign_key_is_rejected_and_released(self) -> None:
        L = lic.License(self.dir)
        fake, sent = answer({
            "activate": {"activated": True, "license_key": {}, "instance": {"id": "x"}, "meta": {**OK_META, "store_id": 99}},
            "deactivate": {"deactivated": True},
        })
        with mock.patch.object(lic, "_post", fake):
            res = L.activate("OTHER-STORE-KEY")
        self.assertFalse(res["ok"])
        self.assertEqual(sent[-1][0], "deactivate")
        self.assertFalse(L.status()["valid"])

    def test_errors_are_explained(self) -> None:
        L = lic.License(self.dir)
        fake, _ = answer({"activate": {"activated": False, "error": "This license key has reached the activation limit."}})
        with mock.patch.object(lic, "_post", fake):
            self.assertIn("máximo de equipos", L.activate("KEY-1234-5678")["error"])
        fake, _ = answer({"activate": lic.LicenseError("No hay conexión con la tienda.")})
        with mock.patch.object(lic, "_post", fake):
            self.assertIn("conexión", L.activate("KEY-1234-5678")["error"])

    def test_recheck(self) -> None:
        L = lic.License(self.dir)
        L.data.update({"key": "K-123456789", "instance_id": "i", "state": "active", "checked_at": 0})
        fake, _ = answer({"validate": lic.LicenseError("offline")})
        with mock.patch.object(lic, "_post", fake):
            L.recheck()
        self.assertTrue(L.status()["valid"])  # sin conexión, sigue valiendo
        fake, _ = answer({"validate": {"valid": False, "error": "license_key disabled", "license_key": {"status": "disabled"}, "meta": OK_META}})
        with mock.patch.object(lic, "_post", fake):
            L.recheck(force=True)
        self.assertFalse(L.status()["valid"])
        self.assertEqual(L.status()["state"], "invalid")

    def test_nag_after_two_weeks(self) -> None:
        L = lic.License(self.dir)
        L.data["first_run"] = time.time() - 15 * 86400
        self.assertTrue(L.status()["nag"])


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


if __name__ == "__main__":
    unittest.main()
