/**
 * Fixture isolation: mint helper is not an HTTP route; fixture flag cannot weaken
 * production / non-development deployments.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: {
    module: "commonjs",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true,
  },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { allowSessionTestFixture } = require("./admin-auth-service.ts");

assert.equal(allowSessionTestFixture({}), false);
assert.equal(
  allowSessionTestFixture({ HAMSU_ADMIN_SESSION_TEST_FIXTURE: "1", NODE_ENV: "production" }),
  false,
);
assert.equal(
  allowSessionTestFixture({
    HAMSU_ADMIN_SESSION_TEST_FIXTURE: "1",
    NODE_ENV: "development",
    HAMSU_APP_ENV: "stage",
  }),
  false,
);
assert.equal(
  allowSessionTestFixture({
    HAMSU_ADMIN_SESSION_TEST_FIXTURE: "1",
    NODE_ENV: "test",
    HAMSU_APP_ENV: "development",
  }),
  true,
);
assert.equal(
  allowSessionTestFixture({
    HAMSU_ADMIN_SESSION_TEST_FIXTURE: "1",
    NODE_ENV: "development",
    HAMSU_APP_ENV: "test",
  }),
  true,
);

// No API route imports the mint fixture.
const apiRoot = path.join(__dirname, "../pages/api");
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|js|cjs)$/.test(name)) out.push(p);
  }
  return out;
}
const apiFiles = walk(apiRoot);
for (const file of apiFiles) {
  const text = fs.readFileSync(file, "utf8");
  assert.equal(
    /mint-operator-session|mintOperatorSessionForTests|HAMSU_ADMIN_SESSION_TEST_FIXTURE/.test(
      text,
    ),
    false,
    `API file must not reference fixtures: ${file}`,
  );
}

const composeCandidates = [
  path.join(__dirname, "../../../docker-compose.dev.yml"),
  path.join(__dirname, "../../../../docker-compose.dev.yml"),
  "/opt/hamsu/docker-compose.dev.yml",
];
let compose = null;
for (const candidate of composeCandidates) {
  if (fs.existsSync(candidate)) {
    compose = fs.readFileSync(candidate, "utf8");
    break;
  }
}
assert.ok(compose, "docker-compose.dev.yml must be readable for fixture isolation check");
assert.equal(compose.includes("HAMSU_ADMIN_SESSION_TEST_FIXTURE"), false);

console.log("d133-fixture-isolation.test.cjs: ok");
