// src/server.js — Servidor principal PGMBox Backend
require('dotenv').config();
const express     = require('express');
const cors        = require('cors');
const helmet      = require('helmet');
const rateLimit   = require('express-rate-limit');
const path        = require('path');

const authRoutes    = require('./routes/auth');
const usuariosRoutes = require('./routes/usuarios');
const chamadosRoutes = require('./routes/chamados');
const miscRoutes    = require('./routes/misc');
const { autenticar } = require('./middleware/auth');
const { testarConexao } = require('./services/email');
const { pool }      = require('./db/pool');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Segurança ─────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // permite servir uploads
}));

app.use(cors({
  origin: [
    process.env.FRONTEND_URL || 'https://tonlobo.github.io',
    'http://localhost:3001',
    'http://127.0.0.1:5500', // Live Server local
  ],
  credentials: true,
}));

// Rate limiting geral
app.use(rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000'),
  max:      parseInt(process.env.RATE_LIMIT_MAX || '200'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, msg: 'Muitas requisições. Tente novamente em alguns minutos.' },
}));

// Rate limiting mais restrito para login
app.use('/api/auth/login', rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 10,
  message: { ok: false, msg: 'Muitas tentativas de login. Aguarde 15 minutos.' },
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve uploads como arquivos estáticos (autenticação via rota)
app.use('/uploads', express.static(path.resolve(process.env.UPLOAD_DIR || './uploads')));

// ── Rotas ─────────────────────────────────────────────────────
app.use('/api/auth',     authRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/chamados', chamadosRoutes);
app.use('/api',          miscRoutes);

// ── POST /api/email/teste ─────────────────────────────────────
app.post('/api/email/teste', autenticar, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT email, nome FROM pgmbox.usuarios WHERE id=$1', [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ ok: false, msg: 'Usuário não encontrado.' });
    const r = await testarConexao(rows[0].email, rows[0].nome);
    res.json(r);
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── Health check ──────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, status: 'online', db: 'connected', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, status: 'degraded', db: 'disconnected' });
  }
});

// ── 404 ───────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ ok: false, msg: `Rota não encontrada: ${req.method} ${req.path}` });
});

// ── Error handler ─────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[server] Erro não tratado:', err.message);
  res.status(500).json({ ok: false, msg: 'Erro interno no servidor.' });
});

// ── Inicialização ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 PGMBox Backend rodando na porta ${PORT}`);
  console.log(`   Ambiente: ${process.env.NODE_ENV || 'development'}`);
  console.log(`   Frontend: ${process.env.FRONTEND_URL || 'não configurado'}`);
  console.log(`   Health:   http://localhost:${PORT}/health\n`);
});

module.exports = app;
