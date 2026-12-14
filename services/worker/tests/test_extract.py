import pytest

import extract
from extract import image_ext, pdf_extract

pymupdf = pytest.importorskip("pymupdf")

LONG = "Ceci est un texte de test suffisamment long pour depasser le seuil de cinquante caracteres."


def test_image_ext_magic_bytes():
    assert image_ext(b"\x89PNG\r\n\x1a\n" + b"rest") == "png"
    assert image_ext(b"\xff\xd8\xff\xe0" + b"rest") == "jpg"
    assert image_ext(b"RIFF\x24\x00\x00\x00WEBPVP8 ") == "webp"


@pytest.mark.parametrize("data", [b"", b"\x89PNG", b"GIF89a....", b"%PDF-1.7", b"RIFF\x00\x00\x00\x00WAVEfmt ", b"<html>", b"\xff\xd8"])
def test_image_ext_rejects_other(data):
    assert image_ext(data) is None


def _pdf(pages: list[str], **meta) -> bytes:
    doc = pymupdf.open()
    for t in pages:
        p = doc.new_page()
        if t:
            p.insert_text((72, 72), t)
    if meta:
        doc.set_metadata(meta)
    return doc.tobytes()


def test_pdf_text_layer_and_metadata():
    out = pdf_extract(_pdf([LONG, "Page deux"], title=" Mon titre ", author="Ann"))
    assert LONG in out["content_text"] and "Page deux" in out["content_text"]
    assert out["title"] == "Mon titre" and out["author"] == "Ann"
    assert out["metadata"] == {"pages": 2}


def test_pdf_without_metadata_has_no_title_author_keys():
    out = pdf_extract(_pdf([LONG]))
    assert "title" not in out and "author" not in out


def test_pdf_invalid_bytes_raise():
    with pytest.raises(Exception):
        pdf_extract(b"not a pdf at all")


def test_scanned_pdf_uses_ocr_and_truncates(monkeypatch):
    monkeypatch.setattr(extract, "_engine", lambda: ("fake", lambda p: "texte ocr"))
    monkeypatch.setattr(extract, "OCR_MAX_PAGES", 2)
    out = pdf_extract(_pdf(["", "", ""]))
    assert out["content_text"] == "texte ocr\n\ntexte ocr"
    assert out["metadata"] == {"pages": 3, "ocr": "fake", "ocr_pages": 2, "ocr_truncated": True}


def test_scanned_pdf_with_empty_ocr_raises(monkeypatch):
    monkeypatch.setattr(extract, "_engine", lambda: ("fake", lambda p: ""))
    with pytest.raises(RuntimeError, match="scanné"):
        pdf_extract(_pdf([""]))


def test_scanned_pdf_without_engine_raises_clear_error(monkeypatch):
    def no_engine():
        raise RuntimeError("Aucun moteur OCR installé")
    monkeypatch.setattr(extract, "_engine", no_engine)
    with pytest.raises(RuntimeError, match="OCR"):
        pdf_extract(_pdf([""]))
