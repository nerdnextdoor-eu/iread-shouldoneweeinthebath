// Admin portal: Auth0 login (auth0-spa-js, self-hosted in /vendor), then the
// guestbook and counter through /api/admin/*. The server checks every request
// (lib/auth.mjs); this page only decides what to show.
// Everything people typed is shown with textContent, never as HTML.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client = null;
  var RESET_PHRASE = "reset_the_counter";
  var fmt = new Intl.NumberFormat("en-GB");
  var names = window.Intl && Intl.DisplayNames ? new Intl.DisplayNames(["en-GB"], { type: "region" }) : null;

  function show(view) {
    ["loading", "login-view", "problem-view", "app"].forEach(function (id) { $(id).hidden = id !== view; });
  }
  function problem(text, canLogout) {
    $("problem-text").textContent = text;
    $("problem-logout").hidden = !canLogout;
    show("problem-view");
  }
  var statusTimer;
  function status(text, isError) {
    var el = $("status");
    el.textContent = text;
    el.className = "status" + (isError ? " error" : "");
    el.hidden = false;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { el.hidden = true; }, isError ? 6000 : 2500);
  }
  function country(code) {
    if (!code || code === "XX") return "unknown country";
    return (names && names.of(code)) || code;
  }
  function when(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  // ---- API ----
  function api(path, body) {
    return client.getTokenSilently().then(function (token) {
      return fetch("/api/admin/" + path, {
        method: body ? "POST" : "GET",
        headers: Object.assign({ authorization: "Bearer " + token }, body ? { "content-type": "application/json" } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
    }).then(function (res) {
      if (res.status === 403) {
        var err = new Error("forbidden"); err.forbidden = true; throw err;
      }
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || res.status);
        return data;
      });
    });
  }

  // ---- Guestbook ----
  function line(cls, text) {
    var p = document.createElement("p");
    p.className = cls;
    p.textContent = text;
    return p;
  }

  function entryCard(entry, kind) {
    var card = document.createElement("article");
    card.className = "entry";
    if (kind === "request") {
      card.appendChild(line("meta", when(entry.at)));
      if (entry.about) card.appendChild(line("about", "About: " + entry.about));
    } else {
      card.appendChild(line("meta", (entry.name || "No name") + " · " + country(entry.country) + " · " + when(entry.at)));
    }
    card.appendChild(line("text", entry.message));
    if (kind === "pending" && entry.email) {
      card.appendChild(line("reply", "The writer will get an email when you approve it."));
    }
    if (kind === "request") {
      card.appendChild(line("reply", entry.email ? "Reply to: " + entry.email : "No email given (no reply wanted)"));
    }
    var actions = document.createElement("div");
    actions.className = "actions";

    if (kind === "pending") {
      var ok = document.createElement("button");
      ok.className = "approve";
      ok.textContent = "Approve";
      ok.addEventListener("click", function () {
        act("approve", entry.id, function (data) {
          if (data.emailed === true) return "Approved: it's on the page, and the writer has been emailed.";
          if (data.emailed === false) return "Approved: it's on the page. The email to the writer couldn't be sent.";
          return "Approved: it's on the page now.";
        });
      });
      actions.appendChild(ok);
    }
    // Buttons that delete or email ask once more ("Sure? …"), so a slip of the thumb can't.
    function twoStep(className, label, onConfirm) {
      var b = document.createElement("button");
      b.className = className;
      b.textContent = label;
      b.addEventListener("click", function () {
        if (!b.classList.contains("sure")) {
          b.classList.add("sure");
          b.textContent = "Sure? " + label;
          setTimeout(function () { b.classList.remove("sure"); b.textContent = label; }, 4000);
          return;
        }
        onConfirm();
      });
      actions.appendChild(b);
    }

    if (kind === "request" && entry.email) {
      twoStep("approve", "Done, email confirmation", function () {
        act("resolve", entry.id, "Done: confirmation sent and message deleted.");
      });
      twoStep("delete", "Done, no email", function () { act("delete", entry.id, "Deleted."); });
    } else {
      twoStep("delete", kind === "request" ? "Done, delete" : "Delete", function () {
        act("delete", entry.id, "Deleted.");
      });
    }

    card.appendChild(actions);
    return card;
  }

  function renderList(id, entries, kind, emptyText) {
    var el = $(id);
    el.textContent = "";
    if (!entries.length) {
      var p = document.createElement("p");
      p.className = "empty";
      p.textContent = emptyText;
      el.appendChild(p);
      return;
    }
    entries.forEach(function (e) { el.appendChild(entryCard(e, kind)); });
  }

  function renderBook(data) {
    $("pending-count").textContent = data.pending.length;
    $("approved-count").textContent = data.approved.length;
    renderList("pending", data.pending, "pending", "No new messages.");
    renderList("approved", data.approved, "approved", "Nothing on the page yet.");
    var requests = data.requests || [];
    $("requests-count").textContent = requests.length;
    renderList("requests", requests, "request", "No messages.");
    if ("enabled" in data) $("disabled-note").hidden = data.enabled;
  }

  function act(action, id, done) {
    document.querySelectorAll("#app button").forEach(function (b) { b.disabled = true; });
    api(action, { id: id })
      .then(function (data) {
        renderBook(data);
        status(typeof done === "function" ? done(data) : done, data.emailed === false);
      })
      .catch(function (err) {
        if (err && err.message === "email_failed") {
          status("The confirmation email couldn't be sent. The message is still here; please try again later.", true);
        } else {
          handleError(err);
        }
      })
      .then(function () {
        document.querySelectorAll("#app button").forEach(function (b) { b.disabled = false; });
        updateResetButton();
      });
  }

  // ---- Counter ----
  function renderCounts(c) {
    $("readers").textContent = fmt.format(c.qr.loads);
    var rows = [];
    var codes = Object.keys(c.qr.countries || {}).sort(function (a, b) { return c.qr.countries[b] - c.qr.countries[a]; });
    codes.forEach(function (code) { rows.push(["  from " + country(code), c.qr.countries[code]]); });
    rows.push(["Visits typed in (not from the QR code)", c.direct.loads]);
    rows.push(["Visitors who scrolled (likely people): QR", c.humans.qr]);
    rows.push(["Visitors who scrolled (likely people): typed in", c.humans.direct]);
    rows.push(["Bots skipped", c.botsSkipped]);
    rows.push(["Counting since", when(c.since)]);
    var tbody = $("count-table");
    tbody.textContent = "";
    rows.forEach(function (r) {
      var tr = document.createElement("tr");
      [r[0], typeof r[1] === "number" ? fmt.format(r[1]) : r[1]].forEach(function (v) {
        var td = document.createElement("td");
        td.textContent = v;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  function updateResetButton() {
    $("reset").disabled = $("reset-input").value.trim() !== RESET_PHRASE;
  }
  $("reset-input").addEventListener("input", updateResetButton);
  $("reset").addEventListener("click", function () {
    var phrase = $("reset-input").value.trim();
    if (phrase !== RESET_PHRASE) return;
    $("reset").disabled = true;
    api("reset-counter", { confirm: phrase })
      .then(function (c) { renderCounts(c); $("reset-input").value = ""; status("The counter is back to 0."); })
      .catch(handleError)
      .then(updateResetButton);
  });

  // ---- Login ----
  // Auth0 sends a refused login back here with ?error=…&error_description=…;
  // show that reason instead of quietly returning to "Sign in".
  function loginProblem(description) {
    $("login-error").textContent = "Signing in didn't work. Auth0 said: " + description;
    $("login-error").hidden = false;
    show("login-view");
  }

  function handleError(err) {
    if (err && err.forbidden) {
      problem("This account isn't the guestbook admin.", true);
    } else if (err && err.error === "auth0_error") {
      loginProblem(err.description);
    } else if (err && (err.error === "login_required" || err.error === "consent_required")) {
      show("login-view");
    } else if (err && err.error_description) {
      // errors from the last login step (handleRedirectCallback)
      loginProblem(err.error_description);
    } else {
      console.error(err);
      status("Something went wrong. Please try again in a moment.", true);
    }
  }

  function loadAll() {
    return Promise.all([api("entries"), api("counts")]).then(function (r) {
      renderBook(r[0]);
      renderCounts(r[1]);
      show("app");
    });
  }

  function start() {
    fetch("/api/admin/config")
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("config")); })
      .then(function (cfg) {
        return window.auth0.createAuth0Client({
          domain: cfg.domain,
          clientId: cfg.clientId,
          authorizationParams: { audience: cfg.audience, redirect_uri: location.origin + "/admin/" },
        });
      })
      .catch(function (err) {
        console.error(err);
        problem("The admin login isn't set up yet.", false);
        throw null;
      })
      .then(function (c) {
        client = c;
        var q = new URLSearchParams(location.search);
        if (q.has("code") && q.has("state")) {
          return client.handleRedirectCallback().then(function () {
            history.replaceState({}, document.title, location.pathname);
          });
        }
        if (q.has("error")) {
          var description = q.get("error_description") || q.get("error");
          history.replaceState({}, document.title, location.pathname);
          throw { error: "auth0_error", description: description };
        }
      })
      .then(function () { return client.isAuthenticated(); })
      .then(function (yes) {
        if (!yes) { show("login-view"); return; }
        return client.getUser().then(function (user) {
          $("who-email").textContent = (user && user.email) || "Signed in";
          $("who").hidden = false;
          return loadAll();
        });
      })
      .catch(function (err) { if (err !== null) handleError(err); });
  }

  $("login").addEventListener("click", function () { client.loginWithRedirect(); });
  function logout() { client.logout({ logoutParams: { returnTo: location.origin + "/admin/" } }); }
  $("logout").addEventListener("click", logout);
  $("problem-logout").addEventListener("click", logout);

  start();
})();
