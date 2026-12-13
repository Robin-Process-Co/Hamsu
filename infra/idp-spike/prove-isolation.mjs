/**
 * Compare the two authentik instances. Prints issuers and key ids only.
 */
const mainIssuer = (process.env.MAIN_OIDC_ISSUER || "").replace(/\/$/, "");
const adminIssuer = (process.env.ADMIN_OIDC_ISSUER || "").replace(/\/$/, "");

async function discovery(issuer) {
  const res = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!res.ok) {
    console.error(`discovery ${res.status} for ${issuer}`);
    process.exit(1);
  }
  return res.json();
}

function material(jwk) {
  return jwk.n || jwk.x || jwk.kid || "";
}

const main = await discovery(mainIssuer);
const admin = await discovery(adminIssuer);
if (main.issuer.replace(/\/$/, "") === admin.issuer.replace(/\/$/, "")) {
  console.error("issuers are not isolated");
  process.exit(1);
}
const mainJwks = await (await fetch(main.jwks_uri)).json();
const adminJwks = await (await fetch(admin.jwks_uri)).json();
const mainKids = new Set((mainJwks.keys || []).map((key) => key.kid));
const overlap = (adminJwks.keys || []).filter((key) => mainKids.has(key.kid));
if (overlap.length) {
  console.error("signing key ids overlap");
  process.exit(1);
}
const mainMat = new Set((mainJwks.keys || []).map(material));
const shared = (adminJwks.keys || []).filter((key) => mainMat.has(material(key)));
if (shared.length) {
  console.error("signing key material overlaps");
  process.exit(1);
}
console.log(`main_issuer=${main.issuer}`);
console.log(`admin_issuer=${admin.issuer}`);
console.log(`main_kids=${[...mainKids].join(",")}`);
console.log(`admin_kids=${(adminJwks.keys || []).map((key) => key.kid).join(",")}`);
console.log("isolation_ok");
