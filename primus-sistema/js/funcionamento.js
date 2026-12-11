// ===== DIAS DE FUNCIONAMENTO =====
// Normal: a casa abre qua–dom (fecha seg e ter). CASA_FECHADA vale sempre.
// ABERTO_TODO_DIA: períodos em que abre de segunda a segunda.
// MESMA lista de functions/index.js (ABERTO_TODO_DIA) — mudar nos dois.
// Obs.: aqui não tem a lista de feriados; seg/ter feriado conta como fechado.

export const CASA_FECHADA = { '12-25': 'Natal', '01-01': 'Ano Novo' };
export const ABERTO_TODO_DIA = [
  { de: '2026-12-01', ate: '2026-12-31' },   // teste: dezembro/2026 aberto de segunda a segunda
];

const parse = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

export function casaAbre(dataIso) {
  if (CASA_FECHADA[dataIso.slice(5)]) return false;
  const dow = parse(dataIso).getDay();
  if (dow !== 1 && dow !== 2) return true;
  return ABERTO_TODO_DIA.some((p) => dataIso >= p.de && dataIso <= p.ate);
}

// Último dia aberto antes da data.
export function diaAbertoAnterior(dataIso) {
  const dt = parse(dataIso);
  for (let i = 0; i < 14; i++) {
    dt.setDate(dt.getDate() - 1);
    if (casaAbre(iso(dt))) return iso(dt);
  }
  return iso(dt);
}

// Dias abertos nos 7 dias seguintes à data.
export function diasAbertosProximos7(dataIso) {
  const dt = parse(dataIso);
  let n = 0;
  for (let i = 0; i < 7; i++) { dt.setDate(dt.getDate() + 1); if (casaAbre(iso(dt))) n++; }
  return n;
}
