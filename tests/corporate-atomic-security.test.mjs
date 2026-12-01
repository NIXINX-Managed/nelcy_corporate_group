import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase/app";
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc,
  writeBatch, serverTimestamp, terminate,
} from "firebase/firestore";

const projectId = "demo-nelcy";
const orgId = "atomic-fdv";
const uid = "auditor-operator";
const em = process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080";
const [host, portText] = em.split(":");
const port = Number(portText);
assert.ok(host && Number.isInteger(port), "The Firestore emulator must be running");
const root = "http://" + host + ":" + port + "/v1/projects/" + projectId + "/databases/(default)/documents/";
const app = initializeApp({ projectId, apiKey: "demo-key", appId: "demo-atomic-integrity" }, "fdv-atomic-test");
const db = getFirestore(app);
connectFirestoreEmulator(db, host, port, { mockUserToken: { sub: uid } });

function field(value) {
  if (value === null) return { nullValue: "NULL_VALUE" };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return { integerValue: String(value) };
  return { stringValue: String(value) };
}
async function seed(path, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([name, value]) => [name, field(value)]));
  const response = await fetch(root + path, {
    method: "PATCH",
    headers: { "Authorization": "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!response.ok) throw new Error("Emulator seed failed: " + path + ": " + response.status + " " + await response.text());
}
const basePath = "organizations/" + orgId;
const originalDoc = (id) => doc(db, basePath, "movements", id);
const makeOriginal = () => ({
  date: "2026-11-30", kind: "cost", fromEntityId: "cat", toEntityId: null,
  categoryId: "payroll", loanId: null, counterparty: "Payroll",
  description: "Paid with personal money", amountCents: 22000, taxCents: 0,
  paidByEntityId: "nelcy", createdAt: new Date("2026-11-30T14:00:00Z"), createdBy: uid,
});
const reimbursement = (originalId) => ({
  date: "2026-11-30", kind: "reimbursement", fromEntityId: "cat", toEntityId: "nelcy",
  categoryId: null, loanId: null, reimbursedMovementId: originalId,
  counterparty: "Nelcy", description: "Full repayment", amountCents: 22000, taxCents: 0,
  createdBy: uid, createdAt: serverTimestamp(),
});
function auditSnapshot(source, revision = 0, reason = "") {
  const fields = ["customerId", "paidByEntityId", "fundingEntityId", "reimbursedMovementId", "supplierId",
    "fromAccountId", "toAccountId", "paymentMethodId", "movementTypeId"];
  return {
    date: source.date, kind: source.kind,
    fromEntityId: source.fromEntityId, toEntityId: source.toEntityId,
    categoryId: source.categoryId, loanId: source.loanId,
    counterparty: source.counterparty, description: source.description,
    amountCents: source.amountCents, taxCents: source.taxCents,
    ...Object.fromEntries(fields.map(k => [k, source[k] ?? ""])),
    voided: Boolean(reason), voidReason: reason, revision,
  };
}
async function auditVoid(originalId, withReimbursement) {
  const ref = originalDoc(originalId);
  const old = makeOriginal(), reason = "Void after reimbursement request";
  const batch = writeBatch(db);
  const updated = { voided: true, voidReason: reason, revision: 1,
    updatedBy: uid, updatedAt: serverTimestamp() };
  if (withReimbursement) batch.set(originalDoc("reimb_" + originalId), reimbursement(originalId));
  batch.update(ref, updated);
  batch.set(doc(ref, "audit", "r1"), {
    action: "void", reason, revision: 1, createdBy: uid, createdAt: serverTimestamp(),
    before: auditSnapshot(old), after: auditSnapshot({ ...old, ...updated }, 1, reason),
  });
  return batch.commit();
}
try {
  const now = Date.now();
  await seed(basePath + "/nixinxControl/access", {
    active: true, appId: "corporate", environment: "production",
    expiresAt: new Date(now + 3600_000),
  });
  await seed(basePath + "/members/" + uid, { role: "editor" });
  await seed(basePath + "/entities/cat", { name: "Cataleya", active: true, type: "company" });
  await seed(basePath + "/entities/nelcy", { name: "Nelcy", active: true, type: "personal" });
  await seed(basePath + "/categories/payroll", { name: "Payroll", active: true, kind: "cost" });
  await seed(basePath + "/categories/utilities", { name: "Utilities", active: true, kind: "personal_expense" });
  await seed(basePath + "/paymentAccounts/td-cataleya", { name: "TD", active: true, companyId: "cat" });
  await seed(basePath + "/paymentAccounts/rbc-cataleya", { name: "RBC", active: true, companyId: "cat" });
  await seed(basePath + "/paymentAccounts/td-inactive", { name: "TD", active: false, companyId: "cat" });
  const personal=(id,accountId)=>setDoc(originalDoc(id), {
    date: "2026-12-01", kind: "personal_expense", fromEntityId: "nelcy", toEntityId: null,
    categoryId: "utilities", loanId: null, counterparty: "Utilities", description: "Direct TD payment",
    amountCents: 6000, taxCents: 0, fundingEntityId: "cat", fromAccountId: accountId,
    createdAt: serverTimestamp(), createdBy: uid,
  });
  await personal("personal-from-cataleya-td","td-cataleya");
  assert.ok((await getDoc(originalDoc("personal-from-cataleya-td"))).exists(),
    "Valid personal expenses may be funded from Cataleya TD");
  await assert.rejects(personal("personal-from-inactive-td","td-inactive"),
    error => error?.code === "permission-denied",
    "Inactive TD accounts cannot fund new personal expenses");
  await assert.rejects(personal("personal-from-cataleya-rbc","rbc-cataleya"),
    error => error?.code === "permission-denied",
    "Other company accounts must never be accepted as TD");

  for (const id of ["reimb-good", "audit-good", "atomic-attack"]) {
    await seed(basePath + "/movements/" + id, makeOriginal());
  }

  // Positive control: a reimbursement alone must be permitted.
  await setDoc(originalDoc("reimb_reimb-good"), reimbursement("reimb-good"));
  assert.ok((await getDoc(originalDoc("reimb_reimb-good"))).exists(), "Valid reimbursement must be saved");

  // Positive control: an audited void alone must be permitted.
  await auditVoid("audit-good", false);
  assert.equal((await getDoc(originalDoc("audit-good"))).data().voided, true);

  // Atomic exploit: one commit creates the reimbursement and voids its original.
  await assert.rejects(auditVoid("atomic-attack", true),
    error => error?.code === "permission-denied",
    "Atomic refund+void must be rejected by the post-batch invariants");
  assert.equal((await getDoc(originalDoc("atomic-attack"))).data().voided ?? false, false,
    "Denied atomic batch must not alter the original");
  assert.equal((await getDoc(originalDoc("reimb_atomic-attack"))).exists(), false,
    "Denied atomic batch must not create reimbursement");
  console.log("PASS: independent reimbursement permitted, independent audited void permitted, atomic exploit denied");
} finally {
  await terminate(db);
  await deleteApp(app);
}
