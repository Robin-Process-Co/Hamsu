<#import "template.ftl" as layout>
<#global pageTitle = msg("pageExpiredTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("pageExpiredTitle")}</h1>
    <p class="subtitle">${msg("pageExpiredBody")}</p>
  <#elseif section = "form">
    <p class="links">
      <#if url.loginRestartFlowUrl??>
        <a class="primary" href="${url.loginRestartFlowUrl}">${msg("restart")}</a>
      </#if>
      <#if app?has_content>
        <a href="${app}${appLocale}/auth/login?expired=1">${msg("backToHamsu")}</a>
      </#if>
    </p>
  </#if>
</@layout.registrationLayout>
