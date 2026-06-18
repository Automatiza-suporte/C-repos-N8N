const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao.json');
const OUT = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao-ajustado.json');

const wf = JSON.parse(fs.readFileSync(SRC, 'utf8'));

function node(name) {
  const n = wf.nodes.find(x => x.name === name);
  if (!n) throw new Error('nó não encontrado: ' + name);
  return n;
}

// === As transformações serão adicionadas aqui nas próximas tarefas ===

wf.name = 'Felipe Junior - Ajustado';
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', wf.nodes.length);
