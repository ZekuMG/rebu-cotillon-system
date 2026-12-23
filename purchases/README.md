# Rebu Compras móvil

Aplicación independiente de Rebu Stock móvil. Convierte el carrito compartido de Casa Alberto en una lista de compras para Android e iPhone.

## Uso

- Se ingresa con el usuario y la contraseña de Rebu. El celular recuerda la sesión.
- Los permisos de consultar, editar la lista, comprar, conectar el carrito y administrar accesos se configuran por separado en Más.
- La asignación inicial habilita a Ramiro para comprar y a Sol para editar la planificación. Los propietarios y Sistema administran los accesos.
- Cualquier persona con acceso al carrito original puede modificarlo desde Casa Alberto. El conector importa los cambios sin identificar a esa persona como usuario de la app.
- Mientras hay una compra activa, los cambios del proveedor y las propuestas del equipo requieren aceptación de la persona a cargo. Sus propios agregados manuales se confirman al guardarlos.
- Las cantidades representan paquetes/presentaciones del proveedor. El contenido por paquete se muestra cuando está identificado o se completa manualmente.
- La lista guardada, los registros y los agregados manuales se conservan sin señal y al volver a abrir la app. Para iniciar o finalizar una compra se necesita conexión.
- Al finalizar se registra el total real del comprobante, con una nota para impuestos/descuentos mientras se confirman sus reglas. Se eligen los faltantes que pasan a otra lista.
- Esta aplicación no modifica el stock de Rebu ni escribe cambios en la web de Casa Alberto.

## Conexión de escritorio

La versión actualizada del escritorio incluye un lector de carrito de solo lectura. Con una sesión de Rebu autorizada para conectar el carrito y Casa Alberto conectado, comprueba el origen periódicamente. La sección Casa Alberto del editor masivo muestra su estado y permite una actualización manual.

La actualización desde el celular solicita una nueva captura al escritorio; no accede a las credenciales del proveedor. Rebu debe estar abierto, con Internet y con la sesión de Casa Alberto disponible para obtener cambios nuevos. Una lista ya recibida permanece en el celular aunque la PC se apague.

Un error de acceso, una página no reconocida o filas incompletas conservan la última lista válida. La compatibilidad del lector debe comprobarse con el carrito real del proveedor antes de considerar terminada la entrega.

## Desarrollo

Desde la raíz de Rebu:

```sh
npm run dev:purchases
npm run build:purchases
npm run preview:purchases
npm run test:purchases:db
node --test tests/purchase-model.test.js tests/purchase-presentation.test.js scripts/purchase-cart-parser.spec.cjs
node scripts/build-purchases-desktop.mjs
```

La app usa solo VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY del entorno. No incluir credenciales de base, claves privilegiadas ni contraseñas del proveedor en su código o build.

Las migraciones rebu_mobile_purchases y rebu_purchase_photo_cleanup crean funciones autenticadas, tablas privadas y un bucket privado para fotos. rebu_purchase_http_conflicts convierte los conflictos de negocio a PT409 (HTTP 409); es necesaria para evitar los reintentos automáticos de serialización de PostgREST ante 40001. Las mutaciones tienen identificadores idempotentes y versiones separadas de planificación y compra. Un conflicto conserva el registro en el celular hasta su revisión y descarga la versión actual antes de habilitar su revisión.

## Pruebas de navegador

El script scripts/purchase-browser-smoke.py usa Auth, RPC y Storage reales, con usuarios y una lista de QA aislados. Los elimina al terminar, incluidas las fotos a través de Storage. No modifica el carrito de origen, el stock ni las compras reales.

Usar Python y los motores correspondientes a esa misma instalación de Playwright. REBU_PURCHASE_PLAYWRIGHT_DIR permite seleccionar dependencias aisladas: output/purchases-python (1.61.0) para Chromium y output/mobile-python (1.64.1) para WebKit. La versión 1.61 de WebKit interfiere con cargas locales al emular la desconexión; no usar ese fallo del simulador como prueba del comportamiento de Safari. REBU_PURCHASE_TEST_BROWSER selecciona chromium o webkit; REBU_PURCHASE_TEST_SCENARIO=conflicts comprueba la recuperación de registros, propuestas y cierres rechazados. Las capturas se guardan por motor y escenario en output/purchases-qa.

Las fotos se guardan en IndexedDB como bytes y se reconstruyen como Blob al usarlas; esto evita que un fallo de almacenamiento de Blob en WebKit impida conservar un agregado. Se mantiene la lectura de fotos guardadas con el formato anterior.

Los archivos .codex-tmp/purchases-ui-fixture-*.json contienen únicamente los identificadores de recuperación de los datos de QA, nunca contraseñas o tokens. Si un proceso se interrumpe abruptamente, permiten identificar y limpiar sus recursos temporales.

## Publicación

La identidad del nuevo sitio se conserva en purchases/.openai/hosting.json. El sitio es independiente del alojamiento de Rebu Stock móvil. Para preparar su código sin copiar el escritorio ni archivos de entorno, usar scripts/prepare-purchases-site.mjs. La publicación conserva la audiencia autorizada del sitio.

Enlace: https://rebu-compras-movil.coralscout514.chatgpt.site. El usuario autorizó que la pantalla de ingreso sea pública; los datos de compras requieren autenticación y permisos de Rebu. El instalador de escritorio se prepara en output/rebu-compras-desktop sin publicar una versión en GitHub ni cambiar la versión del proyecto. El script de build usa HEAD más los archivos de esta función para excluir cambios ajenos sin confirmar.

Las capturas de QA y los archivos compilados no se incluyen en el repositorio de la app publicada.
