# -*- coding: utf-8 -*-
"""
Build standalone single-file InkMark.exe using PyInstaller + Edge WebView2 (pywebview).
Also generates a crisp multi-resolution Windows application icon (assets/inkmark.ico).
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
ICON_PATH = ASSETS / "inkmark.ico"


def generate_icon() -> Path:
    from PIL import Image, ImageDraw

    ASSETS.mkdir(parents=True, exist_ok=True)
    size = 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded square deep teal-navy gradient-like background
    pad = 24
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=108,
        fill=(15, 118, 110, 255),
    )
    # Subtle inner highlight border
    draw.rounded_rectangle(
        [pad + 12, pad + 12, size - pad - 12, size - pad - 12],
        radius=96,
        outline=(255, 255, 255, 55),
        width=6,
    )

    # Stylized crisp "M" + subtle bookmark fold (clean geometric vector look)
    w = 36
    # Left pillar of M
    draw.rounded_rectangle([118, 146, 118 + w, 366], radius=16, fill=(255, 255, 255, 255))
    # Right pillar of M
    draw.rounded_rectangle([394 - w, 146, 394, 366], radius=16, fill=(255, 255, 255, 255))
    # Diagonal V of M
    draw.line([(136, 166), (256, 294), (376, 166)], fill=(255, 255, 255, 255), width=36, joint="curve")
    # Small accent diamond/dot above center (represents math / ink drop)
    draw.ellipse([238, 128, 274, 164], fill=(153, 246, 228, 255))

    img.save(
        ICON_PATH,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Generated icon: {ICON_PATH}")
    return ICON_PATH


def build_exe() -> None:
    if not ICON_PATH.exists():
        generate_icon()

    cmd = [
        sys.executable,
        "-m", "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name", "InkMark",
        "--icon", str(ICON_PATH),
        "--add-data", f"{ROOT / 'static'};static",
        "--add-data", f"{ROOT / 'vendor'};vendor",
        "--add-data", f"{ROOT / 'assets'};assets",
        # Exclude heavy unused libraries from Anaconda base environment!
        "--exclude-module", "PyQt5",
        "--exclude-module", "PyQt6",
        "--exclude-module", "PySide6",
        "--exclude-module", "matplotlib",
        "--exclude-module", "numpy",
        "--exclude-module", "scipy",
        "--exclude-module", "pandas",
        "--exclude-module", "PIL",
        "--exclude-module", "tkinter",
        "--exclude-module", "IPython",
        "--exclude-module", "jupyter",
        "--exclude-module", "notebook",
        "--exclude-module", "torch",
        "--exclude-module", "cv2",
        "--exclude-module", "h5py",
        "--exclude-module", "pptx",
        "--exclude-module", "fitz",
        "--exclude-module", "lxml",
        "--exclude-module", "cryptography",
        "--exclude-module", "babel",
        "--exclude-module", "sphinx",
        "--exclude-module", "pytest",
        str(ROOT / "inkmark.py"),
    ]
    print("Running PyInstaller...")
    subprocess.run(cmd, cwd=str(ROOT), check=True)
    out = ROOT / "dist" / "InkMark.exe"
    if out.is_file():
        mb = out.stat().st_size / (1024 * 1024)
        print(f"SUCCESS: Built {out} ({mb:.2f} MB)")


if __name__ == "__main__":
    generate_icon()
    build_exe()
