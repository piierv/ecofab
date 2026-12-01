# EcoFab Lab: registro de residuos por QR

| Página | Para quién | Acceso |
|---|---|---|
| `/registro` | Público, desde el celular (QR) | Abierto, sin cuenta |
| `/panel` | Equipo del laboratorio, en PC o tablet | Con correo y contraseña |
| `/qr` | Montar la demo | Hoja imprimible |
| `/` | Redirige: celular → registro, PC → panel | |

## 1. Supabase

1. Abre `supabase/esquema.sql` y cambia `CAMBIA-ESTE-TOKEN` (al final) por una clave larga inventada.
2. En Supabase, abre el SQL Editor, pega el archivo completo y ejecútalo.
3. En la configuración de Authentication, desactiva que se puedan registrar usuarios nuevos por su cuenta.
4. En Authentication > Users, crea los usuarios del equipo (correo y contraseña).
5. Autoriza cada usuario para el panel, ejecutando en el SQL Editor:
   ```sql
   insert into public.staff (user_id, nombre)
   select id, 'Nombre' from auth.users where email = 'correo@ejemplo.cl';
   ```
6. Copia la URL del proyecto y la clave anon o publishable (Project Settings > API) en `config.js`.

## 2. Vercel

1. Sube esta carpeta a un repositorio de GitHub (sin la carpeta `esp32` si prefieres).
2. En Vercel, crea un proyecto nuevo desde ese repositorio. No necesita framework ni comando de build.
3. Abre `https://TU-PROYECTO.vercel.app/qr` desde la dirección definitiva e imprime la hoja.

## 3. ESP32

Abre `esp32/contenedor_ecofab_wifi/contenedor_ecofab_wifi.ino` y completa WiFi (2,4 GHz), URL y clave de Supabase,
y el mismo token del paso 1.1. El sensor está en el **contenedor D (cortadora láser)**: en el código, `ID_CONTENEDOR = "D"` y
`DISPOSITIVO = "esp32-d"`. El panel mostrará "Sensor en línea" cuando lleguen lecturas.
Para cambiar el contenedor con sensor en la página, edita `SENSOR_ID` en `comun.js`.

## Panel de gestión (dashboard)

- **Estante de contenedores:** los 4 contenedores se llenan con animación al abrir el panel. La superficie se agita en zona amarilla y más rápido en zona roja.
- **Detalle de cada contenedor:** al tocarlo (o con las teclas A, B, C y D) se abre un panel lateral con la curva de llenado desde el último retiro, la proyección hasta el 95 %, el sensor y la lectura de prueba.
- **Retiro seguro:** el retiro se registra manteniendo presionado el botón, para evitar retiros por error.
- **Indicadores** con comparación contra el período anterior (7, 14 o 30 días) y minigráficos.
- **Gráficos:** residuo por día por contenedor, distribución por material y mapa de calor por día y hora. Pasa el cursor para ver el detalle.
- **Actividad en vivo** y **tabla de registros** con búsqueda y filtro por contenedor.
- **Tema** automático, claro u oscuro (botón de la barra superior).

## Alertas y sincronización con el QR

- **Zonas de color:** el panel cambia de tono según el contenedor más lleno: amarillo desde 80 % y rojo desde 95 %. También cambian el ícono de la pestaña y el título.
- **Alerta a pantalla completa:** cuando un contenedor cruza el 80 % o el 95 % (por registros, por el ESP32 o por la lectura de prueba), aparece una alerta grande con el nivel subiendo. La amarilla se cierra sola a los 20 s; la roja queda abierta y permite registrar el retiro ahí mismo.
- **Sonido y avisos del navegador:** se activan con el botón "Activar sonido" del panel (el navegador exige un toque para permitir sonido). Si la pestaña está en segundo plano, llega un aviso del sistema y el título parpadea.
- **Registros en vivo:** cada registro hecho con el QR aparece animado en su contenedor (+120 g) y se destaca en la tabla.
- **Pronóstico:** cada contenedor muestra en cuántos días llegaría al 95 % según el ritmo de registros de la semana.
- **En el celular:** antes de depositar, la persona ve si el contenedor está casi lleno o lleno. Al terminar, ve cuánto subió el nivel con su residuo y si su depósito hizo cruzar el contenedor a la zona amarilla o roja. En el contenedor con sensor, la pantalla se actualiza sola cuando el ESP32 mide de nuevo.

Para probarlo en la demo: abre el panel en un PC, mueve la "Lectura de prueba" a 85 % y luego a 96 %, y envíala.

## Seguridad

- La clave anon/publishable es pública por diseño; nunca uses la `service_role` o `secret` en estos archivos.
- El público solo puede insertar registros. No puede leerlos ni cambiar niveles.
- El nivel de cada contenedor lo calcula la base de datos, no el celular.
- Límite global: 30 registros por minuto.
- El sensor solo puede enviar lecturas si conoce el token del dispositivo.
