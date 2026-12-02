// ===== VERIFICAÇÃO DO FINAL (antes de salvar) =====
// Lógica pura, sem Firebase e sem tela — usada pelo contagem.js e testável no Node.
//
// Ideia: o FINAL errado aparece como CONSUMO do dia fora do normal.
//   consumo do dia = INÍCIO + RECEBIDO − FINAL
// (estoque varia com o ciclo de compra; consumo varia bem menos)
//
// Duas regras por bebida:
//   1. Consumo NEGATIVO (sobrou mais do que tinha de manhã + o que chegou):
//      fisicamente impossível → sempre pede recontar. Não precisa de histórico.
//   2. Consumo longe do normal do MESMO dia da semana (últimos 8):
//      normal = mediana × movimento do dia
//      margem = o maior entre: 4 un · 2,5×√normal · 3× a variação do próprio produto
//      Com menos de 4 dias de histórico daquele produto → fica quieto.
//
// Mediana (e não média ± 2 desvios): com 6–8 amostras, um erro antigo de
// contagem infla o desvio e a faixa nunca alerta. A mediana ignora o dia ruim.
// Consumo interno NÃO entra na conta (nem hoje, nem no histórico): é registrado
// em horários variados (às vezes depois do final) e mexeria só de um lado.

export const CONFIG_VERIFICACAO_FIN = {
  semanas: 8,        // quantos dias iguais (mesmo dia da semana) olhar pra trás
  minAmostras: 4,    // menos que isso → não alerta pela regra do histórico
  margemMin: 4,      // margem mínima em unidades (produto de giro baixo)
  margemRaiz: 2.5,   // piso: 2,5 × √normal (variação natural de venda)
  margemMad: 3,      // ou 3 × a variação que o PRÓPRIO produto mostrou no histórico
  maxHistorico: 6    // no máx. N itens pela regra do histórico (os mais fora)
};

export function mediana(valores) {
  const v = [...valores].sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// Dia da semana de 'YYYY-MM-DD' no horário LOCAL (0 = domingo)
export function diaDaSemana(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/**
 * hoje:      { [slug]: { ini, rec, fin } }   (rec = recebimentos lançados + campo Recebido)
 * historico: [ { data, consumo: { [slug]: número } } ]  — já filtrado: mesmo dia
 *            da semana, mais novo primeiro (a função usa os `semanas` primeiros)
 * Retorna:   [ { slug, motivo: 'negativo'|'acima'|'abaixo', consumo, normal, margem, amostras } ]
 */
export function avaliarFinal(hoje, historico, cfg = CONFIG_VERIFICACAO_FIN) {
  const hist = (historico || []).slice(0, cfg.semanas);
  const negativos = [];
  const foraDoNormal = [];
  const candidatos = [];

  Object.entries(hoje || {}).forEach(([slug, h]) => {
    const ini = Number(h.ini) || 0, rec = Number(h.rec) || 0, fin = Number(h.fin) || 0;
    if (!ini && !rec && !fin) return;            // produto sem movimento nenhum
    const consumo = ini + rec - fin;

    if (consumo < 0) {
      negativos.push({ slug, motivo: 'negativo', consumo, normal: null, margem: null, amostras: 0 });
      return;
    }

    const amostras = hist
      .map(d => d.consumo && d.consumo[slug])
      .filter(v => typeof v === 'number' && Number.isFinite(v));
    if (amostras.length < cfg.minAmostras) return;

    const base = mediana(amostras);
    // MAD (desvio mediano) × 1,4826 ≈ desvio padrão, mas sem se deixar levar por 1 dia errado
    const espalhamento = 1.4826 * mediana(amostras.map(v => Math.abs(v - base)));
    candidatos.push({ slug, consumo, base, espalhamento, amostras: amostras.length });
  });

  // Movimento do dia: se hoje vendeu 30% menos em TUDO (chuva), o normal de cada
  // produto desce junto — senão o dia fraco inteiro vira alerta. Estimado pela
  // mediana de (consumo ÷ normal) dos produtos de giro bom; travado entre 0,5 e 1,5.
  const razoes = candidatos.filter(c => c.base >= 5).map(c => c.consumo / c.base);
  const movimento = razoes.length >= 5 ? Math.min(1.5, Math.max(0.5, mediana(razoes))) : 1;

  candidatos.forEach(c => {
    const normal = c.base * movimento;
    const margem = Math.ceil(Math.max(cfg.margemMin, cfg.margemRaiz * Math.sqrt(normal),
      cfg.margemMad * c.espalhamento * movimento));
    const desvio = c.consumo - normal;
    if (Math.abs(desvio) > margem) {
      foraDoNormal.push({
        slug: c.slug, motivo: desvio > 0 ? 'acima' : 'abaixo',
        consumo: c.consumo, normal: Math.round(normal * 10) / 10, margem, amostras: c.amostras,
        _peso: (Math.abs(desvio) - margem) / margem
      });
    }
  });

  // Dia atípico (feriado, chuva forte) pode tirar muita coisa do normal:
  // recontar 15 itens cansado não ajuda. Fica com os mais fora do normal.
  foraDoNormal.sort((a, b) => b._peso - a._peso);
  const escolhidos = foraDoNormal.slice(0, cfg.maxHistorico).map(({ _peso, ...r }) => r);
  return [...negativos, ...escolhidos];
}
