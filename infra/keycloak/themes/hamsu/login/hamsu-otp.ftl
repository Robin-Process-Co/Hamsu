<#import "template.ftl" as layout>
<#global pageTitle = msg("otpTitle")>
<#assign state = (otpState!'unknown')>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<#assign showCode = state == "sent" || state == "invalid" || state == "resend_wait" || state == "limit" || state == "unknown">
<#assign showResend = (showCode && state != "limit") || state == "expired" || state == "not_sent" || state == "unavailable">
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("otpTitle")}</h1>
    <#if state == "sent" && maskedDestination?? && maskedDestination?has_content>
      <#-- The address is its own left-to-right unit: it keeps its order in Persian text and moves to the next line whole. -->
      <#assign otpSentText = msg("otpSent", "HAMSU_DESTINATION")>
      <p class="subtitle">${otpSentText?keep_before("HAMSU_DESTINATION")}<bdi class="destination" dir="ltr">${maskedDestination}</bdi>${otpSentText?keep_after("HAMSU_DESTINATION")}</p>
    <#elseif state == "sent">
      <p class="subtitle">${msg("otpSentGeneric")}</p>
    <#elseif state != "hold">
      <#-- On hold no code was sent, so the lead would contradict the alert below. -->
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
        <#elseif state == "limit">${msg("otpLimitBody")}
        <#elseif state == "unavailable">${msg("otpUnavailableBody")}
        <#elseif state == "restart">${msg("otpRestartBody")}
        <#else>${msg("otpInvalidBody")}
        </#if>
      </p>
    </#if>
    <#if showCode || showResend>
      <form action="${url.loginAction}" method="post" id="otp-form">
        <#if showCode>
          <label for="otp">${msg("otpLabel")}</label>
          <input id="otp" dir="ltr" class="otp<#if state == 'invalid'> invalid</#if>" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" pattern="[0-9]{6}" required data-required="${msg("fieldRequired")}">
          <p class="hint">${msg("otpHelp")}</p>
          <#if otpExpiresAt?? && otpExpiresAt?has_content>
            <p class="countdown" role="status">${msg("otpExpiryLabel")} <span id="otp-remaining" data-expires="${otpExpiresAt}"></span></p>
          </#if>
          <button class="primary" type="submit">${msg("verify")}</button>
        </#if>
        <#if showResend && state != "unknown">
          <#-- formnovalidate: asking for a new code must not require the code field to be filled. -->
          <button class="secondary" type="submit" name="resend" value="1" id="resend" formnovalidate data-label="${msg("resend")}"<#if otpResendAt?? && otpResendAt?has_content> data-resend="${otpResendAt}" disabled</#if>>${msg("resend")}</button>
        </#if>
      </form>
    </#if>
    <#if state == "restart" && app?has_content>
      <a class="primary" href="${app}${appLocale}/auth/login">${msg("otpRestartAction")}</a>
    </#if>
    <p class="links">
      <#if state == "hold">
        <a href="${app}${appLocale}/auth/recover/password">${msg("recoverPassword")}</a>
      </#if>
      <#if url.loginRestartFlowUrl?? && state != "restart">
        <a href="${url.loginRestartFlowUrl}">${msg("restart")}</a>
      </#if>
      <#if app?has_content && state != "restart">
        <a href="${app}${appLocale}/auth/login?cancelled=1">${msg("backToHamsu")}</a>
      </#if>
    </p>
    <script>
      (function () {
        var code = document.getElementById("otp");
        var persian = "۰۱۲۳۴۵۶۷۸۹";
        var arabic = "٠١٢٣٤٥٦٧٨٩";
        function normalizeOtp(raw) {
          var mapped = String(raw).replace(/[۰-۹٠-٩]/g, function (ch) {
            var fromPersian = persian.indexOf(ch);
            if (fromPersian >= 0) return String(fromPersian);
            var fromArabic = arabic.indexOf(ch);
            return fromArabic >= 0 ? String(fromArabic) : "";
          });
          return mapped.replace(/\D/g, "").slice(0, 6);
        }
        if (code) {
          code.addEventListener("invalid", function () {
            code.setCustomValidity(code.validity.valueMissing ? code.getAttribute("data-required") || "" : "");
          });
          code.addEventListener("input", function () {
            var next = normalizeOtp(code.value);
            if (next !== code.value) code.value = next;
            code.setCustomValidity("");
          });
          code.addEventListener("paste", function (event) {
            var text = event.clipboardData && event.clipboardData.getData("text");
            if (!text) return;
            event.preventDefault();
            code.value = normalizeOtp(text);
          });
        }
        var remaining = document.getElementById("otp-remaining");
        var resend = document.getElementById("resend");
        var input = document.getElementById("otp");
        var persianClock = document.documentElement.lang.indexOf("fa") === 0;
        function left(value) {
          var at = Date.parse(value);
          if (!at) return null;
          return Math.max(0, Math.ceil((at - Date.now()) / 1000));
        }
        function clock(total) {
          var minutes = Math.floor(total / 60);
          var seconds = total % 60;
          var text = String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
          if (!persianClock) return text;
          return text.replace(/\d/g, function (digit) { return persian[Number(digit)]; });
        }
        function tick() {
          if (remaining) {
            var seconds = left(remaining.getAttribute("data-expires"));
            remaining.textContent = seconds === null ? "" : clock(seconds);
            if (input && seconds === 0) input.disabled = true;
          }
          if (resend && resend.hasAttribute("data-resend")) {
            var wait = left(resend.getAttribute("data-resend"));
            var open = wait === null || wait === 0;
            resend.disabled = !open;
            var label = resend.getAttribute("data-label") || "";
            resend.textContent = !open && wait !== null ? label + " (" + clock(wait) + ")" : label;
          }
        }
        tick();
        window.setInterval(tick, 1000);
      })();
    </script>
  </#if>
</@layout.registrationLayout>
