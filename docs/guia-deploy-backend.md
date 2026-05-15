# Guia de Deploy do Backend — Railway e Render

> O backend Node.js do PGMBox conecta o frontend (GitHub Pages) ao PostgreSQL.
> Este guia mostra como subir gratuitamente no **Railway** ou **Render**.

---

## Comparação rápida

| | Railway | Render |
|---|---|---|
| **Plano gratuito** | $5 de crédito/mês | 750h/mês gratuitas |
| **PostgreSQL** | Incluído grátis | Incluído grátis (90 dias) |
| **Sleep no free tier** | Não | Sim (spin após 15min) |
| **Deploy automático** | Git push | Git push |
| **Facilidade** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ |
| **Recomendação** | ✅ Melhor opção | Boa alternativa |

---

## Opção 1 — Railway (recomendado)

### Passo 1 — Criar conta

1. Acesse [railway.app](https://railway.app) e clique em **Login**
2. Escolha **Login with GitHub** (usa a mesma conta do frontend)
3. Autorize o Railway

---

### Passo 2 — Criar repositório do backend no GitHub

No seu computador, dentro da pasta `pgmbox-backend`:

```bash
cd C:\Projetos\pgmbox-backend

git init
git remote add origin https://github.com/SEU_USUARIO/pgmbox-backend.git
git add .
git commit -m "PGMBox Backend - deploy inicial"
git branch -M main
git push -u origin main
```

> **Crie o repositório** em github.com antes: New → `pgmbox-backend` → **Public** → Create.

---

### Passo 3 — Criar projeto no Railway

1. No Railway, clique em **New Project**
2. Selecione **Deploy from GitHub repo**
3. Encontre `pgmbox-backend` e clique em **Deploy Now**
4. O Railway detecta automaticamente que é Node.js

---

### Passo 4 — Adicionar PostgreSQL

1. No projeto Railway, clique em **+ New**
2. Selecione **Database → Add PostgreSQL**
3. Aguarde alguns segundos — o banco é criado

---

### Passo 5 — Configurar variáveis de ambiente

No Railway, clique no serviço `pgmbox-backend` → aba **Variables**:

Clique em **Add Variable** para cada uma:

```
NODE_ENV          = production
JWT_SECRET        = (gere abaixo)
FRONTEND_URL      = https://SEU_USUARIO.github.io
SMTP_HOST         = smtp.gmail.com
SMTP_PORT         = 587
SMTP_SECURE       = false
SMTP_USER         = seuemail@gmail.com
SMTP_PASS         = sua_app_password_gmail
SMTP_FROM_NAME    = PGMBox Suporte
SMTP_FROM_EMAIL   = seuemail@gmail.com
MAX_FILE_SIZE_MB  = 50
```

**Para `DATABASE_URL`:** o Railway injeta automaticamente quando você adiciona o PostgreSQL. Vá em **Variables** e verifique se `DATABASE_URL` já aparece (ela vem do serviço PostgreSQL via Reference Variable).

**Para `JWT_SECRET`:** gere uma chave segura com:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```
Cole o resultado no campo `JWT_SECRET`.

---

### Passo 6 — Criar tabelas (migração)

Após o deploy inicial concluir:

1. No Railway, clique no serviço `pgmbox-backend`
2. Aba **Settings** → **Deploy** → **Start Command**
3. Troque temporariamente para: `node src/db/migrate.js && node src/db/seed.js`
4. Clique em **Deploy** e aguarde os logs mostrarem:
   ```
   [migrate] ✓ Todas as tabelas criadas com sucesso!
   [seed] ✓ Admin criado: everton.lobo / Admin@2025
   ```
5. Volte o Start Command para: `node src/server.js`
6. Deploy novamente

---

### Passo 7 — Verificar funcionamento

O Railway mostra a URL pública do serviço (ex: `https://pgmbox-backend-production.up.railway.app`).

Acesse no browser:
```
https://SUA_URL.up.railway.app/health
```

Resposta esperada:
```json
{ "ok": true, "status": "online", "db": "connected" }
```

✅ **Backend no ar!**

---

## Opção 2 — Render

### Passo 1 — Criar conta

1. Acesse [render.com](https://render.com) e clique em **Get Started**
2. Escolha **Sign in with GitHub**

---

### Passo 2 — Criar banco PostgreSQL

1. No dashboard Render, clique em **New → PostgreSQL**
2. Preencha:
   - **Name:** `pgmbox-db`
   - **Region:** São Paulo (South America)
   - **Plan:** Free
3. Clique em **Create Database**
4. Copie a **Internal Database URL** (usará no serviço web)

---

### Passo 3 — Criar serviço web

1. Clique em **New → Web Service**
2. Conecte o repositório `pgmbox-backend`
3. Preencha:
   - **Name:** `pgmbox-backend`
   - **Region:** South America (São Paulo)
   - **Build Command:** `npm install`
   - **Start Command:** `node src/server.js`
   - **Plan:** Free

---

### Passo 4 — Configurar variáveis no Render

Na aba **Environment**, adicione as mesmas variáveis do Railway (Passo 5 acima), mais:

```
DATABASE_URL = (cole a Internal Database URL do passo 2)
```

---

### Passo 5 — Criar tabelas via Shell

No Render, após o deploy:

1. Clique na aba **Shell**
2. Execute:
```bash
node src/db/migrate.js
node src/db/seed.js
```

---

### Passo 6 — Verificar

Acesse:
```
https://pgmbox-backend.onrender.com/health
```

> ⚠️ **Aviso Render Free:** o serviço "dorme" após 15 minutos sem uso e demora ~30s para "acordar" no primeiro acesso. Para evitar, use um serviço de ping como [cron-job.org](https://cron-job.org) para acessar `/health` a cada 10 minutos.

---

## Passo 8 — Conectar o Frontend ao Backend

Agora você precisa atualizar o `index.html` do PGMBox para usar a API em vez do localStorage.

Adicione no início do `<script>` principal do `index.html`:

```javascript
// ── Configuração da API ──────────────────────────────────────
const API_URL = 'https://SUA_URL.up.railway.app'; // ou Render URL
const API_KEY = () => sessionStorage.getItem('pgmbox_token');

async function api(method, path, body = null) {
  const headers = { 'Content-Type': 'application/json' };
  const token = API_KEY();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    sessionStorage.removeItem('pgmbox_token');
    Router.go('login');
    return { ok: false, msg: 'Sessão expirada.' };
  }

  return res.json();
}

// Exemplos de uso:
// const r = await api('POST', '/api/auth/login', { login: 'everton.lobo', senha: 'Admin@2025' });
// const r = await api('GET', '/api/chamados');
// const r = await api('POST', '/api/chamados', { titulo, cliente, prioridade, descricao });
```

---

## Passo 9 — Atualizar deploy do backend (versões futuras)

Sempre que alterar o código do backend:

```bash
git add .
git commit -m "Descrição da alteração"
git push
```

O Railway/Render detecta o push e faz o deploy automaticamente em ~1 minuto.

---

## Resumo dos endpoints disponíveis

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| POST | `/api/auth/login` | Login (retorna JWT) |
| GET | `/api/auth/me` | Dados do usuário logado |
| POST | `/api/auth/trocar-senha` | Troca senha |
| POST | `/api/auth/esqueci-senha` | Envia senha temporária |
| GET | `/api/usuarios` | Lista usuários (admin) |
| POST | `/api/usuarios` | Cria usuário (admin) |
| PUT | `/api/usuarios/:id` | Atualiza usuário |
| DELETE | `/api/usuarios/:id` | Exclui usuário (admin) |
| GET | `/api/chamados` | Lista chamados |
| POST | `/api/chamados` | Abre chamado |
| GET | `/api/chamados/:id` | Detalhe do chamado |
| PATCH | `/api/chamados/:id/status` | Muda status |
| POST | `/api/chamados/:id/passos` | Adiciona passo |
| POST | `/api/chamados/:id/anexos` | Upload de arquivo |
| POST | `/api/chamados/:id/consultoria` | Envia para consultoria |
| GET | `/api/chamados/dashboard/totais` | Totais do dashboard |
| GET | `/api/fila` | Lista backlog de e-mails |
| POST | `/api/fila` | Recebe e-mail inbound |
| POST | `/api/fila/:id/converter` | Converte e-mail em chamado |
| GET | `/api/notificacoes` | Notificações do usuário |
| GET | `/api/config/sla` | Config SLA |
| PUT | `/api/config/sla` | Atualiza SLA (admin) |
| GET | `/api/relatorio/sla` | Relatório SLA |
| POST | `/api/email/teste` | Testa envio de e-mail |
| GET | `/health` | Health check |

---

## Solução de problemas comuns

### ❌ `Cannot connect to database`
- Verifique se `DATABASE_URL` está preenchida corretamente
- No Railway, confira se o PostgreSQL está no mesmo projeto

### ❌ `JWT_SECRET is not defined`
- A variável `JWT_SECRET` não foi configurada no Railway/Render
- Gere e adicione conforme o Passo 5

### ❌ CORS error no browser
- Verifique se `FRONTEND_URL` bate exatamente com o domínio do frontend (sem `/` no final)
- Ex: `https://tonlobo.github.io` ✓ — `https://tonlobo.github.io/` ✗

### ❌ E-mail não enviado
- Para Gmail, use uma **App Password**: Google → Conta → Segurança → Senhas de app
- Não use a senha normal do Gmail no SMTP_PASS

*PGMBox Suporte — Consultoria PGMBOX*
