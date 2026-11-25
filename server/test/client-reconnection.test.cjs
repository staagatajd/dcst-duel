/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness uses cjs. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// No browser, environment files, running server, or network requests are used.
const project = path.resolve(__dirname, "../..");
const compile = (file) => ts.transpileModule(fs.readFileSync(path.join(project, file), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const lobbyCode = compile("components/lobby-ui.tsx");
const authCardCode = compile("components/auth-card.tsx");
const matchCode = compile("components/match-screen.tsx");
const socketCode = compile("lib/socket.ts");
const clientErrors = {};
vm.runInNewContext(compile("server/src/client-errors.ts"), { exports: clientErrors });
const flush = () => new Promise(setImmediate);

function socketMock() {
  const listeners = new Map();
  return {
    connected: false, disconnected: true, connectCalls: 0, auth: () => {},
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(callback);
    },
    off(event, callback) { listeners.get(event)?.delete(callback); },
    receive(event, data) {
      if (event === "connect") { this.connected = true; this.disconnected = false; }
      if (event === "disconnect") { this.connected = false; this.disconnected = true; }
      for (const callback of listeners.get(event) ?? []) callback(data);
    },
    connect() { this.connectCalls++; },
    disconnect() { this.connected = false; this.disconnected = true; },
    sent: [],
    emit(event, data) { this.sent.push({ event, data }); },
  };
}

function authMock() {
  const listeners = new Set();
  const session = { access_token: "test-placeholder" };
  return {
    session, signOutCalls: 0,
    async getSession() { return { data: { session: this.session } }; },
    notify(event, nextSession) {
      this.session = nextSession;
      for (const callback of listeners) callback(event, nextSession);
    },
    onAuthStateChange(callback) {
      listeners.add(callback);
      callback("INITIAL_SESSION", this.session);
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    },
    async signOut() {
      this.signOutCalls++;
      this.notify("SIGNED_OUT", null);
      return { error: null };
    },
    async signInWithPassword() {
      this.notify("SIGNED_IN", session);
      return { error: null };
    },
    get listenerCount() { return listeners.size; },
  };
}

function renderer(code, component, initialProps, auth = authMock()) {
  const socket = socketMock(), timers = new Map(), slots = [], effects = [], toasts = [];
  let now = 1000, cursor = 0, nextTimer = 1, props = initialProps;
  const router = { visits: [], refreshes: 0,
    push(url) { this.visits.push(url); }, replace(url) { this.visits.push(url); },
    refresh() { this.refreshes++; } };
  const supabase = { auth };
  const element = (type, props, key) => ({ type, props: props ?? {}, key });
  const schedule = (callback, delay, repeat) => {
    const id = nextTimer++;
    timers.set(id, { callback, delay, repeat });
    return id;
  };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value) => {
        slots[index] = typeof value === "function" ? value(slots[index]) : value;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback(callback) { return callback; },
    useEffect(callback, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || !deps || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        effects.push(() => {
          previous?.cleanup?.();
          slots[index] = { deps, cleanup: callback() };
        });
      }
    },
  };
  const toast = Object.assign(() => {}, {
    error: (message) => toasts.push({ error: message }),
    success: (message, options) => toasts.push({ message, ...options }),
  });
  const exports = {};
  vm.runInNewContext(code, {
    exports, performance: { now: () => now },
    setTimeout: (callback, delay) => schedule(callback, delay, false),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (callback, delay) => schedule(callback, delay, true),
    clearInterval: (id) => timers.delete(id),
    require(name) {
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element };
      if (name === "react") return react;
      if (name === "next/navigation") return { useRouter: () => router };
      if (name === "next/link") return { default: "Link" };
      if (name === "lucide-react") return new Proxy({}, { get: (_, name) => name });
      if (name === "@/lib/supabase/client") return { createClient: () => supabase };
      if (name === "@/lib/socket") return { socket };
      if (name === "@/server/src/client-errors") return clientErrors;
      if (name === "sonner") return { toast };
      if (name === "@/lib/fonts") return { pressStart2P: { className: "font" } };
      if (name === "@/lib/match-clock") return {
        captureMatchDeadline: (endsAt, serverNow) => now + Math.max(0, endsAt - serverNow),
        remainingMatchMs: (deadline) => Math.max(0, deadline - now),
      };
      if (name === "@/components/match-screen") return { MatchScreen: "MatchScreen" };
      if (name === "@/components/result-screen") return { ResultScreen: "ResultScreen" };
      if (name === "@/components/code-editor") return { CodeEditor: "CodeEditor" };
      if (name === "@/components/submission-results") return {
        LANGUAGE_LABELS: { c: "C", cpp: "C++", java: "Java", python: "Python" },
        SubmissionResults: "SubmissionResults",
      };
      if (name === "./duel-artwork") return { DuelArtwork: "DuelArtwork" };
      if (name === "./auth.css") return {};
      if (name === "@/components/arena-ui") return { PlayerBadge: "PlayerBadge", initials: () => "ME" };
      if (name === "./lobby-ui.css") return {};
      if (name === "@/components/ui/sonner") return { Toaster: "Toaster" };
      if (name.startsWith("@/components/ui/")) return new Proxy({}, { get: (_, key) => key });
      throw new Error(`Unexpected test import: ${name}`);
    },
  });
  function render(nextProps = props) {
    props = nextProps;
    cursor = 0;
    const tree = exports[component](props);
    while (effects.length) effects.shift()();
    return tree;
  }
  function unmount() { for (const slot of slots) slot?.cleanup?.(); }
  // Activity removes effects while preserving state and refs across navigation.
  function hide() {
    slots.forEach((slot, index) => {
      if (slot?.deps) { slot.cleanup?.(); slots[index] = undefined; }
    });
  }
  function advance(ms) {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (!timers.has(id)) continue;
      if (!timer.repeat) timers.delete(id);
      timer.callback();
    }
  }
  return { socket, timers, router, toasts, auth, render, unmount, hide, advance, now: () => now };
}

function find(tree, predicate) {
  if (Array.isArray(tree)) {
    for (const child of tree) { const found = find(child, predicate); if (found) return found; }
  } else if (tree && typeof tree === "object") {
    if (predicate(tree)) return tree;
    if (tree.type?.name === "LobbyHeader") return find(tree.type(tree.props), predicate);
    return find(tree.props?.children, predicate);
  }
}

const logoutButton = (h) => find(h.render(), (node) => node.type === "button" &&
  find(node.props.children, (child) => ["Log out", "Logging out…"].includes(child.props.children)));
const lobbyProps = { username: "me", wins: 0, losses: 0 };

test("logout/login cycles restore idle state even when Activity preserves the lobby", async () => {
  const auth = authMock();
  auth.session = null;
  const lobby = renderer(lobbyCode, "LobbyUI", lobbyProps, auth);
  const login = renderer(authCardCode, "AuthCard", {}, auth);
  async function logIn() {
    let tree = login.render();
    find(tree, (node) => node.props.id === "login-email").props.onChange({ target: { value: "test@example.com" } });
    find(tree, (node) => node.props.id === "login-password").props.onChange({ target: { value: "test-password" } });
    tree = login.render();
    await find(tree, (node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    assert.equal(login.router.visits.at(-1), "/lobby");
  }
  await logIn();
  for (let cycle = 0; cycle < 3; cycle++) {
    const button = logoutButton(lobby);
    assert.equal(button.props.disabled, false);
    assert.ok(find(button, (node) => node.props.children === "Log out"));
    const logout = button.props.onClick();
    await logout;
    assert.equal(logoutButton(lobby), undefined);
    assert.equal(lobby.router.visits.at(-1), "/");
    assert.equal(lobby.socket.connected, false);
    lobby.hide();
    assert.equal(auth.listenerCount, 0);
    await logIn();
    lobby.render(); // INITIAL_SESSION restores auth on the preserved page.
    assert.equal(logoutButton(lobby).props.disabled, false);
    assert.equal(auth.listenerCount, 1);
  }
  lobby.unmount();
  const refreshed = renderer(lobbyCode, "LobbyUI", lobbyProps, auth);
  assert.equal(logoutButton(refreshed).props.disabled, false);
  refreshed.unmount();
  auth.session = null;
  const signedOut = renderer(lobbyCode, "LobbyUI", lobbyProps, auth);
  signedOut.render();
  assert.equal(logoutButton(signedOut), undefined);
  signedOut.unmount(); login.unmount();
  await flush();
});

test("pending logout shows loading and rejects duplicate requests before a rerender", async () => {
  const h = renderer(lobbyCode, "LobbyUI", lobbyProps);
  let finish;
  h.auth.signOut = () => {
    h.auth.signOutCalls++;
    return new Promise((resolve) => { finish = resolve; });
  };
  const button = logoutButton(h);
  const pending = button.props.onClick();
  await button.props.onClick();
  assert.equal(h.auth.signOutCalls, 1);
  const busy = logoutButton(h);
  assert.equal(busy.props.disabled, true);
  assert.ok(find(busy, (node) => node.props.children === "Logging out…"));
  assert.equal(h.router.visits.length, 0);
  h.auth.notify("SIGNED_OUT", null);
  assert.equal(logoutButton(h), undefined);
  h.hide(); // Navigation can hide the lobby before signOut resolves.
  finish({ error: null });
  await pending;
  await h.auth.signInWithPassword();
  h.render();
  assert.equal(logoutButton(h).props.disabled, false);
  h.unmount();
});

for (const failure of ["returned", "thrown", "session removed"]) {
  test(`logout recovers from a ${failure} error without exposing raw errors`, async () => {
    const h = renderer(lobbyCode, "LobbyUI", lobbyProps);
    h.auth.signOut = async () => {
      const error = new Error("private upstream details");
      if (failure === "thrown") throw error;
      // Installed auth-js removes the session even for some returned errors.
      if (failure === "session removed") h.auth.notify("SIGNED_OUT", null);
      return { error };
    };
    await logoutButton(h).props.onClick();
    assert.equal(h.toasts[0].error, clientErrors.GENERIC_CLIENT_ERROR);
    if (failure === "session removed") {
      assert.equal(logoutButton(h), undefined);
      assert.equal(h.router.visits.at(-1), "/");
      h.auth.notify("SIGNED_IN", { access_token: "new-placeholder" });
    } else {
      assert.equal(h.router.visits.length, 0);
    }
    assert.equal(logoutButton(h).props.disabled, false);
    h.auth.signOut = authMock().signOut;
    await logoutButton(h).props.onClick();
    assert.equal(logoutButton(h), undefined);
    h.unmount();
  });
}

test("external SIGNED_OUT removes authenticated actions and refreshes the route", () => {
  const h = renderer(lobbyCode, "LobbyUI", lobbyProps);
  assert.ok(logoutButton(h));
  h.auth.notify("SIGNED_OUT", null);
  assert.equal(logoutButton(h), undefined);
  assert.equal(h.router.visits.at(-1), "/");
  assert.equal(h.router.refreshes, 1);
  h.unmount();
  assert.equal(h.auth.listenerCount, 0);
});

test("auth initialization waits for a handshake; each connection uses the latest token", async () => {
  const socket = socketMock();
  let token = "first-placeholder", requests = 0, clients = 0, fail = false;
  vm.runInNewContext(socketCode, {
    exports: {}, process: { env: {} },
    require(name) {
      if (name === "socket.io-client") return { io: () => socket };
      if (name === "@/lib/supabase/client") return { createClient: () => { clients++; return { auth: {
        async getSession() { requests++; if (fail) throw new Error("unavailable"); return { data: { session: { access_token: token } } }; },
      } }; } };
      throw new Error("Unexpected import");
    },
  });
  assert.equal(clients, 0);
  assert.equal(requests, 0);
  const authenticate = () => new Promise((resolve) => socket.auth(resolve));
  assert.equal((await authenticate()).token, token);
  token = "second-placeholder";
  assert.equal((await authenticate()).token, token);
  assert.equal(requests, 2);
  assert.equal(clients, 2);
  fail = true;
  assert.equal((await authenticate()).token, undefined);
});

test("duplicate connections retry 15 times at three-second intervals before a fatal banner", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  const auth = h.socket.auth;
  h.render(); await flush();
  assert.equal(h.socket.auth, auth);
  assert.equal(h.socket.connectCalls, 1);
  for (let retry = 0; retry < 15; retry++) {
    h.socket.receive("connect_error", new Error("Already connected in another tab"));
    assert.equal(h.timers.size, 1);
    assert.equal([...h.timers.values()][0].delay, 3000);
    assert.equal(find(h.render(), (node) => node.props.children === "You are already connected in another tab."), undefined);
    h.advance(3000);
  }
  assert.equal(h.socket.connectCalls, 16);
  h.socket.receive("connect_error", new Error("Already connected in another tab"));
  assert.ok(find(h.render(), (node) => node.props.children === "You are already connected in another tab."));
  assert.equal(h.timers.size, 0);
  h.unmount();
});

test("successful reconnect resets retries; unmount and unauthorized errors cancel retries", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush();
  h.socket.receive("connect_error", new Error("Already connected in another tab"));
  h.socket.receive("connect");
  assert.equal(h.timers.size, 0);
  h.socket.receive("disconnect");
  h.socket.receive("connect_error", new Error("Already connected in another tab"));
  assert.equal(h.timers.size, 1);
  h.socket.receive("connect_error", new Error("Unauthorized"));
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.router.visits, ["/"]);
  h.socket.receive("connect_error", new Error("Already connected in another tab"));
  const before = h.socket.connectCalls;
  h.unmount(); h.advance(3000);
  assert.equal(h.socket.connectCalls, before);
});

test("retryable backend recovery errors reconnect automatically until initialization succeeds", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush();
  const error = Object.assign(new Error("Matchmaking is recovering. Please try again shortly."), { data: { retryable: true } });
  h.socket.receive("connect_error", error);
  assert.equal(h.timers.size, 1); assert.equal([...h.timers.values()][0].delay, 3000);
  h.advance(3000); assert.equal(h.socket.connectCalls, 2);
  h.socket.receive("connect_error", error);
  h.socket.receive("connect"); assert.equal(h.timers.size, 0);
  h.unmount();
});

test("replayed match payloads rebuild the arena with the original deadline and restored opponent notices", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush();
  const payload = { roomCode: "ABCDEF", roundId: "current-match", roundNumber: 1, endsAt: 900000, serverNow: 100000,
    problem: { title: "Problem", description: "Public statement", samples: [] } };
  h.socket.receive("room-state", { roomCode: "ABCDEF", status: "playing", hostUsername: "me", players: [{ username: "me" }, { username: "other" }] });
  h.socket.receive("match-starting", payload);
  const first = find(h.render(), (node) => node.type === "MatchScreen");
  assert.equal(first.props.matchData.clientDeadline, 801000);
  assert.equal(first.props.opponentUsername, "other");
  h.advance(5000);
  h.socket.receive("match-starting", { ...payload, serverNow: 105000 });
  h.socket.receive("opponent-disconnected", { seconds: 12 });
  const replay = find(h.render(), (node) => node.type === "MatchScreen");
  assert.equal(replay.key, first.key);
  assert.equal(replay.props.matchData.endsAt, payload.endsAt);
  assert.equal(replay.props.matchData.clientDeadline, first.props.matchData.clientDeadline);
  assert.equal(replay.props.opponentDisconnectDeadline, h.now() + 12000);
  h.socket.receive("opponent-reconnected");
  assert.equal(find(h.render(), (node) => node.type === "MatchScreen").props.opponentDisconnectDeadline, null);
  assert.equal(h.toasts[0].message, "Opponent reconnected.");
  assert.equal(h.toasts[0].duration, 3000);
  h.unmount();
});

test("the match screen counts down the opponent grace period and removes the banner on return", () => {
  const props = { matchData: { problem: { title: "Problem", description: "Public statement", samples: [] }, clientDeadline: 901000 },
    onLeave() {}, myUsername: "me", myWins: 0, myLosses: 0, opponentUsername: "other", opponentDisconnectDeadline: 26000 };
  const h = renderer(matchCode, "MatchScreen", props);
  h.render();
  assert.ok(find(h.render(), (node) => node.props.children === "Opponent disconnected. They have 25 seconds to come back."));
  h.advance(5000);
  assert.ok(find(h.render(), (node) => node.props.children === "Opponent disconnected. They have 20 seconds to come back."));
  h.advance(20000);
  assert.ok(find(h.render(), (node) => node.props.children === "Opponent disconnected. Waiting for the match result."));
  const tree = h.render({ ...props, opponentDisconnectDeadline: null });
  assert.equal(find(tree, (node) => node.props.role === "status"), undefined);
  h.unmount(); assert.equal(h.timers.size, 0);
});

test("the public browser loads live snapshots, joins without a code, and recovers from a lost slot", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush(); h.socket.receive("connect");
  assert.ok(h.socket.sent.some((e) => e.event === "rooms:get"));
  assert.ok(find(h.render(), (n) => n.props.children?.includes?.("Loading public rooms…")));
  h.socket.receive("rooms:list", [{ roomCode: "PUBLIC", hostUsername: "host", mode: "Race", playerCount: 1 }]);
  let button = find(h.render(), (n) => n.props["aria-label"] === "Join room PUBLIC");
  assert.ok(button); button.props.onClick();
  assert.equal(h.socket.sent.at(-1).event, "join-public-room");
  assert.equal(h.socket.sent.at(-1).data.roomCode, "PUBLIC");
  button = find(h.render(), (n) => n.props["aria-label"] === "Join room PUBLIC");
  assert.equal(button.props.disabled, true);
  h.socket.receive("room-error", "Room is full or no longer available");
  h.socket.receive("rooms:list", []);
  assert.ok(find(h.render(), (n) => n.props.children === "No public rooms yet. Create one to invite a challenger."));
  assert.ok(find(h.render(), (n) => n.props.role === "alert" && n.props.children === "Room is full or no longer available"));
  h.socket.receive("disconnect");
  assert.ok(find(h.render(), (n) => n.props.children === "Offline. Rooms will update when you reconnect."));
  h.socket.receive("connect");
  assert.equal(h.socket.sent.filter((e) => e.event === "rooms:get").length, 2);
  h.unmount();
});

test("the visibility selector defaults to private and sends the chosen public setting", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush(); h.socket.receive("connect");
  let tree = h.render();
  assert.equal(find(tree, (n) => n.type === "input" && n.props.value === "private").props.checked, true);
  find(tree, (n) => n.type === "input" && n.props.value === "public").props.onChange();
  tree = h.render();
  find(tree, (n) => n.props.children === "Create room" && n.props.onClick).props.onClick();
  assert.equal(h.socket.sent.at(-1).event, "create-room");
  assert.equal(h.socket.sent.at(-1).data.visibility, "public");
  h.unmount();
});

test("the lobby masks unrecognized room errors in inline messages and toasts while preserving known guidance", async () => {
  const h = renderer(lobbyCode, "LobbyUI", { username: "me", wins: 0, losses: 0 });
  h.render(); await flush(); h.socket.receive("connect");
  h.socket.receive("room-error", "private SQL text from an unexpected server failure");
  assert.ok(find(h.render(), (node) => node.props.role === "alert" && node.props.children === clientErrors.GENERIC_CLIENT_ERROR));
  h.socket.receive("rooms:error", { message: "private discovery error" });
  assert.ok(find(h.render(), (node) => node.props.role === "alert" && node.props.children === clientErrors.GENERIC_CLIENT_ERROR));
  h.socket.receive("rooms:error", "Room discovery is temporarily unavailable. Retrying…");
  assert.ok(find(h.render(), (node) => node.props.children === "Room discovery is temporarily unavailable. Retrying…"));
  h.socket.receive("room-state", { roomCode: "ABCDEF", status: "waiting", hostUsername: "me", players: [{ username: "me" }] });
  h.render();
  h.socket.receive("room-error", "private SQL text");
  assert.equal(h.toasts.at(-1).error, clientErrors.GENERIC_CLIENT_ERROR);
  for (const message of ["Too many attempts. Wait a minute.", "The judge is busy. Try again in a few seconds.", "Room is full or no longer available"]) {
    h.socket.receive("room-error", message);
    assert.equal(h.toasts.at(-1).error, message);
  }
  h.unmount();
});
