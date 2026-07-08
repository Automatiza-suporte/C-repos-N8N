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

// Task 1 — listar artigos (Code, paginado)
const lst = byName['listar artigos'];
check('listar artigos existe (Code)', !!lst && lst.type === 'n8n-nodes-base.code');
check('listar artigos: pagina via httpRequest (pageSize 100)', lst && lst.parameters.jsCode.includes('this.helpers.httpRequest') && lst.parameters.jsCode.includes('pageSize') && lst.parameters.jsCode.includes('100'));
check('listar artigos: usa totalSize p/ parar', lst && lst.parameters.jsCode.includes('totalSize'));
if (lst) {
  const helpers = lst.parameters.jsCode.split('// ---fim helpers---')[0];
  const norm = new Function(helpers + '\n;return normalizarArtigos(arguments[0]);');
  const r = norm({ items: [ { id: 5, title: 'Config TEF' }, { id: null } ] });
  check('normalizarArtigos: envelope {items} + descarta sem id', r.length === 1 && r[0].id === 5 && r[0].titulo === 'Config TEF');
  check('normalizarArtigos: body.items', norm({ body: { items: [{ id: 7, title: 'Y' }] } }).length === 1);
  check('normalizarArtigos: resp não-array => []', norm({ foo: 1 }).length === 0);
}

// Task 2 — buscar conteudo (Code: loop de fetch + extração, tolerante a falha)
const cont = byName['buscar conteudo'];
check('buscar conteudo existe (Code)', !!cont && cont.type === 'n8n-nodes-base.code');
check('buscar conteudo: fetch /article/{id} via httpRequest com timeout', cont && cont.parameters.jsCode.includes('this.helpers.httpRequest') && cont.parameters.jsCode.includes('/public/v1/article/') && cont.parameters.jsCode.includes('timeout'));
check('buscar conteudo: sem throttle de 6s', cont && !cont.parameters.jsCode.includes('6000'));
check('não existe mais o nó extrair texto', !byName['extrair texto']);
if (cont) {
  const helpers = cont.parameters.jsCode.split('// ---fim helpers---')[0];
  const h2t = new Function(helpers + '\n;return htmlToText(arguments[0]);');
  check('htmlToText: remove tags', h2t('<p>Olá <b>mundo</b></p>').indexOf('<') === -1);
  check('htmlToText: <br/> e <br /> viram quebra', h2t('a<br/>b<br />c').split('\n').length === 3);
  check('htmlToText: não faz double-decode de entidade pré-codificada', h2t('&amp;lt;') === '&lt;');
  check('htmlToText: null => ""', h2t(null) === '');
  const ma = new Function(helpers + '\n;return montarArtigo(arguments[0]);');
  const art = ma({ id: 9, title: 'T', categories: ['A', 'B'], contentText: 'plano', contentHtml: '<p>html</p>', updatedDate: '2026-06-01T10:00:00Z' });
  check('montarArtigo: prefere contentText', art.conteudo_texto === 'plano');
  check('montarArtigo: junta categorias (array de strings)', art.categorias === 'A, B');
  check('montarArtigo: categorias como array de objetos {name}', ma({ id: 9, title: 'T', contentText: 'x', categories: [{ id: 1, name: '09-NOVIDADES' }, { id: 2, name: 'TEF' }] }).categorias === '09-NOVIDADES, TEF');
  check('montarArtigo: mapeia updatedDate', art.updated_movidesk === '2026-06-01T10:00:00Z');
  check('montarArtigo: fallback htmlToText quando sem contentText', ma({ id: 9, title: 'T', contentHtml: '<p>oi</p>' }).conteudo_texto === 'oi');
  check('montarArtigo: via body wrapper', ma({ body: { id: 9, contentText: 'x' } }).id === 9);
  check('montarArtigo: sem id => null', ma({ contentText: 'x' }) === null);
}

// Task 3 — embedding + upsert
const emb = byName['gerar embedding'];
check('gerar embedding: POST OpenAI embeddings', emb && emb.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(emb.parameters).includes('/v1/embeddings') && JSON.stringify(emb.parameters).includes('text-embedding-3-small'));
check('gerar embedding: usa credencial openAiApi', emb && emb.credentials && emb.credentials.openAiApi && emb.credentials.openAiApi.id === '2Vtd23TybQm9YpmU');
const up = byName['upsert kb_artigos'];
check('upsert kb_artigos existe (Code)', !!up && up.type === 'n8n-nodes-base.code');
check('upsert usa INSERT ... ON DUPLICATE KEY UPDATE', up && up.parameters.jsCode.includes('ON DUPLICATE KEY UPDATE') && up.parameters.jsCode.includes('kb_artigos'));
check('upsert lê buscar conteudo (não extrair texto)', up && up.parameters.jsCode.includes("$('buscar conteudo')") && !up.parameters.jsCode.includes("$('extrair texto')"));
if (up) {
  const helpers = up.parameters.jsCode.split('// ---fim helpers---')[0];
  const vec = new Function(helpers + '\n;return extrairVetor(arguments[0]);');
  check('extrairVetor: pega data[0].embedding', JSON.stringify(vec({ data: [{ embedding: [0.1, 0.2] }] })) === JSON.stringify([0.1, 0.2]));
  check('extrairVetor: resposta ruim => null', vec({ foo: 1 }) === null);
  const linha = new Function(helpers + '\n;return montarLinha(arguments[0], arguments[1]);');
  const l = linha({ id: 7, titulo: 'T', categorias: 'C', conteudo_texto: 'texto', updated_movidesk: '2026-06-01T10:00:00Z' }, [0.1, 0.2]);
  check('montarLinha: serializa embedding em JSON', l.embedding === JSON.stringify([0.1, 0.2]));
  check('montarLinha: campos do artigo preservados', l.id === 7 && l.titulo === 'T' && l.conteudo_texto === 'texto');
  check('montarLinha: sem vetor => embedding null', linha({ id: 7 }, null).embedding === null);
  check('montarLinha: remove emoji/4-byte (utf8mb3-safe)', linha({ id: 7, conteudo_texto: 'a🔹b', titulo: 'x🚀y' }, [0.1]).conteudo_texto === 'ab' && linha({ id: 7, titulo: 'x🚀y' }, [0.1]).titulo === 'xy');
  check('montarLinha: preserva acentos/BMP', linha({ id: 7, conteudo_texto: 'Implementação — ção' }, [0.1]).conteudo_texto === 'Implementação — ção');
}

// Task 4 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> listar artigos', liga('Start', 'listar artigos'));
check('listar artigos -> buscar conteudo', liga('listar artigos', 'buscar conteudo'));
check('buscar conteudo -> gerar embedding', liga('buscar conteudo', 'gerar embedding'));
check('gerar embedding -> upsert kb_artigos', liga('gerar embedding', 'upsert kb_artigos'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
