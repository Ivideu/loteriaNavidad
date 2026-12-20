// Comprueba la Lotería de Navidad, escribe el resultado en Firebase (para que lo vea la web)
// y avisa al móvil con ntfy.sh. Pensado para ejecutarse cada pocos minutos el 22 de diciembre.
//
// Variables de entorno:
//   LOTERIA_CODE  el mismo código de sincronización que usas en la web
//   NTFY_TOPIC    el tema de ntfy al que te suscribes en el móvil (largo y difícil de adivinar)
//   TEST=1        (opcional) solo envía un aviso de prueba y termina

import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, getDoc, setDoc } from 'firebase/firestore';

const CODE = process.env.LOTERIA_CODE;
const TOPIC = process.env.NTFY_TOPIC;
if (!CODE || !TOPIC) { console.error('Faltan LOTERIA_CODE o NTFY_TOPIC'); process.exit(1); }

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDvthakj064BJMFWu0ZXZyryGU-XZmZMaI',
  authDomain: 'loterianavidad-692c3.firebaseapp.com',
  projectId: 'loterianavidad-692c3',
  storageBucket: 'loterianavidad-692c3.firebasestorage.app',
  messagingSenderId: '714588982974',
  appId: '1:714588982974:web:e3bdc35883d7d602be58ef'
};

const API = 'https://api.elpais.com/ws/LoteriaNavidadPremiados?';
const eur = n => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(n);

// ---- Cálculo (copia del de la web; si cambias uno, cambia el otro) ----
const pad = s => String(s).replace(/\D/g, '').padStart(5, '0').slice(-5);
const P = { gordo: 20000, segundo: 6250, tercero: 2500, cuarto: 1000, quinto: 300,
            aproxG: 100, aproxS: 62.5, aproxT: 48, centena: 5, terminacion: 5, reintegro: 1, pedrea: 5 };
const neighbours = n => { const v = parseInt(n, 10); return [pad((v + 99999) % 100000), pad((v + 1) % 100000)]; };
function items(n, R) {
  n = pad(n);
  const out = [], add = (label, per) => out.push({ label, per });
  const top = [['Gordo', R.g, P.gordo, P.aproxG], ['2.º premio', R.s, P.segundo, P.aproxS], ['3.er premio', R.t, P.tercero, P.aproxT]]
    .filter(([, x]) => x);
  for (const [name, x, per, aprox] of top) {
    if (n === x) add(name, per);
    if (neighbours(x).includes(n)) add('Aproximación al ' + name.toLowerCase(), aprox);
  }
  for (const x of (R.c || [])) if (n === x) add('4.º premio', P.cuarto);
  for (const x of (R.q || [])) if (n === x) add('5.º premio', P.quinto);
  const cent = top.map(([name, x]) => [name, x]).concat((R.c || []).map(x => ['4.º premio', x]));
  for (const [name, x] of cent) if (n !== x && n.slice(0, 3) === x.slice(0, 3)) add('Centena del ' + name.toLowerCase(), P.centena);
  for (const [name, x] of top) if (n !== x && n.slice(3) === x.slice(3)) add('Terminación del ' + name.toLowerCase(), P.terminacion);
  if (R.g && n !== R.g && n[4] === R.g[4]) add('Reintegro', P.reintegro);
  if ((R.pedrea || []).includes(n)) add('Pedrea', P.pedrea);
  return out;
}
function money(n, euros, R) {
  const gross = items(n, R).reduce((a, x) => a + x.per, 0) * euros;
  const tax = 0.2 * Math.max(0, gross - 2000 * euros);
  return { gross, net: gross - tax };
}

// ---- API de El País ----
const lower = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
function parseLoose(t) {
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('Respuesta sin datos: ' + t.slice(0, 200));
  const s = t.slice(i, j + 1);
  try { return JSON.parse(s); }
  catch { return JSON.parse(s.replace(/'/g, '"').replace(/,\s*([}\]])/g, '$1')); }
}
async function getJson(q) {
  const r = await fetch(API + q, { headers: { 'User-Agent': 'Mozilla/5.0 (loteria-aviso)' } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' en ' + q);
  return lower(parseLoose(await r.text()));
}

// ---- Aviso al móvil (ntfy.sh) ----
async function avisar(title, message, premio) {
  const r = await fetch('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, priority: premio ? 5 : 3, tags: premio ? ['tada', 'moneybag'] : ['ticket'] })
  });
  if (!r.ok) throw new Error('ntfy respondió ' + r.status);
}

if (process.env.TEST) {
  await avisar('Lotería de Navidad: prueba', 'Si ves esto, los avisos al móvil funcionan.', false);
  console.log('Aviso de prueba enviado');
  process.exit(0);
}

// ---- Principal ----
const o = await getJson('n=resumen');
if (!('numero1' in o)) throw new Error('Formato inesperado de la API: ' + JSON.stringify(o).slice(0, 300));
const st = Number(o.status) || 0;
const get = i => { const v = o['numero' + i]; return (v === '' || v == null || !(Number(v) >= 0)) ? '' : pad(v); };
const R = { g: get(1), s: get(2), t: get(3),
  c: [4, 5].map(get).filter(Boolean), q: [6, 7, 8, 9, 10, 11, 12, 13].map(get).filter(Boolean), pedrea: [] };
if (!R.g) { console.log('Aún no hay premios publicados (estado ' + st + ')'); process.exit(0); }

const db = getFirestore(initializeApp(FIREBASE_CONFIG));
const root = 'listas/' + CODE + '/';
const avRef = doc(db, root + 'estado/aviso');
const av = (await getDoc(avRef)).data() || {};
if (av.state === 4) { console.log('Lista oficial ya avisada; nada que hacer'); process.exit(0); }

const snap = await getDocs(collection(db, root + 'tickets'));
const tickets = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.c || 0) - (b.c || 0));
if (!tickets.length) { console.log('No hay números guardados con ese código'); process.exit(0); }

// Pedrea: se detecta número a número comparando lo que paga la API con lo que explican los demás premios
for (const tk of tickets) {
  try {
    const j = await getJson('n=' + tk.n);
    const p = Number(j.premio);
    if (!(p >= 0)) continue;
    const exp = items(tk.n, R).reduce((a, x) => a + x.per, 0) * 20;
    if (p - exp >= 99) R.pedrea.push(tk.n);
  } catch (e) { console.warn('Sin respuesta para ' + tk.n + ': ' + e.message); }
}

// La web lee este documento y se actualiza sola
await setDoc(doc(db, root + 'estado/resultados'), JSON.parse(JSON.stringify({ R, source: 'auto', state: st })));

// ¿Hay algo nuevo que avisar?
let played = 0, net = 0; const wins = [];
for (const tk of tickets) {
  played += tk.e;
  const r = money(tk.n, tk.e, R);
  net += r.net;
  if (r.gross > 0) wins.push(tk.n + (tk.o ? ' (' + tk.o + ')' : '') + ': ' + eur(r.net));
}
const sigWins = wins.join('|');
const cambioWins = sigWins !== (av.sigWins || '');
const cambioEstado = st >= 2 && st !== av.state;
if (!cambioWins && !cambioEstado) { console.log('Sin cambios (estado ' + st + ')'); process.exit(0); }

const etiqueta = { 1: 'sorteo en curso', 2: 'lista provisional', 3: 'lista semioficial', 4: 'lista oficial' }[st] || 'sorteo';
const lineas = [];
if (wins.length) {
  lineas.push(...wins);
  lineas.push('Neto estimado: ' + eur(net) + ' · jugado ' + eur(played) + ' · ganancia ' + eur(net - played));
} else {
  lineas.push('Ninguno de tus ' + tickets.length + ' números tiene premio por ahora.');
}
if (st < 4) lineas.push('Comprueba la lista oficial antes de cobrar.');
const title = wins.length ? '¡Premio en la Lotería de Navidad! (' + etiqueta + ')' : 'Lotería de Navidad (' + etiqueta + ')';
await avisar(title, lineas.join('\n'), wins.length > 0);
await setDoc(avRef, { sigWins, state: st, at: new Date().toISOString() });
console.log('Aviso enviado:', title);
process.exit(0);
