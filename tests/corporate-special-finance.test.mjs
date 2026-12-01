import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";

function transpile(path,aliases={}){
  const src=fs.readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const output=ts.transpileModule(src,{fileName:path,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const mod={exports:{}};
  new Function("module","exports","require",output)(mod,mod.exports,name=>{
    if(name==="exceljs")return {default:ExcelJS};
    if(name==="react"||name==="react/jsx-runtime"||name==="firebase/firestore"||name==="@/lib/firebase")return {};
    if(name in aliases)return aliases[name];
    throw Error("Unexpected module "+name);
  });
  return mod.exports;
}
const fin=transpile("src/lib/finance.ts");
const special=transpile("src/lib/special-excel.ts",{"@/lib/finance":fin});
const bulk=transpile("src/lib/bulk-excel.ts",{"@/lib/finance":fin,"@/lib/special-excel":special});
const catalog=transpile("src/components/catalog-import.tsx");
const entities=[
  {id:"cat",name:"Cataleya",type:"company",active:true},
  {id:"properties",name:"Properties",type:"company",active:true},
  {id:"nelcy",name:"Nelcy",type:"personal",active:true},
];
const categories=[{id:"utilities",name:"Utilities",kind:"personal_expense",active:true},{id:"insurance",name:"Insurance",kind:"personal_expense",active:true}];
const accounts=[
  {id:"rbc",name:"RBC",companyId:"cat",active:true},
  {id:"cash",name:"Caja",companyId:"cat",active:true},
  {id:"personal-td",name:"TD Nelcy",companyId:"nelcy",active:true},
  {id:"td-cataleya",name:"TD",companyId:"cat",active:true},
];
const methods=[{id:"etransfer",name:"E-Transfer",active:true}];
const original={id:"cost-1",date:"2026-11-13",kind:"cost",fromEntityId:"cat",toEntityId:null,
  categoryId:"payroll",loanId:null,amountCents:22000,taxCents:0,
  counterparty:"Vendor",description:"Paid on behalf",paidByEntityId:"nelcy"};
const loan={id:"loan-1",date:"2026-11-01",kind:"loan",fromEntityId:"cat",toEntityId:"properties",
  categoryId:null,loanId:null,amountCents:500000,taxCents:0,counterparty:"Properties",description:"Loan"};
function workbook(kind,scope=""){
  const wb=new ExcelJS.Workbook(),info=wb.addWorksheet("Instrucciones");
  info.getCell("B1").value=special.SPECIAL_TEMPLATES[kind];info.getCell("B2").value=kind;
  info.getCell("B3").value=scope;return{wb,sheet:wb.addWorksheet("Movimientos")};
}
const parse=(wb,kind,existing=[original,loan])=>special.parseSpecialWorkbook(wb,kind,entities,categories,
  accounts,methods,existing,"nelcy-group");

test("government tax payments use dedicated layout and do not reduce operating profit",async()=>{
  const {wb,sheet}=workbook("liability_payment","cat");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)",
    "Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","HST payable","CRA",1100,"RBC [rbc]","E-Transfer [etransfer]","","Quarterly"]);
  const out=await parse(wb,"liability_payment");
  assert.deepEqual(out.rows[0].errors,[]);
  const row=out.rows[0].data;assert.equal(row.fromEntityId,"cat");assert.equal(row.toEntityId,null);
  assert.equal(row.taxCents,0);assert.equal(fin.profitability([row],new Set(["cat"])).operating,0);
});

test("loan repayment remains linked to original loan and checks pending balance",async()=>{
  const {wb,sheet}=workbook("loan_repayment");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Préstamo original","Abono pagado (CAD)","Cuenta de salida (opcional)",
    "Cuenta de recepción (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","loan-1",1200,"","RBC [rbc]","","","First repayment"]);
  const out=await parse(wb,"loan_repayment");assert.deepEqual(out.rows[0].errors,[]);
  assert.equal(out.rows[0].data.loanId,"loan-1");
  assert.equal(out.rows[0].data.fromEntityId,"properties");
  assert.equal(out.rows[0].data.toEntityId,"cat");
  sheet.addRow(["2026-11-21","loan-1",4100,"","RBC [rbc]","","","Too much"]);
  const invalid=await parse(wb,"loan_repayment");
  assert.ok(invalid.rows[1].errors.some(e=>e.includes("supera saldo")));
});

test("personal costs are recorded separately from company profitability",async()=>{
  const {wb,sheet}=workbook("personal_expense","nelcy");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)",
    "Cuenta de salida","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"]);
  sheet.addRow(["2026-11-14","Utilities",155,"TD [td-cataleya]","E-Transfer [etransfer]","Hydro","Home electricity",""]);
  const out=await parse(wb,"personal_expense");assert.deepEqual(out.rows[0].errors,[]);
  assert.equal(out.rows[0].data.categoryId,"utilities");assert.equal(out.rows[0].data.fromEntityId,"nelcy");
  assert.equal(fin.profitability([out.rows[0].data],new Set(["cat"])).expense,0);
  assert.equal(out.rows[0].data.fundingEntityId,"cat");
  assert.equal(fin.selectedCashDelta(out.rows[0].data,new Set(["nelcy"])),0);
  assert.equal(fin.selectedCashDelta(out.rows[0].data,new Set(["cat"])),-15500);
});

test("one exact reimbursement avoids counting the company expense twice",async()=>{
  const {wb,sheet}=workbook("reimbursement");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Gasto original adelantado por persona","Total reembolsado (CAD)",
    "Cuenta empresarial de salida (opcional)","Cuenta personal receptora (opcional)",
    "Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","cost-1",220,"RBC [rbc]","TD Nelcy [personal-td]","E-Transfer [etransfer]","","Repaid"]);
  const out=await parse(wb,"reimbursement");assert.deepEqual(out.rows[0].errors,[]);
  assert.equal(out.rows[0].docId,"reimb_cost-1");
  assert.equal(out.rows[0].data.reimbursedMovementId,"cost-1");
  assert.equal(fin.selectedCashDelta(original,new Set(["cat"])),0);
  assert.equal(fin.selectedCashDelta(out.rows[0].data,new Set(["cat"])),-22000);
  assert.equal(fin.profitability([original,out.rows[0].data],new Set(["cat"])).cost,22000);
  const duplicate=await parse(wb,"reimbursement",[original,loan,{...out.rows[0].data,id:"reimb_cost-1"}]);
  assert.ok(duplicate.rows[0].errors.some(e=>e.includes("ya fue reembolsado")||e.includes("ya importado")));
});

test("one reimbursement cannot be partial or exceed original amount",async()=>{
  const {wb,sheet}=workbook("reimbursement");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Gasto original adelantado por persona","Total reembolsado (CAD)",
    "Cuenta empresarial de salida (opcional)","Cuenta personal receptora (opcional)","Forma de pago (opcional)",
    "Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","cost-1",100,"","","","","Partial"]);
  const out=await parse(wb,"reimbursement");
  assert.ok(out.rows[0].errors.some(e=>e.includes("total exacto")));
});

test("public Excel importer routes all four special template versions instead of rejecting them",async()=>{
  const cases=[
    {kind:"liability_payment",scope:"cat",headers:["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)","Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"],
      line:["2026-11-20","Government HST","CRA",100,"RBC [rbc]","","","Tax"]},
    {kind:"loan_repayment",scope:"",headers:["Fecha (AAAA-MM-DD)","Préstamo original","Abono pagado (CAD)","Cuenta de salida (opcional)","Cuenta de recepción (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"],
      line:["2026-11-20","loan-1",200,"","RBC [rbc]","","","Loan"]},
    {kind:"personal_expense",scope:"nelcy",headers:["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)","Cuenta de salida","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"],
      line:["2026-11-20","Utilities",75,"TD [td-cataleya]","","Hydro","Personal",""]},
    {kind:"reimbursement",scope:"",headers:["Fecha (AAAA-MM-DD)","Gasto original adelantado por persona","Total reembolsado (CAD)","Cuenta empresarial de salida (opcional)","Cuenta personal receptora (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"],
      line:["2026-11-20","cost-1",220,"RBC [rbc]","TD Nelcy [personal-td]","","","Return"]},
  ];
  for(const {kind,scope,headers,line} of cases){
    const {wb,sheet}=workbook(kind,scope);sheet.addRow(headers);sheet.addRow(line);
    const raw=new Uint8Array(await wb.xlsx.writeBuffer());
    const file={name:"special.xlsx",size:raw.byteLength,arrayBuffer:async()=>raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)};
    const parsed=await bulk.parseBulkFile(file,entities,categories,[],[original,loan],"nelcy-group",accounts,methods,[],[]);
    assert.equal(parsed.kind,kind);assert.deepEqual(parsed.rows[0].errors,[],kind);
  }
});

test("distinct personal expense concepts never collide in deterministic import IDs",async()=>{
  const {wb,sheet}=workbook("personal_expense","nelcy");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)",
    "Cuenta de salida","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"]);
  sheet.addRow(["2026-11-20","Utilities",80,"TD [td-cataleya]","","Recurring","November",""]);
  sheet.addRow(["2026-11-20","Insurance",80,"TD [td-cataleya]","","Recurring","November",""]);
  const parsed=await parse(wb,"personal_expense");
  assert.deepEqual(parsed.rows.map(r=>r.errors),[[],[]]);
  assert.notEqual(parsed.rows[0].docId,parsed.rows[1].docId);
});

test("old and new category catalog Excel headers are both accepted",async()=>{
  for(const header of ["Clasificación (Ingreso/Costo/Gasto)","Clasificación (Ingreso/Costo/Gasto/Gasto personal)"]){
    const wb=new ExcelJS.Workbook();
    const info=wb.addWorksheet("Instrucciones");
    info.getCell("B1").value="NELCY-CATALOG-1";
    info.getCell("B2").value="categories";
    const sheet=wb.addWorksheet("Catalogo");
    sheet.addRow(["Nombre",header]);
    sheet.addRow(["Company Expense","Gasto"]);
    if(header.includes("personal"))sheet.addRow(["Utilities","Gasto personal"]);
    const raw=new Uint8Array(await wb.xlsx.writeBuffer());
    const file={name:"categories.xlsx",size:raw.byteLength,arrayBuffer:async()=>raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)};
    const rows=await catalog.parse(file,"categories",[],[]);
    assert.deepEqual(rows.map(r=>r.errors),rows.map(()=>[]));
    assert.equal(rows[0].type,"expense");
    if(header.includes("personal"))assert.equal(rows[1].type,"personal_expense");
  }
});

test("same special tax folio from two different companies has distinct deterministic IDs",async()=>{
  const heads=["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)",
    "Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"];
  const make=async (company)=>{
    const {wb,sheet}=workbook("liability_payment",company);
    sheet.addRow(heads);sheet.addRow(["2026-11-20","HST remittance","CRA",100,"","","001","Tax period"]);
    return parse(wb,"liability_payment");
  };
  const a=await make("cat"),b=await make("properties");
  assert.deepEqual(a.rows[0].errors,[]);
  assert.deepEqual(b.rows[0].errors,[]);
  assert.notEqual(a.rows[0].docId,b.rows[0].docId);
  assert.equal(a.rows[0].data.fromEntityId,"cat");
  assert.equal(b.rows[0].data.fromEntityId,"properties");
});
test("personal expense editing always normalizes destination to null",()=>{
  const src=fs.readFileSync(new URL("../src/components/movement-actions.tsx",import.meta.url),"utf8");
  assert.match(src,/function outgoingEntity[^\n]*kind === "personal_expense" \? null : value/);
});

test("special workbook preserves historical layout v3/v5 folio IDs and refuses reimport",async()=>{
  const oldId=(kind,from,to,folio)=>"imp_"+createHash("sha256").update(
    ["nelcy-group","folio",kind,from,to,folio.toLocaleLowerCase("es")].join("\u001f")).digest("hex").slice(0,40);

  const taxHeaders=["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)",
    "Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"];
  const tax=workbook("liability_payment","cat");
  tax.sheet.addRow(taxHeaders);
  tax.sheet.addRow(["2026-11-20","HST payable","CRA",100,"","","A001","Tax"]);
  const taxId=oldId("liability_payment","cat","","A001");
  const taxMovement={id:taxId,date:"2026-11-20",kind:"liability_payment",
    fromEntityId:"cat",toEntityId:null,categoryId:null,loanId:null,
    counterparty:"CRA",description:"HST payable — Tax",amountCents:10000,taxCents:0,createdBy:"operator",userFolio:"A001"};
  const resTax=await parse(tax.wb,"liability_payment",[original,loan,taxMovement]);
  assert.equal(resTax.rows[0].docId,taxId);
  assert.ok(resTax.rows[0].errors.some(e=>e.includes("ya importado")));

  const loanSheet=workbook("loan_repayment");
  loanSheet.sheet.addRow(["Fecha (AAAA-MM-DD)","Préstamo original","Abono pagado (CAD)",
    "Cuenta de salida (opcional)","Cuenta de recepción (opcional)",
    "Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  loanSheet.sheet.addRow(["2026-11-22","loan-1",200,"","","","R001","Repayment"]);
  const repaymentId=oldId("loan_repayment","properties","cat","R001");
  const repayment={id:repaymentId,date:"2026-11-22",kind:"loan_repayment",
    fromEntityId:"properties",toEntityId:"cat",categoryId:null,loanId:"loan-1",
    counterparty:"Properties",description:"Repayment",amountCents:20000,taxCents:0,createdBy:"operator",userFolio:"R001"};
  const resLoan=await parse(loanSheet.wb,"loan_repayment",[original,loan,repayment]);
  assert.equal(resLoan.rows[0].docId,repaymentId);
  assert.ok(resLoan.rows[0].errors.some(e=>e.includes("ya importado")));
});

test("ledger table prioritizes stored counterparty snapshot over changed supplier catalog name",()=>{
  const src=fs.readFileSync(new URL("../src/app/page.tsx",import.meta.url),"utf8");
  assert.match(src,/m\.counterparty \|\| \(m\.supplierId \? suppliers\.find/);
});

test("special tax workbook rejects identical historical no-folio records with different IDs",async()=>{
  const {wb,sheet}=workbook("liability_payment","cat");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)",
    "Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","GST/HST payable","CRA",300,"","","","November"]);
  const old={id:"imp_historical-v3-original",date:"2026-11-20",kind:"liability_payment",
    fromEntityId:"cat",toEntityId:null,categoryId:null,loanId:null,
    counterparty:"CRA",description:"GST/HST payable — November",amountCents:30000,taxCents:0,
    createdBy:"operator"};
  const result=await parse(wb,"liability_payment",[old]);
  assert.equal(result.rows[0].data,null);
  assert.ok(result.rows[0].errors.some(e=>e.includes("idéntico ya registrado")));
  assert.equal(result.totalCents,0);
});
test("special tax workbook flags ambiguous historical no-folio payment for explicit confirmation",async()=>{
  const {wb,sheet}=workbook("liability_payment","cat");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de impuesto/obligación","Beneficiario (CRA u otro)",
    "Total pagado (CAD)","Cuenta de salida (opcional)","Forma de pago (opcional)","Folio (opcional)","Observaciones"]);
  sheet.addRow(["2026-11-20","GST/HST payable","CRA",300,"","","","New reference"]);
  const historical={id:"old-random-1",date:"2026-11-20",kind:"liability_payment",
    fromEntityId:"cat",toEntityId:null,categoryId:null,loanId:null,
    counterparty:"CRA",description:"Original tax entry",amountCents:30000,taxCents:0,
    createdBy:"operator"};
  const result=await parse(wb,"liability_payment",[historical]);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.ok(result.rows[0].warnings.some(e=>e.includes("Posible duplicado histórico")));
});

test("special Excel rejects ambiguous comma decimal while preserving valid thousands separator",async()=>{
  const {wb,sheet}=workbook("personal_expense","nelcy");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)",
    "Cuenta de salida","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"]);
  sheet.addRow(["2026-11-20","Utilities","13,80","","","Hydro","ambiguous comma decimal",""]);
  sheet.addRow(["2026-11-21","Utilities","1,380.20","","","Hydro","valid grouped thousands",""]);
  const out=await parse(wb,"personal_expense");
  assert.equal(out.rows[0].data,null,"ambiguous decimal must be rejected");
  assert.ok(out.rows[0].errors.some(e=>e.includes("Importe inválido")));
  assert.deepEqual(out.rows[1].errors,[]);
  assert.equal(out.rows[1].amountCents,138020);
});

test("personal v2 only accepts TD belonging to Cataleya, not a personal or other account",async()=>{
  assert.deepEqual(fin.cataleyaTdAccounts(entities,accounts).map(a=>a.id),["td-cataleya"]);
  assert.deepEqual(fin.cataleyaTdAccounts(
    [...entities,{id:"cat-case",name:"CATАLEYA",type:"company",active:true}],
    [...accounts,{id:"td-lower",name:"td",companyId:"cat",active:true},
      {id:"td-case",name:"TD",companyId:"cat-case",active:true}]
  ).map(a=>a.id),["td-cataleya"],"Frontend must not offer names that Firestore rejects");
  const {wb,sheet}=workbook("personal_expense","nelcy");
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)",
    "Cuenta de salida","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"]);
  sheet.addRow(["2026-11-22","Utilities",25,"TD Nelcy [personal-td]","","Hydro","Wrong owner",""]);
  const result=await parse(wb,"personal_expense");
  assert.ok(result.rows[0].errors.some(e=>e.includes("Solo puedes seleccionar TD")));
  sheet.getCell("D2").value="RBC [rbc]";
  const other=await parse(wb,"personal_expense");
  assert.ok(other.rows[0].errors.some(e=>e.includes("Solo puedes seleccionar TD")));
});
test("personal v1 remains importable with its prior personal-account ownership",async()=>{
  const {wb,sheet}=workbook("personal_expense","nelcy");
  wb.getWorksheet("Instrucciones").getCell("B1").value=special.LEGACY_PERSONAL_LAYOUT;
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto de gasto personal","Total pagado (CAD)",
    "Cuenta personal de salida (opcional)","Forma de pago (opcional)","Beneficiario","Observaciones","Folio (opcional)"]);
  sheet.addRow(["2026-11-24","Utilities",40,"TD Nelcy [personal-td]","","Hydro","Legacy",""]);
  const raw=new Uint8Array(await wb.xlsx.writeBuffer());
  const file={name:"personal-v1.xlsx",size:raw.byteLength,arrayBuffer:async()=>raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)};
  const result=await bulk.parseBulkFile(file,entities,categories,[],[original,loan],"nelcy-group",accounts,methods,[],[]);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.fromAccountId,"personal-td");
  assert.equal(result.rows[0].data.fundingEntityId,undefined);
});
