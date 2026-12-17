<link rel="stylesheet" href="${url.resourcesPath}/css/login.css" />
<section class="hamsu-card" dir="rtl">
  <img class="hamsu-logo" src="${url.resourcesPath}/img/logo.png" alt="همسو" />
  <h1>ورود به همسو</h1>
  <p>رمز عبور را اینجا وارد کنید. کد تأیید در مرحله بعد است.</p>
  <#if message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
    <p class="hamsu-error">${kcSanitize(message.summary)?no_esc}</p>
  </#if>
  <form action="${url.loginAction}" method="post">
    <label for="username">ایمیل</label>
    <input id="username" name="username" type="text" autocomplete="username" value="${(login.username!'')}" required />
    <label for="password">رمز عبور</label>
    <div class="hamsu-password">
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <button type="button" id="toggle-password" aria-pressed="false">نمایش رمز عبور</button>
    </div>
    <button class="hamsu-submit" type="submit" name="login">ورود</button>
  </form>
  <p class="hamsu-links">
    <a href="${(client.baseUrl)!''}/auth/recover/password">بازیابی رمز عبور</a>
    <a href="${(client.baseUrl)!''}/auth/register">ثبت‌نام</a>
  </p>
</section>
<script>
  (function () {
    var button = document.getElementById("toggle-password");
    var input = document.getElementById("password");
    if (!button || !input) return;
    button.addEventListener("click", function () {
      var visible = input.type === "text";
      input.type = visible ? "password" : "text";
      button.textContent = visible ? "نمایش رمز عبور" : "پنهان کردن رمز عبور";
      button.setAttribute("aria-pressed", visible ? "false" : "true");
    });
  })();
</script>
