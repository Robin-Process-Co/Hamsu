/**
 * Create a synthetic user and a public OIDC client on one authentik instance.
 * Prints status codes and usernames only.
 */
const origin = process.env.SPIKE_ORIGIN;
const token = process.env.SPIKE_API_TOKEN;
const username = process.env.SPIKE_USERNAME;
const password = process.env.SPIKE_USER_PASSWORD;
const clientId = process.env.SPIKE_CLIENT_ID;
const redirect = process.env.SPIKE_REDIRECT;
const slug = process.env.SPIKE_SLUG;

if (!origin || !token || !username || !password || !clientId || !redirect || !slug) {
  console.error("bootstrap missing required SPIKE_* variables");
  process.exit(1);
}

async function api(path, options = {}) {
  const res = await fetch(`${origin}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const text = await res.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const detail = body && (body.detail || body.error || JSON.stringify(body).slice(0, 240));
    console.error(`bootstrap ${options.method || "GET"} ${path} -> ${res.status} ${detail || ""}`);
    process.exit(1);
  }
  return body;
}

const found = await api(`/api/v3/core/users/?username=${encodeURIComponent(username)}`);
let user = (found.results || []).find((row) => row.username === username);
if (!user) {
  user = await api("/api/v3/core/users/", {
    method: "POST",
    body: JSON.stringify({
      username,
      name: username,
      email: `${username}@example.test`,
      is_active: true,
      path: "users",
      type: "internal",
    }),
  });
  console.log(`created user ${user.username} pk=${user.pk}`);
} else {
  console.log(`user exists ${user.username} pk=${user.pk}`);
}

await api(`/api/v3/core/users/${user.pk}/set_password/`, {
  method: "POST",
  body: JSON.stringify({ password }),
});
console.log("password set");

function rowsOf(body) {
  if (Array.isArray(body)) return body;
  return body?.results || [];
}

let flow = null;
let invalidationFlow = null;
for (let attempt = 0; attempt < 6 && !flow; attempt += 1) {
  const listed = await api("/api/v3/flows/instances/?page_size=100");
  const rows = rowsOf(listed);
  invalidationFlow = rows.find((row) => row.slug === "default-provider-invalidation-flow") || null;
  console.log(
    `flows=${rows.map((row) => `${row.slug}:${row.designation || ""}`).join(",")}`,
  );
  flow =
    rows.find((row) => row.slug === "default-provider-authorization-implicit-consent") ||
    rows.find(
      (row) =>
        String(row.designation || "") === "authorization" &&
        String(row.slug).includes("implicit-consent"),
    ) ||
    rows.find((row) => String(row.designation || "") === "authorization");
  if (!flow) await new Promise((resolve) => setTimeout(resolve, 5000));
}
if (!flow || !invalidationFlow) {
  console.error("authorization or invalidation flow missing");
  process.exit(1);
}
console.log(`authorization_flow=${flow.slug}`);

const certs = await api("/api/v3/crypto/certificatekeypairs/");
const cert =
  (certs.results || []).find((row) => row.name === "authentik Self-signed Certificate") ||
  (certs.results || [])[0];
if (!cert) {
  console.error("signing certificate missing");
  process.exit(1);
}
console.log(`signing_key=${cert.name}`);

const authnFlows = await api("/api/v3/flows/instances/?page_size=100");
const authnFlow =
  rowsOf(authnFlows).find((row) => row.slug === "default-authentication-flow") ||
  rowsOf(authnFlows).find((row) => String(row.designation || "") === "authentication");
if (!authnFlow) {
  console.error("authentication flow missing");
  process.exit(1);
}
console.log(`authentication_flow=${authnFlow.slug}`);

const providers = await api(
  `/api/v3/providers/oauth2/?name=${encodeURIComponent(slug)}`,
);
let provider = (providers.results || []).find((row) => row.name === slug);
const providerBody = {
  name: slug,
  authorization_flow: flow.pk,
  invalidation_flow: invalidationFlow.pk,
  authentication_flow: authnFlow.pk,
  client_type: "public",
  client_id: clientId,
  // authentik 2026 accepts structured redirect URIs; also keep an exact string match.
  redirect_uris: [
    { matching_mode: "strict", url: redirect },
    { matching_mode: "strict", url: `${redirect}/` },
  ],
  sub_mode: "user_id",
  signing_key: cert.pk,
  include_claims_in_id_token: true,
  access_code_validity: "minutes=1",
  access_token_validity: "minutes=15",
  refresh_token_validity: "hours=12",
};
if (!provider) {
  provider = await api("/api/v3/providers/oauth2/", {
    method: "POST",
    body: JSON.stringify(providerBody),
  });
  console.log(`created provider pk=${provider.pk}`);
} else {
  provider = await api(`/api/v3/providers/oauth2/${provider.pk}/`, {
    method: "PATCH",
    body: JSON.stringify(providerBody),
  });
  console.log(`updated provider pk=${provider.pk}`);
}
console.log(`provider_client_id=${provider.client_id || clientId}`);
const listedRedirects = Array.isArray(provider.redirect_uris)
  ? provider.redirect_uris.map((row) => row.url || row).join(",")
  : String(provider.redirect_uris || "");
console.log(`provider_redirect_uris=${listedRedirects}`);

const apps = await api(`/api/v3/core/applications/?slug=${encodeURIComponent(slug)}`);
let app = (apps.results || []).find((row) => row.slug === slug);
const appBody = {
  name: slug,
  slug,
  provider: provider.pk,
  policy_engine_mode: "any",
  meta_launch_url: redirect,
};
if (!app) {
  app = await api("/api/v3/core/applications/", {
    method: "POST",
    body: JSON.stringify(appBody),
  });
  console.log(`created application ${app.slug}`);
} else {
  await api(`/api/v3/core/applications/${app.slug}/`, {
    method: "PATCH",
    body: JSON.stringify(appBody),
  });
  console.log(`updated application ${slug}`);
}
