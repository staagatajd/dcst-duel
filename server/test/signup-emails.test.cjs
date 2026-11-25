/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness uses cjs. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Exercise the actual AuthCard handlers without contacting Auth or using real credentials.
const source = fs.readFileSync(path.resolve(__dirname, "../../components/auth-card.tsx"), "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

const signupEmails = [
  "24-1-01798@vsu.edu.ph", "2300123@vsu.edu.ph", "24-1-01798@VSU.EDU.PH",
  "juan.delacruz@vsu.edu.ph", "JUAN.DelaCruz@VSU.EDU.PH", "a_b-c@vsu.edu.ph",
  "juan@evilvsu.edu.ph", "juan@vsu.edu.ph.fake.com", "juan@students.vsu.edu.ph",
  "juan+test@vsu.edu.ph", "-juan@vsu.edu.ph", "juan.@vsu.edu.ph", "ju..an@vsu.edu.ph",
  "name@gmail.com", "24-1-01798@evilvsu.edu.ph", "24-1-01798@vsu.edu.ph.fake.com",
  "-24-1@vsu.edu.ph", "24--1@vsu.edu.ph", "24-@vsu.edu.ph", "demo.test@example.com",
];

function find(tree, predicate) {
  if (Array.isArray(tree)) {
    for (const child of tree) { const result = find(child, predicate); if (result) return result; }
  } else if (tree && typeof tree === "object") {
    if (predicate(tree)) return tree;
    return find(tree.props?.children, predicate);
  }
}

function form(result = { error: null }) {
  const slots = [], requests = [];
  let cursor = 0;
  const element = (type, props) => ({ type, props: props ?? {} });
  const exports = {};
  vm.runInNewContext(code, {
    exports, console: { error() {} },
    require(name) {
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element };
      if (name === "react") return { useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], (value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      } };
      if (name === "next/navigation") return { useRouter: () => ({ push() {}, refresh() {} }) };
      if (name === "@/lib/supabase/client") return { createClient: () => ({ auth: {
        async signUp(payload) { requests.push(payload); if (result instanceof Error) throw result; return result; },
        async signInWithPassword(payload) { requests.push(payload); return { error: null }; },
      } }) };
      if (name === "@/lib/fonts") return { pressStart2P: { className: "font" } };
      if (name === "./duel-artwork") return { DuelArtwork: "DuelArtwork" };
      if (name === "./auth.css") return {};
      if (name === "lucide-react" || name.startsWith("@/components/ui/")) return new Proxy({}, { get: (_, key) => key });
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  function render() { cursor = 0; return exports.AuthCard(); }
  function input(id, value) {
    find(render(), (node) => node.props.id === id).props.onChange({ target: { value } });
  }
  return {
    requests, render, input,
    signup(email) {
      find(render(), (node) => node.type === "button" && node.props.children === "Sign up").props.onClick();
      input("signup-username", "email_test"); input("signup-email", email); input("signup-password", "test-password");
      return find(render(), (node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    },
    alert: () => find(render(), (node) => node.props.role === "alert")?.props.children,
    status: () => find(render(), (node) => node.props.role === "status")?.props.children,
  };
}

test("all email domains reach Supabase so private allowlist exceptions can work", async () => {
  for (const email of signupEmails) {
    const h = form(); await h.signup(email);
    assert.equal(h.requests.length, 1, email);
    assert.equal(h.requests[0].email, email);
    assert.equal(h.alert(), undefined);
    assert.match(h.status(), /Account created/);
  }
});

test("database refusals show one friendly message without raw errors or allowlist details", async () => {
  for (const error of [
    { code: "unexpected_failure", message: "Database error saving new user" },
    { code: "23514", message: "Please use your VSU student email." },
  ]) {
    for (const email of signupEmails) {
      const h = form({ error }); await h.signup(email);
      assert.equal(h.requests.length, 1);
      assert.equal(h.alert(), "Please use your VSU student email.");
      assert.equal(h.status(), undefined);
    }
  }
});

test("other signup failures keep friendly messages and never display server error text", async () => {
  for (const [error, expected] of [
    [{ code: "over_request_rate_limit", message: "private internal rate details" }, "Too many attempts. Please try again later."],
    [{ code: "weak_password", message: "private password details" }, "Password must be at least 8 characters long."],
    [{ code: "unknown", message: "private internal SQL details" }, "Something went wrong. Please try again."],
    [new Error("private network details"), "Something went wrong. Please try again."],
  ]) {
    const h = form(error instanceof Error ? error : { error }); await h.signup("name@gmail.com");
    assert.equal(h.alert(), expected);
  }
});

test("existing non-VSU accounts still reach password login", async () => {
  const h = form(); h.input("login-email", "legacy@gmail.com"); h.input("login-password", "test-password");
  await find(h.render(), (node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].email, "legacy@gmail.com");
  assert.equal(h.alert(), undefined);
});
