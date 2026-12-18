import assert from "assert";
import { localizedAppPath } from "./app-locale";

const app = "https://app.example";

assert.equal(localizedAppPath(app, "fa", "/dashboard"), "https://app.example/dashboard");
assert.equal(localizedAppPath(app, undefined, "/dashboard"), "https://app.example/dashboard");
assert.equal(localizedAppPath(app, "en", "/dashboard"), "https://app.example/en/dashboard");
assert.equal(
  localizedAppPath(app, "en", "/auth/login?error=rejected"),
  "https://app.example/en/auth/login?error=rejected",
);
assert.equal(
  localizedAppPath(app, "fa", "/auth/login?error=state"),
  "https://app.example/auth/login?error=state",
);

console.log("identity-service app locale path tests passed");
