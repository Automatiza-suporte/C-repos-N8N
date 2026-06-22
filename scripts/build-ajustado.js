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

// Task 4 — nó separar audio (fan-out 1 item por áudio)
const separarAudio = {
  parameters: {
    jsCode:
`const resultado = [];

for (const item of items) {
  const dados = item.json;

  if (!dados.possui_audio || !dados.audios || dados.audios.length === 0) {
    resultado.push({
      json: {
        ticket_id: dados.ticket_id,
        assunto: dados.assunto,
        ticket_original: dados.ticket_original,
        possui_audio: false,
        audio_id: null,
        audio_url: null,
        audio_index: 0,
        total_audios: 0
      }
    });
    continue;
  }

  dados.audios.forEach((audio, index) => {
    resultado.push({
      json: {
        ticket_id: dados.ticket_id,
        assunto: dados.assunto,
        ticket_original: dados.ticket_original,
        possui_audio: true,
        audio_id: audio.audio_id,
        audio_url: audio.audio_url,
        action_id: audio.action_id,
        action_createdDate: audio.action_createdDate,
        audio_index: index + 1,
        total_audios: dados.audios.length
      }
    });
  });
}

return resultado;`
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [-16, 416],
  id: 'separar-audio-0001',
  name: 'separar audio'
};

// Task 4 — nó agrupar transcricoes (reagrupa por ticket; pareamento CORRETO)
const agruparTranscricoes = {
  parameters: {
    jsCode:
`const fontes = $('separar audio').all();
const entrada = $input.all();
const grupos = {};

for (let i = 0; i < entrada.length; i++) {
  const item = entrada[i];
  const j = item.json;

  let base = null;

  try {
    const matched = $('separar audio').itemMatching(i);
    if (matched && matched.json) base = matched.json;
  } catch (e) {}

  if (!base) {
    let srcIndex = i;
    const pi = item.pairedItem;
    if (typeof pi === 'number') srcIndex = pi;
    else if (Array.isArray(pi) && pi.length && pi[0] && typeof pi[0].item === 'number') srcIndex = pi[0].item;
    else if (pi && typeof pi.item === 'number') srcIndex = pi.item;

    if (fontes[srcIndex]) {
      base = fontes[srcIndex].json;
    } else {
      console.warn('agrupar transcricoes: pareamento posicional usado para o item ' + i + ' (sem vínculo de item do n8n)');
      base = ((fontes[i] || {}).json) || {};
    }
  }

  const ticketId = base.ticket_id;
  if (ticketId == null) continue;

  const transcricao =
    j.results?.channels?.[0]?.alternatives?.[0]?.paragraphs?.transcript ||
    j.results?.channels?.[0]?.alternatives?.[0]?.transcript ||
    '';

  if (!grupos[ticketId]) {
    grupos[ticketId] = {
      ticket_id: ticketId,
      assunto: base.assunto,
      ticket_original: base.ticket_original,
      transcricoes: []
    };
  }

  grupos[ticketId].transcricoes.push({
    audio_index: base.audio_index || 0,
    audio_id: base.audio_id || '',
    texto: transcricao
  });
}

return Object.values(grupos).map(g => ({
  json: {
    ticket_id: g.ticket_id,
    assunto: g.assunto,
    ticket_original: g.ticket_original,
    total_audios: g.transcricoes.length,
    transcricao_audio: g.transcricoes
      .sort((a, b) => a.audio_index - b.audio_index)
      .map(t => \`Áudio \${t.audio_index}:\\n\${t.texto && t.texto.trim() !== '' ? t.texto : '(transcrição indisponível)'}\`)
      .join('\\n\\n')
  }
}));`
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [704, 416],
  id: 'agrupar-transcricoes-0001',
  name: 'agrupar transcricoes'
};

wf.nodes.push(separarAudio, agruparTranscricoes);

// Task 6 — reconfigurar conexões (preservando as demais)
const conn = wf.connections;
conn['Buscar Detalhe Ticket'] = { main: [[{ node: 'localizar audio', type: 'main', index: 0 }]] };
conn['localizar audio']       = { main: [[{ node: 'If', type: 'main', index: 0 }]] };
conn['If'] = { main: [
  [{ node: 'separar audio', type: 'main', index: 0 }],   // true
  [{ node: 'Felipe Junior', type: 'main', index: 0 }]    // false
] };
conn['separar audio'] = { main: [[{ node: 'baixar audio', type: 'main', index: 0 }]] };
conn['baixar audio']  = { main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]] };
conn['HTTP Request']  = { main: [[{ node: 'agrupar transcricoes', type: 'main', index: 0 }]] };
conn['agrupar transcricoes'] = { main: [[{ node: 'Preparar dados para IA', type: 'main', index: 0 }]] };
conn['Preparar dados para IA'] = { main: [[{ node: 'Felipe Junior', type: 'main', index: 0 }]] };
// Felipe Junior -> insercao data base, buscar ticket -> Code in JavaScript,
// Code in JavaScript -> Buscar Detalhe Ticket, Start/ultimo id e OpenAI Chat Model
// permanecem como na fonte (não sobrescritos).

// Resiliência: um áudio que não baixa ou não transcreve NÃO pode derrubar o ticket inteiro.
// (Mantém os parameters de produção intactos; só ajusta o tratamento de erro de nível de nó.)
// - retryOnFail: reabsorve falhas transitórias de rede/servidor;
// - onError continueRegularOutput: o item problemático segue sem binário/transcrição,
//   e 'agrupar transcricoes' o converte em '(transcrição indisponível)'.
for (const nome of ['baixar audio', 'HTTP Request']) {
  const n = node(nome);
  n.onError = 'continueRegularOutput';
  n.retryOnFail = true;
  n.maxTries = 3;
  n.waitBetweenTries = 2000;
}

// Task 5 — Preparar dados para IA: pass-through por ticket (já vem combinado)
const prep = node('Preparar dados para IA');
delete prep.parameters.mode; // volta ao padrão runOnceForAllItems
prep.parameters.jsCode =
`return items.map(item => {
  const j = item.json;
  return {
    json: {
      ticket_id: j.ticket_id,
      assunto: j.assunto,
      ticket_original: j.ticket_original,
      transcricao_audio: j.transcricao_audio || ''
    }
  };
});`;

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
