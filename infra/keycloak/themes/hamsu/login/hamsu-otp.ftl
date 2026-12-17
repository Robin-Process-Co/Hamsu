<link rel="stylesheet" href="${url.resourcesPath}/css/login.css" />
<section class="hamsu-card" dir="rtl">
  <img class="hamsu-logo" src="${url.resourcesPath}/img/logo.png" alt="همسو" />
  <h1>کد تأیید</h1>
  <p>کد شش‌رقمی ارسال‌شده را وارد کنید. این کد پنج دقیقه معتبر است.</p>
  <#if message?has_content>
    <p class="hamsu-error">${kcSanitize(message.summary)?no_esc}</p>
  </#if>
  <form action="${url.loginAction}" method="post" id="otp-form">
    <label for="otp">کد تأیید</label>
    <input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" pattern="[0-9]{6}" required />
    <button class="hamsu-submit" type="submit">تأیید</button>
    <button class="hamsu-secondary" type="submit" name="resend" value="1" id="resend" disabled>ارسال دوباره (۶۰)</button>
  </form>
</section>
<script>
  (function () {
    var button = document.getElementById("resend");
    var remaining = 60;
    var timer = window.setInterval(function () {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(timer);
        button.disabled = false;
        button.textContent = "ارسال دوباره";
        return;
      }
      button.textContent = "ارسال دوباره (" + remaining + ")";
    }, 1000);
    document.getElementById("otp-form").addEventListener("submit", function (event) {
      var submitter = event.submitter;
      if (submitter && submitter.name === "resend") return;
      var input = document.getElementById("otp");
      if (!/^[0-9]{6}$/.test(input.value)) event.preventDefault();
    });
  })();
</script>
