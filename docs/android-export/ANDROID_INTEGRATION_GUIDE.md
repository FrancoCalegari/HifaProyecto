# Hifa Parejas — Guía de Exportación y Conexión para App Android

Esta documentación contiene toda la información necesaria para crear la aplicación nativa o híbrida de **Android** y conectarla directamente al backend en producción de Hifa.

---

## 1. URL de Producción y Conexión al Backend

- **URL Web de Producción:** `https://hifa-proyecto.vercel.app/`
- **Base URL recomendada para API móvil:** `https://hifa-proyecto.vercel.app/api/v1/`
- **Base URL alternativa (mismos endpoints):** `https://hifa-proyecto.vercel.app/api/`
- **Endpoint de descubrimiento / health check móvil:** `GET https://hifa-proyecto.vercel.app/api/v1/mobile/manifest`

> El servidor Node.js / Vercel mapea automáticamente cualquier ruta `/api/v1/*` hacia `/api/*` e incluye cabeceras CORS habilitadas (`Access-Control-Allow-Origin: *`).

### Ejemplo en `app/build.gradle.kts` (Android / Kotlin)
```kotlin
android {
    defaultConfig {
        applicationId = "com.hifa.parejas"
        buildConfigField("String", "WEB_URL", "\"https://hifa-proyecto.vercel.app/\"")
        buildConfigField("String", "API_BASE_URL", "\"https://hifa-proyecto.vercel.app/api/v1/\"")
    }
    buildFeatures {
        buildConfig = true
    }
}
```

---

## 2. Logo Oficial y Recursos Visuales

- **Archivo del logo en este paquete:** `docs/android-export/hifa-logo.jpg`
- **URL pública del logo en producción:** `https://hifa-proyecto.vercel.app/assets/hifa-logo.jpg`
- **Fondo sugerido para Adaptive Icon (`ic_launcher_background`):** `#0052B4`
- **Paleta de colores del proyecto:**
  - Brand principal: `#d61f5a` / Dark: `#ff5c8d`
  - Logo degradado: `#00b5a3` → `#0052b4`
  - Fondo oscuro: `#131118` · Superficie oscura: `#1e1b26`

En Android Studio: **New → Image Asset → Launcher Icons (Adaptive and Legacy)**, seleccionar `hifa-logo.jpg` como Foreground/Image y ajustar padding o fondo `#0052B4`.

---

## 3. Autenticación Stateless (Bearer Token)

Los tokens emitidos por login y registro tienen formato firmado HMAC-SHA256 (`v1.<base64url_payload>.<hmac_sha256>`) con vigencia de **30 días** y funcionan en todas las instancias serverless de Vercel.

1. **Login:** `POST https://hifa-proyecto.vercel.app/api/v1/auth/login` con `{ "email": "...", "password": "..." }`.
2. **Registro:** `POST https://hifa-proyecto.vercel.app/api/v1/auth/register` con `{ "first_name", "last_name", "age", "email", "password", "avatar_url?" }`.
3. Guardar `token` en `EncryptedSharedPreferences` o `DataStore`.
4. Enviar en cada petición autenticada el header:
   ```http
   Authorization: Bearer <token>
   ```
5. Si el servidor responde **HTTP 401**, limpiar el token guardado y redirigir a la pantalla de Login.

### Ejemplo de Interceptor OkHttp (Kotlin)
```kotlin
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
```

### Flujo de Navegación Inicial tras Login
- 1. Autenticar con POST /api/v1/auth/login o POST /api/v1/auth/register y guardar token.
- 2. Consultar GET /api/v1/me enviando Authorization: Bearer <token>.
- 3. Si user.couple_id es null, ir a Vinculación (POST /api/v1/couple/code y POST /api/v1/couple/link).
- 4. Si !user.profile_completed || !partner?.profile_completed, completar PUT /api/v1/couple/profile.
- 5. Con ambos perfiles completos, abrir GET /api/v1/dashboard como pantalla principal.

---

## 4. Subida y Resolución de Imágenes/Videos

- **Subida (`POST https://hifa-proyecto.vercel.app/api/v1/upload`):**
  Enviar JSON (hasta ~15 MB de payload total) con:
  ```json
  {
    "filename": "recuerdo.jpg",
    "mimeType": "image/jpeg",
    "base64": "data:image/jpeg;base64,..."
  }
  ```
  La respuesta incluye `{ "url": "...", "storage": "spiderweb|local" }`.
- **Resolución de URLs en Android:**
  Si url comienza con "/", resolver como "https://hifa-proyecto.vercel.app" + url (ej. /uploads/... o /api/storage/remote/<id>).

---

## 5. Catálogo Completo de Endpoints

### discovery
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/mobile/manifest` | Público | Metadatos de conexión, URL y endpoints para cliente Android |
| `GET` | `/api/v1/setup` | Público | Estado básico de configuración del sistema |

### coupleAndProfile
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/me` | Bearer | Usuario actual, pareja, código y notificaciones |
| `POST` | `/api/v1/couple/code` | Bearer | Generar/renovar código de invitación de pareja |
| `POST` | `/api/v1/couple/link` | Bearer | Vincular cuenta mediante código de pareja |
| `PUT` | `/api/v1/couple/profile` | Bearer | Guardar datos y gustos de pareja (desbloquea dashboard) |
| `PUT` | `/api/v1/settings/user` | Bearer | Actualizar datos y avatar del usuario |

### dashboard
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/dashboard` | Bearer | Resumen principal (días juntos, balance, racha, tareas, citas, metas, próximo ciclo) |

### economy
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/economy` | Bearer | Billeteras, movimientos, resumen mensual y débitos recurrentes |
| `POST` | `/api/v1/wallets` | Bearer | Crear billetera |
| `PUT` | `/api/v1/wallets/:id` | Bearer | Editar billetera |
| `DELETE` | `/api/v1/wallets/:id` | Bearer | Eliminar billetera |
| `POST` | `/api/v1/transactions` | Bearer | Registrar ingreso o egreso |
| `DELETE` | `/api/v1/transactions/:id` | Bearer | Eliminar movimiento |
| `GET` | `/api/v1/recurring-services` | Bearer | Listar débitos automáticos |
| `POST` | `/api/v1/recurring-services` | Bearer | Crear débito automático mensual |
| `PUT` | `/api/v1/recurring-services/:id` | Bearer | Actualizar débito automático |
| `DELETE` | `/api/v1/recurring-services/:id` | Bearer | Eliminar débito automático |
| `POST` | `/api/v1/recurring-services/process` | Bearer | Procesar débitos vencidos manualmente |

### tasksAndLists
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/tasks` | Bearer | Listar tareas compartidas |
| `POST` | `/api/v1/tasks` | Bearer | Crear tarea |
| `PATCH` | `/api/v1/tasks/:id` | Bearer | Completar o editar tarea |
| `DELETE` | `/api/v1/tasks/:id` | Bearer | Eliminar tarea |
| `GET` | `/api/v1/lists` | Bearer | Listar listas y sus ítems |
| `POST` | `/api/v1/lists` | Bearer | Crear lista |
| `POST` | `/api/v1/lists/:id/items` | Bearer | Agregar ítem a lista |
| `DELETE` | `/api/v1/lists/:id` | Bearer | Eliminar lista |
| `PUT` | `/api/v1/list-items/:id` | Bearer | Actualizar ítem o marcar comprado |
| `DELETE` | `/api/v1/list-items/:id` | Bearer | Eliminar ítem |
| `POST` | `/api/v1/lists/import-keep/preview` | Bearer | Previsualizar lista desde texto, JSON Takeout o PDF de Google Keep |
| `POST` | `/api/v1/lists/import-keep/commit` | Bearer | Importar ítems previsualizados hacia una o varias listas |
| `GET` | `/api/v1/products` | Bearer | Listar catálogo de productos (propios y públicos) |
| `GET` | `/api/v1/products/lookup?barcode=...` | Bearer | Buscar producto por código de barras/SKU |
| `POST` | `/api/v1/products` | Bearer | Crear producto (imagen, pack, categoría, SKU, público/privado) |
| `PUT` | `/api/v1/products/:id` | Bearer | Editar producto o cambiar visibilidad público/privado |
| `DELETE` | `/api/v1/products/:id` | Bearer | Eliminar producto propio |
| `POST` | `/api/v1/products/ai-scan` | Bearer | Escaneo multi-foto con IA/OCR para autocompletar o mejorar descripción |

### calendarAndNotes
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/calendar` | Bearer | Listar eventos compartidos |
| `POST` | `/api/v1/calendar` | Bearer | Crear evento |
| `DELETE` | `/api/v1/calendar/:id` | Bearer | Eliminar evento |
| `POST` | `/api/v1/notifications/read` | Bearer | Marcar notificaciones como leídas |
| `GET` | `/api/v1/notitas` | Bearer | Leer notitas rápidas de pareja |
| `POST` | `/api/v1/notitas` | Bearer | Enviar notita en vivo |
| `GET` | `/api/v1/notes` | Bearer | Listar notas |
| `POST` | `/api/v1/notes` | Bearer | Crear nota |
| `DELETE` | `/api/v1/notes/:id` | Bearer | Eliminar nota |

### dailyCravingsGoalsCapsules
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/daily-question` | Bearer | Pregunta del día y racha |
| `POST` | `/api/v1/daily-question/answer` | Bearer | Responder pregunta del día |
| `POST` | `/api/v1/daily-question/recover` | Bearer | Recuperar racha perdida |
| `GET` | `/api/v1/cravings` | Bearer | Listar antojos |
| `POST` | `/api/v1/cravings` | Bearer | Sugerir antojo |
| `POST` | `/api/v1/cravings/:id/respond` | Bearer | Aceptar o rechazar antojo |
| `DELETE` | `/api/v1/cravings/:id` | Bearer | Eliminar antojo |
| `GET` | `/api/v1/goals` | Bearer | Listar metas y proyectos |
| `POST` | `/api/v1/goals` | Bearer | Crear meta (monetaria, rutina o tiempo) |
| `POST` | `/api/v1/goals/:id/progress` | Bearer | Registrar progreso en meta |
| `POST` | `/api/v1/goals/:id/finish` | Bearer | Marcar meta como finalizada |
| `DELETE` | `/api/v1/goals/:id` | Bearer | Eliminar meta |
| `GET` | `/api/v1/capsules` | Bearer | Listar cápsulas del tiempo |
| `POST` | `/api/v1/capsules` | Bearer | Crear cápsula con fecha de desbloqueo |
| `DELETE` | `/api/v1/capsules/:id` | Bearer | Eliminar cápsula |

### notebooksRoulettesPlansCycle
| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/v1/notebooks` | Bearer | Listar cuadernos y páginas Markdown |
| `POST` | `/api/v1/notebooks` | Bearer | Crear cuaderno |
| `POST` | `/api/v1/notebooks/:id/pages` | Bearer | Crear página en cuaderno |
| `DELETE` | `/api/v1/notebooks/:id` | Bearer | Eliminar cuaderno |
| `PUT` | `/api/v1/pages/:id` | Bearer | Guardar página Markdown |
| `DELETE` | `/api/v1/pages/:id` | Bearer | Eliminar página |
| `GET` | `/api/v1/roulettes` | Bearer | Listar ruletas guardadas |
| `POST` | `/api/v1/roulettes` | Bearer | Crear ruleta |
| `PUT` | `/api/v1/roulettes/:id` | Bearer | Modificar nombre y arreglo de opciones de ruleta |
| `DELETE` | `/api/v1/roulettes/:id` | Bearer | Eliminar ruleta |
| `GET` | `/api/v1/plans` | Bearer | Listar planes/citas y entradas de journaling |
| `POST` | `/api/v1/plans` | Bearer | Crear plan con lugar, fecha, calificación y media |
| `POST` | `/api/v1/plans/random` | Bearer | Elegir plan al azar |
| `POST` | `/api/v1/plans/ai` | Bearer | Generar 3 planes con IA (SpiderIA / Gemini) |
| `POST` | `/api/v1/plans/:id/select` | Bearer | Marcar plan de la semana |
| `PUT` | `/api/v1/plans/:id` | Bearer | Editar plan y guardar journaling con fotos/videos |
| `DELETE` | `/api/v1/plans/:id` | Bearer | Eliminar plan |
| `GET` | `/api/v1/cycle` | Bearer | Estado, proyección y registros de ciclo menstrual |
| `POST` | `/api/v1/cycle/log` | Bearer | Registrar síntomas o inicio/fin de período |
| `DELETE` | `/api/v1/cycle/log/:id` | Bearer | Eliminar registro de ciclo |
| `PUT` | `/api/v1/cycle/settings` | Bearer | Configurar duración y preferencias de ciclo |
