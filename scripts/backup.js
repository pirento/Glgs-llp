// Command line backup / restore (run on the server, in the project folder).
//
//   npm run backup                                   -> makes a backup file in backups/
//   npm run restore -- backups/glgs-2026-12-05-093015.json.gz
//                                                    -> shows what is inside, asks "RESTORE" to be typed, then replaces the database
//
// Restore replaces ALL current data with the file's data. Make a fresh backup first (the script does this for you).
import '../shared/env.js';
import readline from 'node:readline/promises';
import { migrate } from '../shared/db.js';
import { makeBackup, readBackup, restoreBackup, closeDb } from '../shared/backup.js';

const [cmd, file] = process.argv.slice(2);
await migrate(); // tables must exist before we read or fill them

if (cmd === 'restore') {
  if (!file) {
    console.error('File ka naam do: npm run restore -- backups/glgs-....json.gz');
    process.exit(1);
  }
  const info = await readBackup(file);
  console.log(`Backup ki tareekh: ${info.created_at}`);
  for (const [t, n] of Object.entries(info.counts)) console.log(`  ${t.padEnd(20)} ${n} rows`);
  const safety = await makeBackup();
  console.log(`\nAbhi ke data ka backup pehle bana diya: backups/${safety.name}`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ok = (await rl.question('Abhi ka SAARA data is file ke data se badal jayega. Pakka? "RESTORE" likho: ')).trim() === 'RESTORE';
  rl.close();
  if (!ok) {
    console.log('Kuch nahi badla.');
    await closeDb();
    process.exit(0);
  }
  await restoreBackup(file);
  console.log('Restore ho gaya. App ko ek baar restart karo.');
} else {
  const b = await makeBackup();
  console.log(`Backup bana: backups/${b.name} (${b.rows} rows, ${(b.size / 1024).toFixed(1)} KB)`);
}
await closeDb();
