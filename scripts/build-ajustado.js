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

// Task 2 — localizar audio: capturar TODOS os áudios de TODAS as actions
node('localizar audio').parameters.jsCode =
`const resultado = [];

for (const item of items) {
  const ticket = item.json;

  const audios = [];

  for (const action of ticket.actions || []) {
    const html = action.htmlDescription || action.description || '';

    const matches = [...html.matchAll(/records\\?id=([^"'<>\\s&]+)/gi)];

    for (const match of matches) {
      const audioId = match[1];

      audios.push({
        audio_id: audioId,
        audio_url: \`https://server7.ipcom.com.br:6016/records?id=\${audioId}\`,
        action_id: action.id,
        action_createdDate: action.createdDate || null
      });
    }
  }

  resultado.push({
    json: {
      ticket_id: ticket.id,
      assunto: ticket.subject,
      ticket_original: ticket,
      possui_audio: audios.length > 0,
      total_audios: audios.length,
      audios: audios
    }
  });
}

return resultado;`;

// Task 3 — If: condição booleana sobre possui_audio
node('If').parameters.conditions.conditions = [
  {
    id: 'cond-possui-audio-0001',
    leftValue: '={{ $json.possui_audio }}',
    rightValue: '',
    operator: { type: 'boolean', operation: 'true', singleValue: true }
  }
];

wf.name = 'Felipe Junior - Ajustado';
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', wf.nodes.length);
