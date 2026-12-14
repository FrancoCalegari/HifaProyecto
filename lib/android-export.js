const PRODUCTION_BASE_URL = 'https://hifa-proyecto.vercel.app';

function normalizeBaseUrl(input) {
  const raw = String(input || process.env.PUBLIC_BASE_URL || PRODUCTION_BASE_URL).trim();
  return (raw || PRODUCTION_BASE_URL).replace(/\/+$/, '');
}

function buildAndroidExportPayload(baseUrlInput, options = {}) {
  const baseUrl = normalizeBaseUrl(baseUrlInput);
  const githubRepo = String(options.githubRepo || 'FrancoCalegari/HIfa-Couple-App').trim();
  const latestRelease = options.latestRelease || null;
  const minSupportedVersion = options.minSupportedAndroidVersion || process.env.MIN_SUPPORTED_ANDROID_VERSION || null;
  const minSupportedVersionCode = latestRelease?.minSupportedVersionCode ?? (Number(options.minSupportedAndroidVersionCode || process.env.MIN_SUPPORTED_ANDROID_VERSION_CODE || 1) || 1);
  return {
    schemaVersion: '1.0.0',
    packageName: 'com.example.hifa.franco.calegari',
    min_supported_android_version: minSupportedVersion,
    min_supported_android_version_code: minSupportedVersionCode,
    latest_android_version: latestRelease?.versionName || null,
    latest_android_version_code: latestRelease?.versionCode || null,
    android_releases_api: `https://api.github.com/repos/${githubRepo}/releases/latest`,
    app: {
      name: 'Hifa Parejas',
      shortName: 'Hifa',
      suggestedPackageName: 'com.example.hifa.franco.calegari',
      repositoryUrl: `https://github.com/${githubRepo}`,
      githubRepo,
      logoUrl: `${baseUrl}/assets/hifa-logo.jpg`,
      logoRepoPath: 'docs/android-export/hifa-logo.jpg',
      adaptiveIconBackground: '#0052B4',
      themeColors: {
        brand: '#d61f5a',
        brandDark: '#ff5c8d',
        logoTeal: '#00b5a3',
        logoBlue: '#0052b4',
        backgroundLight: '#fdf8f9',
        backgroundDark: '#131118',
        surfaceDark: '#1e1b26'
      }
    },
    backend: {
      productionUrl: `${baseUrl}/`,
      apiBaseUrl: `${baseUrl}/api/v1`,
      legacyApiBaseUrl: `${baseUrl}/api`,
      mobileManifestUrl: `${baseUrl}/api/v1/mobile/manifest`,
      corsEnabled: true,
      maxJsonPayloadBytes: 15 * 1024 * 1024,
      notes: 'El servidor mapea /api/v1/* a /api/*. En Android configurar BASE_URL = "https://hifa-proyecto.vercel.app/".'
    },
    appUpdate: {
      checkVersionPath: '/api/v1/mobile/version',
      downloadPath: '/api/v1/mobile/download',
      publishWebhookPath: '/api/v1/mobile/releases/publish',
      githubRepo,
      distributionStrategy: 'github-releases-302-redirect',
      latest: latestRelease
    },
    receiptOcr: {
      architecture: 'hybrid-client-first',
      supportsOcrPagesBbox: true,
      maxPagesPerRequest: 8,
      recommendedClientEngine: 'ocria-nano-1',
      recommendedModels: ['det.onnx', 'rec_latin.onnx', 'rec_latin.charset.json'],
      optionalUpgradeRepo: 'llamaindex/OCRia-nano',
      supportsAiTextRefinement: true,
      acceptedBboxFormats: ['[x1,y1,x2,y2]', '{x,y,width,height}', '[[x1,y1],[x2,y2],[x3,y3],[x4,y4]]']
    },
    auth: {
      scheme: 'Bearer',
      header: 'Authorization',
      headerFormat: 'Authorization: Bearer <token>',
      tokenFormat: 'v1.<base64url_payload>.<hmac_sha256>',
      ttlDays: 30,
      register: {
        method: 'POST',
        path: '/api/v1/auth/register',
        body: ['first_name', 'last_name', 'age', 'email', 'password', 'avatar_url?']
      },
      login: {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: ['email', 'password'],
        responseKeys: ['token', 'user']
      },
      logout: {
        method: 'POST',
        path: '/api/v1/auth/logout'
      },
      sessionCheck: {
        method: 'GET',
        path: '/api/v1/me',
        responseKeys: ['user', 'partner', 'couple', 'notifications', 'unreadNotifications']
      },
      onboardingFlow: [
        '1. Autenticar con POST /api/v1/auth/login o POST /api/v1/auth/register y guardar token.',
        '2. Consultar GET /api/v1/me enviando Authorization: Bearer <token>.',
        '3. Si user.couple_id es null, ir a Vinculación (POST /api/v1/couple/code y POST /api/v1/couple/link).',
        '4. Si !user.profile_completed || !partner?.profile_completed, completar PUT /api/v1/couple/profile.',
        '5. Con ambos perfiles completos, abrir GET /api/v1/dashboard como pantalla principal.'
      ]
    },
    mediaResolution: {
      uploadEndpoint: {
        method: 'POST',
        path: '/api/v1/upload',
        body: {
          filename: 'string (ej. foto.webp)',
          mimeType: 'string (ej. image/webp o image/jpeg)',
          base64: 'string (Data URL o base64 puro)'
        },
        responseKeys: ['url', 'storage', 'mimeType', 'size']
      },
      compressionRecommendation: {
        preferredFormat: 'WEBP',
        fallbackFormat: 'JPEG',
        maxDimensionPx: 1600,
        avatarMaxDimensionPx: 512,
        quality: 84,
        notes: 'Comprimir en el cliente antes de POST /api/v1/upload para cargas rápidas y evitar el límite de payload de Vercel (~4.5 MB).'
      },
      relativeUrlRule: `Si url comienza con "/", resolver como "${baseUrl}" + url (ej. /uploads/... o /api/storage/remote/<id>).`
    },
    modules: {
      discovery: [
        { method: 'GET', path: '/api/v1/mobile/manifest', auth: false, summary: 'Metadatos de conexión, URL y endpoints para cliente Android' },
        { method: 'GET', path: '/api/v1/mobile/version', auth: false, summary: 'Consultar última versión APK disponible, changelog, SHA-256 y actualización obligatoria' },
        { method: 'GET', path: '/api/v1/mobile/download', auth: false, summary: 'Redirección 302 al APK publicado más reciente (evita límite de payload de Vercel)' },
        { method: 'POST', path: '/api/v1/mobile/releases/publish', auth: 'Bearer MOBILE_RELEASE_TOKEN o Admin', summary: 'Publicar metadata de nueva release desde GitHub Actions' },
        { method: 'GET', path: '/api/v1/setup', auth: false, summary: 'Estado básico de configuración del sistema' }
      ],
      coupleAndProfile: [
        { method: 'GET', path: '/api/v1/me', auth: true, summary: 'Usuario actual, pareja, código y notificaciones' },
        { method: 'POST', path: '/api/v1/couple/code', auth: true, summary: 'Generar/renovar código de invitación de pareja' },
        { method: 'POST', path: '/api/v1/couple/link', auth: true, summary: 'Vincular cuenta mediante código de pareja' },
        { method: 'PUT', path: '/api/v1/couple/profile', auth: true, summary: 'Guardar datos y gustos de pareja (desbloquea dashboard)' },
        { method: 'PUT', path: '/api/v1/settings/user', auth: true, summary: 'Actualizar datos y avatar del usuario' }
      ],
      dashboard: [
        { method: 'GET', path: '/api/v1/dashboard', auth: true, summary: 'Resumen principal (días juntos, balance, racha, tareas, citas, metas, próximo ciclo)' }
      ],
      economy: [
        { method: 'GET', path: '/api/v1/economy', auth: true, summary: 'Billeteras, movimientos, resumen mensual y débitos recurrentes' },
        { method: 'POST', path: '/api/v1/wallets', auth: true, summary: 'Crear billetera' },
        { method: 'PUT', path: '/api/v1/wallets/:id', auth: true, summary: 'Editar billetera' },
        { method: 'DELETE', path: '/api/v1/wallets/:id', auth: true, summary: 'Eliminar billetera' },
        { method: 'POST', path: '/api/v1/transactions', auth: true, summary: 'Registrar ingreso o egreso' },
        { method: 'DELETE', path: '/api/v1/transactions/:id', auth: true, summary: 'Eliminar movimiento' },
        { method: 'GET', path: '/api/v1/recurring-services', auth: true, summary: 'Listar débitos automáticos' },
        { method: 'POST', path: '/api/v1/recurring-services', auth: true, summary: 'Crear débito automático mensual' },
        { method: 'PUT', path: '/api/v1/recurring-services/:id', auth: true, summary: 'Actualizar débito automático' },
        { method: 'DELETE', path: '/api/v1/recurring-services/:id', auth: true, summary: 'Eliminar débito automático' },
        { method: 'POST', path: '/api/v1/recurring-services/process', auth: true, summary: 'Procesar débitos vencidos manualmente' }
      ],
      tasksAndLists: [
        { method: 'GET', path: '/api/v1/tasks', auth: true, summary: 'Listar tareas compartidas' },
        { method: 'POST', path: '/api/v1/tasks', auth: true, summary: 'Crear tarea' },
        { method: 'PATCH', path: '/api/v1/tasks/:id', auth: true, summary: 'Completar o editar tarea' },
        { method: 'DELETE', path: '/api/v1/tasks/:id', auth: true, summary: 'Eliminar tarea' },
        { method: 'GET', path: '/api/v1/lists', auth: true, summary: 'Listar listas y sus ítems' },
        { method: 'POST', path: '/api/v1/lists', auth: true, summary: 'Crear lista' },
        { method: 'POST', path: '/api/v1/lists/:id/items', auth: true, summary: 'Agregar ítem a lista' },
        { method: 'DELETE', path: '/api/v1/lists/:id', auth: true, summary: 'Eliminar lista' },
        { method: 'PUT', path: '/api/v1/list-items/:id', auth: true, summary: 'Actualizar ítem o marcar comprado' },
        { method: 'DELETE', path: '/api/v1/list-items/:id', auth: true, summary: 'Eliminar ítem' },
        { method: 'POST', path: '/api/v1/lists/import-keep/preview', auth: true, summary: 'Previsualizar lista desde texto, JSON Takeout o PDF de Google Keep' },
        { method: 'POST', path: '/api/v1/lists/import-keep/commit', auth: true, summary: 'Importar ítems previsualizados hacia una o varias listas' },
        { method: 'POST', path: '/api/v1/lists/:id/export-to-products', auth: true, summary: 'Exportar ítems seleccionados de una lista al catálogo de productos con origen/comercio' },
        { method: 'GET', path: '/api/v1/products', auth: true, summary: 'Listar catálogo de productos (propios y públicos)' },
        { method: 'GET', path: '/api/v1/products/lookup?barcode=...', auth: true, summary: 'Buscar producto por código de barras/SKU' },
        { method: 'POST', path: '/api/v1/products', auth: true, summary: 'Crear producto (imagen, pack, categoría, SKU, público/privado)' },
        { method: 'PUT', path: '/api/v1/products/:id', auth: true, summary: 'Editar producto o cambiar visibilidad público/privado' },
        { method: 'DELETE', path: '/api/v1/products/:id', auth: true, summary: 'Eliminar producto propio' },
        { method: 'POST', path: '/api/v1/products/ai-scan', auth: true, summary: 'Escaneo multi-foto con IA/OCR para autocompletar o mejorar descripción' },
        { method: 'POST', path: '/api/v1/products/scan-receipt', auth: true, summary: 'Escanear ticket (1 o varias fotos o texto OCR) y previsualizar productos y precios unitarios' },
        { method: 'POST', path: '/api/v1/products/scan-receipt/commit', auth: true, summary: 'Confirmar y guardar masivamente productos/precios extraídos de un ticket' }
      ],
      calendarAndNotes: [
        { method: 'GET', path: '/api/v1/calendar', auth: true, summary: 'Listar eventos compartidos' },
        { method: 'POST', path: '/api/v1/calendar', auth: true, summary: 'Crear evento' },
        { method: 'DELETE', path: '/api/v1/calendar/:id', auth: true, summary: 'Eliminar evento' },
        { method: 'POST', path: '/api/v1/notifications/read', auth: true, summary: 'Marcar notificaciones como leídas' },
        { method: 'GET', path: '/api/v1/notitas', auth: true, summary: 'Leer notitas rápidas de pareja' },
        { method: 'POST', path: '/api/v1/notitas', auth: true, summary: 'Enviar notita en vivo' },
        { method: 'GET', path: '/api/v1/notes', auth: true, summary: 'Listar notas' },
        { method: 'POST', path: '/api/v1/notes', auth: true, summary: 'Crear nota' },
        { method: 'DELETE', path: '/api/v1/notes/:id', auth: true, summary: 'Eliminar nota' }
      ],
      dailyCravingsGoalsCapsules: [
        { method: 'GET', path: '/api/v1/daily-question', auth: true, summary: 'Pregunta del día y racha' },
        { method: 'POST', path: '/api/v1/daily-question/answer', auth: true, summary: 'Responder pregunta del día' },
        { method: 'POST', path: '/api/v1/daily-question/recover', auth: true, summary: 'Recuperar racha perdida' },
        { method: 'GET', path: '/api/v1/cravings', auth: true, summary: 'Listar antojos' },
        { method: 'POST', path: '/api/v1/cravings', auth: true, summary: 'Sugerir antojo' },
        { method: 'POST', path: '/api/v1/cravings/:id/respond', auth: true, summary: 'Aceptar o rechazar antojo' },
        { method: 'DELETE', path: '/api/v1/cravings/:id', auth: true, summary: 'Eliminar antojo' },
        { method: 'GET', path: '/api/v1/goals', auth: true, summary: 'Listar metas y proyectos' },
        { method: 'POST', path: '/api/v1/goals', auth: true, summary: 'Crear meta (monetaria, rutina o tiempo)' },
        { method: 'POST', path: '/api/v1/goals/:id/progress', auth: true, summary: 'Registrar progreso en meta' },
        { method: 'POST', path: '/api/v1/goals/:id/finish', auth: true, summary: 'Marcar meta como finalizada' },
        { method: 'DELETE', path: '/api/v1/goals/:id', auth: true, summary: 'Eliminar meta' },
        { method: 'GET', path: '/api/v1/capsules', auth: true, summary: 'Listar cápsulas del tiempo' },
        { method: 'POST', path: '/api/v1/capsules', auth: true, summary: 'Crear cápsula con fecha de desbloqueo' },
        { method: 'DELETE', path: '/api/v1/capsules/:id', auth: true, summary: 'Eliminar cápsula' }
      ],
      notebooksRoulettesPlansCycle: [
        { method: 'GET', path: '/api/v1/notebooks', auth: true, summary: 'Listar cuadernos y páginas Markdown' },
        { method: 'POST', path: '/api/v1/notebooks', auth: true, summary: 'Crear cuaderno' },
        { method: 'POST', path: '/api/v1/notebooks/:id/pages', auth: true, summary: 'Crear página en cuaderno' },
        { method: 'DELETE', path: '/api/v1/notebooks/:id', auth: true, summary: 'Eliminar cuaderno' },
        { method: 'PUT', path: '/api/v1/pages/:id', auth: true, summary: 'Guardar página Markdown' },
        { method: 'DELETE', path: '/api/v1/pages/:id', auth: true, summary: 'Eliminar página' },
        { method: 'GET', path: '/api/v1/roulettes', auth: true, summary: 'Listar ruletas guardadas' },
        { method: 'POST', path: '/api/v1/roulettes', auth: true, summary: 'Crear ruleta' },
        { method: 'PUT', path: '/api/v1/roulettes/:id', auth: true, summary: 'Modificar nombre y arreglo de opciones de ruleta' },
        { method: 'DELETE', path: '/api/v1/roulettes/:id', auth: true, summary: 'Eliminar ruleta' },
        { method: 'GET', path: '/api/v1/plans', auth: true, summary: 'Listar planes/citas y entradas de journaling' },
        { method: 'POST', path: '/api/v1/plans', auth: true, summary: 'Crear plan con lugar, fecha, calificación y media' },
        { method: 'POST', path: '/api/v1/plans/random', auth: true, summary: 'Elegir plan al azar' },
        { method: 'POST', path: '/api/v1/plans/ai', auth: true, summary: 'Generar 3 planes con IA (SpiderIA / Gemini)' },
        { method: 'POST', path: '/api/v1/plans/:id/select', auth: true, summary: 'Marcar plan de la semana' },
        { method: 'PUT', path: '/api/v1/plans/:id', auth: true, summary: 'Editar plan y guardar journaling con fotos/videos' },
        { method: 'DELETE', path: '/api/v1/plans/:id', auth: true, summary: 'Eliminar plan' },
        { method: 'GET', path: '/api/v1/cycle', auth: true, summary: 'Estado, proyección y registros de ciclo menstrual' },
        { method: 'POST', path: '/api/v1/cycle/log', auth: true, summary: 'Registrar síntomas o inicio/fin de período' },
        { method: 'DELETE', path: '/api/v1/cycle/log/:id', auth: true, summary: 'Eliminar registro de ciclo' },
        { method: 'PUT', path: '/api/v1/cycle/settings', auth: true, summary: 'Configurar duración y preferencias de ciclo' }
      ],
      games: [
        { method: 'GET', path: '/api/v1/games/kamasutra', auth: true, summary: 'Catálogo de 20 poses Kamasutra (Común a Legendario), probabilidades, colección e historial' },
        { method: 'POST', path: '/api/v1/games/kamasutra/roll', auth: true, summary: 'Tirar 1 o 2 dados ponderados y obtener tarjeta de pose aleatoria' },
        { method: 'PATCH', path: '/api/v1/games/kamasutra/rolls/:id', auth: true, summary: 'Marcar pose como favorita o completada' },
        { method: 'DELETE', path: '/api/v1/games/kamasutra/rolls/:id', auth: true, summary: 'Eliminar entrada del historial de tiradas' }
      ]
    }
  };
}

function buildAndroidMarkdownGuide(baseUrlInput) {
  const spec = buildAndroidExportPayload(baseUrlInput);
  const baseUrl = spec.backend.productionUrl.replace(/\/+$/, '');

  const moduleSections = Object.entries(spec.modules)
    .map(([group, endpoints]) => {
      const rows = endpoints
        .map(ep => `| \`${ep.method}\` | \`${ep.path}\` | ${ep.auth ? 'Bearer' : 'Público'} | ${ep.summary} |`)
        .join('\n');
      return `### ${group}\n| Método | Ruta | Auth | Descripción |\n|---|---|---|---|\n${rows}`;
    })
    .join('\n\n');

  return `# Hifa Parejas — Guía de Exportación y Conexión para App Android

Esta documentación contiene toda la información necesaria para crear la aplicación nativa o híbrida de **Android** y conectarla directamente al backend en producción de Hifa.

---

## 1. URL de Producción y Conexión al Backend

- **URL Web de Producción:** \`${spec.backend.productionUrl}\`
- **Base URL recomendada para API móvil:** \`${spec.backend.apiBaseUrl}/\`
- **Base URL alternativa (mismos endpoints):** \`${spec.backend.legacyApiBaseUrl}/\`
- **Endpoint de descubrimiento / health check móvil:** \`GET ${spec.backend.mobileManifestUrl}\`

> El servidor Node.js / Vercel mapea automáticamente cualquier ruta \`/api/v1/*\` hacia \`/api/*\` e incluye cabeceras CORS habilitadas (\`Access-Control-Allow-Origin: *\`).

### Ejemplo en \`app/build.gradle.kts\` (Android / Kotlin)
\`\`\`kotlin
android {
    defaultConfig {
        applicationId = "${spec.app.suggestedPackageName}"
        buildConfigField("String", "WEB_URL", "\\"${spec.backend.productionUrl}\\"")
        buildConfigField("String", "API_BASE_URL", "\\"${spec.backend.apiBaseUrl}/\\"")
    }
    buildFeatures {
        buildConfig = true
    }
}
\`\`\`

---

## 2. Logo Oficial y Recursos Visuales

- **Archivo del logo en este paquete:** \`${spec.app.logoRepoPath}\`
- **URL pública del logo en producción:** \`${spec.app.logoUrl}\`
- **Fondo sugerido para Adaptive Icon (\`ic_launcher_background\`):** \`${spec.app.adaptiveIconBackground}\`
- **Paleta de colores del proyecto:**
  - Brand principal: \`${spec.app.themeColors.brand}\` / Dark: \`${spec.app.themeColors.brandDark}\`
  - Logo degradado: \`${spec.app.themeColors.logoTeal}\` → \`${spec.app.themeColors.logoBlue}\`
  - Fondo oscuro: \`${spec.app.themeColors.backgroundDark}\` · Superficie oscura: \`${spec.app.themeColors.surfaceDark}\`

En Android Studio: **New → Image Asset → Launcher Icons (Adaptive and Legacy)**, seleccionar \`hifa-logo.jpg\` como Foreground/Image y ajustar padding o fondo \`#0052B4\`.

---

## 3. Autenticación Stateless (Bearer Token)

Los tokens emitidos por login y registro tienen formato firmado HMAC-SHA256 (\`${spec.auth.tokenFormat}\`) con vigencia de **${spec.auth.ttlDays} días** y funcionan en todas las instancias serverless de Vercel.

1. **Login:** \`POST ${baseUrl}/api/v1/auth/login\` con \`{ "email": "...", "password": "..." }\`.
2. **Registro:** \`POST ${baseUrl}/api/v1/auth/register\` con \`{ "first_name", "last_name", "age", "email", "password", "avatar_url?" }\`.
3. Guardar \`token\` en \`EncryptedSharedPreferences\` o \`DataStore\`.
4. Enviar en cada petición autenticada el header:
   \`\`\`http
   Authorization: Bearer <token>
   \`\`\`
5. Si el servidor responde **HTTP 401**, limpiar el token guardado y redirigir a la pantalla de Login.

### Ejemplo de Interceptor OkHttp (Kotlin)
\`\`\`kotlin
class AuthInterceptor(private val tokenProvider: () -> String?) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val reqBuilder = chain.request().newBuilder()
            .header("Accept", "application/json")
        tokenProvider()?.takeIf { it.isNotBlank() }?.let { token ->
            reqBuilder.header("Authorization", "Bearer $token")
        }
        return chain.proceed(reqBuilder.build())
    }
}
\`\`\`

### Flujo de Navegación Inicial tras Login
${spec.auth.onboardingFlow.map(step => `- ${step}`).join('\n')}

---

## 4. Subida y Resolución de Imágenes/Videos

- **Subida (\`POST ${baseUrl}/api/v1/upload\`):**
  Enviar JSON (hasta ~15 MB de payload total) con:
  \`\`\`json
  {
    "filename": "recuerdo.jpg",
    "mimeType": "image/jpeg",
    "base64": "data:image/jpeg;base64,..."
  }
  \`\`\`
  La respuesta incluye \`{ "url": "...", "storage": "spiderweb|local" }\`.
- **Resolución de URLs en Android:**
  ${spec.mediaResolution.relativeUrlRule}

---

## 5. Catálogo Completo de Endpoints

${moduleSections}
`;
}

module.exports = {
  PRODUCTION_BASE_URL,
  normalizeBaseUrl,
  buildAndroidExportPayload,
  buildAndroidMarkdownGuide
};
