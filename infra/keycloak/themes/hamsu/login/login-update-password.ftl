<#import "template.ftl" as layout>
<#global pageTitle = msg("updatePasswordTitle")>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('password','password-confirm'); section>
  <#if section = "header">
    <h1>${msg("updatePasswordTitle")}</h1>
    <p class="subtitle">${msg("updatePasswordBody")}</p>
  <#elseif section = "form">
    <form action="${url.loginAction}" method="post">
      <label for="password-new">${msg("passwordNew")}</label>
      <div class="password">
        <input id="password-new" name="password-new" type="password" dir="ltr" autocomplete="new-password" required>
        <button type="button" class="toggle-password" aria-pressed="false" aria-label="${msg("showPassword")}" data-target="password-new" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">
          <svg class="eye-on" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
          <svg class="eye-off" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5"/><path d="M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a17.5 17.5 0 0 1-3.2 4.2"/><path d="M6.1 6.1C4 7.8 2.5 10 2 12s3.5 7 10 7c1.5 0 2.9-.3 4.1-.8"/></svg>
        </button>
      </div>
      <#if messagesPerField.existsError('password')>
        <p class="alert alert-error" role="alert">${kcSanitize(messagesPerField.get('password'))?no_esc}</p>
      </#if>
      <label for="password-confirm">${msg("passwordConfirm")}</label>
      <div class="password">
        <input id="password-confirm" name="password-confirm" type="password" dir="ltr" autocomplete="new-password" required>
        <button type="button" class="toggle-password" aria-pressed="false" aria-label="${msg("showPassword")}" data-target="password-confirm" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">
          <svg class="eye-on" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
          <svg class="eye-off" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5"/><path d="M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a17.5 17.5 0 0 1-3.2 4.2"/><path d="M6.1 6.1C4 7.8 2.5 10 2 12s3.5 7 10 7c1.5 0 2.9-.3 4.1-.8"/></svg>
        </button>
      </div>
      <#if messagesPerField.existsError('password-confirm')>
        <p class="alert alert-error" role="alert">${kcSanitize(messagesPerField.get('password-confirm'))?no_esc}</p>
      </#if>
      <label class="check" for="logout-sessions">
        <input id="logout-sessions" name="logout-sessions" type="checkbox" value="on" checked>
        ${msg("logoutSessions")}
      </label>
      <button class="primary" type="submit" name="login">${msg("doSubmit")}</button>
      <#if isAppInitiatedAction??>
        <button class="secondary" type="submit" name="cancel-aia" value="true">${msg("doCancel")}</button>
      </#if>
    </form>
    <script>
      document.querySelectorAll(".toggle-password").forEach(function (toggle) {
        toggle.addEventListener("click", function () {
          var input = document.getElementById(toggle.getAttribute("data-target"));
          if (!input) return;
          var visible = input.type === "text";
          input.type = visible ? "password" : "text";
          toggle.setAttribute("aria-pressed", visible ? "false" : "true");
          toggle.setAttribute("aria-label", toggle.getAttribute(visible ? "data-show" : "data-hide"));
        });
      });
    </script>
  </#if>
</@layout.registrationLayout>
