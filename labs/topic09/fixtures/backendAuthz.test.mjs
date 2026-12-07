import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { checkBackendObjectAuthz } from "./backendAuthz.mjs";

const data = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../opa/policy/data.json"), "utf8"));

test("backend workload independently blocks BOLA, BFLA, and ABAC cross-zone even if gateway policy v2 allows", () => {
  // BFLA: reader trying POST on own item (allowed by misconfigured v2 bundle) -> backend blocks!
  expect(checkBackendObjectAuthz({ service: "service-a", itemId: "17", method: "POST", principal: "alice", roles: ["reader"], zone: "zone-a", data })).toMatchObject({ allow: false, code: "denied_bfla" });

  // BOLA: mallory trying GET on alice's item (allowed by misconfigured v2 bundle) -> backend blocks!
  expect(checkBackendObjectAuthz({ service: "service-a", itemId: "17", method: "GET", principal: "mallory", roles: ["reader"], zone: "zone-a", data })).toMatchObject({ allow: false, code: "denied_bola" });

  // ABAC: bob (zone-b operator) trying write on service-a (zone-a) -> backend blocks!
  expect(checkBackendObjectAuthz({ service: "service-a", itemId: "18", method: "POST", principal: "bob", roles: ["operator"], zone: "zone-b", data })).toMatchObject({ allow: false, code: "denied_abac" });

  // Valid owner read, shared relationship read, same-zone operator write, and platform-admin all pass
  expect(checkBackendObjectAuthz({ service: "service-a", itemId: "17", method: "GET", principal: "alice", roles: ["reader"], zone: "zone-a", data })).toMatchObject({ allow: true, code: "allowed_owner" });
  expect(checkBackendObjectAuthz({ service: "service-b", itemId: "28", method: "GET", principal: "alice", roles: ["reader"], zone: "zone-a", data })).toMatchObject({ allow: true, code: "allowed_owner" });
  expect(checkBackendObjectAuthz({ service: "service-b", itemId: "27", method: "POST", principal: "bob", roles: ["operator"], zone: "zone-b", data })).toMatchObject({ allow: true, code: "allowed_abac_zone" });
  expect(checkBackendObjectAuthz({ service: "service-b", itemId: "27", method: "DELETE", principal: "lab-admin", roles: ["platform-admin"], zone: "zone-a", data })).toMatchObject({ allow: true, code: "allowed_admin" });
});
