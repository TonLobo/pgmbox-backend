// src/routes/misc.js — Anexos, notificações, SLA, fila de e-mails
const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const router  = express.Router();
const { query } = require('../db/pool');
const { autenticar, soAdmin } = require('../middleware/auth');

// ── Configuração de upload ────────────────────────────────────
const uploadDir = process.env.UPLOAD_DIR || './uploads';
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${safe}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE_MB || '50') * 1024 * 1024 },
});

// Detecta categoria pelo MIME
function detectarCategoria(mimetype, nome) {
  if (mimetype.startsWith('image/'))  return 'image';
  if (mimetype.startsWith('video/'))  return 'video';
  if (nome.toLowerCase().includes('log')) return 'log';
  return 'doc';
}

// ── POST /api/chamados/:id/anexos ─────────────────────────────
router.post('/chamados/:id/anexos', autenticar, upload.array('arquivos', 10), async (req, res) => {
  try {
    if (!req.files?.length) return res.status(400).json({ ok: false, msg: 'Nenhum arquivo enviado.' });

    const inseridos = [];
    for (const file of req.files) {
      const cat = detectarCategoria(file.mimetype, file.originalname);
      const url = `/uploads/${file.filename}`;
      const { rows } = await query(`
        INSERT INTO pgmbox.chamado_anexos (chamado_id, nome, categoria, tipo_mime, tamanho_bytes, url_storage)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
      `, [req.params.id, file.originalname, cat, file.mimetype, file.size, url]);
      inseridos.push(rows[0]);
    }
    res.status(201).json({ ok: true, anexos: inseridos });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /uploads/:filename — serve arquivos ───────────────────
router.get('/uploads/:filename', autenticar, (req, res) => {
  const filepath = path.join(uploadDir, req.params.filename);
  if (!fs.existsSync(filepath)) return res.status(404).json({ ok: false, msg: 'Arquivo não encontrado.' });
  res.sendFile(path.resolve(filepath));
});

// ── GET /api/notificacoes ─────────────────────────────────────
router.get('/notificacoes', autenticar, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM pgmbox.notificacoes WHERE usuario_id=$1 ORDER BY criado_em DESC LIMIT 50`,
      [req.user.id]
    );
    res.json({ ok: true, notificacoes: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PATCH /api/notificacoes/:id/lida ─────────────────────────
router.patch('/notificacoes/:id/lida', autenticar, async (req, res) => {
  try {
    await query('UPDATE pgmbox.notificacoes SET lida=TRUE WHERE id=$1 AND usuario_id=$2',
      [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PATCH /api/notificacoes/marcar-todas-lidas ───────────────
router.patch('/notificacoes/marcar-todas-lidas', autenticar, async (req, res) => {
  try {
    await query('UPDATE pgmbox.notificacoes SET lida=TRUE WHERE usuario_id=$1', [req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/config/sla ───────────────────────────────────────
router.get('/config/sla', autenticar, async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM pgmbox.configuracoes_sla ORDER BY prazo_horas');
    res.json({ ok: true, sla: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PUT /api/config/sla ───────────────────────────────────────
router.put('/config/sla', autenticar, soAdmin, async (req, res) => {
  try {
    const { baixa, media, alta, critica } = req.body;
    for (const [p, h] of [['baixa',baixa],['media',media],['alta',alta],['critica',critica]]) {
      if (h) await query(
        'UPDATE pgmbox.configuracoes_sla SET prazo_horas=$1, atualizado_em=NOW() WHERE prioridade=$2',
        [parseInt(h), p]
      );
    }
    res.json({ ok: true, msg: 'SLA atualizado.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/fila ─────────────────────────────────────────────
router.get('/fila', autenticar, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT fe.*,
        c.numero AS chamado_numero,
        u.nome   AS analista_nome,
        EXTRACT(EPOCH FROM (NOW() - fe.chegada_em))/3600 AS horas_na_fila
      FROM pgmbox.fila_emails fe
      LEFT JOIN pgmbox.chamados c ON c.id = fe.chamado_id
      LEFT JOIN pgmbox.usuarios u ON u.id = fe.analista_id
      ORDER BY fe.chegada_em ASC
    `);
    res.json({ ok: true, fila: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/fila — recebe e-mail inbound (webhook) ─────────
router.post('/fila', async (req, res) => {
  try {
    const { remetente, nome_remetente, assunto, corpo } = req.body;
    if (!remetente || !assunto) {
      return res.status(400).json({ ok: false, msg: 'remetente e assunto são obrigatórios.' });
    }
    const prio = /urgent|crítico|critico|urgente/i.test(assunto) ? 'alta' : 'media';
    const { rows } = await query(`
      INSERT INTO pgmbox.fila_emails (remetente, nome_remetente, assunto, corpo, prioridade_sugerida)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [remetente, nome_remetente||remetente, assunto, corpo||'', prio]);
    res.status(201).json({ ok: true, item: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/fila/:id/converter — converte em chamado ───────
router.post('/fila/:id/converter', autenticar, async (req, res) => {
  try {
    const { titulo, cliente, prioridade, analista_id } = req.body;
    const { rows: fila } = await query('SELECT * FROM pgmbox.fila_emails WHERE id=$1',[req.params.id]);
    if (!fila.length) return res.status(404).json({ ok: false, msg: 'Item não encontrado.' });

    const fi = fila[0];
    const { rows: slaRows } = await query('SELECT prazo_horas FROM pgmbox.configuracoes_sla WHERE prioridade=$1',[prioridade]);
    const horas = slaRows[0]?.prazo_horas || 24;
    const prazoSla = new Date(Date.now() + horas * 3600000);
    const analId = analista_id || req.user.id;

    const { rows: ch } = await query(`
      INSERT INTO pgmbox.chamados
        (titulo, cliente, base, descricao, prioridade, analista_id, prazo_sla)
      VALUES ($1,$2,'E-mail',$3,$4,$5,$6) RETURNING *
    `, [titulo, cliente,
        `Chamado aberto via e-mail.\n\nRemetente: ${fi.nome_remetente} <${fi.remetente}>\n\n---\n${fi.corpo}`,
        prioridade, analId, prazoSla]);

    await query(`
      UPDATE pgmbox.fila_emails
      SET status='convertido', chamado_id=$1, analista_id=$2, processado_em=NOW(), processado_por_id=$3
      WHERE id=$4
    `, [ch[0].id, analId, req.user.id, req.params.id]);

    await query(`
      INSERT INTO pgmbox.chamado_historico (chamado_id, usuario_id, usuario_nome, acao, status)
      VALUES ($1,$2,$3,'Chamado criado a partir do backlog de e-mails','aberto')
    `, [ch[0].id, req.user.id, req.user.nome]);

    await query(`
      INSERT INTO pgmbox.notificacoes (usuario_id, chamado_id, mensagem)
      VALUES ($1,$2,$3)
    `, [analId, ch[0].id, `Novo chamado ${ch[0].numero} via e-mail de ${fi.nome_remetente}`]);

    res.json({ ok: true, chamado: ch[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/relatorio/sla ────────────────────────────────────
router.get('/relatorio/sla', autenticar, async (req, res) => {
  try {
    const { de, ate, analista_id } = req.query;
    const params = [];
    let idx = 1;
    const conds = ['1=1'];
    if (de)          { conds.push(`c.aberto_em >= $${idx++}`); params.push(de); }
    if (ate)         { conds.push(`c.aberto_em <= $${idx++}`); params.push(ate+'T23:59:59Z'); }
    if (analista_id) { conds.push(`c.analista_id = $${idx++}`); params.push(analista_id); }

    const { rows } = await query(`
      SELECT
        u.id AS analista_id, u.nome AS analista_nome, u.perfil, u.nivel,
        COUNT(c.id) AS total,
        COUNT(c.id) FILTER (WHERE c.status NOT IN ('encerrado','resolvido')) AS em_aberto,
        COUNT(c.id) FILTER (WHERE c.status IN ('encerrado','resolvido')) AS encerrados,
        COUNT(c.id) FILTER (WHERE c.encerrado_em IS NOT NULL AND c.encerrado_em <= c.prazo_sla) AS dentro_prazo,
        COUNT(c.id) FILTER (WHERE c.encerrado_em IS NOT NULL AND c.encerrado_em > c.prazo_sla) AS fora_prazo,
        ROUND(100.0 * COUNT(c.id) FILTER (WHERE c.encerrado_em IS NOT NULL AND c.encerrado_em <= c.prazo_sla)
          / NULLIF(COUNT(c.id) FILTER (WHERE c.encerrado_em IS NOT NULL),0), 1) AS taxa_sla_pct,
        ROUND(AVG(EXTRACT(EPOCH FROM (c.encerrado_em - c.aberto_em))/3600) FILTER (WHERE c.encerrado_em IS NOT NULL), 1) AS tempo_medio_horas
      FROM pgmbox.usuarios u
      LEFT JOIN pgmbox.chamados c ON c.analista_id = u.id AND ${conds.join(' AND ')}
      WHERE u.perfil IN ('analista','admin')
      GROUP BY u.id, u.nome, u.perfil, u.nivel
      HAVING COUNT(c.id) > 0
      ORDER BY taxa_sla_pct DESC NULLS LAST
    `, params);

    res.json({ ok: true, ranking: rows });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

module.exports = router;
