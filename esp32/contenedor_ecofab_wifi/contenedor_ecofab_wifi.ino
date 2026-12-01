/*
  EcoFab Lab – Contenedor D (cortadora láser) · VERSIÓN PARA ARDUINO IDE
  Placa: ESP32 + shield de expansión
  Sensor: HC-SR04 ultrasónico en la tapa, apuntando hacia abajo
  Pantalla: LCD 1602 con módulo I2C
  Extras: LEDs verde/amarillo/rojo, buzzer (GPIO 14), botón para calibrar "vacío" (GPIO 33)

  Sensor: VCC -> 5V, GND -> GND, Trig -> GPIO 5,
          Echo -> R1 330 Ω -> GPIO 18, y desde ese punto R2 + R3 (330 Ω c/u) -> GND.

  Placa en Arduino IDE: "ESP32 Dev Module". Monitor Serie a 115200.

  Librería a instalar (Gestor de librerías): "LiquidCrystal I2C" de Frank de Brabander
  (si avisa que es para otra arquitectura, igual funciona en ESP32).

  Envía cada lectura a Supabase y el panel de gestión la muestra en vivo.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Preferences.h>

// ---------- WiFi y Supabase (AJUSTAR) ----------
const bool ENVIAR_A_SUPABASE = true;    // false = funciona solo, sin internet
const char* WIFI_SSID    = "NOMBRE-DE-TU-RED";  // usa el hotspot del celular (2,4 GHz)
const char* WIFI_PASS    = "CLAVE-DE-TU-RED";
const char* SUPABASE_URL = "https://tfdieimrrfsjumhtrpei.supabase.co";
const char* SUPABASE_KEY = "sb_publishable_HFP-NPiOUCdYmrCV1HgNmA_GHOYwkvy";  // la misma de config.js
const char* DISPOSITIVO  = "esp32-d";
const char* TOKEN_SENSOR = "PEGA-AQUI-EL-TOKEN";  // el mismo que guardaste en Supabase
const unsigned long CADA_MS = 10000;                  // envío periódico
const int CAMBIO_MIN = 2;                             // o antes, si cambia 2 % o más

// ---------- Contenedor ----------
const char* ID_CONTENEDOR = "D";   // contenedor de la cortadora láser
float DIST_VACIO_CM = 30.0;        // se reemplaza al calibrar con el botón
const float DIST_LLENO_CM = 4.0;   // 100 % (no bajar de ~3 cm, zona ciega del sensor)
const int UMBRAL_AVISO  = 80;
const int UMBRAL_RETIRO = 95;

// ---------- Pines ----------
const int PIN_TRIG     = 5;
const int PIN_ECHO     = 18;   // llega a través del divisor de voltaje (3 x 330 Ω)
const int LED_VERDE    = 25;
const int LED_AMARILLO = 26;
const int LED_ROJO     = 27;
const int PIN_BUZZER   = 14;   // + del buzzer (- del buzzer a GND)
const int PIN_BOTON    = 33;   // pulsador entre GPIO 33 y GND
// LCD I2C: SDA = GPIO 21, SCL = GPIO 22, VCC = 5V, GND = GND.

LiquidCrystal_I2C lcd(0x27, 16, 2);   // si no se ve nada, prueba 0x3F
Preferences prefs;

float pctSuave = -1;
String estadoAnterior = "";
unsigned long ultimoEnvio = 0;
int ultimoPctEnviado = -100;
bool ultimoEnvioOk = false;

// ---------- Sensor ----------
float medirUnaVez() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long us = pulseIn(PIN_ECHO, HIGH, 30000);
  return us == 0 ? -1 : us / 58.0;
}

float medirMediana() {
  float v[5]; int n = 0;
  for (int i = 0; i < 5; i++) {
    float d = medirUnaVez();
    if (d > 0) v[n++] = d;
    delay(40);
  }
  if (n == 0) return -1;
  for (int i = 0; i < n - 1; i++)
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  return v[n / 2];
}

int porcentaje(float d) {
  float p = (DIST_VACIO_CM - d) / (DIST_VACIO_CM - DIST_LLENO_CM) * 100.0;
  return constrain((int)round(p), 0, 100);
}

String estadoDe(int pct) {
  if (pct >= UMBRAL_RETIRO) return "retiro";
  if (pct >= UMBRAL_AVISO)  return "aviso";
  return "ok";
}

// ---------- Salidas ----------
void actualizarLeds(const String& e) {
  digitalWrite(LED_VERDE,    e == "ok");
  digitalWrite(LED_AMARILLO, e == "aviso");
  digitalWrite(LED_ROJO,     e == "retiro");
}

// tone() suena tanto en un buzzer pasivo (el de Wokwi) como en uno activo (el físico)
void pitido(int veces) {
  for (int i = 0; i < veces; i++) {
    tone(PIN_BUZZER, 2000);  delay(150);
    noTone(PIN_BUZZER);      delay(120);
  }
}

// ---------- Pantalla ----------
// Caracteres propios para la barra: 1 a 5 columnas llenas por celda
byte barra1[8] = {0x10,0x10,0x10,0x10,0x10,0x10,0x10,0x10};
byte barra2[8] = {0x18,0x18,0x18,0x18,0x18,0x18,0x18,0x18};
byte barra3[8] = {0x1C,0x1C,0x1C,0x1C,0x1C,0x1C,0x1C,0x1C};
byte barra4[8] = {0x1E,0x1E,0x1E,0x1E,0x1E,0x1E,0x1E,0x1E};
byte barra5[8] = {0x1F,0x1F,0x1F,0x1F,0x1F,0x1F,0x1F,0x1F};

void iniciarLcd() {
  lcd.init();
  lcd.backlight();
  lcd.createChar(1, barra1);
  lcd.createChar(2, barra2);
  lcd.createChar(3, barra3);
  lcd.createChar(4, barra4);
  lcd.createChar(5, barra5);
  lcd.clear();
}

// Escribe una línea completa de 16 caracteres (rellena con espacios),
// así nunca quedan letras viejas ni basura en la pantalla.
void linea(int fila, const char* texto) {
  char buf[17];
  snprintf(buf, sizeof(buf), "%-16s", texto);
  lcd.setCursor(0, fila);
  lcd.print(buf);
}

void mensajeLcd(const char* a, const char* b) {
  linea(0, a);
  linea(1, b);
}

// Barra de 'celdas' casilleros con 5 pasos por casillero
void dibujarBarra(int fila, int col, int celdas, int pct) {
  int pasos = (pct * celdas * 5 + 50) / 100;
  lcd.setCursor(col, fila);
  for (int i = 0; i < celdas; i++) {
    int n = constrain(pasos - i * 5, 0, 5);
    if (n == 0) lcd.print(' ');
    else lcd.write((uint8_t)n);
  }
}

// Fila 1: "Contenedor A 42%" (16 columnas exactas)    Fila 2: barra de 10 + estado
void dibujarLcd(int pct, const String& e) {
  char l1[17];
  snprintf(l1, sizeof(l1), "Contenedor %s%3d%%", ID_CONTENEDOR, pct);
  linea(0, l1);

  dibujarBarra(1, 0, 10, pct);
  lcd.setCursor(10, 1);
  if (e == "ok")         lcd.print("    OK");
  else if (e == "aviso") lcd.print("  ALTO");
  else                   lcd.print(" LLENO");
}

// ---------- Red ----------
void conectarWiFi() {
  if (!ENVIAR_A_SUPABASE) return;
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 8000) delay(250);
  Serial.println(WiFi.status() == WL_CONNECTED ? "WiFi conectado" : "WiFi sin conexion");
}

bool enviarLectura(int pct, float dist) {
  if (!ENVIAR_A_SUPABASE) return false;
  if (WiFi.status() != WL_CONNECTED) return false;
  WiFiClientSecure cliente;
  cliente.setInsecure();   // suficiente para el prototipo
  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/rpc/registrar_lectura";
  if (!http.begin(cliente, url)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_KEY);
  String body = String("{\"p_dispositivo\":\"") + DISPOSITIVO + "\",\"p_token\":\"" + TOKEN_SENSOR +
                "\",\"p_pct\":" + pct + ",\"p_dist\":" + String(dist, 1) + "}";
  int code = http.POST(body);
  if (code != 200 && code != 204) {
    Serial.print("Error al enviar, HTTP "); Serial.print(code); Serial.print(": ");
    Serial.println(http.getString());
  }
  else {
    Serial.print("Lectura enviada al panel: "); Serial.print(pct); Serial.println(" %");
  }
  http.end();
  return code == 200 || code == 204;
}

// ---------- Calibración con el botón ----------
void revisarBoton() {
  if (digitalRead(PIN_BOTON) != LOW) return;
  delay(40);
  if (digitalRead(PIN_BOTON) != LOW) return;

  pitido(1);
  mensajeLcd("Calibrando...", "Mantener vacio");
  delay(1200);

  // 10 mediciones con barra de avance; se queda con la mediana
  const int N = 10;
  float v[N]; int n = 0;
  linea(1, "");
  for (int i = 0; i < N; i++) {
    float d = medirMediana();
    if (d > 0) v[n++] = d;
    dibujarBarra(1, 0, 16, (i + 1) * 100 / N);
  }
  for (int i = 0; i < n - 1; i++)
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  float d = (n >= 5) ? v[n / 2] : -1;

  if (d > DIST_LLENO_CM + 5) {
    DIST_VACIO_CM = d;
    prefs.putFloat("vacio", d);
    char l2[17]; snprintf(l2, sizeof(l2), "Vacio: %.1f cm", d);
    mensajeLcd("Calibracion OK", l2);
    pitido(2);
    pctSuave = -1;
    estadoAnterior = "";
    Serial.print("Calibrado: vacio = "); Serial.print(d, 1); Serial.println(" cm");
  } else if (d < 0) {
    mensajeLcd("Error al medir", "Revisar sensor");
    pitido(3);
  } else {
    mensajeLcd("No se calibro", "Vaciar y repetir");
    pitido(3);
  }
  while (digitalRead(PIN_BOTON) == LOW) delay(10);
  delay(2500);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(LED_VERDE, OUTPUT);
  pinMode(LED_AMARILLO, OUTPUT);
  pinMode(LED_ROJO, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BOTON, INPUT_PULLUP);

  Wire.begin(21, 22);
  Wire.setClock(100000);   // I2C a velocidad estándar: más estable con cables largos
  iniciarLcd();

  prefs.begin("ecofab", false);
  DIST_VACIO_CM = prefs.getFloat("vacio", DIST_VACIO_CM);

  // Prueba rápida de LEDs y buzzer al encender
  digitalWrite(LED_VERDE, HIGH); delay(200);
  digitalWrite(LED_AMARILLO, HIGH); delay(200);
  digitalWrite(LED_ROJO, HIGH); pitido(1);
  actualizarLeds("");

  char l2[17]; snprintf(l2, sizeof(l2), "Contenedor %s", ID_CONTENEDOR);
  mensajeLcd("  EcoFab  Lab", l2);
  delay(1500);
  if (ENVIAR_A_SUPABASE) {
    mensajeLcd("Conectando", "a la red WiFi...");
    conectarWiFi();
    mensajeLcd(WiFi.status() == WL_CONNECTED ? "WiFi conectado" : "Sin WiFi",
               WiFi.status() == WL_CONNECTED ? "" : "Modo local");
    delay(1200);
  }
  mensajeLcd("Iniciando", "sensor...");
  delay(600);
}

void loop() {
  revisarBoton();

  float d = medirMediana();
  if (d < 0) {
    char l1[17]; snprintf(l1, sizeof(l1), "Contenedor %s", ID_CONTENEDOR);
    mensajeLcd(l1, "Error de sensor");
    Serial.println("Sin lectura del sensor: revisar Trig, Echo y divisor");
    delay(1000);
    return;
  }

  int pct = porcentaje(d);
  pctSuave = (pctSuave < 0) ? pct : 0.7 * pctSuave + 0.3 * pct;
  int pctMostrar = (int)round(pctSuave);
  String e = estadoDe(pctMostrar);

  actualizarLeds(e);
  dibujarLcd(pctMostrar, e);

  if (e != estadoAnterior) {
    if (e == "aviso")  pitido(1);
    if (e == "retiro") pitido(3);
    estadoAnterior = e;
  }

  bool cambio = abs(pctMostrar - ultimoPctEnviado) >= CAMBIO_MIN;
  if (cambio || millis() - ultimoEnvio >= CADA_MS) {
    conectarWiFi();
    ultimoEnvioOk = enviarLectura(pctMostrar, d);
    ultimoEnvio = millis();
    if (ultimoEnvioOk) ultimoPctEnviado = pctMostrar;
  }

  Serial.print("dist="); Serial.print(d, 1);
  Serial.print(" cm  pct="); Serial.print(pctMostrar);
  Serial.print("  estado="); Serial.println(e);

  delay(700);
}
