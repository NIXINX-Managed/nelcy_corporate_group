# COR — Acuerdos de plantillas con Lady (30 noviembre 2026)

**Estado:** seis de seis respuestas recibidas. Este archivo documenta el alcance funcional, no constituye aprobación de despliegue. Repositorio Corporate: `NIXINX-Managed/nelcy_corporate_group`, base verificada `main 56c018c7842ebd7c25f0f06acc51a35d33148630` (posterior al PR #11). Fuente de gobierno transversal: FDV de `NIXINX-Business-Transformation/nixinx-dwh`. No modificar Control, licencias, DW, Firestore históricos ni definición de ingresos/costos existentes.

## Reglas confirmadas por la operadora

1. **Ingresos:** eliminar de la plantilla nueva la columna «Contraparte/Proveedor». Cliente opcional: hay ingresos por GIC anual de RBC, *rides* y 3% de ciertos pagos. Cuenta receptora RBC o TD por cada cobro. No asumir por ese dato si el GIC pertenece contablemente a Cataleya o a Nelcy.
2. **Fuentes de dinero:** la cuenta de entrada/salida es bancaria y diferente de empresa origen/destino. En costo/gasto la fuente que paga se confirma por operación; Jorge puede precisar la cuenta de salida.
3. **Préstamos:** Cataleya → Properties representa préstamos retornables de mediano/largo plazo; Nelcy → Cataleya también representa préstamo cuando corresponda. Properties → Cataleya puede ser abono, requiere enlazar préstamo original. No convertir automáticamente transferencias o reembolsos en préstamos; identificar reembolsos.
4. **Retiros:** RBC Cataleya → caja menor es traslado entre cuentas propias, no gasto. Retiros mayores para Properties suelen ser préstamos; **el umbral $3,000 no es regla automática**. TD de Nelcy puede financiar gastos/nómina de Cataleya o gastos propios: pendiente verificar titularidad y origen de fondos. Control de **Nelcy Personal Expenses** por categoría, fuente y mes (utilities, mortgage, insurance, otros), no registrar dos veces retiro y gasto posterior.
5. **Impuestos y préstamos:** plantillas separadas para pagos de obligaciones gubernamentales y abonos a préstamos, conservando el vínculo de saldo `loanId`; no mezclar con gastos operativos.
6. **Costos y gastos:** HST opcional. Si se conoce, se captura; si no, basta valor antes de impuestos y total pagado. Mantener consistencia matemática sin inventar gravámenes. Proveedores frecuentes en **catálogo seleccionable**, sin bloquear proveedor ocasional.

## Alcance programado en PR #12 (candidato)

- `NELCY-LAYOUT-6` nuevo para ingresos: no proveedor, no cuenta origen, cliente opcional; concepto y cuenta receptora.
- `NELCY-LAYOUT-7` nuevo para costo/gasto: proveedor catálogo o texto libre, valor antes, total, HST opcional y cuenta de salida.
- `suppliers` en Firestore por organización como lista reutilizable: alta, nombre, desactivación, importación Excel independiente. `supplierId` opcional en movimientos de costo/gasto; conservar `counterparty` como snapshot de nombre para históricos, exportación `dim_supplier` y FK.
- Importación de layouts `NELCY-LAYOUT-2/3/4/5` y sus IDs conservada, sin migración.

## Pendientes no inferibles

- Titularidad contable del GIC y de cuentas TD/RBC compartidas.
- Tratamiento específico de reembolsos y gastos pagados por otra entidad/persona.
- Procedimiento para gasto personal vinculado a retiro previo sin doble contabilidad.
- Separación y aceptación completa de flujos fiscales y préstamos en la UI: no forzar clasificación a partir del valor o del nombre.
- Pruebas de reglas LIVE con lease de Control sin cambiar entitlements, roles ni accesos actuales.

## Gates FDV

Rama aislada → PR Draft → CI de regresión, ESLint y Next build + prueba de reglas de Firestore en emulador → revisión independiente de SHA exacto + diff/base/rollback → actualización de reglas `firestore.production.rules` bajo autorización → pruebas positivas/negativas de acceso y escritura → decisión de merge y deployment verificable READY del host exacto. **No declarar publicado mientras permanezca draft.**
