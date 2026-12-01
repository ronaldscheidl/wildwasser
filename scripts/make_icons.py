#!/usr/bin/env python3
"""Draw a simple river icon. No third-party image library."""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int) -> None:
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixel(x / size, y / size))
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def pixel(x: float, y: float) -> tuple[int, int, int]:
    # Teal field, two pale waves.
    dx, dy = x - 0.5, y - 0.5
    if dx * dx + dy * dy > 0.46:
        return (244, 241, 234)
    base = (31, 78, 95)
    import math

    wave = abs(math.sin((x * 2 + y) * math.pi * 2) ) 
    band1 = abs(y - (0.42 + 0.06 * math.sin(x * math.pi * 3))) < 0.035
    band2 = abs(y - (0.62 + 0.05 * math.sin(x * math.pi * 4 + 1))) < 0.03
    if band1 or band2 or (0.18 < x < 0.28 and 0.3 < y < 0.72 and wave > 0.2):
        return (236, 244, 246)
    shade = int(base[2] + 18 * math.sin(y * 8))
    return (base[0], base[1], max(70, min(130, shade)))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    write_png(OUT / "icon-192.png", 192)
    write_png(OUT / "icon-512.png", 512)
    write_png(OUT / "apple-touch-icon.png", 180)
    # Next.js app icon
    write_png(ROOT / "src" / "app" / "icon.png", 192)


if __name__ == "__main__":
    main()
