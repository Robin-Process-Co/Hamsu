const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "../../..");
const services = [
  "opportunity-service",
  "competition-service",
  "contract-service",
  "notification-service",
  "audit-service",
  "config-service",
  "identity-service",
];

function stageBodies(dockerfile) {
  const parts = dockerfile.split(/^FROM /m).filter(Boolean);
  return parts.map((part) => part);
}

for (const service of services) {
  const file = path.join(root, "services", service, "Dockerfile");
  const text = fs.readFileSync(file, "utf8");
  const stages = stageBodies(text);
  assert.equal(stages.length >= 2, true, `${service} must keep a separate runtime stage`);
  const build = stages[0];
  const runtime = stages[stages.length - 1];
  assert.equal(
    /rm -rf \/usr\/local\/lib\/node_modules\/npm/.test(build),
    false,
    `${service} build stage must keep npm until compilation finishes`,
  );
  assert.equal(/npm ci /.test(build) && !/npm install/.test(build), true, `${service} build stage must install the versions of the lockfile`);
  assert.equal(
    /rm -rf \/usr\/local\/lib\/node_modules\/npm/.test(runtime),
    true,
    `${service} runtime stage must remove npm`,
  );
  assert.equal(
    /node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33/.test(text),
    true,
    `${service} must keep the approved Node 26 pin`,
  );
}

console.log("dockerfile-build-stage.test.cjs: ok");
