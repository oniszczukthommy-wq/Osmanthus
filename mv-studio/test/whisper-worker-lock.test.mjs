import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// No Windows hardware required. Exercise both the real host lock and the
// Windows adapter's byte offset, retry and exception cleanup contract.
if (process.env.MV_ASR_PYTHON) {
  test('Whisper inference lock releases on errors and retries a busy Windows byte lock', () => {
    const worker = fileURLToPath(new URL('../canvas-audio-worker.py', import.meta.url));
    execFileSync(
      process.env.MV_ASR_PYTHON,
      [
        '-B',
        '-c',
        String.raw`
import errno, os, sys, runpy, tempfile
from unittest.mock import patch
from types import SimpleNamespace
guard = runpy.run_path(sys.argv[1])['inference_lock']
with tempfile.TemporaryDirectory() as root:
    filename = os.path.join(root, 'worker.lock')
    with guard(filename):
        pass
    events = []
    def locking(fd, mode, size):
        assert os.lseek(fd, 0, os.SEEK_CUR) == 0
        assert size == 1 and os.fstat(fd).st_size >= 1
        events.append(mode)
        if len(events) == 1:
            raise PermissionError(errno.EACCES, 'busy')
    fake = SimpleNamespace(locking=locking, LK_NBLCK=10, LK_UNLCK=20)
    with patch.object(sys, 'platform', 'win32'), patch.dict(sys.modules, {'msvcrt': fake}):
        try:
            with guard(filename):
                raise ValueError('failed decode')
        except ValueError:
            pass
        with guard(filename):
            pass
    assert events == [10, 10, 20, 10, 20], events
`,
        worker,
      ],
      { timeout: 10000 }
    );
  });
}
