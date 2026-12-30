// Rumo à Faculdade — login com contas + progresso na nuvem
// Cloudflare Worker: API em /api/*, resto serve os arquivos do site (ASSETS).
// Segredos (GOOGLE_CLIENT_SECRET) ficam só nas variáveis do painel do
// Cloudflare — nunca neste arquivo, nunca no GitHub.

const SESSION_DAYS = 60;
const MAX_PROGRESS_BYTES = 512 * 1024;
const PBKDF2_ITERATIONS = 100000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ error: "Erro interno. Tente de novo." }, 500);
      }
    }

    // A página principal mora em /site/ (os PDFs das aulas ficam na raiz
    // do repositório e a página aponta para ../nome.pdf).
    if (url.pathname === "/") {
      return Response.redirect(url.origin + "/site/", 302);
    }
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404 || !url.pathname.endsWith(".pdf")) return assetRes;
    // Aulas novas guardadas codificadas em texto (.pdf.b64): entrega como PDF.
    const b64Res = await env.ASSETS.fetch(new Request(url.origin + url.pathname + ".b64"));
    if (!b64Res.ok) return assetRes;
    const b64 = (await b64Res.text()).trim();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "public, max-age=86400",
      },
    });
  },
};

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  // Proteção simples contra pedidos vindos de outro site.
  if (method !== "GET") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) {
      return json({ error: "Origem não permitida." }, 403);
    }
  }

  if (path === "/api/me" && method === "GET") {
    const user = await currentUser(request, env);
    return json({ user: user ? publicUser(user) : null });
  }

  if (path === "/api/auth/register" && method === "POST") {
    if (await rateLimited(request, env, "register"))
      return json({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." }, 429);
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const name = String(body.name || "").trim().slice(0, 80) || null;
    if (!validEmail(email)) return json({ error: "E-mail inválido." }, 400);
    if (password.length < 8)
      return json({ error: "A senha precisa ter pelo menos 8 caracteres." }, 400);

    const existing = await env.DB.prepare(
      "SELECT id, password_hash FROM users WHERE email = ?"
    ).bind(email).first();
    // SEGURANÇA: nunca acrescentar senha a conta existente pelo cadastro
    // público. Conta criada pelo Google (sem senha) só ganha senha depois
    // de login com Google ou pelo link enviado ao e-mail (esqueci a senha),
    // que prova que a pessoa é dona do e-mail. Sem isso, quem soubesse o
    // e-mail de um aluno tomaria a conta dele.
    if (existing)
      return json({
        error: existing.password_hash
          ? "Já existe conta com esse e-mail. Faça login."
          : "Já existe conta com esse e-mail (criada com Google). Entre com Google ou use 'Esqueci minha senha' para criar uma senha pelo link do e-mail.",
      }, 409);

    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    const userId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO users (id, email, name, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)"
    ).bind(userId, email, name, hash, salt).run();
    const cookie = await createSession(env, userId);
    return json({ user: { email, name } }, 201, { "Set-Cookie": cookie });
  }

  if (path === "/api/auth/login" && method === "POST") {
    if (await rateLimited(request, env, "login"))
      return json({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." }, 429);
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const user = await env.DB.prepare(
      "SELECT id, email, name, password_hash, password_salt FROM users WHERE email = ?"
    ).bind(email).first();
    if (!user || !user.password_hash)
      return json({ error: "E-mail ou senha incorretos." }, 401);
    const hash = await hashPassword(password, user.password_salt);
    if (!timingSafeEqual(hash, user.password_hash))
      return json({ error: "E-mail ou senha incorretos." }, 401);
    const cookie = await createSession(env, user.id);
    return json({ user: publicUser(user) }, 200, { "Set-Cookie": cookie });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const token = cookieValue(request, "session");
    if (token) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(await sha256Hex(token)).run();
    }
    return json({ ok: true }, 200, {
      "Set-Cookie": "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    });
  }

  if (path === "/api/auth/google" && method === "GET") {
    if (!env.GOOGLE_CLIENT_ID)
      return json({ error: "Login com Google ainda não configurado." }, 503);
    const state = randomHex(16);
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: url.origin + "/api/auth/google/callback",
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
        "Set-Cookie":
          "oauth_state=" + state +
          "; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600",
      },
    });
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const expected = cookieValue(request, "oauth_state");
    if (!code || !state || !expected || state !== expected) {
      return Response.redirect(url.origin + "/site/?login=erro", 302);
    }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: url.origin + "/api/auth/google/callback",
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) return Response.redirect(url.origin + "/site/?login=erro", 302);
    const tokens = await tokenRes.json();

    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + tokens.access_token },
    });
    if (!infoRes.ok) return Response.redirect(url.origin + "/site/?login=erro", 302);
    const info = await infoRes.json();
    const email = normalizeEmail(info.email);
    if (!email || info.email_verified === false)
      return Response.redirect(url.origin + "/site/?login=erro", 302);

    let user = await env.DB.prepare(
      "SELECT id, email, name FROM users WHERE google_sub = ? OR email = ?"
    ).bind(info.sub, email).first();
    if (!user) {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO users (id, email, name, google_sub) VALUES (?, ?, ?, ?)"
      ).bind(id, email, info.name || null, info.sub).run();
      user = { id, email, name: info.name || null };
    } else {
      await env.DB.prepare(
        "UPDATE users SET google_sub = COALESCE(google_sub, ?), name = COALESCE(name, ?) WHERE id = ?"
      ).bind(info.sub, info.name || null, user.id).run();
    }
    const cookie = await createSession(env, user.id);
    return new Response(null, {
      status: 302,
      headers: {
        Location: url.origin + "/site/?login=ok",
        "Set-Cookie": cookie,
      },
    });
  }


  // ---------- recuperação de senha ----------
  // Envio configurável: defina RESEND_API_KEY (secret) e RESET_EMAIL_FROM
  // (ex.: "Rumo à Faculdade <conta@seudominio>") nas variáveis do Cloudflare.
  // Sem isso, o token é gerado mas nenhum e-mail sai (configured:false).
  if (path === "/api/auth/forgot" && method === "POST") {
    if (await rateLimited(request, env, "forgot"))
      return json({ ok: true, configured: !!(env.RESEND_API_KEY && env.RESET_EMAIL_FROM) });
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const configured = !!(env.RESEND_API_KEY && env.RESET_EMAIL_FROM);
    if (validEmail(email)) {
      const user = await env.DB.prepare(
        "SELECT id, name FROM users WHERE email = ?"
      ).bind(email).first();
      if (user) {
        await ensureAuthTables(env);
        const token = randomHex(32);
        await env.DB.prepare(
          `INSERT INTO password_resets (token_hash, user_id, expires_at)
           VALUES (?, ?, datetime('now', '+1 hour'))`
        ).bind(await sha256Hex(token), user.id).run();
        if (configured) {
          const link = url.origin + "/site/?reset=" + token;
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + env.RESEND_API_KEY,
            },
            body: JSON.stringify({
              from: env.RESET_EMAIL_FROM,
              to: [email],
              subject: "Rumo à Faculdade — criar uma senha nova",
              text:
                "Oi! Pediram uma senha nova para a sua conta no Rumo à Faculdade.\n\n" +
                "Abra este link em até 1 hora para criar a senha nova:\n" + link + "\n\n" +
                "Se não foi você, ignore este e-mail: sua senha continua a mesma.",
            }),
          }).catch(() => null);
        }
      }
    }
    // Resposta sempre igual, exista a conta ou não.
    return json({ ok: true, configured });
  }

  if (path === "/api/auth/reset" && method === "POST") {
    const body = await readJson(request);
    const token = String(body.token || "");
    const password = String(body.password || "");
    if (password.length < 8)
      return json({ error: "A senha precisa ter pelo menos 8 caracteres." }, 400);
    if (!token) return json({ error: "Link inválido. Peça um link novo." }, 400);
    await ensureAuthTables(env);
    const row = await env.DB.prepare(
      `SELECT pr.user_id, u.email, u.name FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token_hash = ? AND pr.used_at IS NULL
         AND pr.expires_at > datetime('now')`
    ).bind(await sha256Hex(token)).first();
    if (!row)
      return json({ error: "Link vencido ou já usado. Peça um link novo." }, 400);
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    await env.DB.prepare(
      "UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?"
    ).bind(hash, salt, row.user_id).run();
    await env.DB.prepare(
      "UPDATE password_resets SET used_at = datetime('now') WHERE token_hash = ?"
    ).bind(await sha256Hex(token)).run();
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?")
      .bind(row.user_id).run();
    const cookie = await createSession(env, row.user_id);
    return json({ user: { email: row.email, name: row.name } }, 200, {
      "Set-Cookie": cookie,
    });
  }

  // ---------- meus dados (LGPD): baixar e excluir a conta ----------
  if (path === "/api/account/export" && method === "GET") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    const account = await env.DB.prepare(
      `SELECT email, name, created_at,
              (google_sub IS NOT NULL) AS has_google,
              (password_hash IS NOT NULL) AS has_password
       FROM users WHERE id = ?`
    ).bind(user.id).first();
    const progress = await env.DB.prepare(
      "SELECT data, updated_at FROM progress WHERE user_id = ?"
    ).bind(user.id).first();
    let progressData = null;
    try { progressData = progress ? JSON.parse(progress.data) : null; } catch { progressData = null; }
    // Nunca exportar hash de senha, tokens de sessão nem segredos.
    return json({
      exported_at: new Date().toISOString(),
      account: account ? {
        email: account.email,
        name: account.name || null,
        created_at: account.created_at || null,
        login_google: !!account.has_google,
        login_senha: !!account.has_password,
      } : null,
      progress: progressData,
      progress_updated_at: progress ? progress.updated_at : null,
    });
  }

  if (path === "/api/account/delete" && method === "POST") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    if (await rateLimited(request, env, "delete-account"))
      return json({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." }, 429);
    const body = await readJson(request);
    if (String(body.confirm || "").trim().toUpperCase() !== "EXCLUIR")
      return json({ error: "Para excluir, escreva EXCLUIR na confirmação." }, 400);
    const account = await env.DB.prepare(
      "SELECT password_hash, password_salt FROM users WHERE id = ?"
    ).bind(user.id).first();
    // Conta com senha: exige a senha, para uma sessão aberta esquecida
    // não apagar a conta de outra pessoa. Conta só-Google confirma
    // escrevendo EXCLUIR estando logada.
    if (account && account.password_hash) {
      const hash = await hashPassword(String(body.password || ""), account.password_salt);
      if (!timingSafeEqual(hash, account.password_hash))
        return json({ error: "Senha incorreta. A conta NÃO foi excluída." }, 401);
    }
    await ensureAuthTables(env);
    await ensureRankingTables(env);
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS progress_history (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         user_id TEXT NOT NULL, data TEXT NOT NULL,
         saved_at TEXT NOT NULL DEFAULT (datetime('now')))`
    ).run();
    // Apaga tudo que é do aluno, na ordem das dependências.
    const deletions = [
      "DELETE FROM presence WHERE user_id = ?",
      "DELETE FROM password_resets WHERE user_id = ?",
      "DELETE FROM progress_history WHERE user_id = ?",
      "DELETE FROM progress WHERE user_id = ?",
      "DELETE FROM sessions WHERE user_id = ?",
      `DELETE FROM ranking_members WHERE user_id = ?
         OR group_id IN (SELECT id FROM ranking_groups WHERE created_by = ?)`,
      "DELETE FROM ranking_groups WHERE created_by = ?",
      "DELETE FROM users WHERE id = ?",
    ];
    for (const sql of deletions) {
      const stmt = env.DB.prepare(sql);
      await (sql.includes("OR group_id") ? stmt.bind(user.id, user.id) : stmt.bind(user.id)).run();
    }
    return json({ ok: true }, 200, {
      "Set-Cookie": "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    });
  }

  // ---------- sala de estudo (presença) ----------
  if (path === "/api/room" && method === "GET") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    await ensureAuthTables(env);
    return json({ people: await roomPeople(env, user.id) });
  }

  if (path === "/api/room/heartbeat" && method === "POST") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    const body = await readJson(request);
    const subject = String(body.subject || "estudando").trim().slice(0, 40) || "estudando";
    await ensureAuthTables(env);
    await env.DB.prepare(
      `INSERT INTO presence (user_id, subject, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET subject = excluded.subject,
         updated_at = excluded.updated_at`
    ).bind(user.id, subject).run();
    return json({ people: await roomPeople(env, user.id) });
  }

  if (path === "/api/room/leave" && method === "POST") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    await ensureAuthTables(env);
    await env.DB.prepare("DELETE FROM presence WHERE user_id = ?")
      .bind(user.id).run();
    return json({ ok: true });
  }

  if (path === "/api/ranking" && method === "GET") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    const rows = await env.DB.prepare(
      `SELECT u.id, u.name, u.email, p.data FROM users u
       LEFT JOIN progress p ON p.user_id = u.id`
    ).all();
    const ranking = (rows.results || []).map((m) => {
      const score = weeklyScore(m.data);
      return {
        name: displayName(m),
        minutes: score.minutes,
        checks: score.checks,
        langXp: score.langXp,
        me: m.id === user.id,
      };
    }).sort((a, b) => b.minutes - a.minutes || b.checks - a.checks || b.langXp - a.langXp);
    return json({ ranking, week: currentWeek() });
  }

  if (path === "/api/progress" && method === "GET") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    const row = await env.DB.prepare(
      "SELECT data, updated_at FROM progress WHERE user_id = ?"
    ).bind(user.id).first();
    return json({
      data: row ? JSON.parse(row.data) : null,
      updated_at: row ? row.updated_at : null,
    });
  }

  if (path === "/api/progress" && method === "PUT") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Faça login primeiro." }, 401);
    const text = await request.text();
    if (text.length > MAX_PROGRESS_BYTES)
      return json({ error: "Progresso grande demais." }, 413);
    let data;
    try { data = JSON.parse(text); } catch { return json({ error: "JSON inválido." }, 400); }
    if (!data || typeof data !== "object" || Array.isArray(data))
      return json({ error: "Formato inválido." }, 400);
    // Proteção contra sobrescrita por aparelho/aba velha: o cliente manda
    // a versão que ele leu (X-Progress-Base). Se o servidor já tem versão
    // mais nova, recusa com 409 em vez de apagar o progresso novo.
    // Cliente antigo sem o cabeçalho continua salvando (compatibilidade).
    const base = request.headers.get("X-Progress-Base");
    const current = await env.DB.prepare(
      "SELECT data, updated_at FROM progress WHERE user_id = ?"
    ).bind(user.id).first();
    if (base !== null) {
      const currentVersion = current ? current.updated_at : "none";
      if (base !== currentVersion)
        return json({
          error: "Seu progresso foi atualizado em outro aparelho. Recarregue a página para ver a versão mais nova antes de continuar.",
          conflict: true,
          updated_at: current ? current.updated_at : null,
        }, 409);
    }
    // Backup da versão anterior (últimas 10) antes de sobrescrever.
    if (current) {
      try {
        await env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS progress_history (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             user_id TEXT NOT NULL, data TEXT NOT NULL,
             saved_at TEXT NOT NULL DEFAULT (datetime('now')))`
        ).run();
        await env.DB.prepare(
          "INSERT INTO progress_history (user_id, data) VALUES (?, ?)"
        ).bind(user.id, current.data).run();
        await env.DB.prepare(
          `DELETE FROM progress_history WHERE user_id = ? AND id NOT IN
             (SELECT id FROM progress_history WHERE user_id = ?
              ORDER BY id DESC LIMIT 10)`
        ).bind(user.id, user.id).run();
      } catch { /* backup falhar não pode impedir salvar */ }
    }
    await env.DB.prepare(
      `INSERT INTO progress (user_id, data, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(user.id, JSON.stringify(data)).run();
    const saved = await env.DB.prepare(
      "SELECT updated_at FROM progress WHERE user_id = ?"
    ).bind(user.id).first();
    return json({ ok: true, updated_at: saved ? saved.updated_at : null });
  }

  return json({ error: "Rota não encontrada." }, 404);
}


// ---------- sala de estudo / recuperação: tabelas criadas sozinhas ----------

async function ensureAuthTables(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS presence (
       user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
       subject TEXT,
       updated_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS password_resets (
       token_hash TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       expires_at TEXT NOT NULL,
       used_at TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`
  ).run();
}

/* Só nome + matéria de quem bateu presença nos últimos 90 segundos. */
async function roomPeople(env, meId) {
  const rows = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, p.subject FROM presence p
     JOIN users u ON u.id = p.user_id
     WHERE p.updated_at > datetime('now', '-90 seconds')
     ORDER BY p.updated_at DESC`
  ).all();
  return (rows.results || []).map((m) => ({
    name: displayName(m),
    subject: m.subject || "estudando",
    me: m.id === meId,
  }));
}

// ---------- ranking entre amigos ----------

async function ensureRankingTables(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ranking_groups (
       id TEXT PRIMARY KEY,
       name TEXT NOT NULL,
       code TEXT NOT NULL UNIQUE,
       created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       created_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ranking_members (
       group_id TEXT NOT NULL REFERENCES ranking_groups(id) ON DELETE CASCADE,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       joined_at TEXT NOT NULL DEFAULT (datetime('now')),
       PRIMARY KEY (group_id, user_id)
     )`
  ).run();
}

function displayName(user) {
  if (user.name) return user.name;
  // Sem nome definido, NÃO mostrar pedaço do e-mail no ranking/sala.
  return "Estudante";
}

function randomCode(length) {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => alphabet[b % alphabet.length]).join("");
}

/* Semana atual (segunda a domingo) no fuso de São Paulo. */
function currentWeek() {
  const now = new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })
  );
  const day = (now.getDay() + 6) % 7; // segunda = 0
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const fmt = (d) =>
    d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
  return { start: fmt(monday), end: fmt(sunday) };
}

/* Minutos de cronômetro + checks da semana, a partir do progresso salvo.
   Chaves têm o formato "2027-01-21|manha|Matemática". */
function weeklyScore(dataText) {
  let data = null;
  try { data = dataText ? JSON.parse(dataText) : null; } catch { data = null; }
  if (!data) return { minutes: 0, checks: 0, langXp: 0 };
  const week = currentWeek();
  const inWeek = (key) => {
    const date = String(key).slice(0, 10);
    return date >= week.start && date <= week.end;
  };
  let seconds = 0;
  for (const [key, timer] of Object.entries(data.timers || {})) {
    if (!inWeek(key) || !timer) continue;
    const sec = Number(timer.sec) || 0;
    seconds += Math.min(Math.max(sec, 0), 2 * 3600); // teto de 2h por bloco
  }
  let checks = 0;
  for (const [key, done] of Object.entries(data.checks || {})) {
    if (done && inWeek(key)) checks++;
  }
  const langXp = Math.max(0, Math.floor(Number(data.pron && data.pron.xp) || 0));
  return { minutes: Math.floor(seconds / 60), checks, langXp };
}


// ---------- limite de tentativas (anti força bruta / spam) ----------
// Conta tentativas por IP+rota nos últimos 15 minutos no D1.
// Limite generoso para uso normal (30/15min); barra robô.
async function rateLimited(request, env, route) {
  try {
    const ip = request.headers.get("CF-Connecting-IP") || "sem-ip";
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS auth_attempts (
         ip TEXT NOT NULL, route TEXT NOT NULL,
         created_at TEXT NOT NULL DEFAULT (datetime('now')))`
    ).run();
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM auth_attempts
       WHERE ip = ? AND route = ? AND created_at > datetime('now', '-15 minutes')`
    ).bind(ip, route).first();
    await env.DB.prepare(
      "INSERT INTO auth_attempts (ip, route) VALUES (?, ?)"
    ).bind(ip, route).run();
    // Limpeza leve de registros velhos (mantém a tabela pequena).
    await env.DB.prepare(
      "DELETE FROM auth_attempts WHERE created_at < datetime('now', '-1 day')"
    ).run();
    return row && row.n >= 30;
  } catch {
    return false; // se a tabela falhar, não tranca o login de ninguém
  }
}

// ---------- sessões ----------

async function createSession(env, userId) {
  const token = randomHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000)
    .toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"
  ).bind(await sha256Hex(token), userId, expires).run();
  return (
    "session=" + token +
    "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + SESSION_DAYS * 86400
  );
}

async function currentUser(request, env) {
  const token = cookieValue(request, "session");
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  ).bind(await sha256Hex(token)).first();
  return row || null;
}

function publicUser(user) {
  return { email: user.email, name: user.name || null };
}

// ---------- utilidades ----------

function json(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function cookieValue(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(text)
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password, saltHex) {
  const salt = Uint8Array.from(
    saltHex.match(/.{2}/g).map((h) => parseInt(h, 16))
  );
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key, 256
  );
  return [...new Uint8Array(bits)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
