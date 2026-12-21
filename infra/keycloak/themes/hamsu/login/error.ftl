<#import "template.ftl" as layout>
<#global pageTitle = msg("errorTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("errorTitle")}</h1>
    <p class="subtitle">${msg("errorBody")}</p>
  <#elseif section = "form">
    <#if message?has_content && message.summary?? && !message.summary?contains("Exception")>
      <p class="alert alert-error" role="alert">${kcSanitize(message.summary)?no_esc}</p>
    </#if>
    <p class="links">
      <#if url.loginRestartFlowUrl??>
        <a href="${url.loginRestartFlowUrl}">${msg("restart")}</a>
      </#if>
      <#if app?has_content>
        <a href="${app}${appLocale}/auth/login?cancelled=1">${msg("backToHamsu")}</a>
      </#if>
    </p>
  </#if>
</@layout.registrationLayout>
