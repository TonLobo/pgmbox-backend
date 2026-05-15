// src/db/pool.js — Conexão PostgreSQL
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.NODE_ENV === 'production'
          ? { rejectUnauthorized: false }
          : false,
      }
    : {
        host:     process.env.DB_HOST     || 'localhost',
        port:     parseInt(process.env.DB_PORT || '5432'),
        database: process.env.DB_NAME     || 'pgmbox',
        user:     process.env.DB_USER     || 'postgres',
        password: process.env.DB_PASSWORD || '',
        ssl: process.env.DB_SSL === 'true'
          ? { rejectUnauthorized: false }
          : false,
      }
);

pool.on('error', (err) => {
  console.error('[DB] Erro inesperado no pool:', err.message);
});

// Helper: executa query com log de erros
async function query(sql, params = []) {
  const start = Date.now();
  try {
    const res = await pool.query(sql, params);
    const dur = Date.now() - start;
    if (dur > 500) console.warn(`[DB] Query lenta (${dur}ms):`, sql.slice(0, 80));
    return res;
  } catch (err) {
    console.error('[DB] Erro na query:', err.message, '\nSQL:', sql.slice(0, 120));
    throw err;
  }
}

// Helper: transação
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, transaction };
