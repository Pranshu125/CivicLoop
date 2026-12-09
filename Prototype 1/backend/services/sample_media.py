"""Generate realistic seeded street/site evidence images for demo Master Issues."""

from __future__ import annotations

import os
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont

SEED_IMAGES: list[dict[str, object]] = [
    {
        "filename": "seed_cl2041_pothole.jpg",
        "bg": (28, 39, 58),
        "accent": (2, 132, 199),
        "title": "EVIDENCE #CL-2041 (IG REEL)",
        "subtitle": "Sector 14 Main Rd — Waterlogged Pothole Crater",
        "tag": "PII SCRUBBED · EXIF STRIPPED · 28.4595 N, 77.0266 E",
        "shape": "pothole",
    },
    {
        "filename": "seed_cl2041_drain.jpg",
        "bg": (38, 49, 68),
        "accent": (245, 158, 11),
        "title": "EVIDENCE #CL-2041 (DAY 2 CREW)",
        "subtitle": "Metro Pillar 42 — Collapsed Storm Drain Grate",
        "tag": "BARRICADE CONES ACTIVE · PUMP DRAINAGE IN PROGRESS",
        "shape": "drain",
    },
    {
        "filename": "seed_cl2042_waste.jpg",
        "bg": (45, 34, 38),
        "accent": (239, 68, 68),
        "title": "EVIDENCE #CL-2042 (ESCALATED)",
        "subtitle": "Gandhi Nagar Govt School Gate — Waste Overflow",
        "tag": "SENSITIVE ZONE: SCHOOL GATE · WARD 09 EQUITY PRIORITY",
        "shape": "waste",
    },
    {
        "filename": "seed_cl2043_dark.jpg",
        "bg": (15, 23, 42),
        "accent": (245, 158, 11),
        "title": "EVIDENCE #CL-2043 (REPAIRED CHECK)",
        "subtitle": "IFFCO Chowk Night Feeder — 7 Streetlights Re-lit",
        "tag": "PENDING CROWD VERIFICATION · LUX RESTORED",
        "shape": "lights",
    },
    {
        "filename": "seed_cl2044_pipe.jpg",
        "bg": (24, 48, 66),
        "accent": (56, 189, 248),
        "title": "EVIDENCE #CL-2044 (WATER MAIN)",
        "subtitle": "Sector 14 Market Gate — Pressurized Pipe Rupture",
        "tag": "WATER BOARD VALVE ISOLATION SCHEDULED",
        "shape": "water",
    },
    {
        "filename": "seed_cl2045_before.jpg",
        "bg": (55, 42, 36),
        "accent": (245, 158, 11),
        "title": "BEFORE REPAIR #CL-2045",
        "subtitle": "Civil Hospital Gate 2 — Blocked Ambulance Footpath",
        "tag": "ORIGINAL X/IG CITIZEN CAPTURE",
        "shape": "debris",
    },
    {
        "filename": "seed_cl2045_solved.jpg",
        "bg": (18, 56, 46),
        "accent": (16, 185, 129),
        "title": "SOLVED PROOF #CL-2045 (5/5 RATED)",
        "subtitle": "Civil Hospital Gate 2 — Ambulance Lane Cleared",
        "tag": "PUBLIC VERIFIED & WRITTEN OFF · CLOSED LOOP",
        "shape": "solved",
    },
]


def _draw_scene(draw: ImageDraw.ImageDraw, shape: str, accent: tuple[int, int, int]) -> None:
    # Draw crisp stylized road/site visual cue inside frame
    draw.rectangle([28, 86, 612, 330], fill=(20, 29, 44), outline=(71, 85, 105), width=2)
    draw.line([28, 260, 612, 260], fill=(100, 116, 139), width=2)
    if shape == "pothole":
        draw.ellipse([160, 175, 470, 295], fill=(14, 116, 144), outline=(56, 189, 248), width=4)
        draw.ellipse([215, 200, 415, 272], fill=(15, 23, 42), outline=(245, 158, 11), width=3)
    elif shape == "drain":
        draw.rectangle([170, 165, 465, 285], fill=(51, 65, 85), outline=accent, width=4)
        for x in range(195, 450, 35):
            draw.line([x, 175, x, 275], fill=(15, 23, 42), width=6)
    elif shape == "waste":
        for cx, cy, r in [(240, 240, 52), (310, 220, 60), (390, 242, 48)]:
            draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(120, 53, 15), outline=accent, width=3)
    elif shape == "lights":
        for px in range(110, 560, 85):
            draw.line([px, 125, px, 275], fill=(148, 163, 184), width=4)
            draw.ellipse([px - 10, 115, px + 10, 135], fill=(251, 191, 36), outline=(254, 243, 199), width=2)
    elif shape == "water":
        draw.rectangle([90, 205, 550, 235], fill=(71, 85, 105))
        draw.polygon([(310, 205), (255, 115), (370, 115)], fill=(56, 189, 248))
        draw.ellipse([210, 235, 430, 305], fill=(2, 132, 199))
    elif shape == "debris":
        draw.polygon([(180, 275), (290, 145), (440, 275)], fill=(120, 113, 108), outline=accent, width=3)
    elif shape == "solved":
        draw.rectangle([70, 170, 570, 275], fill=(30, 41, 59), outline=(16, 185, 129), width=3)
        for dash in range(95, 540, 65):
            draw.rectangle([dash, 218, dash + 35, 226], fill=(226, 232, 240))
        draw.ellipse([285, 120, 355, 190], fill=(16, 185, 129), outline=(255, 255, 255), width=3)


def ensure_seed_evidence_images(upload_dir: str, only: Iterable[str] | None = None) -> dict[str, str]:
    """Generate seed JPEG evidence assets into upload_dir if absent and return filename->URL map."""
    os.makedirs(upload_dir, exist_ok=True)
    font = ImageFont.load_default()
    allowed = set(only) if only else None
    urls: dict[str, str] = {}
    for item in SEED_IMAGES:
        fname = str(item["filename"])
        if allowed is not None and fname not in allowed:
            continue
        dest = os.path.join(upload_dir, fname)
        if not os.path.exists(dest):
            img = Image.new("RGB", (640, 390), color=item["bg"])  # type: ignore[arg-type]
            draw = ImageDraw.Draw(img)
            accent = item["accent"]  # type: ignore[assignment]
            draw.rectangle([0, 0, 640, 70], fill=(15, 23, 42))
            draw.rectangle([0, 68, 640, 72], fill=accent)
            draw.text((24, 16), str(item["title"]), fill=accent, font=font)
            draw.text((24, 38), str(item["subtitle"]), fill=(248, 250, 252), font=font)
            _draw_scene(draw, str(item["shape"]), accent)  # type: ignore[arg-type]
            draw.rectangle([28, 340, 612, 372], fill=(15, 23, 42))
            draw.text((40, 350), str(item["tag"]), fill=(167, 243, 208), font=font)
            img.save(dest, format="JPEG", quality=86)
        urls[fname] = f"/api/uploads/{fname}"
    return urls
