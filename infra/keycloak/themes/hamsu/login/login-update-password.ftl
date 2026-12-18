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
        <input id="password-new" name="password-new" type="password" autocomplete="new-password" required>
        <button type="button" class="toggle-password" aria-pressed="false" data-target="password-new" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">${msg("showPassword")}</button>
      </div>
      <#if messagesPerField.existsError('password')>
        <p class="alert alert-error" role="alert">${kcSanitize(messagesPerField.get('password'))?no_esc}</p>
      </#if>
      <label for="password-confirm">${msg("passwordConfirm")}</label>
      <div class="password">
        <input id="password-confirm" name="password-confirm" type="password" autocomplete="new-password" required>
        <button type="button" class="toggle-password" aria-pressed="false" data-target="password-confirm" data-show="${msg("showPassword")}" data-hide="${msg("hidePassword")}">${msg("showPassword")}</button>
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
          toggle.textContent = toggle.getAttribute(visible ? "data-show" : "data-hide");
        });
      });
    </script>
  </#if>
</@layout.registrationLayout>
