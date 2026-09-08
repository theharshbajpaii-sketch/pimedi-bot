const { runMigrations } = require('../src/db/migrate');
const { closePool } = require('../src/db/pool');

runMigrations()
  .then(() => {
    console.log('Database migrations are up to date.');
    return closePool();
  })
  .catch(async (error) => {
    console.error(error.message);
    await closePool();
    process.exitCode = 1;
  });
