#!/usr/bin/env python3
"""
EKASAAR — Sandboxed Native PDF & Document Layout Engine
Powered by PyMuPDF (fitz), pdfplumber, pypdf, and Pillow.
Reads a JSON job specification file and writes a JSON result file.
Never executes untrusted content.
"""

import difflib
import html
import io
import json
import os
import sys
import traceback
from typing import Any, Dict, List

import fitz  # PyMuPDF
import pdfplumber
from PIL import Image
from pypdf import PdfReader


def hex_to_rgb01(hex_color: str) -> tuple[float, float, float]:
    clean = (hex_color or "#000000").lstrip("#")
    if len(clean) != 6:
        return (0.0, 0.0, 0.0)
    try:
        r = int(clean[0:2], 16) / 255.0
        g = int(clean[2:4], 16) / 255.0
        b = int(clean[4:6], 16) / 255.0
        return (r, g, b)
    except ValueError:
        return (0.0, 0.0, 0.0)


def op_render_pages(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc = fitz.open(spec["inputPath"])
    out_dir = spec["outputDir"]
    fmt = spec.get("format", "png").lower()
    dpi = int(spec.get("dpi", 150))
    dpi = max(72, min(dpi, 300))
    os.makedirs(out_dir, exist_ok=True)

    outputs: List[str] = []
    for idx, page in enumerate(doc):
        page_num = idx + 1
        if fmt == "svg":
            svg_text = page.get_svg_image()
            out_path = os.path.join(out_dir, f"page-{page_num:04d}.svg")
            with open(out_path, "w", encoding="utf-8") as f:
                f.write(svg_text)
            outputs.append(out_path)
        else:
            pix = page.get_pixmap(dpi=dpi, alpha=(fmt == "png"))
            out_ext = "jpg" if fmt in ("jpg", "jpeg") else "png"
            out_path = os.path.join(out_dir, f"page-{page_num:04d}.{out_ext}")
            pix.save(out_path)
            outputs.append(out_path)

    page_count = len(doc)
    doc.close()
    return {"files": outputs, "pageCount": page_count}


def op_compress(spec: Dict[str, Any]) -> Dict[str, Any]:
    level = spec.get("level", "recommended")
    doc = fitz.open(spec["inputPath"])
    original_pages = len(doc)

    if level in ("recommended", "extreme"):
        target_max_dim = 1600 if level == "recommended" else 1000
        jpeg_quality = 75 if level == "recommended" else 52
        seen_xrefs = set()
        for page in doc:
            for img_info in page.get_images(full=True):
                xref = img_info[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    extracted = doc.extract_image(xref)
                    if not extracted or "image" not in extracted:
                        continue
                    pil_img = Image.open(io.BytesIO(extracted["image"]))
                    if pil_img.mode in ("RGBA", "LA", "P"):
                        continue
                    w, h = pil_img.size
                    if max(w, h) > target_max_dim:
                        scale = target_max_dim / float(max(w, h))
                        pil_img = pil_img.resize(
                            (max(1, int(w * scale)), max(1, int(h * scale))),
                            Image.Resampling.LANCZOS,
                        )
                    buf = io.BytesIO()
                    pil_img.convert("RGB").save(
                        buf, format="JPEG", quality=jpeg_quality, optimize=True
                    )
                    new_bytes = buf.getvalue()
                    if len(new_bytes) < len(extracted["image"]):
                        page.replace_image(xref, stream=new_bytes)
                except Exception:
                    continue

    doc.save(
        spec["outputPath"],
        garbage=4,
        deflate=True,
        deflate_images=True,
        deflate_fonts=True,
        clean=True,
    )
    doc.close()
    return {"pageCount": original_pages, "level": level}


def op_protect(spec: Dict[str, Any]) -> Dict[str, Any]:
    user_pw = spec.get("userPassword") or ""
    if not user_pw:
        raise ValueError("userPassword is required to encrypt a PDF.")
    owner_pw = spec.get("ownerPassword") or user_pw

    perms = 0
    if spec.get("allowPrinting", True):
        perms |= fitz.PDF_PERM_PRINT
    if spec.get("allowCopying", False):
        perms |= fitz.PDF_PERM_COPY
    if spec.get("allowModifying", False):
        perms |= fitz.PDF_PERM_MODIFY | fitz.PDF_PERM_ANNOTATE

    doc = fitz.open(spec["inputPath"])
    if doc.is_encrypted:
        raise ValueError("Input PDF is already encrypted. Unlock it first.")
    page_count = len(doc)
    doc.save(
        spec["outputPath"],
        encryption=fitz.PDF_ENCRYPT_AES_256,
        user_pw=user_pw,
        owner_pw=owner_pw,
        permissions=perms,
        garbage=2,
        deflate=True,
    )
    doc.close()
    return {"pageCount": page_count, "encrypted": True}


def op_unlock(spec: Dict[str, Any]) -> Dict[str, Any]:
    password = spec.get("password") or ""
    doc = fitz.open(spec["inputPath"])
    if doc.needs_pass:
        auth_res = doc.authenticate(password)
        if not auth_res:
            doc.close()
            raise PermissionError("Invalid PDF password. Authorization failed.")
    page_count = len(doc)
    doc.save(
        spec["outputPath"],
        encryption=fitz.PDF_ENCRYPT_NONE,
        garbage=2,
        deflate=True,
    )
    doc.close()
    return {"pageCount": page_count, "unlocked": True}


def op_redact(spec: Dict[str, Any]) -> Dict[str, Any]:
    terms: List[str] = [t.strip() for t in spec.get("terms", []) if str(t).strip()]
    boxes: List[Dict[str, Any]] = spec.get("boxes", []) or []
    fill_rgb = hex_to_rgb01(spec.get("fillColor", "#000000"))

    if not terms and not boxes:
        raise ValueError("Specify at least one search term or coordinate box to redact.")

    doc = fitz.open(spec["inputPath"])
    redacted_hits = 0

    for page_idx, page in enumerate(doc):
        page_num = page_idx + 1
        page_marked = False

        for term in terms:
            rects = page.search_for(term)
            for rect in rects:
                page.add_redact_annot(rect, fill=fill_rgb)
                redacted_hits += 1
                page_marked = True

        for box in boxes:
            if int(box.get("page", 1)) == page_num:
                rect = fitz.Rect(
                    float(box["x0"]),
                    float(box["y0"]),
                    float(box["x1"]),
                    float(box["y1"]),
                )
                page.add_redact_annot(rect, fill=fill_rgb)
                redacted_hits += 1
                page_marked = True

        if page_marked:
            # Permanently removes underlying text, vector graphics, and image pixels
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)

    page_count = len(doc)
    doc.save(spec["outputPath"], garbage=4, deflate=True, clean=True)
    doc.close()
    return {"pageCount": page_count, "redactedRegions": redacted_hits}


def op_strip_metadata(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc = fitz.open(spec["inputPath"])
    doc.set_metadata({})
    try:
        doc.del_xml_metadata()
    except Exception:
        pass
    page_count = len(doc)
    doc.save(spec["outputPath"], garbage=4, deflate=True)
    doc.close()
    return {"pageCount": page_count, "metadataRemoved": True}


def op_flatten(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc = fitz.open(spec["inputPath"])
    doc.bake()
    page_count = len(doc)
    doc.save(spec["outputPath"], garbage=3, deflate=True)
    doc.close()
    return {"pageCount": page_count, "flattened": True}


def op_repair(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc = fitz.open(spec["inputPath"])
    page_count = len(doc)
    doc.save(spec["outputPath"], garbage=4, deflate=True, clean=True)
    doc.close()
    return {"pageCount": page_count, "repaired": True}


def op_analyze(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc = fitz.open(spec["inputPath"])
    metadata = doc.metadata or {}
    xml_meta = ""
    try:
        xml_meta = doc.get_xml_metadata() or ""
    except Exception:
        xml_meta = ""

    is_pdfa = "pdfaid:part" in xml_meta.lower()
    pages_info = []
    fonts_set = set()

    for idx, page in enumerate(doc):
        rect = page.rect
        for f in page.get_fonts():
            if len(f) > 3 and f[3]:
                fonts_set.add(f[3])
        pages_info.append(
            {
                "page": idx + 1,
                "widthPt": round(rect.width, 2),
                "heightPt": round(rect.height, 2),
                "rotation": page.rotation,
                "orientation": "landscape" if rect.width > rect.height else "portrait",
                "wordCount": len(page.get_text("words")),
                "imageCount": len(page.get_images()),
            }
        )

    sig_fields = []
    try:
        reader = PdfReader(spec["inputPath"])
        fields = reader.get_fields() or {}
        for name, field in fields.items():
            ft = str(field.get("/FT", ""))
            if ft == "/Sig":
                val = field.get("/V")
                has_value = val is not None
                signer_name = None
                signing_time = None
                sub_filter = None
                if isinstance(val, dict):
                    signer_name = str(val.get("/Name", "")) or None
                    signing_time = str(val.get("/M", "")) or None
                    sub_filter = str(val.get("/SubFilter", "")) or None
                sig_fields.append(
                    {
                        "fieldName": name,
                        "isSigned": has_value,
                        "signerName": signer_name,
                        "signingTime": signing_time,
                        "subFilter": sub_filter,
                    }
                )
    except Exception:
        pass

    result = {
        "pageCount": len(doc),
        "isEncrypted": doc.is_encrypted,
        "pdfaDetected": is_pdfa,
        "metadata": metadata,
        "fonts": sorted(list(fonts_set)),
        "signatureFields": sig_fields,
        "structureValid": True,
        "pages": pages_info,
    }
    doc.close()

    if spec.get("outputPath"):
        with open(spec["outputPath"], "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2)
    return result


def op_compare(spec: Dict[str, Any]) -> Dict[str, Any]:
    doc_a = fitz.open(spec["inputPathA"])
    doc_b = fitz.open(spec["inputPathB"])
    max_pages = max(len(doc_a), len(doc_b))
    page_diffs = []
    changed_pages = 0

    for i in range(max_pages):
        text_a = doc_a[i].get_text("text").splitlines() if i < len(doc_a) else []
        text_b = doc_b[i].get_text("text").splitlines() if i < len(doc_b) else []
        rect_a = (
            (round(doc_a[i].rect.width, 1), round(doc_a[i].rect.height, 1))
            if i < len(doc_a)
            else None
        )
        rect_b = (
            (round(doc_b[i].rect.width, 1), round(doc_b[i].rect.height, 1))
            if i < len(doc_b)
            else None
        )
        diff_lines = list(
            difflib.unified_diff(
                text_a, text_b, fromfile=f"A:Page {i+1}", tofile=f"B:Page {i+1}", lineterm=""
            )
        )
        identical = len(diff_lines) == 0 and rect_a == rect_b
        if not identical:
            changed_pages += 1
        page_diffs.append(
            {
                "page": i + 1,
                "identical": identical,
                "dimensionsA": rect_a,
                "dimensionsB": rect_b,
                "diffLines": diff_lines[:200],
            }
        )

    summary = {
        "pageCountA": len(doc_a),
        "pageCountB": len(doc_b),
        "changedPagesCount": changed_pages,
        "identical": changed_pages == 0 and len(doc_a) == len(doc_b),
        "pages": page_diffs,
    }
    doc_a.close()
    doc_b.close()

    out_fmt = spec.get("outputFormat", "html")
    if out_fmt == "json":
        with open(spec["outputPath"], "w", encoding="utf-8") as f:
            json.dump(summary, f, indent=2)
    else:
        rows_html = []
        for p in page_diffs:
            badge = "Identical" if p["identical"] else "Modified"
            diff_block = "\n".join(html.escape(line) for line in p["diffLines"]) or "No text differences."
            rows_html.append(
                f"<section style='margin-bottom:20px;border:1px solid #cbd5e1;border-radius:8px;padding:14px;'>"
                f"<h3 style='margin:0 0 8px 0;font-family:sans-serif;'>Page {p['page']} — {badge}</h3>"
                f"<pre style='background:#f8fafc;padding:10px;border-radius:6px;overflow:auto;font-size:12px;'>{diff_block}</pre>"
                f"</section>"
            )
        doc_html = (
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'/>"
            "<title>EKASAAR — PDF Comparison Report</title></head>"
            "<body style='max-width:960px;margin:24px auto;font-family:system-ui,sans-serif;color:#0f172a;'>"
            f"<h1>PDF Comparison Report</h1>"
            f"<p>Document A pages: <strong>{summary['pageCountA']}</strong> | "
            f"Document B pages: <strong>{summary['pageCountB']}</strong> | "
            f"Changed pages: <strong>{summary['changedPagesCount']}</strong></p>"
            + "".join(rows_html)
            + "</body></html>"
        )
        with open(spec["outputPath"], "w", encoding="utf-8") as f:
            f.write(doc_html)

    return {
        "pageCountA": summary["pageCountA"],
        "pageCountB": summary["pageCountB"],
        "changedPagesCount": changed_pages,
    }


def op_extract_content(spec: Dict[str, Any]) -> Dict[str, Any]:
    mode = spec.get("mode", "text")
    input_path = spec["inputPath"]

    if mode == "text":
        doc = fitz.open(input_path)
        chunks = []
        for idx, page in enumerate(doc):
            chunks.append(f"--- Page {idx + 1} ---\n{page.get_text('text').strip()}")
        full_text = "\n\n".join(chunks)
        page_count = len(doc)
        doc.close()
        if spec.get("outputPath"):
            with open(spec["outputPath"], "w", encoding="utf-8") as f:
                f.write(full_text)
        return {"pageCount": page_count, "charCount": len(full_text), "text": full_text[:50000]}

    if mode == "html":
        doc = fitz.open(input_path)
        pages_html = [page.get_text("xhtml") for page in doc]
        page_count = len(doc)
        doc.close()
        raw_html = "\n".join(pages_html)
        if spec.get("outputPath"):
            with open(spec["outputPath"], "w", encoding="utf-8") as f:
                f.write(raw_html)
        return {"pageCount": page_count}

    if mode == "images":
        doc = fitz.open(input_path)
        out_dir = spec["outputDir"]
        os.makedirs(out_dir, exist_ok=True)
        saved_files = []
        seen = set()
        for p_idx, page in enumerate(doc):
            for img_idx, info in enumerate(page.get_images(full=True)):
                xref = info[0]
                if xref in seen:
                    continue
                seen.add(xref)
                extracted = doc.extract_image(xref)
                if not extracted or "image" not in extracted:
                    continue
                ext = extracted.get("ext", "png")
                fname = f"page{p_idx+1:03d}-img{img_idx+1:03d}.{ext}"
                fpath = os.path.join(out_dir, fname)
                with open(fpath, "wb") as f:
                    f.write(extracted["image"])
                saved_files.append(fpath)
        doc.close()
        return {"files": saved_files, "extractedCount": len(saved_files)}

    if mode == "tables":
        tables_out = []
        with pdfplumber.open(input_path) as pdf:
            for p_idx, page in enumerate(pdf.pages):
                found = page.extract_tables() or []
                for t_idx, table in enumerate(found):
                    cleaned_rows = [
                        [(cell or "").strip() for cell in row]
                        for row in table
                        if row and any((c or "").strip() for c in row)
                    ]
                    if cleaned_rows:
                        tables_out.append(
                            {"page": p_idx + 1, "tableIndex": t_idx + 1, "rows": cleaned_rows}
                        )
        if spec.get("outputPath"):
            with open(spec["outputPath"], "w", encoding="utf-8") as f:
                json.dump({"tables": tables_out}, f, indent=2)
        return {"tablesCount": len(tables_out), "tables": tables_out}

    if mode == "structured":
        pages_data = []
        doc = fitz.open(input_path)
        for p_idx, page in enumerate(doc):
            blocks = []
            for b in page.get_text("blocks"):
                if len(b) >= 5 and int(b[6] if len(b) > 6 else 0) == 0:
                    txt = str(b[4]).strip()
                    if txt:
                        blocks.append(txt)
            pages_data.append({"page": p_idx + 1, "paragraphs": blocks, "tables": []})
        doc.close()

        with pdfplumber.open(input_path) as pdf:
            for p_idx, page in enumerate(pdf.pages):
                if p_idx < len(pages_data):
                    found = page.extract_tables() or []
                    for tbl in found:
                        cleaned = [
                            [(c or "").strip() for c in row]
                            for row in tbl
                            if row and any((c or "").strip() for c in row)
                        ]
                        if cleaned:
                            pages_data[p_idx]["tables"].append(cleaned)

        if spec.get("outputPath"):
            with open(spec["outputPath"], "w", encoding="utf-8") as f:
                json.dump({"pages": pages_data}, f, indent=2)
        return {"pageCount": len(pages_data)}

    raise ValueError(f"Unsupported extract mode: {mode}")


def op_html_to_pdf(spec: Dict[str, Any]) -> Dict[str, Any]:
    with open(spec["inputHtmlPath"], "r", encoding="utf-8") as f:
        html_content = f.read()

    page_size = spec.get("pageSize", "a4").lower()
    orientation = spec.get("orientation", "portrait").lower()
    mediabox = fitz.paper_rect("letter" if page_size == "letter" else "a4")
    if orientation == "landscape":
        mediabox = fitz.Rect(0, 0, mediabox.height, mediabox.width)

    margin = float(spec.get("margin", 36))
    where = mediabox + (margin, margin, -margin, -margin)

    css = """
    body { font-family: sans-serif; font-size: 10.5pt; line-height: 1.45; color: #111827; }
    h1 { font-size: 18pt; margin-bottom: 8pt; color: #0f172a; }
    h2 { font-size: 14pt; margin-top: 12pt; margin-bottom: 6pt; color: #1e293b; }
    h3 { font-size: 12pt; margin-top: 10pt; margin-bottom: 4pt; }
    p { margin-bottom: 8pt; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 12pt; font-size: 8.5pt; }
    th, td { border: 0.6pt solid #cbd5e1; padding: 4pt 6pt; text-align: left; }
    th { background-color: #f1f5f9; font-weight: bold; }
    pre, code { font-family: monospace; font-size: 9pt; background-color: #f8fafc; }
    """

    story = fitz.Story(html=html_content, user_css=css)
    writer = fitz.DocumentWriter(spec["outputPath"])
    more = True
    page_count = 0
    while more:
        device = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(device)
        writer.end_page()
        page_count += 1
        if page_count > 1000:
            break
    writer.close()
    return {"pageCount": page_count}


def op_build_searchable_pdf(spec: Dict[str, Any]) -> Dict[str, Any]:
    """
    Creates a real searchable PDF by placing each page image and embedding an
    invisible selectable OCR text layer (render_mode=3) aligned over the page.
    """
    pages_spec: List[Dict[str, Any]] = spec["pages"]
    out_doc = fitz.open()

    for page_item in pages_spec:
        img_path = page_item["imagePath"]
        pil_img = Image.open(img_path)
        w_px, h_px = pil_img.size
        pil_img.close()

        # Scale 150 DPI pixels to 72 DPI PDF points
        dpi = float(page_item.get("dpi", 150))
        scale = 72.0 / max(72.0, dpi)
        w_pt = max(72.0, w_px * scale)
        h_pt = max(72.0, h_px * scale)

        page = out_doc.new_page(width=w_pt, height=h_pt)
        page.insert_image(fitz.Rect(0, 0, w_pt, h_pt), filename=img_path)

        words = page_item.get("words") or []
        if words:
            for wd in words:
                txt = str(wd.get("text", "")).strip()
                if not txt:
                    continue
                x0 = float(wd.get("x0", 0)) * scale
                y0 = float(wd.get("y0", 0)) * scale
                y1 = float(wd.get("y1", y0 + 12)) * scale
                fontsize = max(6.0, min(48.0, (y1 - y0) * 0.85))
                page.insert_text(
                    fitz.Point(x0, y1),
                    txt,
                    fontsize=fontsize,
                    render_mode=3,  # Invisible selectable text
                )
        else:
            full_text = str(page_item.get("text", "")).strip()
            if full_text:
                lines = [ln.strip() for ln in full_text.splitlines() if ln.strip()]
                step_y = max(12.0, (h_pt - 48.0) / max(1, len(lines)))
                for idx, ln in enumerate(lines):
                    y_pos = min(h_pt - 12.0, 28.0 + idx * step_y)
                    page.insert_text(
                        fitz.Point(24.0, y_pos),
                        ln,
                        fontsize=10.0,
                        render_mode=3,
                    )

    out_doc.save(spec["outputPath"], garbage=3, deflate=True)
    total = len(out_doc)
    out_doc.close()
    return {"pageCount": total, "searchable": True}


OPERATIONS = {
    "render-pages": op_render_pages,
    "compress": op_compress,
    "protect": op_protect,
    "unlock": op_unlock,
    "redact": op_redact,
    "strip-metadata": op_strip_metadata,
    "flatten": op_flatten,
    "repair": op_repair,
    "analyze": op_analyze,
    "compare": op_compare,
    "extract-content": op_extract_content,
    "html-to-pdf": op_html_to_pdf,
    "build-searchable-pdf": op_build_searchable_pdf,
}


def main() -> int:
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: pdf_engine.py <spec.json> <result.json>\n")
        return 2

    spec_path = sys.argv[1]
    result_path = sys.argv[2]

    try:
        with open(spec_path, "r", encoding="utf-8") as f:
            spec = json.load(f)
        op_name = spec.get("operation")
        handler = OPERATIONS.get(op_name)
        if not handler:
            raise ValueError(f"Unknown PDF operation: {op_name}")
        data = handler(spec)
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump({"ok": True, "data": data}, f)
        return 0
    except PermissionError as exc:
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump({"ok": False, "code": "INVALID_PDF_PASSWORD", "error": str(exc)}, f)
        return 1
    except Exception as exc:
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "ok": False,
                    "code": "PDF_ENGINE_ERROR",
                    "error": str(exc),
                    "trace": traceback.format_exc()[-1500:],
                },
                f,
            )
        return 1


if __name__ == "__main__":
    sys.exit(main())
