"""JSON file helpers shared by the workbench and the offline score worker."""
import os
from pathlib import Path
import time


def read_json_text(path):
    raw = Path(path).read_bytes()
    try:
        return raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        return raw.decode('gbk')


def replace_json_file(source, destination):
    """Publish a closed temporary file without ever deleting the previous state."""
    # A Windows reader may briefly hold a handle without FILE_SHARE_DELETE.
    # Only retry the atomic rename, never the work that produced the file.
    for delay in (.01, .02, .04, .08, .16, None):
        try:
            os.replace(source, destination)
            return
        except PermissionError as exc:
            if delay is None or getattr(exc, 'winerror', None) not in (5, 32, 33):
                raise
            time.sleep(delay)
