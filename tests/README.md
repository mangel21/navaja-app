# Tests

## Unit tests

```powershell
python -m unittest discover -s tests -p "test_*.py"
```

CI runs them on Windows for every pull request (`.github/workflows/tests.yml`). The video tests are skipped when
FFmpeg is not found; `packaging\fetch_tools.ps1` puts it in `vendor/tools`.

| File | What it checks |
|---|---|
| `test_remote.py` | Phone access: pairing and attempt limits, session cookies and idle expiry, signed links and their expiry, revoking a phone, blocked uploads, served file types, denied folders, Tailscale Funnel rejection, operation and option validation. |
| `test_updates.py` | New version notice from GitHub Releases and the Microsoft Store mode. |
| `test_i18n.py` | Spanish and English translation files stay in sync. |
| `test_iphone_audio.py` | iPhone MOV files with an APAC spatial audio track keep their AAC audio (CPU and GPU, copy, compress, extract audio). Builds its own samples. |
| `test_same_format.py` | Converting to the same format does not touch the original; explicit re-encoding, stream copy and resizing. |
| `test_overwrite.py` | Output naming when a file with the same name already exists. |
| `test_taskbar.py` | Windows shortcut identity and taskbar icon, on a temporary shortcut and a hidden window. |

## Conversion bench

```powershell
python tests/make_fixtures.py               # sample files in tests/fixtures (ignored by git)
python tests/run_all.py --only image        # one family: image, video, audio, pdf, document, data, model3d
python tests/run_all.py --fast              # one sample per operation and output
python tests/run_all.py                     # everything
```

Each run writes a JSON report to `tests/out/` with the full errors. Conversions that need Word or PowerPoint are
reported apart as «requieren Office» when Office is not available. The last full run before the 1.0 release passed
907 conversions with no failures.

## Phone app with fake data

```powershell
python tests/remote_mock.py 8791
```

Serves `ui/remote/` with a fake PC behind it, to work on the phone interface without pairing a real phone.
