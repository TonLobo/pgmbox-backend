// src/services/email.js — Envio de e-mails via Nodemailer
const nodemailer = require('nodemailer');
const { query }  = require('../db/pool');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host:   process.env.SMTP_HOST   || 'smtp.gmail.com',
    port:   parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
    },
  });
  return transporter;
}

async function enviarEmail({ para, nome, assunto, mensagem }) {
  const t = getTransporter();
  const fromName  = process.env.SMTP_FROM_NAME  || 'PGMBox Suporte';
  const fromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER;

  try {
    await t.sendMail({
      from:    `"${fromName}" <${fromEmail}>`,
      to:      `"${nome || para}" <${para}>`,
      subject: assunto,
      text:    mensagem,
      html:    `<pre style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">${mensagem}</pre>`,
    });

    await query(
      `INSERT INTO pgmbox.log_emails (para, assunto, status) VALUES ($1,$2,'enviado')`,
      [para, assunto]
    ).catch(() => {});

    return { ok: true };
  } catch (err) {
    console.error('[email] Erro ao enviar:', err.message);
    await query(
      `INSERT INTO pgmbox.log_emails (para, assunto, status, detalhe) VALUES ($1,$2,'erro',$3)`,
      [para, assunto, err.message]
    ).catch(() => {});
    return { ok: false, msg: err.message };
  }
}

async function notificarAnalista(analistaId, chamado) {
  if (!analistaId) return;
  try {
    const { rows } = await query(
      'SELECT email, nome FROM pgmbox.usuarios WHERE id=$1 AND ativo=TRUE', [analistaId]
    );
    if (!rows.length) return;
    const { email, nome } = rows[0];
    await enviarEmail({
      para: email, nome,
      assunto: `[PGMBox] Novo chamado ${chamado.numero} — ${chamado.prioridade.toUpperCase()}`,
      mensagem: `Olá ${nome},\n\nUm novo chamado foi atribuído a você.\n\nNúmero: ${chamado.numero}\nCliente: ${chamado.cliente}\nPrioridade: ${chamado.prioridade.toUpperCase()}\nPrazo SLA: ${new Date(chamado.prazo_sla).toLocaleString('pt-BR')}\n\nPGMBox Suporte`
    });
  } catch (err) {
    console.error('[email/notificarAnalista]', err.message);
  }
}

// ── POST /api/email/teste ─────────────────────────────────────
async function testarConexao(para, nome) {
  return enviarEmail({
    para, nome,
    assunto: '[PGMBox] Teste de configuração de e-mail',
    mensagem: `Olá ${nome},\n\nEste é um e-mail de teste do PGMBox Suporte.\nSe você recebeu esta mensagem, a configuração está funcionando corretamente!\n\nPGMBox Suporte`
  });
}

module.exports = { enviarEmail, notificarAnalista, testarConexao };
