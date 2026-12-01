import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";
import ExcelJS from "exceljs";
const require=createRequire(import.meta.url);
function compile(relative,aliases={}){
  const source=readFileSync(new URL("../"+relative,import.meta.url),"utf8");
  const output=ts.transpileModule(source,{fileName:relative,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const local={exports:{}};
  new Function("module","exports","require",output)(local,local.exports,(name)=>name==="exceljs"?{default:ExcelJS}:aliases[name]??require(name));
  return local.exports;
}
const fin=compile("src/lib/finance.ts");
const special=compile("src/lib/special-excel.ts",{"@/lib/finance":fin});
const bulk=compile("src/lib/bulk-excel.ts",{"@/lib/finance":fin,"@/lib/special-excel":special});
const entities=[{id:"cat",name:"CAT",type:"company",active:true},{id:"personal",name:"Nelcy",type:"personal",active:true}];
const categories=[{id:"payroll",name:"Payroll",kind:"cost",active:true}];
const accounts=[{id:"rbc",companyId:"cat",name:"RBC",active:true},{id:"cash",companyId:"cat",name:"Cash",active:true}];
const methods=[{id:"etransfer",name:"E-Transfer",active:true}];
const types=[{id:"cash-transfer",name:"Retiros",kind:"account_transfer",active:true}];
const suppliers=[{id:"hydro",name:"Hydro One",active:true}];
function workbook(version,kind,scoped){
  const wb=new ExcelJS.Workbook();
  const info=wb.addWorksheet("Instrucciones");
  info.getCell("B1").value=version;
  info.getCell("B2").value=kind;
  if(scoped)info.getCell("B3").value="cat";
  const sheet=wb.addWorksheet("Movimientos");
  return {wb,sheet};
}
async function parse(wb){
  const raw=await wb.xlsx.writeBuffer();
  const file={name:"nelcy-test.xlsx",size:raw.byteLength,arrayBuffer:async()=>raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)};
  return bulk.parseBulkFile(file,entities,categories,[],[], "nelcy-group",accounts,methods,types,suppliers);
}
const scopedCost=["Fecha (AAAA-MM-DD)","Concepto","Costo antes de impuestos (CAD)","Total pagado (CAD)","Contraparte / proveedor","Observaciones"];
test("cost/expense accepts subtotal+total, total+HST or total-only without invented tax",()=>{
  let a=fin.expenseAmounts("1130","1000","");
  assert.equal(a.valid,true);assert.equal(a.taxCents,13000);assert.equal(a.netCents,100000);
  a=fin.expenseAmounts("1130","","130");
  assert.equal(a.valid,true);assert.equal(a.netCents,100000);
  a=fin.expenseAmounts("1130","","");
  assert.equal(a.valid,true);assert.equal(a.netCents,113000);assert.equal(a.taxCents,0);
  a=fin.expenseAmounts("1130","1000","100");
  assert.equal(a.valid,false,"inconsistent tax must not be silently rewritten");
  a=fin.expenseAmounts("1130","invalid","");
  assert.equal(a.valid,false);
});

test("existing v5 cost layout and net-before-tax amounts remain compatible",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-5","cost",true);
  sheet.addRow(scopedCost);
  sheet.addRow(["2026-07-01","Payroll",1305,1500,"Vendor","Original"]);
  const result=await parse(wb);
  assert.equal(result.rows.length,1);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.amountCents,150000);
  assert.equal(result.rows[0].data.taxCents,19500);
});
test("total without receipt uses HST zero, subtotal equal to total",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-5","cost",true);
  sheet.addRow(scopedCost);
  sheet.addRow(["2026-07-02","Payroll",null,1500,"Vendor","No receipt"]);
  const result=await parse(wb);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].netCents,150000);
  assert.equal(result.rows[0].taxCents,0);
});
test("optional trailing HST/account/payment fields are imported per transaction",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-5","cost",true);
  sheet.addRow([...scopedCost,"HST incluido (CAD) (opcional)","Cuenta origen (opcional)","Cuenta destino (opcional)","Forma de pago (opcional)","Clasificación (opcional)"]);
  sheet.addRow(["2026-07-03","Payroll",null,1500,"Vendor","With receipt",195,"RBC [rbc]","","E-Transfer [etransfer]",""]);
  const result=await parse(wb);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].netCents,130500);
  assert.equal(result.rows[0].taxCents,19500);
  assert.equal(result.rows[0].data.fromAccountId,"rbc");
  assert.equal(result.rows[0].data.paymentMethodId,"etransfer");
});
test("own-company withdrawal from RBC to petty cash is not an operating expense",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-3","account_transfer",false);
  sheet.addRow([
    "Folio del usuario (opcional)","Fecha (AAAA-MM-DD)","Entidad origen","Entidad destino",
    "Concepto","Importe total (CAD)","Impuestos incluidos (CAD)",
    "Cliente (solo ingresos; opcional)","Contraparte / proveedor","Observaciones","ID préstamo original",
    "Cuenta origen (opcional)","Cuenta destino (opcional)","Forma de pago (opcional)","Clasificación (opcional)"
  ]);
  sheet.addRow(["","2026-07-30","CAT","CAT","",3000,0,"","ATM","Petty cash","","RBC [rbc]","Cash [cash]","", "Retiros [cash-transfer]"]);
  const result=await parse(wb);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.fromEntityId,"cat");
  assert.equal(result.rows[0].data.toEntityId,"cat");
  assert.equal(result.rows[0].data.fromAccountId,"rbc");
  assert.equal(result.rows[0].data.toAccountId,"cash");
  assert.equal(result.rows[0].data.movementTypeId,"cash-transfer");
  assert.equal(fin.profitability([{...result.rows[0].data,id:"test",createdBy:"user"}],new Set(["cat"])).operating,0);
});
test("tax amount inconsistent with entered subtotal is rejected",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-5","cost",true);
  sheet.addRow([...scopedCost,"HST incluido (CAD) (opcional)","Cuenta origen (opcional)","Cuenta destino (opcional)","Forma de pago (opcional)","Clasificación (opcional)"]);
  sheet.addRow(["2026-07-12","Payroll",1305,1500,"Vendor","",100,"","","",""]);
  const result=await parse(wb);
  assert.ok(result.rows[0].errors.some(e=>e.includes("HST no coincide")));
});
test("government liability payment changes cash but not operating profit",()=>{
  const movement={id:"passive",date:"2026-07-14",kind:"liability_payment",
    fromEntityId:"cat",toEntityId:null,categoryId:null,loanId:null,
    counterparty:"CRA",description:"HST payable",amountCents:508536,taxCents:0,createdBy:"test"};
  assert.equal(fin.profitability([movement],new Set(["cat"])).operating,0);
  assert.equal(fin.selectedCashDelta(movement,new Set(["cat"])),-508536);
});
test("new income v6 omits origin account and vendor while accepting income without customer",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-6","income",true);
  sheet.addRow([
    "Fecha (AAAA-MM-DD)","Concepto","Valor de venta antes de impuestos (CAD)","Total cobrado (CAD)",
    "Cliente (opcional)","Observaciones","Cuenta de recepción (opcional)","Forma de pago (opcional)","Clasificación (opcional)"
  ]);
  sheet.addRow(["2026-09-14","Interest",1000,1000,"","GIC rendimiento anual","RBC [rbc]","",""]);
  const result=await bulk.parseBulkFile({name:"income.xlsx",size:(await wb.xlsx.writeBuffer()).byteLength,
    arrayBuffer:async()=>{const raw=await wb.xlsx.writeBuffer();return raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);}},
    entities,[{id:"interest",name:"Interest",kind:"income",active:true}],[],[],"nelcy-group",accounts,methods,types,suppliers);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.fromEntityId,null);
  assert.equal(result.rows[0].data.toEntityId,"cat");
  assert.equal(result.rows[0].data.toAccountId,"rbc");
  assert.equal(result.rows[0].data.counterparty,"");
  assert.equal(result.rows[0].data.description,"GIC rendimiento anual");
});
test("new cost v7 links catalog supplier with source account and optional HST",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-7","cost",true);
  sheet.addRow([
    "Fecha (AAAA-MM-DD)","Concepto","Costo antes de impuestos (CAD)","Total pagado (CAD)",
    "Proveedor (opcional)","Observaciones","HST incluido (CAD) (opcional)",
    "Cuenta de salida (opcional)","Forma de pago (opcional)","Clasificación (opcional)"
  ]);
  sheet.addRow(["2026-09-14","Payroll",100,113,"Hydro One [hydro]","Service",13,"RBC [rbc]","E-Transfer [etransfer]",""]);
  const result=await parse(wb);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.fromAccountId,"rbc");
  assert.equal(result.rows[0].data.supplierId,"hydro");
  assert.equal(result.rows[0].data.counterparty,"Hydro One");
  assert.equal(result.rows[0].data.taxCents,1300);
});
test("new cost v7 preserves occasional vendor text when not in supplier catalog",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-7","cost",true);
  sheet.addRow([
    "Fecha (AAAA-MM-DD)","Concepto","Costo antes de impuestos (CAD)","Total pagado (CAD)",
    "Proveedor (opcional)","Observaciones","HST incluido (CAD) (opcional)",
    "Cuenta de salida (opcional)","Forma de pago (opcional)","Clasificación (opcional)"
  ]);
  sheet.addRow(["2026-09-15","Payroll",100,100,"Occasional Vendor","No HST",null,"RBC [rbc]","",""]);
  const result=await parse(wb);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.counterparty,"Occasional Vendor");
  assert.equal(result.rows[0].data.supplierId,undefined);
  assert.equal(result.rows[0].data.taxCents,0);
});
test("Control lease remains mandatory in production and preview security rules",()=>{
  const config=JSON.parse(readFileSync(new URL("../firebase.json",import.meta.url),"utf8"));
  assert.equal(config.firestore.rules,"firestore.production.rules","default deployment must remain license-gated");
  for(const filename of ["firestore.production.rules","firestore.preview.rules"]){
    const txt=readFileSync(new URL("../"+filename,import.meta.url),"utf8");
    assert.ok(txt.includes("hasActiveControlLease(orgId)"));
    assert.ok(txt.includes("validAccountForEntity(orgId, accountId, entityId)"));
    assert.ok(txt.includes("validMovementTypeRef(orgId"));
    assert.ok(txt.includes("d.fromAccountId != d.toAccountId"));
    assert.ok(txt.includes("match /suppliers/{supplierId}"));
    assert.ok(txt.includes("hasActiveControlLease(orgId)"));
  }
});

test("new v7 supplier link still flags old v5 costs as probable duplicates",async()=>{
  const {wb,sheet}=workbook("NELCY-LAYOUT-7","cost",true);
  sheet.addRow(["Fecha (AAAA-MM-DD)","Concepto","Costo antes de impuestos (CAD)","Total pagado (CAD)",
    "Proveedor (opcional)","Observaciones","HST incluido (CAD) (opcional)",
    "Cuenta de salida (opcional)","Forma de pago (opcional)","Clasificación (opcional)","Pagado por persona (opcional)"]);
  sheet.addRow(["2026-07-03","Payroll",100,113,"Hydro One [hydro]","Service",13,"","","",""]);
  const historical={
    id:"imp_old-v5",date:"2026-07-03",kind:"cost",fromEntityId:"cat",toEntityId:null,
    categoryId:"payroll",loanId:null,counterparty:"Hydro One",description:"Service",
    amountCents:11300,taxCents:1300,createdBy:"old-user",
  };
  const raw=new Uint8Array(await wb.xlsx.writeBuffer());
  const file={name:"new-v7.xlsx",size:raw.byteLength,
    arrayBuffer:async()=>raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)};
  const result=await bulk.parseBulkFile(file,entities,categories,[],[historical],"nelcy-group",
    accounts,methods,types,suppliers);
  assert.deepEqual(result.rows[0].errors,[]);
  assert.equal(result.rows[0].data.supplierId,"hydro");
  assert.ok(result.rows[0].warnings.some(w=>w.includes("Coincide con un movimiento existente")),
    "existing financial record must require explicit duplicate confirmation, even with a new supplier ID");
});

test("expense v8 and legacy v7 produce the same movement and duplicate identifier", async () => {
  const outcomes = [];
  for (const version of [7, 8]) {
    const {wb, sheet} = workbook("NELCY-LAYOUT-" + version, "expense", true);
    const modern = version === 8;
    sheet.addRow([modern ? "Fecha" : "Fecha (AAAA-MM-DD)", modern ? "Categoría" : "Concepto",
      "Gasto antes de impuestos (CAD)", modern ? "Valor" : "Total pagado (CAD)", "Proveedor (opcional)",
      modern ? "Descripción del gasto" : "Observaciones", "HST incluido (CAD) (opcional)",
      modern ? "Fuente de pago" : "Cuenta de salida (opcional)", "Forma de pago (opcional)", "Clasificación (opcional)"]);
    sheet.addRow(["2026-11-30", "Regalos", "", 50, "", "Chaqueta", "", "RBC [rbc]"]);
    const bytes = await wb.xlsx.writeBuffer();
    const result = await bulk.parseBulkFile({ name:"gastos.xlsx", size:bytes.length, arrayBuffer:async()=>bytes },
      entities, [{id:"gifts",name:"Regalos",kind:"expense",active:true}], [], [], "nelcy-group", accounts, methods, types, suppliers);
    assert.deepEqual(result.rows[0].errors, []);
    outcomes.push(result.rows[0]);
  }
  assert.deepEqual(outcomes[0], outcomes[1]);
  assert.equal(outcomes[1].data.description, "Chaqueta");
  assert.equal(outcomes[1].data.amountCents, 5000);
  assert.equal(outcomes[1].data.fromAccountId, "rbc");
});
