export type EntityType = "company" | "personal";
export type MovementKind =
  | "income" | "cost" | "expense" | "transfer"
  | "loan" | "loan_repayment" | "personal_draw"
  | "account_transfer" | "liability_payment"
  | "personal_expense" | "reimbursement";
export type CategoryKind = "income" | "cost" | "expense" | "personal_expense";
export type UserRole = "admin" | "editor" | "viewer";

export interface Entity {
  id: string;
  name: string;
  type: EntityType;
  active: boolean;
}
export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  active: boolean;
}
export interface Customer {
  id: string;
  companyId: string;
  name: string;
  code: string;
  email: string;
  phone: string;
  notes: string;
  contactName?: string;
  address?: string;
  taxId?: string;
  active: boolean;
}
export interface Supplier {
  id: string;
  name: string;
  active: boolean;
}
export interface PaymentAccount {
  id: string;
  companyId: string;
  name: string;
  active: boolean;
}
export interface PaymentMethod {
  id: string;
  name: string;
  active: boolean;
}
export interface MovementType {
  id: string;
  name: string;
  kind: MovementKind;
  active: boolean;
}
export interface Movement {
  id: string;
  date: string;
  kind: MovementKind;
  fromEntityId: string | null;
  toEntityId: string | null;
  categoryId: string | null;
  loanId: string | null;
  counterparty: string;
  description: string;
  amountCents: number;
  taxCents: number;
  createdBy: string;
  revision?: number;
  voided?: boolean;
  voidReason?: string;
  updatedBy?: string;
  externalRef?: string;
  userFolio?: string;
  customerId?: string;
  supplierId?: string;
  paidByEntityId?: string;
  fundingEntityId?: string;
  reimbursedMovementId?: string;
  fromAccountId?: string;
  toAccountId?: string;
  paymentMethodId?: string;
  movementTypeId?: string;
}

export const movementLabels: Record<MovementKind, string> = {
  income: "Ingreso",
  cost: "Costo directo",
  expense: "Gasto operativo",
  transfer: "Transferencia",
  loan: "Préstamo entre entidades",
  loan_repayment: "Abono a préstamo",
  personal_draw: "Retiro para uso personal",
  account_transfer: "Retiro / traspaso entre cuentas propias",
  liability_payment: "Pago de impuestos / obligación gubernamental",
  personal_expense: "Nelcy Personal Expenses",
  reimbursement: "Reembolso de gasto adelantado",
};
export const categoriesLabels: Record<CategoryKind, string> = {
  income: "Ingresos", cost: "Costos", expense: "Gastos", personal_expense: "Gastos personales",
};

export function centsToMoney(cents: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency", currency: "CAD", maximumFractionDigits: 2,
  }).format(cents / 100);
}

// Acepta números introducidos o pegados desde Excel/Firestore con agrupación
// en miles (13,808.20), sin interpretar formatos ambiguos como 13,80.
// El cálculo se realiza con enteros para evitar errores de precisión binaria.
export function dollarsToCents(raw: string): number {
  const value = raw.trim().replace(/^[\$]\s*/, "").replace(/\s*CAD$/i, "").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.replace(/,/g, "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0") || "0");
  return Number.isSafeInteger(cents) ? cents : NaN;
}

// Permite tres modalidades sin inventar HST: subtotal+total, total+HST o solo total.
export function expenseAmounts(totalRaw: string, netRaw: string, taxRaw: string) {
  const totalCents = dollarsToCents(totalRaw);
  const enteredNet = netRaw.trim() ? dollarsToCents(netRaw) : null;
  const enteredTax = taxRaw.trim() ? dollarsToCents(taxRaw) : null;
  const taxCents = enteredTax !== null ? enteredTax :
    enteredNet !== null ? totalCents - enteredNet : 0;
  const netCents = enteredNet !== null ? enteredNet : totalCents - taxCents;
  const valid = Number.isSafeInteger(totalCents) && totalCents > 0 && totalCents <= 100000000000 &&
    Number.isSafeInteger(netCents) && netCents > 0 && netCents <= totalCents &&
    Number.isSafeInteger(taxCents) && taxCents >= 0 && taxCents < totalCents &&
    netCents + taxCents === totalCents;
  return { totalCents, netCents, taxCents, valid };
}

// Fuente específica autorizada para Nelcy Personal Expenses, cuando Cataleya paga directamente.
// No seleccionar otra cuenta TD de otra compañía ni crear una cuenta ficticia.
export function cataleyaTdAccounts(entities: Entity[], accounts: PaymentAccount[]): PaymentAccount[] {
  const owners = new Set(entities.filter(e =>
    e.active && e.type === "company" &&
    (e.name === "Cataleya" || e.name === "Cataleia")).map(e=>e.id));
  // Solo presentar fuentes cuya identidad coincide exactamente con los contratos
  // de autorización Firestore. Evita ofrecer cuentas que el backend rechazará.
  return accounts.filter(a=>a.active && owners.has(a.companyId) &&
    a.name === "TD");
}

export function selectedCashDelta(m: Movement, selectedIds: Set<string>): number {
  if (m.voided) return 0;
  // Cuando una persona anticipa dinero para cubrir un gasto empresarial,
  // el gasto afecta el resultado de la empresa, pero NO su caja hasta el reembolso.
  const actualPayer = m.kind === "personal_expense" && m.fundingEntityId
    ? m.fundingEntityId
    : (m.kind === "cost" || m.kind === "expense") && m.paidByEntityId
      ? m.paidByEntityId : m.fromEntityId;
  const outgoing = actualPayer && selectedIds.has(actualPayer) ? m.amountCents : 0;
  const incoming = m.toEntityId && selectedIds.has(m.toEntityId) ? m.amountCents : 0;
  return incoming - outgoing;
}

// Indicadores preliminares por criterio de captura; NO sustituyen un estado contable.
export function profitability(movements: Movement[], selected: Set<string>) {
  const totals = { income: 0, cost: 0, expense: 0 };
  for (const m of movements) {
    if (m.voided) continue;
    if (m.kind === "income" && m.toEntityId && selected.has(m.toEntityId)) {
      totals.income += m.amountCents - m.taxCents;
    } else if (m.kind === "cost" && m.fromEntityId && selected.has(m.fromEntityId)) {
      totals.cost += m.amountCents - m.taxCents;
    } else if (m.kind === "expense" && m.fromEntityId && selected.has(m.fromEntityId)) {
      totals.expense += m.amountCents - m.taxCents;
    }
  }
  return { ...totals, gross: totals.income - totals.cost,
    operating: totals.income - totals.cost - totals.expense };
}
