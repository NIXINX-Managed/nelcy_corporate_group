import type { Category, Customer, Entity, Movement, MovementKind, PaymentAccount, PaymentMethod, MovementType, Supplier } from "@/lib/finance";
import { dollarsToCents, movementLabels } from "@/lib/finance";
import { downloadSpecialLayout, isSpecialKind, isSpecialVersion, parseSpecialWorkbook, SPECIAL_TEMPLATES, LEGACY_PERSONAL_LAYOUT, type SpecialKind } from "@/lib/special-excel";

export const BULK_VERSION = "NELCY-LAYOUT-5";
export const INCOME_LAYOUT_VERSION = "NELCY-LAYOUT-6";
export const COST_EXPENSE_LAYOUT_VERSION = "NELCY-LAYOUT-7";
const EXPENSE_LAYOUT_VERSION = "NELCY-LAYOUT-8";
const PREVIOUS_SCOPED_VERSION = "NELCY-LAYOUT-4";
const PREVIOUS_BULK_VERSION = "NELCY-LAYOUT-3";
const OLD_BULK_VERSION = "NELCY-LAYOUT-2";
const scopedHeaders = (kind: MovementKind, version: string): string[] => {
  const prefix = ["Fecha (AAAA-MM-DD)", "Concepto"];
  if (version === PREVIOUS_SCOPED_VERSION) return [...prefix, "Importe total (CAD)", "Impuestos incluidos (CAD)", ...(kind === "income" ? ["Cliente (opcional)"] : []), "Contraparte / proveedor", "Observaciones"];
  if (version === EXPENSE_LAYOUT_VERSION) {
    if (kind !== "expense") throw new Error("La plantilla v8 corresponde a gastos.");
    return ["Fecha", "Categoría", "Gasto antes de impuestos (CAD)", "Valor", "Proveedor (opcional)", "Descripción del gasto"];
  }
  if (version === COST_EXPENSE_LAYOUT_VERSION) {
    if (kind !== "cost" && kind !== "expense") throw new Error("La plantilla v7 corresponde a costos y gastos.");
    const amountLabel = kind === "cost" ? "Costo antes de impuestos (CAD)" : "Gasto antes de impuestos (CAD)";
    return [...prefix, amountLabel, "Total pagado (CAD)", "Proveedor (opcional)", "Observaciones"];
  }
  if (version === INCOME_LAYOUT_VERSION) {
    if (kind !== "income") throw new Error("La versión 6 corresponde exclusivamente a ingresos.");
    return [...prefix, "Valor de venta antes de impuestos (CAD)", "Total cobrado (CAD)", "Cliente (opcional)", "Observaciones"];
  }
  const net = kind === "income" ? "Valor de venta antes de impuestos (CAD)" : kind === "cost" ? "Costo antes de impuestos (CAD)" : "Gasto antes de impuestos (CAD)";
  const total = kind === "income" ? "Total cobrado (CAD)" : "Total pagado (CAD)";
  return [...prefix, net, total, ...(kind === "income" ? ["Cliente (opcional)"] : []), "Contraparte / proveedor", "Observaciones"];
};
export const BULK_HEADERS = [
  "Folio del usuario (opcional)", "Fecha (AAAA-MM-DD)", "Entidad origen", "Entidad destino",
  "Concepto", "Importe total (CAD)", "Impuestos incluidos (CAD)",
  "Cliente (solo ingresos; opcional)", "Contraparte / proveedor", "Observaciones", "ID préstamo original",
] as const;
const OLD_BULK_HEADERS = [
  "Folio del usuario (opcional)", "Fecha (AAAA-MM-DD)", "Entidad origen", "Entidad destino",
  "Concepto", "Importe total (CAD)", "Impuestos incluidos (CAD)",
  "Contraparte / proveedor", "Observaciones", "ID préstamo original",
] as const;
const PAYMENT_HEADERS = ["Cuenta origen (opcional)", "Cuenta destino (opcional)", "Forma de pago (opcional)", "Clasificación (opcional)"] as const;
const INCOME_PAYMENT_HEADERS = ["Cuenta de recepción (opcional)", "Forma de pago (opcional)", "Clasificación (opcional)"] as const;
const COST_PAYMENT_HEADERS = ["Cuenta de salida (opcional)", "Forma de pago (opcional)", "Clasificación (opcional)", "Pagado por persona (opcional)"] as const;
const EXPENSE_PAYMENT_HEADERS = ["Fuente de pago", ...COST_PAYMENT_HEADERS.slice(1)];
const HST_HEADER = "HST incluido (CAD) (opcional)";
export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const ordinaryKinds = ["income", "cost", "expense"];
export const ALL_KINDS = Object.keys(movementLabels) as MovementKind[];

export type ImportableMovement = {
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
};
export type PreviewLine = {
  row: number;
  userFolio: string;
  date: string;
  entityText: string;
  customerText: string;
  amountCents: number;
  netCents: number;
  taxCents: number;
  docId: string;
  data: ImportableMovement | null;
  errors: string[];
  warnings: string[];
};

function trimValue(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw === "string" || typeof raw === "number") return String(raw).trim();
  if (raw instanceof Date) {
    // ExcelJS entrega fechas de Excel como medianoche UTC. Leerlas usando
    // getDate()/getMonth() en Ontario las convierte al día anterior.
    const year = raw.getUTCFullYear();
    return `${year}-${String(raw.getUTCMonth() + 1).padStart(2, "0")}-${String(raw.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof raw === "object" && "text" in raw && typeof raw.text === "string") return raw.text.trim();
  return "";
}
function isFormula(raw: unknown) {
  return typeof raw === "object" && raw !== null && ("formula" in raw || "sharedFormula" in raw);
}
function moneyValue(raw: unknown): number {
  if (isFormula(raw)) return NaN;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || Math.abs(raw * 100 - Math.round(raw * 100)) > 0.000001) return NaN;
    return Math.round(raw * 100);
  }
  const text = trimValue(raw);
  return dollarsToCents(text.replace(/,/g, ""));
}
function dateValue(raw: unknown): string {
  if (isFormula(raw)) return "";
  if (raw instanceof Date) return trimValue(raw);
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 1 || raw > 2958465) return "";
    return new Date(Math.round((raw - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const v = trimValue(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
  const parsed = new Date(`${v}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== v ? "" : v;
}
function token(id: string, name: string) { return `${name} [${id}]`; }
function pickByName<T extends { id: string; name: string }>(v: string, items: T[]): T | null {
  if (!v) return null;
  const matches = items.filter((x) => x.id === v || token(x.id, x.name) === v);
  if (matches.length === 1) return matches[0];
  const names = items.filter((x) => x.name.normalize("NFKC").trim().toLocaleLowerCase("es") === v.normalize("NFKC").trim().toLocaleLowerCase("es"));
  return names.length === 1 ? names[0] : null;
}
function customerToken(c: Customer, entities: Entity[]) {
  const owner = entities.find((e) => e.id === c.companyId)?.name ?? "Empresa desconocida";
  const code = c.code ? ` · ${c.code}` : "";
  return `${c.name}${code} — ${owner} [${c.id}]`;
}
function customerFromText(text: string, companyId: string, customers: Customer[], entities: Entity[]): Customer | null {
  if (!text || !companyId) return null;
  const normalized = (v: string) => v.normalize("NFKC").trim().toLocaleLowerCase("es");
  const available = customers.filter((c) => c.active && c.companyId === companyId);
  const exact = available.filter((c) => c.id === text || customerToken(c, entities) === text);
  if (exact.length === 1) return exact[0];
  // También se admite el código o nombre si son inequívocos dentro de la empresa.
  const byCode = available.filter((c) => c.code && normalized(c.code) === normalized(text));
  if (byCode.length === 1) return byCode[0];
  const byName = available.filter((c) => normalized(c.name) === normalized(text));
  return byName.length === 1 ? byName[0] : null;
}
function loanToken(m: Movement) { return `${m.date}: ${m.counterparty || m.description || "Préstamo"} [${m.id}]`; }
function loanFromText(text: string, movements: Movement[]): Movement | null {
  const loans = movements.filter((m) => m.kind === "loan" && !m.voided);
  return loans.find((m) => m.id === text || loanToken(m) === text) ?? null;
}
async function excelJs() {
  const mod = await import("exceljs");
  return mod.default;
}
function filenameDownload(data: BlobPart, filename: string) {
  const file = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadLayout(kind: MovementKind, entities: Entity[], categories: Category[], customers: Customer[], movements: Movement[], scopedEntityId = "",
  accounts: PaymentAccount[] = [], methods: PaymentMethod[] = [], types: MovementType[] = [], suppliers: Supplier[] = []) {
  if (isSpecialKind(kind)) {
    return downloadSpecialLayout(kind as SpecialKind,entities,categories,accounts,methods,movements,scopedEntityId);
  }
  if (ordinaryKinds.includes(kind)) {
    return downloadScopedLayout(kind, scopedEntityId, entities, categories, customers, accounts, methods, types, suppliers);
  }
  const ExcelJS = await excelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = "Nelcy Corporate Group";
  const info = wb.addWorksheet("Instrucciones");
  info.columns = [{ width: 35 }, { width: 95 }];
  info.addRow(["Formato de importación", PREVIOUS_BULK_VERSION]);
  info.addRow(["Tipo de operación", kind]);
  info.addRow(["Nombre", movementLabels[kind]]);
  info.addRow(["Uso", "Una hoja por tipo de operación. No renombrar 'Movimientos' ni cambiar los encabezados."]);
  info.addRow(["Folio del usuario", "Opcional. Puedes escribir tu factura/folio. La referencia interna se genera únicamente al confirmar la importación, nunca en el layout ni en la vista previa."]);
  info.addRow(["Fecha", "AAAA-MM-DD. También puedes usar una fecha real de Excel."]);
  info.addRow(["Impuestos", "Incluidos en el total. No se agregan al importe. Cero para préstamos, retiros y transferencias."]);
  info.addRow(["Catálogos", "Usa los valores de las listas de Excel o los IDs exactos mostrados en la pestaña Catálogos."]);
  info.addRow(["Clientes", "En INGRESOS puedes seleccionar un cliente de la pestaña Catalogos. Debe pertenecer a la Entidad destino (compañía). Para ventas generales, déjalo vacío."]);
  info.addRow(["Préstamos", "Para abonos, indica un préstamo existente y usa origen/destino invertidos."]);
  info.addRow(["Seguridad", "El archivo se valida en el navegador. Se guardan los movimientos confirmados, no el Excel."]);
  info.addRow(["Reimportación", "Con folio: se impide repetir el mismo folio por tipo y entidades. Sin folio: se detecta por contenido y ocurrencia; si dos movimientos son iguales usa folios diferentes."]);
  info.getRow(1).font = { bold: true, size: 13, color: { argb: "FF12365B" } };
  for (let i = 1; i <= 12; i++) { info.getCell(i, 1).font = { bold: true }; info.getRow(i).height = 26; }
  const catalog = wb.addWorksheet("Catalogos");
  const active = entities.filter((e) => e.active).sort((a,b) => a.name.localeCompare(b.name));
  const relevant = categories.filter((c) => c.active && c.kind === kind).sort((a,b) => a.name.localeCompare(b.name));
  const loans = movements.filter((m) => m.kind === "loan").sort((a,b)=> b.date.localeCompare(a.date));
  const activeCompanies = new Set(active.filter((e) => e.type === "company").map((e) => e.id));
  const activeCustomers = kind === "income" ? customers.filter((c) => c.active && activeCompanies.has(c.companyId)).sort((a,b) => a.companyId.localeCompare(b.companyId) || a.name.localeCompare(b.name)) : [];
  const activeAccounts = accounts.filter(a=>a.active);
  const activeMethods = methods.filter(m=>m.active);
  const activeTypes = types.filter(t=>t.active&&t.kind===kind);
  catalog.columns = [
    { header: "Entidades", width: 54 }, { header: "Conceptos", width: 54 },
    { header: "Préstamos existentes", width: 74 }, { header: "Clientes activos (empresa indicada)", width: 92 },
    {header:"Cuentas",width:58},{header:"Formas de pago",width:50},{header:"Clasificaciones",width:54},
  ];
  for (let i = 0; i < Math.max(active.length, relevant.length, loans.length, activeCustomers.length, activeAccounts.length, activeMethods.length, activeTypes.length); i++) {
    catalog.addRow([
      active[i] ? token(active[i].id, active[i].name) : "",
      relevant[i] ? token(relevant[i].id, relevant[i].name) : "",
      loans[i] ? loanToken(loans[i]) : "",
      activeCustomers[i] ? customerToken(activeCustomers[i], entities) : "",
      activeAccounts[i] ? token(activeAccounts[i].id,activeAccounts[i].name) : "",
      activeMethods[i] ? token(activeMethods[i].id,activeMethods[i].name) : "",
      activeTypes[i] ? token(activeTypes[i].id,activeTypes[i].name) : "",
    ]);
  }
  catalog.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  catalog.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF244C7D" } };
  const ws = wb.addWorksheet("Movimientos", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [...BULK_HEADERS, ...PAYMENT_HEADERS].map((header, i) => ({ header, width: [30,22,52,52,52,23,27,80,35,55,70,55,55,45,55][i] }));
  ws.getRow(1).height = 33;
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D365A" } };
  ws.autoFilter = { from: "A1", to: "O1" };
  if (active.length) wb.definedNames.add(`Catalogos!$A$2:$A$${active.length + 1}`, "ListaEntidades");
  if (relevant.length) wb.definedNames.add(`Catalogos!$B$2:$B$${relevant.length + 1}`, "ListaConceptos");
  if (loans.length) wb.definedNames.add(`Catalogos!$C$2:$C$${loans.length + 1}`, "ListaPrestamos");
  if (activeCustomers.length) wb.definedNames.add(`Catalogos!$D$2:$D$${activeCustomers.length + 1}`, "ListaClientes");
  if(activeAccounts.length)wb.definedNames.add("Catalogos!$E$2:$E$"+(activeAccounts.length+1),"ListaCuentas");
  if(activeMethods.length)wb.definedNames.add("Catalogos!$F$2:$F$"+(activeMethods.length+1),"ListaMetodos");
  if(activeTypes.length)wb.definedNames.add("Catalogos!$G$2:$G$"+(activeTypes.length+1),"ListaTipos");
  for (let row = 2; row <= 501; row++) {
    ws.getCell(row, 2).numFmt = "yyyy-mm-dd";
    ws.getCell(row, 6).numFmt = "#,##0.00";
    ws.getCell(row, 7).numFmt = "#,##0.00";
    if(activeAccounts.length)for(const col of [12,13])ws.getCell(row,col).dataValidation={type:"list",allowBlank:true,formulae:["ListaCuentas"]};
    if(activeMethods.length)ws.getCell(row,14).dataValidation={type:"list",allowBlank:true,formulae:["ListaMetodos"]};
    if(activeTypes.length)ws.getCell(row,15).dataValidation={type:"list",allowBlank:true,formulae:["ListaTipos"]};

    if (active.length) for (const col of [3,4]) ws.getCell(row,col).dataValidation = { type: "list", allowBlank: true, formulae: ["ListaEntidades"], showErrorMessage: true, errorTitle: "Entidad inválida", error: "Selecciona una entidad de Catalogos" };
    if (relevant.length) ws.getCell(row,5).dataValidation = { type: "list", allowBlank: true, formulae: ["ListaConceptos"], showErrorMessage: true, errorTitle: "Concepto inválido", error: "Selecciona un concepto de Catalogos" };
    if (loans.length && kind === "loan_repayment") ws.getCell(row,11).dataValidation = { type: "list", allowBlank: true, formulae: ["ListaPrestamos"] };
    if (kind === "income" && activeCustomers.length) ws.getCell(row,8).dataValidation = {
      type: "list", allowBlank: true, formulae: ["ListaClientes"],
      showErrorMessage: true, errorTitle: "Cliente no registrado", error: "Selecciona un cliente del catálogo. Debe pertenecer a la entidad destino.",
    };
  }
  const bytes = await wb.xlsx.writeBuffer();
  // ExcelJS returns a Uint8Array/Buffer; copy into a standard ArrayBuffer for Blob compatibility.
  const u8 = new Uint8Array(bytes);
  filenameDownload(u8.slice().buffer, `nelcy_${kind}_layout_v3.xlsx`);
}


// Layout por empresa para operaciones ordinarias: no muestra columnas de otras operaciones.
async function downloadScopedLayout(kind: MovementKind, entityId: string, entities: Entity[], categories: Category[], customers: Customer[],
  accounts: PaymentAccount[], methods: PaymentMethod[], types: MovementType[], suppliers: Supplier[]) {
  const company = entities.find((e) => e.id === entityId && e.type === "company" && e.active);
  if (!company) throw new Error("Selecciona una compañía activa antes de descargar el layout.");
  const ExcelJS = await excelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = "Nelcy Corporate Group";
  const info = wb.addWorksheet("Instrucciones");
  info.columns = [{ width: 36 }, { width: 95 }];
  const layoutVersion = kind === "income" ? INCOME_LAYOUT_VERSION : kind === "expense" ? EXPENSE_LAYOUT_VERSION : COST_EXPENSE_LAYOUT_VERSION;
  const instructions = [
    ["Formato de importación", layoutVersion], ["Tipo de operación", kind],
    ["ID empresa del layout", company.id], ["Empresa", company.name],
    ["Uso", "Esta plantilla registra movimientos únicamente en la empresa indicada. Para otra empresa descarga otra plantilla."],
    ["Fecha", "AAAA-MM-DD o fecha real de Excel."],
    ["Importes", kind==="income"?"Ingresos: conserva valor de venta y total.":"Costos y gastos: captura TOTAL; si HST es desconocido, deja subtotal y HST vacíos. Si hay HST, escribe su importe en la nueva columna al final."],
    ["Operaciones sin impuestos", "Si subtotal está vacío y hay total, se considera HST cero hasta que se capture un impuesto. Los layouts anteriores conservan su interpretación."],
    ["Cliente", "Solo en ingresos. El cliente es opcional para rendimientos de inversión, rides y comisiones del 3%."],
    ["Cuenta de recepción", "En ingresos selecciona RBC, TD u otra cuenta receptora de la compañía. No se solicita cuenta origen ni proveedor externo."],
    ["Identificador", "La aplicación asigna una referencia interna al importar; no necesitas folios manuales."],
    ["Duplicados", "Se detectan por contenido y ocurrencia. Dos filas iguales representan dos registros distintos dentro del mismo Excel."],
    ["Precaución", "No modifiques encabezados ni la empresa identificada en Instrucciones."],
  ];
  instructions.forEach((line) => info.addRow(line));
  info.getRow(1).font = { bold: true, color: { argb: "FF183F69" } };
  for (let r = 1; r <= instructions.length; r++) info.getCell(r, 1).font = { bold: true };
  const cats = categories.filter((c)=>c.active && c.kind===kind).sort((a,b)=>a.name.localeCompare(b.name));
  const activeAccounts=accounts.filter(a=>a.active&&a.companyId===company.id);
  const activeMethods=methods.filter(m=>m.active);
  const activeTypes=types.filter(t=>t.active&&t.kind===kind);
  const activeSuppliers=suppliers.filter(p=>p.active).sort((a,b)=>a.name.localeCompare(b.name));
  const activePeople=entities.filter(e=>e.active&&e.type==="personal");
  const clients = kind === "income" ? customers.filter((c)=>c.active && c.companyId===company.id).sort((a,b)=>a.name.localeCompare(b.name)) : [];
  const catalog = wb.addWorksheet("Catalogos");
  catalog.columns = [{header:"Conceptos",width:56},{header:"Clientes de esta empresa",width:80},{header:"Cuentas",width:60},{header:"Formas de pago",width:52},{header:"Clasificaciones",width:54},{header:"Proveedores frecuentes",width:56},{header:"Personas que adelantan pagos",width:66}];
  for(let i=0;i<Math.max(cats.length,clients.length,activeAccounts.length,activeMethods.length,activeTypes.length,activeSuppliers.length,activePeople.length);i++) catalog.addRow([
    cats[i] ? token(cats[i].id,cats[i].name):"",
    clients[i] ? customerToken(clients[i],entities):"",
    activeAccounts[i] ? token(activeAccounts[i].id,activeAccounts[i].name):"",
    activeMethods[i] ? token(activeMethods[i].id,activeMethods[i].name):"",
    activeTypes[i] ? token(activeTypes[i].id,activeTypes[i].name):"",
    activeSuppliers[i] ? token(activeSuppliers[i].id,activeSuppliers[i].name):"",
    activePeople[i] ? token(activePeople[i].id,activePeople[i].name):"",
  ]);
  catalog.getRow(1).font = {bold:true,color:{argb:"FFFFFFFF"}};
  catalog.getRow(1).fill = {type:"pattern",pattern:"solid",fgColor:{argb:"FF244C7D"}};
  const headers = kind === "income"
    ? [...scopedHeaders(kind, INCOME_LAYOUT_VERSION), ...INCOME_PAYMENT_HEADERS]
    : [...scopedHeaders(kind, layoutVersion), HST_HEADER, ...(kind === "expense" ? EXPENSE_PAYMENT_HEADERS : COST_PAYMENT_HEADERS)];
  const ws = wb.addWorksheet("Movimientos", {views:[{state:"frozen",ySplit:1}]});
  const widths = kind === "income" ? [22,54,24,28,80,65,50,48,54] : [22,54,24,28,65,65,24,50,48,54,58];
  ws.columns = headers.map((header,i)=>({header,width:widths[i]}));
  ws.getRow(1).height=32;
  ws.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};
  ws.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1D365A"}};
  ws.autoFilter={from:"A1",to:`${String.fromCharCode(64+headers.length)}1`};
  if (cats.length) wb.definedNames.add(`Catalogos!$A$2:$A$${cats.length+1}`,"ListaConceptos");
  if (clients.length) wb.definedNames.add(`Catalogos!$B$2:$B${clients.length+1}`,"ListaClientes");
  if(activeAccounts.length)wb.definedNames.add(`Catalogos!$C$2:$C${activeAccounts.length+1}`,"ListaCuentas");
  if(activeMethods.length)wb.definedNames.add(`Catalogos!$D$2:$D${activeMethods.length+1}`,"ListaMetodos");
  if(activeTypes.length)wb.definedNames.add(`Catalogos!$E$2:$E${activeTypes.length+1}`,"ListaTipos");
  if(activeSuppliers.length)wb.definedNames.add(`Catalogos!$F$2:$F${activeSuppliers.length+1}`,"ListaProveedores");
  if(activePeople.length)wb.definedNames.add(`Catalogos!$G$2:$G${activePeople.length+1}`,"ListaPersonas");
  for (let row=2;row<=501;row++) {
    ws.getCell(row,1).numFmt="yyyy-mm-dd";
    ws.getCell(row,3).numFmt="#,##0.00";
    ws.getCell(row,4).numFmt="#,##0.00";
    if (cats.length) ws.getCell(row,2).dataValidation={type:"list",allowBlank:true,formulae:["ListaConceptos"],showErrorMessage:true,errorTitle:"Concepto inválido",error:"Selecciona un concepto del catálogo"};
    if (kind === "income" && clients.length) ws.getCell(row,5).dataValidation={type:"list",allowBlank:true,formulae:["ListaClientes"],showErrorMessage:true,errorTitle:"Cliente inválido",error:"Selecciona un cliente de esta empresa"};
    // Ingresos: solo la cuenta receptora. Costos y gastos conservan su layout v5.
    if (kind!=="income" && activeSuppliers.length)ws.getCell(row,5).dataValidation={type:"list",allowBlank:true,formulae:["ListaProveedores"]};
    const accountColumns = kind === "income" ? [7] : [8];
    if(activeAccounts.length)for(const col of accountColumns)ws.getCell(row,col).dataValidation={type:"list",allowBlank:true,formulae:["ListaCuentas"]};
    if(activeMethods.length)ws.getCell(row,kind==="income"?8:9).dataValidation={type:"list",allowBlank:true,formulae:["ListaMetodos"]};
    if(activeTypes.length)ws.getCell(row,kind==="income"?9:10).dataValidation={type:"list",allowBlank:true,formulae:["ListaTipos"]};
    if(kind!=="income"&&activePeople.length)ws.getCell(row,11).dataValidation={type:"list",allowBlank:true,formulae:["ListaPersonas"]};
  }
  const data = await wb.xlsx.writeBuffer();
  const safeName = company.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").slice(0,35).replace(/^-|-$/g,"") || "empresa";
  filenameDownload(new Uint8Array(data).slice().buffer,`nelcy_${kind}_${safeName}_layout_${kind==="income"?"v6":kind==="expense"?"v8":"v7"}.xlsx`);
}

async function stableId(fields: string[]): Promise<string> {
  const contents = new TextEncoder().encode(fields.join("\u001f"));
  const hash = await crypto.subtle.digest("SHA-256", contents);
  return `imp_${Array.from(new Uint8Array(hash)).map((x)=>x.toString(16).padStart(2,"0")).join("").slice(0,40)}`;
}
const signature = (m: ImportableMovement | Movement) => {
  const fields = [
    m.date, m.kind, m.fromEntityId ?? "", m.toEntityId ?? "", m.categoryId ?? "",
    m.loanId ?? "", m.amountCents, m.taxCents, m.counterparty.toLocaleLowerCase("es"), m.description.toLocaleLowerCase("es"),
  ];
  // Mantener exactamente la firma anterior cuando no hay cliente para no duplicar
  // movimientos sin folio ya importados con layouts v2.
  if (m.customerId) fields.push(m.customerId);
  if (m.supplierId) fields.push("proveedor",m.supplierId);
  if (m.paidByEntityId) fields.push("adelanto",m.paidByEntityId);
  if (m.fundingEntityId) fields.push("fuente corporativa",m.fundingEntityId);
  if (m.fromAccountId || m.toAccountId || m.paymentMethodId || m.movementTypeId)
    fields.push("pagos",m.fromAccountId??"",m.toAccountId??"",m.paymentMethodId??"",m.movementTypeId??"");
  return fields.join("\u001f");
};

export async function parseBulkFile(file: File, entities: Entity[], categories: Category[], customers: Customer[], existing: Movement[], orgId: string,
  accounts: PaymentAccount[] = [], methods: PaymentMethod[] = [], types: MovementType[] = [], suppliers: Supplier[] = []) {
  if (file.size > MAX_IMPORT_BYTES) throw new Error("El archivo supera los 5 MB. Divide la carga en varios Excel.");
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new Error("Selecciona un archivo .xlsx generado con esta aplicación.");
  const ExcelJS = await excelJs();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await file.arrayBuffer()) as Parameters<typeof wb.xlsx.load>[0]);
  const info = wb.getWorksheet("Instrucciones");
  const ws = wb.getWorksheet("Movimientos");
  const layoutVersion = info ? trimValue(info.getCell("B1").value) : "";
  if (!ws || !info || ![EXPENSE_LAYOUT_VERSION, INCOME_LAYOUT_VERSION, COST_EXPENSE_LAYOUT_VERSION, BULK_VERSION, PREVIOUS_SCOPED_VERSION, PREVIOUS_BULK_VERSION, OLD_BULK_VERSION, LEGACY_PERSONAL_LAYOUT, ...Object.values(SPECIAL_TEMPLATES)].includes(layoutVersion)) {
    throw new Error("Formato no reconocido. Descarga el layout de Nelcy y coloca allí tus registros.");
  }
  const kind = trimValue(info.getCell("B2").value) as MovementKind;
  if(isSpecialVersion(layoutVersion)) {
    if(!isSpecialKind(kind)) throw new Error("Tipo financiero de plantilla especial inválido.");
    return parseSpecialWorkbook(wb,kind as SpecialKind,entities,categories,accounts,methods,existing,orgId);
  }
  if (!ALL_KINDS.includes(kind)) throw new Error("El tipo de movimiento del layout no es válido.");
  const scoped = layoutVersion === EXPENSE_LAYOUT_VERSION || layoutVersion === INCOME_LAYOUT_VERSION || layoutVersion === COST_EXPENSE_LAYOUT_VERSION || layoutVersion === BULK_VERSION || layoutVersion === PREVIOUS_SCOPED_VERSION;
  if (layoutVersion === INCOME_LAYOUT_VERSION && kind !== "income") throw new Error("La plantilla v6 solamente admite ingresos.");
  if (layoutVersion === COST_EXPENSE_LAYOUT_VERSION && !["cost","expense"].includes(kind)) throw new Error("La plantilla v7 solamente admite costos y gastos.");
  const scopedCompany = scoped ? entities.find((e)=>e.id === trimValue(info.getCell("B3").value) && e.active && e.type === "company") : undefined;
  if (scoped && (!scopedCompany || !ordinaryKinds.includes(kind))) throw new Error("La empresa del layout no es válida o ya no está activa. Descarga una plantilla nueva.");
  const headers = scoped ? scopedHeaders(kind, layoutVersion) :
    layoutVersion === OLD_BULK_VERSION ? [...OLD_BULK_HEADERS] : [...BULK_HEADERS];
  for (let i = 0; i < headers.length; i++) {
    if (trimValue(ws.getCell(1, i+1).value) !== headers[i]) throw new Error(`Encabezado incorrecto en columna ${i+1}. Usa un layout sin modificar.`);
  }
  const hasHstColumn = scoped && kind!=="income" && trimValue(ws.getCell(1,headers.length+1).value)===HST_HEADER;
  const extraStart = headers.length + (hasHstColumn?1:0) + 1;
  const isNewIncomeLayout = layoutVersion === INCOME_LAYOUT_VERSION;
  const isNewCostLayout = layoutVersion === COST_EXPENSE_LAYOUT_VERSION || layoutVersion === EXPENSE_LAYOUT_VERSION;
  const paymentHeaders = isNewIncomeLayout ? INCOME_PAYMENT_HEADERS : layoutVersion === EXPENSE_LAYOUT_VERSION ? EXPENSE_PAYMENT_HEADERS : isNewCostLayout ? COST_PAYMENT_HEADERS : PAYMENT_HEADERS;
  const hasPayments = (isNewCostLayout?paymentHeaders.slice(0,3):paymentHeaders).every((h,i)=>trimValue(ws.getCell(1,extraStart+i).value)===h);
  const hasFundingColumn = isNewCostLayout && trimValue(ws.getCell(1,extraStart+3).value)===COST_PAYMENT_HEADERS[3];
  if ((isNewIncomeLayout || isNewCostLayout) && !hasPayments) throw new Error("La plantilla nueva tiene columnas incompletas o renombradas.");
  // Las plantillas históricas v2-v5 conservan exactamente su interpretación.
  if (ws.rowCount > MAX_IMPORT_ROWS + 1) throw new Error(`Máximo ${MAX_IMPORT_ROWS} filas por archivo. Divide la carga.`);
  const activeEntities = entities.filter((e)=>e.active);
  const categoriesOfKind = categories.filter((c)=>c.active && c.kind === kind);
  const existingIds = new Set(existing.map((m)=>m.id));
  const existingById = new Map<string, Movement>(existing.map((m): [string, Movement] => [m.id, m]));
  const existingSignatures = new Set(existing.filter((m)=>!m.voided).map(signature));
  // La identidad económica no depende de vincular después un proveedor, cliente
  // o forma de pago. Sirve para detectar reimportaciones de layouts anteriores.
  const financialSignature=(m:ImportableMovement|Movement)=>[
    m.date,m.kind,m.fromEntityId??"",m.toEntityId??"",m.categoryId??"",
    m.loanId??"",m.amountCents,m.taxCents,
    m.counterparty.normalize("NFKC").trim().toLocaleLowerCase("es"),
    m.description.normalize("NFKC").trim().toLocaleLowerCase("es"),
  ].join("\u001f");
  const existingFinancialSignatures=new Set(existing.filter(m=>!m.voided).map(financialSignature));
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const occurrenceCount = new Map<string, number>();
  const rows: PreviewLine[] = [];
  let totalCents = 0;
  const reservedPayments = new Map<string,number>();
  for (let row = 2; row <= ws.rowCount; row++) {
    const inputValues = Array.from({ length: headers.length }, (_, col) => ws.getCell(row, col+1).value);
    // Internamente mantener las posiciones de la versión 3, sin exponer columnas irrelevantes.
    const values = isNewCostLayout ? [
      "", inputValues[0], scopedCompany?.id ?? "", "",
      inputValues[1], inputValues[2], inputValues[3],
      "", inputValues[4], inputValues[5], "",
    ] : isNewIncomeLayout ? [
      "", inputValues[0], "", scopedCompany?.id ?? "",
      inputValues[1], inputValues[2], inputValues[3],
      inputValues[4], "", inputValues[5], "",
    ] : scoped ? [
      "", inputValues[0],
      kind === "income" ? "" : scopedCompany?.id ?? "",
      kind === "income" ? scopedCompany?.id ?? "" : "",
      inputValues[1], inputValues[2], inputValues[3],
      kind === "income" ? inputValues[4] : "",
      kind === "income" ? inputValues[5] : inputValues[4],
      kind === "income" ? inputValues[6] : inputValues[5], "",
    ] : inputValues;
    // El layout no contiene identificadores precargados. Ignorar filas totalmente vacías.
    if (inputValues.every((v) => v === null || v === undefined || String(v).trim() === "")) continue;
    const errors: string[] = [];
    const warnings: string[] = [];
    if (values.some(isFormula)) errors.push("No se admiten fórmulas en los campos de captura; pega valores.");
    if (hasHstColumn && isFormula(ws.getCell(row,headers.length+1).value)) errors.push("HST no puede contener fórmulas.");
    if (hasPayments && paymentHeaders.slice(0,isNewCostLayout?3:paymentHeaders.length).some((_,i)=>isFormula(ws.getCell(row,extraStart+i).value))) errors.push("Cuentas, método y clasificación deben ser valores, no fórmulas.");
    if(hasFundingColumn && isFormula(ws.getCell(row,extraStart+3).value)) errors.push("La persona que adelantó el pago no puede contener fórmulas.");
    const userFolio = trimValue(values[0]);
    if (userFolio.length > 100) errors.push("El folio del usuario supera 100 caracteres.");
    const date = dateValue(values[1]);
    if (!date) errors.push("Fecha inválida: usa AAAA-MM-DD o una fecha de Excel.");
    const fromText = trimValue(values[2]);
    const toText = trimValue(values[3]);
    const from = pickByName(fromText, activeEntities);
    const to = pickByName(toText, activeEntities);
    const categoryText = trimValue(values[4]);
    const category = pickByName(categoryText, categoriesOfKind);
    // En v5 se capturan subtotal/neto y total; las versiones anteriores
    // conservan el esquema de total e impuestos explícitos para no reinterpretar datos.
    const modernAmounts = layoutVersion === EXPENSE_LAYOUT_VERSION || layoutVersion === BULK_VERSION || layoutVersion === INCOME_LAYOUT_VERSION || layoutVersion === COST_EXPENSE_LAYOUT_VERSION;
    const amountCents = modernAmounts ? moneyValue(values[6]) : moneyValue(values[5]);
    const hstText = hasHstColumn ? trimValue(ws.getCell(row,headers.length+1).value) : "";
    const hstExtraCents = hstText ? moneyValue(ws.getCell(row,headers.length+1).value) : 0;
    const netWasBlank = modernAmounts && kind!=="income" && trimValue(values[5])==="";
    const netInputCents = modernAmounts ? netWasBlank ? amountCents-hstExtraCents : moneyValue(values[5]) : NaN;
    const taxCents = modernAmounts ? amountCents - netInputCents : trimValue(values[6]) === "" ? 0 : moneyValue(values[6]);
    if (hasHstColumn && hstText && Number.isSafeInteger(taxCents) && taxCents!==hstExtraCents)
      errors.push("HST no coincide con el subtotal: deja subtotal vacío o ajusta los importes.");
    const oldLayout = layoutVersion === OLD_BULK_VERSION;
    const customerText = oldLayout ? "" : trimValue(values[7]);
    const inputCounterparty = trimValue(values[oldLayout ? 7 : 8]);
    const description = trimValue(values[oldLayout ? 8 : 9]);
    const loanText = trimValue(values[oldLayout ? 9 : 10]);
    const selectedSupplier = isNewCostLayout && inputCounterparty ? pickByName(inputCounterparty, suppliers.filter(p=>p.active)) : null;
    const selectedCustomer = kind === "income" && to
      ? customerFromText(customerText, to.id, customers, entities) : null;
    const counterparty = selectedCustomer ? selectedCustomer.name : selectedSupplier ? selectedSupplier.name : inputCounterparty;
    if (customerText && kind !== "income") errors.push("El campo Cliente solo se utiliza para ingresos.");
    if (kind === "income" && customerText && !selectedCustomer) errors.push("Cliente inexistente, inactivo o de otra compañía. Revisa la Entidad destino y la pestaña Catalogos.");
    if (selectedCustomer && inputCounterparty && inputCounterparty.normalize("NFKC").trim().toLocaleLowerCase("es") !== selectedCustomer.name.normalize("NFKC").trim().toLocaleLowerCase("es")) {
      errors.push("La contraparte no coincide con el cliente elegido. Déjala vacía o escribe el nombre del cliente.");
    }
    const loan = loanFromText(loanText, existing);
    const personalPayeeText=hasFundingColumn?trimValue(ws.getCell(row,extraStart+3).value):"";
    const personalPayer=personalPayeeText?pickByName(personalPayeeText,entities.filter(e=>e.type==="personal"&&e.active)):null;
    if(personalPayeeText&&!personalPayer)errors.push("La persona que adelantó el pago es inválida.");
    const paymentTexts = !hasPayments ? ["","","",""] : isNewIncomeLayout || isNewCostLayout
      ? isNewIncomeLayout
        ? ["", ...INCOME_PAYMENT_HEADERS.map((_,i)=>trimValue(ws.getCell(row,extraStart+i).value))]
        : [trimValue(ws.getCell(row,extraStart).value),"",...COST_PAYMENT_HEADERS.slice(1,3).map((_,i)=>trimValue(ws.getCell(row,extraStart+i+1).value))]
      : PAYMENT_HEADERS.map((_,i)=>trimValue(ws.getCell(row,extraStart+i).value));
    const accountFrom = paymentTexts[0] ? pickByName(paymentTexts[0], accounts.filter(a=>a.companyId===from?.id)) : null;
    const accountTo = paymentTexts[1] ? pickByName(paymentTexts[1], accounts.filter(a=>a.companyId===to?.id)) : null;
    const method = paymentTexts[2] ? pickByName(paymentTexts[2], methods) : null;
    const financialType = paymentTexts[3] ? pickByName(paymentTexts[3],types.filter(t=>t.kind===kind)) : null;
    if(personalPayer&&paymentTexts[0])errors.push("Un gasto adelantado por una persona no debe descontarse también de la cuenta de la empresa.");
    if (paymentTexts[0] && (!accountFrom || !accountFrom.active)) errors.push("Cuenta de origen desconocida, inactiva o de otra compañía.");
    if (paymentTexts[1] && (!accountTo || !accountTo.active)) errors.push("Cuenta de destino desconocida, inactiva o de otra compañía.");
    if (paymentTexts[2] && (!method || !method.active)) errors.push("Forma de pago desconocida o inactiva.");
    if (paymentTexts[3] && (!financialType || !financialType.active)) errors.push("Clasificación desconocida, inactiva o incompatible.");
    if (kind==="income" && paymentTexts[0]) errors.push("Un ingreso no utiliza cuenta de salida.");
    if ((kind==="cost"||kind==="expense") && paymentTexts[1]) errors.push("Los gastos no utilizan cuenta de recepción.");
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 100000000000) errors.push("Total inválido: utiliza un número positivo con máximo dos decimales.");
    if (modernAmounts && (!Number.isSafeInteger(netInputCents) || netInputCents <= 0 || netInputCents > amountCents))
      errors.push("Valor antes de impuestos inválido: debe ser positivo y no superar el total.");
    if (!Number.isSafeInteger(taxCents) || taxCents < 0 || taxCents > amountCents || (ordinaryKinds.includes(kind) && amountCents > 0 && taxCents === amountCents))
      errors.push(modernAmounts ? "Impuestos calculados inválidos: comprueba valor antes de impuestos y total." : "Impuesto inválido: debe ser menor al importe total. En el nuevo layout v5 ya no se captura manualmente.");
    if (counterparty.length > 160 || description.length > 500) errors.push("Contraparte u observaciones exceden el límite permitido.");
    const ordinary = ordinaryKinds.includes(kind);
    const requiresFrom = kind !== "income";
    const requiresTo = kind !== "cost" && kind !== "expense" && kind !== "liability_payment";
    if (requiresFrom && !from) errors.push("Origen no válido o ambiguo. Selecciona uno del catálogo.");
    if (requiresTo && !to) errors.push("Destino no válido o ambiguo. Selecciona uno del catálogo.");
    if (!requiresFrom && fromText) errors.push("Un ingreso no lleva entidad de origen.");
    if (!requiresTo && toText) errors.push("Este tipo de movimiento no lleva entidad de destino.");
    if (ordinary && !category) errors.push("Concepto inexistente, inactivo o de otra clasificación.");
    if (!ordinary && categoryText) errors.push("Este tipo no debe llevar concepto de ingreso/costo/gasto.");
    if (!ordinary && taxCents !== 0) errors.push("Impuestos incluidos deben ser 0 para transferencias, préstamos y retiros.");
    if (from && to && from.id === to.id && kind!=="account_transfer") errors.push("Origen y destino deben ser distintos.");
    if(kind==="account_transfer" && (from?.id!==to?.id || from?.type!=="company" || !accountFrom || !accountTo || accountFrom.id===accountTo.id)) errors.push("Retiro/traspaso: misma empresa y dos cuentas distintas.");
    if(kind==="liability_payment" && from?.type!=="company") errors.push("Pago de pasivos: la entidad de origen debe ser una empresa.");
    if (kind === "personal_draw" && (from?.type !== "company" || to?.type !== "personal")) errors.push("Retiro personal: origen empresa y destino personal.");
    if (kind === "loan_repayment") {
      if (!loan) errors.push("Selecciona un préstamo original existente.");
      else {
        if (from?.id !== loan.toEntityId || to?.id !== loan.fromEntityId) errors.push("El abono debe invertir origen y destino del préstamo.");
        const paid = existing.filter((m)=>m.kind === "loan_repayment" && !m.voided && m.loanId === loan.id).reduce((s,m)=>s+m.amountCents,0);
        const reserved = reservedPayments.get(loan.id) ?? 0;
        if (Number.isSafeInteger(amountCents) && amountCents > loan.amountCents - paid - reserved) errors.push("Abono supera el saldo nominal pendiente del préstamo.");
      }
    } else if (loanText) errors.push("El ID de préstamo solo aplica a abonos.");
    const movement: ImportableMovement = {
      date, kind, fromEntityId: requiresFrom ? from?.id ?? null : null,
      toEntityId: requiresTo ? to?.id ?? null : null,
      categoryId: ordinary ? category?.id ?? null : null,
      loanId: kind === "loan_repayment" ? loan?.id ?? null : null,
      amountCents, taxCents, counterparty, description,
      ...(selectedCustomer ? { customerId: selectedCustomer.id } : {}),
      ...(selectedSupplier ? { supplierId: selectedSupplier.id } : {}),
      ...(personalPayer ? { paidByEntityId: personalPayer.id } : {}),
      ...(accountFrom ? { fromAccountId: accountFrom.id } : {}),
      ...(accountTo ? { toAccountId: accountTo.id } : {}),
      ...(method ? { paymentMethodId: method.id } : {}),
      ...(financialType ? { movementTypeId: financialType.id } : {}),
      ...(userFolio ? { userFolio } : {}),
    };
    const rowSignature = signature(movement);
    const occurrence = (occurrenceCount.get(rowSignature) ?? 0) + 1;
    occurrenceCount.set(rowSignature, occurrence);
    // Con folio la identidad es el folio por tipo y entidades; sin folio se basa en
    // el contenido normalizado y la ocurrencia (idempotente al reimportar el mismo archivo).
    const docId = userFolio
      ? await stableId([orgId, "folio", kind, movement.fromEntityId ?? "", movement.toEntityId ?? "", userFolio.normalize("NFKC").trim().toLocaleLowerCase("es")])
      : await stableId([orgId, "sin-folio", rowSignature, String(occurrence)]);
    if (seenIds.has(docId)) errors.push("Folio duplicado dentro del archivo para este tipo y entidades.");
    seenIds.add(docId);
    if (existingIds.has(docId)) {
      const previous = existingById.get(docId);
      errors.push(previous && signature(previous) !== rowSignature
        ? "Este folio ya existe con datos distintos. No se modificará: revísalo manualmente."
        : "Movimiento ya importado; no se volverá a guardar.");
    }
    if (existingSignatures.has(rowSignature) && !existingIds.has(docId)) warnings.push("Coincide con un movimiento existente: posible duplicado.");
    if (existingFinancialSignatures.has(financialSignature(movement)) && !existingSignatures.has(rowSignature) && !existingIds.has(docId)) warnings.push("Coincide con un movimiento existente en importes y fecha; solo difieren atributos de pago.");
    if (seenSignatures.has(rowSignature) && !existingIds.has(docId)) warnings.push("Coincide con otra fila del mismo Excel: revísala.");
    seenSignatures.add(rowSignature);
    if (errors.length === 0) {
      totalCents += amountCents;
      if (kind === "loan_repayment" && loan) reservedPayments.set(loan.id, (reservedPayments.get(loan.id) ?? 0) + amountCents);
    }
    rows.push({ row, userFolio, date, entityText: fromText || toText, customerText: selectedCustomer?.name ?? customerText,
      amountCents, netCents: amountCents - taxCents, taxCents, docId,
      data: errors.length ? null : movement, errors, warnings });
  }
  if (!rows.length) throw new Error("No hay movimientos para importar. Completa al menos una fila del Excel.");
  return { kind, rows, totalCents };
}


export async function downloadExpenseReport(columns: string[], rows: (string | number)[][]) {
  const ExcelJS = await excelJs();
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Gastos");
  sheet.columns = columns.map(header => ({ header, width: header === "Descripción del gasto" ? 60 : 25 }));
  sheet.addRows(rows);
  for (const label of ["Valor", "HST"]) {
    const index = columns.indexOf(label);
    if (index >= 0) sheet.getColumn(index + 1).numFmt = '"$"#,##0.00';
  }
  sheet.getRow(1).font = { bold: true };
  filenameDownload(await workbook.xlsx.writeBuffer() as BlobPart, "Reporte_Gastos.xlsx");
}
