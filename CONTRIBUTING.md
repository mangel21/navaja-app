# Contributing to Navaja

Thanks for wanting to help. Issues and pull requests are welcome in English or Spanish.

## Before you start

- **Found a bug?** Open an issue with the bug report template. Say which kind of file failed (you don't need to attach
  a private file), your Navaja version (Settings → Version) and your Windows version.
- **Want a new feature?** Open an issue first and describe the problem it solves. Navaja tries to stay small and fast:
  a feature goes in when most people would use it in their first month and it can be explained in one line. Some
  things are out of scope on purpose: a file explorer, media players, a PDF reader with annotations, and downloading
  videos from YouTube, Instagram and similar sites. The full reasoning is in [docs/PRODUCTO.md](docs/PRODUCTO.md)
  (Spanish).
- **Small fixes** (typos, translations, obvious bugs) can go straight to a pull request.
- Issues labelled `good first issue` are a good place to start.

## Set up

You need Windows 10/11 (64-bit) and Python 3.13.

```powershell
git clone https://github.com/mangel21/navaja-app
cd navaja-app
python -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File packaging\fetch_tools.ps1   # FFmpeg into vendor/tools
python main.py
```

Useful while developing:

```powershell
python scripts/servidor_dev.py 8765   # desktop interface in a normal browser: http://127.0.0.1:8765/?dev
python tests/remote_mock.py 8791      # phone web app with fake data
```

To keep your own Navaja install untouched, set `NAVAJA_HOME` (settings and cache), `NAVAJA_PORT`, `NAVAJA_UI_PORT`,
`NAVAJA_REMOTE_PORT` (ports) and `NAVAJA_REMOTE_DIR` (files that go to and from the phone).

## Tests

```powershell
python -m unittest discover -s tests -p "test_*.py"   # unit tests, also run by CI on every pull request
python tests/make_fixtures.py                          # sample files for the conversion bench
python tests/run_all.py --only pdf                     # conversion bench for one family
```

If you change an engine, run its family in the bench (`image`, `video`, `audio`, `pdf`, `document`, `data`,
`model3d`). If you have [ruff](https://docs.astral.sh/ruff/), run `ruff check .` too.

## How the code is organised

- Each conversion is a function in `navaja/engines/<family>.py` with an `@operation(...)` decorator that declares its
  inputs, outputs and options (see `navaja/registry.py`). The desktop window, the command line and the phone app read
  that catalogue, so a new operation appears in all three without touching the interface.
- The interface (`ui/`) and the phone app (`ui/remote/`) are plain HTML, CSS and JavaScript modules, with no framework
  and no build step.
- `navaja/api.py` is everything the interface can ask Python for. `navaja/remote.py` is the server for the phone.

Code comments and most documents in `docs/` are in Spanish. You don't need to write in Spanish to contribute.

## Translations

- Interface text: `ui/i18n/es.json` and `ui/i18n/en.json`, with the same keys in both.
- Text that comes from Python (operation names, options, errors, the command line) is written in Spanish in the code
  and translated in `ui/i18n/python-en.json`, keyed by the Spanish text.
- A new language needs all three files plus the language list in Settings. Open an issue first so we can plan it.

## Pull requests

- One topic per pull request. Say what changes and why, and add a screenshot if the interface changes.
- Follow the style of the code around you.
- Talk about new dependencies in an issue first: installer size and licenses matter.
- No telemetry and no new network calls.
- Changes to `navaja/remote.py` or `ui/remote/` get a closer review because they are reachable from another device.
  Add or update tests in `tests/test_remote.py`.

## Security

Please don't open public issues for vulnerabilities. See [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is licensed under the [GNU AGPL v3](LICENSE), like the rest of
the project.
