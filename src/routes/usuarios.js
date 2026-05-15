// src/routes/usuarios.js — CRUD de usuários
const express = require('express');
const bcrypt  = require('bcryptjs');
const router  = express.Router();
const { query } = require('../db/pool');
const { autenticar, soAdmin } = require('../middleware/auth');

const CAMPOS_PUBLICOS = `
  id, nome, email, username, perfil, nivel, cpf, matricula,
  telefone, cep, rua, numero, complemento, bairro, cidade, uf,
  ativo, senha_temporaria, criado_em, atualizado_em
`;

// ── GET /api/usuarios ─────────────────────────────────────────
router.get('/', autenticar, soAdmin, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT ${CAMPOS_PUBLICOS} FROM pgmbox.usuarios ORDER BY criado_em DESC`
    );
    res.json({ ok: true, usuarios: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/usuarios/analistas — lista para selects ─────────
router.get('/analistas', autenticar, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, nome, username, perfil, nivel FROM pgmbox.usuarios
       WHERE ativo = TRUE AND perfil IN ('admin','analista')
       ORDER BY nome`
    );
    res.json({ ok: true, analistas: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/usuarios ────────────────────────────────────────
router.post('/', autenticar, soAdmin, async (req, res) => {
  try {
    const {
      nome, email, perfil, nivel, senha,
      cpf, matricula, telefone,
      cep, rua, numero, complemento, bairro, cidade, uf
    } = req.body;

    if (!nome || !email || !senha) {
      return res.status(400).json({ ok: false, msg: 'Nome, e-mail e senha são obrigatórios.' });
    }
    if (senha.length < 8) {
      return res.status(400).json({ ok: false, msg: 'Senha deve ter mínimo 8 caracteres.' });
    }

    // Gera username: primeiro.ultimo sem acentos
    const clean = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]/g, '');
    const parts = nome.trim().split(/\s+/);
    let base = parts.length > 1
      ? `${clean(parts[0])}.${clean(parts[parts.length - 1])}`
      : clean(parts[0]);
    let username = base;
    let n = 2;
    while (true) {
      const { rows: exist } = await query(
        'SELECT id FROM pgmbox.usuarios WHERE username=$1', [username]
      );
      if (!exist.length) break;
      username = base + n++;
    }

    const hash = await bcrypt.hash(senha, 12);
    const { rows } = await query(
      `INSERT INTO pgmbox.usuarios
        (nome, email, username, senha_hash, perfil, nivel, senha_temporaria,
         cpf, matricula, telefone, cep, rua, numero, complemento, bairro, cidade, uf)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING ${CAMPOS_PUBLICOS}`,
      [nome, email.toLowerCase(), username, hash,
       perfil || 'analista', perfil === 'analista' ? (nivel || '1') : null,
       cpf || null, matricula || null, telefone || null,
       cep || null, rua || null, numero || null,
       complemento || null, bairro || null, cidade || null, uf || null]
    );

    res.status(201).json({ ok: true, usuario: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ ok: false, msg: 'E-mail ou CPF já cadastrado.' });
    }
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PUT /api/usuarios/:id ─────────────────────────────────────
router.put('/:id', autenticar, async (req, res) => {
  try {
    // Analista só edita a si mesmo; admin edita qualquer um
    if (req.user.perfil !== 'admin' && req.user.id !== req.params.id) {
      return res.status(403).json({ ok: false, msg: 'Sem permissão.' });
    }

    const {
      nome, email, perfil, nivel, novaSenha,
      cpf, matricula, telefone,
      cep, rua, numero, complemento, bairro, cidade, uf
    } = req.body;

    const fields = [];
    const vals   = [];
    let   idx    = 1;

    const add = (col, val) => { fields.push(`${col}=$${idx++}`); vals.push(val); };

    if (nome)      add('nome', nome);
    if (email)     add('email', email.toLowerCase());
    if (cpf)       add('cpf', cpf);
    if (matricula !== undefined) add('matricula', matricula);
    if (telefone !== undefined)  add('telefone', telefone);
    if (cep !== undefined)       add('cep', cep);
    if (rua !== undefined)       add('rua', rua);
    if (numero !== undefined)    add('numero', numero);
    if (complemento !== undefined) add('complemento', complemento);
    if (bairro !== undefined)    add('bairro', bairro);
    if (cidade !== undefined)    add('cidade', cidade);
    if (uf !== undefined)        add('uf', uf);

    // Admin pode mudar perfil/nível
    if (req.user.perfil === 'admin') {
      if (perfil) add('perfil', perfil);
      if (nivel !== undefined) add('nivel', nivel || null);
    }

    if (novaSenha) {
      if (novaSenha.length < 8) {
        return res.status(400).json({ ok: false, msg: 'Senha deve ter mínimo 8 caracteres.' });
      }
      const hash = await bcrypt.hash(novaSenha, 12);
      add('senha_hash', hash);
      add('senha_temporaria', false);
    }

    if (!fields.length) {
      return res.status(400).json({ ok: false, msg: 'Nenhum campo para atualizar.' });
    }

    vals.push(req.params.id);
    const { rows } = await query(
      `UPDATE pgmbox.usuarios SET ${fields.join(',')} WHERE id=$${idx} RETURNING ${CAMPOS_PUBLICOS}`,
      vals
    );

    if (!rows.length) return res.status(404).json({ ok: false, msg: 'Usuário não encontrado.' });
    res.json({ ok: true, usuario: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ ok: false, msg: 'E-mail ou CPF já em uso.' });
    }
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PATCH /api/usuarios/:id/status — ativar/desativar ────────
router.patch('/:id/status', autenticar, soAdmin, async (req, res) => {
  try {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ ok: false, msg: 'Não é possível alterar seu próprio status.' });
    }
    const { ativo } = req.body;
    await query('UPDATE pgmbox.usuarios SET ativo=$1 WHERE id=$2', [!!ativo, req.params.id]);
    res.json({ ok: true, msg: ativo ? 'Usuário ativado.' : 'Usuário desativado.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── DELETE /api/usuarios/:id ──────────────────────────────────
router.delete('/:id', autenticar, soAdmin, async (req, res) => {
  try {
    const adminCheck = await query(
      'SELECT username FROM pgmbox.usuarios WHERE id=$1', [req.params.id]
    );
    if (!adminCheck.rows.length) {
      return res.status(404).json({ ok: false, msg: 'Usuário não encontrado.' });
    }
    if (adminCheck.rows[0].username === 'everton.lobo' || req.params.id === req.user.id) {
      return res.status(400).json({ ok: false, msg: 'Não é possível excluir o admin principal.' });
    }
    await query('DELETE FROM pgmbox.usuarios WHERE id=$1', [req.params.id]);
    res.json({ ok: true, msg: 'Usuário excluído.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

module.exports = router;
