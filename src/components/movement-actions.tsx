"use client";

import { useState } from "react";
import { collection, doc, getDocs, runTransaction, serverTimestamp, type DocumentData } from "firebase/firestore";
import { firebaseServices, organizationId } from "@/lib/firebase";
import { cataleyaTdAccounts, centsToMoney, dollarsToCents, expenseAmounts, movementLabels, type Category, type Customer, type Entity, type Movement, type PaymentAccount, type PaymentMethod, type MovementType, type Supplier } from "@/lib/finance";

type Props = { movement: Movement; entities: Entity[]; categories: Category[]; customers: Customer[]; paymentAccounts: PaymentAccount[]; paymentMethods: PaymentMethod[]; movementTypes: MovementType[]; suppliers: Supplier[]; uid: string; canWrite: boolean };
type AuditRow = { action: string; reason: string; createdBy: string; revision: number; before?: DocumentData; after?: DocumentData };
const editable = new Set(["income", "cost", "expense", "transfer", "personal_draw", "account_transfer", "liability_payment", "personal_expense"]);
const textError = (e: unknown) => e instanceof Error ? e.message : "Error desconocido";

export function MovementActions({ movement, entities, categories, customers, paymentAccounts, paymentMethods, movementTypes, suppliers, uid, canWrite }: Props) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [date, setDate] = useState(movement.date);
  const [fromId, setFromId] = useState(movement.fromEntityId ?? "");
  const [toId, setToId] = useState(movement.toEntityId ?? "");
  const [categoryId, setCategoryId] = useState(movement.categoryId ?? "");
  const [customerId, setCustomerId] = useState(movement.customerId ?? "");
  const [supplierId, setSupplierId] = useState(movement.supplierId ?? "");
  const [paidByEntityId, setPaidByEntityId] = useState(movement.paidByEntityId ?? "");
  const tdCataleya=cataleyaTdAccounts(entities,paymentAccounts);
  const [amount, setAmount] = useState((movement.amountCents / 100).toFixed(2));
  const [net, setNet] = useState(((movement.amountCents - movement.taxCents) / 100).toFixed(2));
  const [taxAmount, setTaxAmount] = useState(movement.taxCents ? (movement.taxCents/100).toFixed(2) : "");
  const [fromAccountId,setFromAccountId] = useState(movement.fromAccountId ?? "");
  const [toAccountId,setToAccountId] = useState(movement.toAccountId ?? "");
  const [paymentMethodId,setPaymentMethodId] = useState(movement.paymentMethodId ?? "");
  const [movementTypeId,setMovementTypeId] = useState(movement.movementTypeId ?? "");
  const [counterparty, setCounterparty] = useState(movement.counterparty);
  const [description, setDescription] = useState(movement.description);
  const [reason, setReason] = useState("");

  const kind = movement.kind;
  const income = kind === "income";
  const outgoing = kind === "expense" || kind === "cost" || kind === "liability_payment" || kind === "personal_expense";
  const ordinary = income || kind === "cost" || kind === "expense" || kind === "personal_expense";
  const computed = expenseAmounts(amount,net,taxAmount);
  const canEdit = canWrite && !movement.voided && editable.has(kind);
  const companyCustomers = customers.filter((c) => c.active && c.companyId === toId);
  const movementRef = doc(firebaseServices().db, "organizations", organizationId, "movements", movement.id);
  const auditCollection = collection(movementRef, "audit");

  async function open() {
    setDate(movement.date);
    setFromId(movement.fromEntityId ?? "");
    setToId(movement.toEntityId ?? "");
    setCategoryId(movement.categoryId ?? "");
    setCustomerId(movement.customerId ?? "");
    setSupplierId(movement.supplierId ?? "");
    setPaidByEntityId(movement.paidByEntityId ?? "");
    setAmount((movement.amountCents / 100).toFixed(2));
    setNet(((movement.amountCents - movement.taxCents) / 100).toFixed(2));
    setTaxAmount(movement.taxCents ? (movement.taxCents / 100).toFixed(2) : "");
    setFromAccountId(movement.fromAccountId ?? "");
    setToAccountId(movement.toAccountId ?? "");
    setPaymentMethodId(movement.paymentMethodId ?? "");
    setMovementTypeId(movement.movementTypeId ?? "");
    setCounterparty(movement.counterparty);
    setDescription(movement.description);
    setReason("");
    setShow(true); setNotice("");
    try {
      const snapshots = await getDocs(auditCollection);
      setAudit(snapshots.docs.map((d) => d.data() as AuditRow).sort((a,b) => b.revision - a.revision));
    } catch (error) { setNotice(`No se pudo consultar auditoría: ${textError(error)}`); }
  }

  async function change(action: "edit" | "void") {
    if (!canEdit || busy) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 8 || cleanReason.length > 400) { setNotice("Indica un motivo de al menos 8 caracteres (máximo 400)."); return; }
    const amountCents = dollarsToCents(amount);
    const expenseKind=kind==="cost"||kind==="expense";
    const computed=expenseAmounts(amount,net,taxAmount);
    const netCents = !ordinary ? amountCents : income ? dollarsToCents(net) : expenseKind ? computed.netCents : amountCents;
    const taxCents = ordinary ? amountCents - netCents : 0;
    if (action === "edit" && (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 100000000000 ||
      !Number.isSafeInteger(netCents) || netCents <= 0 || netCents > amountCents || (expenseKind&&!computed.valid))) {
      setNotice("Revisa subtotal, total y HST; si los informas todos, deben coincidir."); return;
    }
    const personalSource = kind==="personal_expense" && fromAccountId ?
      tdCataleya.find(a=>a.id===fromAccountId) : undefined;
    if (action === "edit") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) { setNotice("Fecha inválida."); return; }
      if ((income && !toId) || (outgoing && !fromId) || (!ordinary && (!fromId || (!outgoing && !toId) || (fromId === toId && kind!=="account_transfer")) )) { setNotice("Selecciona las entidades correctas."); return; }
      if (ordinary && !categories.some((c) => c.id === categoryId && c.kind === kind && c.active)) { setNotice("Selecciona un concepto activo de la misma clasificación."); return; }
      if(kind==="account_transfer" && (fromId!==toId || !fromAccountId || !toAccountId || fromAccountId===toAccountId)) {setNotice("Selecciona dos cuentas distintas dentro de la misma empresa.");return;}
      if(kind==="personal_expense" && entities.find(e=>e.id===fromId)?.type!=="personal"){
        setNotice("Un gasto personal requiere una entidad personal.");return;
      }
      if((kind==="cost"||kind==="expense") && paidByEntityId &&
        (!entities.some(e=>e.id===paidByEntityId&&e.type==="personal")||Boolean(fromAccountId))){
        setNotice("No puedes descontar también una cuenta empresarial cuando pagó otra persona.");return;
      }
      if (kind === "personal_draw" && !(entities.find((e)=>e.id === fromId && e.type === "company") && entities.find((e)=>e.id === toId && e.type === "personal"))) { setNotice("El retiro debe salir de una empresa hacia el ámbito personal."); return; }
      if (kind === "income" && customerId && !companyCustomers.some((c)=>c.id === customerId)) { setNotice("El cliente debe estar activo y pertenecer a la empresa destino."); return; }
      if (supplierId && (!(kind === "expense" || kind === "cost") || !suppliers.some(p=>p.id===supplierId && (p.active || p.id===movement.supplierId)))) { setNotice("Proveedor inválido para este movimiento."); return; }
      const retainedLegacy = kind==="personal_expense" && fromAccountId===movement.fromAccountId &&
        !movement.fundingEntityId && paymentAccounts.some(a=>a.id===fromAccountId && a.companyId===fromId);
      if ((fromAccountId && (kind==="personal_expense" ? !personalSource&&!retainedLegacy
        : !paymentAccounts.some(a=>a.id===fromAccountId && a.companyId===fromId))) ||
        (toAccountId && !paymentAccounts.some(a=>a.id===toAccountId && a.companyId===toId)) ||
        (paymentMethodId && !paymentMethods.some(m=>m.id===paymentMethodId)) ||
        (movementTypeId && !movementTypes.some(t=>t.id===movementTypeId && t.kind===kind))) {
        setNotice("Revisa la cuenta, el método o la clasificación de esta operación."); return;
      }
      if (counterparty.trim().length > 160 || description.trim().length > 500) { setNotice("Contraparte u observaciones exceden su longitud máxima."); return; }
    }
    if (action === "void" && !window.confirm("¿Anular este movimiento? Se excluirá de los cálculos y quedará conservado para auditoría.")) return;
    setBusy(true); setNotice("");
    try {
      await runTransaction(firebaseServices().db, async (transaction) => {
        const snapshot = await transaction.get(movementRef);
        if (!snapshot.exists()) throw new Error("El movimiento ya no existe.");
        const before = snapshot.data();
        if (before.voided) throw new Error("El movimiento ya fue anulado.");
        if (!editable.has(before.kind)) throw new Error("Préstamos y abonos requieren conciliación especial.");
        const revision = (Number(before.revision) || 0) + 1;
        const auditRef = doc(auditCollection, `r${revision}`);
        const oldAudit = await transaction.get(auditRef);
        if (oldAudit.exists()) throw new Error("Esta revisión ya existe. Vuelve a cargar la página.");
        const selectedCustomer = income && customerId ? customers.find((c)=>c.id === customerId && c.active && c.companyId === toId) : null;
        const selectedSupplier = (kind === "expense" || kind === "cost") && supplierId ? suppliers.find(p=>p.id===supplierId) : null;
        const patch: DocumentData = action === "void" ? { voided: true, voidReason: cleanReason } : {
          date, fromEntityId: incomingEntity(kind, fromId), toEntityId: outgoingEntity(kind, toId),
          categoryId: ordinary ? categoryId : null,
          amountCents, taxCents,
          counterparty: selectedCustomer ? selectedCustomer.name : selectedSupplier ? selectedSupplier.name : counterparty.trim(),
          description: description.trim(),
          ...(selectedCustomer ? { customerId: selectedCustomer.id } : {}),
          ...(selectedSupplier ? { supplierId: selectedSupplier.id } : {}),
          ...((kind==="cost"||kind==="expense")&&paidByEntityId?{paidByEntityId}:{}),
          ...(personalSource?{fundingEntityId:personalSource.companyId}:{}),
          ...(fromAccountId ? { fromAccountId } : {}),
          ...(toAccountId ? { toAccountId } : {}),
          ...(paymentMethodId ? { paymentMethodId } : {}),
          ...(movementTypeId ? { movementTypeId } : {}),
        };
        const after = { ...before, ...patch, revision, updatedBy: uid, updatedAt: serverTimestamp() } as DocumentData;
        // Eliminar un cliente previamente vinculado, conservando el resto del historial.
        if (action === "edit") {
          if (!selectedCustomer && before.customerId) delete after.customerId;
          if (!selectedSupplier && before.supplierId) delete after.supplierId;
          if (!paidByEntityId && before.paidByEntityId) delete after.paidByEntityId;
          if (!personalSource && before.fundingEntityId) delete after.fundingEntityId;
          if (!fromAccountId) delete after.fromAccountId;
          if (!toAccountId) delete after.toAccountId;
          if (!paymentMethodId) delete after.paymentMethodId;
          if (!movementTypeId) delete after.movementTypeId;
        }
        transaction.set(auditRef, {
          action, reason: cleanReason, revision, createdBy: uid, createdAt: serverTimestamp(),
          before: snapshotFields(before), after: snapshotFields(after),
        });
        transaction.set(movementRef, after);
      });
      setNotice(action === "void" ? "Movimiento anulado y auditado correctamente en Firestore." : "Corrección guardada y auditada correctamente en Firestore.");
      // Una consulta posterior de auditoría no debe hacer parecer que el guardado falló.
      try {
        const auditSnap = await getDocs(auditCollection);
        setAudit(auditSnap.docs.map((d) => d.data() as AuditRow).sort((a,b)=>b.revision-a.revision));
      } catch {
        setNotice("La corrección o anulación se guardó, pero no pudo actualizarse la bitácora en pantalla. Cierra y vuelve a abrir el movimiento.");
      }
      // Mantener el modal abierto: confirmación visible incluso con datos actualizados por Firestore.
    } catch (error) { setNotice(`No se guardó la ${action === "edit" ? "corrección" : "anulación"}: ${textError(error)}. Verifica que las reglas v0.6+ de Firestore estén publicadas.`); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className="button-link" onClick={open}>Ver / gestionar</button>
    {show && <div className="movement-modal-backdrop" role="presentation" onMouseDown={(e)=>{ if(e.target === e.currentTarget) setShow(false); }}>
      <section className="movement-modal panel" role="dialog" aria-modal="true" aria-label={`Movimiento ${movement.id}`}>
        <div className="panel-title"><h2>Movimiento · {movementLabels[kind]}</h2><button type="button" className="button-secondary" onClick={()=>setShow(false)}>Cerrar</button></div>
        <p className="small-note">ID interno: <code>{movement.id}</code> · {movement.voided ? "Anulado" : "Vigente"} · Revisión {movement.revision ?? 0}</p>
        {notice && <div className="notice" role="status">{notice}</div>}
        {canEdit ? <>
          <p className="small-note">Puedes corregir los movimientos ordinarios y las transferencias. Para préstamos y abonos se requiere conciliación vinculada.</p>
          <div className="form-grid">
            <label>Fecha<input type="date" value={date} onChange={(e)=>setDate(e.target.value)} /></label>
            {!income && <label>Entidad origen<select value={fromId} onChange={(e)=>{setFromId(e.target.value);setFromAccountId("");if(kind==="account_transfer"){setToId(e.target.value);setToAccountId("");}}}>{entities.map((e)=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
            {!outgoing && <label>Entidad destino<select disabled={kind==="account_transfer"} value={toId} onChange={(e)=>{setToId(e.target.value);setCustomerId("");setToAccountId("");}}>{entities.map((e)=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
            {ordinary && <label>{kind==="expense"?"Categoría":"Concepto"}<select value={categoryId} onChange={(e)=>setCategoryId(e.target.value)}>{categories.filter((c)=>c.kind===kind).map((c)=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            {income && <label>Cliente<select value={customerId} onChange={(e)=>setCustomerId(e.target.value)}><option value="">Sin cliente del catálogo</option>{companyCustomers.map((c)=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            {(kind==="cost"||kind==="expense")&&<label>Proveedor del catálogo
              <select value={supplierId} onChange={e=>{setSupplierId(e.target.value);if(e.target.value)setCounterparty("");}}>
                <option value="">Proveedor ocasional / texto libre</option>
                {suppliers.filter(p=>p.active||p.id===supplierId).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>}
            {(kind==="cost"||kind==="expense")&&<label>¿Quién pagó originalmente?
              <select value={paidByEntityId} onChange={e=>{setPaidByEntityId(e.target.value);setFromAccountId("");}}>
                <option value="">Fondos de la empresa</option>
                {entities.filter(e=>e.type==="personal"&&e.active).map(e=><option key={e.id} value={e.id}>{e.name} (adelanto por reembolsar)</option>)}
              </select>
            </label>}
            {income && <label>Valor de venta antes de impuestos CAD
              <input inputMode="decimal" value={net} onChange={(e)=>setNet(e.target.value)} /></label>}
            {(kind==="cost"||kind==="expense")&&<label>Valor antes de impuestos CAD (opcional)
              <input inputMode="decimal" value={net} onChange={e=>setNet(e.target.value)} placeholder="Si se conoce"/></label>}
            <label>{income ? "Total cobrado CAD" : kind==="expense" ? "Valor (CAD)" : outgoing ? "Total pagado CAD" : "Importe total CAD"}
              <input inputMode="decimal" value={amount} onChange={(e)=>setAmount(e.target.value)} /></label>
            {(kind==="cost"||kind==="expense") && <label>HST incluido en el total CAD (opcional)
              <input inputMode="decimal" value={taxAmount} onChange={e=>setTaxAmount(e.target.value)} placeholder="0.00"/></label>}
            {(income||kind==="cost"||kind==="expense") && <div className="calculated-tax" role="status">
              <span>{income?"Impuestos calculados automáticamente": "Subtotal y HST conciliados"}</span>
              <strong>{income
                ? Number.isSafeInteger(dollarsToCents(amount)) && Number.isSafeInteger(dollarsToCents(net)) && dollarsToCents(amount) >= dollarsToCents(net) && dollarsToCents(net) > 0
                  ? centsToMoney(dollarsToCents(amount)-dollarsToCents(net)):"—"
                : computed.valid?"Subtotal "+centsToMoney(computed.netCents)+" · HST "+centsToMoney(computed.taxCents):"—"}</strong></div>}
            {!income && !paidByEntityId && <label>{kind==="expense"?"Fuente de pago":"Cuenta de salida"}
              <select value={fromAccountId} onChange={e=>setFromAccountId(e.target.value)}><option value="">No especificada</option>
              {(kind==="personal_expense"
                ? [...tdCataleya,
                  ...paymentAccounts.filter(a=>a.id===movement.fromAccountId && !movement.fundingEntityId &&
                    a.companyId===fromId && !tdCataleya.some(td=>td.id===a.id))]
                : paymentAccounts.filter(a=>a.companyId===fromId&&(a.active||a.id===fromAccountId)))
                .map(a=><option key={a.id} value={a.id}>{a.name}{kind==="personal_expense"&&tdCataleya.some(td=>td.id===a.id)?" — Cataleya":""}</option>)}</select>
            </label>}
            {!outgoing && <label>Cuenta de recepción
              <select value={toAccountId} onChange={e=>setToAccountId(e.target.value)}><option value="">No especificada</option>
              {paymentAccounts.filter(a=>a.companyId===toId&&(a.active||a.id===toAccountId)).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
            </label>}
            <label>Forma de pago
              <select value={paymentMethodId} onChange={e=>setPaymentMethodId(e.target.value)}><option value="">No especificada</option>
              {paymentMethods.filter(m=>m.active||m.id===paymentMethodId).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </label>
            <label>Clasificación adicional
              <select value={movementTypeId} onChange={e=>setMovementTypeId(e.target.value)}><option value="">Sin clasificación adicional</option>
              {movementTypes.filter(t=>t.kind===kind&&(t.active||t.id===movementTypeId)).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </label>
            <label>{income ? "Referencia libre del ingreso" : kind==="cost"||kind==="expense" ? "Proveedor ocasional" : kind==="personal_expense"?"Beneficiario personal":"Contraparte"}<input maxLength={160} disabled={Boolean(income&&customerId || (supplierId&&(kind==="cost"||kind==="expense")))} value={income && customerId ? companyCustomers.find((c)=>c.id===customerId)?.name ?? "" : supplierId ? suppliers.find(p=>p.id===supplierId)?.name ?? "" : counterparty} onChange={(e)=>setCounterparty(e.target.value)} /></label>
            <label className="wide">{kind==="expense"?"Descripción del gasto":"Observaciones"}<input maxLength={500} value={description} onChange={(e)=>setDescription(e.target.value)} /></label>
          </div>
          <label className="movement-reason">Motivo obligatorio de la corrección o anulación<textarea value={reason} onChange={(e)=>setReason(e.target.value)} maxLength={400} rows={2} placeholder="Describe por qué se modifica este registro" /></label>
          <div className="movement-dialog-actions">
            <button type="button" className="button-primary" disabled={busy} onClick={()=>change("edit")}>Guardar corrección</button>
            <button type="button" className="button-secondary" disabled={busy} onClick={()=>change("void")}>Anular movimiento</button>
          </div>
        </> : <p className="small-note">{movement.voided ? "Este movimiento fue anulado; se conserva para auditoría." : "Este tipo de operación se consulta sin edición para proteger saldos de préstamos y abonos."}</p>}
        <h3>Bitácora de cambios</h3>
        {audit.length ? <div className="table-wrap"><table><thead><tr><th>Revisión</th><th>Acción</th><th>Motivo</th><th>Usuario</th><th>Antes / después</th></tr></thead><tbody>{audit.map((a)=><tr key={a.revision}><td>{a.revision}</td><td>{a.action === "void" ? "Anulación" : "Corrección"}</td><td>{a.reason}</td><td>{a.createdBy}</td><td>{centsToMoney(a.before?.amountCents ?? 0)} → {centsToMoney(a.after?.amountCents ?? 0)}</td></tr>)}</tbody></table></div> : <p className="empty">Sin modificaciones registradas.</p>}
      </section>
    </div>}
  </>;
}
function incomingEntity(kind: Movement["kind"], value: string): string | null { return kind === "income" ? null : value; }
function outgoingEntity(kind: Movement["kind"], value: string): string | null { return kind === "cost" || kind === "expense" || kind === "liability_payment" || kind === "personal_expense" ? null : value; }

function snapshotFields(d: DocumentData) {
  return {
    date: d.date, kind: d.kind,
    fromEntityId: d.fromEntityId ?? null, toEntityId: d.toEntityId ?? null,
    categoryId: d.categoryId ?? null, loanId: d.loanId ?? null,
    counterparty: d.counterparty ?? "", description: d.description ?? "",
    amountCents: d.amountCents, taxCents: d.taxCents,
    customerId: d.customerId ?? "", supplierId: d.supplierId ?? "",
    paidByEntityId: d.paidByEntityId ?? "", fundingEntityId: d.fundingEntityId ?? "", reimbursedMovementId: d.reimbursedMovementId ?? "",
    fromAccountId: d.fromAccountId ?? "", toAccountId: d.toAccountId ?? "",
    paymentMethodId: d.paymentMethodId ?? "", movementTypeId: d.movementTypeId ?? "",
    voided: d.voided ?? false,
    voidReason: d.voidReason ?? "", revision: d.revision ?? 0,
  };
}
