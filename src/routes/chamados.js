// src/routes/chamados.js — CRUD de chamados
const express = require('express');
const router  = express.Router();
const { query, transaction } = require('../db/pool');
const { autenticar } = require('../middleware/auth');
const { notificarAnalista } = require('../services/email');

// Filtro de acesso por perfil
function filtroAcesso(user) {
  if (user.perfil === 'admin') return '';
  if (user.perfil === 'analista') return `AND (c.analista_id = '${user.id}')`;
  if (user.perfil === 'consultor') return `AND co.consultor_id = '${user.id}'`;
  return 'AND 1=0';
}

// ── GET /api/chamados ─────────────────────────────────────────
router.get('/', autenticar, async (req, res) => {
  try {
    const { status, prioridade, busca, de, ate, analista_id, limite = 100, offset = 0 } = req.query;
    const params = [];
    let idx = 1;
    const conds = [`1=1 ${filtroAcesso(req.user)}`];

    if (status)      { conds.push(`c.status = $${idx++}`);      params.push(status); }
    if (prioridade)  { conds.push(`c.prioridade = $${idx++}`);  params.push(prioridade); }
    if (analista_id) { conds.push(`c.analista_id = $${idx++}`); params.push(analista_id); }
    if (de)  { conds.push(`c.aberto_em >= $${idx++}`); params.push(de); }
    if (ate) { conds.push(`c.aberto_em <= $${idx++}`); params.push(ate + 'T23:59:59Z'); }
    if (busca) {
      conds.push(`(c.numero ILIKE $${idx} OR c.titulo ILIKE $${idx} OR c.cliente ILIKE $${idx})`);
      params.push(`%${busca}%`); idx++;
    }

    params.push(parseInt(limite), parseInt(offset));

    const { rows } = await query(`
      SELECT c.*,
        u.nome  AS analista_nome, u.perfil AS analista_perfil,
        co.consultor_id, uc.nome AS consultor_nome,
        CASE WHEN c.status NOT IN ('encerrado','resolvido') AND c.prazo_sla < NOW()
             THEN TRUE ELSE FALSE END AS sla_vencido,
        CASE WHEN c.encerrado_em IS NOT NULL AND c.encerrado_em <= c.prazo_sla
             THEN TRUE
             WHEN c.encerrado_em IS NOT NULL THEN FALSE
             ELSE NULL END AS sla_cumprido,
        CASE WHEN c.encerrado_em IS NOT NULL AND c.encerrado_em > c.prazo_sla
             THEN EXTRACT(EPOCH FROM (c.encerrado_em - c.prazo_sla))/3600
             ELSE NULL END AS atraso_horas,
        CASE WHEN c.encerrado_em IS NOT NULL
             THEN EXTRACT(EPOCH FROM (c.encerrado_em - c.aberto_em))/3600
             ELSE NULL END AS tempo_atendimento_horas,
        CASE WHEN c.status NOT IN ('encerrado','resolvido')
             THEN EXTRACT(EPOCH FROM (c.prazo_sla - NOW()))/3600
             ELSE NULL END AS horas_restantes_sla
      FROM pgmbox.chamados c
      LEFT JOIN pgmbox.usuarios   u  ON u.id  = c.analista_id
      LEFT JOIN pgmbox.consultoria co ON co.chamado_id = c.id
      LEFT JOIN pgmbox.usuarios   uc ON uc.id = co.consultor_id
      WHERE ${conds.join(' AND ')}
      ORDER BY c.aberto_em DESC
      LIMIT $${idx++} OFFSET $${idx}
    `, params);

    res.json({ ok: true, chamados: rows, total: rows.length });
  } catch (err) {
    console.error('[chamados/GET]', err.message);
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/chamados/:id ─────────────────────────────────────
router.get('/:id', autenticar, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT c.*,
        u.nome AS analista_nome,
        (SELECT json_agg(h ORDER BY h.criado_em ASC) FROM pgmbox.chamado_historico h WHERE h.chamado_id=c.id) AS historico,
        (SELECT json_agg(p ORDER BY p.ordem ASC) FROM pgmbox.chamado_passos p WHERE p.chamado_id=c.id) AS passos,
        (SELECT json_agg(a ORDER BY a.criado_em ASC) FROM pgmbox.chamado_anexos a WHERE a.chamado_id=c.id) AS anexos,
        (SELECT row_to_json(co) FROM pgmbox.consultoria co WHERE co.chamado_id=c.id) AS consultoria
      FROM pgmbox.chamados c
      LEFT JOIN pgmbox.usuarios u ON u.id = c.analista_id
      WHERE c.id = $1
    `, [req.params.id]);

    if (!rows.length) return res.status(404).json({ ok: false, msg: 'Chamado não encontrado.' });
    res.json({ ok: true, chamado: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/chamados ────────────────────────────────────────
router.post('/', autenticar, async (req, res) => {
  try {
    const { titulo, cliente, base, modulo, versao, descricao, prioridade, analista_id } = req.body;
    if (!titulo || !cliente || !descricao || !prioridade) {
      return res.status(400).json({ ok: false, msg: 'Campos obrigatórios: titulo, cliente, descricao, prioridade.' });
    }

    // Busca prazo SLA
    const { rows: slaRows } = await query(
      'SELECT prazo_horas FROM pgmbox.configuracoes_sla WHERE prioridade=$1', [prioridade]
    );
    const horas = slaRows[0]?.prazo_horas || 24;
    const prazoSla = new Date(Date.now() + horas * 3600000);

    const analId = analista_id || req.user.id;

    const chamado = await transaction(async (client) => {
      const { rows } = await client.query(`
        INSERT INTO pgmbox.chamados
          (titulo, cliente, base, modulo, versao, descricao, prioridade, analista_id, prazo_sla)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        RETURNING *
      `, [titulo, cliente, base||null, modulo||null, versao||null, descricao, prioridade, analId, prazoSla]);

      const c = rows[0];

      await client.query(`
        INSERT INTO pgmbox.chamado_historico (chamado_id, usuario_id, usuario_nome, acao, status)
        VALUES ($1,$2,$3,'Chamado aberto','aberto')
      `, [c.id, req.user.id, req.user.nome]);

      await client.query(`
        INSERT INTO pgmbox.notificacoes (usuario_id, chamado_id, mensagem)
        VALUES ($1,$2,$3)
      `, [analId, c.id, `Novo chamado ${c.numero} atribuído a você: ${titulo}`]);

      return c;
    });

    // Notifica analista por e-mail (não bloqueia a resposta)
    notificarAnalista(analId, chamado).catch(console.error);

    res.status(201).json({ ok: true, chamado });
  } catch (err) {
    console.error('[chamados/POST]', err.message);
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── PATCH /api/chamados/:id/status ───────────────────────────
router.patch('/:id/status', autenticar, async (req, res) => {
  try {
    const { status, obs } = req.body;
    const statusValidos = ['aberto','em_atendimento','aguardando_cliente','consultoria','resolvido','encerrado'];
    if (!statusValidos.includes(status)) {
      return res.status(400).json({ ok: false, msg: 'Status inválido.' });
    }

    const encerradoEm = ['encerrado','resolvido'].includes(status) ? new Date() : null;
    const labels = {
      aberto:'Chamado aberto', em_atendimento:'Atendimento iniciado',
      aguardando_cliente:'Aguardando retorno do cliente',
      consultoria:'Enviado para consultoria',
      resolvido:'Marcado como resolvido', encerrado:'Chamado encerrado'
    };

    await transaction(async (client) => {
      await client.query(
        `UPDATE pgmbox.chamados SET status=$1, encerrado_em=$2 WHERE id=$3`,
        [status, encerradoEm, req.params.id]
      );
      const acao = obs ? `${labels[status]}: ${obs}` : labels[status];
      await client.query(`
        INSERT INTO pgmbox.chamado_historico (chamado_id, usuario_id, usuario_nome, acao, status)
        VALUES ($1,$2,$3,$4,$5)
      `, [req.params.id, req.user.id, req.user.nome, acao, status]);

      // Notifica analista
      const { rows } = await client.query(
        'SELECT analista_id FROM pgmbox.chamados WHERE id=$1', [req.params.id]
      );
      if (rows[0]?.analista_id) {
        await client.query(`
          INSERT INTO pgmbox.notificacoes (usuario_id, chamado_id, mensagem)
          VALUES ($1,$2,$3)
        `, [rows[0].analista_id, req.params.id,
            `Status do chamado alterado para: ${status.replace('_',' ')}`]);
      }
    });

    res.json({ ok: true, msg: 'Status atualizado.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/chamados/:id/passos ─────────────────────────────
router.post('/:id/passos', autenticar, async (req, res) => {
  try {
    const { descricao } = req.body;
    const { rows: ultimo } = await query(
      'SELECT COALESCE(MAX(ordem),0)+1 AS prox FROM pgmbox.chamado_passos WHERE chamado_id=$1',
      [req.params.id]
    );
    const { rows } = await query(
      'INSERT INTO pgmbox.chamado_passos (chamado_id, ordem, descricao) VALUES ($1,$2,$3) RETURNING *',
      [req.params.id, ultimo[0].prox, descricao]
    );
    res.status(201).json({ ok: true, passo: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/chamados/:id/observacao ─────────────────────────
router.post('/:id/observacao', autenticar, async (req, res) => {
  try {
    const { texto } = req.body;
    if (!texto?.trim()) return res.status(400).json({ ok: false, msg: 'Texto obrigatório.' });
    const { rows: c } = await query('SELECT status FROM pgmbox.chamados WHERE id=$1',[req.params.id]);
    await query(`
      INSERT INTO pgmbox.chamado_historico (chamado_id, usuario_id, usuario_nome, acao, status)
      VALUES ($1,$2,$3,$4,$5)
    `, [req.params.id, req.user.id, req.user.nome, `Observação: ${texto}`, c[0]?.status||'aberto']);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── POST /api/chamados/:id/consultoria ───────────────────────
router.post('/:id/consultoria', autenticar, async (req, res) => {
  try {
    const { obs, consultor_id } = req.body;
    const { rows: c } = await query(
      'SELECT * FROM pgmbox.chamados WHERE id=$1', [req.params.id]
    );
    if (!c.length) return res.status(404).json({ ok: false, msg: 'Chamado não encontrado.' });

    // Verifica requisitos mínimos
    const { rows: passos } = await query('SELECT id FROM pgmbox.chamado_passos WHERE chamado_id=$1',[req.params.id]);
    const { rows: anexos } = await query('SELECT id,categoria FROM pgmbox.chamado_anexos WHERE chamado_id=$1',[req.params.id]);
    const erros = [];
    if (!c[0].descricao || c[0].descricao.length < 20) erros.push('Descrição incompleta (mín. 20 chars).');
    if (!passos.length) erros.push('Passo a passo não informado.');
    if (!anexos.length) erros.push('Nenhuma evidência anexada.');
    if (!anexos.some(a => ['image','video'].includes(a.categoria))) erros.push('Evidência visual não anexada.');
    if (erros.length) return res.status(422).json({ ok: false, erros });

    await transaction(async (client) => {
      await client.query(`
        INSERT INTO pgmbox.consultoria (chamado_id, consultor_id, enviado_por_id, observacoes)
        VALUES ($1,$2,$3,$4) ON CONFLICT (chamado_id) DO UPDATE SET observacoes=$4
      `, [req.params.id, consultor_id||null, req.user.id, obs||null]);
      await client.query(
        'UPDATE pgmbox.chamados SET status=\'consultoria\' WHERE id=$1', [req.params.id]
      );
      await client.query(`
        INSERT INTO pgmbox.chamado_historico (chamado_id, usuario_id, usuario_nome, acao, status)
        VALUES ($1,$2,$3,'Chamado enviado para consultoria','consultoria')
      `, [req.params.id, req.user.id, req.user.nome]);
    });

    res.json({ ok: true, msg: 'Chamado enviado para consultoria.' });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// ── GET /api/chamados/dashboard/totais ───────────────────────
router.get('/dashboard/totais', autenticar, async (req, res) => {
  try {
    const analId = req.user.perfil !== 'admin' ? req.user.id : null;
    const cond = analId ? `AND analista_id = '${analId}'` : '';
    const { rows } = await query(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status='aberto') AS abertos,
        COUNT(*) FILTER (WHERE status='em_atendimento') AS em_atendimento,
        COUNT(*) FILTER (WHERE status='consultoria') AS consultoria,
        COUNT(*) FILTER (WHERE status NOT IN ('encerrado','resolvido') AND prazo_sla < NOW()) AS sla_vencido,
        COUNT(*) FILTER (WHERE status NOT IN ('encerrado','resolvido')
          AND prazo_sla BETWEEN NOW() AND NOW() + INTERVAL '2 hours') AS sla_vencendo
      FROM pgmbox.chamados WHERE 1=1 ${cond}
    `);
    res.json({ ok: true, totais: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

module.exports = router;
