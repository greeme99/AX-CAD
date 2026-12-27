"""Request limits and the upload check that the API process uses before a job goes to a kernel
worker. Plain Python on purpose: importing OCCT in the API process would keep ~270 MB there for
good (core/geometry/worker.py runs the kernel in a worker that can give its memory back)."""

import re

from core.geometry.errors import GeomError

MAX_DISTANCE_MM = 1e6  # features: extrude/revolve distances
MAX_TAPER_DEG = 60  # pad
MAX_DRAFT_DEG = 45  # dressup
MAX_HOLES = 500  # dressup
MAX_COPIES = 100  # dressup
MAX_PICKS = 10  # measure3d
MAX_SECTIONS = 20  # sweep / loft

# entities through which a STEP file can pull in other files from disk (path traversal).
# Any occurrence of the token rejects, comments and quoted strings included: requiring "(" next
# could be dodged with "/*x*/" between name and "(", and stripping comments with a quoted "/*".
STEP_EXTERNAL = re.compile(rb"DOCUMENT_FILE|EXTERNAL_SOURCE|EXTERNALLY_DEFINED", re.IGNORECASE)
IGES_EXTERNAL_TYPES = {416}  # External Reference Entity


def check_file(data: bytes, fmt: str) -> None:
    """Magic bytes + no external references. Raises GeomError STEP_INVALID_FILE."""
    bad = GeomError("STEP_INVALID_FILE", f"Not a valid {fmt} file")
    if fmt == "STEP":
        if not data.lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"ISO-10303-21;"):
            raise bad
        if STEP_EXTERNAL.search(data):
            raise GeomError("STEP_INVALID_FILE", "External file references are not allowed")
        return
    lines = data.splitlines()
    if not lines or len(lines[0]) < 73 or lines[0][72:73] != b"S":  # Start section, column 73
        raise bad
    for line in lines:  # directory entry (column 73 = D), field 1 = entity type
        head = line[:8].strip()
        if line[72:73] == b"D" and head.isdigit() and int(head) in IGES_EXTERNAL_TYPES:
            raise GeomError("STEP_INVALID_FILE", "External file references are not allowed")
