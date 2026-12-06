// Minimal .env loader (no dependency): KEY=VALUE lines. Imported first so db.js sees the values.
import fs from 'node:fs';
if (fs.existsSync('.env'))
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
