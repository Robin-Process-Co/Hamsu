<#import "template.ftl" as layout>
<#global pageTitle = msg("logoutConfirmTitle")>
<#assign app = (client.baseUrl!'')>
<#if app?ends_with("/")><#assign app = app?remove_ending("/")></#if>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("logoutConfirmTitle")}</h1>
    <p class="subtitle">${msg("logoutConfirmBody")}</p>
  <#elseif section = "form">
    <form action="${url.logoutConfirmAction}" method="post">
      <input type="hidden" name="session_code" value="${logoutConfirm.code}">
      <button class="primary" type="submit" name="confirmLogout" id="confirmLogout">${msg("doLogout")}</button>
    </form>
    <#if !(logoutConfirm.skipLink!false) && app?has_content>
      <p class="links"><a href="${app}">${msg("backToHamsu")}</a></p>
    </#if>
  </#if>
</@layout.registrationLayout>
