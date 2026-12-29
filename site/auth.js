/* Rumo à Faculdade — login dentro do site + progresso salvo na nuvem.
   Carregar DEPOIS do script principal da página:
   <script src="auth.js" defer></script>  (antes de </body>)
   Sem bibliotecas externas: fala só com /api/* do próprio site. */
(function () {
  "use strict";

  var user = null;
  var lastSaved = "";
  var saveTimer = null;
  var loading = false;

  /* Campos do estado S que são progresso de verdade (o resto é tela). */
  var FIELDS = [
    "course", "avg", "essayTarget", "lang", "checks", "timers",
    "topicEdits", "studyMode", "pomodoroPreset", "errors",
    "checklist", "checklistCustom", "quiz", "essay", "mocks"
  ];

  function snapshot() {
    if (typeof S === "undefined") return null;
    var out = {};
    FIELDS.forEach(function (f) { if (S[f] !== undefined) out[f] = S[f]; });
    /* Cronômetro rodando não continua sozinho em outro aparelho. */
    if (out.timers) {
      var timers = {};
      Object.keys(out.timers).forEach(function (k) {
        var t = Object.assign({}, out.timers[k]);
        t.running = false;
        timers[k] = t;
      });
      out.timers = timers;
    }
    return out;
  }

  function applyProgress(data) {
    if (!data || typeof S === "undefined") return;
    loading = true;
    FIELDS.forEach(function (f) {
      if (data[f] !== undefined) S[f] = data[f];
    });
    if (typeof render === "function") render();
    loading = false;
    lastSaved = JSON.stringify(snapshot());
  }

  function scheduleSave() {
    if (!user || loading) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 1500);
  }

  function saveNow() {
    if (!user) return Promise.resolve();
    var data = snapshot();
    if (!data) return Promise.resolve();
    var text = JSON.stringify(data);
    if (text === lastSaved) return Promise.resolve();
    setStatus("Salvando…");
    return fetch("/api/progress", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: text,
      keepalive: true
    }).then(function (r) {
      if (!r.ok) throw new Error("save");
      lastSaved = text;
      setStatus("✓ salvo");
    }).catch(function () {
      setStatus("sem conexão…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 8000);
    });
  }

  /* Salva automaticamente sempre que a tela redesenha (check, meta,
     erro anotado, simulado etc. passam pelo render). */
  if (typeof render === "function") {
    var originalRender = render;
    render = function () {
      originalRender();
      scheduleSave();
    };
  }
  window.addEventListener("beforeunload", function () { saveNow(); });

  /* ---------- barra de login no topo ---------- */

  var bar, statusEl;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function buildBar() {
    bar = document.createElement("div");
    bar.id = "auth-bar";
    bar.style.cssText =
      "display:flex;align-items:center;gap:8px;" +
      "padding:6px 4px;margin:0 0 8px;font-size:13px;min-height:2.5rem";
    var main = document.querySelector("main") || document.body;
    main.insertBefore(bar, main.firstChild);
    drawBar();
  }

  function btn(text, primary) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.style.cssText =
      "min-height:2.75rem;padding:8px 14px;border-radius:999px;font-weight:800;" +
      (primary
        ? "background:var(--accent,#1b2a4a);color:var(--on-accent,#fff);border:0"
        : "background:none;color:inherit;border:1px solid var(--border,#dde3ee)");
    return b;
  }

  function drawBar() {
    if (!bar) return;
    bar.innerHTML = "";
    statusEl = document.createElement("span");
    statusEl.style.cssText = "color:var(--dim,#66738c);font-weight:700";

    if (!user) {
      var label = document.createElement("span");
      label.textContent = "☁️ Salve seu progresso na nuvem";
      label.style.cssText = "font-weight:700;color:var(--dim,#66738c);white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      bar.appendChild(label);

      var enter = btn("Entrar", true);
      enter.style.marginLeft = "auto";
      enter.style.minHeight = "2.25rem";
      enter.style.padding = "6px 16px";
      enter.addEventListener("click", openModal);
      bar.appendChild(enter);
    } else {
      var avatar = document.createElement("span");
      var initial = (user.name || user.email || "?").trim().charAt(0).toUpperCase();
      avatar.textContent = initial;
      avatar.style.cssText =
        "width:28px;height:28px;border-radius:50%;flex:none;display:flex;" +
        "align-items:center;justify-content:center;font-weight:900;font-size:13px;" +
        "background:var(--accent,#1b2a4a);color:var(--on-accent,#fff)";
      bar.appendChild(avatar);

      var hello = document.createElement("span");
      hello.textContent = user.name || user.email;
      hello.style.cssText = "font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      bar.appendChild(hello);
      bar.appendChild(statusEl);
      statusEl.style.whiteSpace = "nowrap";
      setStatus("✓ salvo");

      var out = btn("Sair", false);
      out.style.marginLeft = "auto";
      out.style.minHeight = "2.25rem";
      out.style.padding = "6px 12px";
      out.addEventListener("click", function () {
        saveNow().then(function () {
          return fetch("/api/auth/logout", { method: "POST" });
        }).then(function () {
          user = null;
          lastSaved = "";
          drawBar();
          refreshRankingTab();
        });
      });
      bar.appendChild(out);
    }
  }

  function refreshRankingTab() {
    if (typeof S !== "undefined" && S.tab === "ranking" && window.__renderRanking)
      window.__renderRanking();
  }

  /* ---------- ranking entre amigos ---------- */

  var rankPanel = null;

  function toggleRanking() {
    var root = document.getElementById("ranking-root");
    if (!root) return;
    rankPanel = root;
    rankPanel.style.cssText =
      "padding:14px 16px;margin:0 0 12px;border:1px solid var(--border,#dde3ee);" +
      "border-radius:14px;background:var(--surface,#fff);font-size:14px;display:grid;gap:12px";
    if (!user) {
      drawRanking("<h2 style='margin:0;font-size:17px'>🏆 Ranking da semana</h2>" +
        "<p style='margin:0'>Entre na sua conta lá em cima para criar um grupo " +
        "e disputar o ranking com seus amigos.</p>");
      return;
    }
    drawRanking("Carregando ranking…");
    loadRanking();
  }
  window.__renderRanking = toggleRanking;

  function drawRanking(html) {
    if (rankPanel) rankPanel.innerHTML = html;
  }

  function escHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtMinutes(min) {
    if (min < 60) return min + " min";
    return Math.floor(min / 60) + "h" + String(min % 60).padStart(2, "0");
  }

  function loadRanking() {
    /* Salva o progresso antes, pra sua posição já vir atualizada. */
    saveNow().then(function () {
      return fetch("/api/ranking");
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!rankPanel) return;
      var html = "<h2 style='margin:0;font-size:17px'>🏆 Ranking da semana</h2>" +
        "<p style='margin:0;color:var(--dim,#66738c)'>Vale os minutos de cronômetro " +
        "e os checks de segunda a domingo. Quem entrar no seu grupo vê só seu nome, " +
        "minutos e checks.</p>";
      if (!res.groups || !res.groups.length) {
        html += "<p style='margin:0'>Você ainda não está em nenhum grupo. " +
          "Crie um e mande o código pros amigos, ou entre com o código de alguém.</p>";
      }
      (res.groups || []).forEach(function (g) {
        html += "<div style='border-top:1px solid var(--border,#dde3ee);padding-top:10px'>" +
          "<p style='margin:0 0 6px;font-weight:800'>" + escHtml(g.name) +
          " · código <strong>" + escHtml(g.code) + "</strong></p><ol style='margin:0;padding-left:22px;display:grid;gap:4px'>";
        g.ranking.forEach(function (m, i) {
          var medal = i === 0 ? "🥇 " : i === 1 ? "🥈 " : i === 2 ? "🥉 " : "";
          html += "<li" + (m.me ? " style='font-weight:800'" : "") + ">" + medal +
            escHtml(m.name) + (m.me ? " (você)" : "") + " — " +
            fmtMinutes(m.minutes) + " · " + m.checks + " check" +
            (m.checks === 1 ? "" : "s") + "</li>";
        });
        html += "</ol><button type='button' data-leave='" + escHtml(g.id) +
          "' style='margin-top:8px;background:none;border:0;color:var(--dim,#66738c);" +
          "font-weight:700;cursor:pointer;padding:4px 0'>Sair deste grupo</button></div>";
      });
      html += "<div style='display:flex;gap:8px;flex-wrap:wrap'>" +
        "<input id='rank-new-name' placeholder='Nome do grupo novo' maxlength='60' " +
        "style='flex:1;min-width:160px;min-height:2.75rem;padding:8px 12px;border-radius:10px;" +
        "border:1px solid var(--border,#dde3ee);background:transparent;color:inherit'>" +
        "<button type='button' id='rank-create' style='min-height:2.75rem;padding:8px 14px;" +
        "border-radius:999px;font-weight:800;background:var(--accent,#1b2a4a);" +
        "color:var(--on-accent,#fff);border:0'>Criar grupo</button></div>" +
        "<div style='display:flex;gap:8px;flex-wrap:wrap'>" +
        "<input id='rank-join-code' placeholder='Código do grupo (ex.: ABC234)' maxlength='12' " +
        "style='flex:1;min-width:160px;min-height:2.75rem;padding:8px 12px;border-radius:10px;" +
        "border:1px solid var(--border,#dde3ee);background:transparent;color:inherit;text-transform:uppercase'>" +
        "<button type='button' id='rank-join' style='min-height:2.75rem;padding:8px 14px;" +
        "border-radius:999px;font-weight:800;background:none;color:inherit;" +
        "border:1px solid var(--border,#dde3ee)'>Entrar no grupo</button></div>" +
        "<p id='rank-msg' style='margin:0;font-weight:700;color:var(--danger,#dc2626)'></p>";
      drawRanking(html);
      wireRanking();
    }).catch(function () {
      drawRanking("<p style='margin:0'>Não consegui carregar o ranking agora. " +
        "Confira a conexão e abra a aba Ranking de novo.</p>");
    });
  }

  function wireRanking() {
    function msg(text) {
      var el = document.getElementById("rank-msg");
      if (el) el.textContent = text;
    }
    function post(path, body) {
      return fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error(data.error || "Não deu certo. Tente de novo.");
          return data;
        });
      });
    }
    var create = document.getElementById("rank-create");
    if (create) create.addEventListener("click", function () {
      var name = document.getElementById("rank-new-name").value.trim();
      if (!name) { msg("Dê um nome ao grupo primeiro."); return; }
      post("/api/ranking/groups", { name: name }).then(loadRanking)
        .catch(function (e) { msg(e.message); });
    });
    var join = document.getElementById("rank-join");
    if (join) join.addEventListener("click", function () {
      var code = document.getElementById("rank-join-code").value.trim();
      if (!code) { msg("Digite o código do grupo."); return; }
      post("/api/ranking/join", { code: code }).then(loadRanking)
        .catch(function (e) { msg(e.message); });
    });
    rankPanel.querySelectorAll("[data-leave]").forEach(function (b) {
      b.addEventListener("click", function () {
        post("/api/ranking/leave", { group_id: b.getAttribute("data-leave") })
          .then(loadRanking).catch(function (e) { msg(e.message); });
      });
    });
  }

  /* ---------- janela de e-mail e senha ---------- */

  function openModal() {
    var overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(10,16,32,.55);z-index:9999;" +
      "display:flex;align-items:center;justify-content:center;padding:16px";

    var box = document.createElement("div");
    box.style.cssText =
      "background:var(--surface,#fff);color:var(--text,#16233f);border-radius:18px;" +
      "padding:20px;width:100%;max-width:380px;display:grid;gap:10px";
    box.innerHTML =
      "<h2 style='margin:0;font-size:18px'>Sua conta</h2>" +
      "<p style='margin:0;color:var(--dim,#66738c);font-size:14px'>" +
      "Entre ou crie a conta para o progresso ficar salvo na nuvem.</p>";

    function field(labelText, type, autocomplete) {
      var wrap = document.createElement("label");
      wrap.style.cssText = "display:grid;gap:4px;font-weight:700;font-size:14px";
      wrap.textContent = labelText;
      var input = document.createElement("input");
      input.type = type;
      input.autocomplete = autocomplete;
      input.style.cssText =
        "min-height:2.75rem;padding:8px 12px;border-radius:10px;" +
        "border:1px solid var(--border,#dde3ee);background:transparent;color:inherit";
      wrap.appendChild(input);
      box.appendChild(wrap);
      return input;
    }

    var nameInput = field("Nome (só para conta nova)", "text", "name");
    var emailInput = field("E-mail", "email", "email");
    var passInput = field("Senha (mínimo 8 caracteres)", "password", "current-password");

    var msg = document.createElement("p");
    msg.style.cssText = "margin:0;font-size:14px;font-weight:700;color:var(--danger,#dc2626)";
    box.appendChild(msg);

    var google = btn("Entrar com Google", true);
    google.addEventListener("click", function () {
      window.location.href = "/api/auth/google";
    });
    box.appendChild(google);

    var row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    var loginBtn = btn("Entrar", true);
    var registerBtn = btn("Criar conta", false);
    var closeBtn = btn("Fechar", false);
    row.appendChild(loginBtn);
    row.appendChild(registerBtn);
    row.appendChild(closeBtn);
    box.appendChild(row);

    function submit(path) {
      msg.textContent = "";
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: nameInput.value.trim(),
          email: emailInput.value.trim(),
          password: passInput.value
        })
      }).then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error(data.error || "Não deu certo. Tente de novo.");
          return data;
        });
      }).then(function (data) {
        user = data.user;
        document.body.removeChild(overlay);
        drawBar();
        refreshRankingTab();
        loadProgress();
      }).catch(function (err) {
        msg.textContent = err.message;
      });
    }

    loginBtn.addEventListener("click", function () { submit("/api/auth/login"); });
    registerBtn.addEventListener("click", function () { submit("/api/auth/register"); });
    closeBtn.addEventListener("click", function () {
      document.body.removeChild(overlay);
    });
    overlay.addEventListener("click", function (ev) {
      if (ev.target === overlay) document.body.removeChild(overlay);
    });

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    emailInput.focus();
  }

  /* ---------- início ---------- */

  function loadProgress() {
    return fetch("/api/progress")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (res) {
        if (res && res.data) {
          applyProgress(res.data);
          setStatus("✓ salvo");
        } else {
          /* Conta nova: sobe o que já estiver na tela. */
          lastSaved = "";
          saveNow();
        }
      })
      .catch(function () { /* sem conexão: segue com a tela atual */ });
  }

  function init() {
    buildBar();
    if (new URLSearchParams(window.location.search).get("login") === "erro") {
      setStatus("");
      var warn = document.createElement("span");
      warn.textContent = "O login com Google não deu certo — tente de novo.";
      warn.style.cssText = "font-weight:800;color:var(--danger,#dc2626)";
      bar.appendChild(warn);
    }
    fetch("/api/me")
      .then(function (r) { return r.json(); })
      .then(function (res) {
        user = res.user;
        drawBar();
        refreshRankingTab();
        if (user) loadProgress();
      })
      .catch(function () { /* site aberto fora do Cloudflare: sem login */ });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
