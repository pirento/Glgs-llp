// Move the old MySQL data into MongoDB (once, at cutover). Old app stays untouched; MongoDB must be empty.
//   MYSQL_URL=mysql://user:pass@host:3306/glgs MYSQL_TZ=+05:30 npm run migrate-mysql
// MYSQL_TZ: time zone the old server wrote DATETIME columns in (default +05:30, India). Prints MySQL vs MongoDB totals.
import { connectDb, disconnectDb } from '../config/db.js';
import { migrateFromMysql } from '../services/mysqlMigration.js';

const url = process.env.MYSQL_URL;
if (!url) {
  console.log('Use: MYSQL_URL=mysql://user:pass@host:3306/dbname npm run migrate-mysql');
  process.exit(1);
}
const mysql = await import('mysql2/promise').catch(() => {
  console.log('mysql2 nahi mila. Pehle chalao: npm i --no-save mysql2');
  process.exit(1);
});
const my = await mysql.createConnection({ uri: url, dateStrings: ['DATE'], timezone: process.env.MYSQL_TZ || '+05:30' });
await connectDb(undefined, 3);
try {
  const tables = new Set((await my.query('SHOW TABLES'))[0].map(r => Object.values(r)[0]));
  const read = async t => (tables.has(t) ? (await my.query(`SELECT * FROM \`${t}\` ORDER BY 1`))[0] : []);
  const r = await migrateFromMysql(read, { log: console.log });
  console.log('\nMilan (MySQL | MongoDB):');
  for (const [k, a, b] of r.lines) console.log(`${a === b ? 'OK ' : 'XX '} ${k}: ${a} | ${b}`);
  console.log(
    r.ok
      ? '\nSab mil gaya. Ab har user ka password reset karo: npm run reset-password -- email (owner pehle).'
      : '\nKuch nahi mila! Purana app band mat karo; database drop karke dobara chalao ya madad lo.',
  );
  process.exitCode = r.ok ? 0 : 2;
} finally {
  await my.end();
  await disconnectDb();
}
