"""Text extraction for captured bytes: PDF (text layer, else OCR of rendered pages) and images (OCR).

No env/DB access here, so drills and tests can import it directly.
"""
import functools
import os
import tempfile
from pathlib import Path

OCR_MAX_PAGES = 40  # scanned PDFs: CPU cost ~1-3 s/page on 2 ARM cores
OCR_DPI = 200
MIN_TEXT_CHARS = 50  # below this a PDF page set is treated as scanned


@functools.cache
def _engine():
    """Load the OCR model once per process (PP-OCRv6 init alone takes seconds). Returns (name, fn(path)->str)."""
    try:
        from paddleocr import PaddleOCR

        ocr = PaddleOCR(lang=os.environ.get("OCR_LANG", "fr"))
        return "paddleocr", lambda p: "\n".join(t for r in ocr.predict(str(p)) for t in r["rec_texts"])
    except ImportError:
        pass
    try:
        from rapidocr import RapidOCR

        ocr = RapidOCR()
        return "rapidocr", lambda p: "\n".join(ocr(str(p)).txts or [])
    except ImportError:
        raise RuntimeError("Aucun moteur OCR installé (paddleocr ou rapidocr) — voir infra/drills/ocr_drill.py")


def ocr_image(path: Path | str) -> str:
    return _engine()[1](path)


def image_ext(data: bytes) -> str | None:
    """Magic-byte sniff; the server's Content-Type is not trusted."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def pdf_extract(data: bytes) -> dict:
    """Text layer first; if (almost) empty, OCR each rendered page. Returns sources fields + metadata."""
    import pymupdf

    with pymupdf.open(stream=data, filetype="pdf") as doc:
        meta = doc.metadata or {}
        out = {"title": (meta.get("title") or "").strip() or None, "author": (meta.get("author") or "").strip() or None}
        text = "\n\n".join(page.get_text() for page in doc)
        info = {"pages": doc.page_count}
        if len(text.strip()) < MIN_TEXT_CHARS:
            parts = []
            with tempfile.TemporaryDirectory() as tmp:
                for i, page in enumerate(doc):
                    if i >= OCR_MAX_PAGES:
                        break
                    png = Path(tmp) / f"p{i}.png"
                    page.get_pixmap(dpi=OCR_DPI).save(png)
                    parts.append(ocr_image(png))
            text = "\n\n".join(parts)
            info |= {"ocr": _engine()[0], "ocr_pages": len(parts), "ocr_truncated": doc.page_count > OCR_MAX_PAGES}
            if len(text.strip()) < 5:
                raise RuntimeError("PDF scanné : l'OCR n'a trouvé aucun texte")
    return {**{k: v for k, v in out.items() if v}, "content_text": text, "metadata": info}
