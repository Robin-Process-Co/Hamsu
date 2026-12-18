<#import "template.ftl" as layout>
<#global pageTitle = msg("loginTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<@layout.registrationLayout displayMessage=true; section>
  <#if section = "header">
    <h1>${msg("loginTitle")}</h1>
    <p class="subtitle">${msg("loginSubtitle")}</p>
  <#elseif section = "form">
    <form action="${url.loginAction}" method="post">
      <label for="username">${msg("email")}</label>
      <input id="username" name="username" type="email" autocomplete="username" inputmode="email" value="${(login.username!'')}" required data-required="${msg("fieldRequired")}">
      <label for="password">${msg("password")}</label>
      <div class="password">
        <input id="password" name="password" type="password" autocomplete="current-password" required data-required="${msg("fieldRequired")}">
        <button type="button" id="toggle-password" aria-pressed="false" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">${msg("showPassword")}</button>
      </div>
      <button class="primary" type="submit" name="login">${msg("doSignIn")}</button>
    </form>
    <p class="links">
      <a href="${app}/auth/recover/password">${msg("forgotPassword")}</a>
      <a href="${app}/auth/recover/username">${msg("recoverEmail")}</a>
      <a href="${app}/auth/register">${msg("register")}</a>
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
          toggle.textContent = toggle.getAttribute(visible ? "data-show" : "data-hide");
        });
      })();
    </script>
  </#if>
</@layout.registrationLayout>
