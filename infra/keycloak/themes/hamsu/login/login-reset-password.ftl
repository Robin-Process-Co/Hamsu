<#import "template.ftl" as layout>
<#global pageTitle = msg("forgotPassword")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<#-- English pages link to the English app routes; Persian routes have no prefix. -->
<#assign appLocale = (((locale.currentLanguageTag)!"fa") == "en")?then("/en", "")>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("forgotPassword")}</h1>
    <p class="subtitle">${msg("resetHandoff")}</p>
  <#elseif section = "form">
    <p class="links">
      <a class="primary" href="${app}${appLocale}/auth/recover/password">${msg("recoverPassword")}</a>
      <#if url.loginUrl??>
        <a href="${url.loginUrl}">${msg("backToLogin")}</a>
      </#if>
    </p>
  </#if>
</@layout.registrationLayout>
