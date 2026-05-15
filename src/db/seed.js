// src/db/seed.js — Cria o usuário admin padrão
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('./pool');

async function seed() {
  console.log('[seed] Criando usuário admin...');
  try {
    const hash = await bcrypt.hash('Admin@2025', 12);
    await pool.query(`
      INSERT INTO pgmbox.usuarios
        (nome, email, username, senha_hash, perfil, nivel, senha_temporaria)
      VALUES
        ($1, $2, $3, $4, 'admin', NULL, TRUE)
      ON CONFLICT (email) DO NOTHING
    `, ['Everton Lobo', 'everton@pgmbox.com.br', 'everton.lobo', hash]);

    await pool.query(`
      INSERT INTO pgmbox.configuracoes_sla (prioridade, prazo_horas)
      VALUES ('baixa',72),('media',24),('alta',8),('critica',2)
      ON CONFLICT (prioridade) DO NOTHING
    `);

    console.log('[seed] ✓ Admin criado: everton.lobo / Admin@2025');
    console.log('[seed] ✓ SLA padrão configurado');
  } catch (err) {
    console.error('[seed] ✗ Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seed();
