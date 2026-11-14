/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness uses tsx/cjs. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
require("tsx/cjs");
const { CLIENT_ERROR_MESSAGES, GENERIC_CLIENT_ERROR, clientErrorMessage } = require("../src/client-errors.ts");

test("known friendly messages retain their exact wording; unexpected details get one fallback", () => {
  assert.equal(new Set(CLIENT_ERROR_MESSAGES).size, CLIENT_ERROR_MESSAGES.length);
  for (const message of CLIENT_ERROR_MESSAGES) {
    assert.equal(clientErrorMessage(message), message);
    assert.equal(clientErrorMessage(new Error(message)), message);
    assert.equal(clientErrorMessage({ message }), message);
  }
  for (const error of [null, undefined, 123, {}, "internal SQL details",
    new Error("relation secret_table does not exist"), { message: "private database error", details: "secret details" },
    "Room not available: private SQL details", { message: ["Room not available"] }]) {
    assert.equal(clientErrorMessage(error), GENERIC_CLIENT_ERROR);
  }
  assert.equal(clientErrorMessage("Too many attempts. Wait a minute."), "Too many attempts. Wait a minute.");
});

test("the friendly list covers the server's literal socket errors, closure reasons, and room RPC rejections", () => {
  const directory = path.resolve(__dirname, "../src");
  const checked = new Set();
  for (const file of fs.readdirSync(directory).filter((name) => name.endsWith(".ts") && name !== "client-errors.ts")) {
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(directory, file), "utf8"), ts.ScriptTarget.Latest, true);
    const constants = new Map();
    function index(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
      ts.forEachChild(node, index);
    }
    index(source);
    function messages(node, seen = new Set()) {
      if (!node) return [];
      if (ts.isStringLiteral(node)) return [node.text];
      if (ts.isConditionalExpression(node)) return [...messages(node.whenTrue, seen), ...messages(node.whenFalse, seen)];
      if (ts.isBinaryExpression(node)) return [...messages(node.left, seen), ...messages(node.right, seen)];
      if (ts.isIdentifier(node) && !seen.has(node.text)) return messages(constants.get(node.text), new Set([...seen, node.text]));
      if (ts.isCallExpression(node) && node.expression.getText(source) === "clientErrorMessage") return messages(node.arguments[0], seen);
      return [];
    }
    function check(expression) {
      for (const message of messages(expression)) {
        checked.add(message);
        assert.ok(CLIENT_ERROR_MESSAGES.includes(message), `${file}: missing friendly message: ${message}`);
      }
    }
    function visit(node) {
      if (ts.isCallExpression(node)) {
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "emit") {
          const [event, payload] = node.arguments;
          if (event && ts.isStringLiteral(event) && ["room-error", "rooms:error"].includes(event.text)) check(payload);
          if (event && ts.isStringLiteral(event) && event.text === "room-closed" && payload && ts.isObjectLiteralExpression(payload)) {
            for (const property of payload.properties) if (ts.isPropertyAssignment(property) && property.name.getText(source) === "reason") check(property.initializer);
          }
        }
        if (ts.isIdentifier(node.expression) && node.expression.text === "failJoin") check(node.arguments[1]);
      }
      // Only discovery's fixed throws and handshake errors can reach socket clients.
      if (["discovery.ts", "auth.ts", "index.ts"].includes(file) && ts.isNewExpression(node) && node.expression.getText(source) === "Error") check(node.arguments?.[0]);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261111100000_public_rooms.sql"), "utf8");
  for (const [, message] of sql.matchAll(/RAISE EXCEPTION '([^']+)'/g)) {
    assert.ok(CLIENT_ERROR_MESSAGES.includes(message), `Missing room RPC message: ${message}`);
  }
  assert.ok(checked.size >= 35, "The inventory must cover all socket error paths");
});
