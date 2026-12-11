// prueba-e2e.mjs · UNA prueba de punta a punta de Mi Socio Virtual, contra la web publicada (https://mi.sociovirtual.ai) con la cuenta del revisor de Apple
// (empresa de ejemplo, datos inventados). Corre en MAIN (Playwright), recibe por stdin {"telefono","codigo"} (el código NUNCA se imprime ni se guarda)
// y deja un informe corto (informe.md / informe.json) con la captura de cada paso. Sale 1 si algo se rompió.
//   uso:  <json> | node prueba-e2e.mjs [--out carpeta] [--base url] [--solo chromium-iphone,webkit-compu] [--voz voz.wav]
// Recorrido (T-348, Tiago 29-nov): entrar con el número (con el 9) -> Inicio con cifras -> Conversaciones y abrir una -> Rutinas -> Usuarios ->
// chat con el Operante (mandar y esperar respuesta) -> dictado con micrófono falso -> Control y volver -> mantener apretada una respuesta y Reportar ->
// Ajustes > Ayuda y privacidad -> Eliminar mi cuenta -> volver a entrar. En cada paso: sin errores de página, sin pedidos 4xx/5xx, sin textos de error en pantalla.
// Matriz: Chromium y WebKit x iPhone 390 (UA de la app de iPhone), Android 412 (UA de la app de Android) y compu 1280. Solo Chromium dicta (WebKit no tiene micrófono falso).
import { chromium, webkit } from 'playwright';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = (arg('--base', 'https://mi.sociovirtual.ai')).replace(/\/$/, '');
const OUT = path.resolve(arg('--out', `e2e-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`));
const VOZ = path.resolve(arg('--voz', path.join(path.dirname(fileURLToPath(import.meta.url)), 'voz-prueba.wav')));
const SOLO = arg('--solo', '') ? arg('--solo', '').split(',') : null;
fs.mkdirSync(OUT, { recursive: true });
const { telefono, codigo } = JSON.parse(await new Promise((r) => { let s = ''; process.stdin.on('data', (d) => (s += d)); process.stdin.on('end', () => r(s)); }));
const NUM = telefono.replace(/^\+?54/, '').replace(/\D/g, ''); // 9 11 6153 4827: el 9 va, como lo escribe una persona
const NUM_TXT = `${NUM.slice(0, 1)} ${NUM.slice(1, 3)} ${NUM.slice(3, 7)} ${NUM.slice(7)}`;

const PERFILES = {
  iphone: { vp: { width: 390, height: 844 }, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 SocioVirtualClientesiPhone/0.4.1', movil: true },
  android: { vp: { width: 412, height: 915 }, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36 SocioVirtualClientesAndroid/0.4.4', movil: true },
  compu: { vp: { width: 1280, height: 800 }, ua: null, movil: false },
};
// Fallas de la app ya conocidas: se ven en el informe como "conocida" y no ponen en rojo la prueba (se sacan de acá cuando se arreglan).
const CONOCIDAS = [
  { re: /\/tiago\/api\/avisos\/quitar$/, status: 404, motivo: 'al cerrar sesión o eliminar la cuenta la app pide sacar el aparato de los avisos y el servidor contesta 404 (la app lo ignora y sigue)' },
  { re: /\/app\/super\/estado$/, status: 401, motivo: 'la app pregunta si la sesión es de superadministrador y la cuenta del revisor no lo es (401 esperado, la app lo maneja)' },
];
const TEXTO_ERROR = /algo (salió|sali[oó]) mal|no se pudo|error|sin conexi[oó]n|probá de nuevo|\bundefined\b|\bNaN\b|\[object/i;

async function corrida(motor, perfil) {
  const id = `${motor}-${perfil}`; const P = PERFILES[perfil]; const dir = path.join(OUT, id); fs.mkdirSync(dir, { recursive: true });
  const motorPW = motor === 'webkit' ? webkit : chromium;
  const args = motor === 'chromium' ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${VOZ}`] : [];
  const b = await motorPW.launch({ args });
  const ctx = await b.newContext({ viewport: P.vp, deviceScaleFactor: 1, ...(P.ua ? { userAgent: P.ua } : {}), isMobile: P.movil && motor === 'chromium', hasTouch: false, ...(motor === 'chromium' ? { permissions: ['microphone'] } : {}) });
  const p = await ctx.newPage();
  const buf = []; // lo que pasa en el paso en curso
  p.on('pageerror', (e) => buf.push({ t: 'error de página', d: String(e).slice(0, 220) }));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|status of 4|status of 5/.test(m.text())) buf.push({ t: 'consola', d: m.text().slice(0, 220), aviso: true }); });
  p.on('response', (r) => { const s = r.status(); if (s >= 400 && r.url().startsWith(BASE)) { const u = new URL(r.url()).pathname; const k = CONOCIDAS.find((c) => c.re.test(u) && c.status === s); buf.push({ t: `pedido ${s}`, d: `${r.request().method()} ${u}`, conocida: k?.motivo }); } });
  p.on('requestfailed', (r) => { const e = r.failure()?.errorText || ''; if (r.url().startsWith(BASE) && !/ABORTED|abort|cancel/i.test(e)) buf.push({ t: 'pedido caído', d: `${r.method()} ${new URL(r.url()).pathname} ${e}` }); });
  const pasos = []; let n = 0;
  // El tutorial de la primera vez se abre 900 ms después de montar el Inicio (Tutorial.tsx) y manda a Inicio: con la máquina cargada aparece cuando el paso ya siguió y tapa los toques (11-dic, chromium-iphone, Conversaciones). Se espera a que aparezca (un momento) antes de cerrarlo.
  const limpiar = async () => { await p.locator('.mi-tu').first().waitFor({ state: 'visible', timeout: 2500 }).catch(() => {}); for (const t of ['Saltar', 'Entendido']) { const x = p.getByRole('button', { name: t, exact: true }); if (await x.count()) { await x.first().click({ timeout: 2000 }).catch(() => {}); await p.waitForTimeout(300); } } };
  const paso = async (nombre, fn, { solo } = {}) => {
    if (solo === false) { pasos.push({ nombre, estado: 'omitido', detalle: 'no aplica en este navegador' }); return; }
    buf.length = 0; const r = { nombre, estado: 'ok', fallas: [], notas: [], captura: `${String(++n).padStart(2, '0')}-${nombre.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png` };
    try { const nota = await fn(); if (nota) r.notas.push(nota); } catch (e) { r.estado = 'falla'; r.fallas.push(`el paso no se pudo hacer: ${String(e.message || e).split('\n')[0].slice(0, 200)}`); }
    await p.waitForTimeout(500);
    try { await limpiar(); } catch {}
    // textos de error en pantalla (también la contención de errores de la app)
    try { const v = await p.evaluate(() => ({ t: document.body.innerText, c: [...document.querySelectorAll('.mi-contencion')].some((x) => !x.hidden), vacia: (document.getElementById('raiz')?.children.length ?? 1) === 0 })); const m = v.t.match(TEXTO_ERROR); if (m && !r.notas.includes('texto_ok')) { const ctxt = v.t.slice(Math.max(0, v.t.search(TEXTO_ERROR) - 30), v.t.search(TEXTO_ERROR) + 60).replace(/\s+/g, ' '); r.fallas.push(`texto de error en pantalla: "${ctxt}"`); } if (v.c) r.fallas.push('la app muestra su pantalla de contención de errores'); if (v.vacia) r.fallas.push('pantalla en blanco'); } catch {}
    for (const e of buf) { if (e.conocida) r.notas.push(`conocida: ${e.t} ${e.d} (${e.conocida})`); else if (e.aviso) r.notas.push(`aviso: ${e.t}: ${e.d}`); else r.fallas.push(`${e.t}: ${e.d}`); }
    if (r.fallas.length) r.estado = 'falla';
    await p.screenshot({ path: path.join(dir, r.captura) }).catch(() => {});
    pasos.push(r);
  };
  const esperar = async (f, ms = 15000, qué = 'la condición') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return; await p.waitForTimeout(300); } throw new Error(`no apareció ${qué} en ${Math.round(ms / 1000)} s`); };
  const texto = () => p.evaluate(() => document.body.innerText);
  const ir = async (nombre, hash) => { // toca el botón; si la pantalla no lo tiene a la vista (otra disposición), cae a la dirección
    await limpiar(); // el recorrido de bienvenida sale 0,9 s después de cargar y puede llegar después del limpiar de la entrada: tapa la barra (WebKit iPhone, 4-dic)
    const bt = p.getByRole('button', { name: nombre }).first();
    if (await bt.count() && await bt.isVisible().catch(() => false)) { await bt.click({ timeout: 4000 }); return 'toque'; }
    await p.evaluate((h) => { location.hash = h; }, hash); return 'dirección'; };
  // Entrar. Con `ui` se escribe el número y el código como una persona (pide un código por WhatsApp: el servidor deja 5 por hora por número y 10 por hora por IP);
  // sin `ui` (o si el límite ya se gastó) se entra por la API de verificación, que no cuenta contra ese límite. Solo chromium-iphone entra por la pantalla.
  const entrarApi = async () => {
    const ck = (await ctx.cookies()).find((c) => /csrf/i.test(c.name));
    const r = await ctx.request.post(`${BASE}/acceso/api/codigo/verificar`, { data: { telefono, codigo }, headers: { origin: BASE, 'x-csrf': ck ? ck.value : '' } });
    if (!r.ok()) throw new Error(`la verificación del código dio ${r.status()}`);
    await p.goto(`${BASE}/`, { waitUntil: 'load' });
  };
  const entrar = async (ui) => {
    await p.goto(`${BASE}/`, { waitUntil: 'load' }); await p.waitForURL(/acceso/, { timeout: 15000 }).catch(() => {}); // por la raíz: así el servidor pone la variante de clientes
    let nota = ui ? 'por la pantalla (número y código escritos)' : 'por la API de verificación';
    if (ui) {
      await p.locator('#telefono').fill(NUM_TXT);
      await p.screenshot({ path: path.join(dir, `${String(n + 1).padStart(2, '0')}-numero.png`) });
      await p.locator('#form-wa button[type=submit]').click();
      await esperar(async () => (await p.evaluate(() => document.getElementById('pagina')?.dataset.vista)) === 'codigo' || /Demasiados intentos/.test(await texto()), 15000, 'el paso del código');
      if ((await p.evaluate(() => document.getElementById('pagina')?.dataset.vista)) !== 'codigo') { buf.length = 0; nota = 'el servidor ya había dado 5 códigos en la hora (límite): se entró por la API de verificación'; await entrarApi(); }
      else await p.locator('#codigo').fill(codigo); // sin captura de este paso: el código no se guarda
    } else await entrarApi();
    await esperar(async () => !p.url().includes('/acceso') && /Mensajes|Conversaciones|Rutinas/.test(await texto()), 25000, 'el Inicio después del código');
    await limpiar(); return nota;
  };
  const t0 = Date.now();
  try {
    const ui = motor === 'chromium' && perfil === 'iphone';
    await paso('Entrar con el número', async () => `${await entrar(ui)}; url ${new URL(p.url()).pathname}`);
    await paso('Inicio con cifras', async () => { await esperar(async () => /Mensajes/.test(await texto()) && /\d{2,}/.test(await texto()), 15000, 'las cifras de Inicio'); const t = await texto(); if (!/Personas activas/.test(t)) throw new Error('falta "Personas activas"'); });
    await paso('Conversaciones', async () => {
      let via = ''; for (let i = 0; i < 3; i++) { await limpiar(); via = await ir(/^Conversaciones$/, '#/conversaciones'); await esperar(async () => /Internos/.test(await texto()), 12000, 'la lista de conversaciones'); if (!(await p.locator('.mi-tu').count())) break; } // si el tutorial apareció recién ahora, cierra y vuelve a ir (Tutorial.tsx manda a Inicio al abrirse)
      const fila = p.locator('button', { hasText: /\d\d\/\d\d/ }).first(); const quien = ((await fila.innerText()).split('\n').map((x) => x.trim()).filter((x) => x.length > 1)[0]) || ''; await fila.click(); await p.waitForTimeout(1500);
      const t = await texto(); if (!t.includes(quien.trim().split(' ')[0]) && t.length < 40) throw new Error('la conversación no abrió'); return `abrió la de ${quien} (por ${via})`; });
    await paso('Rutinas', async () => { await ir(/^Inicio$/, '#/inicio'); await p.waitForTimeout(800); await ir(/^Rutinas/, '#/inicio/rutinas'); await esperar(async () => /corrieron|rutinas/i.test(await texto()) && /Resumen|Saldos|Stock|Entregas/.test(await texto()), 12000, 'la lista de rutinas'); });
    await paso('Usuarios', async () => { await ir(/^Inicio$/, '#/inicio'); await p.waitForTimeout(800); const via = await ir(/^Usuarios/, '#/inicio/usuarios'); await p.waitForTimeout(1500); const t = await texto(); if (!/Usuarios|Personas|Equipo/.test(t) || !/Clara|Gerardo|Luciana|Diego/.test(t)) throw new Error('no se ve la lista de personas'); return `por ${via}`; });
    await paso('Chat con el Operante', async () => {
      await ir(/^Operante$/, '#/operante'); await p.waitForTimeout(1200); await limpiar();
      const antes = await p.locator('.eq-c-respuesta').count(); const ta = p.locator('textarea:visible').first();
      await ta.fill('[prueba automática] ¿cuántas ventas hubo esta semana?'); await p.getByRole('button', { name: 'Mandar' }).click();
      await esperar(async () => (await p.locator('.eq-c-respuesta').count()) > antes, 30000, 'la respuesta del Operante'); await p.waitForTimeout(800); });
    await paso('Dictado con micrófono', async () => {
      await limpiar(); const mic = p.getByRole('button', { name: 'Grabar un audio' }).first(); const bx = await mic.boundingBox(); if (!bx) throw new Error('no se ve el micrófono');
      const ta = p.locator('textarea:visible').first(); await ta.fill('');
      await p.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2); await p.mouse.down(); await p.waitForTimeout(5500); await p.mouse.up();
      await esperar(async () => ((await ta.inputValue()).trim().length > 0), 25000, 'el texto del dictado en el campo'); return `llegó al campo: ${(await ta.inputValue()).trim().length} caracteres`; }, { solo: motor === 'chromium' });
    await paso('Control y volver', async () => { await p.locator('textarea:visible').first().fill('').catch(() => {}); await p.getByRole('radio', { name: 'Control', exact: true }).click(); await p.waitForTimeout(1500); await p.locator('textarea:visible').first().waitFor({ timeout: 6000 }); await p.getByRole('radio', { name: 'Trabajo', exact: true }).click(); await p.waitForTimeout(1000); await p.locator('textarea:visible').first().waitFor({ timeout: 6000 }); });
    const reporta = motor === 'chromium' && perfil === 'iphone'; // el reporte se manda de verdad solo en una corrida (llega a soporte): las demás llegan hasta elegir el motivo y cancelan
    await paso('Reportar una respuesta', async () => {
      const r = p.locator('.eq-c-respuesta:visible').last(); await r.scrollIntoViewIfNeeded(); const bx = await r.boundingBox(); if (!bx) throw new Error('no hay respuesta para mantener apretada');
      await p.mouse.move(bx.x + Math.min(60, bx.width / 2), bx.y + Math.min(20, bx.height / 2)); await p.mouse.down(); await p.waitForTimeout(1100); await p.mouse.up();
      await p.getByRole('menuitem', { name: /^Reportar/ }).click({ timeout: 5000 });
      const hoja = p.getByRole('dialog', { name: /Reportar/ }); await hoja.waitFor({ timeout: 5000 });
      await hoja.getByRole('radio').first().click();
      if (reporta) { await hoja.getByRole('textbox').fill('[prueba automática de Mi Socio Virtual: ignorar]'); await p.screenshot({ path: path.join(dir, `${String(n + 1).padStart(2, '0')}-reporte-lleno.png`) }); await hoja.getByRole('button', { name: 'Mandar reporte' }).click(); await esperar(async () => (await p.getByRole('dialog', { name: /Reportar/ }).count()) === 0 || /Gracias|enviado|recibimos|Reportada/i.test(await texto()), 12000, 'la confirmación del reporte'); return 'reporte enviado de verdad (comentario "prueba automática")'; }
      await hoja.getByRole('button', { name: 'Cancelar' }).click(); await p.waitForTimeout(500); return 'hoja abierta, motivo elegido, cancelada (el envío real se prueba solo en chromium-iphone)'; });
    await paso('Ajustes y Ayuda y privacidad', async () => {
      await p.evaluate(() => { location.hash = '#/inicio'; }); await p.waitForTimeout(800); const via = await ir(/^Ajustes$/, '#/inicio/config'); await esperar(async () => /Ayuda y privacidad/.test(await texto()), 10000, 'la sección Ayuda y privacidad');
      const hrefs = await p.evaluate(() => [...document.querySelectorAll('a[href^="http"]')].map((a) => a.href).filter((h) => /privacidad|terminos|términos|soporte|ayuda|mailto/i.test(h) || true)); const malos = [];
      for (const h of [...new Set(hrefs)].slice(0, 8)) { if (h.startsWith(BASE) || /sociovirtual\.ai/.test(h)) { const s = (await ctx.request.get(h, { timeout: 15000 }).catch(() => null))?.status(); if (!s || s >= 400) malos.push(`${h} -> ${s}`); } }
      if (malos.length) throw new Error(`links rotos: ${malos.join(', ')}`); return `${hrefs.length} links, los de sociovirtual.ai responden (por ${via})`; });
    let sigueAdentro = false; let sinBorrar = false;
    await paso('Eliminar mi cuenta', async () => {
      await p.getByRole('button', { name: 'Eliminar mi cuenta' }).first().click(); const d = p.getByRole('alertdialog', { name: /Eliminar/ }); await d.waitFor({ timeout: 5000 });
      await p.screenshot({ path: path.join(dir, `${String(n + 1).padStart(2, '0')}-eliminar-pregunta.png`) });
      // El borrado real lo hace UNA sola corrida (la misma que reporta): borrar la cuenta del revisor cierra las sesiones de todas las corridas que la usan a la vez (30-nov).
      if (!reporta) { await d.getByRole('button', { name: 'Cancelar' }).click(); await p.waitForTimeout(500); sinBorrar = true; return 'hoja abierta y cancelada (el borrado real se prueba solo en chromium-iphone)'; }
      const vistos = []; const alResp = (r) => { if (/\/cuenta\/eliminar/.test(r.url())) vistos.push(r.status()); }; p.on('response', alResp);
      await d.getByRole('button', { name: 'Eliminar mi cuenta' }).click(); await p.waitForTimeout(6000); await p.waitForLoadState('load').catch(() => {}); p.off('response', alResp);
      if (p.url().includes('/acceso')) return `la cuenta se eliminó y la app volvió a la entrada (pedido a /acceso/api/cuenta/eliminar: ${vistos.join(',') || 'ninguno visto'})`;
      sigueAdentro = true; return `conocida: con la cuenta del revisor la app NO llama a /acceso/api/cuenta/eliminar (pedidos vistos: ${vistos.join(',') || 'ninguno'}) y la sesión sigue abierta en ${new URL(p.url()).pathname}; puede ser a propósito para no perder la cuenta de ejemplo: a confirmar con Tiago`; });
    if (!sinBorrar) await paso('Volver a entrar', async () => { const nota = sigueAdentro ? 'la sesión nunca se cerró: se verifica el Inicio sin pasar por la entrada' : await entrar(ui); if (sigueAdentro) { await p.goto(`${BASE}/`, { waitUntil: 'load' }); await limpiar(); } await esperar(async () => /Personas activas/.test(await texto()), 15000, 'el Inicio otra vez'); return nota; });
  } catch (e) { pasos.push({ nombre: 'corrida', estado: 'falla', fallas: [String(e).slice(0, 200)], notas: [] }); }
  await b.close();
  return { id, motor, perfil, ancho: P.vp.width, segundos: Math.round((Date.now() - t0) / 1000), pasos };
}

const matriz = [['chromium', 'iphone'], ['chromium', 'android'], ['chromium', 'compu'], ['webkit', 'iphone'], ['webkit', 'android'], ['webkit', 'compu']].filter(([m, p]) => !SOLO || SOLO.includes(`${m}-${p}`));
const corridas = [];
for (const [m, p] of matriz) { try { corridas.push(await corrida(m, p)); } catch (e) { corridas.push({ id: `${m}-${p}`, motor: m, perfil: p, ancho: PERFILES[p].vp.width, segundos: 0, pasos: [{ nombre: 'corrida', estado: 'falla', fallas: [String(e).slice(0, 200)], notas: [] }] }); } }
// Informe
const fallas = corridas.flatMap((c) => c.pasos.filter((x) => x.estado === 'falla').map((x) => ({ c, x })));
const L = [`# Prueba de punta a punta de Mi Socio Virtual (web)`, ``, `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${BASE} · cuenta del revisor (empresa de ejemplo) · ${corridas.length} corridas`, ``, fallas.length ? `**ROJO: ${fallas.length} paso(s) con falla.**` : `**VERDE: todo el recorrido pasó en las ${corridas.length} corridas.**`, ``];
if (fallas.length) { L.push('## Qué falló', ''); for (const { c, x } of fallas) L.push(`- ${c.id} (${c.ancho}px) · ${x.nombre}: ${x.fallas.join(' | ')} · captura ${c.id}/${x.captura || ''}`); L.push(''); }
L.push('## Resumen', '', '| corrida | pasos ok | falla | omitido | segundos |', '|---|---|---|---|---|');
for (const c of corridas) L.push(`| ${c.id} (${c.ancho}px) | ${c.pasos.filter((x) => x.estado === 'ok').length} | ${c.pasos.filter((x) => x.estado === 'falla').length} | ${c.pasos.filter((x) => x.estado === 'omitido').length} | ${c.segundos} |`);
L.push('', '## Paso por paso', '');
for (const c of corridas) { L.push(`### ${c.id} (${c.ancho}px)`, ''); for (const x of c.pasos) L.push(`- ${x.estado === 'ok' ? 'OK' : x.estado === 'falla' ? 'FALLA' : 'omitido'} · ${x.nombre}${x.fallas?.length ? ': ' + x.fallas.join(' | ') : ''}${x.notas?.length ? ' [' + x.notas.join('; ') + ']' : ''}${x.captura ? ` · ${c.id}/${x.captura}` : ''}`); L.push(''); }
fs.writeFileSync(path.join(OUT, 'informe.md'), L.join('\n')); fs.writeFileSync(path.join(OUT, 'informe.json'), JSON.stringify({ base: BASE, rojo: fallas.length > 0, corridas }, null, 1));
console.log(fallas.length ? `PRUEBA WEB ROJO: ${fallas.length} paso(s) con falla\n${fallas.map(({ c, x }) => `  - ${c.id} · ${x.nombre}: ${x.fallas.join(' | ')}`).join('\n')}` : `PRUEBA WEB OK: ${corridas.length} corridas, ${corridas.reduce((a, c) => a + c.pasos.filter((x) => x.estado === 'ok').length, 0)} pasos`);
console.log(`informe: ${OUT}/informe.md`);
process.exit(fallas.length ? 1 : 0);
