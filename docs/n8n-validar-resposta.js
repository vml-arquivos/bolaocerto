// Nó Code do n8n. Executar uma vez para todos os itens.
const request = $('Webhook').first().json.body;
const result = $input.first().json.output;
const parsed = typeof result === 'string' ? JSON.parse(result) : result;
const steps = parsed?.passos;
if (!Array.isArray(request?.opcoes) || !Array.isArray(steps) ||
    steps.length < 1 || steps.length > 3 ||
    steps.some(k => typeof k !== 'string' || !request.opcoes.includes(k))) {
  throw new Error('Resposta fora das opções');
}
return [{ json: { passos: [...new Set(steps)] } }];
