"""Licencia (API de Polar simulada) y aviso de versiones.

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

ORG = "org-navaja"
KEY_INFO = {"id": "lk1", "organization_id": ORG, "benefit_id": "ben-1", "status": "granted", "usage": 1,
            "limit_activations": 3, "customer": {"name": "Ana", "email": "ana@example.com"}}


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
        patcher = mock.patch.multiple(brand, POLAR_ORG_ID=ORG, POLAR_BENEFIT_ID="ben-1")
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_trial_then_activate_and_release(self) -> None:
        L = lic.License(self.dir)
        self.assertFalse(L.status()["valid"])
        self.assertFalse(L.status()["nag"])
        fake, sent = answer({
            "activate": (200, {"id": "act-1", "license_key": KEY_INFO}),
            "deactivate": (204, {}),
        })
        with mock.patch.object(lic, "_post", fake):
            res = L.activate("  NAVAJA-1234-5678-ABCD  ")
            self.assertTrue(res["ok"], res)
            st = L.status()
            self.assertTrue(st["valid"])
            self.assertEqual((st["name"], st["activations"], st["limit"]), ("Ana", 1, 3))
            self.assertEqual(sent[0][1]["key"], "NAVAJA-1234-5678-ABCD")
            self.assertEqual(sent[0][1]["organization_id"], ORG)
            self.assertNotIn("NAVAJA-1234-5678-ABCD", st["key_hint"])
            self.assertTrue(lic.License(self.dir).status()["valid"])  # sigue activada al volver a abrir Navaja
            res = L.deactivate()
            self.assertEqual(sent[-1], ("deactivate", {"key": "NAVAJA-1234-5678-ABCD", "organization_id": ORG,
                                                       "activation_id": "act-1"}))
            self.assertFalse(res["status"]["valid"])
            self.assertEqual(res["warning"], "")

    def test_other_benefit_is_rejected_and_released(self) -> None:
        L = lic.License(self.dir)
        fake, sent = answer({
            "activate": (200, {"id": "act-9", "license_key": {**KEY_INFO, "benefit_id": "otro"}}),
            "deactivate": (204, {}),
        })
        with mock.patch.object(lic, "_post", fake):
            res = L.activate("OTRA-CLAVE-1234")
        self.assertFalse(res["ok"])
        self.assertEqual(sent[-1][0], "deactivate")
        self.assertFalse(L.status()["valid"])

    def test_errors_are_explained(self) -> None:
        L = lic.License(self.dir)
        fake, _ = answer({"activate": (403, {"detail": "License key activation limit already reached"})})
        with mock.patch.object(lic, "_post", fake):
            self.assertIn("máximo de equipos", L.activate("KEY-1234-5678")["error"])
        fake, _ = answer({"activate": (404, {"detail": "Not found"})})
        with mock.patch.object(lic, "_post", fake):
            self.assertIn("no existe", L.activate("KEY-1234-5678")["error"])
        fake, _ = answer({"activate": lic.LicenseError("No hay conexión con la tienda.")})
        with mock.patch.object(lic, "_post", fake):
            self.assertIn("conexión", L.activate("KEY-1234-5678")["error"])
        with mock.patch.object(brand, "POLAR_ORG_ID", ""):
            self.assertIn("tienda", L.activate("KEY-1234-5678")["error"])

    def test_recheck(self) -> None:
        L = lic.License(self.dir)
        L.data.update({"key": "K-123456789", "instance_id": "act-1", "state": "active", "checked_at": 0})
        fake, _ = answer({"validate": lic.LicenseError("offline")})
        with mock.patch.object(lic, "_post", fake):
            L.recheck()
        self.assertTrue(L.status()["valid"])  # sin conexión, sigue valiendo
        fake, _ = answer({"validate": (503, {})})
        with mock.patch.object(lic, "_post", fake):
            L.recheck(force=True)
        self.assertTrue(L.status()["valid"])  # la tienda caída tampoco la invalida
        fake, _ = answer({"validate": (200, {**KEY_INFO, "status": "revoked"})})
        with mock.patch.object(lic, "_post", fake):
            L.recheck(force=True)
        self.assertFalse(L.status()["valid"])
        self.assertEqual(L.status()["state"], "invalid")

    def test_store_edition_is_always_licensed(self) -> None:
        """En la Microsoft Store la compra la gestiona Microsoft: ni recordatorio ni llamadas a Polar."""
        L = lic.License(self.dir)
        L.data["first_run"] = time.time() - 60 * 86400
        fake, sent = answer({})
        with mock.patch.object(brand, "IS_STORE", True), mock.patch.object(lic, "_post", fake):
            st = L.status()
            self.assertEqual((st["valid"], st["nag"], st["state"]), (True, False, "store"))
            self.assertTrue(L.activate("CUALQUIER-CLAVE")["ok"])
            L.data.update({"key": "K-123456789", "instance_id": "a", "checked_at": 0})
            L.recheck(force=True)
        self.assertEqual(sent, [])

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
