// Loads Google Tag Manager only if the visitor granted tracking consent, and
// never in development. A file rather than an inline script so the Content
// Security Policy can allow 'self' scripts without allowing inline ones: the
// login token lives in localStorage, where any injected inline script reads it.
(function () {
  var host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") return;
  // A friend's card link, whose address is a secret that GTM would send to Google as the page location, the
  // admin's friends list, whose WhatsApp links carry phone numbers that outbound-click tracking would read, and
  // the account-email links whose address is a token (verify, approve and cancel an email change, reset a password). Same pattern
  // as src/utils/privateLinkPaths.ts.
  // The path as the router reads it (src/utils/privateLinkPaths.ts normalizedPath): segments percent-decoded and
  // repeated slashes made one, so "/%68ello/<token>" is the same page.
  var path = window.location.pathname
    .split("/")
    .map(function (segment) {
      try {
        return decodeURIComponent(segment).replace(/\//g, "%2F");
      } catch (e) {
        return segment;
      }
    })
    .join("/")
    .replace(/\/{2,}/g, "/");
  // Two patterns so each fits a line; together they are the three kinds in privateLinkPaths.ts.
  var secretLinkOrAdminList = /^\/(?:hello\/[\s\S]+|profile\/friends\/?)$/i;
  var emailTokenLink =
    /^\/(?:verify-email|approve-email-change|cancel-email-change|reset-password)\/[\s\S]+$/i;
  if (secretLinkOrAdminList.test(path) || emailTokenLink.test(path)) return;
  try {
    var raw = localStorage.getItem("cookie_preferences_v1");
    if (!(raw && JSON.parse(raw).tracking)) return;
  } catch (e) {
    return;
  }
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
  var first = document.getElementsByTagName("script")[0];
  var gtm = document.createElement("script");
  gtm.async = true;
  gtm.src = "https://www.googletagmanager.com/gtm.js?id=GTM-N7SQZ3GM";
  first.parentNode.insertBefore(gtm, first);
})();
