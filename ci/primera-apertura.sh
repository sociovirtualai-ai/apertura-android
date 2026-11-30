#!/usr/bin/env bash
# Instala app.apk en el emulador recién creado, la abre como la abriría una persona y sigue hasta la entrada (código por WhatsApp).
set -u; mkdir -p pa; R=pa/resultado.txt; : > $R
ui(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml > pa/ui.xml 2>/dev/null; grep -o 'text="[^"]*"' pa/ui.xml | sed 's/text="//;s/"$//' | grep -v '^$' ; }
tocar(){ # tocar el primer nodo cuyo texto o descripción coincide
  local b; b=$(grep -oE "(text|content-desc)=\"$1\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" pa/ui.xml | head -1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]')
  [ -z "$b" ] && return 1; set -- $(echo "$b" | tr '[],' '   '); adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); }
foto(){ adb exec-out screencap -p > "pa/$1.png"; }
echo "aparato: $(adb shell getprop ro.build.version.release) API $(adb shell getprop ro.build.version.sdk)" | tee -a $R
echo "paquetes previos de la app: $(adb shell pm list packages | grep -c "$PKG")" | tee -a $R
adb install app.apk | tee -a $R
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | head -2 | tee -a $R
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS 2>/dev/null || true
adb logcat -c; T0=$(date +%s)
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
paso=inicio; ok=0
for i in $(seq 1 45); do
  sleep 2; TX=$(ui | tr '\n' '|')
  if echo "$TX" | grep -qE "isn't responding"; then tocar Wait && echo "cartel del sistema: Wait" | tee -a $R; continue; fi
  # Desde el 27-nov la app abre DIRECTO en la entrada (sin presentación antes): el campo de entrada aparece solo (paso=inicio) o, en una versión con presentación, tras Saltar y Entrar.
  if grep -q 'class="android.widget.EditText"' pa/ui.xml && ! echo "$TX" | grep -q "Pantalla 1 de 3"; then foto 3-entrada; echo "ENTRADA a los $(( $(date +%s)-T0 )) s: $TX" | tee -a $R; ok=1; break; fi
  if echo "$TX" | grep -qE "(^|\|)Saltar(\||$)"; then [ $paso = inicio ] && foto 1-presentacion; tocar Saltar && paso=saltada && echo "toca Saltar ($(( $(date +%s)-T0 )) s)" | tee -a $R; continue; fi
  if echo "$TX" | grep -qE "(^|\|)Entrar(\||$)"; then foto 2-antes-de-entrar; tocar Entrar && paso=entrar && echo "toca Entrar ($(( $(date +%s)-T0 )) s)" | tee -a $R; sleep 1; foto 2b-1s-despues; echo "al frente: $(adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity')" | tee -a $R; continue; fi
  if echo "$TX" | grep -q "Sin conexión"; then foto 8-sin-conexion; tocar Reintentar && echo "Sin conexión: toca Reintentar ($(( $(date +%s)-T0 )) s)" | tee -a $R; continue; fi
  [ $i = 5 ] && foto 0-a-los-10s
done
[ $ok = 1 ] || { foto 9-sin-entrada; echo "NO LLEGÓ a la entrada; textos: $TX" | tee -a $R; }

# ---- Segunda parte (T-348, 29-nov): entrar con la cuenta del revisor de Apple (empresa de ejemplo, datos inventados), llegar al Inicio, abrir el chat y mandar un mensaje.
# El número y el código llegan como secretos del repo (REVISOR_TEL, REVISOR_COD). El código NUNCA se imprime ni se fotografía: este repo es público y sus artefactos también.
rok=1
tx(){ ui | tr '\n' '|'; }
espera(){ # espera <regex> <segundos>: true si algún texto de la pantalla lo cumple
  local f=$(( $(date +%s)+$2 )); while [ $(date +%s) -lt $f ]; do local t; t=$(tx); if echo "$t" | grep -qE "$1"; then return 0; fi
    if echo "$t" | grep -qE "isn't responding"; then tocar Wait; fi; sleep 2; done; return 1; }
campo(){ # toca el primer campo de texto de la pantalla
  local b; b=$(grep -oE 'class="android.widget.EditText"[^>]*bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' pa/ui.xml | head -1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]'); [ -z "$b" ] && return 1
  set -- $(echo "$b" | tr '[],' '   '); adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); }
inicio_o_ofertas(){ # tras el código la app puede ofrecer la llave de acceso (Ahora no) o el tutorial (Saltar, Entendido): se descartan hasta llegar al Inicio
  local f=$(( $(date +%s)+$1 )); while [ $(date +%s) -lt $f ]; do local t; t=$(tx)
    echo "$t" | grep -qE "Personas activas" && return 0
    echo "$t" | grep -qE "(^|\|)Ahora no(\||$)" && { tocar "Ahora no"; echo "REVISOR: la app ofreció la llave de acceso, se tocó Ahora no" >> $R; sleep 2; continue; }
    echo "$t" | grep -qE "(^|\|)Saltar(\||$)" && { tocar Saltar; sleep 2; continue; }
    echo "$t" | grep -qE "(^|\|)Entendido(\||$)" && { tocar Entendido; sleep 2; continue; }
    sleep 2; done; return 1; }
asegurar_app(){ # el emulador (API 34) a veces mata la app al actualizar el WebView: se espera a que esté abierta en la entrada, reabriéndola si hace falta
  local i; for i in 1 2 3; do ui >/dev/null; grep -q 'class="android.widget.EditText"' pa/ui.xml && return 0
    echo "REVISOR: la app no estaba en la entrada (el emulador la mató o sigue cargando), se reabre ($i)" | tee -a $R; adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 25; done; return 1; }
despejar(){ # descarta carteles (tutorial: Saltar; aviso de IA: Entendido; llave de acceso: Ahora no) que pueden aparecer tarde
  local i t; for i in 1 2 3 4; do t=$(tx); local hizo=0
    for b in Saltar Entendido "Ahora no"; do echo "$t" | grep -qE "(^|\|)$b(\||$)" && { tocar "$b"; hizo=1; sleep 2; t=$(tx); }; done
    [ $hizo = 0 ] && [ $i -ge 2 ] && return 0; sleep 2; done; }
revisor(){ # cada línea REVISOR queda en resultado.txt; devuelve 1 en la primera que falla
  local T1; T1=$(date +%s)
  asegurar_app; ui >/dev/null; campo || { echo "REVISOR NO: no hay campo del número" | tee -a $R; return 1; }; sleep 1
  adb shell input keyevent 123; adb shell 'for i in $(seq 30); do input keyevent 67; done'   # se vacía el campo (si es un reintento todavía trae el número anterior)
  adb shell input text "$(echo "$REVISOR_TEL" | sed 's/^+54//; s/[^0-9]//g' | sed -E 's/^(.)(..)(....)(.*)$/\1%s\2%s\3%s\4/')"; sleep 1; foto 4-numero
  # Se manda con Enter del teclado (el botón puede quedar tapado por el teclado, y Atrás con el teclado abierto cerró la app en API 34); si no pasa, se toca el botón.
  adb shell input keyevent 66; sleep 3
  if ! espera "Escribí el código" 12; then ui >/dev/null; tocar "Mandarme el código por WhatsApp" || { echo "REVISOR NO: no está el botón de mandar el código" | tee -a $R; foto 4x-sin-boton; return 1; }; fi
  espera "Escribí el código" 30 || { echo "REVISOR NO: no pasó al paso del código; textos: $(tx)" | tee -a $R; foto 5x-sin-codigo; return 1; }
  foto 5-codigo-pedido; campo || { echo "REVISOR NO: no hay campo del código" | tee -a $R; return 1; }; sleep 1
  adb shell input text "$REVISOR_COD"; rm -f pa/ui.xml
  inicio_o_ofertas 90 || { echo "REVISOR NO: con el código no llegó al Inicio; textos: $(tx | cut -c1-300)" | tee -a $R; foto 6x-sin-inicio; return 1; }
  tocar Saltar >/dev/null 2>&1 || true; sleep 1; foto 6-inicio; { tx | grep -qE '(^|\|)[0-9]{2,}(\||$)' || grep -qE '(text|content-desc)="[^"]*[0-9]{2}' pa/ui.xml; } || { echo "REVISOR NO: el Inicio no muestra cifras" | tee -a $R; return 1; }
  echo "REVISOR entró y vio el Inicio con cifras ($(( $(date +%s)-T1 )) s)" | tee -a $R
  despejar; ui >/dev/null; tocar Operante || { echo "REVISOR NO: no está la pestaña Operante" | tee -a $R; return 1; }; sleep 3; despejar; ui >/dev/null
  local antes; antes=$(ui | grep -c "demostración"); campo || { echo "REVISOR NO: no hay campo del chat" | tee -a $R; foto 7x-sin-chat; return 1; }; sleep 1
  adb shell input text "prueba%sautomatica%scuantas%sventas%shubo"; sleep 1; foto 7-chat-escrito
  ui >/dev/null; tocar Mandar || { echo "REVISOR NO: no está el botón Mandar" | tee -a $R; return 1; }
  local f=$(( $(date +%s)+60 )) ok2=0; while [ $(date +%s) -lt $f ]; do sleep 3; [ "$(ui | grep -c 'demostración')" -gt "$antes" ] && { ok2=1; break; }; done
  foto 8-chat-respuesta; [ $ok2 = 1 ] || { echo "REVISOR NO: el Operante no respondió en 60 s" | tee -a $R; return 1; }
  echo "REVISOR chat: mandó un mensaje y llegó la respuesta del Operante ($(( $(date +%s)-T1 )) s en total)" | tee -a $R; }
if [ $ok = 1 ]; then
  sleep 40
  if [ -n "${REVISOR_COD:-}" ] && [ -n "${REVISOR_TEL:-}" ]; then
    revisor || { if ! adb shell pidof "$PKG" >/dev/null 2>&1 || tx | grep -qE "Gmail.*Photos"; then echo "REVISOR: la app no estaba abierta (el emulador la mató al actualizar el WebView), se reabre y se repite una vez" | tee -a $R; sed -i "/^REVISOR NO/d" $R; adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 15; revisor || rok=0; else rok=0; fi; }; rm -f pa/ui.xml
  else echo "REVISOR no probado: faltan los secretos REVISOR_TEL y REVISOR_COD en el repo" | tee -a $R; fi
fi
echo "fatales: $(adb logcat -d | grep -c 'FATAL EXCEPTION')" | tee -a $R
adb logcat -d | grep -A3 "FATAL EXCEPTION" | grep -E "Process:|FATAL" | head -6 | tee -a $R
echo "fatales de la app: $(adb logcat -d | grep -A1 'FATAL EXCEPTION' | grep -c "Process: $PKG")" | tee -a $R
adb logcat -d -v time | grep -E "SVMi|SocioVirtual|ai.sociovirtual|AndroidRuntime|ActivityTaskManager.*sociovirtual|chromium.*(Console|ERR)|CustomTab" > pa/logcat.txt; adb logcat -d -v time > pa/logcat-todo.txt
[ $ok = 1 ] && [ $rok = 1 ]
