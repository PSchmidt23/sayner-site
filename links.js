// For the pages behind invitations and shared memories. Runs only here in
// the browser: nothing is sent anywhere.
(function () {
  // An iPad says it's a Mac, but a Mac has no touch screen. iPhone apps can
  // be installed on an iPad, so it gets the same page.
  var agent = navigator.userAgent;
  var isApple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  var kind = isApple ? "iphone" : /Android/.test(agent) ? "android" : "computer";
  document.querySelectorAll("[data-for]").forEach(function (part) {
    part.hidden = part.dataset.for !== kind;
  });

  // The code in the link, as text and only if it looks like one.
  var box = document.getElementById("code");
  if (!box) return;
  var code = (new URLSearchParams(location.search).get("c") || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,16}$/.test(code)) return;
  box.textContent = code;
  document.getElementById("code-part").hidden = kind === "android";
})();
