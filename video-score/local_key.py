"""Use Windows current-user DPAPI for the local Studio service credential."""
import ctypes
import getpass
import os
from ctypes import wintypes
from pathlib import Path
from uuid import uuid4

SECRET = Path(__file__).resolve().parent / '.private' / 'ark.dpapi'


class Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('ptr', ctypes.POINTER(ctypes.c_ubyte))]


def transform(raw, decrypt):
    buf = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
    source, target = Blob(len(raw), buf), Blob()
    api = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not api(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise ValueError('Windows 无法访问当前用户的本机凭据。')
    try:
        return ctypes.string_at(target.ptr, target.size)
    finally:
        ctypes.windll.kernel32.LocalFree(target.ptr)


def get_key():
    value = os.environ.get('ARK_API_KEY','').strip()
    if value:
        return value
    if SECRET.is_file():
        return transform(SECRET.read_bytes(), True).decode()
    return ''


def save(key):
    value = key.strip()
    if len(value) < 16 or any(c.isspace() for c in value):
        raise ValueError('密钥格式不正确。')
    SECRET.parent.mkdir(exist_ok=True)
    dst = SECRET.with_name(uuid4().hex)
    try:
        dst.write_bytes(transform(value.encode(),False))
        os.replace(dst,SECRET)
    finally:
        dst.unlink(missing_ok=True)


if __name__ == '__main__':
    save(getpass.getpass('Ark API key (hidden): '))
    print('Credential saved for this Windows user.')
