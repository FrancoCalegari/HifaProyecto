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
| `POST` | `/api/v1/products/scan-receipt` | Bearer | Escanear ticket (1 o varias fotos o texto OCR) y previsualizar productos y precios unitarios |
| `POST` | `/api/v1/products/scan-receipt/commit` | Bearer | Confirmar y guardar masivamente productos/precios extraídos de un ticket |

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

---

## 6. Escaneo Multi-Foto de Tickets (Productos) en Android

Para tickets largos (ej. mayoristas/supermercados como **Tadicor**), la API permite capturar **1 o varias fotos consecutivas** en orden de arriba hacia abajo, deduplicar líneas repetidas entre tramos, distinguir **precio unitario** vs **subtotal** (ej. `2x1299.00x UN`), cruzar contra el catálogo existente y guardar en lote en `products`.

### 6.1 Captura y preprocesado en el dispositivo
1. **Captura ordenada (CameraX / `TakePicture` / Photo Picker múltiple)**:
   - Mantener una cola local `List<ReceiptPhotoDraft>` con vista previa, botones de reordenamiento y `"Agregar otra parte del ticket"`.
   - Indicar al usuario capturar tramos de arriba hacia abajo dejando ~**10–15% de solapamiento** entre fotos consecutivas (el backend fusiona los bordes automáticamente).
2. **EXIF + Compresión obligatoria antes de serializar**:
   - Leer `ExifInterface.TAG_ORIENTATION` y rotar el `Bitmap` para asegurar texto vertical legible.
   - Redimensionar el lado mayor a máximo `1800 px` y comprimir a JPEG (`quality = 82–85`) o WebP para apuntar a **350–550 KB** por foto.
3. **Límite de payload (Local vs Vercel Serverless)**:
   - El servidor Node local acepta hasta `15 MB`, pero en despliegues sobre **Vercel Serverless** el límite HTTP es ~`4.5 MB`.
   - Para máxima compatibilidad, enviar **3–4 fotos comprimidas por request** (~`3.4 MB` máx. en Base64) a `/api/v1/products/scan-receipt`. Si el ticket tiene más fotos (hasta 8), dividir en lotes y unificar resultados por SKU/nombre.
4. **Respaldo offline opcional con Google ML Kit Text Recognition**:
   - Si no hay API Key de Gemini configurada en el servidor o falla la red de IA, el cliente Android puede ejecutar `TextRecognition.getClient(...)` localmente y enviar ese texto en `rawText` al mismo endpoint `POST /api/v1/products/scan-receipt`.

### 6.2 Contratos JSON y DTOs Kotlin de referencia

#### Paso 1 — Previsualización: `POST /api/v1/products/scan-receipt`

```kotlin
data class ReceiptImagePayload(
    val filename: String,
    val mimeType: String = "image/jpeg",
    val dataUrl: String // "data:image/jpeg;base64,..."
)

data class ScanReceiptRequest(
    val images: List<ReceiptImagePayload> = emptyList(),
    val storeHint: String = "",
    val rawText: String = "" // Opcional: texto ML Kit si no se usa visión
)
```

Ejemplo de respuesta (`200 OK`) basada en ticket real de **Tadicor Las Heras**:

```json
{
  "ok": true,
  "provider": "gemini-vision-receipt",
  "imagesReceived": 2,
  "store": {
    "name": "Tadicor Las Heras",
    "address": "Manuel Saez s/n esq Acc.Norte, Las Heras",
    "cuit": "30-69847147-2",
    "date": "2026-12-06",
    "time": "13:22",
    "total": 51925.0
  },
  "items": [
    {
      "index": 0,
      "sku": "2120978",
      "rawName": "BUD.PA.CH.CCH160",
      "name": "Budín Chips Chocolate Pamela",
      "brand": "PAMELA",
      "quantity": "160g",
      "measureValue": 160,
      "measureUnit": "g",
      "isPack": false,
      "receiptUnits": 2,
      "unitPrice": 1299.0,
      "lineTotal": 2598.0,
      "category": "Panadería / Snacks",
      "photoIndex": 0,
      "matchStatus": "new",
      "matchedProduct": null,
      "commitAction": "create",
      "included": true
    }
  ],
  "summary": {
    "totalItems": 1,
    "newCount": 1,
    "priceDiffCount": 0,
    "samePriceCount": 0,
    "estimatedTicketTotal": 2598.0
  }
}
```

#### Paso 2 — Guardado masivo: `POST /api/v1/products/scan-receipt/commit`

```kotlin
data class CommitReceiptItemDto(
    val included: Boolean = true,
    val commitAction: String, // "create" | "update_price" | "skip"
    val matchedProductId: Long? = null,
    val name: String,
    val brand: String = "",
    val unitPrice: Double,
    val quantity: String = "1",
    val measureValue: Double? = null,
    val measureUnit: String = "", // "" | "g" | "kg" | "ml" | "L" | "cc" | "un"
    val isPack: Boolean = false,
    val category: String = "General",
    val sku: String = "",
    val rawName: String = "",
    val storeLocation: String = ""
)

data class CommitReceiptRequest(
    val storeLocation: String,
    val defaultVisibility: String = "private", // "private" | "public"
    val items: List<CommitReceiptItemDto>
)
```

### 6.3 Soporte Cencosud (Vea / Jumbo / Disco): ítems pesables y descuentos por ítem
Los tickets de **Cencosud** presentan variaciones respecto de Tadicor que la API normaliza automáticamente:
- **Ítems pesables (`unitMeasure = "kg"`)**: `receiptUnits` puede ser decimal (`0.814`), `quantity` queda en `"1 kg"` y `unitPrice` refleja el **precio de góndola por kilo** (`1490.0`).
- **Descuentos asociados debajo del ítem** (ej. `ANSES -121.28`, `2do al 80% BONOBON -1,192.00`): se adjuntan en `discountAmount`, `discountLabel`, `netLineTotal` y `discountedUnitPrice` sin generar ítems falsos desde el pie del ticket (`SUBTOTAL`, `DESCUENTOS`, `IVA Contenido`, `CENCOSUD MASTERCARD`).

Ejemplo de ítems devueltos sobre un ticket real de **Vea 26 Palmares Open Mall**:

```json
{
  "store": {
    "name": "Vea 26 Palmares Open Mall",
    "date": "2026-12-10",
    "time": "13:25",
    "subtotal": 16457.64,
    "totalDiscounts": 2539.76,
    "total": 13917.88
  },
  "items": [
    {
      "index": 0,
      "sku": "91201",
      "rawName": "Lechuga Repollada S/E 1 Kg (10.50)",
      "name": "Lechuga Repollada",
      "quantity": "1 kg",
      "unitMeasure": "kg",
      "receiptUnits": 0.814,
      "unitPrice": 1490.0,
      "lineTotal": 1212.86,
      "discountAmount": 121.28,
      "discountLabel": "ANSES",
      "netLineTotal": 1091.58,
      "discountedUnitPrice": 1341.01,
      "category": "Frutas y verduras"
    },
    {
      "index": 1,
      "sku": "7790040143654",
      "rawName": "Alfajor COFLER BLOCK X40g PAQ 40 gr. (21.00)",
      "name": "Alfajor Cofler Block X40g Paq 40 gr.",
      "quantity": "40g",
      "unitMeasure": "un",
      "receiptUnits": 2,
      "unitPrice": 1490.0,
      "lineTotal": 2980.0,
      "discountAmount": 1192.0,
      "discountLabel": "2do al 80% BONOBON",
      "netLineTotal": 1788.0,
      "discountedUnitPrice": 894.0,
      "category": "Panadería / Snacks"
    }
  ]
}
```

### 6.4 Flujo de pantalla recomendado (Jetpack Compose / XML)
1. **Pantalla de Captura**: tira horizontal de miniaturas ordenadas (`Foto 1`, `Foto 2`, ...) + botón cámara + selector galería múltiple + campo opcional `Comercio / Lugar` + CTA **`Analizar ticket`**.
2. **Pantalla de Revisión (`LazyColumn`)**: encabezado editable con `storeLocation` (`Tadicor Las Heras`, `Vea 26 Palmares Open Mall`) y visibilidad (`Privado` / `Público`), lista de tarjetas editables con nombre, **`unitPrice`** (mostrando chip informativo `Ticket: 0.814 kg × $1.490 = $1.212,86` o `Ticket: 2 × $1.299 = $2.598` y, si corresponde, badge de descuento con opción rápida de usar `unitPrice` vs `discountedUnitPrice`), presentación (`quantity`), categoría y badge de cruce (`Nuevo` vs `Ya existe: $X -> $Y` con selector `Crear nuevo` / `Actualizar precio` / `Omitir`).
3. **Confirmación**: al recibir `201 Created`, actualizar la cache local de productos (`products`) con la lista `products` retornada y mostrar resumen de creados/actualizados sin reiniciar la pantalla.

---

### 6.5 Arquitectura Híbrida con `OCRia-nano-1` en Android (Recomendada)

Para optimizar infraestructura (sin subir fotos pesadas a Vercel Serverless ni correr inferencia ONNX en funciones de 15s) y lograr máxima velocidad en móvil, el backend expone el flujo **`ocrPages` + `bbox`**, donde el OCR corre localmente en Android y el servidor reconstruye filas horizontales, aplica reglas de **Tadicor / Cencosud Vea** y cruza el catálogo.

#### Por qué conviene la tubería mínima en Android (`det.onnx` + `rec_latin.onnx`)
- Para **tickets fotografiados con cámara** no necesitas compilar Rust/PDFium (`LiteParse`) ni incluir `tablenet.onnx`, `rec_cjk.onnx`, `rec_rtl.onnx` ni `rec_world.onnx`.
- Descargando bajo demanda solo **`det.onnx`**, **`rec_latin.onnx`** y **`rec_latin.charset.json`** (~8–12 MB al directorio privado `filesDir/ocria/`), el APK permanece liviano, el OCR corre offline en CPU ARM64 y cada ticket envía apenas ~3 KB JSON a `POST /api/v1/products/scan-receipt`.
- Si a futuro necesitas parsear **PDFs complejos offline con tablas**, puedes escalar al core completo de Rust `liteparse` + PDFium vía UniFFI; y si buscas mayor precisión en tickets térmicos muy borrosos, los pesos de **`llamaindex/OCRia-nano` (v1.5, ~32M params)** usan exactamente el mismo contrato.
- **Nota de licencia**: los pesos de `OCRia-nano-1` de LlamaIndex son gratuitos para uso personal y empresas con menos de USD 2M en ingresos anuales y menos de USD 2M de financiación total.

#### Dependencia Gradle recomendada (`build.gradle.kts`)
```kotlin
dependencies {
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.20.0")
}
```

#### Contrato JSON `ocrPages` con `bbox` (`POST /api/v1/products/scan-receipt`)

El backend acepta cualquiera de estos 3 formatos de `bbox`: `[x1, y1, x2, y2]`, `{ "x": ..., "y": ..., "width": ..., "height": ... }` o polígono de 4 puntos `[[x1,y1],[x2,y2],[x3,y3],[x4,y4]]`.

```kotlin
data class OcrLineBoxDto(
    val text: String,
    val bbox: List<Double>, // [x1, y1, x2, y2] en píxeles de la imagen orientada
    val confidence: Double? = null
)

data class OcrPagePayloadDto(
    val photoIndex: Int,
    val lines: List<OcrLineBoxDto> = emptyList(),
    val rawText: String = "" // Opcional si no se envían cajas
)

data class ScanReceiptOcrPagesRequest(
    val ocrPages: List<OcrPagePayloadDto>,
    val ocrEngine: String = "ocria-nano-android",
    val storeHint: String = "",
    val useAiRefinement: Boolean = true // Solo normaliza nombres/categorías en texto; nunca altera precios
)
```

Ejemplo de request liviano (~2–4 KB) para líneas de **Tadicor** o **Vea**:

```json
{
  "ocrEngine": "ocria-nano-android",
  "storeHint": "Vea 26 Palmares Open Mall",
  "useAiRefinement": true,
  "ocrPages": [
    {
      "photoIndex": 0,
      "lines": [
        { "text": "Lechuga Repollada S/E 1 Kg (10.50)", "bbox": [20, 120, 410, 146], "confidence": 0.96 },
        { "text": "0,814x1,490.00 / 91201", "bbox": [20, 152, 260, 178], "confidence": 0.95 },
        { "text": "1,212.86", "bbox": [480, 150, 580, 177], "confidence": 0.98 },
        { "text": "ANSES", "bbox": [20, 182, 110, 206], "confidence": 0.94 },
        { "text": "-121.28", "bbox": [495, 180, 580, 205], "confidence": 0.97 }
      ]
    }
  ]
}
```

---

### 6.6 Separación de Cantidad vs Contenido (`measure_value` / `measure_unit`)
En `/api/v1/products`, `/api/v1/lists/:id/items`, `/api/v1/list-items/:id`, `/api/v1/list-items/:id/convert-to-product` y `/api/v1/lists/:id/export-to-products`, la cantidad comprada (`quantity`, ej. `"2"`, `"Pack x6"`) viaja separada del peso o volumen neto:
- `measure_value` / `measureValue`: `Double?` numérico positivo (ej. `500`, `1.5`, `250`). `null` si no aplica.
- `measure_unit` / `measureUnit`: `"g" | "kg" | "ml" | "L" | "cc" | "un" | ""` (normalizado en backend).
- Cuando un ítem de lista se vincula a un producto sin especificar contenido propio, hereda automáticamente `measure_value` y `measure_unit` del producto.
