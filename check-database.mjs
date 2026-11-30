import { closeDatabasePool, testDatabaseConnection } from './database.mjs';

try {
  const result = await testDatabaseConnection();
  console.log(result.message);
  if (!result.connected) process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
