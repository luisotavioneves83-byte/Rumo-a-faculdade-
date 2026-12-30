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
  var progressBase = null; /* versão do servidor que esta aba leu */
  var progressConflict = false;
  var LOCAL_KEY = "rumo-progresso-local-v1";

  /* Campos do estado S que são progresso de verdade (o resto é tela). */
  var FIELDS = [
    "course", "avg", "essayTarget", "lang", "checks", "timers",
    "topicEdits", "studyMode", "pomodoroPreset", "errors",
    "checklist", "checklistCustom", "quiz", "essay", "mocks", "pron", "official"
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

  /* Cópia local neste aparelho: fechar a página deslogado não perde tudo.
     A nuvem continua sendo a fonte oficial quando há login. */
  function saveLocalCopy(text) {
    try { localStorage.setItem(LOCAL_KEY, text); } catch (e) {}
  }
  function readLocalCopy() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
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
    if (loading) return;
    var snap = snapshot();
    if (snap) saveLocalCopy(JSON.stringify(snap));
    if (!user || progressConflict) return;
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
    var headers = { "Content-Type": "application/json" };
    if (progressBase !== null) headers["X-Progress-Base"] = progressBase;
    return fetch("/api/progress", {
      method: "PUT",
      headers: headers,
      body: text,
      keepalive: true
    }).then(function (r) {
      if (r.status === 409) {
        /* Outro aparelho salvou mais novo: não sobrescrever nem ficar
           tentando. A cópia local fica guardada neste aparelho. */
        progressConflict = true;
        setStatus("⚠️ progresso mais novo em outro aparelho — recarregue a página");
        return null;
      }
      if (!r.ok) throw new Error("save");
      return r.json().catch(function () { return {}; });
    }).then(function (res) {
      if (progressConflict) return;
      lastSaved = text;
      if (res && res.updated_at) progressBase = res.updated_at;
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

      var accountBtn = btn("Conta", false);
      accountBtn.style.marginLeft = "auto";
      accountBtn.style.minHeight = "2.25rem";
      accountBtn.style.padding = "6px 12px";
      accountBtn.addEventListener("click", openAccountModal);
      bar.appendChild(accountBtn);

      var out = btn("Sair", false);
      out.style.minHeight = "2.25rem";
      out.style.padding = "6px 12px";
      out.addEventListener("click", function () {
        saveNow().then(function () {
          return fetch("/api/auth/logout", { method: "POST" });
        }).then(function () {
          user = null;
          lastSaved = "";
          drawBar();
          refreshRankingTab(); refreshRoomTab();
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
      drawRanking("<h2 style='margin:0;font-size:17px'>🏆 Ranking geral da semana</h2>" +
        "<p style='margin:0'>Entre na sua conta lá em cima para aparecer no ranking " +
        "e disputar com todo mundo que estuda aqui.</p>");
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
      var html = "<h2 style='margin:0;font-size:17px'>🏆 Ranking geral da semana</h2>" +
        "<p style='margin:0;color:var(--dim,#66738c)'>Todo mundo que estuda aqui aparece. " +
        "Vale os minutos de cronômetro e os checks de segunda a domingo, " +
        "e o XP de Linguagens entra como desempate. " +
        "Os outros veem só seu nome, minutos, checks e XP de linguagens.</p>";
      var list = res.ranking || [];
      if (!list.length) {
        html += "<p style='margin:0'>Ainda não tem ninguém no ranking. " +
          "Estude um bloco com o cronômetro e seja o primeiro.</p>";
      } else {
        html += "<ol style='margin:0;padding-left:22px;display:grid;gap:6px'>";
        list.forEach(function (m, i) {
          var medal = i === 0 ? "🥇 " : i === 1 ? "🥈 " : i === 2 ? "🥉 " : "";
          html += "<li" + (m.me ? " style='font-weight:800'" : "") + ">" + medal +
            escHtml(m.name) + (m.me ? " (você)" : "") + " — " +
            fmtMinutes(m.minutes) + " · " + m.checks + " check" +
            (m.checks === 1 ? "" : "s") +
            (m.langXp ? " · 🗣️ " + m.langXp + " XP" : "") + "</li>";
        });
        html += "</ol>";
      }
      drawRanking(html);
    }).catch(function () {
      drawRanking("<p style='margin:0'>Não consegui carregar o ranking agora. " +
        "Confira a conexão e abra a aba Ranking de novo.</p>");
    });
  }


  /* ---------- sala de estudo: presença + Pomodoro compartilhado ---------- */

  var roomPanel = null;
  var roomJoined = false;
  var roomSubject = "Matemática";
  var roomTimer = null;
  var roomClock = null;
  var roomPeople = [];
  var SUBJECTS = ["Português","Matemática","Biologia","História","Geografia","Física",
    "Química","Redação","Filosofia","Sociologia","Inglês","Espanhol","Revisão"];

  function refreshRoomTab() {
    if (typeof S !== "undefined" && S.tab === "sala" && window.__renderRoom)
      window.__renderRoom();
  }

  /* Ciclo igual pra todo mundo: 25 min de foco + 5 de pausa,
     alinhado ao relógio (começa a cada meia hora cheia). */
  function pomodoroNow() {
    var cycle = 30 * 60 * 1000;
    var pos = Date.now() % cycle;
    var focus = pos < 25 * 60 * 1000;
    var remain = Math.ceil(((focus ? 25 * 60 * 1000 : cycle) - pos) / 1000);
    return { focus: focus, remain: remain };
  }
  function fmtRemain(sec) {
    return String(Math.floor(sec / 60)).padStart(2, "0") + ":" +
      String(sec % 60).padStart(2, "0");
  }

  function drawRoom() {
    if (!roomPanel) return;
    var pomo = pomodoroNow();
    var html = "<h2 style='margin:0;font-size:17px'>🏫 Sala de estudo</h2>";
    if (!user) {
      html += "<p style='margin:0'>Entre na sua conta lá em cima para entrar na sala, " +
        "ver quem está estudando agora e focar junto no Pomodoro compartilhado. " +
        "Os outros veem só seu nome e a matéria.</p>";
      roomPanel.innerHTML = html;
      return;
    }
    html += "<div style='text-align:center;padding:10px;border-radius:14px;background:" +
      (pomo.focus ? "var(--green-soft,#e3f4e8)" : "var(--amber-soft,#fdf0dd)") + "'>" +
      "<p style='margin:0;font-weight:800'>" + (pomo.focus ? "🎯 Foco compartilhado" : "☕ Pausa compartilhada") + "</p>" +
      "<p style='margin:4px 0 0;font-size:40px;font-weight:900' id='room-clock'>" + fmtRemain(pomo.remain) + "</p>" +
      "<p style='margin:0;color:var(--dim,#66738c);font-size:13px'>25 min de foco + 5 de pausa, " +
      "no mesmo relógio pra todo mundo na sala.</p></div>";
    if (!roomJoined) {
      html += "<label style='display:grid;gap:4px;font-weight:700;font-size:14px'>O que você vai estudar?" +
        "<select id='room-subject' style='min-height:2.75rem;padding:8px 12px;border-radius:10px;" +
        "border:1px solid var(--border,#dde3ee);background:transparent;color:inherit'>" +
        SUBJECTS.map(function (x) {
          return "<option" + (x === roomSubject ? " selected" : "") + ">" + x + "</option>";
        }).join("") + "</select></label>";
    }
    html += "<button type='button' id='room-toggle' style='min-height:2.75rem;padding:8px 14px;" +
      "border-radius:999px;font-weight:800;border:0;background:var(--accent,#1b2a4a);" +
      "color:var(--on-accent,#fff)'>" +
      (roomJoined ? "Sair da sala" : "▶ Entrar na sala e focar") + "</button>";
    html += "<h3 style='margin:0;font-size:15px'>Estudando agora (" + roomPeople.length + ")</h3>";
    if (!roomPeople.length) {
      html += "<p style='margin:0;color:var(--dim,#66738c)'>" +
        (roomJoined ? "Carregando quem está na sala…" : "Entre para ver quem está estudando agora.") + "</p>";
    } else {
      html += "<ul style='margin:0;padding-left:20px;display:grid;gap:6px'>" +
        roomPeople.map(function (m) {
          return "<li" + (m.me ? " style='font-weight:800'" : "") + ">🟢 " + escHtml(m.name) +
            (m.me ? " (você)" : "") + " — " + escHtml(m.subject || "estudando") + "</li>";
        }).join("") + "</ul>";
    }
    roomPanel.innerHTML = html;
    var toggle = document.getElementById("room-toggle");
    if (toggle) toggle.addEventListener("click", function () {
      if (roomJoined) leaveRoom(); else joinRoom();
    });
  }

  function heartbeat() {
    return fetch("/api/room/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: roomSubject })
    }).then(function (r) { return r.json(); }).then(function (res) {
      roomPeople = res.people || [];
      drawRoom();
    }).catch(function () { /* sem conexão: tenta no próximo batimento */ });
  }

  function joinRoom() {
    var sel = document.getElementById("room-subject");
    if (sel) roomSubject = sel.value;
    roomJoined = true;
    drawRoom();
    heartbeat();
    clearInterval(roomTimer);
    roomTimer = setInterval(heartbeat, 30000);
  }

  function leaveRoom() {
    roomJoined = false;
    clearInterval(roomTimer);
    roomPeople = roomPeople.filter(function (m) { return !m.me; });
    drawRoom();
    fetch("/api/room/leave", { method: "POST" }).catch(function () {});
  }

  function toggleRoom() {
    var root = document.getElementById("room-root");
    if (!root) return;
    roomPanel = root;
    roomPanel.style.cssText =
      "padding:14px 16px;margin:0 0 12px;border:1px solid var(--border,#dde3ee);" +
      "border-radius:14px;background:var(--surface,#fff);font-size:14px;display:grid;gap:12px";
    drawRoom();
    clearInterval(roomClock);
    roomClock = setInterval(function () {
      var el = document.getElementById("room-clock");
      if (!el) { clearInterval(roomClock); return; }
      var pomo = pomodoroNow();
      el.textContent = fmtRemain(pomo.remain);
      if (pomo.remain >= 25 * 60 - 1 || pomo.remain === 5 * 60) drawRoom();
    }, 1000);
    if (user && roomJoined) heartbeat();
    else if (user) {
      fetch("/api/room").then(function (r) { return r.json(); }).then(function (res) {
        roomPeople = res.people || [];
        drawRoom();
      }).catch(function () {});
    }
  }
  window.__renderRoom = toggleRoom;

  /* ---------- minha conta: baixar dados, importar e excluir ---------- */

  function downloadJson(filename, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function openAccountModal() {
    var overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(10,16,32,.55);z-index:9999;" +
      "display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto";
    var box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "Minha conta");
    box.style.cssText =
      "background:var(--surface,#fff);color:var(--text,#16233f);border-radius:18px;" +
      "padding:20px;width:100%;max-width:380px;display:grid;gap:10px";
    box.innerHTML =
      "<h2 style='margin:0;font-size:18px'>Minha conta</h2>" +
      "<p style='margin:0;color:var(--dim,#66738c);font-size:14px'>" +
      escHtml(user ? (user.name || user.email) : "") + " — baixe uma cópia dos seus " +
      "dados, guarde um backup do progresso ou exclua a conta.</p>";

    var msg = document.createElement("p");
    msg.setAttribute("aria-live", "polite");
    msg.style.cssText = "margin:0;font-size:14px;font-weight:700";
    box.appendChild(msg);
    function say(text, ok) {
      msg.style.color = ok ? "var(--green,#16a34a)" : "var(--danger,#dc2626)";
      msg.textContent = text;
    }

    var exportBtn = btn("⬇ Baixar meus dados", true);
    exportBtn.addEventListener("click", function () {
      fetch("/api/account/export").then(function (r) {
        if (!r.ok) throw new Error("export");
        return r.json();
      }).then(function (data) {
        downloadJson("rumo-a-faculdade-meus-dados.json", data);
        say("Arquivo baixado: conta + progresso. Guarde num lugar seguro.", true);
      }).catch(function () { say("Não consegui baixar agora. Confira a conexão.", false); });
    });
    box.appendChild(exportBtn);

    var importBtn = btn("⬆ Importar progresso de um arquivo", false);
    var fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "application/json,.json";
    fileInput.style.display = "none";
    importBtn.addEventListener("click", function () { fileInput.click(); });
    fileInput.addEventListener("change", function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      file.text().then(function (text) {
        var parsed = JSON.parse(text);
        /* Aceita o arquivo de "Baixar meus dados" ou só o progresso. */
        var data = parsed && parsed.progress ? parsed.progress : parsed;
        if (!data || typeof data !== "object" || Array.isArray(data))
          throw new Error("formato");
        var clean = {};
        FIELDS.forEach(function (f) { if (data[f] !== undefined) clean[f] = data[f]; });
        if (!Object.keys(clean).length) throw new Error("vazio");
        if (!window.confirm("Importar este progresso? Ele substitui o progresso atual desta conta."))
          return;
        progressConflict = false;
        applyProgress(clean);
        saveLocalCopy(JSON.stringify(snapshot()));
        lastSaved = "";
        saveNow();
        say("Progresso importado e salvando na nuvem ✓", true);
      }).catch(function () {
        say("Esse arquivo não parece um progresso do Rumo à Faculdade.", false);
      });
    });
    box.appendChild(importBtn);
    box.appendChild(fileInput);

    var danger = document.createElement("div");
    danger.style.cssText =
      "border:1px solid var(--danger,#dc2626);border-radius:14px;padding:12px;display:grid;gap:8px";
    danger.innerHTML =
      "<strong>Excluir minha conta</strong>" +
      "<p style='margin:0;font-size:14px;color:var(--dim,#66738c)'>" +
      "Apaga conta, progresso e histórico para sempre. Baixe seus dados antes. " +
      "Para confirmar, escreva EXCLUIR" +
      " e, se sua conta tem senha, informe a senha.</p>";
    function dangerField(labelText, type, autocomplete) {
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
      danger.appendChild(wrap);
      return input;
    }
    var confirmInput = dangerField("Escreva EXCLUIR para confirmar", "text", "off");
    var deletePassInput = dangerField("Senha (só se sua conta tem senha)", "password", "current-password");
    var deleteBtn = btn("Excluir conta para sempre", false);
    deleteBtn.style.color = "var(--danger,#dc2626)";
    deleteBtn.style.borderColor = "var(--danger,#dc2626)";
    deleteBtn.addEventListener("click", function () {
      if (!window.confirm("Tem certeza? Conta e progresso serão apagados para sempre.")) return;
      fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: confirmInput.value, password: deletePassInput.value })
      }).then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error(data.error || "Não deu certo.");
          return data;
        });
      }).then(function () {
        try { localStorage.removeItem(LOCAL_KEY); } catch (e) {}
        user = null;
        lastSaved = "";
        progressBase = null;
        document.body.removeChild(overlay);
        drawBar();
        refreshRankingTab(); refreshRoomTab();
        setStatus("");
        window.alert("Conta excluída. Seus dados foram apagados do servidor.");
      }).catch(function (err) { say(err.message, false); });
    });
    danger.appendChild(deleteBtn);
    box.appendChild(danger);

    var closeBtn = btn("Fechar", false);
    function close() { document.body.removeChild(overlay); }
    closeBtn.addEventListener("click", close);
    box.appendChild(closeBtn);
    overlay.addEventListener("click", function (ev) { if (ev.target === overlay) close(); });
    overlay.addEventListener("keydown", function (ev) { if (ev.key === "Escape") close(); });

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    exportBtn.focus();
  }

  /* ---------- janela de e-mail e senha ---------- */

  function openModal() {
    var overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(10,16,32,.55);z-index:9999;" +
      "display:flex;align-items:center;justify-content:center;padding:16px";

    var box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "Entrar ou criar conta");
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

    var forgotBtn = btn("Esqueci minha senha", false);
    forgotBtn.style.justifySelf = "start";
    box.appendChild(forgotBtn);
    forgotBtn.addEventListener("click", function () {
      var email = emailInput.value.trim();
      if (!email) { msg.textContent = "Escreva seu e-mail acima e toque de novo."; emailInput.focus(); return; }
      msg.textContent = "";
      fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email })
      }).then(function (r) { return r.json(); }).then(function (data) {
        msg.style.color = "var(--green,#16a34a)";
        msg.textContent = data.configured === false
          ? "O envio de e-mail ainda não foi configurado neste site. Por enquanto, entre com Google com o mesmo e-mail."
          : "Se existir conta com esse e-mail, mandamos um link para criar uma senha nova. Confira a caixa de entrada e o spam.";
      }).catch(function () {
        msg.textContent = "Não deu certo agora. Confira a conexão e tente de novo.";
      });
    });

    loginBtn.addEventListener("click", function () { submit("/api/auth/login"); });
    registerBtn.addEventListener("click", function () { submit("/api/auth/register"); });
    closeBtn.addEventListener("click", function () {
      document.body.removeChild(overlay);
    });
    overlay.addEventListener("click", function (ev) {
      if (ev.target === overlay) document.body.removeChild(overlay);
    });
    overlay.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") document.body.removeChild(overlay);
    });

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    emailInput.focus();
  }


  function openResetModal(token) {
    var overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(10,16,32,.55);z-index:9999;" +
      "display:flex;align-items:center;justify-content:center;padding:16px";
    var box = document.createElement("div");
    box.style.cssText =
      "background:var(--surface,#fff);color:var(--text,#16233f);border-radius:18px;" +
      "padding:20px;width:100%;max-width:380px;display:grid;gap:10px";
    box.innerHTML = "<h2 style='margin:0;font-size:18px'>Criar senha nova</h2>" +
      "<p style='margin:0;color:var(--dim,#66738c);font-size:14px'>" +
      "Escolha uma senha nova (mínimo 8 caracteres). O link vale por 1 hora e só uma vez.</p>";
    var label = document.createElement("label");
    label.style.cssText = "display:grid;gap:4px;font-weight:700;font-size:14px";
    label.textContent = "Senha nova";
    var input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "new-password";
    input.style.cssText =
      "min-height:2.75rem;padding:8px 12px;border-radius:10px;" +
      "border:1px solid var(--border,#dde3ee);background:transparent;color:inherit";
    label.appendChild(input);
    box.appendChild(label);
    var msg = document.createElement("p");
    msg.style.cssText = "margin:0;font-size:14px;font-weight:700;color:var(--danger,#dc2626)";
    box.appendChild(msg);
    var save = btn("Salvar senha nova e entrar", true);
    box.appendChild(save);
    var close = btn("Fechar", false);
    box.appendChild(close);
    close.addEventListener("click", function () { document.body.removeChild(overlay); });
    save.addEventListener("click", function () {
      fetch("/api/auth/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token, password: input.value })
      }).then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error(data.error || "Não deu certo. Peça um link novo.");
          return data;
        });
      }).then(function (data) {
        user = data.user;
        document.body.removeChild(overlay);
        history.replaceState(null, "", window.location.pathname);
        drawBar();
        refreshRankingTab();
        refreshRoomTab();
        loadProgress();
      }).catch(function (err) { msg.textContent = err.message; });
    });
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    input.focus();
  }

  /* ---------- início ---------- */

  function loadProgress() {
    return fetch("/api/progress")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (res) {
        progressConflict = false;
        if (res && res.data) {
          progressBase = res.updated_at || "none";
          applyProgress(res.data);
          setStatus("✓ salvo");
        } else {
          /* Conta nova: sobe o que já estiver na tela. */
          progressBase = "none";
          lastSaved = "";
          saveNow();
        }
      })
      .catch(function () { /* sem conexão: segue com a tela atual */ });
  }

  function init() {
    buildBar();
    var resetToken = new URLSearchParams(window.location.search).get("reset");
    if (resetToken) openResetModal(resetToken);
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
        else {
          var local = readLocalCopy();
          if (local) applyProgress(local);
        }
      })
      .catch(function () { /* site aberto fora do Cloudflare: sem login */ });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
