const { runMigrations } = require('../src/db/migrate');
const { importLegacyDemoData } = require('../src/db/legacy-import');
const { closePool } = require('../src/db/pool');

(async () => {
  try {
    await runMigrations();
    const result = await importLegacyDemoData();
    console.log(`Imported demo tenant "${result.clinicSlug}" with ${result.appointmentsImported} appointment(s).`);
    if (!result.ownerProvisioned) {
      console.warn('No owner was provisioned. Set INITIAL_OWNER_EMAIL and INITIAL_OWNER_PASSWORD, then run this command again.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
})();
