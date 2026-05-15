// src/middleware/auth.js — Autenticação JWT
const jwt = require('jsonwebtoken');
const { query } = require('../db/pool');

// Verifica o token JWT em cada requisição protegida
async function autenticar(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ ok: false, msg: 'Token não fornecido.' });
    }
    const token = header.slice(7);
    const payload = jwt.verify(token, process.env.JWT_SECRET);

    // Revalida o usuário no banco (detecta desativação em tempo real)
    const { rows } = await query(
      'SELECT id, nome, email, username, perfil, nivel, ativo, senha_temporaria FROM pgmbox.usuarios WHERE id = $1',
      [payload.id]
    );
    if (!rows.length || !rows[0].ativo) {
      return res.status(401).json({ ok: false, msg: 'Usuário inativo ou não encontrado.' });
    }

    req.user = rows[0];
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ ok: false, msg: 'Sessão expirada. Faça login novamente.' });
    }
    return res.status(401).json({ ok: false, msg: 'Token inválido.' });
  }
}

// Restringe acesso a admins
function soAdmin(req, res, next) {
  if (req.user?.perfil !== 'admin') {
    return res.status(403).json({ ok: false, msg: 'Acesso restrito a administradores.' });
  }
  next();
}

// Restringe acesso a admin e consultor
function soAdminOuConsultor(req, res, next) {
  if (!['admin', 'consultor'].includes(req.user?.perfil)) {
    return res.status(403).json({ ok: false, msg: 'Acesso não permitido para este perfil.' });
  }
  next();
}

module.exports = { autenticar, soAdmin, soAdminOuConsultor };
