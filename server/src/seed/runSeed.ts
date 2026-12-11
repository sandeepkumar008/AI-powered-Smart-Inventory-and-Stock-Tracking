import { connectDB, disconnectDB } from '../config/db.js';
import { logger } from '../config/logger.js';
import { seedDatabase } from './seedData.js';

async function main() {
  const reset = process.argv.includes('--reset');
  await connectDB();
  const result = await seedDatabase({ reset });
  logger.info('Seed command completed', result);
  await disconnectDB();
}

main().catch((err) => {
  logger.error('Seed command failed', { err });
  process.exit(1);
});

