// Pruebas de la lógica de la app (index.html): `node --test tests/app.test.mjs`.
// Cubren lo que, si se rompe, pierde o expone datos: leer copias, fusionarlas, cifrar, exportar y
// el PIN. Se pasan solas antes de fabricar la APK (app-android/construir.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cargarApp } from './entorno-app.mjs';

const ingesta = (id, extra = {}) => ({ id, fecha: '2026-11-10', tipo: 'comida', hora: '14:00', alimentos: 'lentejas', ...extra });
const copia = (ingestas, dias = {}) => ({ app: 'comida-app', version: 3, exportado: '2026-11-11T10:00:00.000Z', ingestas, dias });
const vacios = () => ({ ingestas: {}, dias: {}, etiquetasDistintas: [] });

test('CSV: las celdas que empiezan como una fórmula no se ejecutan en Excel', () => {
  const { app } = cargarApp();
  for (const v of ['=1+1', '+34', '-2', '@SUMA(A1)', '\tx', '\rx']) assert.ok(app.csvCell(v).replace(/^"/, '').startsWith("'"), v);
  assert.equal(app.csvCell('a;b'), '"a;b"');
  assert.equal(app.csvCell('dijo "hola"'), '"dijo ""hola"""');
  assert.equal(app.csvCell('pan'), 'pan');
});

test('Copias manipuladas: ids peligrosos, tipos raros y textos enormes', () => {
  const { app } = cargarApp();
  assert.equal(app.sanearIngesta(ingesta('__proto__')), null);
  assert.equal(app.sanearIngesta(ingesta('constructor')), null);
  assert.equal(app.sanearIngesta(ingesta('a1', { fecha: '2026-02-30' })), null);
  assert.equal(app.sanearIngesta(ingesta('a1', { tipo: 'veneno' })), null);
  assert.equal(app.sanearIngesta('texto'), null);
  const x = app.sanearIngesta(ingesta('a1', { alimentos: 'x'.repeat(50000), emoAntes: ['Felicidad', 'inventada', 3], hora: '25:00' }));
  assert.equal(x.alimentos.length, app.TXT_MAX);
  assert.deepEqual([...x.emoAntes], ['Felicidad']);
  assert.equal(x.hora, '');
});

test('Copias manipuladas: no contaminan los objetos de la app', () => {
  const { app } = cargarApp();
  const d = JSON.parse('{"ingestas":{"__proto__":{"id":"__proto__","polucion":1},"a1":' + JSON.stringify(ingesta('a1')) + '},"dias":{"__proto__":{"agua":1}}}');
  app.normData(d);
  assert.equal(({}).polucion, undefined);
  assert.deepEqual(Object.keys(d.ingestas), ['a1']);
});

test('Agua escrita como texto: con su máximo', () => {
  const { app } = cargarApp();
  assert.equal(app.sanearDia({ agua: '2,5 litros' }).agua, 2.5);
  const o = app.sanearDia({ agua: '99999 litros' });
  assert.equal(o.agua, undefined);
  assert.equal(o.aguaTexto, '99999 litros');
  assert.equal(app.sanearDia({ agua: 99 }).agua, undefined);
  assert.equal(app.sanearDia({ agua: 3 }).agua, 3);
});

test('Recuperar la misma copia dos veces no añade nada la segunda', () => {
  const { app } = cargarApp();
  app.data = vacios();
  const o = copia([ingesta('a1'), ingesta('a2', { tipo: 'cena', alimentos: '' })], { '2026-11-10': { reflexiones: 'bien' } });
  const m1 = app.mergeImport(o);
  assert.equal(m1.nuevas, 2);
  assert.equal(m1.dias, 1);
  app.data = m1.next;
  const m2 = app.mergeImport(o);
  assert.deepEqual([m2.nuevas, m2.completadas, m2.dias, m2.malas], [0, 0, 0, 0]);
});

test('Recuperar una copia rellena huecos pero no pisa lo que ya hay', () => {
  const { app } = cargarApp();
  app.data = vacios();
  app.data = app.mergeImport(copia([ingesta('a1', { alimentos: '' })])).next;
  const m = app.mergeImport(copia([ingesta('a1', { alimentos: 'arroz', hora: '09:00' })]));
  assert.equal(m.completadas, 1);
  assert.equal(m.next.ingestas.a1.alimentos, 'arroz');
  assert.equal(m.next.ingestas.a1.hora, '14:00');
});

test('Cifrado: ida y vuelta, y con otro PIN no se abre', async () => {
  const { app } = cargarApp();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kdf = { salt: Buffer.from(salt).toString('base64'), iter: 1000 };
  const k = await app.derivarClave('123456', salt, 1000);
  const texto = JSON.stringify({ ingestas: { a1: ingesta('a1', { pensAntes: 'á é ñ 😊' }) } });
  const raw = await app.cifrar(texto, k, kdf);
  assert.ok(!raw.includes('lentejas'));
  assert.equal(await app.descifrar(JSON.parse(raw), k), texto);
  const otra = await app.derivarClave('654321', salt, 1000);
  await assert.rejects(app.descifrar(JSON.parse(raw), otra));
});

test('Activar el PIN cifra los datos y borra lo que no se pudo leer', async () => {
  const { app, localStorage } = cargarApp({ 'comida-app-proto-v1': '{roto', });
  assert.ok(app.hayRoto());
  app.data = { ...vacios(), ingestas: { a1: ingesta('a1') } };
  await app.cifrarConPin('123456');
  assert.ok(!localStorage.getItem(app.STORE).includes('lentejas'));
  assert.equal(localStorage.getItem(app.STORE + '-roto'), null);
});

test('Lo que no se puede leer se aparta y se avisa', () => {
  const { app, localStorage } = cargarApp({ 'comida-app-proto-v1': '{esto no es json' });
  assert.equal(localStorage.getItem(app.STORE + '-roto'), '{esto no es json');
  assert.match(app.bannerHtml(), /no se han podido leer/);
  assert.match(app.bannerHtml(), /rotoBaj/);
});

test('Borrado desde otra pestaña: lo que estaba aquí no se vuelve a escribir', async () => {
  const guardado = JSON.stringify({ ingestas: { a1: ingesta('a1') }, dias: {} });
  const { app, localStorage } = cargarApp({ 'comida-app-proto-v1': guardado });
  assert.ok(app.data.ingestas.a1);
  localStorage.removeItem(app.STORE);
  assert.equal(await app.refrescar(), true);
  assert.deepEqual(Object.keys(app.data.ingestas), []);
  await app.save();
  assert.ok(!localStorage.getItem(app.STORE).includes('lentejas'));
});

test('PIN: al quinto fallo, espera de 30 s', () => {
  const { app } = cargarApp();
  for (let i = 1; i < app.FALLOS_MAX; i++) assert.equal(app.contarFallo(), false);
  assert.equal(app.contarFallo(), true);
  assert.ok(app.perfil.esperaHasta > Date.now());
  assert.equal(app.perfil.fallos, 0);
});

test('Al bloquear no se quedan en memoria filtros ni índices', () => {
  const { app } = cargarApp();
  app.perfil.pin = { cifra: true, len: 6 };
  app.pat.filtros.texto = 'ansiedad';
  app.pat.origen = 'algo';
  app.etqUi = { ren: 'x' };
  app.bloquear();
  assert.equal(app.data, null);
  assert.equal(app.idx, null);
  assert.equal(app.pat.origen, '');
  assert.notEqual(app.pat.filtros.texto, 'ansiedad');
  assert.deepEqual({ ...app.etqUi }, {});
});

// ---- v0.18 (D25): emociones equilibradas ----
const NUEVAS = ['Tranquilidad', 'Calma', 'Interés', 'Satisfacción', 'Paz'];
const ORDEN = ['Felicidad', 'Tristeza', 'Tranquilidad', 'Ansiedad', 'Calma', 'Rabia', 'Interés', 'Aburrimiento',
  'Satisfacción', 'Frustración', 'Paz', 'Culpa', 'Ninguna', 'Otra'];
const valoresDe = html => [...html.matchAll(/data-v="([^"]*)"/g)].map(m => m[1]);

test('Formulario: las 14 emociones en su orden, antes y después, con «puedes marcar varias»', () => {
  const { app } = cargarApp();
  for (const k of ['emoAntes', 'emoDespues']) {
    const html = app.emoCampo(k, [], '');
    assert.deepEqual(valoresDe(html), ORDEN);
    assert.match(html, /puedes marcar varias/);
    assert.match(html, new RegExp('aria-describedby="as-' + k + '"'));
    assert.match(html, new RegExp('id="as-' + k + '"'));
  }
  assert.ok(!app.EMO_FORM.includes('Miedo'));
  assert.ok(app.EMO_VALIDAS.includes('Miedo'));
});

test('Editar un registro con Miedo: sale marcada antes de «Otra»; sin ella, ya no sale', () => {
  const { app } = cargarApp();
  const html = app.emoCampo('emoAntes', ['Miedo'], '');
  assert.deepEqual(valoresDe(html), ORDEN.slice(0, -1).concat('Miedo', 'Otra'));
  assert.match(html, /data-v="Miedo" aria-pressed="true"/);
  // Al desmarcarla y guardar, el registro ya no la tiene: la siguiente vez no aparece.
  const x = app.sanearIngesta(ingesta('a1', { emoAntes: [] }));
  assert.deepEqual(valoresDe(app.emoCampo('emoAntes', x.emoAntes, '')), ORDEN);
});

test('Un registro antiguo con Miedo sobrevive a guardar, recargar, copia e importar', async () => {
  const guardado = JSON.stringify({ ingestas: { a1: ingesta('a1', { emoAntes: ['Miedo'], emoDespues: ['Miedo', 'Calma'] }) }, dias: {} });
  const { app, localStorage } = cargarApp({ 'comida-app-proto-v1': guardado });
  assert.deepEqual([...app.data.ingestas.a1.emoAntes], ['Miedo']);
  await app.save();
  const otra = cargarApp({ 'comida-app-proto-v1': localStorage.getItem(app.STORE) }).app;
  assert.deepEqual([...otra.data.ingestas.a1.emoDespues], ['Miedo', 'Calma']);
  const copiaJson = JSON.parse(otra.backupJson());
  assert.equal(copiaJson.version, 4);
  const nueva = cargarApp().app;
  nueva.data = vacios();
  const m = nueva.mergeImport(copiaJson);
  assert.deepEqual([...m.next.ingestas.a1.emoAntes], ['Miedo']);
});

test('Las cinco emociones nuevas pasan por la copia (ida y vuelta) y por el CSV', () => {
  const { app } = cargarApp();
  app.data = { ...vacios(), ingestas: { a1: app.sanearIngesta(ingesta('a1', { emoAntes: NUEVAS, emoDespues: ['Paz', 'Interés'] })) } };
  const copiaJson = JSON.parse(app.backupJson());
  const otra = cargarApp().app;
  otra.data = vacios();
  const x = otra.mergeImport(copiaJson).next.ingestas.a1;
  assert.deepEqual([...x.emoAntes], NUEVAS);
  assert.deepEqual([...x.emoDespues], ['Paz', 'Interés']);
  app.exp = { scope: 'lista', ref: '2026-11-10', xs: ['a1'], chips: [] };
  const csv = app.exportText('tabla');
  assert.ok(csv.includes(NUEVAS.join(', ')), csv);
  assert.ok(csv.includes('Paz, Interés'), csv);
});

test('Copia: version 4 entra; 1, 2, 3 y sin versión siguen entrando; 5 se rechaza con aviso', () => {
  const { app } = cargarApp();
  app.data = vacios();
  for (const v of [1, 2, 3, 4, undefined]) {
    assert.equal(app.copiaVersionOk({ version: v }), true, String(v));
    app.parseImport(JSON.stringify({ ...copia([ingesta('a' + v)]), version: v }));
    assert.ok(app.pendingImport, 'version ' + v);
  }
  assert.equal(app.copiaVersionOk({ version: 5 }), false);
  assert.equal(app.copiaVersionOk({ version: 'tres' }), false);
  app.parseImport(JSON.stringify({ ...copia([ingesta('b1')]), version: 5 }));
  assert.equal(app.pendingImport, null);
  assert.equal(app.COPIA_NUEVA, 'Esta copia es de una versión más nueva de la app. Actualízala para importarla.');
});

test('Filtros: Miedo solo aparece si algún registro lo tiene, y entonces filtra', () => {
  const { app } = cargarApp();
  app.data = { ...vacios(), ingestas: { a1: app.sanearIngesta(ingesta('a1', { emoAntes: ['Calma'] })) } };
  assert.ok(!app.emoFiltro().includes('Miedo'));
  assert.ok(app.emoFiltro().includes('Calma'));
  app.data.ingestas.v1 = app.sanearIngesta(ingesta('v1', { fecha: '2025-01-10', emoDespues: ['Miedo'] }));
  assert.ok(app.emoFiltro().includes('Miedo'));
});

// ---- v0.21 (D28): los alimentos, separados por comas y a la vista ----
test('Alimentos: separa por comas, no por «y», y lo que se pinta va escapado', () => {
  const { app } = cargarApp();
  assert.deepEqual([...app.trozosAli('tostada de jamón york, zumo de naranja')], ['tostada de jamón york', 'zumo de naranja']);
  assert.deepEqual([...app.trozosAli('tostada de jamón y queso')], ['tostada de jamón y queso']);
  assert.deepEqual([...app.trozosAli(' , café ;; pan, ')], ['café', 'pan']);
  assert.equal(app.trozosHtml(''), '');
  assert.equal(app.trozosHtml('<img src=x>, pan'), '<span>&lt;img src=x&gt;</span><span>pan</span>');
});

// ---- v0.22 (D29): recordar el plato entero ----
const conPlatos = (...alimentos) => {
  const { app } = cargarApp();
  const d = vacios();
  alimentos.forEach((a, i) => { d.ingestas['p' + i] = app.sanearIngesta(ingesta('p' + i, { alimentos: a, fecha: '2026-11-' + String(10 + i) })); });
  app.data = d;
  return app;
};
const nombres = l => [...(l || [])].map(c => c.nombre);

test('Platos: escribir un alimento propone enteros los platos que lo llevan, los más repetidos primero', () => {
  const app = conPlatos('Pasta, atún, queso', 'queso, pasta, atún', 'Pasta, tomate', 'Lentejas', 'pan con queso, café');
  assert.deepEqual(nombres(app.sugerenciasDe('pasta')), ['queso, pasta, atún', 'Pasta, tomate']);
  assert.deepEqual(nombres(app.sugerenciasDe('PASTA, tom')), ['PASTA, tomate', 'tomate']);
  assert.deepEqual(nombres(app.sugerenciasDe('pasta, tomate')), []);
  assert.deepEqual(nombres(app.sugerenciasDe('lente')), ['Lentejas']);
  assert.equal(app.sugerenciasDe('pasta, '), null);
});

test('Platos: los datos de ejemplo no cuentan y nunca salen más de 3 platos ni 5 sugerencias', () => {
  const app = conPlatos('pan, a', 'pan, b', 'pan, c', 'pan, d', 'pan duro', 'pan blanco', 'pan negro');
  const s = [...app.sugerenciasDe('pan')];
  assert.equal(s.length, 5);
  assert.equal(s.filter(c => c.valor).length, 3);
  for (const x of Object.values(app.data.ingestas)) x.ejemplo = true;
  assert.equal(app.platosAli().length, 0);
});

// ---- v0.22 (D30): reparto de emociones ----
test('Reparto: 5 emociones y «Otras», contando ingestas, sin porcentajes', () => {
  const { app } = cargarApp();
  const E = ['Felicidad', 'Calma', 'Paz', 'Rabia', 'Culpa', 'Tristeza', 'Ansiedad'];
  const P = E.slice(0, 5).map((e, i) => app.sanearIngesta(ingesta('r' + i, { emoAntes: [e] })));
  P.push(...P.slice(0, 5).map(x => ({ ...x })), app.sanearIngesta(ingesta('o', { emoAntes: ['Tristeza', 'Ansiedad'] })), app.sanearIngesta(ingesta('n', { emoAntes: ['Ninguna'] })));
  const h = app.reparto(P, 'a');
  assert.match(h, /Otras<b>1<\/b>/);
  assert.match(h, /Felicidad<b>2<\/b>/);
  assert.match(h, /En 1 marcaste «Ninguna»/);
  assert.ok(!h.includes('%'));
});

test('Bienvenida: con los datos de ejemplo se dice qué es la app; sin ellos, no', () => {
  const { app } = cargarApp();
  app.data = { ...vacios(), ejemplos: true };
  assert.match(app.bannerHtml(), /Apunta lo que comes y cómo te sientes/);
  app.data = vacios();
  assert.ok(!app.bannerHtml().includes('Apunta lo que comes'));
});
