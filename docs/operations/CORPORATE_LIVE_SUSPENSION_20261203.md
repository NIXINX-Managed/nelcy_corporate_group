# Corporate: suspensión de una sesión abierta

Fecha: 3-dic-2026, America/Toronto. Alcance autorizado por Alain: recuperar la suspensión automática desde Control; la reactivación puede requerir recarga. Esta entrega no modifica los datos financieros ni incorpora Supply o Initiatives.

## Flujo y aceptación

Control confirma `pause_now` y solicita `/reconcile` al writer existente. El writer obtiene una decisión nueva, comprueba su alcance y actualiza el permiso local. Corporate observa exclusivamente `organizations/{orgId}/nixinxControl/access`, retira sus componentes y limpia sus suscripciones al recibir una denegación. Una revocación explícita permanece bloqueada hasta una recarga manual autorizada. El vencimiento del permiso también bloquea, sin depender de otro evento Firestore. Si una pestaña oculta perdió únicamente la vigencia temporal, al regresar visible realiza una sola recarga completa, que vuelve a pasar por Control en el servidor; nunca reabre el árbol mediante una renovación atrasada. Una denegación explícita prevalece sobre esa recuperación.

Las reglas de los datos conservan la exigencia de membresía y permiso vigente. Solo los miembros con rol reconocido pueden consultar el documento neutral de acceso, incluso cuando esté suspendido; no pueden listar, crear, modificar ni eliminar permisos. Este documento no debe contener secretos ni razones de facturación.

Cada decisión incluye `decisionVersion`, derivada del `readTime` de Firestore con precisión de nanosegundos. Tanto el writer como el espejo histórico de Control aplican la versión con una precondición/transacción. Una decisión antigua no puede reemplazar una revocación posterior; una denegación gana un empate. El permiso de 30 segundos y el heartbeat existente permanecen como respaldo de continuidad, no como certificación de latencia instantánea.

## Secuencia de publicación obligatoria

No fusionar el frontend hasta completar sus dependencias. Su workflow de `main` publica automáticamente.

1. Validar CI, revisión independiente del SHA exacto y base vigente de ambos PR. Registrar las versiones anteriores de Control, Corporate, writer y reglas para recuperación.
2. Publicar Control con `decisionVersion`, espejo protegido contra escrituras antiguas y propagación con resultado explícito. Si falta el destino del writer, una pausa queda guardada pero la propagación se muestra pendiente; nunca se informa como aplicada.
3. Actualizar **el servicio existente** `corporate-license-writer`, proyecto `nelcy-corporate-group`, región `northamerica-northeast1`. Conservar identidad de ejecución, secretos, ingress y política de invocación efectivos. Verificar que su identidad ya puede leer el documento (`datastore.entities.get`) además de escribirlo. No ampliar IAM automáticamente.
4. Publicar y verificar `firestore.production.rules` de este commit en `(default)` del mismo proyecto. Guardar previamente la versión efectiva anterior. No usar el archivo histórico `firestore.rules`.
5. En el proyecto Vercel **nixinx-control**, Team **nixinx-projects**, Production, establecer `NIXINX_CONTROL_CORPORATE_LEASE_WRITER_URL` con la URL real leída del servicio anterior y volver a desplegar Control. Es un destino técnico, no una clave. `/reconcile` reutiliza el secreto Control ya existente; no se crea ni se comparte una nueva credencial.
6. Tras verificar las dependencias, publicar Corporate y confirmar dominio `nelcy.corporate.nixinx.app`, SHA exacto y estado READY.
7. En una sesión de aceptación coordinada: aplicación abierta → pausa en Control → permiso denegado y pantalla neutral sin recarga; comprobar que el acceso directo a datos se deniega. Reactivar → la sesión sigue bloqueada → recarga → acceso restaurado. Medir tiempo desde pausa confirmada hasta bloqueo; no atribuir una cifra no medida.

## Comandos del operador autorizado

Ejecutar desde un checkout del SHA revisado de Corporate, con la identidad que ya administra el proyecto cliente. Un error 403 no significa que el servicio no exista ni autoriza recrearlo.

Inventario de solo lectura, sin imprimir secretos:

```sh
gcloud run services describe corporate-license-writer \
  --project=nelcy-corporate-group --region=northamerica-northeast1 \
  --format='value(status.url,status.latestReadyRevisionName,spec.template.spec.serviceAccountName)'
```

Después de verificar identidad, permisos existentes, SHA y recuperación:

```sh
gcloud run deploy corporate-license-writer \
  --project=nelcy-corporate-group --region=northamerica-northeast1 \
  --source=deploy/license-writer

npx --yes firebase-tools@14 deploy \
  --project=nelcy-corporate-group --config=firebase.production.json \
  --only=firestore:rules
```

Estos comandos no se han ejecutado por la mera creación de este documento. Conservar los valores y referencias de secretos actuales; no usar flags que sustituyan variables, IAM o políticas de invocación. No inventar la URL regional del writer.

## Recuperación

Registrar primero la revisión de Cloud Run y el ruleset efectivos. Si falla la aceptación, devolver el frontend al despliegue anterior y revisar la capa que falló. La revocación comercial guardada permanece en Control; un rollback técnico no reactiva una licencia. El despliegue Corporate anterior verificado es `dpl_619Qq5hPbrfbSFASy1wsPQKcEtRG`, SHA `f1f2a7b9137f48efd40c1ef53715537cc466a833`.

Si se necesita volver a la revisión registrada del writer, usar `gcloud run services update-traffic` con `--to-revisions` y la revisión exacta inventariada. No desplegar reglas permisivas como solución a un fallo de interfaz. No borrar ni reinicializar colecciones.

## Evidencia y límites de esta preparación

El despliegue inicial Corporate fue comprobado READY y coincide con el SHA anterior. La lectura de variables del conector Vercel devolvió 403 para Corporate y Control; el fallback CLI indicó `login_required`. No se obtuvieron secretos. En esta estación no hay una sesión GCP/Firebase autorizada acreditada para publicar el writer o las reglas. La consola de Google Cloud devolvió 403 en el navegador remoto, y Browser no recibió el contexto del navegador de origen. Abrir Corporate y Vercel en el navegador del usuario no acredita por sí solo una conexión a esta ejecución. Alain autorizó expresamente la publicación; el bloqueo pendiente es de acceso efectivo, no una nueva autorización de alcance.

Resultados ejecutados sobre esta preparación:

| Verificación | Resultado |
| --- | --- |
| Control, suite completa | 157/157 PASS |
| Control, build | PASS con configuración dummy de CI |
| Control PR #87, GitHub Actions | SUCCESS, run 47264581873 |
| Corporate, monitor y regresiones financieras/contrato | 62/62 PASS; incluye 26 casos del monitor |
| Writer Python, orden de decisiones y concurrencia | 23/23 PASS |
| Firestore emulado, acceso y listener de revocación | 9 casos más suite, 10/10 PASS |
| Firestore emulado, regresión de operaciones atómicas | PASS |
| Integración DOM con React real y jsdom | 8/8 PASS; Firebase y reloj simulados |
| Corporate, lint | 0 errores; un warning previo de `WarehouseExport` |
| Corporate, build de producción | PASS con Next.js 16.4.5 |

El build original de Next.js 16.4.3 se detuvo por `SecurityFatalError`. Se aplicó únicamente el parche Next.js y eslint-config-next 16.4.5, con sus entradas de lockfile, siguiendo el [aviso oficial del 3 de noviembre](https://nextjs.org/blog/november-2026-security-release). No se desactivó la comprobación. El build posterior finalizó con código 0.

Control está preparado en [PR #87](https://github.com/NIXINX-Corporate/nixinx-control-plane/pull/87), SHA `8d6b8d0040d98e0025eaddb7b356123240abd95e`, con revisión técnica independiente vinculada a sus siete blobs exactos. Esta revisión de agente no se presenta como aprobación humana.

La descarga del navegador Chromium para la prueba local devolvió 403. El harness DOM comprueba desmontaje, limpieza, bloqueo persistente, recarga de recuperación y reactivación mediante una nueva instancia; no simula una navegación real ni acredita el flujo desplegado. No se ha medido la latencia de suspensión en producción. La implementación, las pruebas aisladas y la aceptación LIVE son estados distintos.

Fuentes operativas: [gcloud run deploy](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy), [cambio de tráfico](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/update-traffic), [publicación de reglas](https://firebase.google.com/docs/rules/manage-deploy). La FDV autoritativa permanece en `NIXINX-Business-Transformation/nixinx-dwh`.
