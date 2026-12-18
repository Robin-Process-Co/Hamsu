<#import "template.ftl" as layout>
<#global pageTitle = msg("verifyEmailTitle")>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <h1>${msg("verifyEmailTitle")}</h1>
    <p class="subtitle">${msg("verifyEmailBody")}</p>
  <#elseif section = "form">
    <#if isAppInitiatedAction??>
      <form action="${url.loginAction}" method="post">
        <button class="primary" type="submit">${msg("resend")}</button>
        <button class="secondary" type="submit" name="cancel-aia" value="true">${msg("doCancel")}</button>
      </form>
    <#else>
      <p class="links"><a href="${url.loginAction}">${msg("proceed")}</a></p>
    </#if>
  </#if>
</@layout.registrationLayout>
