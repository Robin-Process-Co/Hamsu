package com.hamsu.keycloak;

import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.Authenticator;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;

/**
 * Runs before the password form, while the authorization request still
 * carries login_transaction. The password form posts to a URL that drops it.
 */
public final class HamsuLoginTransactionNoteAuthenticator implements Authenticator {
  @Override
  public void authenticate(AuthenticationFlowContext context) {
    String fromQuery = context.getUriInfo().getQueryParameters().getFirst("login_transaction");
    if (fromQuery != null && fromQuery.matches("[0-9a-fA-F\\-]{36}")) {
      context.getAuthenticationSession().setAuthNote(HamsuLoginOtpAuthenticator.TX_NOTE, fromQuery);
    }
    context.success();
  }

  @Override
  public void action(AuthenticationFlowContext context) {
    context.success();
  }

  @Override
  public boolean requiresUser() {
    return false;
  }

  @Override
  public boolean configuredFor(KeycloakSession session, RealmModel realm, UserModel user) {
    return true;
  }

  @Override
  public void setRequiredActions(KeycloakSession session, RealmModel realm, UserModel user) {}

  @Override
  public void close() {}
}
