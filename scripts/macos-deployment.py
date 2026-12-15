"""Inventory the macOS deployment targets of a Folio ZIP, including nested archives.

Run with the locked translation build environment and Apple's command line tools.
"""
import argparse
from collections import Counter
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import plistlib
import re
import stat
import subprocess
import tarfile
import tempfile
import zipfile

from PyInstaller.archive.readers import CArchiveReader


MACH_MAGICS = {bytes.fromhex(v) for v in (
    "feedface", "cefaedfe", "feedfacf", "cffaedfe",
    "cafebabe", "bebafeca", "cafebabf", "bfbafeca",
)}


def version(text):
    return tuple(int(value) for value in (text.split(".") + ["0", "0"])[:3])


def deployment(binary, arch):
    output = subprocess.check_output(["otool", "-arch", arch, "-l", binary], text=True)
    for block in re.split(r"^Load command \d+$", output, flags=re.M):
        fields = dict(re.findall(r"^\s*(cmd|platform|minos|sdk|version)\s+(\S+)", block, re.M))
        if fields.get("cmd") == "LC_BUILD_VERSION":
            if fields.get("platform") not in {"1", "MACOS", "macos"}:
                raise ValueError("Unexpected Mach-O platform: " + str(fields.get("platform")))
            return {"architecture": arch, "command": fields["cmd"],
                    "minimum": fields["minos"], "sdk": fields["sdk"]}
        if fields.get("cmd") == "LC_VERSION_MIN_MACOSX":
            return {"architecture": arch, "command": fields["cmd"],
                    "minimum": fields["version"], "sdk": fields["sdk"]}
    raise ValueError("Missing macOS deployment target for " + arch)


def inventory(archive):
    binaries, bundles, counts = [], [], Counter()
    with tempfile.TemporaryDirectory(prefix="folio-native-audit-") as tmp:
        def examine(name, data):
            counts["filesInspected"] += 1
            if name.endswith("/Info.plist"):
                info = plistlib.loads(data)
                if info.get("CFBundlePackageType") == "APPL":
                    bundles.append({"path": name, "minimum": info.get("LSMinimumSystemVersion"),
                                    "architectureMinimums": info.get("LSMinimumSystemVersionByArchitecture", {})})
            if data[:4] in MACH_MAGICS:
                binary = Path(tmp) / str(len(binaries))
                binary.write_bytes(data)
                arches = subprocess.check_output(["lipo", "-archs", binary], text=True).split()
                if "arm64" not in arches:
                    raise ValueError("No arm64 slice in " + name)
                binaries.append({"path": name, "sha256": hashlib.sha256(data).hexdigest(),
                                 "slices": [deployment(binary, arch) for arch in arches]})
                if CArchiveReader._COOKIE_MAGIC_PATTERN in data:
                    counts["pyInstallerContainers"] += 1
                    frozen = CArchiveReader(str(binary))
                    for key, entry in frozen.toc.items():
                        counts["pyInstallerEntries"] += 1
                        if entry[-1] != "z":
                            examine(name + "!" + key, frozen.extract(key))
                            continue
                        pyz = frozen.open_embedded_archive(key)
                        for module in pyz.toc:
                            raw = pyz.extract(module, raw=True)
                            if raw:
                                counts["pythonModules"] += 1
                                examine(name + "!" + key + "!" + module, raw)
                binary.unlink()
            elif data[:4] in (b"PK\x03\x04", b"PK\x05\x06"):
                scan_zip(name + "!", zipfile.ZipFile(io.BytesIO(data)))
            elif name.lower().endswith((".tar.gz", ".tgz", ".tar.xz", ".tar")):
                counts["tarArchives"] += 1
                with tarfile.open(fileobj=io.BytesIO(data)) as nested:
                    for member in nested:
                        if member.isfile():
                            examine(name + "!" + member.name, nested.extractfile(member).read())
            elif data.startswith(b"\x1f\x8b"):
                counts["gzipPayloads"] += 1
                examine(name + "!expanded", gzip.decompress(data))

        def scan_zip(prefix, opened):
            counts["zipArchives"] += 1
            with opened as nested:
                for member in nested.infolist():
                    if stat.S_ISLNK(member.external_attr >> 16):
                        counts["zipSymlinks"] += 1
                    elif not member.is_dir():
                        examine(prefix + member.filename, nested.read(member))

        scan_zip("", zipfile.ZipFile(archive))
    if not binaries or not bundles or counts["pyInstallerContainers"] != 1:
        raise ValueError("Expected application, native runtime and translation archive")
    arm = Counter(s["minimum"] for b in binaries for s in b["slices"] if s["architecture"] == "arm64")
    with archive.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"zipSHA256": checksum, "counts": dict(counts), "nativeFiles": len(binaries),
            "nativeNodeModules": sum(PurePosixPath(b["path"]).suffix == ".node" for b in binaries),
            "arm64MinimumCounts": dict(arm), "highestArm64Minimum": max(arm, key=version),
            "applications": sorted(bundles, key=lambda b: b["path"]),
            "binaries": sorted(binaries, key=lambda b: b["path"])}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("--require", metavar="MINIMUM")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    report = inventory(args.zip)
    if args.require:
        for app in report["applications"]:
            values = [app["minimum"], *app["architectureMinimums"].values()]
            if any(not m or version(m) != version(args.require) for m in values):
                raise SystemExit("Inconsistent application minimum: " + app["path"])
        if version(report["highestArm64Minimum"]) > version(args.require):
            raise SystemExit("A shipped component requires a newer macOS")
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(f"{report['nativeFiles']} Mach-O files; highest arm64 minimum {report['highestArm64Minimum']}")
