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
  document.querySelectorAll("[data-join]").forEach(function (button) {
    button.href = "/app/?c=" + encodeURIComponent(code);
  });
  if (kind !== "iphone") return;

  // For someone who has just installed the app: this page still knows the
  // invitation, which the App Store doesn't pass on.
  var link = "https://sayner.app/join/?c=" + encodeURIComponent(code);
  var banner = document.getElementById("banner");
  if (banner) banner.content += ", app-argument=" + link;
  document.getElementById("open-app").href = "sayner://join/?c=" + encodeURIComponent(code);
  document.getElementById("have-app").hidden = false;
  document.getElementById("copy").addEventListener("click", function () {
    var said = document.getElementById("copied");
    navigator.clipboard.writeText(link).then(function () {
      said.textContent = "Copied. Open Bumbs and tap Paste.";
    }, function () {
      said.textContent = "That didn’t work. Hold the code below to copy it.";
    });
  });
})();
