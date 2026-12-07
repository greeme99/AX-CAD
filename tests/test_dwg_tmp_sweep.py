"""HANDOFF §6 (BUG-48 rest): DWG conversion folders left by a crash are removed at API start."""

import os
import tempfile
import time

from core.dxf import dwg


def _dir_link(link, target):
    """A directory symlink; on Windows without the symlink privilege, a junction (same rule)."""
    try:
        link.symlink_to(target, target_is_directory=True)
    except OSError:
        if os.name != "nt":
            raise
        import _winapi

        _winapi.CreateJunction(str(target), str(link))


def _is_link(p):
    return p.is_symlink() or bool(getattr(os.lstat(p), "st_file_attributes", 0) & 0x400)


def test_sweep_removes_only_old_conversion_folders(tmp_path, monkeypatch):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    # sweep "later": everything made now is stale, except what is stamped with that moment
    # (no utime on the link itself: Windows cannot set a link's own times)
    later = time.time() + dwg.STALE_TMP_S + 10
    left = tmp_path / f"{dwg.TMP_PREFIX}crash"
    (left / "in").mkdir(parents=True)
    (left / "in" / "drawing.dwg").write_bytes(b"AC1032")
    running = tmp_path / f"{dwg.TMP_PREFIX}now"  # a conversion of another API process
    running.mkdir()
    os.utime(running, (later, later))
    other = tmp_path / "someone-else"
    other.mkdir()
    target = tmp_path / "outside"
    target.mkdir()
    (target / "keep.txt").write_text("x")
    link = tmp_path / f"{dwg.TMP_PREFIX}link"
    _dir_link(link, target)
    plain = tmp_path / f"{dwg.TMP_PREFIX}file"
    plain.write_text("x")

    assert dwg.sweep_leftovers(now=later) == 1
    assert not left.exists()
    assert running.is_dir() and other.is_dir() and plain.is_file()
    assert _is_link(link) and (target / "keep.txt").is_file()  # a link is never followed
