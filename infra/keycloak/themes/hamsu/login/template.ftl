<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false showAnotherWayIfPresent=true>
<#assign lang = "fa">
<#assign rtl = true>
<#if locale??>
  <#if locale.currentLanguageTag??><#assign lang = locale.currentLanguageTag></#if>
  <#if locale.rtl??><#assign rtl = locale.rtl></#if>
</#if>
<#assign logo = rtl?then('logo-fa.png','logo-en.png')>
<#assign app = "">
<#if client?? && client.baseUrl??><#assign app = client.baseUrl></#if>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#assign homePath = (lang == "en")?then("/en", "/")>
<!DOCTYPE html>
<html lang="${lang}" dir="${rtl?then('rtl','ltr')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <#assign documentTitle = msg("loginTitle")>
  <#if pageTitle??><#assign documentTitle = pageTitle></#if>
  <title>${documentTitle}</title>
  <#if properties.styles?has_content>
    <#list properties.styles?split(' ') as style>
      <link rel="stylesheet" href="${url.resourcesPath}/${style}">
    </#list>
  </#if>
</head>
<body>
  <div class="page">
    <aside class="brand" aria-hidden="true">
      <div class="brand-inner">
        <img class="brand-logo" src="${url.resourcesPath}/img/${logo}" alt="">
        <h2>${msg("authPanelTitle")}</h2>
        <p>${msg("authPanelBody")}</p>
      </div>
    </aside>
    <div class="main">
      <div class="topbar">
        <#if app?has_content>
          <a class="home" href="${app}${homePath}" title="${msg("home")}" aria-label="${msg("home")}">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1Z"/>
            </svg>
          </a>
        </#if>
        <#if realm.internationalizationEnabled && locale?? && locale.supported?? && locale.supported?size gt 1>
          <nav class="locales" aria-label="${msg("languages")}">
            <#list ["fa", "en"] as code>
              <#list locale.supported as item>
                <#if item.languageTag == code>
                  <#if code == "en"><span aria-hidden="true">·</span></#if>
                  <a class="locale" href="${item.url}"<#if item.languageTag == lang> aria-current="true"</#if>><#if item.languageTag == "fa">فارسی<#else>English</#if></a>
                </#if>
              </#list>
            </#list>
          </nav>
        </#if>
      </div>
      <div class="shell">
        <div class="logo-pad">
          <img src="${url.resourcesPath}/img/${logo}" alt="${msg("logoAlt")}">
        </div>
        <section class="card">
          <#nested "header">
          <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
            <#assign tone = "error">
            <#if message.type?? && (message.type == "info" || message.type == "success" || message.type == "warning")>
              <#assign tone = message.type>
            </#if>
            <p class="alert alert-${tone}" role="alert">${kcSanitize(message.summary)?no_esc}</p>
          </#if>
          <div class="content">
            <#nested "form">
          </div>
          <#if auth?has_content && auth.showTryAnotherWayLink() && showAnotherWayIfPresent>
            <p class="links"><a href="${url.loginRestartFlowUrl}">${msg("restart")}</a></p>
          </#if>
          <#if displayInfo>
            <div class="info"><#nested "info"></div>
          </#if>
        </section>
      </div>
    </div>
  </div>
</body>
</html>
</#macro>
