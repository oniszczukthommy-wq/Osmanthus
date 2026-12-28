from pathlib import Path
def read_json_text(path):
    raw=Path(path).read_bytes()
    try:return raw.decode('utf-8-sig')
    except UnicodeDecodeError:return raw.decode('gbk')
