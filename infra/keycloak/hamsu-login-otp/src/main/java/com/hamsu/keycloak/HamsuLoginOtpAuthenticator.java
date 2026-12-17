package com.hamsu.keycloak;

import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.AuthenticationFlowError;
import org.keycloak.authentication.Authenticator;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Runs only after Keycloak has accepted the password.
 * A password success does not complete the flow; the Hamsu OTP API must accept the code.
 */
public final class HamsuLoginOtpAuthenticator implements Authenticator {
  static final String TX_NOTE = "hamsu_login_transaction";
  private static final HttpClient HTTP = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(5))
      .build();

  @Override
  public void authenticate(AuthenticationFlowContext context) {
    String transactionId = transactionId(context);
    if (transactionId == null || context.getUser() == null || context.getUser().getEmail() == null) {
      context.failure(AuthenticationFlowError.INVALID_USER);
      return;
    }
    context.getAuthenticationSession().setAuthNote(TX_NOTE, transactionId);
    int status = post(transactionId + "/otp", "{\"email\":\"" + json(context.getUser().getEmail()) + "\"}");
    if (status != 200 && status != 201) {
      context.failureChallenge(
          AuthenticationFlowError.INTERNAL_ERROR,
          form(context, "loginOtpUnavailable")
      );
      return;
    }
    context.challenge(form(context, null));
  }

  @Override
  public void action(AuthenticationFlowContext context) {
    String transactionId = context.getAuthenticationSession().getAuthNote(TX_NOTE);
    MultivaluedMap<String, String> form = context.getHttpRequest().getDecodedFormParameters();
    if ("1".equals(form.getFirst("resend"))) {
      authenticate(context);
      return;
    }
    String code = form.getFirst("otp");
    if (transactionId == null || code == null || !code.matches("[0-9]{6}")) {
      context.failureChallenge(AuthenticationFlowError.INVALID_CREDENTIALS, form(context, "loginOtpInvalid"));
      return;
    }
    int status = post(transactionId + "/otp/verify", "{\"code\":\"" + code + "\"}");
    if (status == 200 || status == 201) {
      context.success();
      return;
    }
    context.failureChallenge(AuthenticationFlowError.INVALID_CREDENTIALS, form(context, "loginOtpInvalid"));
  }

  @Override
  public boolean requiresUser() {
    return true;
  }

  @Override
  public boolean configuredFor(KeycloakSession session, RealmModel realm, UserModel user) {
    return true;
  }

  @Override
  public void setRequiredActions(KeycloakSession session, RealmModel realm, UserModel user) {}

  @Override
  public void close() {}

  private static String transactionId(AuthenticationFlowContext context) {
    String fromQuery = context.getUriInfo().getQueryParameters().getFirst("login_transaction");
    if (fromQuery != null && fromQuery.matches("[0-9a-fA-F\\-]{36}")) return fromQuery;
    String noted = context.getAuthenticationSession().getAuthNote(TX_NOTE);
    if (noted != null && noted.matches("[0-9a-fA-F\\-]{36}")) return noted;
    return null;
  }

  private static Response form(AuthenticationFlowContext context, String messageKey) {
    var forms = context.form();
    if (messageKey != null) forms.setError(messageKey);
    return forms.createForm("hamsu-otp.ftl");
  }

  private static int post(String path, String json) {
    String base = System.getenv("HAMSU_OTP_BASE_URL");
    String secret = System.getenv("HAMSU_LOGIN_TRANSACTION_SECRET");
    if (base == null || base.isBlank() || secret == null || secret.length() < 16) return 503;
    try {
      HttpRequest request = HttpRequest.newBuilder(URI.create(base.replaceAll("/$", "") + "/internal/v1/login-transactions/" + path))
          .timeout(Duration.ofSeconds(10))
          .header("Content-Type", "application/json")
          .header("Accept", "application/json")
          .header("X-Hamsu-Login-Transaction", secret)
          .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
          .build();
      return HTTP.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
    } catch (Exception ex) {
      return 503;
    }
  }

  private static String json(String value) {
    return value.replace("\\", "\\\\").replace("\"", "\\\"");
  }
}
