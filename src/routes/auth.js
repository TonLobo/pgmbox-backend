// src/routes/auth.js — Login, logout, recuperação de senha
const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const router   = express.Router();
const { query } = require('../db/pool');
const { autenticar } = require('../middleware/auth');
const { enviarEmail } = require('../services/email');

// ── POST /api/auth/login ──────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { login, senha } = req.body;
    if (!login || !senha) {
      return res.status(400).json({ ok: false, msg: 'Informe usuário e senha.' });
    }

    const input = login.trim().toLowerCase();
    const { rows } = await query(
      `SELECT * FROM pgmbox.usuarios
       WHERE ativo = TRUE AND (username = $1 OR email = $1)
       LIMIT 1`,
      [input]
    );

    if (!rows.length) {
      return res.status(401).json({ ok: false, msg: 'Usuário não encontrado ou inativo.' });
    }

    const user = rows[0];
    const senhaOk = await bcrypt.compare(senha, user.senha_hash);
    if (!senhaOk) {
      return res.status(401).json({ ok: false, msg: 'Senha incorreta.' });
    }

    const token = jwt.sign(
      { id: user.id, perfil: user.perfil },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );

    // Nunca retorna o hash da senha
    delete user.senha_hash;
    res.json({ ok: true, token, user });
  } catch (err) {
    console.error('[auth/login]', err.message);
    res.status(500).json({ ok: false, msg: 'Erro interno no servidor.' });
  }
});

// ── GET /api/auth/me — retorna o usuário logado ───────────────
router.get('/me', autenticar, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, nome, email, username, perfil, nivel, cpf, matricula,
              telefone, cep, rua, numero, complemento, bairro, cidade, uf,
              ativo, senha_temporaria, criado_em
       FROM pgmbox.usuarios WHERE id = $1`,
      [req.user.id]
    );
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/auth/trocar-senha — troca senha (primeiro acesso) ─
router.post('/trocar-senha', autenticar, async (req, res) => {
  try {
    const { senhaAtual, novaSenha } = req.body;
    if (!novaSenha || novaSenha.length < 8) {
      return res.status(400).json({ ok: false, msg: 'Nova senha deve ter ao menos 8 caracteres.' });
    }
    if (!/[A-Z]/.test(novaSenha) || !/[0-9]/.test(novaSenha)) {
      return res.status(400).json({ ok: false, msg: 'Inclua ao menos 1 maiúscula e 1 número.' });
    }

    // Valida senha atual (exceto admin em primeiro acesso)
    const { rows } = await query('SELECT senha_hash FROM pgmbox.usuarios WHERE id=$1',[req.user.id]);
    const senhaOk = await bcrypt.compare(senhaAtual || '', rows[0]?.senha_hash || '');
    if (!rows[0]?.senha_hash) {
      return res.status(404).json({ ok: false, msg: 'Usuário não encontrado.' });
    }
    // Se não é senha temporária, exige senha atual
    if (!req.user.senha_temporaria && !senhaOk) {
      return res.status(401).json({ ok: false, msg: 'Senha atual incorreta.' });
    }

    const hash = await bcrypt.hash(novaSenha, 12);
    await query(
      'UPDATE pgmbox.usuarios SET senha_hash=$1, senha_temporaria=FALSE WHERE id=$2',
      [hash, req.user.id]
    );
    res.json({ ok: true, msg: 'Senha atualizada com sucesso.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/auth/esqueci-senha ──────────────────────────────
router.post('/esqueci-senha', async (req, res) => {
  // Resposta sempre genérica — não vaza se o e-mail existe
  const msgGenerica = 'Se este e-mail estiver cadastrado, você receberá a senha temporária em breve.';
  try {
    const { email } = req.body;
    if (!email) return res.json({ ok: true, msg: msgGenerica });

    const { rows } = await query(
      'SELECT * FROM pgmbox.usuarios WHERE email = $1 AND ativo = TRUE',
      [email.trim().toLowerCase()]
    );

    if (rows.length) {
      const user = rows[0];
      // Gera senha temporária segura
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#!';
      let senhaTemp = 'A1@';
      for (let i = 3; i < 10; i++) senhaTemp += chars[Math.floor(Math.random() * chars.length)];
      senhaTemp = senhaTemp.split('').sort(() => Math.random() - .5).join('');

      const hash = await bcrypt.hash(senhaTemp, 12);
      await query(
        'UPDATE pgmbox.usuarios SET senha_hash=$1, senha_temporaria=TRUE WHERE id=$2',
        [hash, user.id]
      );

      // Envia e-mail com a senha temporária
      await enviarEmail({
        para: user.email,
        nome: user.nome,
        assunto: '[PGMBox] Senha temporária de acesso',
        mensagem: `Olá ${user.nome},\n\nVocê solicitou a recuperação de senha.\n\nSua senha temporária:\n\n${senhaTemp}\n\nUse-a para fazer login e crie uma nova senha em seguida.\n\nPGMBox Suporte`
      });
    }

    // Simula delay para não vazar via timing
    await new Promise(r => setTimeout(r, 800 + Math.random() * 400));
    res.json({ ok: true, msg: msgGenerica });
  } catch (err) {
    console.error('[auth/esqueci-senha]', err.message);
    res.json({ ok: true, msg: msgGenerica }); // mantém resposta genérica mesmo em erro
  }
});

module.exports = router;
