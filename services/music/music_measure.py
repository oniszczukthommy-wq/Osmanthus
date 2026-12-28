"""Sample peak and RMS for a local MP3 excerpt, in dB relative to full scale."""

import math
from pathlib import Path

import numpy as np
import soundfile as sf

from reference_audio import DECODE_LOCK


MAX_SECONDS = 60
_BLOCK = 16384


class _MP3Reader(sf.SoundFile):
    def seekable(self):
        # SoundFile otherwise seeks again after each block, which can introduce
        # gaps while the MP3 decoder rebuilds its bit reservoir on variable-rate tracks.
        return False


def _dbfs(power):
    # The meter spans silence to full scale, including decoded overshoots at its upper stop.
    return round(10 * math.log10(max(1e-10, min(1.0, power))), 1)


def measure(path, start, end):
    """Measure the first 60 s at most. Times returned refer to the exact frames read.

    The caller selects a completed local song. RMS uses all channel samples
    independently, so opposite stereo phases do not cancel.
    """
    if type(start) not in (int, float) or type(end) not in (int, float) or not 0 <= start < end:
        raise ValueError('请选择有效的试听时间范围。')
    try:
        path = Path(path)
        if path.suffix.lower() != '.mp3' or path.is_symlink() or not path.is_file():
            raise ValueError('请选择已下载的 MP3 歌曲。')
        with DECODE_LOCK, _MP3Reader(path) as audio:
            if (audio.format != 'MP3' or audio.subtype != 'MPEG_LAYER_III'
                    or audio.channels not in (1, 2) or not 0 < audio.samplerate <= 48000):
                raise ValueError('音频格式无效，请选择 MP3 歌曲。')
            rate = audio.samplerate
            if end > audio.frames / rate:
                raise ValueError('试听时间超出歌曲范围。')
            first = round(start * rate)
            last = min(round(end * rate), first + MAX_SECONDS * rate)
            if last <= first:
                raise ValueError('试听片段过短。')
            # Allow up to half a second of decoder pre-roll within the 60 s budget.
            origin = max(0, first - rate // 2, last - MAX_SECONDS * rate)
            if audio.seek(origin) != origin:
                raise ValueError('无法定位试听片段。')
            skip = first - origin
            while skip:
                count = min(skip, _BLOCK)
                if len(audio.read(count)) != count:
                    raise ValueError('试听片段不完整。')
                skip -= count
            remaining = last - first
            energy = peak = 0.0
            while remaining:
                count = min(remaining, _BLOCK)
                block = audio.read(count, dtype='float64', always_2d=True)
                if len(block) != count or not np.isfinite(block).all():
                    raise ValueError('试听片段不完整。')
                np.square(block, out=block)
                energy += block.sum()
                peak = max(peak, block.max())
                remaining -= count
            return {'rms_dbfs': _dbfs(energy / ((last - first) * audio.channels)),
                    'peak_dbfs': _dbfs(peak), 'start': first / rate, 'end': last / rate}
    except (OSError, RuntimeError, TypeError):
        raise ValueError('无法读取本地 MP3 歌曲。') from None
