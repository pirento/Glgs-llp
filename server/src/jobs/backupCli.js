// npm run backup               make a backup now
// npm run backup -- check F    show what is inside backup file F
// npm run backup -- restore F  replace the whole database with backup file F (asks to type RESTORE; backs up today's data first)
import readline from 'node:readline/promises';
import { connectDb, disconnectDb } from '../config/db.js';
import { makeBackup, readBackup, restoreBackup } from '../services/backupService.js';

const [cmd, file] = process.argv.slice(2);
await connectDb(undefined, 3);
try {
  if (!cmd) console.log(await makeBackup({ kind: 'manual' }));
  else if (cmd === 'check') console.log(await readBackup(file));
  else if (cmd === 'restore') {
    const info = await readBackup(file);
    console.log('Backup ka samay:', info.created_at, '\nAndar:', info.counts);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const a = await rl.question('Poora database is backup se badal jayega. Pakka? RESTORE likho: ');
    rl.close();
    if (a.trim() !== 'RESTORE') console.log('Ruk gaye, kuch nahi badla.');
    else {
      // Safety copy of today's data first, so a wrong restore can itself be undone.
      const safe = await makeBackup({ kind: 'manual', prune: false });
      console.log('Pehle abhi ka backup bana:', safe.name, '(galat restore hua to isse wapas lao)');
      console.log('Wapas aa gaya:', await restoreBackup(file));
    }
  } else console.log('Use: npm run backup [-- check FILE | -- restore FILE]');
} finally {
  await disconnectDb();
}
