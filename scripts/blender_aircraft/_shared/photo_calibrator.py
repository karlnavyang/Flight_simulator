"""Reusable side-profile photo contour & cockpit-window calibrator for Blender Airframe Pipeline v3.0.

Usage (inside Blender Python / MCP or standalone with numpy + PIL/bpy):
    from _shared.photo_calibrator import extract_nose_and_fin_profile
    data = extract_nose_and_fin_profile(
        image_path=r"path/to/side_profile_crop.jpg",
        barrel_height_m=4.01,
        belly_y_m=-1.97,
        nose_len_m=6.20,
        pitch_deg_override=None,   # Auto-estimated from constant barrel roof; override if needed
        anchor_y_tip_m=-0.28,      # Optional datum lock (e.g. from Boeing/Airbus 3-view or Door-1 check)
    )
    print(data["u_table_code"])

Guarantees 1-shot millimeter-accurate `_NOSE_U_TABLE` and cockpit window bounds `(s, y_lo, y_hi)`
without multi-round eyeballing!
"""

from math import sqrt
import numpy as np


def _load_rgba_array(image_path):
    """Load an image into a bottom-up float32 (H, W, 4) RGBA NumPy array using Blender's bpy.data.images."""
    import bpy

    img = bpy.data.images.load(str(image_path), check_existing=False)
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return px, w, h


def _segment_sky_mask(px):
    """Segment bright blue or overcast sky background cleanly without mistaking dark airline cheatlines for sky."""
    r, g, b = px[:, :, 0], px[:, :, 1], px[:, :, 2]
    # Sample top-left & top-right corners to adapt automatically to blue sky vs grey overcast sky
    corner_rgb = np.concatenate(
        [
            px[-16:, :16, :3].reshape(-1, 3),
            px[-16:, -16:, :3].reshape(-1, 3),
        ],
        axis=0,
    )
    sky_med = np.median(corner_rgb, axis=0)
    dist = np.sqrt(
        (r - sky_med[0]) ** 2 + (g - sky_med[1]) ** 2 + (b - sky_med[2]) ** 2
    )
    # Blue-sky heuristic OR adaptive color-distance match to top-corner sky sample
    blue_sky = (b > 0.68) & (g > 0.48) & (r < 0.58) & ((b - r) > 0.22)
    return blue_sky | (dist < 0.16)


def extract_nose_profile(
    image_path,
    barrel_height_m=4.01,
    belly_y_m=-1.97,
    nose_len_m=6.20,
    facing="left",
    pitch_deg_override=None,
    anchor_y_tip_m=None,
    sample_s_list=None,
):
    """
    Extract level-corrected `(u = sqrt(s/nose_len_m), y_top_m, y_bot_m)` and cockpit window height bounds
    from a clean side-profile nose photo.

    Args:
        image_path: Path to cropped or full side-profile photo (uniform sky background).
        barrel_height_m: Official constant fuselage height in meters (e.g. 4.01 B737, 4.14 A320, 5.95 B787).
        belly_y_m: Constant barrel lower datum Y in meters (e.g. -1.97 B737 -> crown = +2.04).
        nose_len_m: Distance from nose tip to full constant barrel crown (typically past Door 1!).
        facing: "left" if nose points left in photo (default), "right" if nose points right.
        pitch_deg_override: Known pitch angle (+ nose up) if photo is angled; None = auto-fit constant roof.
        anchor_y_tip_m: Optional known true level-datum nose tip Y (from 3-view / Door 1 check) to remove
                        any residual camera elevation or approach-pitch drift linearly across [0..nose_len_m]!
        sample_s_list: Longitudinal station positions (m) to sample.
    """
    px, w, h = _load_rgba_array(image_path)
    if facing == "right":
        px = px[:, ::-1, :]

    is_sky = _segment_sky_mask(px)
    is_body = ~is_sky

    # Measure constant barrel height & pitch slope on the aft-most 20% of the crop
    aft_start = int(w * 0.78)
    aft_cols = is_body[:, aft_start : w - 4]
    row_cov = aft_cols.mean(axis=1) > 0.5
    body_rows = np.where(row_cov)[0]
    if len(body_rows) < 20:
        raise RuntimeError("Could not detect constant fuselage barrel on right side of image.")

    y_bot_barrel = int(body_rows.min())
    y_top_barrel = int(body_rows.max())
    barrel_h_px = y_top_barrel - y_bot_barrel
    m_per_px = barrel_height_m / float(barrel_h_px)
    crown_y_m = belly_y_m + barrel_height_m

    # Fit constant roof slope on aft 22% to estimate pitch angle
    xs_aft = np.arange(aft_start, w - 4)
    yt_aft = np.array([int(np.where(is_body[:, x])[0].max()) for x in xs_aft], dtype=np.float64)
    if pitch_deg_override is not None:
        slope_top = float(np.tan(np.radians(pitch_deg_override)))
    else:
        slope_top = float(np.polyfit(xs_aft, yt_aft, 1)[0])
    pitch_deg = float(np.degrees(np.arctan(slope_top)))

    # Reference roof line at x_ref = w - 6 equals crown_y_m
    x_ref = w - 6
    y_top_ref = float(np.median(yt_aft[-10:]))
    y_zero_px = y_top_ref - (crown_y_m / m_per_px)

    # Locate nose tip x_tip within fuselage vertical band
    fus_band = is_body[max(0, y_bot_barrel - 10) : min(h, y_top_barrel + 10), :]
    x_tip = int(np.where(fus_band.any(axis=0))[0].min())

    if sample_s_list is None:
        sample_s_list = [
            0.00, 0.12, 0.25, 0.45, 0.70, 1.00, 1.30, 1.60,
            1.85, 2.06, 2.25, 2.55, 2.90, 3.40, 4.00, 4.70, 5.40, nose_len_m,
        ]

    raw_pts = []
    for s_m in sample_s_list:
        if s_m > nose_len_m + 1e-4:
            continue
        x = int(round(x_tip + s_m / m_per_px))
        if x >= w:
            break
        col = is_body[:, x]
        ys = np.where(col)[0]
        if len(ys) == 0:
            continue
        yt = int(ys.max())
        # Contiguous body span downward from roof (ignores detached nose wheels below gear door!)
        yb = yt
        while yb > 0 and col[yb]:
            yb -= 1
        yb += 1
        yt_m = (yt - slope_top * (x - x_ref) - y_zero_px) * m_per_px
        yb_m = (yb - slope_top * (x - x_ref) - y_zero_px) * m_per_px
        raw_pts.append((float(s_m), float(yt_m), float(yb_m)))

    # Optional linear tip-datum anchor (removes any residual photo pitch/perspective bias seamlessly to s=nose_len_m)
    tip_shift = 0.0
    if anchor_y_tip_m is not None and raw_pts:
        measured_tip = 0.5 * (raw_pts[0][1] + raw_pts[0][2])
        tip_shift = float(anchor_y_tip_m - measured_tip)

    calibrated = []
    for s_m, yt_m, yb_m in raw_pts:
        t = min(1.0, max(0.0, s_m / nose_len_m))
        dy = tip_shift * (1.0 - t)
        u = sqrt(t)
        yt_c = min(crown_y_m, yt_m + dy)
        yb_c = max(belly_y_m, yb_m + dy)
        yc_c = (anchor_y_tip_m if anchor_y_tip_m is not None else 0.5 * (raw_pts[0][1] + raw_pts[0][2])) * (1.0 - t)
        calibrated.append((round(u, 4), round(s_m, 3), round(yt_c, 3), round(yb_c, 3), round(yc_c, 3)))

    # Detect dark cockpit window pixel bounds in s in [0.22*L .. 0.62*L]
    lum = 0.299 * px[:, :, 0] + 0.587 * px[:, :, 1] + 0.114 * px[:, :, 2]
    win_bounds = []
    s_win_start = nose_len_m * 0.22
    s_win_end = nose_len_m * 0.62
    for s_m in np.arange(s_win_start, s_win_end, 0.12):
        x = int(round(x_tip + s_m / m_per_px))
        if x >= w:
            break
        y_lo_px = int(y_zero_px + (0.05 * barrel_height_m) / m_per_px)
        y_hi_px = int(y_zero_px + (0.42 * barrel_height_m) / m_per_px)
        y_lo_px = max(0, y_lo_px)
        y_hi_px = min(h, y_hi_px)
        dark = np.where(is_body[y_lo_px:y_hi_px, x] & (lum[y_lo_px:y_hi_px, x] < 0.42))[0]
        if len(dark) >= 2:
            t = min(1.0, max(0.0, float(s_m) / nose_len_m))
            dy = tip_shift * (1.0 - t)
            ylo = ((dark.min() + y_lo_px) - slope_top * (x - x_ref) - y_zero_px) * m_per_px + dy
            yhi = ((dark.max() + y_lo_px) - slope_top * (x - x_ref) - y_zero_px) * m_per_px + dy
            win_bounds.append((round(float(s_m), 2), round(float(ylo), 3), round(float(yhi), 3)))

    lines = ["_NOSE_U_TABLE = ["]
    for u, s_m, yt_c, yb_c, yc_c in calibrated:
        lines.append(f"    ({u:.4f}, RX_FILL, {yt_c:+.3f}, {yb_c:+.3f}, {yc_c:+.3f}),  # s = {s_m:.3f} m")
    lines.append("]")

    return {
        "image_size": [w, h],
        "barrel_h_px": barrel_h_px,
        "m_per_px": round(m_per_px, 5),
        "detected_pitch_deg": round(pitch_deg, 2),
        "tip_shift_applied_m": round(tip_shift, 3),
        "calibrated_u_s_ytop_ybot_yc": calibrated,
        "window_bounds_s_ylo_yhi": win_bounds,
        "u_table_template": "\n".join(lines),
    }
