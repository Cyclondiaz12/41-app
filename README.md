# 41

Registro personal de actividades (espiritual, trabajo, tiempo libre…) para Android, con sincronización en la nube vía Supabase.

## Descargar la app
Última versión: **Releases → 41.apk**  
Enlace directo: `https://github.com/Cyclondiaz12/41-app/releases/latest/download/41.apk`

Cada `push` a `main` compila un APK nuevo con GitHub Actions (`.github/workflows/build-apk.yml`).
Todas las versiones se firman con la misma clave (`android/app/app41.keystore`), así que se instalan encima de la anterior sin perder datos.

## Configurar Supabase (una sola vez)
1. Crea un proyecto gratis en https://supabase.com.
2. SQL Editor → pega `supabase/schema.sql` → Run.
3. Authentication → Sign In / Providers → Email: desactiva **Confirm email** (opcional, para entrar sin confirmar el correo).
4. Project Settings → API: copia la **Project URL** y la **anon public key** a `www/config.js`.

## Estructura
- `www/` — la app (HTML, CSS, JS; sin compilación).
- `android/` — proyecto nativo generado por Capacitor.
- `resources/` — icono original en SVG (triquetra).
- `supabase/schema.sql` — tablas y políticas de seguridad.
