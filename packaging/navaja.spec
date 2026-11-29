# -*- mode: python ; coding: utf-8 -*-
import json
import shutil
import sys
from importlib.metadata import distribution
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files
from PyInstaller.utils.win32.versioninfo import (
    FixedFileInfo, StringFileInfo, StringStruct, StringTable,
    VarFileInfo, VarStruct, VSVersionInfo,
)

root = Path(SPECPATH).resolve().parent
sys.path.insert(0, str(root))

from navaja import brand
from navaja.engines import ENGINES


def wheel_licenses():
    # Incluye los avisos de las ruedas, también los de bibliotecas nativas embebidas.
    build_only = {"altgraph", "pefile", "pywin32-ctypes"}
    names = ["pyinstaller"]
    for line in (root / "packaging" / "constraints-windows.txt").read_text(encoding="utf-8").splitlines():
        if "==" in line:
            name = line.split("==", 1)[0]
            if name not in build_only:
                names.append(name)
    for name in names:
        wheel = distribution(name)
        for entry in wheel.files or ():
            is_notice = entry.name.lower().startswith(("license", "copying", "notice", "copyright"))
            in_metadata = any(part.endswith(".dist-info") for part in entry.parts)
            if in_metadata and ("licenses" in entry.parts or is_notice):
                source = wheel.locate_file(entry)
                if source.is_file():
                    yield str(source), str(Path("licenses") / name / entry.parent)


ffmpeg_tools = root / "vendor" / "tools"
ffmpeg_pin = json.loads((root / "packaging" / "ffmpeg-lock.json").read_bytes())["binary"]
ffmpeg_licenses = ffmpeg_tools / Path(ffmpeg_pin["name"]).stem / "licenses"
# Las DLL solo se cargan en los procesos de FFmpeg y FFprobe, junto a sus ejecutables.
tool_files = [(f"tools/{name}", str(ffmpeg_tools / name), "DATA") for name in ffmpeg_pin["files"]]
tool_files.extend(
    (f"tools/licenses/{path.relative_to(ffmpeg_licenses).as_posix()}", str(path), "DATA")
    for path in ffmpeg_licenses.rglob("*") if path.is_file()
)
datas = [
    (str(root / "ui"), "ui"),
    (str(Path(sys.base_prefix) / "LICENSE.txt"), "licenses/Python"),
    (str(root / "packaging" / "licenses" / "WebView2"), "licenses/WebView2"),
    *wheel_licenses(),
    *collect_data_files("cv2", includes=["LICENSE*.txt"]),
    *collect_data_files("pythonnet"),
    *collect_data_files("clr_loader"),
    *collect_data_files("docx"),
    *collect_data_files("trimesh"),
    *collect_data_files("magika"),
    *collect_data_files("onnxruntime", includes=["ThirdPartyNotices.txt"]),
]
hiddenimports = [
    *(f"navaja.engines.{name}" for name in ENGINES),
    "pymupdf", "pandas", "trimesh", "pillow_heif",
    "webview.platforms.winforms", "webview.platforms.edgechromium",
    "clr", "pythonnet", "clr_loader.netfx", "segno",
    "win32com.propsys.propsys", "win32com.shell.shell",
]

# Ambos ejecutables enlazan la misma PYZ y usan las mismas DLL y recursos.
a = Analysis(
    [str(root / "main.py"), str(root / "navaja" / "__main__.py")],
    pathex=[str(root)],
    datas=datas,
    hiddenimports=hiddenimports,
)
pyz = PYZ(a.pure)


def version_info(name, description):
    fields = tuple(map(int, brand.VERSION.split(".")))
    version = fields + (0,) * (4 - len(fields))
    return VSVersionInfo(
        ffi=FixedFileInfo(filevers=version, prodvers=version, fileType=1),
        kids=[
            StringFileInfo([StringTable("040904B0", [
                StringStruct("CompanyName", brand.PUBLISHER),
                StringStruct("FileDescription", description),
                StringStruct("FileVersion", brand.VERSION),
                StringStruct("InternalName", name),
                StringStruct("OriginalFilename", f"{name}.exe"),
                StringStruct("ProductName", brand.NAME),
                StringStruct("ProductVersion", brand.VERSION),
            ])]),
            VarFileInfo([VarStruct("Translation", [0x0409, 1200])]),
        ],
    )


def executable(entry, name, console, description):
    scripts = [script for script in a.scripts
               if Path(script[1]).resolve() != entry]
    return EXE(
        pyz, scripts, [],
        exclude_binaries=True,
        name=name,
        console=console,
        upx=False,
        icon=str(root / "ui" / "navaja.ico"),
        version=version_info(name, description),
    )


gui = executable(root / "navaja" / "__main__.py", brand.NAME, False, brand.NAME)
cli = executable(root / "main.py", "navaja-cli", True, f"{brand.NAME} CLI")

# COLLECT coloca los datos bajo _internal. brand busca FFmpeg junto al EXE.
coll = COLLECT(gui, cli, a.binaries, a.datas, tool_files, upx=False, name=brand.NAME)
bundle = Path(coll.name)
shutil.move(bundle / "_internal" / "tools", bundle / "tools")
