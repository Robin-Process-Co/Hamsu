package com.hamsu.keycloak;

import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.AuthenticationFlowError;
import org.keycloak.authentication.Authenticator;
import org.keycloak.forms.login.LoginFormsProvider;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runs only after Keycloak has accepted the password.
 * A password success does not complete the flow; the Hamsu OTP API must accept the code.
 * The form never says a code was sent unless the API reports SMTP acceptance.
 */
public final class HamsuLoginOtpAuthenticator implements Authenticator {
  static final String TX_NOTE = "hamsu_login_transaction";
  /**
   * Keycloak keeps extra authorization parameters as client notes with this prefix.
   * Client notes survive a flow restart (restart link, expired page, KC_RESTART cookie);
   * auth notes and the query string do not.
   */
  static final String TX_CLIENT_NOTE = "client_request_param_login_transaction";
  private static final String EXPIRES_NOTE = "hamsu_otp_expires";
  private static final String RESEND_NOTE = "hamsu_otp_resend_at";
  private static final Pattern CODE = Pattern.compile("\"code\"\\s*:\\s*\"([A-Z0-9_]+)\"");
  private static final Pattern EXPIRES = Pattern.compile("\"expiresAt\"\\s*:\\s*\"([^\"]+)\"");
  private static final Pattern RESEND = Pattern.compile("\"resendAvailableAt\"\\s*:\\s*\"([^\"]+)\"");
  private static final Pattern DELIVERED = Pattern.compile("\"delivered\"\\s*:\\s*(true|false)");
  private static final HttpClient HTTP = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(5))
      .build();

  @Override
  public void authenticate(AuthenticationFlowContext context) {
    String transactionId = transactionId(context);
    UserModel user = context.getUser();
    if (transactionId == null || user == null || user.getEmail() == null) {
      // The password was already accepted, so this is a lost sign-in transaction,
      // not a credential error. Never report it as "wrong email or password".
      context.failureChallenge(AuthenticationFlowError.EXPIRED_CODE, form(context, "restart"));
      return;
    }
    context.getAuthenticationSession().setAuthNote(TX_NOTE, transactionId);
    ApiResult result = post(transactionId + "/otp", "{\"email\":\"" + json(user.getEmail()) + "\"}");
    if ((result.status == 200 || result.status == 201) && result.delivered) {
      remember(context, result);
      context.challenge(form(context, "sent"));
      return;
    }
    String state = stateFor(result, true);
    // A refused resend still says when the next code may be sent, so the page can count down.
    if ("resend_wait".equals(state) && result.resendAt != null) {
      context.getAuthenticationSession().setAuthNote(RESEND_NOTE, result.resendAt);
    }
    context.failureChallenge(flowError(state), form(context, state));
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
    if (transactionId == null) {
      context.failureChallenge(AuthenticationFlowError.EXPIRED_CODE, form(context, "restart"));
      return;
    }
    if (code == null || !code.matches("[0-9]{6}")) {
      context.failureChallenge(AuthenticationFlowError.INVALID_CREDENTIALS, form(context, "invalid"));
      return;
    }
    ApiResult result = post(transactionId + "/otp/verify", "{\"code\":\"" + code + "\"}");
    if (result.status == 200 || result.status == 201) {
      context.success();
      return;
    }
    String state = stateFor(result, false);
    context.failureChallenge(flowError(state), form(context, state));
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
    if (validTransaction(fromQuery)) return fromQuery;
    String noted = context.getAuthenticationSession().getAuthNote(TX_NOTE);
    if (validTransaction(noted)) return noted;
    String requested = context.getAuthenticationSession().getClientNote(TX_CLIENT_NOTE);
    if (validTransaction(requested)) return requested;
    return null;
  }

  static boolean validTransaction(String value) {
    return value != null && value.matches("[0-9a-fA-F\\-]{36}");
  }

  private static void remember(AuthenticationFlowContext context, ApiResult result) {
    if (result.expiresAt != null) {
      context.getAuthenticationSession().setAuthNote(EXPIRES_NOTE, result.expiresAt);
    }
    if (result.resendAt != null) {
      context.getAuthenticationSession().setAuthNote(RESEND_NOTE, result.resendAt);
    }
  }

  private static Response form(AuthenticationFlowContext context, String state) {
    LoginFormsProvider forms = context.form().setAttribute("otpState", state);
    UserModel user = context.getUser();
    if (user != null && user.getEmail() != null) {
      forms.setAttribute("maskedDestination", maskEmail(user.getEmail()));
    }
    String expires = context.getAuthenticationSession().getAuthNote(EXPIRES_NOTE);
    if (expires != null) forms.setAttribute("otpExpiresAt", expires);
    String resend = context.getAuthenticationSession().getAuthNote(RESEND_NOTE);
    if (resend != null) forms.setAttribute("otpResendAt", resend);
    return forms.createForm("hamsu-otp.ftl");
  }

  private static String stateFor(ApiResult result, boolean sending) {
    if ("ACCOUNT_PASSWORD_REPLACEMENT".equals(result.code) || "ACCOUNT_HOLD".equals(result.code)) return "hold";
    if ("OTP_NOT_DELIVERED".equals(result.code) || ((result.status == 200 || result.status == 201) && !result.delivered)) {
      return "not_sent";
    }
    if ("OTP_EXPIRED".equals(result.code)) return "expired";
    if ("OTP_RESTRICTED".equals(result.code) || "RATE_LIMITED".equals(result.code) || "CHALLENGE_RESTRICTED".equals(result.code) || result.status == 429) {
      if (!sending) return "restricted";
      // A cooldown names its end; the hourly and daily caps do not, so no resend is offered.
      return result.resendAt != null ? "resend_wait" : "limit";
    }
    if ("OTP_INVALID".equals(result.code)) return "invalid";
    // The identity API rejects a transaction that expired (10 minutes) or belongs to another sign-in.
    if (result.status == 401 || "UNAUTHORIZED".equals(result.code)) return "restart";
    return "unavailable";
  }

  private static AuthenticationFlowError flowError(String state) {
    if ("invalid".equals(state)) return AuthenticationFlowError.INVALID_CREDENTIALS;
    if ("expired".equals(state) || "restart".equals(state)) return AuthenticationFlowError.EXPIRED_CODE;
    return AuthenticationFlowError.INTERNAL_ERROR;
  }

  private static ApiResult post(String path, String json) {
    String base = System.getenv("HAMSU_OTP_BASE_URL");
    String secret = System.getenv("HAMSU_LOGIN_TRANSACTION_SECRET");
    if (base == null || base.isBlank() || secret == null || secret.length() < 16) {
      return ApiResult.failed(503, "OTP_NOT_DELIVERED");
    }
    try {
      HttpRequest request = HttpRequest.newBuilder(URI.create(base.replaceAll("/$", "") + "/internal/v1/login-transactions/" + path))
          .timeout(Duration.ofSeconds(10))
          .header("Content-Type", "application/json")
          .header("Accept", "application/json")
          .header("X-Hamsu-Login-Transaction", secret)
          .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
          .build();
      HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      String body = response.body() == null ? "" : response.body();
      if (body.length() > 4000) body = body.substring(0, 4000);
      return ApiResult.parse(response.statusCode(), body);
    } catch (Exception ex) {
      return ApiResult.failed(503, "OTP_NOT_DELIVERED");
    }
  }

  static String maskEmail(String email) {
    int at = email.indexOf('@');
    if (at < 1 || at >= email.length() - 1) return "";
    return email.charAt(0) + "***" + email.substring(at);
  }

  private static String json(String value) {
    return value.replace("\\", "\\\\").replace("\"", "\\\"");
  }

  static final class ApiResult {
    final int status;
    final String code;
    final String expiresAt;
    final String resendAt;
    final boolean delivered;

    private ApiResult(int status, String code, String expiresAt, String resendAt, boolean delivered) {
      this.status = status;
      this.code = code;
      this.expiresAt = expiresAt;
      this.resendAt = resendAt;
      this.delivered = delivered;
    }

    static ApiResult failed(int status, String code) {
      return new ApiResult(status, code, null, null, false);
    }

    static ApiResult parse(int status, String body) {
      return new ApiResult(status, group(CODE, body), group(EXPIRES, body), group(RESEND, body), "true".equals(group(DELIVERED, body)));
    }

    private static String group(Pattern pattern, String body) {
      Matcher matcher = pattern.matcher(body);
      return matcher.find() ? matcher.group(1) : null;
    }
  }
}
