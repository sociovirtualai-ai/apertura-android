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
echo "fatales: $(adb logcat -d | grep -c 'FATAL EXCEPTION')" | tee -a $R
adb logcat -d | grep -A3 "FATAL EXCEPTION" | grep -E "Process:|FATAL" | head -6 | tee -a $R
echo "fatales de la app: $(adb logcat -d | grep -A1 'FATAL EXCEPTION' | grep -c "Process: $PKG")" | tee -a $R
adb logcat -d -v time | grep -E "SVMi|SocioVirtual|ai.sociovirtual|AndroidRuntime|ActivityTaskManager.*sociovirtual|chromium.*(Console|ERR)|CustomTab" > pa/logcat.txt; adb logcat -d -v time > pa/logcat-todo.txt
[ $ok = 1 ]
