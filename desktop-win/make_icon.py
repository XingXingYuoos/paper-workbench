#!/usr/bin/env python3
"""Generate crisp multi-resolution Apple-style Paper Workbench icon (.ico) using stdlib only."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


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


def _blend(dst_r: int, dst_g: int, dst_b: int, dst_a: int, src_r: int, src_g: int, src_b: int, cov: float) -> tuple[int, int, int, int]:
    if cov <= 0.0:
        return dst_r, dst_g, dst_b, dst_a
    if cov >= 1.0:
        return src_r, src_g, src_b, 255
    a_s = cov
    a_d = dst_a / 255.0
    out_a = a_s + a_d * (1.0 - a_s)
    if out_a <= 1e-6:
        return 0, 0, 0, 0
    r = int(round((src_r * a_s + dst_r * a_d * (1.0 - a_s)) / out_a))
    g = int(round((src_g * a_s + dst_g * a_d * (1.0 - a_s)) / out_a))
    b = int(round((src_b * a_s + dst_b * a_d * (1.0 - a_s)) / out_a))
    return max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)), max(0, min(255, int(round(out_a * 255))))


def _rounded_rect_sdf(px: float, py: float, cx: float, cy: float, half_w: float, half_h: float, radius: float) -> float:
    dx = abs(px - cx) - (half_w - radius)
    dy = abs(py - cy) - (half_h - radius)
    qx = max(dx, 0.0)
    qy = max(dy, 0.0)
    return math.hypot(qx, qy) + min(max(dx, dy), 0.0) - radius


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    s = float(size)
    half = s * 0.44
    cx = cy = s * 0.5
    rad = s * 0.21
    aa = max(1.0, s / 64.0)

    # Three crisp paper bars + Apple blue accent inside squircle
    bar_x0 = s * 0.28
    bar_x1 = s * 0.72
    bar_x1_short = s * 0.58
    bar_h = max(1.4, s * 0.042)
    bars = [
        (s * 0.36, bar_x1, (255, 255, 255)),
        (s * 0.50, bar_x1, (219, 234, 254)),
        (s * 0.64, bar_x1_short, (147, 197, 253)),
    ]

    for y in range(size):
        for x in range(size):
            px = x + 0.5
            py = y + 0.5
            d = _rounded_rect_sdf(px, py, cx, cy, half, half, rad)
            if d > aa:
                continue
            cov_bg = max(0.0, min(1.0, 0.5 - d / aa))
            # Cool obsidian-to-sapphire gradient (#132238 -> #0071e3)
            t = max(0.0, min(1.0, (0.35 * px + 0.65 * py) / s))
            r = int(round(19 * (1.0 - t) + 12 * t))
            g = int(round(34 * (1.0 - t) + 92 * t))
            b = int(round(58 * (1.0 - t) + 196 * t))
            a = int(round(255 * cov_bg))

            # Subtle inner top glass highlight
            if d < -s * 0.015 and py < s * 0.42:
                hl = (1.0 - py / (s * 0.42)) * 0.14
                r, g, b, a = _blend(r, g, b, a, 255, 255, 255, hl * cov_bg)

            # Document rule lines
            for by, bx1, col in bars:
                bcx = (bar_x0 + bx1) * 0.5
                bhw = (bx1 - bar_x0) * 0.5
                bd = _rounded_rect_sdf(px, py, bcx, by, bhw, bar_h, bar_h)
                if bd < aa:
                    bcov = max(0.0, min(1.0, 0.5 - bd / aa)) * cov_bg
                    r, g, b, a = _blend(r, g, b, a, col[0], col[1], col[2], bcov)

            # Small precision Apple-blue/coral seal dot on bottom-right
            dot_d = math.hypot(px - s * 0.68, py - s * 0.64) - s * 0.065
            if dot_d < aa:
                dcov = max(0.0, min(1.0, 0.5 - dot_d / aa)) * cov_bg
                r, g, b, a = _blend(r, g, b, a, 56, 189, 248, dcov)

            idx = (y * size + x) * 4
            buf[idx] = r
            buf[idx + 1] = g
            buf[idx + 2] = b
            buf[idx + 3] = a

    return _encode_png(size, size, buf)


def write_ico(out_path: Path) -> None:
    sizes = [256, 64, 48, 32, 16]
    images = [(sz, render_icon(sz)) for sz in sizes]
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
    dest = Path(__file__).resolve().parent / "app.ico"
    write_ico(dest)
    print(f"Wrote {dest} ({dest.stat().st_size} bytes)")
