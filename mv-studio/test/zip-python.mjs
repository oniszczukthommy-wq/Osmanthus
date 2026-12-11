// Prefer the interpreter installed by the project setup, even without shell activation.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const windows = process.platform === 'win32';
const local = fileURLToPath(new URL(windows ? '../../.venv/Scripts/python.exe' : '../../.venv/bin/python', import.meta.url));
export const zipPython = process.env.OSMANTHUS_PYTHON || (fs.existsSync(local) ? local : windows ? 'python' : 'python3');
