<#import "template.ftl" as layout>
<#global pageTitle = msg("otpTitle")>
<#assign state = (otpState!'unknown')>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#assign showCode = state == "sent" || state == "invalid" || state == "resend_wait" || state == "unknown">
<#assign showResend = showCode || state == "expired" || state == "not_sent" || state == "unavailable">
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("otpTitle")}</h1>
    <#if state == "sent" && maskedDestination?? && maskedDestination?has_content>
      <p class="subtitle">${msg("otpSent", maskedDestination)}</p>
    <#elseif state == "sent">
      <p class="subtitle">${msg("otpSentGeneric")}</p>
    <#else>
      <p class="subtitle">${msg("otpIntro")}</p>
    </#if>
  <#elseif section = "form">
    <#if state != "sent" && state != "unknown">
      <p class="alert alert-error" role="alert">
        <#if state == "expired">${msg("otpExpiredBody")}
        <#elseif state == "not_sent">${msg("otpNotSentBody")}
        <#elseif state == "hold">${msg("otpHoldBody")}
        <#elseif state == "restricted">${msg("otpRestrictedBody")}
        <#elseif state == "resend_wait">${msg("resendWait")}
        <#elseif state == "unavailable">${msg("otpUnavailableBody")}
        <#else>${msg("otpInvalidBody")}
        </#if>
      </p>
    </#if>
    <#if showCode || showResend>
      <form action="${url.loginAction}" method="post" id="otp-form">
        <#if showCode>
          <label for="otp">${msg("otpLabel")}</label>
          <input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" pattern="[0-9]{6}" required data-required="${msg("fieldRequired")}">
          <p class="hint">${msg("otpHelp")}</p>
          <#if otpExpiresAt?? && otpExpiresAt?has_content>
            <p class="countdown" role="status">${msg("otpExpiryLabel")} <span id="otp-remaining" data-expires="${otpExpiresAt}"></span></p>
          </#if>
          <button class="primary" type="submit">${msg("verify")}</button>
        </#if>
        <#if showResend && state != "unknown">
          <button class="secondary" type="submit" name="resend" value="1" id="resend" data-label="${msg("resend")}"<#if otpResendAt?? && otpResendAt?has_content> data-resend="${otpResendAt}" disabled</#if>>${msg("resend")}</button>
        </#if>
      </form>
    </#if>
    <p class="links">
      <#if state == "hold">
        <a href="${app}/auth/recover/password">${msg("recoverPassword")}</a>
      </#if>
      <#if url.loginRestartFlowUrl??>
        <a href="${url.loginRestartFlowUrl}">${msg("restart")}</a>
      </#if>
      <#if app?has_content>
        <a href="${app}/auth/login?cancelled=1">${msg("backToHamsu")}</a>
      </#if>
    </p>
    <script>
      (function () {
        var code = document.getElementById("otp");
        if (code) {
          code.addEventListener("invalid", function () {
            code.setCustomValidity(code.validity.valueMissing ? code.getAttribute("data-required") || "" : "");
          });
          code.addEventListener("input", function () {
            code.setCustomValidity("");
          });
        }
        var remaining = document.getElementById("otp-remaining");
        var resend = document.getElementById("resend");
        var input = document.getElementById("otp");
        function left(value) {
          var at = Date.parse(value);
          if (!at) return null;
          return Math.max(0, Math.ceil((at - Date.now()) / 1000));
        }
        function tick() {
          if (remaining) {
            var seconds = left(remaining.getAttribute("data-expires"));
            remaining.textContent = seconds === null ? "" : String(seconds);
            if (input && seconds === 0) input.disabled = true;
          }
          if (resend && resend.hasAttribute("data-resend")) {
            var wait = left(resend.getAttribute("data-resend"));
            var open = wait === null || wait === 0;
            resend.disabled = !open;
            var label = resend.getAttribute("data-label") || "";
            resend.textContent = !open && wait !== null ? label + " (" + wait + ")" : label;
          }
        }
        tick();
        window.setInterval(tick, 1000);
      })();
    </script>
  </#if>
</@layout.registrationLayout>
