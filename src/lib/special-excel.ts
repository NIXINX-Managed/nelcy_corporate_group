"use client";

import type { Category, Entity, Movement, MovementKind, PaymentAccount, PaymentMethod } from "@/lib/finance";
import { cataleyaTdAccounts, dollarsToCents } from "@/lib/finance";
import type { ImportableMovement, PreviewLine } from "@/lib/bulk-excel";

export const SPECIAL_TEMPLATES = {
  liability_payment: "NELCY-SPECIAL-TAX-1",
  loan_repayment: "NELCY-SPECIAL-LOAN-1",
  personal_expense: "NELCY-SPECIAL-PERSONAL-2",
  reimbursement: "NELCY-SPECIAL-REIMB-1",
} as const;
export type SpecialKind = keyof typeof SPECIAL_TEMPLATES;
export const LEGACY_PERSONAL_LAYOUT = "NELCY-SPECIAL-PERSONAL-1";
const LEGACY_PERSONAL_ACCOUNT_HEADER = "Cuenta personal de salida (opcional)";
const HEADERS: Record<SpecialKind,string[]> = {
  liability_payment: ["Fecha (AAAA-MM-DD)", "Concepto de impuesto/obligación", "Beneficiario (CRA u otro)",
    "Total pagado (CAD)", "Cuenta de salida (opcional)", "Forma de pago (opcional)", "Folio (opcional)", "Observaciones"],
  loan_repayment: ["Fecha (AAAA-MM-DD)", "Préstamo original", "Abono pagado (CAD)",
    "Cuenta de salida (opcional)", "Cuenta de recepción (opcional)", "Forma de pago (opcional)", "Folio (opcional)", "Observaciones"],
  personal_expense: ["Fecha (AAAA-MM-DD)", "Concepto de gasto personal", "Total pagado (CAD)",
    "Cuenta de salida", "Forma de pago (opcional)", "Beneficiario", "Observaciones", "Folio (opcional)"],
  reimbursement: ["Fecha (AAAA-MM-DD)", "Gasto original adelantado por persona", "Total reembolsado (CAD)",
    "Cuenta empresarial de salida (opcional)", "Cuenta personal receptora (opcional)", "Forma de pago (opcional)", "Folio (opcional)", "Observaciones"],
};
const clean=(v:unknown):string=>typeof v==="string"||typeof v==="number"?String(v).trim():v instanceof Date?v.toISOString().slice(0,10):"";
const norm=(v:string)=>v.normalize("NFKC").trim().toLocaleLowerCase("es");
const token=(id:string,name:string)=>name+" ["+id+"]";
const loanName=(m:Movement)=>m.date+": "+m.counterparty+" ["+m.id+"]";
const reimbName=(m:Movement)=>m.date+": "+m.counterparty+" ("+(m.amountCents/100).toFixed(2)+") ["+m.id+"]";
function resolve<T extends {id:string;name:string}>(v:string,values:T[]):T|null{
  if(!v)return null;
  const direct=values.filter(x=>x.id===v||token(x.id,x.name)===v);
  if(direct.length===1)return direct[0];
  const named=values.filter(x=>norm(x.name)===norm(v));
  return named.length===1?named[0]:null;
}
function money(v:unknown):number{
  if(typeof v==="number")return Math.abs(v*100-Math.round(v*100))<0.000001?Math.round(v*100):NaN;
  return dollarsToCents(clean(v));
}
function date(v:unknown):string{
  if(v instanceof Date)return v.toISOString().slice(0,10);
  if(typeof v==="number")return new Date(Math.round((v-25569)*86400000)).toISOString().slice(0,10);
  const s=clean(v);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return "";
  const d=new Date(s+"T12:00:00Z");
  return Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==s?"":s;
}
async function idFor(parts:string[]):Promise<string>{
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(parts.join("\u001f"))));
  return "imp_"+Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("").slice(0,40);
}
async function excel(){return (await import("exceljs")).default;}
function downloadBlob(bytes:Uint8Array,filename:string){
  const ab=bytes.slice().buffer as ArrayBuffer;
  const url=URL.createObjectURL(new Blob([ab],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
  const link=document.createElement("a");link.href=url;link.download=filename;
  document.body.append(link);link.click();link.remove();URL.revokeObjectURL(url);
}
export function isSpecialKind(v:MovementKind):boolean{return v in SPECIAL_TEMPLATES;}
export function isSpecialVersion(v:string):boolean{return v===LEGACY_PERSONAL_LAYOUT||Object.values(SPECIAL_TEMPLATES).some(x=>x===v);}

export async function downloadSpecialLayout(kind:SpecialKind,entities:Entity[],categories:Category[],
  accounts:PaymentAccount[],methods:PaymentMethod[],movements:Movement[],scopedEntityId:string){
  const selected=entities.find(e=>e.id===scopedEntityId&&e.active&&
    (kind==="personal_expense"?e.type==="personal":e.type==="company"));
  if((kind==="personal_expense"||kind==="liability_payment")&&!selected)
    throw new Error(kind==="personal_expense"?"Selecciona la persona del layout.":"Selecciona la empresa del layout.");
  const wb=new (await excel()).Workbook();
  const info=wb.addWorksheet("Instrucciones");
  info.columns=[{width:35},{width:100}];
  info.addRows([
    ["Formato",SPECIAL_TEMPLATES[kind]],["Tipo de operación",kind],
    ["Entidad del layout",selected?.id??""],
    ["Operación",kind==="liability_payment"?"Pagos gubernamentales separados de préstamos":
      kind==="loan_repayment"?"Abono a un préstamo registrado":
      kind==="reimbursement"?"Reembolso completo de un único gasto adelantado por persona":
      "Gastos personales por categoría (no son gastos empresariales)"],
    ["Regla","No modificar encabezados ni identificadores de la hoja Catalogos. Una operación no se debe contabilizar dos veces."],
  ]);
  const sheet=wb.addWorksheet("Movimientos",{views:[{state:"frozen",ySplit:1}]});
  sheet.columns=HEADERS[kind].map(h=>({header:h,width:h.startsWith("Fecha")?22:54}));
  sheet.getRow(1).height=34;
  sheet.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};
  sheet.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1D365A"}};
  const catalog=wb.addWorksheet("Catalogos");
  const acct=kind==="personal_expense" ? cataleyaTdAccounts(entities,accounts) :
    accounts.filter(a=>a.active&&(kind==="liability_payment"?a.companyId===selected?.id:true));
  const meth=methods.filter(m=>m.active);
  const cats=categories.filter(c=>c.active&&c.kind==="personal_expense");
  const loans=movements.filter(m=>m.kind==="loan"&&!m.voided);
  const originals=movements.filter(m=>(m.kind==="cost"||m.kind==="expense")&&!m.voided&&m.paidByEntityId&&
    !movements.some(x=>x.kind==="reimbursement"&&x.reimbursedMovementId===m.id));
  catalog.columns=[{header:"Cuentas",width:64},{header:"Métodos",width:52},
    {header:"Gastos personales",width:55},{header:"Préstamos",width:92},
    {header:"Gastos adelantados",width:100}];
  for(let i=0;i<Math.max(acct.length,meth.length,cats.length,loans.length,originals.length);i++){
    catalog.addRow([acct[i]?token(acct[i].id,acct[i].name):"",meth[i]?token(meth[i].id,meth[i].name):"",
      cats[i]?token(cats[i].id,cats[i].name):"",loans[i]?loanName(loans[i]):"",
      originals[i]?reimbName(originals[i]):""]);
  }
  const names=[["A","Cuentas",acct.length],["B","Métodos",meth.length],
    ["C","Gastos",cats.length],["D","Prestamos",loans.length],["E","Adelantos",originals.length]] as const;
  for(const [column,name,length] of names)if(length)wb.definedNames.add("Catalogos!$"+column+"$2:$"+column+"$"+(length+1),"Lista"+name);
  const dropdowns:Record<SpecialKind,Array<[number,string]>>={
    liability_payment:[[5,"Cuentas"],[6,"Métodos"]],
    loan_repayment:[[2,"Prestamos"],[4,"Cuentas"],[5,"Cuentas"],[6,"Métodos"]],
    personal_expense:[[2,"Gastos"],[4,"Cuentas"],[5,"Métodos"]],
    reimbursement:[[2,"Adelantos"],[4,"Cuentas"],[5,"Cuentas"],[6,"Métodos"]],
  };
  for(let row=2;row<=501;row++){
    sheet.getCell(row,1).numFmt="yyyy-mm-dd";
    for(const [index,list] of dropdowns[kind]){
      if(names.some(([,name,length])=>name===list&&length>0))
        sheet.getCell(row,index).dataValidation={type:"list",allowBlank:true,formulae:["Lista"+list]};
    }
  }
  downloadBlob(new Uint8Array(await wb.xlsx.writeBuffer()),"nelcy_"+kind+"_layout_"+(kind==="personal_expense"?"v2":"v1")+".xlsx");
}

export async function parseSpecialWorkbook(wb:import("exceljs").Workbook,kind:SpecialKind,
  entities:Entity[],categories:Category[],accounts:PaymentAccount[],methods:PaymentMethod[],
  movements:Movement[],organizationId:string){
  const info=wb.getWorksheet("Instrucciones"),sheet=wb.getWorksheet("Movimientos");
  const version=info?clean(info.getCell("B1").value):"";
  const isLegacyPersonal=kind==="personal_expense" && version===LEGACY_PERSONAL_LAYOUT;
  if(!info||!sheet||(!isLegacyPersonal&&version!==SPECIAL_TEMPLATES[kind])||
    clean(info.getCell("B2").value)!==kind)throw new Error("Plantilla especial de operación inválida.");
  const heads=isLegacyPersonal
    ? HEADERS.personal_expense.map(h=>h==="Cuenta de salida"?LEGACY_PERSONAL_ACCOUNT_HEADER:h)
    : HEADERS[kind];
  if(heads.some((h,i)=>clean(sheet.getCell(1,i+1).value)!==h))throw new Error("Los encabezados de la plantilla han sido modificados.");
  if(sheet.rowCount>1001)throw new Error("Máximo 1000 movimientos.");
  const scope=clean(info.getCell("B3").value);
  const scoped=entities.find(e=>e.id===scope&&e.active);
  if((kind==="liability_payment"&&!scoped||kind==="personal_expense"&&!scoped||
    kind==="liability_payment"&&scoped?.type!=="company"||
    kind==="personal_expense"&&scoped?.type!=="personal"))throw new Error("Entidad del layout inválida.");
  const validEntities=new Map(entities.map(e=>[e.id,e]));
  const existingIds=new Set(movements.map(m=>m.id));
  const seen=new Set<string>(),rows:PreviewLine[]=[];
  const reservedLoan=new Map<string,number>();
  let totalCents=0;
  for(let row=2;row<=sheet.rowCount;row++){
    const raw=heads.map((_,i)=>sheet.getCell(row,i+1).value);
    if(raw.every(v=>v==null||String(v).trim()===""))continue;
    const errs:string[]=[],warnings:string[]=[];
    if(raw.some(v=>v!==null&&typeof v==="object"&&!(v instanceof Date)))errs.push("No se admiten fórmulas.");
    const d=date(raw[0]);if(!d)errs.push("Fecha inválida.");
    const val=(i:number)=>clean(raw[i]);
    let from:Entity|undefined,to:Entity|undefined,categoryId:string|null=null;
    let loanId:string|null=null,refId:string|undefined,counterparty="",description="";
    let amountCents=NaN,fromAccountId="",toAccountId="",paymentMethodId="";
    const account=(value:string,owner:string|undefined,label:string)=>{
      if(!value)return "";
      const found=resolve(value,accounts.filter(a=>a.active&&a.companyId===owner));
      if(!found)errs.push(label+": cuenta inválida o de otra entidad.");
      return found?.id??"";
    };
    const method=(value:string)=>{
      if(!value)return "";
      const found=resolve(value,methods.filter(m=>m.active));
      if(!found)errs.push("Método de pago desconocido.");
      return found?.id??"";
    };
    let folio="",loan:Movement|undefined,original:Movement|undefined;
    if(kind==="liability_payment"){
      from=scoped;
      if(!val(1))errs.push("Concepto de impuesto requerido.");
      counterparty=val(2);if(!counterparty)errs.push("Beneficiario requerido.");
      description=val(1)+(val(7)?" — "+val(7):"");
      amountCents=money(raw[3]);fromAccountId=account(val(4),from?.id,"Origen");
      paymentMethodId=method(val(5));folio=val(6);
    }else if(kind==="loan_repayment"){
      loan=movements.find(m=>m.kind==="loan"&&!m.voided&&(val(1)===m.id||val(1)===loanName(m)));
      if(!loan)errs.push("Préstamo original inexistente.");
      from=loan?validEntities.get(loan.toEntityId??""):undefined;
      to=loan?validEntities.get(loan.fromEntityId??""):undefined;
      amountCents=money(raw[2]);fromAccountId=account(val(3),from?.id,"Origen");
      toAccountId=account(val(4),to?.id,"Destino");
      paymentMethodId=method(val(5));folio=val(6);description=val(7);
      counterparty=loan?.counterparty??"";
      loanId=loan?.id??null;
      if(loan){
        const paid=movements.filter(m=>m.kind==="loan_repayment"&&!m.voided&&m.loanId===loan?.id)
          .reduce((a,m)=>a+m.amountCents,0)+(reservedLoan.get(loan.id)??0);
        if(Number.isSafeInteger(amountCents)&&amountCents>loan.amountCents-paid)errs.push("Abono supera saldo del préstamo.");
      }
    }else if(kind==="personal_expense"){
      from=scoped;
      const cat=resolve(val(1),categories.filter(c=>c.active&&c.kind==="personal_expense"));
      if(!cat)errs.push("Concepto personal desconocido.");
      categoryId=cat?.id??null;
      amountCents=money(raw[2]);
      if(isLegacyPersonal){
        fromAccountId=account(val(3),from?.id,"Fuente personal");
      }else if(val(3)){
        const td=resolve(val(3),cataleyaTdAccounts(entities,accounts));
        if(!td)errs.push("Solo puedes seleccionar TD de Cataleya como cuenta de salida.");
        fromAccountId=td?.id??"";
      }
      paymentMethodId=method(val(4));counterparty=val(5);description=val(6);folio=val(7);
    }else{
      original=movements.find(m=>(m.kind==="cost"||m.kind==="expense")&&!m.voided&&
        !!m.paidByEntityId&&(val(1)===m.id||val(1)===reimbName(m)));
      if(!original)errs.push("Gasto adelantado original inexistente.");
      if(original && movements.some(m=>m.kind==="reimbursement"&&m.reimbursedMovementId===original?.id&&!m.voided))
        errs.push("Este gasto ya fue reembolsado.");
      from=original?validEntities.get(original.fromEntityId??""):undefined;
      to=original?validEntities.get(original.paidByEntityId??""):undefined;
      amountCents=money(raw[2]);
      if(original&&amountCents!==original.amountCents)errs.push("El reembolso debe ser por el total exacto del gasto original.");
      fromAccountId=account(val(3),from?.id,"Origen empresarial");
      toAccountId=account(val(4),to?.id,"Cuenta receptora");
      paymentMethodId=method(val(5));folio=val(6);description=val(7);
      counterparty=to?.name??"";
      refId=original?.id;
    }
    if(!Number.isSafeInteger(amountCents)||amountCents<=0||amountCents>100000000000)errs.push("Importe inválido.");
    if(counterparty.length>160||description.length>500||folio.length>100)errs.push("Texto demasiado largo.");
    if(!from||kind==="loan_repayment"&&!to||kind==="reimbursement"&&!to)errs.push("Origen/destino inválido.");
    const movement:ImportableMovement={
      date:d,kind,fromEntityId:from?.id??null,toEntityId:to?.id??null,categoryId,
      loanId,amountCents,taxCents:0,counterparty,description,
      ...(fromAccountId?{fromAccountId}:{}),
      ...(kind==="personal_expense"&&!isLegacyPersonal&&fromAccountId
        ? {fundingEntityId:accounts.find(a=>a.id===fromAccountId)?.companyId} : {}),
      ...(toAccountId?{toAccountId}:{}),
      ...(paymentMethodId?{paymentMethodId}:{}),...(folio?{userFolio:folio}:{}),
      ...(refId?{reimbursedMovementId:refId}:{}),
    };
    // Los folios conservan exactamente la identidad utilizada por layouts históricos.
    // Sin folio, incluir los atributos financieros para evitar colisiones entre conceptos.
    const docId=kind==="reimbursement"&&refId?"reimb_"+refId:await idFor(folio
      ? [organizationId,"folio",kind,from?.id??"",to?.id??"",norm(folio)]
      : [organizationId,"especial-sin-folio",kind,from?.id??"",to?.id??"",d,
        String(amountCents),norm(counterparty),norm(description),loanId??"",
        categoryId??"",fromAccountId,toAccountId,paymentMethodId]);
    // La identidad de los Excel antiguos sin folio usa un hash distinto.
    // Además del ID, comparar los datos económicos para impedir doble registro
    // del mismo pago histórico y advertir coincidencias financieras aproximadas.
    const samePayment=(m:Movement)=>!m.voided && m.kind===kind &&
      m.date===d && m.fromEntityId===(from?.id??null) &&
      m.toEntityId===(to?.id??null) && m.amountCents===amountCents &&
      m.taxCents===0 && (m.loanId??null)===loanId;
    const sameDetails=(m:Movement)=>samePayment(m) &&
      (m.categoryId??null)===categoryId &&
      norm(m.counterparty)===norm(counterparty) &&
      norm(m.description)===norm(description) &&
      (m.fromAccountId??"")===fromAccountId &&
      (m.toAccountId??"")===toAccountId &&
      (m.paymentMethodId??"")===paymentMethodId;
    if(existingIds.has(docId))errs.push("Movimiento ya importado.");
    if(kind!=="reimbursement" && !folio && movements.some(m=>m.id!==docId && sameDetails(m)))
      errs.push("Movimiento financiero idéntico ya registrado (también se revisaron los Excel históricos).");
    else if(kind!=="reimbursement" && !!folio &&
      movements.some(m=>m.id!==docId && samePayment(m) && norm(m.userFolio??"")===norm(folio)))
      errs.push("El folio de esta operación ya existe en movimientos históricos.");
    else if(kind!=="reimbursement" && !folio &&
      movements.some(m=>m.id!==docId && samePayment(m) && !sameDetails(m)))
      warnings.push("Posible duplicado histórico: coinciden empresa, fecha, operación e importe. Confirma que realmente sea otro pago.");
    if(seen.has(docId))errs.push("Movimiento duplicado en el archivo.");
    seen.add(docId);
    if(!errs.length){
      totalCents+=amountCents;
      if(loanId)reservedLoan.set(loanId,(reservedLoan.get(loanId)??0)+amountCents);
    }
    rows.push({row,userFolio:folio,date:d,entityText:from?.name??"",
      customerText:"",amountCents,netCents:amountCents,taxCents:0,docId,
      data:errs.length?null:movement,errors:errs,warnings});
  }
  if(!rows.length)throw new Error("El archivo no contiene movimientos.");
  return {kind,rows,totalCents};
}
