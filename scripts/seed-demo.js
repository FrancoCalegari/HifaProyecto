const { initDb } = require('../db');
const { seedDemoCouple } = require('../lib/demo-seed');
const { restoreDbFromCloud } = require('../lib/cloud-sync');
const { createLocalBackup } = require('../lib/cloud-migration');

async function main() {
  const syncCloud = process.argv.includes('--cloud');
  if (syncCloud) {
    process.env.ALLOW_CLOUD_SYNC_LOCAL = '1';
    process.env.CLOUD_SYNC = '1';
    // Descargar primero el último snapshot remoto para no pisar datos reales en producción
    await restoreDbFromCloud(undefined, { force: true });
  }

  const ctx = initDb();
  try {
    createLocalBackup(ctx, 'pre-seed-demo');
  } catch (_) {}

  const res = seedDemoCouple(ctx.db);

  console.log('✓ Cuentas y datos demo preparados correctamente en local:');
  console.log(`  - Pareja 1: ${res.users[0].email} (${res.users[0].first_name} ${res.users[0].last_name})`);
  console.log(`  - Pareja 2: ${res.users[1].email} (${res.users[1].first_name} ${res.users[1].last_name})`);
  console.log(`  - Contraseña para ambas: ${res.password}`);
  console.log(`  - couple_id: ${res.coupleId}`);

  if (syncCloud && typeof ctx.syncDbToCloud === 'function') {
    const syncRes = await ctx.syncDbToCloud();
    console.log('✓ Sincronización explícita en la nube (--cloud):', JSON.stringify(syncRes));
  }
}

main().catch(err => {
  console.error('Error al sembrar cuentas demo:', err);
  process.exit(1);
});
