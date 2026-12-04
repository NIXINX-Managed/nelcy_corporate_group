"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  addDoc, collection, doc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp,
  type DocumentData,
} from "firebase/firestore";
import {
  GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut,
  type User,
} from "firebase/auth";
import {
  type Category, type Customer, type Entity, type EntityType,
  type Movement, type MovementKind, type UserRole, type PaymentAccount, type PaymentMethod, type MovementType, type Supplier,
  cataleyaTdAccounts, categoriesLabels, centsToMoney, dollarsToCents, expenseAmounts, movementLabels,
  profitability, selectedCashDelta,
} from "@/lib/finance";
import { firebaseServices, isFirebaseConfigured, organizationId } from "@/lib/firebase";
import { BulkImport } from "@/components/bulk-import";
import { CatalogImport } from "@/components/catalog-import";
import { CustomerCatalog } from "@/components/customer-catalog";
import { FinancialCatalogs } from "@/components/financial-catalogs";
import { FinancialCatalogImport } from "@/components/financial-catalog-import";
import { CustomerImport } from "@/components/customer-import";
import { WarehouseExport } from "@/components/warehouse-export";
import { MovementActions } from "@/components/movement-actions";
import { useCorporateAccess } from "@/components/corporate-access-boundary";
import { watchControlLease } from "@/lib/watch-control-lease";
import type { ControlLeaseDenialReason } from "@/lib/control-lease-monitor";

const columnPreferenceKey = (uid: string, view: string) =>
  JSON.stringify(["nelcy.history.columns.v1", organizationId, uid, view]);

function readColumnPreferences(uid: string) {
  const preferences: Record<string, string[]> = {};
  for (const view of ["all", ...Object.keys(movementLabels)]) {
    try {
      const value = JSON.parse(localStorage.getItem(columnPreferenceKey(uid, view)) ?? "null");
      if (Array.isArray(value) && value.length && value.every(column => typeof column === "string")) {
        preferences[view] = value;
      }
    } catch { /* Una preferencia ilegible conserva la vista predeterminada. */ }
  }
  return preferences;
}

type Tab = "dashboard" | "movements" | "entities" | "categories" | "customers" | "warehouse";
type Status = "loading" | "login" | "unauthorized" | "ready" | "config-error";

const dateToday = () => {
  const date = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Toronto",
  }).formatToParts(date);
  const obj = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${obj.year}-${obj.month}-${obj.day}`;
};
const pad = (month: number) => String(month).padStart(2, "0");
const yearMonth = (date: string) => date.slice(0, 7);
const monthNames = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function readDocs<T>(docs: { id: string; data: () => DocumentData }[]): T[] {
  return docs.map((item) => ({ ...item.data(), id: item.id }) as T);
}
function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : "Se produjo un error inesperado.";
}

const defaultExpenseColumns = ["Fecha", "Categoría", "Descripción del gasto", "Valor", "Fuente de pago"];

export default function Home() {
  const router = useRouter();
  const {environment, block} = useCorporateAccess();
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>(() => isFirebaseConfigured() ? "loading" : "config-error");
  const [role, setRole] = useState<UserRole | null>(null);
  const [retry, setRetry] = useState(0);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [movementTypes, setMovementTypes] = useState<MovementType[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [movementMode, setMovementMode] = useState<"single" | "bulk">("single");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState({ column: "Fecha", descending: true });
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [year, setYear] = useState("");
  const [selectedEntity, setSelectedEntity] = useState("companies");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [entityName, setEntityName] = useState("");
  const [entityType, setEntityType] = useState<EntityType>("company");
  const [entryKind, setEntryKind] = useState<MovementKind>("income");
  const [entryDate, setEntryDate] = useState("");
  const [fromEntityId, setFromEntityId] = useState("");
  const [toEntityId, setToEntityId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [loanId, setLoanId] = useState("");
  const [amount, setAmount] = useState("");
  const [netAmount, setNetAmount] = useState("");
  const [taxAmount, setTaxAmount] = useState("");
  const [fromAccountId, setFromAccountId] = useState("");
  const [toAccountId, setToAccountId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [movementTypeId, setMovementTypeId] = useState("");
  const [counterparty, setCounterparty] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [paidByEntityId, setPaidByEntityId] = useState("");
  const [reimbursedMovementId, setReimbursedMovementId] = useState("");
  const [historyView, setHistoryView] = useState("all");
  const showExpenses = historyView === "expense";
  const [columnsByView, setColumnsByView] = useState<Record<string, string[]>>({});
  const [editingColumns, setEditingColumns] = useState(false);
  const [description, setDescription] = useState("");
  const [userFolio, setUserFolio] = useState("");

  useEffect(() => {
    if (!user) return;
    // Re-run the server license check within the 30-second sandbox lease.
    const renewWhileVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const interval = window.setInterval(renewWhileVisible, 10_000);
    document.addEventListener("visibilitychange", renewWhileVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", renewWhileVisible);
    };
  }, [router, user]);

  useEffect(() => {
    if (!isFirebaseConfigured()) return;
    const { auth } = firebaseServices();
    return onAuthStateChanged(auth, (current) => {
      // Inicializar las fechas cuando Firebase confirma la sesión, no durante el prerender.
      const today = dateToday();
      setYear((previous) => previous || today.slice(0, 4));
      setEntryDate((previous) => previous || today);
      setColumnsByView(current ? readColumnPreferences(current.uid) : {});
      setUser(current);
      setStatus(current ? "loading" : "login");
      if (!current) setRole(null);
    }, (error) => { setNotice(messageFromError(error)); setStatus("login"); });
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const { db } = firebaseServices();
    const org = doc(db, "organizations", organizationId);
    const member = doc(org, "members", user.uid);
    const unsubscribers: (() => void)[] = [];
    const stop = () => {
      active = false;
      unsubscribers.splice(0).forEach(unsubscribe => unsubscribe());
    };
    const denyAccess = (reason: ControlLeaseDenialReason = "revoked") => {
      if (!active) return;
      stop();
      block(reason);
    };

    (async () => {
      try {
        const access = await getDocFromServer(member);
        if (!active) return;
        if (!access.exists() || !["admin", "editor", "viewer"].includes(access.data().role)) {
          setStatus("unauthorized");
          return;
        }
        setRole(access.data().role as UserRole);
        function subscribe<T extends { id: string }>(name: string, update: (rows: T[]) => void) {
          if (!active) return;
          const unsubscribe = onSnapshot(collection(org, name), (snap) => {
            if (active) update(readDocs<T>(snap.docs));
          }, (error) => {
            if (!active) return;
            if (error.code === "permission-denied" || error.code === "unauthenticated") {
              denyAccess();
              return;
            }
            setNotice(`Error de lectura: ${error.message}`);
          });
          if (active) unsubscribers.push(unsubscribe);
          else unsubscribe();
        }
        // Do not show or subscribe to financial data until the local permission
        // is confirmed by the server. The observer itself cannot write a lease.
        const stopLease = watchControlLease({
          db, orgId: organizationId, environment, onDenied: denyAccess,
          onAllowed: () => {
            if (!active) return;
            subscribe<Entity>("entities", setEntities);
            subscribe<Category>("categories", setCategories);
            subscribe<Customer>("customers", setCustomers);
            subscribe<Movement>("movements", setMovements);
            subscribe<PaymentAccount>("paymentAccounts", setPaymentAccounts);
            subscribe<PaymentMethod>("paymentMethods", setPaymentMethods);
            subscribe<MovementType>("movementTypes", setMovementTypes);
            subscribe<Supplier>("suppliers", setSuppliers);
            if (active) setStatus("ready");
          },
        });
        if (active) unsubscribers.push(stopLease);
        else stopLease();
      } catch (error) {
        if (error && typeof error === "object" && "code" in error &&
            (error.code === "permission-denied" || error.code === "unauthenticated")) {
          denyAccess();
          return;
        }
        if (active) { setStatus("unauthorized"); setNotice(messageFromError(error)); }
      }
    })();
    return stop;
  }, [user, retry, environment, block]);

  const canWrite = role === "admin" || role === "editor";
  const sortedEntities = useMemo(() => [...entities].sort((a, b) => a.name.localeCompare(b.name)), [entities]);
  const cataleyaTd = useMemo(()=>cataleyaTdAccounts(entities,paymentAccounts),[entities,paymentAccounts]);
  const selectedIds = useMemo(() => new Set(
    selectedEntity === "all" ? entities.map((e) => e.id) :
      selectedEntity === "companies" ? entities.filter((e) => e.type === "company").map((e) => e.id) :
        [selectedEntity]
  ), [selectedEntity, entities]);
  const filteredMovements = useMemo(() => movements
    .filter((m) => !m.voided && m.date.startsWith(`${year}-`) && (
      (m.fromEntityId !== null && selectedIds.has(m.fromEntityId)) ||
      (m.toEntityId !== null && selectedIds.has(m.toEntityId)) ||
      (Boolean(m.paidByEntityId) && selectedIds.has(m.paidByEntityId!)) ||
      (Boolean(m.fundingEntityId) && selectedIds.has(m.fundingEntityId!))
    ))
    .sort((a, b) => b.date.localeCompare(a.date)), [movements, year, selectedIds]);
  const finance = useMemo(() => profitability(filteredMovements, selectedIds), [filteredMovements, selectedIds]);
  const cashChange = useMemo(() => filteredMovements.reduce((sum, m) =>
    sum + selectedCashDelta(m, selectedIds), 0), [filteredMovements, selectedIds]);
  const months = useMemo(() => monthNames.map((label, index) => {
    const list = filteredMovements.filter((m) => yearMonth(m.date) === `${year}-${pad(index + 1)}`);
    const profit = profitability(list, selectedIds);
    return { label, ...profit, cash: list.reduce((sum, m) => sum + selectedCashDelta(m, selectedIds), 0) };
  }), [filteredMovements, selectedIds, year]);
  const categoryAnnual = useMemo(() => {
    const result = new Map<string, { categoryId: string; kind: "income" | "cost" | "expense"; values: number[]; total: number }>();
    for (const m of filteredMovements) {
      if (!(m.kind === "income" || m.kind === "cost" || m.kind === "expense") || !m.categoryId) continue;
      const relevantId = m.kind === "income" ? m.toEntityId : m.fromEntityId;
      if (!relevantId || !selectedIds.has(relevantId)) continue;
      const index = Number(m.date.slice(5, 7)) - 1;
      if (index < 0 || index > 11) continue;
      const key = `${m.kind}/${m.categoryId}`;
      const entry = result.get(key) ?? { categoryId: m.categoryId, kind: m.kind, values: Array(12).fill(0) as number[], total: 0 };
      const net = m.amountCents - m.taxCents;
      entry.values[index] += net;
      entry.total += net;
      result.set(key, entry);
    }
    return [...result.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.total - a.total);
  }, [filteredMovements, selectedIds]);
  const personalEntries = useMemo(() => movements.filter(m=>m.kind==="personal_expense"&&!m.voided&&
    m.date.startsWith(year+"-")&&entities.some(e=>e.id===m.fromEntityId&&e.type==="personal")), [movements,entities,year]);
  const personalMonths = useMemo(()=>monthNames.map((label,index)=>({
    label,total:personalEntries.filter(m=>m.date.slice(5,7)===pad(index+1)).reduce((sum,m)=>sum+m.amountCents,0)
  })),[personalEntries]);
  const personalByCategory = useMemo(()=>{
    const items=new Map<string,number>();
    for(const movement of personalEntries)items.set(movement.categoryId??"", (items.get(movement.categoryId??"")??0)+movement.amountCents);
    return [...items].sort((a,b)=>b[1]-a[1]);
  },[personalEntries]);
  const advancedExpenses=useMemo(()=>movements.filter(m=>(m.kind==="cost"||m.kind==="expense")&&!m.voided&&
    m.paidByEntityId&&!movements.some(x=>x.kind==="reimbursement"&&x.reimbursedMovementId===m.id)),[movements]);
  const chosenAdvance=advancedExpenses.find(m=>m.id===reimbursedMovementId);
  const loans = useMemo(() => movements.filter((m) => m.kind === "loan" && !m.voided), [movements]);
  const loanBalances = useMemo(() => loans.map((loan) => ({
    ...loan,
    outstanding: loan.amountCents - movements.filter((m) => m.kind === "loan_repayment" && !m.voided && m.loanId === loan.id)
      .reduce((sum, m) => sum + m.amountCents, 0),
  })), [loans, movements]);
  const viewLoanBalances = loans.filter((loan) =>
    loan.date <= `${year}-12-31` &&
    ((loan.fromEntityId && selectedIds.has(loan.fromEntityId)) ||
      (loan.toEntityId && selectedIds.has(loan.toEntityId))))
    .map((loan) => ({ ...loan, outstanding: loan.amountCents - movements.filter((m) =>
      m.kind === "loan_repayment" && !m.voided && m.loanId === loan.id && m.date <= `${year}-12-31`)
      .reduce((sum, m) => sum + m.amountCents, 0) }));
  const filteredHistory = useMemo(() => movements.filter((m) =>
    m.date.startsWith(`${year}-`) &&
    ((m.fromEntityId && selectedIds.has(m.fromEntityId)) ||
      (m.toEntityId && selectedIds.has(m.toEntityId)) ||
      (m.paidByEntityId && selectedIds.has(m.paidByEntityId)) ||
      (m.fundingEntityId && selectedIds.has(m.fundingEntityId)))
  ).sort((a,b) => b.date.localeCompare(a.date)), [movements, year, selectedIds]);
  const nameOf = (id: string | null) => entities.find((e) => e.id === id)?.name ?? "—";
  const kindOf = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "—";
  const expenseCells: Record<string, (m: Movement) => string> = {
    "Fecha": m => m.date,
    "Categoría": m => kindOf(m.categoryId),
    "Descripción del gasto": m => m.description || "—",
    "Valor": m => centsToMoney(m.amountCents),
    "Fuente de pago": m => m.paidByEntityId ? nameOf(m.paidByEntityId) : paymentAccounts.find(a => a.id === m.fromAccountId)?.name ?? "—",
    "Proveedor": m => suppliers.find(s => s.id === m.supplierId)?.name || m.counterparty || "—",
    "HST": m => centsToMoney(m.taxCents),
    "Forma de pago": m => paymentMethods.find(p => p.id === m.paymentMethodId)?.name ?? "—",
    "Folio": m => m.userFolio || m.externalRef || "—",
    "Estado": m => m.voided ? "Anulado" : "Vigente",
  };
  const generalCells: Record<string, (m: Movement) => React.ReactNode> = {
    "Fecha": m => m.date,
    "Operación": m => movementTypes.find(t=>t.id===m.movementTypeId)?.name??movementLabels[m.kind],
    "Origen": m => nameOf(m.fromEntityId),
    "Destino": m => nameOf(m.toEntityId),
    "Concepto": m => kindOf(m.categoryId),
    "Folio / referencia": m => m.userFolio || m.externalRef || "—",
    "Cliente": m => m.customerId ? (m.counterparty || customers.find((c) => c.id === m.customerId)?.name || "—") : "—",
    "Contraparte": m => m.counterparty || (m.supplierId ? suppliers.find(s=>s.id===m.supplierId)?.name : "") || m.description || "—",
    "Cuenta salida": m => paymentAccounts.find(a=>a.id===m.fromAccountId)?.name??"—",
    "Cuenta recepción": m => paymentAccounts.find(a=>a.id===m.toAccountId)?.name??"—",
    "Forma de pago": m => paymentMethods.find(a=>a.id===m.paymentMethodId)?.name??"—",
    "Importe": m => centsToMoney(m.amountCents),
    "Estado": m => m.voided ? "Anulado" : "Vigente",
    "Acciones": m => <MovementActions movement={m} entities={entities} categories={categories} customers={customers} paymentAccounts={paymentAccounts} paymentMethods={paymentMethods} movementTypes={movementTypes} suppliers={suppliers} uid={user?.uid ?? ""} canWrite={canWrite} />,
  };
  const cells = showExpenses ? expenseCells : generalCells;
  const availableColumns = Object.keys(cells);
  const defaults = showExpenses ? defaultExpenseColumns : availableColumns;
  const selectedColumns = columnsByView[historyView] ?? defaults;
  const matchingColumns = availableColumns.filter(column => selectedColumns.includes(column));
  const visibleColumns = matchingColumns.length ? matchingColumns : defaults;
  const dataColumns = availableColumns.filter(column => column !== "Acciones");
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const term = normalize(search.trim());
  const historyRows = filteredHistory.filter(m =>
    (historyView === "all" || m.kind === historyView) &&
    (!dateFrom || m.date >= dateFrom) && (!dateTo || m.date <= dateTo) &&
    (!term || dataColumns.some(column => normalize(String(cells[column](m))).includes(term)))
  );
  const compareText = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
  historyRows.sort((a, b) => {
    let diff: number;
    if (sort.column === "HST") diff = a.taxCents - b.taxCents;
    else if (sort.column === "Valor" || sort.column === "Importe") diff = a.amountCents - b.amountCents;
    else diff = compareText.compare(String(cells[sort.column](a)), String(cells[sort.column](b)));
    return (sort.descending ? -diff : diff) || compareText.compare(a.id, b.id);
  });
  const pages = Math.max(1, Math.ceil(historyRows.length / pageSize));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * pageSize;
  function selectColumns(columns: string[]) {
    if (!user || !columns.length) return;
    setColumnsByView(previous => ({ ...previous, [historyView]: columns }));
    try {
      localStorage.setItem(columnPreferenceKey(user.uid, historyView), JSON.stringify(columns));
    } catch {
      setNotice("El navegador no pudo guardar tus columnas. La selección se conservará durante esta sesión.");
    }
  }
  const perspectiveLabel = selectedEntity === "companies" ? "Todas las empresas" :
    selectedEntity === "all" ? "Consolidado general · Empresas + personal" :
    entities.find((e) => e.id === selectedEntity)?.name ?? "Entidad no encontrada";
  const availableCategories = categories.filter((c) => c.active && c.kind === entryKind);
  const incomeCompany = entryKind === "income" && entities.some((e) => e.id === toEntityId && e.type === "company" && e.active);
  const incomeCustomers = customers.filter((c) => c.companyId === toEntityId && c.active).sort((a, b) => a.name.localeCompare(b.name));
  const isOrdinary = ["income", "cost", "expense","personal_expense"].includes(entryKind);
  const expenseValues = expenseAmounts(amount,netAmount,taxAmount);
  const isIncoming = entryKind === "income";
  const isOutgoing = entryKind === "cost" || entryKind === "expense" || entryKind === "liability_payment" || entryKind === "personal_expense";
  const needsTo = !isOutgoing;
  const needsFrom = !isIncoming;

  async function googleLogin() {
    setNotice("");
    try { await signInWithPopup(firebaseServices().auth, new GoogleAuthProvider()); }
    catch (error) { setNotice(messageFromError(error)); }
  }
  async function createEntity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !canWrite || !entityName.trim()) return;
    setBusy(true); setNotice("");
    try {
      await addDoc(collection(firebaseServices().db, "organizations", organizationId, "entities"), {
        name: entityName.trim(), type: entityType, active: true, createdBy: user.uid, createdAt: serverTimestamp(),
      });
      setEntityName(""); setNotice("Entidad registrada.");
    } catch (error) { setNotice(messageFromError(error)); }
    finally { setBusy(false); }
  }
  async function createMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !canWrite) return;
    if(entryKind==="reimbursement"){
      const original=advancedExpenses.find(m=>m.id===reimbursedMovementId);
      if(!original||!original.paidByEntityId){setNotice("Selecciona un gasto pendiente de reembolso.");return;}
      const sender=original.fromEntityId,receiver=original.paidByEntityId;
      if(!sender||!receiver){setNotice("La empresa y la persona del gasto original deben existir.");return;}
      if(fromAccountId&&!paymentAccounts.some(a=>a.id===fromAccountId&&a.active&&a.companyId===sender)||
        toAccountId&&!paymentAccounts.some(a=>a.id===toAccountId&&a.active&&a.companyId===receiver)||
        paymentMethodId&&!paymentMethods.some(m=>m.id===paymentMethodId&&m.active)){
        setNotice("Revisa cuentas y forma de pago del reembolso.");return;
      }
      setBusy(true);setNotice("");
      try{
        const db=firebaseServices().db;
        const origin=doc(db,"organizations",organizationId,"movements",original.id),reimb=doc(db,"organizations",organizationId,"movements","reimb_"+original.id);
        await runTransaction(db,async tx=>{
          const originalSnap=await tx.get(origin),reimbSnap=await tx.get(reimb);
          if(reimbSnap.exists())throw new Error("El gasto ya fue reembolsado.");
          if(!originalSnap.exists()||originalSnap.data().voided||
            originalSnap.data().paidByEntityId!==receiver||originalSnap.data().amountCents!==original.amountCents)
            throw new Error("El gasto original cambió; recarga antes de reembolsar.");
          tx.set(reimb,{
            date:entryDate,kind:"reimbursement",fromEntityId:sender,toEntityId:receiver,
            categoryId:null,loanId:null,reimbursedMovementId:original.id,
            amountCents:original.amountCents,taxCents:0,counterparty:entities.find(e=>e.id===receiver)?.name??"",
            description:description.trim(),
            ...(fromAccountId?{fromAccountId}:{}),...(toAccountId?{toAccountId}:{}),
            ...(paymentMethodId?{paymentMethodId}:{}),createdAt:serverTimestamp(),createdBy:user.uid
          });
        });
        setReimbursedMovementId("");setFromAccountId("");setToAccountId("");setPaymentMethodId("");setDescription("");
        setNotice("Reembolso registrado una sola vez y vinculado al gasto empresarial original.");
      }catch(error){setNotice(messageFromError(error));}finally{setBusy(false);}
      return;
    }
    const amountCents = dollarsToCents(amount);
    const expenseKind = entryKind === "cost" || entryKind === "expense";
    const netCents = !isOrdinary ? amountCents : isIncoming ? dollarsToCents(netAmount) :
      expenseKind ? expenseValues.netCents : amountCents;
    const taxCents = isOrdinary ? amountCents - netCents : 0;
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 100000000000 ||
      !Number.isSafeInteger(netCents) || netCents <= 0 || netCents > amountCents ||
      (expenseKind && !expenseValues.valid)) {
      setNotice("Subtotal, total y HST no coinciden. Puedes dejar en blanco subtotal o HST; nunca inventaremos el impuesto.");
      return;
    }
    const actualFrom = needsFrom ? fromEntityId : null;
    const actualTo = needsTo ? toEntityId : null;
    const selectedLoan = loanBalances.find((l) => l.id === loanId);
    if ((needsFrom && !actualFrom) || (needsTo && !actualTo) ||
      (actualFrom && actualTo && actualFrom === actualTo && entryKind !== "account_transfer") ||
      (isOrdinary && !categoryId)) {
      setNotice("Selecciona todas las entidades y el concepto requeridos.");
      return;
    }
    if (entryKind === "account_transfer" &&
      (actualFrom !== actualTo || !actualFrom || !fromAccountId || !toAccountId ||
       fromAccountId === toAccountId || entities.find(e=>e.id===actualFrom)?.type!=="company")) {
      setNotice("El retiro/traspaso requiere la misma empresa y dos cuentas distintas."); return;
    }
    if (entryKind === "liability_payment" && entities.find(e=>e.id===actualFrom)?.type!=="company") {
      setNotice("Los pagos de obligaciones deben salir de una empresa."); return;
    }
    if (entryKind === "personal_expense" && entities.find(e=>e.id===actualFrom)?.type!=="personal") {
      setNotice("Los gastos personales deben salir de una entidad personal, no de Cataleya.");return;
    }
    if ((entryKind === "cost" || entryKind === "expense") && paidByEntityId &&
      (!entities.some(e=>e.id===paidByEntityId&&e.type==="personal"&&e.active)||Boolean(fromAccountId))) {
      setNotice("Si una persona adelantó el pago, no selecciones además una cuenta bancaria empresarial.");return;
    }
    if (entryKind === "personal_draw" &&
      (entities.find((e) => e.id === actualFrom)?.type !== "company" ||
        entities.find((e) => e.id === actualTo)?.type !== "personal")) {
      setNotice("El retiro debe ir de una empresa hacia una entidad personal."); return;
    }
    if (entryKind === "loan_repayment" && (!selectedLoan ||
      actualFrom !== selectedLoan.toEntityId || actualTo !== selectedLoan.fromEntityId ||
      amountCents > selectedLoan.outstanding)) {
      setNotice("Selecciona el préstamo original, invierte correctamente las entidades y verifica el saldo."); return;
    }
    const selectedCustomer = entryKind === "income" && customerId
      ? customers.find((c) => c.id === customerId && c.companyId === actualTo && c.active)
      : null;
    if (entryKind === "income" && customerId && !selectedCustomer) {
      setNotice("Selecciona un cliente activo perteneciente a la compañía que recibe el ingreso.");
      return;
    }
    const selectedSupplier = (entryKind === "cost" || entryKind === "expense") && supplierId
      ? suppliers.find((p)=>p.id === supplierId && p.active)
      : null;
    if (supplierId && (entryKind !== "cost" && entryKind !== "expense" || !selectedSupplier)) {
      setNotice("El proveedor seleccionado no está disponible para esta operación."); return;
    }
    const tdFunding = entryKind==="personal_expense" && fromAccountId
      ? cataleyaTd.find(a=>a.id===fromAccountId) : undefined;
    if ((fromAccountId && (entryKind==="personal_expense"
        ? !tdFunding
        : !paymentAccounts.some(a=>a.id===fromAccountId && a.active && a.companyId===actualFrom))) ||
      (toAccountId && !paymentAccounts.some(a=>a.id===toAccountId && a.active && a.companyId===actualTo)) ||
      (paymentMethodId && !paymentMethods.some(m=>m.id===paymentMethodId && m.active)) ||
      (movementTypeId && !movementTypes.some(t=>t.id===movementTypeId && t.active && t.kind===entryKind))) {
      setNotice("Revisa la cuenta, el medio de pago o la clasificación seleccionada."); return;
    }
    setBusy(true); setNotice("");
    try {
      await addDoc(collection(firebaseServices().db, "organizations", organizationId, "movements"), {
        date: entryDate, kind: entryKind,
        fromEntityId: actualFrom, toEntityId: actualTo,
        categoryId: isOrdinary ? categoryId : null,
        loanId: entryKind === "loan_repayment" ? loanId : null,
        counterparty: selectedCustomer ? selectedCustomer.name : selectedSupplier ? selectedSupplier.name : counterparty.trim(),
        ...(selectedCustomer ? { customerId: selectedCustomer.id } : {}),
        ...(selectedSupplier ? { supplierId: selectedSupplier.id } : {}),
        ...((entryKind==="cost"||entryKind==="expense")&&paidByEntityId?{paidByEntityId}:{}),
        ...(tdFunding ? { fundingEntityId: tdFunding.companyId } : {}),
        description: description.trim(),
        ...(userFolio.trim() ? { userFolio: userFolio.trim() } : {}),
        amountCents, taxCents,
        ...(fromAccountId ? { fromAccountId } : {}),
        ...(toAccountId ? { toAccountId } : {}),
        ...(paymentMethodId ? { paymentMethodId } : {}),
        ...(movementTypeId ? { movementTypeId } : {}),
        createdAt: serverTimestamp(), createdBy: user.uid,
      });
      setAmount(""); setNetAmount(""); setTaxAmount(""); setFromAccountId(""); setToAccountId(""); setPaymentMethodId(""); setMovementTypeId(""); setCounterparty(""); setCustomerId(""); setSupplierId(""); setPaidByEntityId(""); setReimbursedMovementId(""); setDescription(""); setUserFolio(""); setLoanId("");
      setNotice("Movimiento guardado en Firestore.");
    } catch (error) { setNotice(messageFromError(error)); }
    finally { setBusy(false); }
  }

  if (status !== "ready") {
    return <main className="center-page">
      <section className="login-card">
        <div className="brand-icon" role="img" aria-label="NIXINX Corporate"/>
        <p className="eyebrow">NELCY CORPORATE GROUP</p>
        <h1>Control financiero</h1>
        {status === "loading" && <p>Verificando tu acceso…</p>}
        {status === "config-error" && <p>Faltan variables de Firebase en <code>.env.local</code> o Vercel.</p>}
        {status === "login" && <><p>Accede con tu cuenta autorizada por el administrador.</p>
          <button className="button-primary" onClick={googleLogin}>Entrar con Google</button></>}
        {status === "unauthorized" && <>
          <p>Tu sesión está activa, pero todavía no tienes permisos en <strong>{organizationId}</strong>.</p>
          <div className="uid-box"><span>UID para activar tu acceso:</span><code>{user?.uid}</code>
            <button className="button-secondary" onClick={() => navigator.clipboard.writeText(user?.uid ?? "")}>Copiar UID</button></div>
          <p className="small-note">Crea el documento <code>organizations/{organizationId}/members/UID</code> en Firestore con el campo <code>role = &quot;admin&quot;</code>. Después comprueba el acceso.</p>
          <button className="button-primary" onClick={() => { setStatus("loading"); setRetry((n) => n + 1); }}>Comprobar acceso</button>
          <button className="button-link" onClick={() => signOut(firebaseServices().auth)}>Cambiar cuenta</button>
        </>}
        {notice && <p className="notice error">{notice}</p>}
      </section>
    </main>;
  }

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-icon" role="img" aria-label="NIXINX Corporate"/>
        <div><strong>Nelcy Corporate Group</strong><span>Financial Control · v0.7</span></div>
      </div>
      <div className="account"><span>{user?.email}</span><span className="role-tag">{role}</span>
        <button className="button-secondary" onClick={() => signOut(firebaseServices().auth)}>Salir</button></div>
    </header>
    <div className="workspace">
      <nav className="nav-tabs" aria-label="Secciones">
        {([ ["dashboard", "Resumen"], ["movements", "Movimientos"],
          ["entities", "Empresas y personal"], ["customers", "Clientes"], ["categories", "Catálogos"] ] as const).map(([id, label]) =>
          <button key={id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); setNotice(""); }}>{label}</button>)}
        {canWrite && <button className={tab === "warehouse" ? "active" : ""} onClick={() => { setTab("warehouse"); setNotice(""); }}>Exportación DWH</button>}
      </nav>
      <section className="scope-bar" aria-label="Seleccionar perspectiva de información">
        <div className="scope-description"><strong>Vista activa: {perspectiveLabel}</strong>
          <span>Los reportes y el historial muestran solo esta perspectiva. Los movimientos entre entidades siguen vinculados a ambos lados.</span></div>
        <div className="filters scope-filters">
          <label>Ejercicio<select value={year} onChange={(e) => { setYear(e.target.value); setPage(1); setDateFrom(""); setDateTo(""); }}>
            {Array.from(new Set([year, ...movements.map((m) => m.date.slice(0, 4))])).filter(Boolean)
              .sort().reverse().map((y) => <option key={y}>{y}</option>)}
          </select></label>
          <label>Compañía / vista<select value={selectedEntity} onChange={(e) => { setSelectedEntity(e.target.value); setPage(1); }}>
            <option value="companies">Todas las empresas</option>
            <option value="all">Consolidado general (+ personal)</option>
            <optgroup label="Empresas">
              {sortedEntities.filter((e) => e.type === "company").map((e) =>
                <option key={e.id} value={e.id}>{e.name}</option>)}
            </optgroup>
            <optgroup label="Personal">
              {sortedEntities.filter((e) => e.type === "personal").map((e) =>
                <option key={e.id} value={e.id}>{e.name}</option>)}
            </optgroup>
          </select></label>
        </div>
        {!entities.length && <button type="button" className="button-secondary" onClick={() => setTab("entities")}>Crear primera compañía</button>}
      </section>
      {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}

      {tab === "dashboard" && <>
        <section className="section-heading"><div><p className="eyebrow">VISIÓN FINANCIERA</p><h1>Dashboard</h1>
          <p>Rentabilidad y variación neta de efectivo, sin duplicar transferencias internas.</p></div>
        </section>
        <section className="stats-grid">
          <Stat label="Ingresos netos" value={finance.income} tone="teal" />
          <Stat label="Costos directos" value={finance.cost} tone="amber" />
          <Stat label="Margen bruto" value={finance.gross} tone="blue" />
          <Stat label="Gastos operativos" value={finance.expense} tone="amber" />
          <Stat label="Resultado operativo" value={finance.operating} tone="blue" />
          <Stat label="Variación de efectivo" value={cashChange} tone="teal" />
        </section>
        <section className="panel"><div className="panel-title"><h2>Resultados por mes</h2><span>CAD · Ejercicio {year}</span></div>
          <div className="table-wrap"><table><thead><tr><th>Mes</th><th>Ingresos</th><th>Costos</th><th>Gastos</th><th>Margen bruto</th><th>Operativo</th><th>Δ Efectivo</th></tr></thead>
            <tbody>{months.map((m) => <tr key={m.label}><td>{m.label}</td><td>{centsToMoney(m.income)}</td><td>{centsToMoney(m.cost)}</td>
              <td>{centsToMoney(m.expense)}</td><td>{centsToMoney(m.gross)}</td><td className={m.operating < 0 ? "negative" : "positive"}>{centsToMoney(m.operating)}</td>
              <td className={m.cash < 0 ? "negative" : "positive"}>{centsToMoney(m.cash)}</td></tr>)}</tbody></table></div>
        </section>
        <section className="panel"><div className="panel-title"><h2>Participación por concepto</h2><span>Meses y porcentaje anual de su clasificación</span></div>
          <div className="table-wrap"><table><thead><tr><th>Concepto</th><th>Tipo</th><th>Total anual</th><th>% anual</th>
            {monthNames.map((m) => <th key={m}>{m}</th>)}</tr></thead><tbody>{categoryAnnual.map((item) => {
              const base = finance[item.kind];
              return <tr key={`${item.kind}/${item.categoryId}`}><td>{kindOf(item.categoryId)}</td>
                <td>{categoriesLabels[item.kind]}</td><td>{centsToMoney(item.total)}</td>
                <td>{base ? (item.total / base * 100).toFixed(2) : "0.00"}%</td>
                {item.values.map((amount, i) => <td key={i}>{centsToMoney(amount)}</td>)}
              </tr>;})}</tbody></table></div>
          {!categoryAnnual.length && <p className="empty">Registra movimientos para ver la composición por conceptos.</p>}
        </section>
        <div className="two-columns">
          <section className="panel"><div className="panel-title"><h2>Ingresos vs. costos y gastos</h2></div>
            <div className="chart-legend"><span><i className="key income"/>Ingresos</span><span><i className="key outflow"/>Costos + gastos</span></div>
            <div className="bar-chart">{months.map((m) => { const max = Math.max(1, ...months.map((x) => Math.max(x.income, x.cost + x.expense)));
              return <div className="bar-month" key={m.label}><div className="bars">
                <div title={`Ingresos ${centsToMoney(m.income)}`} className="bar income" style={{ height: `${Math.max(2, m.income / max * 100)}%` }}/>
                <div title={`Costos y gastos ${centsToMoney(m.cost + m.expense)}`} className="bar outflow" style={{ height: `${Math.max(2, (m.cost + m.expense) / max * 100)}%` }}/>
              </div><span>{m.label}</span></div>; })}</div>
          </section>
          <section className="panel"><div className="panel-title"><h2>Préstamos internos</h2><span>Saldo nominal registrado</span></div>
            {viewLoanBalances.length ? <div className="table-wrap"><table><thead><tr><th>De → Para</th><th>Fecha</th><th>Pendiente</th></tr></thead><tbody>
              {viewLoanBalances.map((m) => <tr key={m.id}><td>{nameOf(m.fromEntityId)} → {nameOf(m.toEntityId)}</td><td>{m.date}</td>
                <td className={m.outstanding < 0 ? "negative" : ""}>{centsToMoney(m.outstanding)}</td></tr>)}
            </tbody></table></div> : <p className="empty">Todavía no hay préstamos registrados.</p>}
          </section>
        </div>
        <section className="panel">
          <div className="panel-title"><h2>Nelcy Personal Expenses</h2><span>Gastos personales por mes, concepto y fuente · {year}</span></div>
          <p className="small-note">Solo gastos personales. Los retiros de Cataleya y los reembolsos no se contabilizan aquí como gastos adicionales.</p>
          <div className="stats-grid"><Stat label="Gastos personales del año" value={personalEntries.reduce((sum,m)=>sum+m.amountCents,0)} tone="amber"/></div>
          <div className="table-wrap"><table><thead><tr><th>Mes</th><th>Total personal</th></tr></thead>
            <tbody>{personalMonths.map(m=><tr key={m.label}><td>{m.label}</td><td>{centsToMoney(m.total)}</td></tr>)}</tbody></table></div>
          <h3>Por concepto</h3>
          <div className="table-wrap"><table><thead><tr><th>Concepto</th><th>Total</th></tr></thead><tbody>
            {personalByCategory.map(([id,value])=><tr key={id}><td>{kindOf(id)}</td><td>{centsToMoney(value)}</td></tr>)}
          </tbody></table></div>
          <h3>Detalle y cuenta de origen</h3>
          <div className="table-wrap"><table><thead><tr><th>Fecha</th><th>Persona</th><th>Concepto</th><th>Beneficiario</th><th>Cuenta</th><th>Importe</th></tr></thead>
            <tbody>{personalEntries.map(m=><tr key={m.id}><td>{m.date}</td><td>{nameOf(m.fromEntityId)}</td>
              <td>{kindOf(m.categoryId)}</td><td>{m.counterparty||"—"}</td>
              <td>{paymentAccounts.find(a=>a.id===m.fromAccountId)?.name??"—"}</td><td>{centsToMoney(m.amountCents)}</td></tr>)}</tbody>
          </table></div>
          {!personalEntries.length&&<p className="empty">Todavía no hay gastos personales registrados para este ejercicio.</p>}
        </section>
        <p className="disclaimer">Indicadores gerenciales preliminares, no estados financieros certificados. El importe incluye impuestos y la rentabilidad excluye la porción de impuesto capturada. La variación de efectivo refleja movimientos registrados durante el período, no el saldo bancario disponible ni el flujo contable ajustado.</p>
      </>}

      {tab === "entities" && <><section className="section-heading"><div><p className="eyebrow">CONFIGURACIÓN</p><h1>Empresas y ámbito personal</h1><p>Crea aquí cada compañía (Tipo: Empresa) y el ámbito de la propietaria (Tipo: Personal). Después selecciónalos desde «Compañía / vista» en la barra superior.</p></div></section>
        {canWrite && <form className="form-panel" onSubmit={createEntity}><label>Nombre<input value={entityName} onChange={(e) => setEntityName(e.target.value)} placeholder="Ej. Cataleya Contracting Inc." maxLength={100} required /></label>
          <label>Tipo<select value={entityType} onChange={(e) => setEntityType(e.target.value as EntityType)}><option value="company">Empresa</option><option value="personal">Personal</option></select></label>
          <button className="button-primary" disabled={busy}>Crear {entityType === "company" ? "compañía" : "ámbito personal"}</button></form>}
        {canWrite && user && <CatalogImport catalogType="entities" entities={entities} categories={categories} uid={user.uid} />}
        <section className="panel"><div className="panel-title"><h2>Entidades configuradas</h2><span>{entities.length} registradas</span></div>
          <div className="table-wrap"><table><thead><tr><th>Nombre</th><th>Tipo</th><th>Estado</th><th>Ver</th></tr></thead><tbody>{sortedEntities.map((e) => <tr key={e.id}><td>{e.name}</td><td>{e.type === "personal" ? "Personal" : "Empresa"}</td><td>{e.active ? "Activa" : "Inactiva"}</td><td><button type="button" className="button-link" onClick={() => { setSelectedEntity(e.id); setTab("dashboard"); }}>Ver resultados</button></td></tr>)}</tbody></table></div>
          {!entities.length && <p className="empty">Primero crea una empresa y una entidad personal si necesitas registrar retiros.</p>}</section></>}

      {tab === "customers" && <>
        <section className="section-heading"><div><p className="eyebrow">RELACIONES COMERCIALES</p>
          <h1>Clientes por compañía</h1><p>Registra y consulta los clientes de cada empresa, sin mezclarlos con el ámbito personal.</p>
        </div></section>
        <CustomerCatalog key={selectedEntity} entities={entities} customers={customers} selectedEntity={selectedEntity}
          uid={user?.uid ?? ""} canWrite={canWrite} />
        {canWrite && user && <CustomerImport entities={entities} customers={customers} uid={user.uid} />}
      </>}

      {tab === "categories" && <><section className="section-heading"><div><p className="eyebrow">CONFIGURACIÓN</p><h1>Catálogos financieros</h1><p>Conceptos, fuentes bancarias, métodos de pago y clasificaciones.</p></div></section>
        <FinancialCatalogs categories={categories} entities={entities} paymentAccounts={paymentAccounts}
          paymentMethods={paymentMethods} movementTypes={movementTypes} suppliers={suppliers} uid={user?.uid??""} canWrite={canWrite}/>
        {canWrite && user && <FinancialCatalogImport entities={entities} accounts={paymentAccounts} methods={paymentMethods} types={movementTypes} suppliers={suppliers} uid={user.uid}/> }
        {canWrite && user && <CatalogImport catalogType="categories" entities={entities} categories={categories} uid={user.uid} />}
      </>}

      {tab === "movements" && <><section className="section-heading"><div><p className="eyebrow">OPERACIÓN</p><h1>Registro de movimientos</h1>
        <p>Un préstamo o transferencia se registra una sola vez y aparece en las dos entidades.</p></div></section>
        {canWrite && <div className="bulk-mode-tabs" role="group" aria-label="Modo de captura">
          <button className={movementMode === "single" ? "active" : ""} type="button" onClick={() => setMovementMode("single")}>Captura individual</button>
          <button className={movementMode === "bulk" ? "active" : ""} type="button" onClick={() => setMovementMode("bulk")}>Importación masiva Excel</button>
        </div>}
        {canWrite && movementMode === "bulk" && user && <BulkImport entities={entities} categories={categories} customers={customers} movements={movements} paymentAccounts={paymentAccounts} paymentMethods={paymentMethods} movementTypes={movementTypes} suppliers={suppliers} uid={user.uid} selectedEntity={selectedEntity} />}
        {canWrite && movementMode === "single" && <form className="movement-form panel" onSubmit={createMovement}><div className="panel-title"><h2>Nuevo movimiento</h2><span>Las modificaciones y anulaciones conservan una bitácora. Préstamos y abonos requieren conciliación especial.</span></div>
          <div className="form-grid">
            <label>Tipo de movimiento<select value={movementTypeId ? "type:"+movementTypeId : entryKind} onChange={(e) => {
              const selected = e.target.value.startsWith("type:") ? movementTypes.find(t=>"type:"+t.id===e.target.value && t.active) : null;
              const nextKind = selected ? selected.kind : e.target.value as MovementKind;
              setEntryKind(nextKind); setCategoryId(""); setLoanId(""); setCustomerId(""); setSupplierId("");
              setMovementTypeId(selected?.id??""); setFromAccountId(""); setToAccountId(""); setPaidByEntityId(""); setReimbursedMovementId("");
              if(nextKind==="account_transfer")setToEntityId(fromEntityId);
            }}>
              <optgroup label="Naturalezas financieras">{Object.entries(movementLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</optgroup>
              {movementTypes.some(t=>t.active)&&<optgroup label="Tipos personalizados del catálogo">
                {movementTypes.filter(t=>t.active).sort((a,b)=>a.name.localeCompare(b.name)).map(t=><option key={t.id} value={"type:"+t.id}>{t.name} ({movementLabels[t.kind]})</option>)}
              </optgroup>}
            </select></label>
            <label>Fecha<input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} /></label>
            {needsFrom && entryKind!=="reimbursement" && <label>Entidad de origen<select required value={fromEntityId} onChange={(e) => {setFromEntityId(e.target.value);setFromAccountId("");if(entryKind==="account_transfer"){setToEntityId(e.target.value);setToAccountId("");}}}><option value="">Seleccionar origen</option>
              {sortedEntities.filter((e) => e.active && (entryKind==="personal_expense"?e.type==="personal":true)).map((e) => <option value={e.id} key={e.id}>{e.name}</option>)}</select></label>}
            {needsTo && entryKind!=="reimbursement" && <label>{entryKind==="account_transfer"?"Empresa (misma para origen y destino)":"Entidad de destino"}<select required disabled={entryKind==="account_transfer"} value={toEntityId} onChange={(e) => { setToEntityId(e.target.value); setCustomerId(""); setToAccountId(""); }}><option value="">Seleccionar destino</option>
              {sortedEntities.filter((e) => e.active).map((e) => <option value={e.id} key={e.id}>{e.name}</option>)}</select></label>}
            {isOrdinary && <label>{entryKind==="personal_expense"?"Concepto personal":entryKind==="expense"?"Categoría":"Concepto"}<select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">{entryKind==="expense"?"Seleccionar categoría":"Seleccionar concepto"}</option>
              {availableCategories.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label>}
            {entryKind === "reimbursement" && <label>Gasto empresarial adelantado por una persona
              <select required value={reimbursedMovementId} onChange={e=>{setReimbursedMovementId(e.target.value);setFromAccountId("");setToAccountId("");}}>
                <option value="">Seleccionar gasto pendiente de reembolso</option>
                {advancedExpenses.map(m=><option key={m.id} value={m.id}>{m.date}: {nameOf(m.fromEntityId)} · {m.counterparty} · {centsToMoney(m.amountCents)} · Pagó: {nameOf(m.paidByEntityId??null)}</option>)}
              </select>
              {chosenAdvance&&<span className="field-hint">Paga {nameOf(chosenAdvance.fromEntityId)} a {nameOf(chosenAdvance.paidByEntityId??null)}. Reembolso único del total: {centsToMoney(chosenAdvance.amountCents)}.</span>}
            </label>}
            {entryKind === "loan_repayment" && <label>Préstamo original<select required value={loanId} onChange={(e) => { const id = e.target.value; setLoanId(id);
              const original = loans.find((l) => l.id === id);
              if (original) { setFromEntityId(original.toEntityId ?? ""); setToEntityId(original.fromEntityId ?? ""); }
            }}><option value="">Seleccionar préstamo</option>
              {loanBalances.filter((l) => l.outstanding > 0).map((loan) => <option key={loan.id} value={loan.id}>{loan.date}: {nameOf(loan.fromEntityId)} → {nameOf(loan.toEntityId)} ({centsToMoney(loan.outstanding)})</option>)}</select></label>}
            {entryKind === "income" && <label>Cliente de la compañía (opcional)
              <select value={customerId} disabled={!incomeCompany} onChange={(e) => { const id = e.target.value; setCustomerId(id); if (id) setCounterparty(""); }}>
                <option value="">{!toEntityId ? "Primero selecciona una compañía de destino" : !incomeCompany ? "Solo disponible para compañías activas" : "Sin cliente vinculado / venta general"}</option>
                {incomeCustomers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.code ? ` · ${c.code}` : ""}</option>)}
              </select>
              {incomeCompany && !incomeCustomers.length && <span className="field-hint">No hay clientes activos para esta empresa. Regístralos en Clientes.</span>}
            </label>}
            {(entryKind==="cost"||entryKind==="expense") && <label>Proveedor del catálogo (opcional)
              <select value={supplierId} onChange={e=>{setSupplierId(e.target.value);if(e.target.value)setCounterparty("");}}>
                <option value="">Proveedor ocasional / sin catálogo</option>
                {suppliers.filter(p=>p.active).sort((a,b)=>a.name.localeCompare(b.name)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>}
            {(entryKind==="cost"||entryKind==="expense") && <label>¿Quién adelantó el dinero?
              <select value={paidByEntityId} onChange={e=>{setPaidByEntityId(e.target.value);setFromAccountId("");}}>
                <option value="">Pago realizado con fondos de la empresa</option>
                {sortedEntities.filter(e=>e.active&&e.type==="personal").map(e=><option key={e.id} value={e.id}>{e.name} — pago personal por cuenta de la empresa</option>)}
              </select>
              {paidByEntityId&&<span className="field-hint">El gasto afecta la empresa, pero su cuenta bancaria no se reduce hasta el reembolso.</span>}
            </label>}
            {isIncoming && <label>Valor de venta antes de impuestos (CAD)
              <input required value={netAmount} onChange={(e) => setNetAmount(e.target.value)} placeholder="1000.00" inputMode="decimal" />
            </label>}
            {(entryKind==="cost"||entryKind==="expense")&&<label>Valor antes de impuestos (CAD) — opcional
              <input value={netAmount} onChange={e=>setNetAmount(e.target.value)} placeholder="Si lo conoces" inputMode="decimal"/>
            </label>}
            {entryKind!=="reimbursement"&&<label>{entryKind === "income" ? "Total cobrado (CAD)" : entryKind === "expense" ? "Valor (CAD)" : entryKind === "cost" || entryKind==="personal_expense" ? "Total pagado (CAD)" : "Importe total (CAD)"}
              <input required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1130.00" inputMode="decimal" />
            </label>}
            {(entryKind==="cost"||entryKind==="expense") && <label>HST incluido en el total (CAD) — opcional
              <input value={taxAmount} onChange={e=>setTaxAmount(e.target.value)} placeholder="0.00" inputMode="decimal"/>
            </label>}
            {(isIncoming||entryKind==="cost"||entryKind==="expense")&&<div className="calculated-tax" role="status">
              <span>{isIncoming?"HST calculado: total − valor de venta":expenseValues.valid?"Subtotal e HST verificados":"Revisa subtotal, total y HST"}</span>
              <strong>{isIncoming
                ? Number.isSafeInteger(dollarsToCents(amount)) && Number.isSafeInteger(dollarsToCents(netAmount)) && dollarsToCents(amount)>=dollarsToCents(netAmount) && dollarsToCents(netAmount)>0
                  ? centsToMoney(dollarsToCents(amount)-dollarsToCents(netAmount)):"—"
                : expenseValues.valid?"Subtotal "+centsToMoney(expenseValues.netCents)+" · HST "+centsToMoney(expenseValues.taxCents):"—"}</strong>
            </div>}
            {needsFrom && !paidByEntityId && <label>{entryKind==="expense"?"Fuente de pago":"Cuenta de salida"} (opcional)
              <select value={fromAccountId} onChange={e=>setFromAccountId(e.target.value)}><option value="">No especificada</option>
              {(entryKind==="personal_expense"
                ? cataleyaTd
                : paymentAccounts.filter(a=>a.active && a.companyId===(entryKind==="reimbursement"?chosenAdvance?.fromEntityId:fromEntityId)))
                .map(a=><option key={a.id} value={a.id}>{a.name}{entryKind==="personal_expense"?" — Cataleya":""}</option>)}</select>
            </label>}
            {entryKind==="personal_expense"&&<span className="field-hint">
              Selecciona TD de Cataleya como cuenta de salida. Se descuenta efectivo de Cataleya,
              pero el concepto sigue siendo gasto personal de Nelcy; no registres además un retiro por el mismo pago.
              {!cataleyaTd.length&&" La cuenta TD de Cataleya aún no está activa en el catálogo de cuentas."}
            </span>}
            {needsTo && <label>Cuenta de recepción (opcional)
              <select value={toAccountId} onChange={e=>setToAccountId(e.target.value)}><option value="">No especificada</option>
              {paymentAccounts.filter(a=>a.active && a.companyId===(entryKind==="reimbursement"?chosenAdvance?.paidByEntityId:toEntityId)).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
            </label>}
            <label>Forma de pago (opcional)
              <select value={paymentMethodId} onChange={e=>setPaymentMethodId(e.target.value)}><option value="">No especificada</option>
              {paymentMethods.filter(m=>m.active).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </label>
            <label>Clasificación adicional (opcional)
              <select value={movementTypeId} onChange={e=>setMovementTypeId(e.target.value)}><option value="">Sin clasificación adicional</option>
              {movementTypes.filter(t=>t.active && t.kind===entryKind).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </label>
            {entryKind!=="reimbursement"&&<label>Folio del usuario (opcional)<input value={userFolio} maxLength={100} onChange={(e) => setUserFolio(e.target.value)} placeholder="Factura, recibo o folio interno" /></label>}
            {entryKind!=="reimbursement"&&<label>{entryKind === "income" ? "Referencia del ingreso (si no hay cliente)" : entryKind==="personal_expense"?"Beneficiario personal":"Contraparte / proveedor"}
              <input value={customerId && entryKind === "income" ? customers.find((c) => c.id === customerId)?.name ?? "" : supplierId && (entryKind==="cost"||entryKind==="expense") ? suppliers.find(p=>p.id===supplierId)?.name??"" : counterparty}
                disabled={Boolean((entryKind === "income" && customerId) || ((entryKind==="cost"||entryKind==="expense") && supplierId))} maxLength={160} onChange={(e) => setCounterparty(e.target.value)}
                placeholder={entryKind === "income" ? "Venta general o cliente no registrado" : "Opcional"} />
            </label>}
            <label className="wide">{entryKind==="expense"?"Descripción del gasto":"Observaciones"}<input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="Referencia, factura o motivo" /></label>
          </div><div className="form-actions"><p>Una transferencia interna cambia el efectivo, pero no la utilidad del grupo.</p>
            <button className="button-primary" disabled={busy || !entities.length}>{busy ? "Guardando…" : "Guardar movimiento"}</button></div>
        </form>}
        <section className="panel"><div className="panel-title"><h2>Historial de movimientos</h2><span>{historyRows.length} en esta vista · {movements.length} globales</span></div>
          <p className="small-note">Historial filtrado por: <strong>{perspectiveLabel}</strong> · {year}. Cambia la vista en la barra superior. Las transferencias se muestran desde ambas entidades, sin duplicarlas en el consolidado.</p>
          <div className="history-filters">
            <label>Vista del historial <select value={historyView} onChange={e => { setHistoryView(e.target.value); setPage(1); setSort({ column: "Fecha", descending: true }); }}>
            <option value="all">Todos los movimientos</option>
            {Object.entries(movementLabels).map(([kind, label]) => <option key={kind} value={kind}>{kind === "income" ? "Ingresos" : kind === "expense" ? "Gastos" : label}</option>)}
          </select></label>
            <label>Buscar en el historial<input type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>
            <label>Desde<input type="date" value={dateFrom} max={dateTo || undefined} onChange={e => { setDateFrom(e.target.value); setPage(1); }} /></label>
            <label>Hasta<input type="date" value={dateTo} min={dateFrom || undefined} onChange={e => { setDateTo(e.target.value); setPage(1); }} /></label>
            <label>Registros por página<select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}>
              {[10, 25, 50, 100, 200].map(size => <option key={size}>{size}</option>)}
            </select></label>
          </div>
          {dateFrom && dateTo && dateFrom > dateTo && <p role="alert">La fecha final debe ser igual o posterior a la inicial.</p>}
          {showExpenses &&
            <button type="button" disabled={!historyRows.length} onClick={async () => {
              try {
                const { downloadExpenseReport } = await import("@/lib/bulk-excel");
                await downloadExpenseReport(visibleColumns, historyRows.map(m => visibleColumns.map(c =>
                  c === "Valor" ? m.amountCents / 100 : c === "HST" ? m.taxCents / 100 : expenseCells[c](m))));
              } catch { setNotice("No se pudo descargar el reporte de gastos."); }
            }}>Exportar gastos a Excel</button>}
          <button type="button" aria-expanded={editingColumns} onClick={() => setEditingColumns(!editingColumns)}>Editar columnas</button>
          {editingColumns && <fieldset className="column-picker"><legend>Columnas visibles</legend>
            <div className="column-choices">
            {availableColumns.map(column => <label key={column}>
              <input type="checkbox" checked={visibleColumns.includes(column)}
                disabled={visibleColumns.length === 1 && visibleColumns.includes(column)}
                onChange={e => selectColumns(e.target.checked ? [...visibleColumns, column] : visibleColumns.filter(c => c !== column))} />
              {column}
            </label>)}
            </div>
            <button type="button" onClick={() => selectColumns(defaults)}>Restablecer vista</button>
          </fieldset>}
          <div className="table-wrap" style={{ marginTop: "1.5rem" }}><table><thead><tr>{visibleColumns.map(column => <th key={column} scope="col" aria-sort={sort.column === column ? (sort.descending ? "descending" : "ascending") : undefined}>
            {column === "Acciones" ? column : <button type="button"
              aria-label={`Ordenar por ${column} en orden ${sort.column === column && !sort.descending ? "descendente" : "ascendente"}`}
              onClick={() => {
                setSort(previous => ({ column, descending: previous.column === column && !previous.descending }));
                setPage(1);
              }}
              style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", cursor: "pointer", font: "inherit", color: "inherit" }}>
              {column}<span aria-hidden="true">{sort.column !== column ? "↕" : sort.descending ? "↓" : "↑"}</span>
            </button>}
          </th>)}</tr></thead>
            <tbody>{historyRows.slice(start, start + pageSize).map(m => <tr key={m.id}>{visibleColumns.map(column => <td key={column}>{cells[column](m)}</td>)}</tr>)}</tbody>
          </table></div>
          {!historyRows.length && <p className="empty">No hay movimientos que coincidan con los filtros seleccionados.</p>}
          {!!historyRows.length && <nav aria-label="Paginación del historial">
            <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Anterior</button>
            <span aria-live="polite"> {start + 1}–{Math.min(start + pageSize, historyRows.length)} de {historyRows.length} · Página {currentPage} de {pages} </span>
            <button type="button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Siguiente</button>
          </nav>}
        </section>
      </>}
    </div>
  </div>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "blue" | "teal" | "amber" }) {
  return <div className={`stat ${tone}`}><span>{label}</span><strong className={value < 0 ? "negative" : ""}>{centsToMoney(value)}</strong></div>;
}
