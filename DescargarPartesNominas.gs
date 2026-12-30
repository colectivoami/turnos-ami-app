/**
 * Turnos AMI · Descargar partes y nóminas de Gmail
 * -------------------------------------------------
 * Una pantalla para elegir fechas y qué PDF quieres (partes de trabajo, descansos,
 * nóminas) y:
 *   - guardarlos en tu Google Drive, o
 *   - bajarlos al ordenador o al móvil en un ZIP.
 * Opcional: descarga automática cada mañana de lo que haya llegado nuevo.
 *
 * Todo se queda en TU cuenta de Google: el script solo lee tu Gmail y guarda en tu Drive.
 * Nadie más lo ve.
 *
 * CÓMO PONERLO (una sola vez, mejor desde el ordenador):
 *  1. Entra en https://script.google.com con la cuenta de Gmail donde te llegan los partes.
 *     Pulsa «Nuevo proyecto», borra lo que haya y pega este archivo entero. Guarda (icono del disquete).
 *  2. Arriba a la derecha: Implementar › Nueva implementación › en la rueda, «Aplicación web».
 *       Ejecutar como: Yo   ·   Quién tiene acceso: Solo yo
 *     Pulsa Implementar y autoriza el acceso. Google avisará de que la app «no está verificada»:
 *     es normal, porque el script es tuyo. Pulsa «Configuración avanzada» › «Ir a … (no seguro)» › Permitir.
 *  3. Copia la URL que termina en /exec y guárdala en favoritos (también funciona en el móvil).
 *     Al abrirla sale la pantalla para elegir fechas y tipo.
 *
 * ¿Quieres que la app Turnos AMI traiga los PDF sola? Usa en su lugar «TraerDelCorreo-TurnosAMI.gs».
 *
 * SI TU CORREO NO ES GMAIL: crea en tu correo una regla que REDIRIJA (o reenvíe) a tu Gmail los
 * mensajes de partes.divisionnorte@avanzagrupo.com y administracion.rrhh@avanzagrupo.com.
 * Mejor «redirigir»: llegan como si los mandara la empresa. Si no tienes Gmail, crea una cuenta
 * solo para esto. Cómo hacerlo en cada correo: guía «Descargar partes y nóminas», anexo.
 *
 * Las nóminas vienen protegidas con contraseña: el script las guarda tal cual y, al abrirlas,
 * te pedirán la contraseña de siempre.
 */

const CONFIG = {
  CARPETAS: {                    // carpetas de Google Drive donde se guarda cada tipo
    trabajo: 'Partes de trabajo',
    descanso: 'Partes de trabajo',
    nomina: 'Nóminas'
  },
  REMITENTES: {                  // quién envía cada tipo (deja '' para buscarlo venga de donde venga)
    trabajo: 'partes.divisionnorte@avanzagrupo.com',
    descanso: 'partes.divisionnorte@avanzagrupo.com',
    nomina: 'administracion.rrhh@avanzagrupo.com'
  },
  TIPOS: {                       // cómo empieza el nombre del PDF de cada tipo
    trabajo: /^HojaTrabajo.*\.pdf$/i,
    descanso: /^Descanso.*\.pdf$/i,
    nomina: /^ReciboSalarial.*\.pdf$/i
  }
};
const NOMBRES = { trabajo: 'partes', descanso: 'descansos', nomina: 'nóminas' };
const MAX_ZIP = { pdf: 150, mb: 40 };   // tope de un ZIP
const NOMBRES_ZIP = { trabajo: 'Partes_de_trabajo', descanso: 'Descansos', nomina: 'Nominas' };

/* ===================== pantalla ===================== */
function doGet() {
  return HtmlService.createHtmlOutput(PAGINA)
    .setTitle('Descargar partes y nóminas · Turnos AMI')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** La llama la pantalla. op = {desde:'AAAA-MM-DD', hasta:'AAAA-MM-DD', tipos:['trabajo','descanso','nomina'], accion:'drive'|'zip'|'contar'} */
function procesar(op) {
  return procesar_(op);
}

function procesar_(op) {
  if (!op || !op.desde) throw new Error('Elige la fecha de inicio.');
  const tipos = (op.tipos || []).filter(t => CONFIG.TIPOS[t]);
  if (!tipos.length) throw new Error('Marca al menos un tipo de PDF.');
  const desde = op.desde.replace(/-/g, '/'), hasta = (op.hasta || '').replace(/-/g, '/');
  if (hasta && hasta < desde) throw new Error('La fecha final es anterior a la inicial.');
  const lista = buscar_(desde, hasta, tipos);
  const cuenta = { trabajo: 0, descanso: 0, nomina: 0 };
  lista.forEach(x => cuenta[x.tipo]++);
  if (op.accion === 'contar') return { total: lista.length, cuenta };
  if (!lista.length) return { total: 0, cuenta };
  if (op.accion === 'zip') {
    const carpeta = carpeta_(CONFIG.CARPETAS[tipos[0]]);
    // el nombre dice lo que lleva: Partes_de_trabajo, Descansos, Nominas o la mezcla (Partes_de_trabajo-Nominas…)
    const nombre = ['trabajo', 'descanso', 'nomina'].filter(t => cuenta[t]).map(t => NOMBRES_ZIP[t]).join('-') +
      '_' + op.desde + '_a_' + (op.hasta || hoy_()) + '.zip';
    const viejos = carpeta.getFilesByName(nombre);
    while (viejos.hasNext()) viejos.next().setTrashed(true);
    // tope para no pasar del tiempo y la memoria de Apps Script
    const bytes = lista.reduce((t, x) => t + x.blob.getBytes().length, 0);
    if (lista.length > MAX_ZIP.pdf || bytes > MAX_ZIP.mb * 1048576)
      throw new Error('Son ' + lista.length + ' PDF (' + Math.round(bytes / 1048576) + ' MB): demasiados para un ZIP. Elige menos meses (como mucho ' + MAX_ZIP.pdf + ' PDF o ' + MAX_ZIP.mb + ' MB) o usa «Guardar en Google Drive».');
    const zip = carpeta.createFile(Utilities.zip(lista.map(x => x.blob), nombre));
    return { total: lista.length, cuenta, url: zip.getDownloadUrl(), nombre };
  }
  let nuevos = 0, repetidos = 0, cambiados = 0;
  const usadas = {}, huella = b => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, b.getBytes()));
  lista.forEach(x => {
    const carpeta = carpeta_(CONFIG.CARPETAS[x.tipo]);
    usadas[carpeta.getName()] = carpeta.getUrl();
    const viejos = carpeta.getFilesByName(x.nombre);
    if (viejos.hasNext()) {
      // ya estaba: si la empresa lo ha corregido (correo «REVISION PARTES DE TRABAJO»), se cambia por el nuevo
      const v = viejos.next();
      if (huella(v.getBlob()) === huella(x.blob)) { repetidos++; return; }
      v.setTrashed(true); while (viejos.hasNext()) viejos.next().setTrashed(true);
      carpeta.createFile(x.blob); cambiados++; return;
    }
    carpeta.createFile(x.blob); nuevos++;
  });
  return { total: lista.length, cuenta, nuevos, repetidos, cambiados, carpetas: usadas };
}

/** Descarga diaria automática: activar / desactivar / estado (también desde la pantalla). */
function diaria(accion) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'descargarRecientes')
    .forEach(t => { if (accion !== 'estado') ScriptApp.deleteTrigger(t); });
  if (accion === 'activar') ScriptApp.newTrigger('descargarRecientes').timeBased().everyDays(1).atHour(7).create();
  return ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'descargarRecientes');
}

/** Guarda en Drive los partes, descansos y nóminas de los últimos 3 días (la usa la descarga diaria). */
function descargarRecientes() {
  try {
    const d = new Date(); d.setDate(d.getDate() - 3);
    const r = procesar_({ desde: Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'), tipos: Object.keys(CONFIG.TIPOS), accion: 'drive' });
    Logger.log('Descarga diaria: %s nuevos, %s corregidos, %s repetidos.', r.nuevos || 0, r.cambiados || 0, r.repetidos || 0);
  } catch (e) {
    // si falla, te llega un correo a ti mismo para que te enteres
    try {
      GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Turnos AMI · ha fallado la descarga diaria de partes y nóminas',
        'La descarga automática de esta mañana no ha funcionado.\n\nError: ' + (e && e.message || e) +
        '\n\nAbre la pantalla del script y prueba a mano con «Contar cuántos hay». Si sigue fallando, pásalo al grupo AMI apps.');
    } catch (e2) { }
    throw e;
  }
}

/* ===================== funciones internas ===================== */
function buscar_(desde, hasta, tipos) {
  let q = 'has:attachment filename:pdf after:' + desde;
  if (hasta) {                       // en Gmail «before» no incluye el día: se suma uno
    const p = hasta.split('/').map(Number), d = new Date(p[0], p[1] - 1, p[2] + 1);
    q += ' before:' + Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy/MM/dd');
  }
  // cada tipo, solo de su remitente (si alguno no lo tiene, se busca en todo el correo)
  const rem = tipos.map(t => (CONFIG.REMITENTES || {})[t] || '');
  // de la empresa, o reenviado por ti (entonces su dirección va en el texto del correo)
  if (rem.every(r => r)) q += ' {' + rem.filter((r, i) => rem.indexOf(r) === i).map(r => 'from:' + r + ' "' + r + '"').join(' ') + '}';
  const porNombre = {};
  let inicio = 0, hilos;
  do {
    hilos = GmailApp.search(q, inicio, 100);
    hilos.forEach(hilo => hilo.getMessages().forEach(msg => {
      msg.getAttachments({ includeInlineImages: false }).forEach(adj => {
        const nombre = adj.getName(), tipo = tipos.find(t => CONFIG.TIPOS[t].test(nombre));
        if (!tipo) return;
        const r = (CONFIG.REMITENTES || {})[tipo];
        if (r && !deEmpresa_(msg, r)) return;
        const fecha = msg.getDate().getTime();
        // si el nombre no lleva fecha (p. ej. ReciboSalarial.pdf), se le añade la del correo para que no se pise con otro
        const clave = conFecha_(nombre, msg.getDate()), prev = porNombre[clave];
        // si un PDF con el mismo nombre llegó dos veces (por ejemplo, un parte corregido), se queda el más reciente
        if (!prev || fecha > prev.fecha) porNombre[clave] = { nombre: clave, tipo, fecha, blob: adj.copyBlob().setName(clave) };
      });
    }));
    inicio += hilos.length;
  } while (hilos.length === 100);
  return Object.keys(porNombre).sort().map(k => porNombre[k]);
}

/** Vale si lo manda la empresa o si es un reenvío de un correo suyo (su dirección sale en el texto). */
function deEmpresa_(msg, r) {
  r = r.toLowerCase();
  if (msg.getFrom().toLowerCase().indexOf(r) >= 0) return true;
  // solo se lee el texto si el correo parece un reenvío (más rápido y no vale cualquier correo que nombre la dirección)
  if (!/^\s*(rv|re?env|fw|fwd)\s*:/i.test(msg.getSubject() || '')) return false;
  try {
    const t = msg.getPlainBody().toLowerCase();
    return /(mensaje reenviado|forwarded message|original message|mensaje original|^\s*(de|from)\s*:)/m.test(t) && t.indexOf(r) >= 0;
  } catch (e) { return false; }
}

/** Si el nombre del PDF no lleva una fecha, le añade la del correo: ReciboSalarial.pdf → ReciboSalarial_2026-11-28.pdf */
function conFecha_(nombre, d) {
  if (/\d{1,2}[_.\- ]\d{1,2}[_.\- ]\d{2,4}|\d{4}[_.\- ]\d{1,2}|\d{1,2}[_.\- ]\d{4}|\d{6,8}/.test(nombre)) return nombre;
  return nombre.replace(/(\.pdf)$/i, '_' + Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd') + '$1');
}

const CARPETAS_ = {};
function carpeta_(nombre) {
  if (CARPETAS_[nombre]) return CARPETAS_[nombre];
  const it = DriveApp.getFoldersByName(nombre);
  return (CARPETAS_[nombre] = it.hasNext() ? it.next() : DriveApp.createFolder(nombre));
}
function hoy_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }

/* ===================== página ===================== */
const PAGINA = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><base target="_top">
<style>
body{margin:0;background:#e7e4df;color:#141210;font:16px/1.45 system-ui,sans-serif}
.top{background:#141210;color:#f1ede7;padding:14px 18px;font-weight:800;font-size:19px}
main{max-width:520px;margin:0 auto;padding:14px}
.card{background:#fff;border-radius:14px;padding:14px 16px;margin-bottom:12px}
h2{margin:0 0 10px;font-size:17px}
label{display:block;font-weight:600;font-size:14px;margin-top:10px}
input[type=date]{width:100%;box-sizing:border-box;min-height:44px;font:inherit;padding:8px 10px;border:1px solid #d3cdc4;border-radius:10px;margin-top:4px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.chips button{border:1px solid #d3cdc4;background:#f3f1ed;border-radius:99px;padding:6px 12px;font:600 14px system-ui;cursor:pointer}
.chk{display:flex;align-items:center;gap:10px;font-weight:600;min-height:44px;margin-top:0}.chk input{width:22px;height:22px}
.btn{display:block;width:100%;min-height:48px;margin-top:10px;border-radius:12px;border:1px solid #141210;background:#fff;font:700 16px system-ui;cursor:pointer}
.btn.pri{background:#141210;color:#fff}.btn:disabled{opacity:.5}
#msg{font-size:15px;min-height:1.4em}#msg.err{color:#c8371e;font-weight:600}
#msg a{color:#2f6fd6;font-weight:700}
.hint{color:#625c54;font-size:13px;margin:6px 0 0}
</style></head><body><div class="top">🚍 Descargar partes y nóminas</div><main>
<section class="card"><h2>1. Fechas</h2>
<div class="two"><label>Desde<input type="date" id="desde"></label><label>Hasta<input type="date" id="hasta"></label></div>
<div class="chips"><button data-r="7">Últimos 7 días</button><button data-r="mes">Este mes</button><button data-r="mesant">Mes pasado</button><button data-r="anio">Este año</button><button data-r="anioant">Año pasado</button></div>
<p class="hint">«Hasta» vacío = hasta hoy. Cuenta la fecha en que llegó el correo.</p></section>
<section class="card"><h2>2. Qué PDF</h2>
<label class="chk"><input type="checkbox" id="t_trabajo" checked> Partes de trabajo (HojaTrabajo…)</label>
<label class="chk"><input type="checkbox" id="t_descanso"> Descansos (Descanso…)</label>
<label class="chk"><input type="checkbox" id="t_nomina"> Nóminas (ReciboSalarial…)</label></section>
<section class="card"><h2>3. ¿Qué hago con ellos?</h2>
<button class="btn" id="b_contar">Contar cuántos hay</button>
<button class="btn pri" id="b_drive">Guardar en Google Drive</button>
<button class="btn" id="b_zip">Descargar en un ZIP</button>
<p id="msg" aria-live="polite"></p>
<p class="hint">En Drive, los partes y descansos van a la carpeta «Partes de trabajo» y las nóminas a «Nóminas». Si un PDF ya estaba, no se repite.</p></section>
<section class="card"><h2>Descarga automática</h2>
<p class="hint" style="margin:0 0 4px">Cada mañana guarda en Drive los partes, descansos y nóminas nuevos de los últimos días.</p>
<p id="est" class="hint"></p><button class="btn" id="b_auto"></button></section>
</main><script>
const $=s=>document.querySelector(s),f=d=>d.toISOString().slice(0,10);
function rango(r){const h=new Date(),y=h.getFullYear(),m=h.getMonth();let a,b='';
 if(r==='7'){a=new Date(h);a.setDate(h.getDate()-6)}else if(r==='mes')a=new Date(y,m,1);else if(r==='mesant'){a=new Date(y,m-1,1);b=f(new Date(y,m,0,12))}
 else if(r==='anio')a=new Date(y,0,1);else{a=new Date(y-1,0,1);b=(y-1)+'-12-31'}
 a.setHours(12);$('#desde').value=f(a);$('#hasta').value=b}
document.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>rango(b.dataset.r));rango('mes');
const msg=(t,e)=>{const m=$('#msg');m.className=e?'err':'';m.innerHTML=t};
const nom={trabajo:'partes',descanso:'descansos',nomina:'nóminas'};
function ir(accion){const tipos=['trabajo','descanso','nomina'].filter(t=>$('#t_'+t).checked);
 document.querySelectorAll('main .btn').forEach(b=>b.disabled=true);msg('Buscando en tu Gmail… puede tardar un poco si son muchos meses.');
 google.script.run.withSuccessHandler(r=>{fin();const det=Object.keys(r.cuenta).filter(k=>r.cuenta[k]).map(k=>r.cuenta[k]+' '+nom[k]).join(', ')||'ninguno';
   if(!r.total)return msg('No he encontrado ningún PDF de ese tipo en esas fechas.');
   if(accion==='contar')return msg('Hay <b>'+r.total+'</b> PDF: '+det+'.');
   if(accion==='zip')return msg('ZIP listo con <b>'+r.total+'</b> PDF ('+det+'). <a href="'+r.url+'">Descargar '+r.nombre+'</a>');
   const ls=Object.keys(r.carpetas||{}).map(n=>'<a href="'+r.carpetas[n]+'" target="_blank">Abrir «'+n+'»</a>').join(' · ');
   msg('Guardados <b>'+r.nuevos+'</b> nuevos'+(r.cambiados?', <b>'+r.cambiados+'</b> corregidos (se cambió el que había)':'')+(r.repetidos?' ('+r.repetidos+' ya estaban)':'')+': '+det+'. '+ls)})
 .withFailureHandler(e=>{fin();msg(e.message||String(e),1)})
 .procesar({desde:$('#desde').value,hasta:$('#hasta').value,tipos,accion})}
function fin(){document.querySelectorAll('main .btn').forEach(b=>b.disabled=false)}
$('#b_contar').onclick=()=>ir('contar');$('#b_drive').onclick=()=>ir('drive');$('#b_zip').onclick=()=>ir('zip');
function pinta(on){$('#est').textContent=on?'✅ Activada: cada día sobre las 7 de la mañana.':'Desactivada.';$('#b_auto').textContent=on?'Desactivar':'Activar';$('#b_auto').onclick=()=>{$('#b_auto').disabled=true;google.script.run.withSuccessHandler(v=>{$('#b_auto').disabled=false;pinta(v)}).withFailureHandler(e=>{$('#b_auto').disabled=false;$('#est').textContent=e.message||String(e)}).diaria(on?'desactivar':'activar')}}
google.script.run.withSuccessHandler(pinta).diaria('estado');
</script></body></html>`;
