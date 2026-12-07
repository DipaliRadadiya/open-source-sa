import { test } from "node:test";
import assert from "node:assert/strict";
import { groupNavItems } from "../lib/navigation.js";

// Krishna, 7 Dec: an app that can't be cloned showed "Backups & copies" holding only "Backups".
test("a named group with a single link shows the link on its own", () => {
  const groups = groupNavItems([
    { name: "app_dashboard", level: "application" },
    { name: "app_backup", level: "application" },
    { name: "app_php", level: "application" },
    { name: "app_web_config", level: "application" },
  ]);
  const copies = groups.find((group) => group.key === "copies");
  assert.equal(copies.named, false);
  assert.equal(groups.find((group) => group.key === "configuration").named, true);
});

test("the group heading stays when it holds two or more links", () => {
  const groups = groupNavItems([
    { name: "app_backup", level: "application" },
    { name: "app_clone", level: "application" },
  ]);
  assert.equal(groups.find((group) => group.key === "copies").named, true);
});
