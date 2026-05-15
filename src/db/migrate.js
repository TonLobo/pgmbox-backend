// src/db/migrate.js — Cria todas as tabelas no PostgreSQL
require('dotenv').config();
const { pool } = require('./pool');

const SQL = `
-- Extensões
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Schema
CREATE SCHEMA IF NOT EXISTS pgmbox;
SET search_path TO pgmbox, public;

-- ENUMs
DO $$ BEGIN
  CREATE TYPE perfil_usuario    AS ENUM ('admin','analista','consultor');
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  CREATE TYPE nivel_analista     AS ENUM ('1','2','3');
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  CREATE TYPE prioridade_chamado AS ENUM ('baixa','media','alta','critica');
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  CREATE TYPE status_chamado     AS ENUM ('aberto','em_atendimento','aguardando_cliente','consultoria','resolvido','encerrado');
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  CREATE TYPE categoria_anexo    AS ENUM ('image','video','log','doc');
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  CREATE TYPE status_fila_email  AS ENUM ('pendente','convertido','descartado');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- Usuarios
CREATE TABLE IF NOT EXISTS pgmbox.usuarios (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nome             VARCHAR(150) NOT NULL,
  email            VARCHAR(150) NOT NULL UNIQUE,
  username         VARCHAR(100) NOT NULL UNIQUE,
  senha_hash       TEXT NOT NULL,
  senha_temporaria BOOLEAN NOT NULL DEFAULT TRUE,
  perfil           pgmbox.perfil_usuario NOT NULL DEFAULT 'analista',
  nivel            pgmbox.nivel_analista,
  cpf              VARCHAR(14) UNIQUE,
  matricula        VARCHAR(50),
  telefone         VARCHAR(20),
  cep              VARCHAR(10),
  rua              VARCHAR(300),
  numero           VARCHAR(20),
  complemento      VARCHAR(100),
  bairro           VARCHAR(150),
  cidade           VARCHAR(150),
  uf               CHAR(2),
  ativo            BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ck_nivel_analista CHECK (
    (perfil = 'analista' AND nivel IS NOT NULL)
    OR (perfil <> 'analista' AND nivel IS NULL)
  )
);

-- Sequência para número do chamado
CREATE SEQUENCE IF NOT EXISTS pgmbox.chamado_seq START 1;

-- Chamados
CREATE TABLE IF NOT EXISTS pgmbox.chamados (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  numero        VARCHAR(20) NOT NULL UNIQUE
                DEFAULT 'SCCD-' || LPAD(nextval('pgmbox.chamado_seq')::TEXT, 5, '0'),
  titulo        VARCHAR(300) NOT NULL,
  cliente       VARCHAR(200) NOT NULL,
  base          VARCHAR(100),
  modulo        VARCHAR(100),
  versao        VARCHAR(50),
  descricao     TEXT NOT NULL,
  prioridade    pgmbox.prioridade_chamado NOT NULL DEFAULT 'media',
  status        pgmbox.status_chamado     NOT NULL DEFAULT 'aberto',
  analista_id   UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL,
  aberto_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  prazo_sla     TIMESTAMPTZ NOT NULL,
  encerrado_em  TIMESTAMPTZ,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Histórico de chamados
CREATE TABLE IF NOT EXISTS pgmbox.chamado_historico (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chamado_id   UUID NOT NULL REFERENCES pgmbox.chamados(id) ON DELETE CASCADE,
  usuario_id   UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL,
  usuario_nome VARCHAR(150),
  acao         TEXT NOT NULL,
  status       pgmbox.status_chamado NOT NULL,
  criado_em    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Passos para reproduzir
CREATE TABLE IF NOT EXISTS pgmbox.chamado_passos (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chamado_id UUID NOT NULL REFERENCES pgmbox.chamados(id) ON DELETE CASCADE,
  ordem      SMALLINT NOT NULL,
  descricao  TEXT NOT NULL,
  criado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (chamado_id, ordem)
);

-- Anexos
CREATE TABLE IF NOT EXISTS pgmbox.chamado_anexos (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chamado_id    UUID NOT NULL REFERENCES pgmbox.chamados(id) ON DELETE CASCADE,
  nome          VARCHAR(300) NOT NULL,
  categoria     pgmbox.categoria_anexo NOT NULL DEFAULT 'doc',
  tipo_mime     VARCHAR(100),
  tamanho_bytes BIGINT,
  url_storage   TEXT,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Consultoria
CREATE TABLE IF NOT EXISTS pgmbox.consultoria (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chamado_id     UUID NOT NULL UNIQUE REFERENCES pgmbox.chamados(id) ON DELETE CASCADE,
  consultor_id   UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL,
  enviado_por_id UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL,
  observacoes    TEXT,
  enviado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolvido_em   TIMESTAMPTZ
);

-- Fila de e-mails (Backlog)
CREATE TABLE IF NOT EXISTS pgmbox.fila_emails (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  remetente           VARCHAR(300) NOT NULL,
  nome_remetente      VARCHAR(200),
  assunto             VARCHAR(500) NOT NULL,
  corpo               TEXT,
  prioridade_sugerida pgmbox.prioridade_chamado DEFAULT 'media',
  cliente_sugerido    VARCHAR(200),
  status              pgmbox.status_fila_email NOT NULL DEFAULT 'pendente',
  chamado_id          UUID REFERENCES pgmbox.chamados(id) ON DELETE SET NULL,
  analista_id         UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL,
  chegada_em          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processado_em       TIMESTAMPTZ,
  processado_por_id   UUID REFERENCES pgmbox.usuarios(id) ON DELETE SET NULL
);

-- Notificações
CREATE TABLE IF NOT EXISTS pgmbox.notificacoes (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  usuario_id UUID NOT NULL REFERENCES pgmbox.usuarios(id) ON DELETE CASCADE,
  chamado_id UUID REFERENCES pgmbox.chamados(id) ON DELETE CASCADE,
  mensagem   TEXT NOT NULL,
  lida       BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- SLA config
CREATE TABLE IF NOT EXISTS pgmbox.configuracoes_sla (
  id            SERIAL PRIMARY KEY,
  prioridade    pgmbox.prioridade_chamado NOT NULL UNIQUE,
  prazo_horas   INTEGER NOT NULL CHECK (prazo_horas > 0),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO pgmbox.configuracoes_sla (prioridade, prazo_horas)
VALUES ('baixa',72),('media',24),('alta',8),('critica',2)
ON CONFLICT (prioridade) DO NOTHING;

-- Log de e-mails
CREATE TABLE IF NOT EXISTS pgmbox.log_emails (
  id        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  para      VARCHAR(300) NOT NULL,
  assunto   VARCHAR(500) NOT NULL,
  status    VARCHAR(50) NOT NULL,
  detalhe   TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_chamados_analista   ON pgmbox.chamados(analista_id);
CREATE INDEX IF NOT EXISTS idx_chamados_status     ON pgmbox.chamados(status);
CREATE INDEX IF NOT EXISTS idx_chamados_prioridade ON pgmbox.chamados(prioridade);
CREATE INDEX IF NOT EXISTS idx_chamados_aberto_em  ON pgmbox.chamados(aberto_em DESC);
CREATE INDEX IF NOT EXISTS idx_historico_chamado   ON pgmbox.chamado_historico(chamado_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_notif_usuario       ON pgmbox.notificacoes(usuario_id, lida) WHERE lida = FALSE;
CREATE INDEX IF NOT EXISTS idx_fila_status         ON pgmbox.fila_emails(status, chegada_em DESC);
CREATE INDEX IF NOT EXISTS idx_usuarios_email      ON pgmbox.usuarios(email) WHERE ativo = TRUE;
CREATE INDEX IF NOT EXISTS idx_usuarios_username   ON pgmbox.usuarios(username);

-- Trigger: atualizado_em automático
CREATE OR REPLACE FUNCTION pgmbox.fn_set_atualizado_em()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.atualizado_em = NOW(); RETURN NEW; END; $$;

DROP TRIGGER IF EXISTS trg_chamados_atualizado_em ON pgmbox.chamados;
CREATE TRIGGER trg_chamados_atualizado_em
  BEFORE UPDATE ON pgmbox.chamados
  FOR EACH ROW EXECUTE FUNCTION pgmbox.fn_set_atualizado_em();

DROP TRIGGER IF EXISTS trg_usuarios_atualizado_em ON pgmbox.usuarios;
CREATE TRIGGER trg_usuarios_atualizado_em
  BEFORE UPDATE ON pgmbox.usuarios
  FOR EACH ROW EXECUTE FUNCTION pgmbox.fn_set_atualizado_em();
`;

async function migrate() {
  console.log('[migrate] Iniciando criação das tabelas...');
  try {
    await pool.query(SQL);
    console.log('[migrate] ✓ Todas as tabelas criadas com sucesso!');
  } catch (err) {
    console.error('[migrate] ✗ Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

migrate();
