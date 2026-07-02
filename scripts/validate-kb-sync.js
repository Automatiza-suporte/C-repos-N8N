const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Sync.json');

const fails = [];
function check(desc, cond) { if (cond) console.log('  ok  -', desc); else { console.log('FAIL  -', desc); fails.push(desc); } }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start é scheduleTrigger semanal domingo 03:00', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"weeks"')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtDay":[0]')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtHour":3'));

const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 1 — listar + split
const lst = byName['listar artigos'];
check('listar artigos: HTTP GET /public/v1/kb/article', lst && lst.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(lst.parameters).includes('/public/v1/kb/article'));
check('listar artigos: token + status=1', lst && JSON.stringify(lst.parameters).includes('12ecd294-f299-4e66-8639-21964f47eb68') && JSON.stringify(lst.parameters).includes('"status"'));
const sp = byName['split artigos'];
check('split artigos existe (Code)', !!sp && sp.type === 'n8n-nodes-base.code');
if (sp) {
  const helpers = sp.parameters.jsCode.split('// ---fim helpers---')[0];
  const norm = new Function(helpers + '\n;return normalizarArtigos(arguments[0]);');
  const r = norm([ { id: 5, title: 'Config TEF', categories: ['Suporte','TEF'], updatedDate: '2026-06-01T10:00:00Z' }, { id: null, title: 'x' }, { foo: 1 } ]);
  check('normalizarArtigos: descarta sem id', r.length === 1 && r[0].id === 5);
  check('normalizarArtigos: junta categorias', r[0].categorias === 'Suporte, TEF');
  check('normalizarArtigos: mapeia titulo/updated', r[0].titulo === 'Config TEF' && r[0].updated_movidesk === '2026-06-01T10:00:00Z');
  check('normalizarArtigos: resp não-array => []', norm({ foo: 1 }).length === 0);
}

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
