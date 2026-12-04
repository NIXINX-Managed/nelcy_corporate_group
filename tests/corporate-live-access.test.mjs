import assert from "node:assert/strict";
import test from "node:test";
import { initializeApp, deleteApp } from "firebase/app";
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDocFromServer,
  getDocsFromServer, getFirestore, onSnapshot, serverTimestamp, setDoc,
  setLogLevel, terminate, updateDoc,
} from "firebase/firestore";

// Synthetic fixtures only. This script must never connect to a real project.
const projectId = "demo-nelcy";
const orgId = `live-access-fdv-${process.pid}`;
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080").split(":");
const port = Number(portText);
assert.ok(["127.0.0.1", "localhost"].includes(host) && Number.isInteger(port),
  "Run this test against the local Firestore emulator only");
const root = `http://${host}:${port}/v1/projects/${projectId}/databases/(default)/documents/`;
const base = `organizations/${orgId}`;
const clients = [];
setLogLevel("silent");

function client(uid) {
  const app = initializeApp({ projectId, apiKey: "demo-key", appId: "demo-live-access" },
    `live-access-${uid ?? "anonymous"}`);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, host, port, uid ? { mockUserToken: { sub: uid } } : undefined);
  clients.push({ app, db });
  return db;
}
function field(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return { integerValue: String(value) };
  return { stringValue: String(value) };
}
async function seed(path, data) {
  const response = await fetch(root + path, {
    method: "PATCH",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields: Object.fromEntries(
      Object.entries(data).map(([key, value]) => [key, field(value)]),
    ) }),
  });
  assert.ok(response.ok, `Emulator seed failed: ${path} (${response.status})`);
}
const lease = (overrides = {}) => ({
  active: true, appId: "corporate", environment: "production",
  expiresAt: new Date(Date.now() + 300_000), ...overrides,
});
const denied = (promise) => assert.rejects(promise, (error) => error.code === "permission-denied");
const entity = (uid) => ({
  name: "Synthetic live-access company", type: "company", active: true,
  createdAt: serverTimestamp(), createdBy: uid,
});

test("live revocation remains observable while business access stays protected", { timeout: 60_000 }, async (t) => {
  const admin = client("live-admin"), editor = client("live-editor"), viewer = client("live-viewer");
  const outsider = client("live-outsider"), invalid = client("live-invalid");
  const otherOrg = client("live-other-org"), anonymous = client();
  const access = (db) => doc(db, base, "nixinxControl", "access");
  let unsubscribe;
  try {
    await Promise.all([
      ...["admin", "editor", "viewer"].map((role) =>
        seed(`${base}/members/live-${role}`, { role })),
      seed(`${base}/members/live-invalid`, { role: "suspended-guest" }),
      seed("organizations/live-other-org/members/live-other-org", { role: "admin" }),
      seed(`${base}/nixinxControl/access`, lease()),
      seed(`${base}/nixinxControl/private`, { active: true }),
      seed(`${base}/entities/existing`, { name: "Preserved fixture", type: "company", active: true }),
    ]);

    await t.test("admin, editor and viewer can get the neutral access document", async () => {
      for (const db of [admin, editor, viewer]) {
        assert.equal((await getDocFromServer(access(db))).data().active, true);
      }
    });
    await t.test("anonymous, non-member, invalid-role and other-organization users cannot observe it", async () => {
      for (const db of [anonymous, outsider, invalid, otherOrg]) {
        await denied(getDocFromServer(access(db)));
      }
    });
    await t.test("members cannot list access documents or read a different control document", async () => {
      await denied(getDocsFromServer(collection(admin, base, "nixinxControl")));
      await denied(getDocFromServer(doc(admin, base, "nixinxControl", "private")));
    });
    await t.test("even admins cannot create, replace, update or delete the server-owned lease", async () => {
      await denied(setDoc(doc(admin, base, "nixinxControl", "new"), lease()));
      await denied(setDoc(access(admin), lease()));
      await denied(updateDoc(access(admin), { active: false }));
      await denied(deleteDoc(access(admin)));
    });
    await t.test("an active lease permits existing data and valid editor writes", async () => {
      assert.equal((await getDocFromServer(doc(editor, base, "entities", "existing"))).data().name, "Preserved fixture");
      await setDoc(doc(editor, base, "entities", "before-suspension"), entity("live-editor"));
    });

    await t.test("one live listener receives a server transition from active to revoked", async () => {
      let resolveActive, resolveRevoked, rejectActive, rejectRevoked;
      const active = new Promise((resolve, reject) => { resolveActive = resolve; rejectActive = reject; });
      const revoked = new Promise((resolve, reject) => { resolveRevoked = resolve; rejectRevoked = reject; });
      // Attach immediately so either listener failure cannot become an unhandled rejection.
      const completed = Promise.all([active, revoked]);
      void completed.catch(() => undefined);
      const observed = [];
      const timer = setTimeout(() => {
        rejectActive(new Error("No active server snapshot"));
        rejectRevoked(new Error("Revocation did not reach the listener"));
      }, 10_000);
      unsubscribe = onSnapshot(access(viewer), { includeMetadataChanges: true }, (snapshot) => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        observed.push(snapshot.data()?.active);
        if (snapshot.data()?.active === true) resolveActive();
        if (snapshot.data()?.active === false) resolveRevoked();
      }, (error) => { rejectActive(error); rejectRevoked(error); });
      try {
        await active;
        await seed(`${base}/nixinxControl/access`, lease({ active: false }));
        await completed;
        assert.equal(observed[0], true);
        assert.ok(observed.indexOf(false) > observed.indexOf(true));
      } finally {
        clearTimeout(timer);
        unsubscribe();
        unsubscribe = undefined;
      }
    });
    await t.test("revoked members still read status but cannot read, list or write business data", async () => {
      for (const db of [admin, editor, viewer]) {
        assert.equal((await getDocFromServer(access(db))).data().active, false);
        await denied(getDocFromServer(doc(db, base, "entities", "existing")));
        await denied(getDocsFromServer(collection(db, base, "entities")));
      }
      await denied(setDoc(doc(editor, base, "entities", "after-suspension"), entity("live-editor")));
      await denied(updateDoc(doc(editor, base, "entities", "before-suspension"), { name: "Blocked change" }));
      await denied(getDocFromServer(access(outsider)));
    });
    await t.test("an expired lease remains observable and cannot authorize business access", async () => {
      await seed(`${base}/nixinxControl/access`, lease({ expiresAt: new Date(Date.now() - 1_000) }));
      assert.equal((await getDocFromServer(access(viewer))).data().active, true);
      await denied(getDocFromServer(doc(viewer, base, "entities", "existing")));
      await denied(setDoc(doc(editor, base, "entities", "after-expiration"), entity("live-editor")));
    });
    await t.test("reactivation restores authorized access and leaves existing information intact", async () => {
      await seed(`${base}/nixinxControl/access`, lease());
      assert.equal((await getDocFromServer(doc(editor, base, "entities", "existing"))).data().name, "Preserved fixture");
      assert.equal((await getDocFromServer(doc(editor, base, "entities", "before-suspension"))).data().name,
        "Synthetic live-access company");
    });
  } finally {
    unsubscribe?.();
    await Promise.all(clients.map(async ({ app, db }) => { await terminate(db); await deleteApp(app); }));
  }
});
