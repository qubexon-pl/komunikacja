"""Small previews of trip photos, so photo grids never download the photos themselves (a phone photo is several MB;
a user may keep 5 GB). Made on the server when an upload completes, or on first request for photos uploaded before
previews existed, and stored next to the photo:

    u-<user guid>/<trip id>/place-<place id>/<photo id>.thumb.jpg

The preview is a JPEG whose shorter side is THUMB_SIDE pixels, turned upright by its EXIF orientation and saved
without any metadata (no GPS position or camera details travel with it).
"""
from __future__ import annotations

from io import BytesIO

THUMB_SIDE = 400
# Decompression bombs: a photo claiming more pixels than this is not decoded (a 200 MP camera stays under it).
MAX_PIXELS = 250_000_000

_heif = None


def _open_heif() -> None:
    """HEIC/HEIF (iPhone photos) through pillow-heif, registered once; without it those photos get no preview."""
    global _heif
    if _heif is None:
        try:
            import pillow_heif

            pillow_heif.register_heif_opener()
            _heif = True
        except ImportError:  # pragma: no cover - pillow-heif is in requirements
            _heif = False


def thumb_path(path: str) -> str:
    return path.rsplit(".", 1)[0] + ".thumb.jpg"


def make_thumb(data: bytes) -> bytes | None:
    """The preview as JPEG bytes, or None when the photo cannot be decoded (then no preview is shown)."""
    try:
        from PIL import Image, ImageOps

        _open_heif()
        Image.MAX_IMAGE_PIXELS = MAX_PIXELS
        with Image.open(BytesIO(data)) as src:
            # JPEG: let the decoder scale down by 1/2, 1/4 or 1/8 right away, so a 12 MP photo is never fully decoded.
            src.draft("RGB", (THUMB_SIDE * 2, THUMB_SIDE * 2))
            img = ImageOps.exif_transpose(src)
            w, h = img.size
            k = THUMB_SIDE / min(w, h)
            if k < 1:
                img = img.resize((max(1, round(w * k)), max(1, round(h * k))), Image.Resampling.LANCZOS)
            if img.mode in ("RGBA", "LA", "P"):
                rgba = img.convert("RGBA")
                img = Image.new("RGB", rgba.size, (255, 255, 255))
                img.paste(rgba, mask=rgba.getchannel("A"))
            elif img.mode != "RGB":
                img = img.convert("RGB")
            out = BytesIO()
            img.save(out, "JPEG", quality=80, optimize=True, progressive=True)  # no exif=…: metadata is dropped
            return out.getvalue()
    except Exception:  # unreadable, truncated, unsupported or too large: no preview
        return None
