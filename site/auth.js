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
      setStatus("Progresso salvo na nuvem ✓");
    }).catch(function () {
      setStatus("Sem conexão — tento salvar de novo já já.");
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
      "display:flex;flex-wrap:wrap;align-items:center;gap:8px;" +
      "padding:10px 12px;margin:0 0 12px;border:1px solid var(--border,#dde3ee);" +
      "border-radius:14px;background:var(--surface,#fff);font-size:14px";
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
      label.textContent = "Entre para salvar seu progresso na nuvem:";
      label.style.fontWeight = "800";
      bar.appendChild(label);

      var google = btn("Entrar com Google", true);
      google.addEventListener("click", function () {
        window.location.href = "/api/auth/google";
      });
      bar.appendChild(google);

      var email = btn("E-mail e senha", false);
      email.addEventListener("click", openModal);
      bar.appendChild(email);
    } else {
      var hello = document.createElement("span");
      hello.textContent =
        "Olá, " + (user.name || user.email) + " 👋";
      hello.style.fontWeight = "800";
      bar.appendChild(hello);
      bar.appendChild(statusEl);
      setStatus("Progresso salvo na nuvem ✓");

      var out = btn("Sair", false);
      out.style.marginLeft = "auto";
      out.addEventListener("click", function () {
        saveNow().then(function () {
          return fetch("/api/auth/logout", { method: "POST" });
        }).then(function () {
          user = null;
          lastSaved = "";
          drawBar();
        });
      });
      bar.appendChild(out);
    }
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
          setStatus("Progresso carregado da nuvem ✓");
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
