"""Regenerate Folio's original Office verification documents (python-docx, python-pptx)."""
from pathlib import Path
from docx import Document
from pptx import Presentation
from pptx.util import Inches
import subprocess
folder = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
doc = Document()
doc.core_properties.title = "Harbour Journal"
doc.core_properties.author = "Folio Studio"
doc.add_heading("Harbour Journal", 1)
doc.add_paragraph("A narrow channel connected the harbour to the sea.")
doc.save(folder / "Harbour.docx")
subprocess.run(["/usr/bin/textutil", "-convert", "doc", "-output", str(folder / "Harbour.doc"), str(folder / "Harbour.docx")],check=True)
slides = Presentation()
slides.core_properties.title = "Shore Survey"
slide = slides.slides.add_slide(slides.slide_layouts[5])
slide.shapes.title.text = "Shore Survey"
slide.shapes.add_textbox(Inches(1), Inches(2), Inches(6), Inches(1)).text = "A coastal survey begins at low tide."
slides.save(folder / "Shore.pptx")
