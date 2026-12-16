import assert from "node:assert/strict";
import { resolveBrowserApiBase } from "./api-base.ts";

assert.equal(
  resolveBrowserApiBase({
    configuredBase: undefined,
    pageHostname: "149.33.57.212",
  }),
  "",
);

assert.equal(
  resolveBrowserApiBase({
    configuredBase: "http://localhost:8000",
    pageHostname: "149.33.57.212",
  }),
  "",
);

assert.equal(
  resolveBrowserApiBase({
    configuredBase: "http://localhost:8000/",
    pageHostname: "localhost",
  }),
  "http://localhost:8000",
);

assert.equal(
  resolveBrowserApiBase({
    configuredBase: "",
    pageHostname: "127.0.0.1",
  }),
  "http://localhost:8000",
);

assert.equal(
  resolveBrowserApiBase({
    configuredBase: "http://127.0.0.1:8000/",
    pageHostname: "::1",
  }),
  "http://127.0.0.1:8000",
);

console.log("api-base tests passed");
