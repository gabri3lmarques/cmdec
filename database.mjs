import mariadb from 'mariadb';
import './env.mjs';

const requiredSettings = {
  DB_HOST: process.env.DB_HOST || '',
  DB_NAME: process.env.DB_NAME || process.env.DB_DATABASE || '',
  DB_USER: process.env.DB_USER || '',
  DB_PASSWORD: process.env.DB_PASSWORD || ''
};
const missingSettings = Object.entries(requiredSettings).filter(([, value]) => !value).map(([name]) => name);
const port = Number(process.env.DB_PORT || 3306);
let pool = null;

export function getDatabasePool() {
  if (missingSettings.length) throw new Error(`Configure as variáveis: ${missingSettings.join(', ')}.`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DB_PORT precisa ser uma porta válida.');
  if (!pool) {
    pool = mariadb.createPool({
      host: requiredSettings.DB_HOST,
      port,
      database: requiredSettings.DB_NAME,
      user: requiredSettings.DB_USER,
      password: requiredSettings.DB_PASSWORD,
      connectionLimit: 2,
      connectTimeout: 8_000,
      acquireTimeout: 8_000
    });
  }
  return pool;
}

function safeConnectionError(error) {
  if (['ER_ACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR', 'ER_HOST_NOT_PRIVILEGED'].includes(error.code)) {
    return 'O MariaDB recusou o usuário, a senha ou o host de origem.';
  }
  if (error.code === 'ER_BAD_DB_ERROR') return 'O banco informado não foi encontrado ou o usuário não tem acesso a ele.';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET'].includes(error.code)) {
    return `Não foi possível alcançar o MariaDB no host e porta configurados (${error.code}).`;
  }
  return `Falha ao conectar ao MariaDB (${error.code || 'erro inesperado'}).`;
}

export async function testDatabaseConnection() {
  let connection;
  try {
    connection = await getDatabasePool().getConnection();
    const rows = await connection.query('SELECT 1 AS connected');
    return { configured: true, connected: Number(rows[0]?.connected) === 1, message: 'Conexão MariaDB estabelecida.' };
  } catch (error) {
    return {
      configured: missingSettings.length === 0,
      connected: false,
      message: missingSettings.length ? error.message : safeConnectionError(error)
    };
  } finally {
    connection?.release();
  }
}

export async function closeDatabasePool() {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}
