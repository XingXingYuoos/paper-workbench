#!/usr/bin/env python3
"""Build multi-resolution Sanqixian-family Paper Workbench icon (app.ico) using Python stdlib only.

Packs pre-rendered true-alpha PNG frames from desktop-win/icons/ (generated from static/logo.svg
and static/favicon.svg) into a Windows Vista+/10/11 multi-size ICO (256, 128, 64, 48, 32, 24, 16 px).
Falls back to a zero-dependency Obsidian | Porcelain split-folio procedural renderer if frames are absent.
"""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

ICO_SIZES = [256, 128, 64, 48, 32, 24, 16]


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def _encode_png(width: int, height: int, rgba: bytearray) -> bytes:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def _squircle_sdf(px: float, py: float, cx: float, cy: float, half: float, n: float = 4.8) -> float:
    dx = abs(px - cx) / max(half, 1e-6)
    dy = abs(py - cy) / max(half, 1e-6)
    val = (dx**n + dy**n) ** (1.0 / n)
    return (val - 1.0) * half


def _fallback_render_png(size: int) -> bytes:
    """Zero-dependency fallback: Obsidian | Porcelain split folio with brushed champagne spine."""
    buf = bytearray(size * size * 4)
    s = float(size)
    cx = cy = s * 0.5
    half = s * 0.468
    aa = max(1.0, s / 64.0)
    spine_hw = max(0.75, s * 0.008)

    for y in range(size):
        for x in range(size):
            px, py = x + 0.5, y + 0.5
            d = _squircle_sdf(px, py, cx, cy, half)
            if d > aa:
                continue
            cov = max(0.0, min(1.0, 0.5 - d / aa))
            t = max(0.0, min(1.0, (0.3 * px + 0.7 * py) / s))
            if abs(px - cx) <= spine_hw:
                r, g, b = 196, 155, 87
            elif px < cx:
                r = int(round(49 * (1.0 - t) + 23 * t))
                g = int(round(48 * (1.0 - t) + 22 * t))
                b = int(round(43 * (1.0 - t) + 19 * t))
            else:
                r = int(round(253 * (1.0 - t) + 228 * t))
                g = int(round(251 * (1.0 - t) + 219 * t))
                b = int(round(247 * (1.0 - t) + 204 * t))
            idx = (y * size + x) * 4
            buf[idx] = r
            buf[idx + 1] = g
            buf[idx + 2] = b
            buf[idx + 3] = int(round(255 * cov))
    return _encode_png(size, size, buf)


def load_icon_frames(icons_dir: Path) -> list[tuple[int, bytes]]:
    frames: list[tuple[int, bytes]] = []
    for sz in ICO_SIZES:
        frame_path = icons_dir / f"icon_{sz}.png"
        if frame_path.is_file():
            frames.append((sz, frame_path.read_bytes()))
        else:
            frames.append((sz, _fallback_render_png(sz)))
    return frames


def write_ico(out_path: Path, icons_dir: Path | None = None) -> None:
    src_dir = icons_dir or (out_path.parent / "icons")
    images = load_icon_frames(src_dir)
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = bytearray()
    payload = bytearray()
    for sz, png_bytes in images:
        dim = 0 if sz >= 256 else sz
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset))
        payload.extend(png_bytes)
        offset += len(png_bytes)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(header + bytes(entries) + bytes(payload))


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    dest = here / "app.ico"
    write_ico(dest, here / "icons")
    print(f"Wrote {dest} ({dest.stat().st_size} bytes, {len(ICO_SIZES)} resolutions)")
