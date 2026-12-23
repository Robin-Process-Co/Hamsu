<#import "template.ftl" as layout>
<#global pageTitle = msg("loginTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<@layout.registrationLayout displayMessage=true; section>
  <#if section = "header">
    <h1>${msg("loginTitle")}</h1>
    <p class="subtitle">${msg("loginSubtitle")}</p>
  <#elseif section = "form">
    <form action="${url.loginAction}" method="post">
      <label for="username">${msg("email")}</label>
      <input id="username" name="username" type="email" dir="ltr" autocomplete="username" inputmode="email" value="${(login.username!'')}" required data-required="${msg("fieldRequired")}">
      <label for="password">${msg("password")}</label>
      <div class="password">
        <input id="password" name="password" type="password" dir="ltr" autocomplete="current-password" required data-required="${msg("fieldRequired")}">
        <button type="button" id="toggle-password" aria-pressed="false" aria-label="${msg("showPassword")}" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">
          <svg class="eye-on" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
          <svg class="eye-off" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5"/><path d="M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a17.5 17.5 0 0 1-3.2 4.2"/><path d="M6.1 6.1C4 7.8 2.5 10 2 12s3.5 7 10 7c1.5 0 2.9-.3 4.1-.8"/></svg>
        </button>
      </div>
      <button class="primary" type="submit" name="login">${msg("doSignIn")}</button>
    </form>
    <p class="links">
      <a href="${app}${appLocale}/auth/recover/password">${msg("forgotPassword")}</a>
      <a href="${app}${appLocale}/auth/recover/username">${msg("recoverEmail")}</a>
      <a href="${app}${appLocale}/auth/register">${msg("register")}</a>
    </p>
    <script>
      (function () {
        var toggle = document.getElementById("toggle-password");
        var password = document.getElementById("password");
        document.querySelectorAll("input[data-required]").forEach(function (input) {
          input.addEventListener("invalid", function () {
            input.setCustomValidity(input.validity.valueMissing ? input.getAttribute("data-required") || "" : "");
          });
          input.addEventListener("input", function () {
            input.setCustomValidity("");
          });
        });
        if (!toggle || !password) return;
        toggle.addEventListener("click", function () {
          var visible = password.type === "text";
          password.type = visible ? "password" : "text";
          toggle.setAttribute("aria-pressed", visible ? "false" : "true");
          toggle.setAttribute("aria-label", toggle.getAttribute(visible ? "data-show" : "data-hide"));
        });
      })();
    </script>
  </#if>
</@layout.registrationLayout>
