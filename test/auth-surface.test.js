"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

// server.test.js replaces the auth service with a fake, so a method that server.js calls but createAuthService does
// not return only fails in production ("auth.createHandoff is not a function"). This checks the two files agree.
test("every auth.* method server.js calls is returned by createAuthService", () => {
  const server = read("src/server.js");
  const used = new Set([...server.matchAll(/\bauth\.([a-zA-Z]+)\(/g)].map((m) => m[1]));
  const auth = read("src/auth.js");
  const ret = auth.slice(auth.lastIndexOf("  return {\n    sendNotice"));
  const returned = new Set([...ret.slice(0, ret.indexOf("\n  };")).matchAll(/^\s+([a-zA-Z]+)\s*[:,]/gm)].map((m) => m[1]));
  for (const line of ret.slice(0, ret.indexOf("\n  };")).split("\n")) for (const m of line.matchAll(/\b([a-zA-Z]+)(?=,|$)/g)) returned.add(m[1]);
  const missing = [...used].filter((name) => !returned.has(name));
  assert.deepEqual(missing, [], `createAuthService does not return: ${missing.join(", ")}`);
  assert.ok(used.has("createHandoff") && used.has("acceptHandoff"));
});

test("the account menu offers podavo.clean, signed in through /api/auth/sso/clean", () => {
  const html = read("index.html");
  assert.match(html, /id="cleanBtn" href="\/api\/auth\/sso\/clean\?dalej=%2Fclean"/);
  assert.match(html, /app-switch-row is-current[^\n]*podavo\.voyage/);
  assert.match(read("assets/app.js"), /document\.querySelectorAll\('\.group-item'\)\.forEach\(li=>\{ li\.hidden=false; \}\)/);
});
