// Contact / removal form on /privacy/. Posts to /api/request with an ALTCHA
// answer (self-hosted, see /vendor). Works even when the guestbook is switched off.
(function () {
  "use strict";
  var form = document.getElementById("form");
  var errorEl = document.getElementById("error");
  var sendBtn = document.getElementById("send");

  var s = document.createElement("script");
  s.type = "module";
  s.src = "/vendor/altcha-3.9.0.min.js";
  document.head.appendChild(s);
  var widget = document.createElement("altcha-widget");
  widget.setAttribute("challenge", "/api/request?challenge=1");
  widget.setAttribute("name", "altcha");
  widget.setAttribute("auto", "onfocus");
  widget.setAttribute("language", "en");
  widget.setAttribute("configuration", JSON.stringify({ humanInteractionSignature: false, hideLogo: true, hideFooter: true }));
  document.getElementById("captcha").appendChild(widget);

  function captchaAnswer() {
    var field = form.querySelector('input[name="altcha"]');
    if (field && field.value) return Promise.resolve(field.value);
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("captcha timeout")); }, 60000);
      function onState(ev) {
        var state = ev.detail && ev.detail.state;
        if (state === "verified") {
          clearTimeout(timer); widget.removeEventListener("statechange", onState);
          var f = form.querySelector('input[name="altcha"]');
          resolve((ev.detail && ev.detail.payload) || (f && f.value));
        } else if (state === "error" || state === "expired") {
          clearTimeout(timer); widget.removeEventListener("statechange", onState);
          reject(new Error("captcha " + state));
        }
      }
      widget.addEventListener("statechange", onState);
      if (widget.getState && widget.getState() !== "verifying" && widget.verify) widget.verify();
    });
  }

  function fail(text) {
    errorEl.textContent = text;
    errorEl.hidden = false;
    sendBtn.disabled = false;
    sendBtn.textContent = "Send";
  }
  form.addEventListener("input", function () { errorEl.hidden = true; });

  // Success: a toast at the bottom of the screen (visible wherever the page is
  // scrolled), and a cleared form ready for another message.
  var toast = document.getElementById("toast");
  var toastTimer;
  function hideToast() { toast.hidden = true; }
  function showToast() {
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 8000);
  }
  document.getElementById("toast-close").addEventListener("click", function () {
    clearTimeout(toastTimer);
    hideToast();
  });

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    errorEl.hidden = true;
    var message = document.getElementById("message").value.trim();
    var email = document.getElementById("email").value.trim();
    if (!message) { fail("Please write a message first."); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail("That email address doesn't look right. You can also leave it empty."); return; }
    sendBtn.disabled = true;
    sendBtn.textContent = "Sending…";
    captchaAnswer()
      .then(function (altcha) {
        return fetch("/api/request", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            about: document.getElementById("about").value,
            message: message,
            email: email,
            website: document.getElementById("website").value,
            altcha: altcha,
          }),
        });
      })
      .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
      .then(function (r) {
        if (r.ok && r.data.ok) {
          form.reset();
          if (widget.reset) widget.reset();
          sendBtn.disabled = false;
          sendBtn.textContent = "Send";
          showToast();
          return;
        }
        var why = r.data && r.data.error;
        if (why === "captcha") { if (widget.reset) widget.reset(); fail("Sorry, that didn't go through. Please press Send again."); }
        else if (why === "email") fail("That email address doesn't look right. You can also leave it empty.");
        else if (why === "busy") fail("Lots of messages are waiting to be read. Please try again in a few days.");
        else fail("Sorry, something went wrong. Please try again later.");
      })
      .catch(function () {
        if (widget.reset) widget.reset();
        fail("Sorry, something went wrong. Please try again.");
      });
  });
})();
