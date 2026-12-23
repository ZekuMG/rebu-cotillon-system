# Rebu 1.2.63

Candidato de Windows x64 basado en `v1.2.62`. El instalador conserva el identificador de la app y el canal de actualizaciones de GitHub.

## Cambios

- Ajustes de las pantallas de caja, inventario, contactos, pedidos, métricas, herramientas de productos, historial y configuración para 1360 × 768 y 1920 × 1080.
- Integración de señas, compras a proveedores y notas y adjuntos de ventas. La aplicación web de compras se distribuye por separado.
- Mejoras de recuperación sin conexión y correcciones de búsqueda, fechas e importación de Excel.
- Actualización de Electron a 45.8.2 y de las herramientas de compilación. El instalador incluye `ws` 8.23.4 y `semver` 7.8.6. Los ajustes de dependencias transitivas en `overrides` se pueden retirar cuando las dependencias principales admitan esas versiones corregidas.

## Preparación local

Se probó con Node 25.8.1 y npm 11.11.0 en Windows. Usar la configuración pública de Supabase de la caja y desactivar el modo demo en la compilación. Evitar claves de servicio en variables `VITE_*`.

```powershell
npm ci
npm run lint
npm test
npm run test:sale-documentation
npm run test:smoke:offline
npm run electron:prepare
npm run verify:release
```

`electron:prepare` usa `--publish never`. Los scripts `electron:build` y `publish` activan la publicación automática. La prueba de documentación usa PostgreSQL local mediante PGlite. Los recorridos en el ejecutable usan perfiles temporales y datos de prueba.

```powershell
node scripts/packaged-stock-qa.cjs
node scripts/packaged-offline-qa.cjs
```

El segundo recorrido requiere Python con Playwright. El instalador se generó sin certificado de firma de código configurado. Antes de distribuir, conviene comprobar el asistente NSIS en una PC de prueba con la 1.2.62 instalada.

## Orden del despliegue autorizado

1. Revisar el destino y las migraciones pendientes. Para el control de solo lectura, configurar `VITE_SUPABASE_URL`, las variables `SUPABASE_DB_*` de conexión y, cuando haga falta, `SUPABASE_DB_CA_PATH` con la ruta al certificado de la base. Ejecutar `node scripts/verify-sale-documentation-schema.cjs --pre`. Debe confirmar `pending`, sin objetos parciales. Si devuelve `review`, detenerse y revisar el informe de `output/sale-documentation/`.
2. Aplicar mediante el flujo de migraciones del proyecto únicamente [20261219225809_sale_documentation.sql](../supabase/migrations/20261219225809_sale_documentation.sql) y confirmar que la versión queda registrada en el historial de Supabase. Las siete migraciones previas revisadas ya estaban registradas al preparar este candidato.
3. Ejecutar `node scripts/verify-sale-documentation-schema.cjs` y exigir `ready`. El control verifica el registro, las funciones públicas y privadas, los permisos, las tablas, las claves, RLS y el índice. Comprobar también la disponibilidad de las cuatro funciones a través de PostgREST con una sesión autorizada.
4. Antes de publicar, verificar la rama, el commit y que `v1.2.63` siga libre. Usar el EXE verificado, su archivo `.blockmap` y `latest.yml` del mismo build. Si se vuelve a compilar o firmar, regenerar y comprobar el conjunto completo.

Si surge una incidencia antes de distribuir, mantener la versión 1.2.62 en las cajas. La migración es aditiva. Conservar las tablas de documentación para preservar los datos que ya se hubieran cargado.
