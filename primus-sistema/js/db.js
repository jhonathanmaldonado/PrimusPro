// ===== DB ÔÇö PRIMUS =====
// Fun├º├Áes de alto n├¡vel para salvar/buscar contagens, vendas, etc.

import {
  db,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, serverTimestamp, Timestamp, documentId
} from './firebase-config.js';

// ===== NOMES DAS COLE├ç├òES =====
// Todas prefixadas com 'primus_' para n├úo conflitar com outros sistemas.
const COL_CONTAGENS = 'primus_contagens';
const COL_VENDAS    = 'primus_vendas';
const COL_COMPRAS   = 'primus_compras';
const COL_PRODUTOS  = 'primus_produtos';
const COL_CONSUMO   = 'primus_consumo_interno';

// ===== CONTAGENS =====

/**
 * Salva uma contagem no Firestore.
 * @param {object} contagem - { tipo: 'ini'|'fin'|'sorv', data: 'YYYY-MM-DD', autor: {id,nome,perfil}, itens: {...} }
 */
export async function salvarContagem(contagem) {
  const novo = {
    tipo: contagem.tipo,
    data: contagem.data,
    autorId: contagem.autor.id,
    autorNome: contagem.autor.nome,
    autorPerfil: contagem.autor.perfil,
    itens: contagem.itens,
    criadoEm: serverTimestamp()
  };
  // Folha de sorvete lançada em partes: marca quando/quem lançou cada parte
  (contagem.partesSorv || []).forEach(p => marcarParteSorvete(novo, p, contagem.autor.nome));
  const ref = await addDoc(collection(db, COL_CONTAGENS), novo);
  return ref.id;
}

// ===== FOLHA DE SORVETE EM DUAS PARTES =====
// A folha 'sorv' continua sendo UM documento por dia, com as chaves "<slug>__ini"
// (início) e "<slug>__fin" (final) — a auditoria, as correções e o Telegram leem
// assim. O que muda é que o INÍCIO pode ser lançado de manhã e o FINAL à noite:
// cada parte grava só as suas chaves e não mexe na outra.
// inicioEm/finalEm dizem quando cada parte entrou (finalEm = folha completa).
const SUFIXO_PARTE_SORV = { ini: '__ini', fin: '__fin' };

function marcarParteSorvete(obj, parte, por) {
  if (parte === 'ini') { obj.inicioEm = serverTimestamp(); obj.inicioPor = por || ''; }
  if (parte === 'fin') { obj.finalEm = serverTimestamp(); obj.finalPor = por || ''; }
}

/**
 * Grava uma ou mais PARTES ('ini' / 'fin') numa folha de sorvete que já existe.
 * Troca só as chaves daquela parte (lê o doc na hora, pra não perder uma
 * correção feita no meio do dia na outra parte). Não marca os itens como
 * "editados": é o lançamento normal da parte, não uma correção.
 */
export async function gravarPartesSorvete(id, itensNovos, partes, por = '') {
  const ref = doc(db, COL_CONTAGENS, id);
  const snap = await getDoc(ref);
  const atuais = snap.exists() ? (snap.data().itens || {}) : {};
  const sufixos = partes.map(p => SUFIXO_PARTE_SORV[p]);
  const itens = {};
  Object.entries(atuais).forEach(([k, v]) => { if (!sufixos.some(s => k.endsWith(s))) itens[k] = v; });
  Object.entries(itensNovos || {}).forEach(([k, v]) => { if (sufixos.some(s => k.endsWith(s))) itens[k] = v; });
  // "vendeu" anotado no final = início + abast − final: refaz com o início atual
  // (o início pode ter sido relançado depois do final)
  Object.keys(itens).forEach(k => {
    if (!k.endsWith('__fin') || !itens[k] || typeof itens[k] !== 'object') return;
    const f = itens[k];
    if (!f.abast && !f.final) return;
    const ini = Number((itens[k.replace(/__fin$/, '__ini')] || {}).qtd) || 0;
    itens[k] = { ...f, vendeu: ini + (Number(f.abast) || 0) - (Number(f.final) || 0) };
  });
  const upd = { itens };
  partes.forEach(p => marcarParteSorvete(upd, p, por));
  await updateDoc(ref, upd);
}

/** A folha de sorvete já tem a parte ('ini' / 'fin') lançada? */
export function folhaSorvTemParte(c, parte) {
  if (!c) return false;
  if (parte === 'ini' && c.inicioEm) return true;
  if (parte === 'fin' && c.finalEm) return true;
  const suf = SUFIXO_PARTE_SORV[parte];
  return Object.keys(c.itens || {}).some(k => k.endsWith(suf));
}

/**
 * Atualiza os itens de uma contagem existente (edição de um dia pelo funcionário
 * ou gestor). Diferente de salvarContagem, NÃO cria doc novo — sobrescreve o
 * mesmo, evitando contagens duplicadas pro mesmo dia. Registra editadoEm/editadoPor.
 */
/**
 * Marca com _editado:{por,em} cada item de `novos` cujo valor numérico difere
 * de `originais`. Itens não alterados agora preservam a marca anterior (se houver).
 * Usado tanto na edição pelo funcionário quanto na correção pelo gestor, pra a
 * sinalização de "item alterado" ser idêntica nos dois caminhos.
 */
function marcarItensEditados(novos, originais = {}, por = 'edição') {
  const CAMPOS = ['est', 'frPrinc', 'frAux', 'fr', 'rec', 'qtd', 'abast', 'final'];
  const agora = new Date().toISOString();
  Object.keys(novos || {}).forEach(k => {
    const nv = novos[k];
    if (!nv || typeof nv !== 'object') return;
    const ov = originais[k] || {};
    const mudou = CAMPOS.some(c => (Number(nv[c]) || 0) !== (Number(ov[c]) || 0));
    if (mudou) {
      nv._editado = { por, em: agora };
    } else if (ov._editado) {
      nv._editado = ov._editado; // preserva marca de edição anterior
    }
  });
  return novos;
}

export async function atualizarContagem(id, itens, meta = {}) {
  const ref = doc(db, COL_CONTAGENS, id);
  // Lê os itens atuais pra comparar e marcar só o que mudou de valor.
  let originais = {};
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) originais = snap.data().itens || {};
  } catch (_) { /* tolerante: sem original, só não marca de→para */ }
  marcarItensEditados(itens, originais, meta.editadoPor || 'edição');
  await updateDoc(ref, {
    itens,
    editadoEm: serverTimestamp(),
    ...meta
  });
}

/**
 * Lista contagens com filtros opcionais.
 * NOTA: busca todos os documentos e filtra/ordena em JS para evitar
 * necessidade de ├¡ndices compostos. Em volume normal (at├® ~5000 contagens),
 * isso ├® perfeitamente aceit├ível.
 */
export async function listarContagens({ tipo, dataInicio, dataFim, limite = 500 } = {}) {
  const snap = await getDocs(collection(db, COL_CONTAGENS));
  const arr = [];
  snap.forEach(d => arr.push({ id: d.id, ...d.data() }));
  // Ordena por data (desc) e depois por criadoEm (desc)
  arr.sort((a, b) => {
    if (a.data !== b.data) return b.data.localeCompare(a.data);
    // Se mesma data, o mais recente (criadoEm) primeiro
    const aMs = a.criadoEm?.toMillis?.() || 0;
    const bMs = b.criadoEm?.toMillis?.() || 0;
    return bMs - aMs;
  });
  // Aplica filtros em JS
  let filtrado = arr;
  if (tipo)       filtrado = filtrado.filter(c => c.tipo === tipo);
  if (dataInicio) filtrado = filtrado.filter(c => c.data >= dataInicio);
  if (dataFim)    filtrado = filtrado.filter(c => c.data <= dataFim);
  return filtrado.slice(0, limite);
}

/**
 * Busca a contagem mais recente de um tipo e data (pra usar de "├║ltima contagem").
 */
export async function ultimaContagem({ tipo, data }) {
  // Busca todas e filtra em JS para evitar precisar de ├¡ndice composto
  const snap = await getDocs(collection(db, COL_CONTAGENS));
  const arr = [];
  snap.forEach(d => {
    const dt = d.data();
    if (dt.tipo === tipo && dt.data === data) {
      arr.push({ id: d.id, ...dt });
    }
  });
  if (!arr.length) return null;
  arr.sort((a, b) => (b.criadoEm?.toMillis?.() || 0) - (a.criadoEm?.toMillis?.() || 0));
  return arr[0];
}

export async function excluirContagem(id) {
  await deleteDoc(doc(db, COL_CONTAGENS, id));
}

/**
 * Corrige um item espec├¡fico de uma contagem existente.
 * Como a regra do Firestore n├úo permite update em contagens (imutabilidade),
 * a estrat├®gia ├®: deletar a antiga e criar uma nova com o item corrigido.
 * Registra tamb├®m quem corrigiu pra auditoria.
 *
 * @param {string} idContagem - ID da contagem original
 * @param {object} novosItens - Novos valores de itens (substitui os antigos)
 * @param {object} correcao - { responsavel, motivo, itemSlug, valorAntigo, valorNovo }
 * @returns {string} Novo ID da contagem corrigida
 */
export async function corrigirItemContagem(idContagem, novosItens, correcao) {
  const contagemOriginal = await getDoc(doc(db, COL_CONTAGENS, idContagem));
  if (!contagemOriginal.exists()) {
    throw new Error('Contagem original n├úo encontrada');
  }
  const dados = contagemOriginal.data();

  // Marca os itens efetivamente alterados (pra sinalização unificada com a edição).
  marcarItensEditados(novosItens, dados.itens || {}, (correcao && correcao.responsavel) || 'Gestor');

  // Cria nova contagem com os itens corrigidos.
  // MARCADA como correção: preserva quem fez a contagem original (autorNome),
  // registra quem corrigiu (corrigidoPor) e sinaliza origem='correcao' pra que
  // a Cloud Function de push NÃO dispare notificação (não é contagem nova).
  const novaRef = await addDoc(collection(db, COL_CONTAGENS), {
    tipo: dados.tipo,
    data: dados.data,
    autorId: dados.autorId,
    autorNome: dados.autorNome,
    autorPerfil: dados.autorPerfil,
    itens: novosItens,
    origem: 'correcao',
    corrigidoPor: (correcao && correcao.responsavel) || 'Gestor',
    corrigidoEm: serverTimestamp(),
    motivoCorrecao: (correcao && correcao.motivo) || '',
    correcaoItem: (correcao && correcao.itemSlug) || null,
    correcaoValorAntigo: (correcao && correcao.valorAntigo != null) ? correcao.valorAntigo : null,
    correcaoValorNovo: (correcao && correcao.valorNovo != null) ? correcao.valorNovo : null,
    criadoEm: serverTimestamp()
  });

  // Deleta a contagem original
  await deleteDoc(doc(db, COL_CONTAGENS, idContagem));

  return novaRef.id;
}

// ===== VENDAS (parseadas do TXT do PDV) =====

/**
 * Salva vendas de um dia. Sobrescreve se j├í existir.
 * @param {string} dia - 'YYYY-MM-DD'
 * @param {object} dados - { totais, vendedores, grupos, subgrupos, produtos, horas, operadores }
 */
export async function salvarVendas(dia, dados) {
  // dia = 'YYYY-MM-DD', dados = { totais, vendedores, grupos, subgrupos, produtos, horas, operadores }
  await setDoc(doc(db, COL_VENDAS, dia), {
    ...dados,
    atualizadoEm: serverTimestamp()
  });
}

export async function buscarVendasDia(dia) {
  const snap = await getDoc(doc(db, COL_VENDAS, dia));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * Salva o detalhamento Vendedor ├ù Produto num dia que j├í tem vendas importadas.
 * Mescla com o documento existente (preserva todos os outros campos).
 * @param {string} dia - 'YYYY-MM-DD'
 * @param {array} detalhado - array de { nome, totalQtd, total, produtos }
 */
export async function salvarDetalhadoVxP(dia, detalhado) {
  const existente = await buscarVendasDia(dia);
  if (!existente) {
    throw new Error(`N├úo h├í vendas importadas pro dia ${dia}. Suba primeiro o relat├│rio geral.`);
  }
  // Remove o campo "id" que vem da leitura antes de gravar
  const { id, ...dados } = existente;
  await setDoc(doc(db, COL_VENDAS, dia), {
    ...dados,
    vendedoresDetalhado: detalhado,
    detalhadoAtualizadoEm: serverTimestamp()
  });
}

/**
 * Lista vendas ordenadas por data (mais recente primeiro).
 * Pode filtrar por per├¡odo.
 * NOTA: busca todos os documentos e filtra/ordena em JS para evitar
 * necessidade de ├¡ndices compostos no Firestore. Como cada doc ├® um dia,
 * em 1 ano s├úo no m├íximo ~365 docs ÔÇö perfeitamente aceit├ível.
 */
export async function listarVendas({ dataInicio, dataFim, limite = 365 } = {}) {
  const snap = await getDocs(collection(db, COL_VENDAS));
  const arr = [];
  snap.forEach(d => arr.push({ id: d.id, ...d.data() }));
  // Ordena por ID (que ├® a data YYYY-MM-DD), mais recente primeiro
  arr.sort((a, b) => b.id.localeCompare(a.id));
  // Filtra per├¡odo se especificado
  let filtrado = arr;
  if (dataInicio) filtrado = filtrado.filter(v => v.id >= dataInicio);
  if (dataFim)    filtrado = filtrado.filter(v => v.id <= dataFim);
  // Aplica limite
  return filtrado.slice(0, limite);
}

/**
 * Lista apenas os IDs (datas) de vendas j├í importadas - ├║til pra detectar duplicatas.
 */
/**
 * Dias COM VENDA estritamente entre duas datas (YYYY-MM-DD, sem incluir as pontas).
 * Dia com venda = a casa abriu. Usado pra saber se entre o último FINAL contado e
 * um INÍCIO houve dia de funcionamento sem contagem (folga de quem conta): aí a
 * virada D-1 não compara, porque as vendas desses dias aparecem como "faltou".
 * Mesma regra de functions/index.js (diasComVendaEntre).
 */
export async function diasComVendaEntre(depoisDe, antesDe) {
  if (!depoisDe || !antesDe || depoisDe >= antesDe) return [];
  const snap = await getDocs(query(collection(db, COL_VENDAS),
    where(documentId(), '>', depoisDe), where(documentId(), '<', antesDe)));
  const dias = [];
  snap.forEach(d => { if (/^\d{4}-\d{2}-\d{2}$/.test(d.id)) dias.push(d.id); });
  return dias.sort();
}

export async function listarDatasVendas() {
  const snap = await getDocs(collection(db, COL_VENDAS));
  const arr = [];
  snap.forEach(d => arr.push(d.id));
  arr.sort((a, b) => b.localeCompare(a));
  return arr;
}

// ===== LISTA DE COMPRAS =====

export async function salvarListaCompras(id, dados) {
  await setDoc(doc(db, COL_COMPRAS, id), {
    ...dados,
    atualizadoEm: serverTimestamp()
  });
}

export async function buscarListaCompras(id) {
  const snap = await getDoc(doc(db, COL_COMPRAS, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// ===== FORNECEDORES =====
// Armazenados em primus_compras com ID fixo 'fornecedores' (um ├║nico documento)
// contendo um array de { id, nome, telefone?, produtos: [slug1, slug2...] }

const DOC_FORNECEDORES = 'fornecedores';

/** Busca a lista de fornecedores cadastrados. */
export async function listarFornecedores() {
  const snap = await getDoc(doc(db, COL_COMPRAS, DOC_FORNECEDORES));
  if (!snap.exists()) return [];
  return snap.data().lista || [];
}

/** Salva a lista completa de fornecedores (sobrescreve). */
export async function salvarFornecedores(lista) {
  await setDoc(doc(db, COL_COMPRAS, DOC_FORNECEDORES), {
    lista,
    atualizadoEm: serverTimestamp()
  });
}

// ===== HIST├ôRICO DE PRE├çOS =====
// Armazenado em primus_compras com ID fixo 'precos' (um ├║nico documento)
// Estrutura: { precos: { slug1: { valor, data, fornecedor }, slug2: {...} } }
// Guardamos apenas o ├ÜLTIMO pre├ºo de cada produto (mais recente sobrescreve).

const DOC_PRECOS = 'precos';

/** Busca o ├║ltimo pre├ºo pago de cada produto. Retorna objeto { slug: { valor, data, fornecedor } } */
export async function buscarUltimosPrecos() {
  const snap = await getDoc(doc(db, COL_COMPRAS, DOC_PRECOS));
  if (!snap.exists()) return {};
  return snap.data().precos || {};
}

/**
 * Salva os pre├ºos pagos numa compra + registra como recebimento.
 * Sobrescreve o ├║ltimo pre├ºo de cada item e adiciona um recebimento no hist├│rico.
 * @param {array} itens - [{ slug, nome, qtd, precoUnit }]
 * @param {string} fornecedor - nome do fornecedor (opcional, usado como metadado)
 */
export async function salvarPrecosCompra(itens, fornecedor = '') {
  const ref = doc(db, COL_COMPRAS, DOC_PRECOS);
  const atual = await getDoc(ref);
  const precos = atual.exists() ? (atual.data().precos || {}) : {};

  const hoje = new Date().toISOString().slice(0, 10);
  let gravados = 0;
  const itensValidos = [];

  itens.forEach(i => {
    if (!i.precoUnit || i.precoUnit <= 0) return;
    precos[i.slug] = {
      valor: i.precoUnit,
      data: hoje,
      fornecedor: fornecedor || ''
    };
    gravados++;
    itensValidos.push(i);
  });

  if (gravados === 0) return 0;

  // Salva os pre├ºos
  await setDoc(ref, {
    precos,
    atualizadoEm: serverTimestamp()
  });

  // Registra tamb├®m como recebimento (pra Auditoria usar depois)
  await registrarRecebimento({
    data: hoje,
    fornecedor,
    itens: itensValidos.map(i => ({
      slug: i.slug,
      nome: i.nome,
      qtd: i.qtd,
      precoUnit: i.precoUnit,
      total: i.qtd * i.precoUnit
    }))
  });

  return gravados;
}

// ===== RECEBIMENTOS =====
// Cada recebimento ├® um documento em primus_compras com ID "receb_YYYY-MM-DD_timestamp"
// Estrutura: { tipo: 'recebimento', data, fornecedor, itens: [...], criadoEm }

/**
 * Registra um recebimento (entrada de mercadoria) manualmente.
 * @param {object} dados - { data: 'YYYY-MM-DD', fornecedor, itens: [{slug, nome, qtd, precoUnit?, total?}] }
 */
export async function registrarRecebimento(dados) {
  const ts = Date.now();
  const id = `receb_${dados.data}_${ts}`;
  await setDoc(doc(db, COL_COMPRAS, id), {
    tipo: 'recebimento',
    data: dados.data,
    fornecedor: dados.fornecedor || '',
    itens: dados.itens || [],
    criadoEm: serverTimestamp()
  });
  return id;
}

/**
 * Lista recebimentos entre duas datas (inclusive).
 */
export async function listarRecebimentos(dataInicio, dataFim) {
  const snap = await getDocs(collection(db, COL_COMPRAS));
  const resultado = [];
  snap.forEach(d => {
    const v = d.data();
    if (v.tipo !== 'recebimento') return;
    if (v.data < dataInicio || v.data > dataFim) return;
    resultado.push({ id: d.id, ...v });
  });
  // Ordena por data asc
  resultado.sort((a, b) => a.data.localeCompare(b.data));
  return resultado;
}

/**
 * Exclui um recebimento pelo ID (pra corrigir erro ou remover duplicata).
 */
export async function excluirRecebimento(id) {
  await deleteDoc(doc(db, COL_COMPRAS, id));
}

/**
 * Atualiza os itens de um recebimento existente. Usado para remover um
 * produto lançado por engano preservando os demais itens do mesmo documento
 * (edição de REC pela Auditoria quando a entrega tem vários produtos).
 */
export async function atualizarRecebimento(id, itens) {
  await updateDoc(doc(db, COL_COMPRAS, id), { itens });
}

// ===== OVERRIDES DE PRODUTOS =====
// O cat├ílogo base fica em produtos.js (versionado no Git).
// Os "overrides" ficam aqui no Firestore num ├║nico documento, e permitem ao
// gestor: editar campos de produtos existentes, ocultar produtos do cat├ílogo,
// marcar como "saindo", adicionar produtos novos e criar grupos novos ÔÇö
// tudo SEM precisar mexer no c├│digo.
//
// Estrutura do documento `primus_produtos/overrides`:
// {
//   editados:    { "<slug>": { porCaixa?, fornecedor?, grupo?, ... } },
//   ocultos:     [ "<slug>", ... ],     // somem completamente da contagem
//   saindo:      [ "<slug>", ... ],     // ficam vis├¡veis mas marcados como "saindo"
//   novos:       [ { nome, grupo, fornecedor?, unidCompra?, porCaixa?, ks? }, ... ],
//   gruposNovos: [ "­ƒÑâ Destilados", ... ]
// }
//
// O merge final (cat├ílogo base + overrides) ├® feito por produtos-store.js.

const DOC_OVERRIDES = 'overrides';

/** L├¬ o documento de overrides. Retorna estrutura vazia se n├úo existir. */
export async function lerProdutosOverrides() {
  const snap = await getDoc(doc(db, COL_PRODUTOS, DOC_OVERRIDES));
  if (!snap.exists()) {
    return {
      editados: {},
      ocultos: [],
      saindo: [],
      novos: [],
      gruposNovos: []
    };
  }
  const dados = snap.data();
  // Garante todos os campos (prote├º├úo contra docs antigos sem algum campo)
  return {
    editados:    dados.editados    || {},
    ocultos:     dados.ocultos     || [],
    saindo:      dados.saindo      || [],
    novos:       dados.novos       || [],
    gruposNovos: dados.gruposNovos || []
  };
}

/**
 * Sobrescreve o documento de overrides inteiro. O `produtos-store.js`
 * faz a leitura, modifica em mem├│ria, e chama esta fun├º├úo pra persistir.
 */
export async function salvarProdutosOverrides(overrides) {
  await setDoc(doc(db, COL_PRODUTOS, DOC_OVERRIDES), {
    editados:    overrides.editados    || {},
    ocultos:     overrides.ocultos     || [],
    saindo:      overrides.saindo      || [],
    novos:       overrides.novos       || [],
    gruposNovos: overrides.gruposNovos || [],
    atualizadoEm: serverTimestamp()
  });
}

// ===== AUDITORIAS FECHADAS =====
// Cada auditoria fechada vira um documento em primus_auditorias
// ID fixo = `${modo}_${dataInicio}_${dataFim}` pra permitir "regravar" a mesma auditoria
// (se o gestor fechou e depois quer atualizar, sobrescreve)

const COL_AUDITORIAS = 'primus_auditorias';

/**
 * Salva (ou sobrescreve) uma auditoria fechada.
 * @param {object} dados - {
 *   modo: 'operacional'|'virada',
 *   dataInicio, dataFim,
 *   resultado: [...],  // array do resultadoAuditoria
 *   contexto: {...},   // dados brutos (contagens, totais)
 *   observacoes: string,
 *   responsavel: string,
 *   fechadoPor: {id, nome}
 * }
 */
export async function salvarAuditoriaFechada(dados) {
  const id = `${dados.modo}_${dados.dataInicio}_${dados.dataFim}`;
  await setDoc(doc(db, COL_AUDITORIAS, id), {
    ...dados,
    fechadoEm: serverTimestamp()
  });
  return id;
}

/** Busca uma auditoria fechada espec├¡fica. Retorna null se n├úo existir. */
export async function buscarAuditoriaFechada(modo, dataInicio, dataFim) {
  const id = `${modo}_${dataInicio}_${dataFim}`;
  const snap = await getDoc(doc(db, COL_AUDITORIAS, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * Lista todas as auditorias fechadas (opcional: filtra por modo e/ou per├¡odo).
 * Retorna ordenadas por data desc.
 */
export async function listarAuditoriasFechadas({ modo = null, dataInicio = null, dataFim = null } = {}) {
  const snap = await getDocs(collection(db, COL_AUDITORIAS));
  const resultado = [];
  snap.forEach(d => {
    const v = d.data();
    if (modo && v.modo !== modo) return;
    if (dataInicio && v.dataFim < dataInicio) return;
    if (dataFim && v.dataInicio > dataFim) return;
    resultado.push({ id: d.id, ...v });
  });
  // Ordena por dataFim desc (mais recentes primeiro)
  resultado.sort((a, b) => (b.dataFim || '').localeCompare(a.dataFim || ''));
  return resultado;
}

/** Remove uma auditoria fechada (caso queira "reabrir"). */
export async function excluirAuditoriaFechada(id) {
  await deleteDoc(doc(db, COL_AUDITORIAS, id));
}

// ===== UTIL =====

/** Converte YYYY-MM-DD para objeto Date (local, n├úo UTC) */
export function parseData(yyyymmdd) {
  const [y, m, d] = yyyymmdd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Converte Date para YYYY-MM-DD (local) */
export function formatarData(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Data de hoje (local) como YYYY-MM-DD */
export function hoje() {
  return formatarData(new Date());
}

// ============================================================================
// CONSUMO INTERNO (retiradas de estoque fora do PDV ÔÇö ex: gestor pega do freezer
// depois da contagem final). Um documento por DIA (ID = YYYY-MM-DD).
// Afeta a auditoria de virada/D-1: abate do FIN daquele dia ao comparar com o
// INI do dia seguinte. N├âO altera o operacional do pr├│prio dia.
// ============================================================================

/** Lan├ºa consumo interno de um produto num dia (soma ao que j├í houver). */
export async function salvarConsumoInterno(data, produtoSlug, produtoNome, qtd, por = '') {
  const ref = doc(db, COL_CONSUMO, data);
  const snap = await getDoc(ref);
  const atual = snap.exists() ? snap.data() : { data, itens: {}, registros: [] };
  atual.itens = atual.itens || {};
  atual.registros = atual.registros || [];
  atual.itens[produtoSlug] = (atual.itens[produtoSlug] || 0) + Number(qtd || 0);
  atual.registros.push({
    slug: produtoSlug,
    nome: produtoNome,
    qtd: Number(qtd || 0),
    por: por || '',
    em: new Date().toISOString()
  });
  atual.atualizadoEm = new Date().toISOString();
  await setDoc(ref, atual, { merge: false });
  return atual;
}

/** Consumo interno de um dia: { itens: { slug: qtd }, registros: [...] } */
export async function listarConsumoInternoDia(data) {
  if (!data) return { itens: {}, registros: [] };
  const snap = await getDoc(doc(db, COL_CONSUMO, data));
  if (!snap.exists()) return { itens: {}, registros: [] };
  const d = snap.data();
  return { itens: d.itens || {}, registros: d.registros || [] };
}
