#!/usr/bin/env python3
"""Slice CITY LIFE character JPG sheets into transparent PNG sprite sheets.

Sources (AI-generated sheets on black backgrounds):
  ASSETS/player/main_player.jpg            4 cols x 4 rows: frames x [down, up, left, right]
  ASSETS/npcs&their animations/column_N_animation.jpg
      8 cols x 8 rows = 4 characters, each 4 frames x [down, left, right, up]
      (top-left, top-right, bottom-left, bottom-right quadrants)

Outputs (standard row order for every sheet: down, left, right, up):
  ASSETS/sprites/characters/player.png     192x256  (4 frames x 4 dirs, 48x64 cells)
  ASSETS/sprites/characters/npc_NN.png     36 NPC appearances, same layout

Fixes applied (Phase 6.1):
  * Matte: black-background decontamination. Alpha is estimated from
    brightness, then colours are un-premultiplied (fg = obs / alpha), so
    dark clothing keeps its true colour instead of washing transparent.
  * Facing: some source sheets drew BOTH side rows facing the same way.
    Each side row's facing is detected from head-band ink asymmetry; when
    the "right" row actually faces left, it is replaced with a horizontal
    mirror of the left row so the character truly faces right.

Re-run any time the source JPGs change:  python tools/slice-character-sheets.py
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "ASSETS", "sprites", "characters")
CELL_W, CELL_H = 48, 64
FRAME_PAD = 4  # target content box inside a cell


def to_rgba(crop_rgb):
    """RGB crop (on black) -> RGBA with decontaminated alpha + un-premultiplied colour."""
    arr = crop_rgb.astype(np.float32)
    bright = arr.max(axis=2)
    alpha = np.clip((bright - 10.0) * 8.0, 0, 255)
    alpha[bright <= 10] = 0
    # Un-premultiply: observed = fg * (alpha/255) over a black background.
    safe = np.maximum(alpha, 1.0)
    fg = np.clip(arr * 255.0 / safe[:, :, None], 0, 255)
    fg[alpha <= 0] = 0
    out = np.dstack([fg, alpha]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def ink_bbox(img_rgba):
    a = np.asarray(img_rgba)[:, :, 3]
    ys, xs = np.where(a > 32)
    if len(xs) == 0:
        return None
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def facing_sign(cells):
    """Average facing of a profile row: +1 right, -1 left, 0 ambiguous.

    Uses ink asymmetry in the head band (top ~8-42% of the sprite bbox):
    a profile face/protrusion shifts ink toward the facing side.
    """
    signs = []
    for cell in cells:
        box = ink_bbox(cell)
        if not box:
            continue
        x0, y0, x1, y1 = box
        h = y1 - y0
        band = np.asarray(cell)[:, :, 3][y0 + int(h * 0.08): y0 + int(h * 0.42), x0:x1] > 32
        ys, xs = np.where(band)
        if len(xs) < 20:
            continue
        centroid = xs.mean() - (x1 - x0) / 2.0
        signs.append(centroid)
    if not signs:
        return 0
    avg = float(np.mean(signs))
    if avg > 1.5:
        return 1
    if avg < -1.5:
        return -1
    return 0


def fix_right_row(left_frames, right_frames):
    """If the right row actually faces left (same sign as left row), mirror it."""
    ls = facing_sign(left_frames)
    rs = facing_sign(right_frames)
    if rs == 0 or ls == 0 or rs == ls:
        # Ambiguous or same-facing: mirrored left guarantees a true right profile.
        return [f.transpose(Image.FLIP_LEFT_RIGHT) for f in left_frames]
    return right_frames


def build_sheet(dir_frames):
    """dir_frames: [down[4], left[4], right[4], up[4]] RGBA cells (source crops).

    Applies the facing fix to the right row, aligns all frames by the union
    bbox, scales to fit the frame box, bottom-centre anchored into 48x64
    cells -> one 192x256 sheet.
    """
    dir_frames = [list(fr) for fr in dir_frames]
    dir_frames[2] = fix_right_row(dir_frames[1], dir_frames[2])  # right from left if needed
    cells = [c for row in dir_frames for c in row]

    # Normalise per frame: crop to that frame's own ink bbox (source cells
    # vary in size), then scale ALL frames by one common factor derived
    # from the largest frame so the character keeps one consistent size.
    cropped = []
    for cell in cells:
        box = ink_bbox(cell)
        cropped.append(cell.crop(box) if box else None)
    present = [c for c in cropped if c]
    if not present:
        return None
    max_w = max(c.width for c in present)
    max_h = max(c.height for c in present)
    scale = min((CELL_W - FRAME_PAD * 2) / max_w,
                (CELL_H - FRAME_PAD * 2) / max_h, 1.0)
    sheet = Image.new("RGBA", (CELL_W * 4, CELL_H * 4), (0, 0, 0, 0))
    for i, crop in enumerate(cropped):
        if crop is None:
            continue
        w = max(1, round(crop.width * scale)); h = max(1, round(crop.height * scale))
        crop = crop.resize((w, h), Image.LANCZOS)
        dx = (i % 4) * CELL_W + (CELL_W - w) // 2
        dy = (i // 4) * CELL_H + (CELL_H - h - FRAME_PAD)  # feet planted
        sheet.alpha_composite(crop, (dx, dy))
    return sheet


def _ink_runs(mask_1d, min_width=14):
    runs = []
    start = None
    for i, v in enumerate(mask_1d):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start >= min_width:
                runs.append((start, i))
            start = None
    if start is not None and len(mask_1d) - start >= min_width:
        runs.append((start, len(mask_1d)))
    return runs


def _cell_bounds(runs, total):
    bounds = [0]
    for a, b in zip(runs, runs[1:]):
        bounds.append((a[1] + b[0]) // 2)
    bounds.append(total)
    return bounds


def grid_cells(img, cols, rows):
    w, h = img.size
    # The source sheets carry a generator watermark sparkle in the
    # bottom-right corner; black it out before keying so it never
    # becomes part of the last column's frames.
    arr = np.asarray(img.convert("RGB")).copy()
    arr[int(h * 0.72):, int(w * 0.93):] = 0
    # Frame positions vary per sheet (some are spaced tighter than a fixed
    # grid), so detect ink columns/rows and cut at midpoints between them.
    # Falls back to a fixed grid if detection doesn't match expectations.
    ink = arr.max(axis=2) > 40
    col_runs = _ink_runs(ink.any(axis=0))
    row_runs = _ink_runs(ink.any(axis=1))
    if len(col_runs) != cols or len(row_runs) != rows:
        xb = [round(c * w / cols) for c in range(cols + 1)]
        yb = [round(r * h / rows) for r in range(rows + 1)]
    else:
        xb = _cell_bounds(col_runs, w)
        yb = _cell_bounds(row_runs, h)
    cells = []
    for r in range(rows):
        for c in range(cols):
            crop = arr[yb[r]:yb[r + 1], xb[c]:xb[c + 1]]
            cells.append(to_rgba(crop))
    return cells


def quadrant_dirs(cells, cols, qrow, qcol):
    """One character's [down,left,right,up] frames from an 8x8 sheet grid."""
    return [[cells[(qrow * 4 + d) * cols + qcol * 4 + f] for f in range(4)] for d in range(4)]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    written = []
    fixed = []

    player_path = os.path.join(ROOT, "ASSETS", "player", "main_player.jpg")
    if os.path.exists(player_path):
        cells = grid_cells(Image.open(player_path), 4, 4)
        # source rows: down, up, left, right -> dirs down,left,right,up
        dirs = [[cells[r * 4 + f] for f in range(4)] for r in (0, 2, 3, 1)]
        before = facing_sign(dirs[2])
        sheet = build_sheet(dirs)
        sheet.save(os.path.join(OUT_DIR, "player.png"))
        written.append("player.png")
        if before >= 0:
            fixed.append("player.png (right row mirrored)")

    npc_dir = os.path.join(ROOT, "ASSETS", "npcs&their animations")
    npc_index = 0
    for name in sorted(os.listdir(npc_dir)):
        if not name.startswith("column_") or not name.endswith(".jpg"):
            continue
        cells = grid_cells(Image.open(os.path.join(npc_dir, name)), 8, 8)
        for qrow, qcol in ((0, 0), (0, 1), (1, 0), (1, 1)):
            dirs = quadrant_dirs(cells, 8, qrow, qcol)
            fname = f"npc_{npc_index:02d}.png"
            if facing_sign(dirs[2]) >= 0 or facing_sign(dirs[2]) == facing_sign(dirs[1]):
                fixed.append(f"{fname} (right row mirrored)")
            sheet = build_sheet(dirs)
            sheet.save(os.path.join(OUT_DIR, fname))
            written.append(fname)
            npc_index += 1

    print(f"wrote {len(written)} sheets to {OUT_DIR}")
    print("right-row facing fixes:", len(fixed))
    for w in fixed:
        print(" ", w)


if __name__ == "__main__":
    main()
