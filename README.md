# BOOK

Aplicación en español para gestión de clientes, compras a crédito, abonos, saldos y estados de cuenta. La interfaz se puede usar en modo local desde un navegador; para uso multi-dispositivo y datos financieros seguros, configure Supabase antes de operar.

## Requisitos e instalación

- Node.js 20.19+ o 22.12+ y npm (requisito de Vite 8).
- Crear un proyecto Supabase.
- Copiar `.env.example` a `.env.local` y configurar `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (clave pública/publishable únicamente).
- Ejecutar `npm install`, `npm run dev`; para producción, `npm run build` y publicar `dist/` en un hosting estático.
- Ejecutar las migraciones `supabase/migrations/202612180001_book_schema.sql` y `supabase/migrations/202612180002_store_registration_details.sql` en el SQL Editor de Supabase o mediante Supabase CLI.
- En Supabase Auth habilitar confirmación de correo, configurar URL del sitio y URLs de redirección de desarrollo/producción, SMTP y recuperación de contraseña.

## Funciones incluidas

- Panel de clientes, cartera, actividad e indicadores COP.
- Alta de clientes con advertencia por teléfono duplicado.
- Compras y abonos con validaciones; los movimientos autenticados se guardan con RPC transaccional e idempotencia en Supabase.
- Liquidación total, historial conservado, estado de cuenta y enlace wa.me con teléfono colombiano +57.
- Exportación y restauración local JSON con validación de formato y confirmación antes de reemplazar.
- Diseño adaptable a escritorio y móvil.
- Registro inicial obligatorio de cada tienda con nombre, dirección, ciudad, teléfono y nombre del administrador; los datos se guardan en el perfil de la tienda en Supabase y se pueden editar desde Configuración.

## Modo local y persistencia

Si faltan credenciales, BOOK indica que los datos permanecen en el navegador del dispositivo (localStorage). Este modo no tiene autenticación, respaldo remoto, aislamiento multiusuario ni cifrado; no debe utilizarse para guardar información personal/financiera real en producción. Configure Supabase antes de cargar datos reales. En modo autenticado, los movimientos nuevos se persisten primero por RPC en PostgreSQL y solo se reflejan en la interfaz si el servidor confirma. Los datos locales existentes no se migran automáticamente al iniciar sesión.

## Google Drive

Se incluye la Edge Function `supabase/functions/google-drive` para conectar OAuth, crear versiones en `appDataFolder`, listar, descargar, desconectar y restaurar respaldos. Para habilitarla:

1. En Google Cloud crea un OAuth Client ID de tipo Web, configura la pantalla de consentimiento y activa Google Drive API. Solicita `openid`, `email` y `https://www.googleapis.com/auth/drive.appdata` únicamente.
2. Registra como URI de redirección autorizada `https://<PROJECT_REF>.supabase.co/functions/v1/google-drive`; añade el dominio BOOK publicado como origen autorizado.
3. Configura secretos Edge: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY` (base64 de 32 bytes aleatorios) y `BOOK_APP_URL`. Supabase provee `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`.
4. Genera la clave de cifrado con `openssl rand -base64 32`. Despliega con `supabase functions deploy google-drive --no-verify-jwt` y configura los secretos con `supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GOOGLE_TOKEN_ENCRYPTION_KEY=... BOOK_APP_URL=https://tu-dominio.com`.

Los refresh tokens se cifran con AES-256-GCM antes de guardarse en una tabla privada accesible solo mediante service role. La restauración valida formato, tienda y relaciones, y se ejecuta dentro de una función SQL transaccional. El navegador solo muestra éxito tras confirmación real de Google Drive.

El respaldo se programa tras movimientos financieros y se puede ejecutar manualmente. La ejecución periódica diaria y la rotación automática de versiones antiguas aún requieren configurar Supabase Cron/retención; no se borran versiones automáticamente.

## Publicación sin membresía de hosting

El código fuente puede alojarse en un repositorio de GitHub. Para el despliegue automático se incluye `.github/workflows/deploy-cloudflare-pages.yml`: al subir cambios a `main`, GitHub Actions ejecuta las pruebas, compila y publica `dist/` en Cloudflare Pages. GitHub Pages no se usa: sus condiciones excluyen sitios que ofrecen software comercial tipo SaaS.

Pasos de configuración:

1. Crea un repositorio en GitHub y sube el proyecto a la rama `main`.
2. Crea una cuenta/proyecto de Cloudflare Pages llamado `book` (plan Free disponible para sitios estáticos) o cambia `--project-name=book` en el workflow para que coincida.
3. En GitHub → Settings → Secrets and variables → Actions, crea el secreto `CLOUDFLARE_API_TOKEN` (token con permiso de despliegue de Cloudflare Pages). El ID de cuenta ya está definido en el workflow.
4. Añade las variables de Actions `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`. Son la URL y la clave pública/publishable del proyecto, nunca la `service_role`.
5. En Supabase Auth, establece como URL del sitio el dominio `*.pages.dev` resultante y añade las URLs de redirección requeridas.
6. El siguiente push a `main` ejecuta pruebas y despliegue; el enlace de producción aparece en Cloudflare Pages.

El plan gratuito de Supabase puede pausar proyectos inactivos y no incluye respaldos automáticos del proyecto; Google Drive en BOOK es un respaldo de datos de la tienda, no sustituye la continuidad del servicio de base de datos. Revisa los límites vigentes antes de usarlo como sistema financiero de producción.

## Pendientes antes de producción

- Añadir una pantalla para conciliar datos distintos tanto localmente como en la nube; hoy BOOK bloquea operaciones y conserva ambos lados hasta que se resuelva la discrepancia.
- Añadir recuperación de contraseña en la pantalla de inicio de sesión.
- Añadir tareas de Supabase Cron para un respaldo periódico y política de retención configurable.
- Validar políticas, flujo de correo, despliegue y pruebas E2E dentro del proyecto Supabase configurado.

## Validación de esta entrega

`npm run test` pasa 4 pruebas unitarias sobre saldos, liquidación, conservación de historial, importes COP y límites de pagos. `npm run build` compila correctamente y `npx supabase config validate` confirma que la configuración local es válida. El flujo de interfaz se comprobó en el navegador con compra $100.000, abono $30.000, compra $50.000, liquidación $120.000 y nueva compra $25.000: saldo final $25.000 e historial conservado.

La comprobación anterior de interfaz se hizo en modo local del navegador, no contra PostgreSQL. El proyecto Supabase alojado aún no se creó ni se aplicó esta migración allí: hace falta iniciar sesión con una cuenta Supabase en el Dashboard/CLI. La pestaña compartida de esta sesión actualmente muestra el formulario de inicio de sesión y el CLI no encuentra un token autenticado. Google OAuth y la Edge Function tampoco pueden considerarse validados hasta configurar las credenciales y desplegarlos en un proyecto real.
