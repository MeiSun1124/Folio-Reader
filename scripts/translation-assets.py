"""Prepare verified Apple Silicon translation assets using the pinned build environment."""
import hashlib
import importlib
import importlib.metadata
import json
import os
import pathlib
import pprint
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import zipfile

root = pathlib.Path(__file__).resolve().parents[1]
assets = root / ".work/language"
receipt = assets / "runtime-manifest.json"


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory():
    files = {}
    for component in ("folio-translate", "licenses"):
        directory = assets / component
        if not directory.is_dir() or directory.is_symlink():
            raise ValueError("Missing release component: " + component)
        for file in directory.rglob("*"):
            name = file.relative_to(assets).as_posix()
            if file.is_symlink():
                if not file.resolve(strict=True).is_relative_to(directory.resolve()) or os.path.isabs(os.readlink(file)):
                    raise ValueError("Translation runtime has an external link")
                files[name] = {"link": os.readlink(file)}
            elif file.is_file():
                if component == "licenses" and (file.suffix in (".py", ".pyc") or "__pycache__" in file.parts):
                    raise ValueError("Unexpected code in translation notices")
                files[name] = digest(file)
    return {"version": 2, "files": files}


if sys.argv[1:] == ["--verify"]:
    if not receipt.is_file() or json.loads(receipt.read_text()) != inventory():
        raise SystemExit("Rebuild translation assets with the pinned requirements and original model archive")
    sys.exit(0)

manifest = json.loads((root / "resources/translation/model.json").read_text())
archive = pathlib.Path(sys.argv[1])
if digest(archive) != manifest["archiveSha256"]:
    raise SystemExit("Upstream Argos archive checksum mismatch")
model = assets / "model"
model.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(archive) as z:
    for item in manifest["files"]:
        dest = model / item["name"]
        data = z.read("translate-en_zh-1_9/" + item["name"])
        assert hashlib.sha256(data).hexdigest() == item["sha256"]
        dest.parent.mkdir(exist_ok=True)
        dest.write_bytes(data)

# CPython's sysconfig data embeds the build machine's install prefix. Substitute the
# deployed runtime path at import time while preserving ABI, platform and compiler metadata.
name = sysconfig._get_sysconfigdata_name()
variables = importlib.import_module(name).build_time_vars
variables = {k: v.replace(sys.base_prefix, "@FOLIO_PREFIX@") if isinstance(v, str) else v
             for k, v in variables.items()}
with tempfile.TemporaryDirectory(prefix="folio-freeze-") as scratch:
    hooks = pathlib.Path(scratch)
    hookdir = hooks / "pre_find_module_path"
    hookdir.mkdir()
    (hooks / (name + ".py")).write_text(
        "import sys\n_variables = " + pprint.pformat(variables) +
        "\nbuild_time_vars = {k: v.replace('@FOLIO_PREFIX@', getattr(sys, '_MEIPASS', sys.base_prefix)) "
        "if isinstance(v, str) else v for k, v in _variables.items()}\n")
    (hookdir / ("hook-" + name + ".py")).write_text(
        "from pathlib import Path\ndef pre_find_module_path(api):\n"
        "    api.search_dirs = [str(Path(__file__).resolve().parents[1])]\n")
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir",
                    "--additional-hooks-dir", str(hooks), "--workpath", str(assets / "build"),
                    "--distpath", str(assets), "--specpath", str(assets), "--name", "folio-translate",
                    "--collect-binaries", "ctranslate2", "--exclude-module", "torch",
                    "--exclude-module", "tensorflow", str(root / "native/translate.py")], check=True)

from PyInstaller.archive.readers import CArchiveReader

frozen = CArchiveReader(str(assets / "folio-translate/folio-translate"))
modules = frozen.open_embedded_archive("PYZ.pyz")
for module in modules.toc:
    body = modules.extract(module, raw=True) or b""
    if any(str(p).encode() in body for p in (pathlib.Path.home(), root, sys.prefix, sys.base_prefix)):
        raise ValueError("Frozen module contains a local build path: " + module)

notices = assets / "licenses"
if notices.exists():
    shutil.rmtree(notices)
notices.mkdir()
# The PYZ contains these third-party modules plus Python stdlib. The bootloader is PyInstaller.
# The two translation wheels' upstream notices are supplied in resources/translation.
for project in ("numpy", "PyYAML", "pyinstaller"):
    dist = importlib.metadata.distribution(project)
    copied = 0
    for file in dist.files or []:
        if ".dist-info/" not in str(file):
            continue
        relative = pathlib.Path(str(file).split(".dist-info/", 1)[1])
        if relative.parts[0] != "licenses" and not relative.name.lower().startswith(("license", "copying", "notice")):
            continue
        source = dist.locate_file(file)
        if source.is_file():
            target = notices / project / relative
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(source, target)
            copied += 1
    if not copied:
        raise ValueError("Missing wheel license for " + project)
shutil.copyfile(pathlib.Path(sysconfig.get_path("stdlib")) / "LICENSE.txt", notices / "Python-LICENSE.txt")
receipt.write_text(json.dumps(inventory(), sort_keys=True, indent=2) + "\n")
