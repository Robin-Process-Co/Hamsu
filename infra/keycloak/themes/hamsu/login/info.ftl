<#import "template.ftl" as layout>
<#global pageTitle = msg("infoTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("infoTitle")}</h1>
    <p class="subtitle">${msg("infoBody")}</p>
  <#elseif section = "form">
    <#if message?has_content && message.summary?? && !message.summary?contains("Exception")>
      <p class="alert alert-info" role="status">${kcSanitize(message.summary)?no_esc}</p>
    </#if>
    <#if requiredActions??>
      <p class="hint">${msg("requiredActionBody")}</p>
    </#if>
    <p class="links">
      <#if actionUri?has_content>
        <a class="primary" href="${actionUri}">${msg("proceed")}</a>
      </#if>
      <#if app?has_content>
        <a href="${app}${appLocale}/auth/login?cancelled=1">${msg("backToHamsu")}</a>
      </#if>
    </p>
  </#if>
</@layout.registrationLayout>
