// ============================================================================
// APP.JS — Orquestrador principal
// Fase 1 Precificação: aba Cardápio + CRUD de insumos + vínculo item->insumo
// ============================================================================

import './firebase-init.js';

import {
  login,
  logout,
  observarAuth,
  workspaceTemDono,
  criarWorkspaceEDono,
  criarMembro
} from './auth.js';

import {
  setUserContext,
  observarCategorias,
  observarItens,
  observarInsumos,
  observarListaEmCriacao,
  observarListaAtual,
  observarHistorico,
  observarFornecedores,
  observarUsuarios,
  observarFichas,
  criarCategoria,
  atualizarCategoria,
  deletarCategoria,
  criarItem,
  atualizarItem,
  deletarItem,
  criarInsumo,
  atualizarInsumo,
  deletarInsumo,
  criarFornecedor,
  atualizarFornecedor,
  deletarFornecedor,
  criarFicha,
  atualizarFicha,
  deletarFicha,
  deletarUsuario,
  setItemListaEmCriacao,
  limparListaEmCriacao,
  salvarListaParaAtual,
  atualizarPrecoListaAtual,
  atualizarCompradoListaAtual,
  atualizarRotuloListaAtual,
  atualizarQtdListaAtual,
  removerItemListaAtual,
  cancelarListaAtual,
  observarConsumoLimpeza,
  registrarSaidaLimpeza,
  deletarSaidaLimpeza,
  setItemControleLimpeza,
  setItemConsumoLimpeza,
  observarSolicitantesLimpeza,
  criarSolicitanteLimpeza,
  deletarSolicitanteLimpeza,
  adicionarItemListaAtual,
  finalizarCompra,
  deletarHistorico,
  seedCatalogoSeVazio,
  calcularMediaPrecos,
  getConfigMediaN,
  setConfigMediaN,
  getConfigPrecificacao,
  setConfigPrecificacao,
  calcularCustoIngrediente,
  calcularCustoReceita,
  calcularCustoPorPorcao,
  calcularNumeroPorcoes,
  calcularCMV,
  calcularPrecoSugerido,
  obterCMVAlvoEfetivo,
  calcularCustoPorUnidadeFicha,
  verificarDependenciaCircular,
  observarVendas,
  observarVendasDias,
  parseRelatorioGestorFood,
  salvarVendasImportadas,
  deletarVendasDoDia,
  formatarDataBR,
  vincularVendaAFicha,
  getPessoasPorProduto,
  ressincronizarVinculos,
  desvincularVenda,
  marcarProdutoIgnorado,
  autoVincularPorNomeNoPDV,
  agregarVendasPorProduto,
  calcularConsumoInsumos,
  calcularFatorAjustePorDiaSemana,
  adicionarItensListaEmCriacaoEmLote
} from './db.js';

// ============================================================================
// ESTADO LOCAL
// ============================================================================

let categorias = [];
let itens = [];
let insumos = [];
let fichas = [];
let fornecedores = [];
let usuarios = [];
let vendas = [];
let vendasDias = [];
let listaEmCriacaoMap = {};
let listaAtualMap = {};
let rotuloAbertoItemId = null;   // v20: linha da Lista Atual com o painel 🏷️ aberto
let historico = [];

let userCtx = null;
let collapsedCriar = {};
let collapsedAtual = {};
let searchCriar = '';
let searchAtual = '';
let searchFornecedores = '';
let searchAddAtual = '';
let searchInsumos = '';
let searchFichas = '';
let searchVendas = '';
let filtroFichas = 'todas';  // todas | pratos | pp
let currentTab = 'criar';
let currentSubTabCardapio = 'insumos';
let currentSubTabVendas = 'dados';  // dados | calendario | vinculos (importar oculto)
let mediaN = 5;

// Vendas - estado
let vendasPreviewParseado = null;  // resultado do parser aguardando confirmação
let calendarioAno = new Date().getFullYear();
let calendarioMes = new Date().getMonth();  // 0-indexed
let diaSelecionadoCalendario = null;
let searchVinculos = '';
let filtroVinculos = 'todos';  // todos | pendentes | vinculados | ignorados

// CMV Real (Fase 3C)
let cmvPeriodoTipo = 'mes-atual';      // mes-atual | mes-especifico | todos
let cmvMesEspecifico = null;            // 'YYYY-MM' quando tipo === 'mes-especifico'
let cmvSemanaEspecifica = null;         // v16: 'YYYY-MM-DD' (segunda) quando tipo === 'semana-especifica'
let cmvOrdenacao = 'receita';           // receita | cmv

// Análises (Fase 3D)
let analisesPeriodoTipo = 'mes-atual';
let analisesMesEspecifico = null;

// Sugestão de compras (Fase 3E)
let comprasBaseTipo = 'mes-atual';   // mes-atual | mes-especifico | todos
let comprasBaseMes = null;            // 'YYYY-MM' quando tipo === 'mes-especifico'
let comprasHorizonte = 7;             // dias (3 | 7 | 14 | 30)
let comprasMargem = 10;               // % (margem de segurança)
let comprasSelecionados = {};         // { insumoId: true } - quais insumos estão marcados
let comprasRastreioAberto = null;     // v17: insumoId com o painel "🔍 de onde vem" aberto

// Limpeza - Painel (Fase 1: leitura pura, sem coleção nova)
let limpezaCategoriaId = null;          // categoria do catálogo tratada como "limpeza"
let limpezaPeriodoTipo = 'mes-atual';   // mes-atual | mes-especifico | todos
let limpezaMesEspecifico = null;        // 'YYYY-MM'
let limpezaAlvoPct = 1.5;               // % do faturamento considerado saudável

// Limpeza - Saídas (Fase 2)
let consumoLimpeza = [];
let limpezaSolicitantes = [];
let currentSubTabLimpeza = 'painel';    // painel | saidas
let saidasMes = 'todos';                // 'todos' | 'YYYY-MM'
let saidasPessoa = 'todos';             // 'todos' | nome
let searchLimpezaCatalogo = '';
let comprasResultadoAtual = null;     // último resultado calculado, pra usar no btn criar lista

// Categoria modal
let catEditandoId = null;
let catCorSelecionada = '#7A1F38';

// Insumo modal
let insumoEditandoId = null;

// Ficha modal (Sub-fase 2A)
let fichaEditandoId = null;
let fichaEmEdicao = null;  // ficha sendo editada/criada (em memória, antes de salvar)

// Config precificação
let configPrecificacao = { metodo: 'cmv_alvo', cmvAlvo: 0.30, markupFator: 3.0, margemAlvo: 0.70 };

let unsubsRefs = [];

// ============================================================================
// HELPERS
// ============================================================================

const $ = (id) => document.getElementById(id);

function fmtMoeda(v) {
  const n = parseFloat(v) || 0;
  return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, tipo = '') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show ' + tipo;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ============================================================================
// CONVERSAO DE UNIDADES (display g/ml <-> base kg/L)
// ============================================================================
// A base persistida no Firestore e SEMPRE kg / L / und / porcoes.
// O "display" e so a preferencia de digitacao/exibicao (g, ml, kg, L, un, porcoes).

// Fator multiplicador: valorBase = valorDisplay * fator
function fatorUnidadeBase(unidadeDisplay) {
  return (unidadeDisplay === 'g' || unidadeDisplay === 'ml') ? 0.001 : 1;
}

// Unidade display padrao pra cada unidade base
function unidadeDisplayPadrao(unidadeBase) {
  switch (unidadeBase) {
    case 'KG': return 'g';
    case 'LITRO': return 'ml';
    case 'UND': return 'un';
    case 'PORCOES': return 'porcoes';
    default: return 'g';
  }
}

// Opcoes validas de display pra cada unidade base
function opcoesUnidadeDisplay(unidadeBase) {
  switch (unidadeBase) {
    case 'KG': return [{ v: 'g', t: 'g' }, { v: 'kg', t: 'kg' }];
    case 'LITRO': return [{ v: 'ml', t: 'ml' }, { v: 'L', t: 'L' }];
    case 'UND': return [{ v: 'un', t: 'un' }];
    case 'PORCOES': return [{ v: 'porcoes', t: 'porcoes' }];
    default: return [{ v: 'g', t: 'g' }, { v: 'kg', t: 'kg' }];
  }
}

// Valida se um display e compativel com a unidade base
function displayValidoPara(unidadeBase, display) {
  return opcoesUnidadeDisplay(unidadeBase).some(o => o.v === display);
}

// display -> base (ex: 170 'g' -> 0.17)
// ============================================================================
// v20: TAMANHO DE EMBALAGEM + MARCAS
// Tamanho = { valor, unidade } com unidade ∈ g | kg | ml | L | un.
// "Base" = o tamanho na unidade do insumo (KG / LITRO / UND), que é o mesmo
// significado do fator de conversão do item (1 item = X do insumo).
// ============================================================================

function parseTamanho(txt) {
  if (txt == null) return null;
  const s = String(txt).trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(g|gr|grama|gramas|kg|quilo|quilos|ml|l|lt|litro|litros|un|und|unid|unidade|unidades)?$/);
  if (!m) return null;
  const valor = parseFloat(m[1]);
  if (!(valor > 0)) return null;
  const u = m[2] || 'un';
  let unidade = 'un';
  if (['g', 'gr', 'grama', 'gramas'].includes(u)) unidade = 'g';
  else if (['kg', 'quilo', 'quilos'].includes(u)) unidade = 'kg';
  else if (u === 'ml') unidade = 'ml';
  else if (['l', 'lt', 'litro', 'litros'].includes(u)) unidade = 'L';
  return { valor, unidade };
}

// { dim: 'KG'|'LITRO'|'UND', base } — base já convertida (g→kg, ml→L)
function tamanhoDimensao(valor, unidade) {
  const v = parseFloat(valor);
  if (!(v > 0)) return null;
  switch (unidade) {
    case 'g': return { dim: 'KG', base: v / 1000 };
    case 'kg': return { dim: 'KG', base: v };
    case 'ml': return { dim: 'LITRO', base: v / 1000 };
    case 'L': return { dim: 'LITRO', base: v };
    case 'un': return { dim: 'UND', base: v };
    default: return null;
  }
}

// Tamanho na unidade do insumo; null se as dimensões não batem (ex.: g × LITRO)
function tamanhoParaBaseInsumo(valor, unidade, unidadeInsumo) {
  const d = tamanhoDimensao(valor, unidade);
  if (!d) return null;
  return d.dim === (unidadeInsumo || 'KG') ? d.base : null;
}

function fmtTamanho(valor, unidade) {
  const v = parseFloat(valor);
  if (!(v > 0)) return '';
  const n = v % 1 === 0 ? String(v) : String(parseFloat(v.toFixed(3))).replace('.', ',');
  return `${n} ${unidade}`;
}

function marcasDoItem(item) {
  return Array.isArray(item?.marcasPreferidas) ? item.marcasPreferidas.filter(Boolean) : [];
}

// Linha discreta "Lebre · Cisne · 1 kg" (Criar Lista / impressão)
function legendaMarcasTamanho(item) {
  const partes = [...marcasDoItem(item)];
  const tam = fmtTamanho(item?.tamanhoPadraoValor, item?.tamanhoPadraoUnidade);
  if (tam) partes.push(tam);
  return partes.join(' · ');
}

// Quantidade equivalente ao trocar de embalagem (arredonda pra cima)
// Ex.: 3 × 400 g → embalagem de 300 g = 4
function qtdEquivalente(qtd, tamAnterior, tamNovo) {
  const a = tamAnterior && tamanhoDimensao(tamAnterior.valor, tamAnterior.unidade);
  const b = tamNovo && tamanhoDimensao(tamNovo.valor, tamNovo.unidade);
  const q = parseFloat(qtd) || 0;
  if (!a || !b || a.dim !== b.dim || q <= 0) return null;
  const total = q * a.base;
  return { qtd: Math.ceil(total / b.base - 1e-9), total, dim: a.dim };
}

function fmtTotalDim(total, dim) {
  if (dim === 'KG') return total < 1 ? `${Math.round(total * 1000)} g` : `${parseFloat(total.toFixed(3)).toString().replace('.', ',')} kg`;
  if (dim === 'LITRO') return total < 1 ? `${Math.round(total * 1000)} ml` : `${parseFloat(total.toFixed(3)).toString().replace('.', ',')} L`;
  return `${parseFloat(total.toFixed(2))} un`;
}

function converterParaBase(valorDisplay, unidadeDisplay) {
  const n = parseFloat(valorDisplay);
  if (isNaN(n)) return 0;
  return n * fatorUnidadeBase(unidadeDisplay);
}

// base -> display (ex: 0.17 'g' -> 170), arredondado pra exibicao limpa
function converterParaDisplay(valorBase, unidadeDisplay) {
  const n = parseFloat(valorBase);
  if (isNaN(n)) return 0;
  const bruto = n / fatorUnidadeBase(unidadeDisplay);
  const casas = (unidadeDisplay === 'g' || unidadeDisplay === 'ml') ? 2 : 3;
  const fator = Math.pow(10, casas);
  return Math.round(bruto * fator) / fator;
}

// Preenche um <select> de unidade display; retorna o display efetivamente selecionado
function popularSelectUnidadeDisplay(selectEl, unidadeBase, preferida) {
  if (!selectEl) return null;
  const opts = opcoesUnidadeDisplay(unidadeBase);
  const escolhida = (preferida && displayValidoPara(unidadeBase, preferida))
    ? preferida
    : unidadeDisplayPadrao(unidadeBase);
  selectEl.innerHTML = opts
    .map(o => `<option value="${o.v}"${o.v === escolhida ? ' selected' : ''}>${o.t}</option>`)
    .join('');
  selectEl.value = escolhida;
  return escolhida;
}

// Decide o display inicial de um campo:
// - preferencia salva valida -> usa ela
// - senao, se ja tem valor salvo (edicao) -> unidade BASE (retrocompat: mostra como foi digitado)
// - senao (campo novo/vazio) -> padrao natural (g/ml)
function displayInicial(unidadeBase, prefSalva, temValor) {
  if (prefSalva && displayValidoPara(unidadeBase, prefSalva)) return prefSalva;
  if (temValor) {
    const map = { KG: 'kg', LITRO: 'L', UND: 'un', PORCOES: 'porcoes' };
    return map[unidadeBase] || 'kg';
  }
  return unidadeDisplayPadrao(unidadeBase);
}

function matchesSearch(item, term) {
  if (!term) return true;
  const t = term.toLowerCase();
  return (item.nome || '').toLowerCase().includes(t)
      || (item.tipo || '').toLowerCase().includes(t)
      || (item.fornecedorPreferido || '').toLowerCase().includes(t);
}

// ============================================================================
// AUTH FLOW
// ============================================================================

function mostrarSplash() {
  $('splash').classList.remove('hidden');
  $('auth-screen').style.display = 'none';
  $('app-main').style.display = 'none';
}

function esconderSplash() {
  $('splash').classList.add('hidden');
  setTimeout(() => $('splash').style.display = 'none', 300);
}

function mostrarLogin() {
  esconderSplash();
  $('auth-screen').style.display = 'flex';
  $('app-main').style.display = 'none';
  $('form-login').style.display = 'block';
  $('form-criar').style.display = 'none';

  workspaceTemDono().then(temDono => {
    $('link-criar-workspace').style.display = temDono ? 'none' : 'block';
  }).catch(() => {
    $('link-criar-workspace').style.display = 'block';
  });
}

function mostrarApp() {
  esconderSplash();
  $('auth-screen').style.display = 'none';
  $('app-main').style.display = 'block';
}

async function tratarLogin() {
  const username = $('login-username').value.trim();
  const pin = $('login-pin').value.trim();
  const err = $('login-error');
  err.classList.remove('show');
  err.textContent = '';

  const btn = $('btn-login');
  btn.disabled = true;
  btn.textContent = 'Entrando...';

  try {
    await login(username, pin);
  } catch (e) {
    err.textContent = e.message || 'Erro ao fazer login';
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
}

async function tratarCriarWorkspace() {
  const adminCode = $('criar-admin-code').value.trim();
  const nome = $('criar-nome').value.trim();
  const username = $('criar-username').value.trim();
  const pin = $('criar-pin').value.trim();
  const err = $('criar-error');
  err.classList.remove('show');
  err.textContent = '';

  if (!nome) {
    err.textContent = 'Informe seu nome';
    err.classList.add('show');
    return;
  }

  const btn = $('btn-criar');
  btn.disabled = true;
  btn.textContent = 'Criando...';

  try {
    await criarWorkspaceEDono({
      adminCode,
      nomeWorkspace: 'Peixaria Primus',
      nome,
      username,
      pin
    });
    showToast('✓ Conta criada!', 'success');
    setTimeout(() => location.reload(), 800);
  } catch (e) {
    err.textContent = e.message || 'Erro ao criar conta';
    err.classList.add('show');
    btn.disabled = false;
    btn.textContent = 'Criar conta de dono';
  }
}

async function tratarLogout() {
  if (!confirm('Sair da conta?')) return;
  unsubsRefs.forEach(u => u && u());
  unsubsRefs = [];
  await logout();
}

async function onLogado({ user, perfil }) {
  if (!perfil) {
    showToast('⚠ Perfil não encontrado.', 'error');
    await logout();
    return;
  }

  userCtx = {
    uid: user.uid,
    nome: perfil.nome,
    username: perfil.username,
    role: perfil.role
  };
  setUserContext(userCtx);

  $('user-name').textContent = perfil.nome;
  $('user-role').textContent = perfil.role === 'dono' ? 'Dono' : 'Membro';
  $('user-avatar').textContent = (perfil.nome || '?').charAt(0).toUpperCase();

  $('tab-btn-equipe').style.display = perfil.role === 'dono' ? 'inline-block' : 'none';

  mostrarApp();

  try {
    mediaN = await getConfigMediaN();
    $('media-n').value = mediaN;
  } catch (e) {
    console.error('Erro carregando config média:', e);
  }

  try {
    configPrecificacao = await getConfigPrecificacao();
    aplicarConfigPrecificacaoUI();
  } catch (e) {
    console.error('Erro carregando config precificação:', e);
  }

  if (perfil.role === 'dono') {
    await ofertaSeedSeVazio();
  }

  iniciarListeners();
}

async function ofertaSeedSeVazio() {
  try {
    const resp = await fetch('seed-catalog.json');
    if (!resp.ok) return;
    const seedData = await resp.json();

    // Importa automaticamente se o workspace estiver vazio (sem perguntar)
    const result = await seedCatalogoSeVazio(seedData);
    if (result.importado) {
      showToast(`✓ Catálogo inicial importado: ${result.categorias} categorias, ${result.itens} itens`, 'success');
    }
  } catch (e) {
    console.error('Erro ao importar seed:', e);
  }
}

// ============================================================================
// LISTENERS EM TEMPO REAL
// ============================================================================

function iniciarListeners() {
  unsubsRefs.push(observarCategorias((cats) => {
    categorias = cats;
    popularSelectCategoria();
    popularDatalistCategoriasInsumo();
    renderTudo();
    if (currentTab === 'limpeza') renderLimpeza();
    if ($('modal-categorias').classList.contains('show')) renderListaCategoriasModal();
  }));

  unsubsRefs.push(observarItens((its) => {
    itens = its;
    renderTudo();
    if ($('modal-limpeza-config').classList.contains('show')) renderConfigItensLimpeza();
    if ($('modal-add-atual').classList.contains('show')) renderResultadosAddAtual();
    if ($('modal-categorias').classList.contains('show')) renderListaCategoriasModal();
  }));

  unsubsRefs.push(observarInsumos((ins) => {
    insumos = ins;
    popularSelectInsumo();
    if (currentTab === 'cardapio' && currentSubTabCardapio === 'insumos') renderInsumos();
    if (currentTab === 'cardapio' && currentSubTabCardapio === 'relatorio') renderRelatorioFichas();
    if (currentTab === 'vendas' && currentSubTabVendas === 'cmv') renderCMVReal();
    if (currentTab === 'vendas' && currentSubTabVendas === 'analises') renderAnalises();
    if (currentTab === 'vendas' && currentSubTabVendas === 'compras') renderCompras();
    // Se modal de ficha está aberto, recalcular (preço do insumo pode ter mudado)
    if ($('modal-ficha').classList.contains('show')) {
      renderIngredientesModal();
      atualizarPainelPrecificacao();
    }
  }));

  unsubsRefs.push(observarFichas((fs) => {
    fichas = fs;
    if (currentTab === 'cardapio' && currentSubTabCardapio === 'fichas') renderFichas();
    if (currentTab === 'cardapio' && currentSubTabCardapio === 'relatorio') renderRelatorioFichas();
    if (currentTab === 'vendas' && currentSubTabVendas === 'vinculos') renderVinculos();
    if (currentTab === 'vendas' && currentSubTabVendas === 'cmv') renderCMVReal();
    if (currentTab === 'vendas' && currentSubTabVendas === 'analises') renderAnalises();
    if (currentTab === 'vendas' && currentSubTabVendas === 'clientes') renderClientes();
    if (currentTab === 'vendas' && currentSubTabVendas === 'compras') renderCompras();
  }));

  unsubsRefs.push(observarVendas((v) => {
    vendas = v;
    autoSincronizarVinculos();
    if (currentTab === 'vendas' && currentSubTabVendas === 'dados') renderDadosVendas();
    if (currentTab === 'vendas' && currentSubTabVendas === 'vinculos') renderVinculos();
    if (currentTab === 'vendas' && currentSubTabVendas === 'cmv') renderCMVReal();
    if (currentTab === 'vendas' && currentSubTabVendas === 'analises') renderAnalises();
    if (currentTab === 'vendas' && currentSubTabVendas === 'compras') renderCompras();
    if (currentTab === 'vendas' && currentSubTabVendas === 'clientes') renderClientes();
    if (currentTab === 'vendas' && currentSubTabVendas === 'calendario' && diaSelecionadoCalendario) {
      renderDetalhesDia(diaSelecionadoCalendario);
    }
  }));

  unsubsRefs.push(observarVendasDias((vd) => {
    vendasDias = vd;
    if (currentTab === 'vendas' && currentSubTabVendas === 'calendario') renderCalendario();
    if (currentTab === 'vendas' && currentSubTabVendas === 'dados') renderDadosVendas();
    if (currentTab === 'limpeza') renderLimpeza();
  }));

  unsubsRefs.push(observarListaEmCriacao((lista) => {
    listaEmCriacaoMap = {};
    lista.forEach(i => { listaEmCriacaoMap[i.id] = i; });
    renderListaCriar();
  }));

  unsubsRefs.push(observarListaAtual((lista) => {
    listaAtualMap = {};
    lista.forEach(i => { listaAtualMap[i.id] = i; });
    renderListaAtual();
    if ($('modal-add-atual').classList.contains('show')) renderResultadosAddAtual();
  }));

  unsubsRefs.push(observarHistorico((hist) => {
    historico = hist;
    if (currentTab === 'historico') renderHistorico();
    if (currentTab === 'limpeza') renderLimpeza();
  }));

  unsubsRefs.push(observarFornecedores((forn) => {
    fornecedores = forn;
    popularSelectFornecedor();
    if (currentTab === 'fornecedores') renderFornecedores();
  }));

  unsubsRefs.push(observarUsuarios((users) => {
    usuarios = users;
    if (currentTab === 'equipe') renderEquipe();
  }));

  unsubsRefs.push(observarConsumoLimpeza((c) => {
    consumoLimpeza = c;
    if (currentTab === 'limpeza' && currentSubTabLimpeza === 'saidas') renderSaidas();
    if ($('modal-limpeza-config').classList.contains('show')) renderConfigSolicitantes();
  }));

  unsubsRefs.push(observarSolicitantesLimpeza((s) => {
    limpezaSolicitantes = s;
    if (currentTab === 'limpeza' && currentSubTabLimpeza === 'saidas') renderSaidas();
    if ($('modal-limpeza-config').classList.contains('show')) renderConfigSolicitantes();
  }));
}

function renderTudo() {
  renderListaCriar();
  renderListaAtual();
}

// ============================================================================
// RENDER: ABA CRIAR LISTA
// ============================================================================

function getQtdEmCriacao(itemId) {
  return parseFloat(listaEmCriacaoMap[itemId]?.qtd || 0);
}

function temListaAtualAtiva() {
  return Object.keys(listaAtualMap).length > 0;
}

function renderListaCriar() {
  const el = $('list-criar');
  if (!categorias.length) {
    el.innerHTML = '<div class="empty-msg">Carregando catálogo...</div>';
    renderResumoCriar();
    return;
  }

  let html = '';

  if (temListaAtualAtiva()) {
    html += `<div class="alerta-bloqueio">
      ⚠️ <span><strong>Atenção:</strong> Você tem uma <strong>Lista Atual</strong> em andamento. Finalize-a antes de salvar uma nova lista.</span>
    </div>`;
  }

  let anyMatch = false;

  for (const cat of categorias) {
    const itensCat = itens
      .filter(i => i.categoriaId === cat.id)
      .filter(i => matchesSearch(i, searchCriar))
      .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));

    if (searchCriar && itensCat.length === 0) continue;

    const todosItensCat = itens.filter(i => i.categoriaId === cat.id);
    if (!searchCriar && todosItensCat.length === 0) continue;

    anyMatch = true;
    const isCollapsed = collapsedCriar[cat.id] && !searchCriar;
    const withQty = todosItensCat.filter(i => getQtdEmCriacao(i.id) > 0).length;

    html += `<div class="section${isCollapsed ? ' collapsed' : ''}" data-cat="${cat.id}">`;
    html += `<div class="section-header" style="background:${escHtml(cat.cor)}" data-action="toggle-cat-criar" data-cat-id="${cat.id}">`;
    html += `<div class="section-info">`;
    html += `<span class="section-toggle">▼</span>`;
    html += `<span>${escHtml(cat.nome)}</span>`;
    html += `<span class="badge-count">${searchCriar ? itensCat.length + ' / ' : ''}${todosItensCat.length} itens${withQty ? ' · ' + withQty + ' c/ qtd' : ''}</span>`;
    html += `</div>`;
    html += `</div>`;

    html += `<div class="section-body"><table>`;
    html += `<thead><tr>
      <th class="col-item">Item</th>
      <th class="col-tipo">Tipo</th>
      <th class="col-media">Méd. ${mediaN}</th>
      <th class="col-ultimo">Última</th>
      <th class="col-qtd">Qtd</th>
      <th class="col-actions"></th>
    </tr></thead><tbody>`;

    for (const item of itensCat) {
      const qtd = getQtdEmCriacao(item.id);
      const media = calcularMediaPrecos(item, mediaN);
      const ultimo = item.ultimoPreco;

      const legendaCriar = legendaMarcasTamanho(item);
      html += `<tr data-item-id="${item.id}">`;
      html += `<td class="col-item">${escHtml(item.nome)}${item.insumoId ? ' <span style="font-size:9px;background:var(--gold);color:var(--wine);padding:1px 4px;border-radius:4px;font-weight:700" title="Vinculado a um insumo">🔗</span>' : ''}${legendaCriar ? `<div style="font-size:10.5px;color:var(--muted);margin-top:1px">${escHtml(legendaCriar)}</div>` : ''}</td>`;
      html += `<td class="col-tipo">${escHtml(item.tipo || '')}</td>`;
      html += `<td class="col-media">${media ? `<span class="has-value">${fmtMoeda(media)}</span>` : `<span class="no-value">—</span>`}</td>`;
      html += `<td class="col-ultimo">${ultimo ? `<span class="has-value">${fmtMoeda(ultimo)}</span>` : `<span class="no-value">—</span>`}</td>`;
      html += `<td class="col-qtd"><input type="number" inputmode="decimal" class="qty" min="0" step="0.01" value="${qtd || ''}" placeholder="—" data-action="update-qtd-criar" data-item-id="${item.id}"></td>`;
      html += `<td class="col-actions"><span class="item-actions">`;
      html += `<button class="icon-btn edit" data-action="editar-item" data-item-id="${item.id}" title="Editar item">✏️</button>`;
      html += `<button class="icon-btn danger" data-action="remover-item" data-item-id="${item.id}" title="Remover do catálogo">×</button>`;
      html += `</span></td>`;
      html += `</tr>`;
    }
    html += `</tbody></table></div></div>`;
  }

  if (!anyMatch) {
    if (searchCriar) {
      html = `<div class="empty-msg">Nenhum item encontrado para "<strong>${escHtml(searchCriar)}</strong>"</div>`;
    } else {
      html = `<div class="empty-msg">Catálogo vazio. Adicione itens abaixo para começar.</div>`;
    }
  }

  el.innerHTML = html;
  renderResumoCriar();
  $('search-criar-clear').style.display = searchCriar ? 'block' : 'none';
}

function renderResumoCriar() {
  let totalItens = 0;
  let totalEstimado = 0;
  for (const item of itens) {
    const qtd = getQtdEmCriacao(item.id);
    if (qtd > 0) {
      totalItens++;
      const media = calcularMediaPrecos(item, mediaN) || item.ultimoPreco || 0;
      totalEstimado += qtd * media;
    }
  }
  $('stat-criar-items').textContent = totalItens;
  $('stat-criar-total').textContent = fmtMoeda(totalEstimado);
}

// ============================================================================
// RENDER: ABA LISTA ATUAL
// ============================================================================

function renderListaAtual() {
  const el = $('list-atual');

  if (!Object.keys(listaAtualMap).length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🛒</div>
      <div class="empty-state-text">Nenhuma lista em andamento.<br>Crie uma na aba <strong>"Criar Lista"</strong> e salve para começar.</div>
    </div>`;
    renderResumoAtual();
    return;
  }

  let html = '';
  let anyMatch = false;

  for (const cat of categorias) {
    const itensNaListaAtual = itens
      .filter(i => i.categoriaId === cat.id)
      .filter(i => listaAtualMap[i.id])
      .filter(i => matchesSearch(i, searchAtual))
      .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));

    if (itensNaListaAtual.length === 0) continue;

    anyMatch = true;
    const isCollapsed = collapsedAtual[cat.id] && !searchAtual;
    const subtotalCat = itensNaListaAtual.reduce((s, i) => {
      const e = listaAtualMap[i.id];
      return s + (parseFloat(e.qtd) || 0) * (parseFloat(e.preco) || 0);
    }, 0);

    html += `<div class="section${isCollapsed ? ' collapsed' : ''}">`;
    html += `<div class="section-header" style="background:${escHtml(cat.cor)}" data-action="toggle-cat-atual" data-cat-id="${cat.id}">`;
    html += `<div class="section-info">`;
    html += `<span class="section-toggle">▼</span>`;
    html += `<span>${escHtml(cat.nome)}</span>`;
    html += `<span class="badge-count">${itensNaListaAtual.length} itens</span>`;
    html += `</div>`;
    if (subtotalCat > 0) {
      html += `<span class="cat-subtotal">${fmtMoeda(subtotalCat)}</span>`;
    }
    html += `</div>`;

    html += `<div class="section-body"><table>`;
    html += `<thead><tr>
      <th class="col-check"></th>
      <th class="col-item">Item</th>
      <th class="col-tipo">Tipo</th>
      <th class="col-media">Méd. ${mediaN}</th>
      <th class="col-ultimo">Última</th>
      <th class="col-qtd">Qtd</th>
      <th class="col-pago">Preço pago</th>
      <th class="col-subtotal">Subtotal</th>
      <th class="col-actions"></th>
    </tr></thead><tbody>`;

    for (const item of itensNaListaAtual) {
      const estado = listaAtualMap[item.id];
      const qtd = parseFloat(estado.qtd) || 0;
      const preco = parseFloat(estado.preco) || 0;
      const sub = qtd * preco;
      const comprado = !!estado.comprado;
      const doneCls = comprado ? ' done' : '';
      const media = calcularMediaPrecos(item, mediaN);
      const ultimo = item.ultimoPreco;

      // v20: marca/tamanho comprados (ou as preferências do item, em cinza)
      const tamCompra = fmtTamanho(estado.tamanhoValor, estado.tamanhoUnidade);
      const rotuloCompra = [estado.marca, tamCompra].filter(Boolean).join(' · ');
      const rotuloPref = legendaMarcasTamanho(item);
      const rotuloHtml = rotuloCompra
        ? `<span style="color:#166534;font-weight:600">🏷️ ${escHtml(rotuloCompra)}</span>`
        : `<span style="color:var(--muted)">🏷️ ${rotuloPref ? escHtml(rotuloPref) : 'marca / tamanho'}</span>`;
      html += `<tr class="item-row${doneCls}" data-item-id="${item.id}">`;
      html += `<td class="col-check"><input type="checkbox" class="check" ${comprado ? 'checked' : ''} data-action="toggle-comprado" data-item-id="${item.id}"></td>`;
      html += `<td class="col-item">${escHtml(item.nome)}${item.insumoId ? ' <span style="font-size:9px;background:var(--gold);color:var(--wine);padding:1px 4px;border-radius:4px;font-weight:700" title="Vinculado a um insumo">🔗</span>' : ''}<div><button type="button" data-action="rotulo-abrir" data-item-id="${item.id}" style="border:0;background:none;padding:2px 0;font-size:10.5px;cursor:pointer;text-align:left;text-decoration:none">${rotuloHtml}</button></div></td>`;
      html += `<td class="col-tipo">${escHtml(item.tipo || '')}</td>`;
      html += `<td class="col-media">${media ? `<span class="has-value">${fmtMoeda(media)}</span>` : `<span class="no-value">—</span>`}</td>`;
      html += `<td class="col-ultimo">${ultimo ? `<span class="has-value">${fmtMoeda(ultimo)}</span>` : `<span class="no-value">—</span>`}</td>`;
      html += `<td class="col-qtd"><input type="number" inputmode="decimal" class="qty" min="0" step="0.01" value="${qtd || ''}" data-action="update-qtd-atual" data-item-id="${item.id}"></td>`;
      html += `<td class="col-pago"><div class="price-wrap"><input type="number" inputmode="decimal" class="price" min="0" step="0.01" value="${preco || ''}" placeholder="0,00" data-action="update-preco-atual" data-item-id="${item.id}"></div></td>`;
      html += `<td class="col-subtotal">${sub > 0 ? fmtMoeda(sub) : '—'}</td>`;
      html += `<td class="col-actions"><span class="item-actions">`;
      html += `<button class="icon-btn edit" data-action="editar-item" data-item-id="${item.id}" title="Editar item">✏️</button>`;
      html += `<button class="icon-btn danger" data-action="remover-da-atual" data-item-id="${item.id}" title="Remover desta compra">×</button>`;
      html += `</span></td>`;
      html += `</tr>`;
      if (rotuloAbertoItemId === item.id) html += renderPainelRotulo(item, estado);
    }
    html += `</tbody></table></div></div>`;
  }

  if (!anyMatch && searchAtual) {
    html = `<div class="empty-msg">Nenhum item encontrado para "<strong>${escHtml(searchAtual)}</strong>"</div>`;
  }

  el.innerHTML = html;
  renderResumoAtual();
  $('search-atual-clear').style.display = searchAtual ? 'block' : 'none';
}

function renderResumoAtual() {
  let totalItens = 0, doneItens = 0, totalGeral = 0;
  for (const itemId in listaAtualMap) {
    const e = listaAtualMap[itemId];
    totalItens++;
    if (e.comprado) doneItens++;
    totalGeral += (parseFloat(e.qtd) || 0) * (parseFloat(e.preco) || 0);
  }
  $('stat-atual-items').textContent = totalItens;
  $('stat-atual-done').textContent = doneItens + (totalItens > 0 ? ' / ' + totalItens : '');
  $('stat-atual-total').textContent = fmtMoeda(totalGeral);
}

function popularSelectCategoria() {
  const sel = $('new-cat');
  const valorAtual = sel.value;
  sel.innerHTML = '';
  for (const cat of categorias) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.nome;
    sel.appendChild(opt);
  }
  if (valorAtual) sel.value = valorAtual;

  const selEdit = $('edit-categoria');
  selEdit.innerHTML = '';
  for (const cat of categorias) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.nome;
    selEdit.appendChild(opt);
  }

  const selAddAtual = $('add-atual-cat');
  if (selAddAtual) {
    const valorAdd = selAddAtual.value;
    selAddAtual.innerHTML = '';
    for (const cat of categorias) {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.nome;
      selAddAtual.appendChild(opt);
    }
    if (valorAdd) selAddAtual.value = valorAdd;
  }
}

function popularDatalistCategoriasInsumo() {
  const dl = $('datalist-cat-insumo');
  if (!dl) return;
  dl.innerHTML = '';
  for (const cat of categorias) {
    const opt = document.createElement('option');
    opt.value = cat.nome;
    dl.appendChild(opt);
  }
}

function popularSelectFornecedor() {
  const sel = $('edit-fornecedor-select');
  const valorAtual = sel.value;
  sel.innerHTML = `<option value="">— Nenhum —</option>`;
  for (const f of fornecedores) {
    const opt = document.createElement('option');
    opt.value = f.nome;
    opt.textContent = f.nome;
    sel.appendChild(opt);
  }
  const optNovo = document.createElement('option');
  optNovo.value = '__novo__';
  optNovo.textContent = '+ Novo fornecedor...';
  sel.appendChild(optNovo);

  if (valorAtual) sel.value = valorAtual;
}

function popularSelectInsumo() {
  const sel = $('edit-insumo-select');
  if (!sel) return;
  const valorAtual = sel.value;
  sel.innerHTML = `<option value="">— Não vinculado —</option>`;
  const insumosOrdenados = [...insumos].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  for (const ins of insumosOrdenados) {
    const opt = document.createElement('option');
    opt.value = ins.id;
    opt.textContent = `${ins.nome} (${ins.unidade || 'KG'})`;
    sel.appendChild(opt);
  }
  if (valorAtual) sel.value = valorAtual;
}

// ============================================================================
// GERENCIAR CATEGORIAS (modal)
// ============================================================================

function abrirModalCategorias() {
  resetarFormularioCategoria();
  $('modal-categorias').classList.add('show');
  renderListaCategoriasModal();
  setTimeout(() => $('cat-nome').focus(), 100);
}

function fecharModalCategorias() {
  $('modal-categorias').classList.remove('show');
  catEditandoId = null;
}

function resetarFormularioCategoria() {
  catEditandoId = null;
  catCorSelecionada = '#7A1F38';
  $('cat-edit-id').value = '';
  $('cat-nome').value = '';
  $('cat-form-titulo').textContent = '+ Nova categoria';
  $('btn-cat-salvar').textContent = '+ Criar categoria';
  $('btn-cat-cancelar').style.display = 'none';
  $('cat-error').classList.remove('show');
  $('cat-error').textContent = '';
  atualizarCoresSelecionada();
}

function atualizarCoresSelecionada() {
  const opts = document.querySelectorAll('#cat-color-palette .color-option');
  opts.forEach(o => {
    o.classList.toggle('selected', o.dataset.cor === catCorSelecionada);
  });
}

function renderListaCategoriasModal() {
  const el = $('cats-list');
  if (!categorias.length) {
    el.innerHTML = '<div style="padding:14px;text-align:center;color:var(--muted);font-size:12px">Nenhuma categoria cadastrada.</div>';
    return;
  }
  let html = '';
  for (const cat of categorias) {
    const qtdItens = itens.filter(i => i.categoriaId === cat.id).length;
    html += `<div class="cat-card">`;
    html += `<div class="cat-card-color" style="background:${escHtml(cat.cor)}"></div>`;
    html += `<div class="cat-card-info">`;
    html += `<div class="cat-card-name">${escHtml(cat.nome)}</div>`;
    html += `<div class="cat-card-meta">${qtdItens} item(ns)</div>`;
    html += `</div>`;
    html += `<span class="item-actions">`;
    html += `<button class="icon-btn edit" data-action="editar-cat" data-cat-id="${cat.id}" title="Editar">✏️</button>`;
    html += `<button class="icon-btn danger" data-action="remover-cat" data-cat-id="${cat.id}" title="Remover">×</button>`;
    html += `</span>`;
    html += `</div>`;
  }
  el.innerHTML = html;
}

function editarCategoria(catId) {
  const cat = categorias.find(c => c.id === catId);
  if (!cat) return;

  catEditandoId = catId;
  catCorSelecionada = cat.cor || '#7A1F38';
  $('cat-edit-id').value = catId;
  $('cat-nome').value = cat.nome;
  $('cat-form-titulo').textContent = '✏️ Editar categoria';
  $('btn-cat-salvar').textContent = '💾 Salvar alterações';
  $('btn-cat-cancelar').style.display = 'inline-block';
  $('cat-error').classList.remove('show');
  atualizarCoresSelecionada();
  $('cat-nome').focus();
}

async function salvarCategoria() {
  const nome = $('cat-nome').value.trim();
  const err = $('cat-error');

  if (!nome) {
    err.textContent = 'Nome da categoria é obrigatório';
    err.classList.add('show');
    return;
  }

  const dup = categorias.find(c =>
    c.nome.toLowerCase() === nome.toLowerCase() && c.id !== catEditandoId
  );
  if (dup) {
    err.textContent = 'Já existe uma categoria com esse nome';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-cat-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    if (catEditandoId) {
      await atualizarCategoria(catEditandoId, { nome, cor: catCorSelecionada });
      showToast(`✓ "${nome}" atualizada`, 'success');
    } else {
      const proxOrdem = categorias.length;
      await criarCategoria({ nome, cor: catCorSelecionada, ordem: proxOrdem });
      showToast(`✓ "${nome}" criada`, 'success');
    }
    resetarFormularioCategoria();
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
  }
}

async function removerCategoria(catId) {
  const cat = categorias.find(c => c.id === catId);
  if (!cat) return;

  const itensCat = itens.filter(i => i.categoriaId === catId);
  if (itensCat.length > 0) {
    if (!confirm(`Esta categoria tem ${itensCat.length} item(ns) vinculado(s).\n\nPara remover, primeiro mova ou exclua os itens dela.\n\nDeseja ver os itens dessa categoria na aba "Criar Lista"?`)) return;
    fecharModalCategorias();
    showToast(`⚠ Categoria "${cat.nome}" tem ${itensCat.length} item(ns) vinculado(s)`, 'error');
    return;
  }

  if (!confirm(`Remover a categoria "${cat.nome}"?`)) return;

  try {
    await deletarCategoria(catId);
    showToast(`✓ "${cat.nome}" removida`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// ABA CARDÁPIO - SUB-NAVEGAÇÃO
// ============================================================================

function switchSubTabCardapio(sub) {
  currentSubTabCardapio = sub;
  document.querySelectorAll('.sub-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.subtab === sub);
  });
  $('subtab-insumos').style.display = sub === 'insumos' ? 'block' : 'none';
  $('subtab-fichas').style.display = sub === 'fichas' ? 'block' : 'none';
  $('subtab-relatorio').style.display = sub === 'relatorio' ? 'block' : 'none';
  $('subtab-precificacao').style.display = sub === 'precificacao' ? 'block' : 'none';
  $('subtab-config').style.display = sub === 'config' ? 'block' : 'none';

  if (sub === 'insumos') renderInsumos();
  if (sub === 'fichas') renderFichas();
  if (sub === 'relatorio') renderRelatorioFichas();
  if (sub === 'config') aplicarConfigPrecificacaoUI();
}

// ============================================================================
// FICHAS TÉCNICAS - render + modal completo (Sub-fase 2A)
// ============================================================================

// ============================================================================
// v18: 🩺 AUDITORIA DE FICHAS — varre todas as fichas e aponta discrepâncias
// Regras (pura, sem Firestore): ver auditarFichas(). Relatório abre em janela
// própria (imprimível), no mesmo padrão dos outros relatórios.
// ============================================================================

function _audFmtQtd(valorBase, unidade) {
  const n = Number(valorBase) || 0;
  if (unidade === 'KG') return n < 1 ? `${(n * 1000).toFixed(0)} g` : `${n.toFixed(2)} kg`;
  if (unidade === 'LITRO') return n < 1 ? `${(n * 1000).toFixed(0)} ml` : `${n.toFixed(2)} L`;
  if (unidade === 'PORCOES') return `${n.toFixed(2)} porç.`;
  return `${n % 1 === 0 ? n : n.toFixed(2)} un`;
}

function auditarFichas(listaFichas, listaInsumos) {
  const achados = [];  // { nivel: 'erro'|'atencao'|'info', fichaId, fichaNome, msg }
  const add = (nivel, ficha, msg) => achados.push({ nivel, fichaId: ficha ? ficha.id : null, fichaNome: ficha ? ficha.nome : '(insumo)', msg });

  // Pré-preparos usados por alguém
  const ppUsados = new Set();
  for (const f of listaFichas) for (const ing of (f.ingredientes || [])) if (ing.tipo === 'ficha' && ing.fichaId) ppUsados.add(ing.fichaId);

  for (const f of listaFichas) {
    const ings = f.ingredientes || [];
    const ehPP = !!f.ehPrePreparo;
    const rend = parseFloat(f.rendimento) || 0;
    const uRend = f.unidadeRendimento || 'KG';
    const nPorcoes = calcularNumeroPorcoes(f);

    if (!ings.length) { add('erro', f, 'Sem ingredientes — custo e CMV ficam zerados.'); }
    if (rend <= 0) add('erro', f, 'Rendimento vazio ou zero.');

    if (!ehPP) {
      const tp = parseFloat(f.tamanhoPorcao) || 0;
      if (uRend !== 'PORCOES' && tp > 0 && rend > 0 && tp > rend) add('erro', f, `Porção (${_audFmtQtd(tp, uRend)}) maior que o rendimento da receita (${_audFmtQtd(rend, uRend)}).`);
      if (!(parseFloat(f.precoVenda) > 0)) add('atencao', f, 'Prato sem preço de cardápio — CMV não é calculado.');
      if (f.pessoasServidas == null || f.pessoasServidas === '') add('info', f, 'Campo "Serve quantas pessoas?" vazio (estimativa de clientes ignora este prato).');
    } else if (!ppUsados.has(f.id)) {
      add('info', f, 'Pré-preparo não é usado em nenhuma outra ficha.');
    }

    const vistos = {};
    let somaMassa = 0, temMassa = false;
    for (const ing of ings) {
      const tipo = ing.tipo || 'insumo';
      const qtd = parseFloat(ing.pesoLiquido) || 0;
      let nome = '?', unid = 'KG';
      if (tipo === 'ficha') {
        const sub = listaFichas.find(x => x.id === ing.fichaId);
        if (!sub) { add('erro', f, 'Ingrediente aponta para um pré-preparo que não existe mais.'); continue; }
        nome = sub.nome; unid = sub.unidadeRendimento || 'KG';
        if (!(calcularCustoPorUnidadeFicha(sub, listaFichas, listaInsumos) > 0)) add('atencao', f, `Pré-preparo "${nome}" está sem custo — custo desta ficha subestimado.`);
      } else {
        const ins = listaInsumos.find(x => x.id === ing.insumoId);
        if (!ins) { add('erro', f, 'Ingrediente sem insumo selecionado ou insumo apagado.'); continue; }
        nome = ins.nome; unid = ins.unidade || 'KG';
        if (!(parseFloat(ins.precoPorUnidade) > 0)) add('atencao', f, `"${nome}" sem preço — custo subestimado.`);
        const fc = parseFloat(ins.fatorCorrecao) || 1;
        if (fc < 0.2 || fc > 1.2) add('atencao', f, `"${nome}" com FC ${fc.toFixed(2)} (fora do normal 0,20–1,20).`);
      }
      const chave = tipo + ':' + (ing.insumoId || ing.fichaId);
      if (vistos[chave]) add('atencao', f, `"${nome}" aparece duas vezes na receita.`);
      vistos[chave] = true;

      if (qtd <= 0) { add('erro', f, `"${nome}" com quantidade zero.`); continue; }

      // Quantidade por porção (prato) ou por unidade de rendimento (pré-preparo)
      const base = ehPP ? rend : nPorcoes;
      if (base > 0) {
        const q = qtd / base;
        const ref = ehPP ? `por ${uRend === 'LITRO' ? 'litro' : uRend === 'UND' ? 'unidade' : uRend === 'PORCOES' ? 'porção' : 'kg'} produzido` : 'por porção';
        if (unid === 'UND' && q > 5) add('erro', f, `"${nome}": ${_audFmtQtd(q, unid)} ${ref} — parece valor em g/ml digitado como unidade.`);
        else if ((unid === 'KG' || unid === 'LITRO') && q > 3) add('erro', f, `"${nome}": ${_audFmtQtd(q, unid)} ${ref} — quantidade muito alta.`);
        else if (unid === 'PORCOES' && q > 5) add('atencao', f, `"${nome}": ${_audFmtQtd(q, unid)} ${ref} — conferir.`);
      }
      if (unid === 'KG' || unid === 'LITRO') { somaMassa += qtd; temMassa = true; }
    }

    // Balanço de massa: rendimento × soma dos ingredientes em kg/L
    if (temMassa && rend > 0 && (uRend === 'KG' || uRend === 'LITRO') && somaMassa > 0) {
      const r = rend / somaMassa;
      if (r > 3) add('atencao', f, `Rende ${_audFmtQtd(rend, uRend)} com só ${_audFmtQtd(somaMassa, 'KG')} de ingredientes (${r.toFixed(1)}×) — rendimento alto demais ou ingrediente faltando.`);
      else if (r < 0.3) add('atencao', f, `Rende só ${_audFmtQtd(rend, uRend)} com ${_audFmtQtd(somaMassa, 'KG')} de ingredientes (${(r * 100).toFixed(0)}%) — rendimento baixo demais ou quantidade exagerada.`);
    }

    // CMV fora da curva
    if (!ehPP && ings.length) {
      const cmv = calcularCMV(f, listaInsumos, listaFichas);
      if (cmv != null && cmv > 0) {
        if (cmv > 0.6) add('erro', f, `CMV de ${(cmv * 100).toFixed(1)}% — custo quase igual ou maior que o preço.`);
        else if (cmv < 0.08) add('atencao', f, `CMV de só ${(cmv * 100).toFixed(1)}% — bom demais pra ser verdade? Conferir quantidades/preços.`);
      }
    }
  }

  // Insumos usados com preço fora da curva
  const usados = new Set();
  for (const f of listaFichas) for (const ing of (f.ingredientes || [])) if ((ing.tipo || 'insumo') === 'insumo' && ing.insumoId) usados.add(ing.insumoId);
  for (const ins of listaInsumos) {
    if (!usados.has(ins.id)) continue;
    const p = parseFloat(ins.precoPorUnidade) || 0;
    const u = ins.unidade || 'KG';
    if ((u === 'KG' || u === 'LITRO') && p > 200) add('atencao', null, `Insumo "${ins.nome}": ${fmtMoeda(p)}/${u.toLowerCase()} — conferir fator de conversão do item.`);
    if (u === 'UND' && p > 150) add('atencao', null, `Insumo "${ins.nome}": ${fmtMoeda(p)}/un — conferir fator de conversão do item.`);
  }
  return achados;
}

function abrirRelatorioAuditoriaFichas() {
  const achados = auditarFichas(fichas, insumos);
  const cont = { erro: 0, atencao: 0, info: 0 };
  for (const a of achados) cont[a.nivel]++;
  if (!achados.length) { showToast('✅ Nenhuma discrepância encontrada nas fichas', 'success'); return; }

  const w = window.open('', '_blank');
  if (!w) { showToast('⚠ O navegador bloqueou a janela do relatório', 'error'); return; }

  const rotulo = { erro: '🔴 Erros', atencao: '🟡 Atenção', info: '⚪ Informativo' };
  const desc = { erro: 'Quase certo que está errado — corrigir.', atencao: 'Pode estar certo, mas vale conferir.', info: 'Cadastro incompleto, sem impacto no custo.' };
  let corpo = '';
  for (const nivel of ['erro', 'atencao', 'info']) {
    const doNivel = achados.filter(a => a.nivel === nivel);
    if (!doNivel.length) continue;
    const grupos = {};
    for (const a of doNivel) (grupos[a.fichaNome] = grupos[a.fichaNome] || []).push(a.msg);
    corpo += `<h2 class="${nivel}">${rotulo[nivel]} (${doNivel.length}) <span>${desc[nivel]}</span></h2>`;
    for (const nome of Object.keys(grupos).sort((x, y) => x.localeCompare(y, 'pt-BR'))) {
      corpo += `<div class="ficha"><b>${escHtml(nome)}</b><ul>${grupos[nome].map(m => `<li>${escHtml(m)}</li>`).join('')}</ul></div>`;
    }
  }
  const hoje = new Date().toLocaleDateString('pt-BR');
  w.document.write(`<html><head><title>Auditoria de Fichas — Peixaria Primus</title><meta charset="utf-8">
    <style>
      @page { margin: 1cm; size: A4; }
      body { font-family: Arial, sans-serif; font-size: 12px; color: #222; max-width: 900px; margin: 0 auto; padding: 12px; }
      h1 { color: #7A1F38; font-size: 18px; margin-bottom: 2px; border-bottom: 2px solid #E9A93A; padding-bottom: 4px; }
      .sub { font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 12px; }
      .kpis { display: flex; gap: 10px; margin-bottom: 10px; }
      .kpi { flex: 1; border: 1px solid #e5e2da; border-radius: 8px; padding: 8px 10px; }
      .kpi .v { font-size: 20px; font-weight: 700; }
      h2 { font-size: 14px; margin: 18px 0 6px; padding: 6px 8px; border-radius: 6px; }
      h2 span { font-weight: 400; font-size: 11px; color: #555; margin-left: 6px; }
      h2.erro { background: #fdecec; color: #991b1b; } h2.atencao { background: #fff7e6; color: #854F0B; } h2.info { background: #f1efe8; color: #555; }
      .ficha { padding: 5px 8px; border-bottom: 1px solid #eee; page-break-inside: avoid; }
      .ficha ul { margin: 3px 0 0 18px; padding: 0; } .ficha li { margin: 1px 0; }
      .btn { background: #7A1F38; color: #fff; border: 0; border-radius: 6px; padding: 7px 14px; cursor: pointer; float: right; }
      @media print { .btn { display: none; } }
    </style></head><body>
    <button class="btn" onclick="window.print()">🖨️ Imprimir</button>
    <h1>🩺 Auditoria de Fichas Técnicas</h1>
    <div class="sub">Peixaria Primus · ${hoje} · ${fichas.length} fichas · ${insumos.length} insumos</div>
    <div class="kpis">
      <div class="kpi"><div>🔴 Erros</div><div class="v" style="color:#991b1b">${cont.erro}</div></div>
      <div class="kpi"><div>🟡 Atenção</div><div class="v" style="color:#854F0B">${cont.atencao}</div></div>
      <div class="kpi"><div>⚪ Info</div><div class="v" style="color:#555">${cont.info}</div></div>
    </div>
    ${corpo}
    <p style="font-size:10px;color:#888;margin-top:16px;font-style:italic">Regras: quantidade por porção (UND &gt; 5, kg/L &gt; 3), balanço de massa (rendimento entre 0,3× e 3× os ingredientes), CMV fora de 8–60%, FC fora de 0,20–1,20, preço de insumo &gt; R$200/kg·L ou &gt; R$150/un, ingredientes sem insumo/preço/quantidade, duplicados, porção maior que o rendimento.</p>
    </body></html>`);
  w.document.close();
}

async function tratarPreencherPessoasFichas() {
  let pessoas = {};
  try {
    pessoas = await getPessoasPorProduto();
  } catch (e) {
    showToast('⚠ Não consegui ler as pessoas por produto', 'error');
    return;
  }

  // Só pratos ainda SEM o campo preenchido, que tenham número no cardápio.
  // Não sobrescreve quem você já ajustou na mão.
  const alvo = [];
  for (const f of fichas) {
    if (f.ehPrePreparo) continue;
    if (f.pessoasServidas != null) continue;
    const chave = (f.nomeNoPDV || f.nome || '').trim().toUpperCase();
    const n = pessoas[chave];
    if (n > 0) alvo.push({ id: f.id, nome: f.nome, n });
  }

  if (!alvo.length) {
    showToast('Nada a preencher — pratos já têm pessoas ou não estão no cardápio', 'success');
    return;
  }

  const msg = `Preencher ${alvo.length} ficha(s) com o número de pessoas do cardápio?\n\n`
    + alvo.slice(0, 15).map(x => `${x.nome} → ${x.n}`).join('\n')
    + (alvo.length > 15 ? `\n… e mais ${alvo.length - 15}` : '')
    + `\n\nSó mexe nas que estão sem o campo preenchido.`;
  if (!confirm(msg)) return;

  let ok = 0, erros = 0;
  for (const x of alvo) {
    try {
      await atualizarFicha(x.id, { pessoasServidas: x.n });
      ok++;
    } catch (e) {
      console.error('[preencherPessoas]', x.nome, e);
      erros++;
    }
  }
  showToast(`✓ ${ok} ficha(s) preenchida(s)` + (erros ? ` · ${erros} com erro` : ''), erros ? 'error' : 'success');
  renderFichas();
}

function renderFichas() {
  const el = $('list-fichas');
  $('stat-fichas-total').textContent = fichas.length;
  const pratos = fichas.filter(f => !f.ehPrePreparo).length;
  const pp = fichas.filter(f => f.ehPrePreparo).length;
  $('stat-fichas-pratos').textContent = pratos;
  $('stat-fichas-pp').textContent = pp;

  let filtradas = fichas;
  if (filtroFichas === 'pratos') filtradas = filtradas.filter(f => !f.ehPrePreparo);
  if (filtroFichas === 'pp') filtradas = filtradas.filter(f => f.ehPrePreparo);

  if (searchFichas) {
    const t = searchFichas.toLowerCase();
    filtradas = filtradas.filter(f => (f.nome || '').toLowerCase().includes(t));
  }

  if (!fichas.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">📋</div>
      <div class="empty-state-text">Nenhuma ficha técnica cadastrada.<br>Clique em <strong>"+ Nova Ficha"</strong> para começar.</div>
    </div>`;
    return;
  }

  if (!filtradas.length) {
    el.innerHTML = `<div class="empty-msg">Nenhuma ficha encontrada${searchFichas ? ' para "<strong>' + escHtml(searchFichas) + '</strong>"' : ''}</div>`;
    $('search-fichas-clear').style.display = searchFichas ? 'block' : 'none';
    return;
  }

  const pendentesPreencher = fichas.filter(f => (f.ingredientes || []).length === 0).length;
  let html = '';
  if (pendentesPreencher > 0) {
    html += `<div style="background:#fde8e8;border:1px solid #f5b5b5;border-radius:8px;padding:10px 14px;margin-bottom:12px;font-size:13px;color:#791F1F">⚠ <strong>${pendentesPreencher} ficha(s) a preencher</strong> — ainda sem ingredientes. Clique no ✏️ para completar.</div>`;
  }
  for (const ficha of filtradas) {
    const custoReceita = calcularCustoReceita(ficha, insumos, fichas);
    const custoPorcao = calcularCustoPorPorcao(ficha, insumos, fichas);
    const cmv = calcularCMV(ficha, insumos, fichas);
    const cmvAlvo = obterCMVAlvoEfetivo(ficha, configPrecificacao);
    const precoSugerido = calcularPrecoSugerido(ficha, insumos, configPrecificacao, fichas);

    const badgePP = ficha.ehPrePreparo ? `<span class="insumo-badge pp">PRÉ-PREPARO</span>` : '';
    const nIngredientes = (ficha.ingredientes || []).length;
    const badgePend = nIngredientes === 0 ? `<span style="display:inline-block;background:#fde8e8;color:#791F1F;border:1px solid #f5b5b5;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:700;margin-left:6px">⚠ PENDENTE</span>` : '';

    // Cor do CMV
    let corCMV = 'var(--muted)';
    let textoCMV = '—';
    if (cmv !== null) {
      const pct = cmv * 100;
      textoCMV = pct.toFixed(1) + '%';
      const ratio = cmv / cmvAlvo;
      if (ratio < 0.80) corCMV = '#173404';      // verde
      else if (ratio < 1.0) corCMV = '#854F0B';   // amarelo
      else if (ratio < 1.2) corCMV = '#633806';   // âmbar
      else corCMV = '#791F1F';                    // vermelho
    }

    html += `<div class="ficha-card">`;
    html += `<div class="ficha-card-info">`;
    html += `<div class="ficha-card-nome">${escHtml(ficha.nome)} ${badgePP}${badgePend}</div>`;

    // Meta: rendimento + número de porções (se aplicável)
    const nPorcoes = calcularNumeroPorcoes(ficha);
    const unidade = ficha.unidadeRendimento || 'KG';
    let metaTxt = `Rende ${ficha.rendimento} ${escHtml(unidade)}`;
    if (unidade !== 'PORCOES') {
      const tam = parseFloat(ficha.tamanhoPorcao);
      if (!isNaN(tam) && tam > 0) {
        const nFmt = nPorcoes >= 10 ? Math.round(nPorcoes) : (Math.round(nPorcoes * 10) / 10);
        metaTxt += ` ≈ ${nFmt} porções`;
      } else {
        metaTxt += ` ⚠ tamanho da porção não definido`;
      }
    }
    html += `<div class="ficha-card-meta">${metaTxt} · ${nIngredientes} ingrediente(s)</div>`;

    html += `<div class="ficha-card-stats">`;
    html += `<span class="ficha-card-stat">Receita: <strong>${fmtMoeda(custoReceita)}</strong></span>`;
    html += `<span class="ficha-card-stat">Porção: <strong>${fmtMoeda(custoPorcao)}</strong></span>`;
    if ((ficha.precoVenda || 0) > 0) {
      html += `<span class="ficha-card-stat">Cardápio: <strong>${fmtMoeda(ficha.precoVenda)}</strong></span>`;
    }
    if (precoSugerido > 0) {
      html += `<span class="ficha-card-stat">Sugerido: <strong>${fmtMoeda(precoSugerido)}</strong></span>`;
    }
    html += `</div>`;
    html += `</div>`;
    html += `<div class="ficha-card-cmv" style="color:${corCMV}">CMV<br>${textoCMV}</div>`;
    html += `<span class="item-actions">`;
    html += `<button class="icon-btn" data-action="imprimir-ficha" data-ficha-id="${ficha.id}" title="Imprimir ficha" style="color:#7A1F38">📄</button>`;
    html += `<button class="icon-btn edit" data-action="editar-ficha" data-ficha-id="${ficha.id}" title="Editar">✏️</button>`;
    html += `<button class="icon-btn danger" data-action="remover-ficha" data-ficha-id="${ficha.id}" title="Remover">×</button>`;
    html += `</span>`;
    html += `</div>`;
  }

  el.innerHTML = html;
  $('search-fichas-clear').style.display = searchFichas ? 'block' : 'none';
}

// --- MODAL: abre/edita/cria ---

function abrirModalFicha(fichaId = null) {
  fichaEditandoId = fichaId;

  if (fichaId) {
    const f = fichas.find(x => x.id === fichaId);
    if (!f) {
      showToast('⚠ Ficha não encontrada', 'error');
      return;
    }
    $('modal-ficha-title').textContent = '✏️ Editar Ficha Técnica';
    fichaEmEdicao = {
      nome: f.nome || '',
      nomeNoPDV: f.nomeNoPDV || '',
      rendimento: f.rendimento ?? 1,
      unidadeRendimento: f.unidadeRendimento || 'KG',
      tamanhoPorcao: f.tamanhoPorcao ?? null,
      rendimentoUnidadeDisplay: f.rendimentoUnidadeDisplay || null,
      tamanhoPorcaoUnidadeDisplay: f.tamanhoPorcaoUnidadeDisplay || null,
      precoVenda: f.precoVenda ?? 0,
      cmvAlvoCustom: f.cmvAlvoCustom ?? null,
      ehPrePreparo: !!f.ehPrePreparo,
      pessoasServidas: f.pessoasServidas ?? null,
      ingredientes: JSON.parse(JSON.stringify(f.ingredientes || [])),
      tempoPreparo: f.tempoPreparo || '',
      modoPreparo: f.modoPreparo || '',
      observacoes: f.observacoes || ''
    };
    $('ficha-id').value = fichaId;
  } else {
    $('modal-ficha-title').textContent = '📋 Nova Ficha Técnica';
    fichaEmEdicao = {
      nome: '',
      nomeNoPDV: '',
      rendimento: 1,
      unidadeRendimento: 'KG',
      tamanhoPorcao: null,
      rendimentoUnidadeDisplay: null,
      tamanhoPorcaoUnidadeDisplay: null,
      precoVenda: 0,
      cmvAlvoCustom: null,
      ehPrePreparo: false,
      pessoasServidas: null,
      ingredientes: [],
      tempoPreparo: '',
      modoPreparo: '',
      observacoes: ''
    };
    $('ficha-id').value = '';
  }

  // Popular UI com dados
  $('ficha-nome').value = fichaEmEdicao.nome;
  $('ficha-nome-pdv').value = fichaEmEdicao.nomeNoPDV;
  $('ficha-unidade-rendimento').value = fichaEmEdicao.unidadeRendimento;

  // Rendimento total: converte base -> display conforme preferencia
  const unidBaseRend = fichaEmEdicao.unidadeRendimento || 'KG';
  const dispRend = displayInicial(unidBaseRend, fichaEmEdicao.rendimentoUnidadeDisplay, fichaEmEdicao.rendimento > 0);
  popularSelectUnidadeDisplay($('ficha-rendimento-display'), unidBaseRend, dispRend);
  fichaEmEdicao.rendimentoUnidadeDisplay = dispRend;
  $('ficha-rendimento').value = (fichaEmEdicao.rendimento > 0)
    ? converterParaDisplay(fichaEmEdicao.rendimento, dispRend)
    : '';

  // Tamanho da porcao: converte base -> display conforme preferencia
  // (o <select> de tamanho e populado por atualizarVisibilidadeTamanhoPorcao, logo abaixo)
  const temTam = (fichaEmEdicao.tamanhoPorcao != null && fichaEmEdicao.tamanhoPorcao > 0);
  const dispTam = displayInicial(unidBaseRend, fichaEmEdicao.tamanhoPorcaoUnidadeDisplay, temTam);
  fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = dispTam;
  $('ficha-tamanho-porcao').value = temTam
    ? converterParaDisplay(fichaEmEdicao.tamanhoPorcao, dispTam)
    : '';
  $('ficha-preco-venda').value = fichaEmEdicao.precoVenda || '';
  $('ficha-cmv-custom').value = fichaEmEdicao.cmvAlvoCustom != null ? Math.round(fichaEmEdicao.cmvAlvoCustom * 100) : '';
  $('ficha-eh-pp').checked = fichaEmEdicao.ehPrePreparo;
  $('ficha-pessoas-servidas').value = fichaEmEdicao.pessoasServidas != null ? fichaEmEdicao.pessoasServidas : '';
  atualizarVisibilidadePessoas();
  $('ficha-tempo-preparo').value = fichaEmEdicao.tempoPreparo;
  $('ficha-modo-preparo').value = fichaEmEdicao.modoPreparo;
  $('ficha-observacoes').value = fichaEmEdicao.observacoes;
  $('ficha-error').classList.remove('show');
  $('ficha-error').textContent = '';

  atualizarVisibilidadeTamanhoPorcao();
  renderIngredientesModal();
  atualizarPainelPrecificacao();

  $('modal-ficha').classList.add('show');
  setTimeout(() => $('ficha-nome').focus(), 100);
}

function fecharModalFicha() {
  $('modal-ficha').classList.remove('show');
  fichaEditandoId = null;
  fichaEmEdicao = null;
}

// Atualiza o bloco "Tamanho da Porção": esconde se unidade é PORCOES,
// e atualiza a label dinâmica (KG/L/und) ao lado do input
function atualizarVisibilidadePessoas() {
  const bloco = document.getElementById('bloco-pessoas-servidas');
  if (!bloco) return;
  // Só pratos servem pessoas; em pré-preparo o campo não aparece
  bloco.style.display = $('ficha-eh-pp').checked ? 'none' : 'block';
}

function atualizarVisibilidadeTamanhoPorcao() {
  if (!fichaEmEdicao) return;
  const bloco = $('bloco-tamanho-porcao');
  const rendeInfo = $('ficha-rende-info');
  const unidade = fichaEmEdicao.unidadeRendimento || 'KG';

  if (unidade === 'PORCOES') {
    // Receita já está em porções: não precisa de tamanho de porção
    bloco.style.display = 'none';
    return;
  }

  bloco.style.display = 'block';

  // Select de unidade de exibicao ao lado do input (g/kg, ml/L, un)
  const prefTam = (fichaEmEdicao.tamanhoPorcaoUnidadeDisplay && displayValidoPara(unidade, fichaEmEdicao.tamanhoPorcaoUnidadeDisplay))
    ? fichaEmEdicao.tamanhoPorcaoUnidadeDisplay
    : displayInicial(unidade, null, (fichaEmEdicao.tamanhoPorcao != null && fichaEmEdicao.tamanhoPorcao > 0));
  const dispTamEfetivo = popularSelectUnidadeDisplay($('ficha-tamanho-porcao-display'), unidade, prefTam);
  fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = dispTamEfetivo;

  // Calcula e exibe "Rende ≈ N porções"
  const rendimento = parseFloat(fichaEmEdicao.rendimento) || 0;
  const tamanho = parseFloat(fichaEmEdicao.tamanhoPorcao) || 0;
  if (rendimento > 0 && tamanho > 0) {
    const n = rendimento / tamanho;
    const nFormatado = n >= 100 ? Math.round(n) : (Math.round(n * 10) / 10);
    rendeInfo.textContent = `→ Rende ≈ ${nFormatado} porções`;
    rendeInfo.style.color = '#173404';
  } else {
    rendeInfo.textContent = '→ Informe o tamanho';
    rendeInfo.style.color = '#888780';
  }
}

// --- RENDER de ingredientes (cards) ---

function renderIngredientesModal() {
  const el = $('ingredientes-container');
  if (!fichaEmEdicao) return;

  const ings = fichaEmEdicao.ingredientes || [];

  if (!ings.length) {
    el.innerHTML = `<div style="padding:16px;text-align:center;color:var(--muted);font-size:12px;background:#fafaf9;border-radius:8px">
      Nenhum ingrediente adicionado.<br>
      <span style="font-size:11px">Clique em "+ Adicionar ingrediente" para começar.</span>
    </div>`;
    return;
  }

  // Pré-calcula listas ordenadas pra reusar em todas as linhas
  const insumosOrdenados = [...insumos].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  // Pré-preparos disponíveis = todas as fichas exceto a ficha atual (e que não criem loop)
  const prePreparosDisponiveis = fichas
    .filter(f => {
      if (!f.ehPrePreparo) return false;
      if (fichaEditandoId && f.id === fichaEditandoId) return false;  // não pode usar a si mesmo
      // Verifica loop (se a ficha atual for usada na árvore deste pré-preparo)
      if (fichaEditandoId && verificarDependenciaCircular(fichaEditandoId, f.id, fichas)) return false;
      return true;
    })
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));

  let html = '';
  for (let i = 0; i < ings.length; i++) {
    const ing = ings[i];
    const tipo = ing.tipo || 'insumo';
    const calc = calcularCustoIngrediente(ing, insumos, fichas);
    const invalidoCls = !calc.encontrado ? ' invalido' : '';
    const semPreco = calc.encontrado && calc.precoUnitario <= 0;

    html += `<div class="ingrediente-card${invalidoCls}" data-idx="${i}">`;
    html += `<div class="ingrediente-header">`;

    // Nome + badge de tipo
    let nomeMostrado = '⚠ Não selecionado';
    let badgeTipo = '';
    if (calc.encontrado) {
      nomeMostrado = '✓ ' + escHtml(calc.insumoNome);
      if (tipo === 'ficha') {
        badgeTipo = ' <span style="background:#FAC775;color:#854F0B;font-size:9px;font-weight:700;padding:1px 6px;border-radius:4px;margin-left:4px;letter-spacing:0.3px;text-transform:uppercase">Pré-preparo</span>';
      }
    }
    html += `<span class="ingrediente-nome">${nomeMostrado}${badgeTipo}</span>`;
    html += `<button class="icon-btn danger" data-action="remover-ing" data-idx="${i}" title="Remover ingrediente">×</button>`;
    html += `</div>`;

    html += `<div class="ingrediente-row">`;
    // Select unificado: insumos + pré-preparos
    // Valor combinado: "ins:ID" ou "ff:ID"
    html += `<div class="field" style="flex:2;min-width:160px"><label>Insumo ou pré-preparo</label>`;
    html += `<select data-action="update-ing-select" data-idx="${i}">`;
    html += `<option value="">— Selecione —</option>`;

    // Grupo: Insumos
    if (insumosOrdenados.length > 0) {
      html += `<optgroup label="📦 Insumos">`;
      for (const ins of insumosOrdenados) {
        const selecionado = (tipo === 'insumo' && ing.insumoId === ins.id) ? ' selected' : '';
        html += `<option value="ins:${ins.id}"${selecionado}>${escHtml(ins.nome)} (${escHtml(ins.unidade || 'KG')})</option>`;
      }
      html += `</optgroup>`;
    }

    // Grupo: Pré-preparos
    if (prePreparosDisponiveis.length > 0) {
      html += `<optgroup label="🍳 Pré-preparos">`;
      for (const f of prePreparosDisponiveis) {
        const selecionado = (tipo === 'ficha' && ing.fichaId === f.id) ? ' selected' : '';
        const custoUnit = calcularCustoPorUnidadeFicha(f, fichas, insumos);
        const semCustoTag = custoUnit <= 0 ? ' ⚠ sem custo' : '';
        const labelExtra = custoUnit > 0 ? ` — ${fmtMoeda(custoUnit)}/${f.unidadeRendimento || 'KG'}` : '';
        html += `<option value="ff:${f.id}"${selecionado}>${escHtml(f.nome)} (${escHtml(f.unidadeRendimento || 'KG')})${labelExtra}${semCustoTag}</option>`;
      }
      html += `</optgroup>`;
    }

    html += `</select></div>`;

    // Peso líquido + unidade de exibição (g/kg, ml/L, un)
    const unidadeBaseIng = calc.encontrado ? calc.unidade : null;
    let dispIng = ing.pesoLiquidoUnidadeDisplay;
    if (unidadeBaseIng) {
      if (!dispIng || !displayValidoPara(unidadeBaseIng, dispIng)) {
        dispIng = displayInicial(unidadeBaseIng, null, (parseFloat(ing.pesoLiquido) || 0) > 0);
      }
      ing.pesoLiquidoUnidadeDisplay = dispIng; // estabiliza no objeto
    }
    const pesoVal = (unidadeBaseIng && (parseFloat(ing.pesoLiquido) || 0) > 0)
      ? converterParaDisplay(ing.pesoLiquido, dispIng)
      : ((parseFloat(ing.pesoLiquido) || 0) > 0 ? ing.pesoLiquido : '');

    html += `<div class="field" style="max-width:120px"><label>Peso líquido</label>`;
    html += `<input type="number" inputmode="decimal" min="0" step="any" value="${pesoVal}" placeholder="0" data-action="update-ing-peso" data-idx="${i}">`;
    html += `</div>`;

    if (unidadeBaseIng) {
      const optsIng = opcoesUnidadeDisplay(unidadeBaseIng);
      html += `<div class="field" style="max-width:72px"><label>Un.</label>`;
      html += `<select data-action="update-ing-unidade" data-idx="${i}">`;
      html += optsIng.map(o => `<option value="${o.v}"${o.v === dispIng ? ' selected' : ''}>${o.t}</option>`).join('');
      html += `</select></div>`;
    }
    html += `</div>`;

    if (calc.encontrado) {
      html += `<div class="ingrediente-info-calc">`;
      html += `<span>FC: <strong>${calc.fc.toFixed(2)}</strong></span>`;
      html += `<span>Peso bruto: <strong>${calc.pesoBruto.toFixed(3)} ${escHtml(calc.unidade)}</strong></span>`;
      html += `<span>Preço unit.: <strong>${semPreco ? '⚠ sem preço' : fmtMoeda(calc.precoUnitario) + '/' + escHtml(calc.unidade)}</strong></span>`;
      html += `<span>Custo: <strong>${fmtMoeda(calc.custoIngrediente)}</strong></span>`;
      html += `</div>`;
    }

    html += `</div>`;
  }

  el.innerHTML = html;
}

function adicionarIngrediente() {
  if (!fichaEmEdicao) return;
  // Insere no topo (unshift) ao invés de no fim (push)
  // Agiliza criar fichas grandes: o botão "+ Adicionar" fica sempre acima do último adicionado
  fichaEmEdicao.ingredientes.unshift({ tipo: 'insumo', insumoId: '', fichaId: '', pesoLiquido: 0, pesoLiquidoUnidadeDisplay: null });
  renderIngredientesModal();
  atualizarPainelPrecificacao();
}

function removerIngrediente(idx) {
  if (!fichaEmEdicao) return;
  fichaEmEdicao.ingredientes.splice(idx, 1);
  renderIngredientesModal();
  atualizarPainelPrecificacao();
}

function atualizarIngredienteSelecionado(idx, valorSelecionado) {
  if (!fichaEmEdicao || !fichaEmEdicao.ingredientes[idx]) return;

  if (!valorSelecionado) {
    // Limpa: nem insumo nem ficha
    fichaEmEdicao.ingredientes[idx].tipo = 'insumo';
    fichaEmEdicao.ingredientes[idx].insumoId = '';
    fichaEmEdicao.ingredientes[idx].fichaId = '';
  } else if (valorSelecionado.startsWith('ins:')) {
    // É insumo
    fichaEmEdicao.ingredientes[idx].tipo = 'insumo';
    fichaEmEdicao.ingredientes[idx].insumoId = valorSelecionado.substring(4);
    fichaEmEdicao.ingredientes[idx].fichaId = '';
  } else if (valorSelecionado.startsWith('ff:')) {
    // É pré-preparo (ficha)
    const fichaId = valorSelecionado.substring(3);

    // Validação de loop circular (caso usuário burle o filtro do dropdown)
    if (fichaEditandoId && verificarDependenciaCircular(fichaEditandoId, fichaId, fichas)) {
      showToast('⚠ Não é possível usar este pré-preparo (criaria dependência circular)', 'error');
      renderIngredientesModal();
      return;
    }

    fichaEmEdicao.ingredientes[idx].tipo = 'ficha';
    fichaEmEdicao.ingredientes[idx].fichaId = fichaId;
    fichaEmEdicao.ingredientes[idx].insumoId = '';
  }

  // Ao (re)selecionar insumo/pré-preparo, reseta a unidade de exibição pro padrão
  // da nova unidade base (ex: trocar KG->LITRO faz g virar ml). Peso base é mantido.
  const calcSel = calcularCustoIngrediente(fichaEmEdicao.ingredientes[idx], insumos, fichas);
  fichaEmEdicao.ingredientes[idx].pesoLiquidoUnidadeDisplay = calcSel.encontrado
    ? unidadeDisplayPadrao(calcSel.unidade)
    : null;

  renderIngredientesModal();
  atualizarPainelPrecificacao();
}

// Muda só a unidade de exibição de um ingrediente (peso base é mantido).
// Reconverte o valor visível do input sem re-renderizar o card inteiro.
function atualizarIngredienteUnidadeDisplay(idx, novoDisplay) {
  if (!fichaEmEdicao || !fichaEmEdicao.ingredientes[idx]) return;
  const ing = fichaEmEdicao.ingredientes[idx];
  ing.pesoLiquidoUnidadeDisplay = novoDisplay;
  const card = document.querySelector(`.ingrediente-card[data-idx="${idx}"]`);
  if (card) {
    const inp = card.querySelector('[data-action="update-ing-peso"]');
    if (inp) {
      inp.value = (parseFloat(ing.pesoLiquido) || 0) > 0
        ? converterParaDisplay(ing.pesoLiquido, novoDisplay)
        : '';
    }
  }
  atualizarPainelPrecificacao();
}

function atualizarIngredientePeso(idx, pesoDisplay) {
  if (!fichaEmEdicao || !fichaEmEdicao.ingredientes[idx]) return;
  const ing = fichaEmEdicao.ingredientes[idx];
  const disp = ing.pesoLiquidoUnidadeDisplay || 'g';
  ing.pesoLiquido = converterParaBase(pesoDisplay, disp);
  // Não re-renderiza tudo (preserva foco), só recalcula
  const card = document.querySelector(`.ingrediente-card[data-idx="${idx}"]`);
  if (card) {
    const calc = calcularCustoIngrediente(fichaEmEdicao.ingredientes[idx], insumos, fichas);
    const infoEl = card.querySelector('.ingrediente-info-calc');
    if (infoEl && calc.encontrado) {
      const semPreco = calc.precoUnitario <= 0;
      infoEl.innerHTML = `
        <span>FC: <strong>${calc.fc.toFixed(2)}</strong></span>
        <span>Peso bruto: <strong>${calc.pesoBruto.toFixed(3)} ${escHtml(calc.unidade)}</strong></span>
        <span>Preço unit.: <strong>${semPreco ? '⚠ sem preço' : fmtMoeda(calc.precoUnitario) + '/' + escHtml(calc.unidade)}</strong></span>
        <span>Custo: <strong>${fmtMoeda(calc.custoIngrediente)}</strong></span>
      `;
    }
  }
  atualizarPainelPrecificacao();
}

// --- PAINEL DE PRECIFICAÇÃO (3 caixinhas + gauge) ---

function atualizarPainelPrecificacao() {
  if (!fichaEmEdicao) return;

  const custoReceita = calcularCustoReceita(fichaEmEdicao, insumos, fichas);
  const custoPorcao = calcularCustoPorPorcao(fichaEmEdicao, insumos, fichas);
  const cmv = calcularCMV(fichaEmEdicao, insumos, fichas);
  const cmvAlvo = obterCMVAlvoEfetivo(fichaEmEdicao, configPrecificacao);
  const precoSugerido = calcularPrecoSugerido(fichaEmEdicao, insumos, configPrecificacao, fichas);
  const nPorcoes = calcularNumeroPorcoes(fichaEmEdicao);

  $('painel-custo-receita').textContent = fmtMoeda(custoReceita);
  $('painel-custo-porcao').textContent = fmtMoeda(custoPorcao);

  // Mostra quantas porções a receita rende (no sublabel da caixinha)
  const nPorcoesEl = $('painel-n-porcoes');
  if (nPorcoesEl) {
    const unidade = fichaEmEdicao.unidadeRendimento || 'KG';
    const tamanho = parseFloat(fichaEmEdicao.tamanhoPorcao);
    if (unidade === 'PORCOES') {
      const nFmt = nPorcoes >= 10 ? Math.round(nPorcoes) : (Math.round(nPorcoes * 10) / 10);
      nPorcoesEl.textContent = `Rende ${nFmt} porções`;
    } else if (!isNaN(tamanho) && tamanho > 0) {
      const nFmt = nPorcoes >= 10 ? Math.round(nPorcoes) : (Math.round(nPorcoes * 10) / 10);
      nPorcoesEl.textContent = `Rende ≈ ${nFmt} porções`;
    } else {
      nPorcoesEl.textContent = '⚠ Informe o tamanho da porção';
      nPorcoesEl.style.color = '#791F1F';
    }
    if (nPorcoesEl.textContent.startsWith('Rende')) {
      nPorcoesEl.style.color = '#888780';
    }
  }

  $('painel-preco-sugerido').textContent = fmtMoeda(precoSugerido);

  // Método label
  const metodoLabels = {
    cmv_alvo: 'via CMV alvo',
    markup: 'via Markup',
    margem: 'via Margem'
  };
  $('painel-metodo').textContent = metodoLabels[configPrecificacao.metodo] || 'via CMV alvo';

  // Gauge CMV
  desenharGaugeCMV(cmv, cmvAlvo);
}

function desenharGaugeCMV(cmv, cmvAlvo) {
  const arc = $('painel-gauge-arc');
  const needle = $('painel-gauge-needle');
  const valor = $('painel-cmv-valor');
  const alvoEl = $('painel-cmv-alvo');

  alvoEl.textContent = 'Alvo: ' + Math.round(cmvAlvo * 100) + '%';

  if (cmv === null || cmv <= 0) {
    arc.setAttribute('d', '');
    arc.setAttribute('stroke', '#888780');
    needle.setAttribute('x2', '80');
    needle.setAttribute('y2', '80');
    needle.setAttribute('stroke', '#444441');
    valor.textContent = '—';
    valor.style.color = '#888780';
    return;
  }

  const ratio = cmv / cmvAlvo;
  // Mapeia: 0% do alvo = ângulo 180° (esquerda), 200% do alvo = 0° (direita)
  // ratio 1.0 = meio (90°)
  // limita ratio entre 0 e 2 pra não passar do arco
  const ratioLimitado = Math.max(0, Math.min(2, ratio));
  // ângulo: começa em 180° (esq), termina em 0° (dir)
  // ratio 0.0 → 180°, ratio 1.0 → 90°, ratio 2.0 → 0°
  const angulo = 180 - (ratioLimitado / 2) * 180;
  const anguloRad = angulo * Math.PI / 180;

  // Centro do gauge: (80, 80), raio: 60
  const cx = 80, cy = 80, r = 60;
  const px = cx + r * Math.cos(Math.PI - anguloRad);
  const py = cy - r * Math.sin(Math.PI - anguloRad);

  // Arc path: do ponto inicial (esquerda) até o ponto atual
  const startX = 20, startY = 80;
  const largeArc = (180 - angulo) > 180 ? 1 : 0;
  const arcPath = `M ${startX} ${startY} A ${r} ${r} 0 ${largeArc} 1 ${px.toFixed(2)} ${py.toFixed(2)}`;
  arc.setAttribute('d', arcPath);

  // Cor segundo o ratio
  let corArco, corNeedle, corTexto;
  if (ratio < 0.80) {
    corArco = '#639922'; corNeedle = '#173404'; corTexto = '#173404';
  } else if (ratio < 1.0) {
    corArco = '#FAC775'; corNeedle = '#854F0B'; corTexto = '#854F0B';
  } else if (ratio < 1.2) {
    corArco = '#EF9F27'; corNeedle = '#633806'; corTexto = '#633806';
  } else {
    corArco = '#E24B4A'; corNeedle = '#791F1F'; corTexto = '#791F1F';
  }

  arc.setAttribute('stroke', corArco);

  // Posição do ponteiro: centro até o ponto (px, py)
  needle.setAttribute('x2', px.toFixed(2));
  needle.setAttribute('y2', py.toFixed(2));
  needle.setAttribute('stroke', corNeedle);

  valor.textContent = (cmv * 100).toFixed(1) + '%';
  valor.style.color = corTexto;
}

// --- SALVAR ficha ---

async function salvarFicha() {
  if (!fichaEmEdicao) return;

  // Lê o estado atual da UI
  fichaEmEdicao.nome = $('ficha-nome').value.trim();
  fichaEmEdicao.nomeNoPDV = $('ficha-nome-pdv').value.trim();
  fichaEmEdicao.unidadeRendimento = $('ficha-unidade-rendimento').value;
  fichaEmEdicao.precoVenda = parseFloat($('ficha-preco-venda').value) || 0;

  // Rendimento total: converte da unidade de exibição pra base (kg/L/und)
  const dispRendSalvar = $('ficha-rendimento-display')
    ? $('ficha-rendimento-display').value
    : unidadeDisplayPadrao(fichaEmEdicao.unidadeRendimento);
  fichaEmEdicao.rendimentoUnidadeDisplay = dispRendSalvar;
  const rendDispVal = parseFloat($('ficha-rendimento').value);
  fichaEmEdicao.rendimento = (!isNaN(rendDispVal) && rendDispVal > 0)
    ? converterParaBase(rendDispVal, dispRendSalvar)
    : 1;

  // Tamanho da porção: só se aplica quando unidade NÃO é PORCOES
  if (fichaEmEdicao.unidadeRendimento === 'PORCOES') {
    fichaEmEdicao.tamanhoPorcao = null;
    fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = null;
  } else {
    const dispTamSalvar = $('ficha-tamanho-porcao-display')
      ? $('ficha-tamanho-porcao-display').value
      : unidadeDisplayPadrao(fichaEmEdicao.unidadeRendimento);
    fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = dispTamSalvar;
    const tamDispVal = parseFloat($('ficha-tamanho-porcao').value);
    fichaEmEdicao.tamanhoPorcao = (!isNaN(tamDispVal) && tamDispVal > 0)
      ? converterParaBase(tamDispVal, dispTamSalvar)
      : null;
  }

  const cmvCustomPct = parseFloat($('ficha-cmv-custom').value);
  fichaEmEdicao.cmvAlvoCustom = isNaN(cmvCustomPct) ? null : (cmvCustomPct / 100);

  fichaEmEdicao.ehPrePreparo = $('ficha-eh-pp').checked;
  const pessoasStr = ($('ficha-pessoas-servidas').value || '').trim().replace(',', '.');
  const pessoasNum = parseFloat(pessoasStr);
  fichaEmEdicao.pessoasServidas = (fichaEmEdicao.ehPrePreparo || isNaN(pessoasNum) || pessoasNum <= 0) ? null : pessoasNum;
  fichaEmEdicao.tempoPreparo = $('ficha-tempo-preparo').value.trim();
  fichaEmEdicao.modoPreparo = $('ficha-modo-preparo').value.trim();
  fichaEmEdicao.observacoes = $('ficha-observacoes').value.trim();

  const err = $('ficha-error');

  if (!fichaEmEdicao.nome) {
    err.textContent = 'Nome da ficha é obrigatório';
    err.classList.add('show');
    return;
  }
  if (fichaEmEdicao.rendimento <= 0) {
    err.textContent = 'Rendimento deve ser maior que zero';
    err.classList.add('show');
    return;
  }
  // Verifica duplicado
  const dup = fichas.find(f =>
    f.nome.toLowerCase() === fichaEmEdicao.nome.toLowerCase() && f.id !== fichaEditandoId
  );
  if (dup) {
    err.textContent = 'Já existe uma ficha com esse nome';
    err.classList.add('show');
    return;
  }

  // Limpa ingredientes inválidos (sem insumoId nem fichaId)
  fichaEmEdicao.ingredientes = (fichaEmEdicao.ingredientes || [])
    .filter(i => {
      const tipo = i.tipo || 'insumo';
      if (tipo === 'ficha') return !!i.fichaId;
      return !!i.insumoId;
    })
    .map(i => {
      // Garante consistência dos campos por tipo (pesoLiquido já está em base kg/L/und)
      const tipo = i.tipo || 'insumo';
      const disp = i.pesoLiquidoUnidadeDisplay || null;
      if (tipo === 'ficha') {
        return { tipo: 'ficha', fichaId: i.fichaId, pesoLiquido: parseFloat(i.pesoLiquido) || 0, pesoLiquidoUnidadeDisplay: disp };
      }
      return { tipo: 'insumo', insumoId: i.insumoId, pesoLiquido: parseFloat(i.pesoLiquido) || 0, pesoLiquidoUnidadeDisplay: disp };
    });

  err.classList.remove('show');
  const btn = $('btn-ficha-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    let fichaIdSalva = fichaEditandoId;
    if (fichaEditandoId) {
      await atualizarFicha(fichaEditandoId, fichaEmEdicao);
      showToast(`✓ "${fichaEmEdicao.nome}" atualizada`, 'success');
    } else {
      fichaIdSalva = await criarFicha(fichaEmEdicao);
      showToast(`✓ Ficha "${fichaEmEdicao.nome}" criada`, 'success');
    }

    // Auto-vínculo: se preencheu nomeNoPDV, vincula todas as vendas com esse nome
    if (fichaEmEdicao.nomeNoPDV && fichaIdSalva) {
      try {
        const n = await autoVincularPorNomeNoPDV(fichaIdSalva, fichaEmEdicao.nomeNoPDV);
        if (n > 0) {
          showToast(`🔗 ${n} venda(s) vinculada(s) automaticamente`, 'success');
        }
      } catch (e) {
        console.warn('Auto-vínculo falhou:', e);
      }
    }

    fecharModalFicha();
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar Ficha';
  }
}

async function removerFicha(fichaId) {
  const f = fichas.find(x => x.id === fichaId);
  if (!f) return;

  if (!confirm(`Remover a ficha "${f.nome}"?`)) return;

  try {
    await deletarFicha(fichaId);
    showToast(`✓ "${f.nome}" removida`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// RELATÓRIO DE FICHAS TÉCNICAS (Ideia 2)
// ============================================================================

function renderRelatorioFichas() {
  const el = $('relatorio-tabela');

  // Resumo
  $('rel-total').textContent = fichas.length;
  const pratos = fichas.filter(f => !f.ehPrePreparo).length;
  $('rel-pratos').textContent = pratos;

  // CMV médio (só conta fichas com preço de venda)
  const fichasComPreco = fichas.filter(f => (f.precoVenda || 0) > 0);
  if (fichasComPreco.length === 0) {
    $('rel-cmv-medio').textContent = '—';
  } else {
    let somaCMV = 0;
    let count = 0;
    for (const f of fichasComPreco) {
      const cmv = calcularCMV(f, insumos, fichas);
      if (cmv !== null && cmv > 0) {
        somaCMV += cmv;
        count++;
      }
    }
    if (count === 0) {
      $('rel-cmv-medio').textContent = '—';
    } else {
      const cmvMedio = (somaCMV / count) * 100;
      $('rel-cmv-medio').textContent = cmvMedio.toFixed(1) + '%';
    }
  }

  // Data no rodapé de impressão
  const agora = new Date();
  $('print-data').textContent = `${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

  // Sem fichas?
  if (!fichas.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">📊</div>
      <div class="empty-state-text">Nenhuma ficha técnica cadastrada ainda.<br>Crie fichas em <strong>Cardápio → Fichas Técnicas</strong> e o relatório aparecerá aqui.</div>
    </div>`;
    return;
  }

  // Ordenar: pratos primeiro (por CMV decrescente — quem tem mais problema vai no topo), depois pré-preparos
  const ordenadas = [...fichas].sort((a, b) => {
    if (!!a.ehPrePreparo !== !!b.ehPrePreparo) {
      return a.ehPrePreparo ? 1 : -1;  // pratos primeiro
    }
    const cmvA = calcularCMV(a, insumos, fichas) ?? -1;
    const cmvB = calcularCMV(b, insumos, fichas) ?? -1;
    return cmvB - cmvA;  // maior CMV no topo
  });

  let html = '<table class="tabela-relatorio">';
  html += '<thead><tr>';
  html += '<th>Ficha</th>';
  html += '<th class="num">Rende</th>';
  html += '<th class="num">Ing.</th>';
  html += '<th class="num">Custo Receita</th>';
  html += '<th class="num">Custo / Porção</th>';
  html += '<th class="num">Preço Venda</th>';
  html += '<th class="num">CMV</th>';
  html += '<th class="num">CMV Alvo</th>';
  html += '<th class="num">Preço Sugerido</th>';
  html += '</tr></thead><tbody>';

  for (const ficha of ordenadas) {
    const custoReceita = calcularCustoReceita(ficha, insumos, fichas);
    const custoPorcao = calcularCustoPorPorcao(ficha, insumos, fichas);
    const cmv = calcularCMV(ficha, insumos, fichas);
    const cmvAlvo = obterCMVAlvoEfetivo(ficha, configPrecificacao);
    const precoSugerido = calcularPrecoSugerido(ficha, insumos, configPrecificacao, fichas);
    const nIng = (ficha.ingredientes || []).length;
    const unidadeAbrev = ficha.unidadeRendimento === 'PORCOES' ? 'porç.' : (ficha.unidadeRendimento || 'KG').toLowerCase();
    const nPorcoes = calcularNumeroPorcoes(ficha);

    // Texto da coluna "Rende": mostra rendimento + número de porções calculado
    let rendeTxt = `${ficha.rendimento || 1} ${escHtml(unidadeAbrev)}`;
    if (ficha.unidadeRendimento !== 'PORCOES') {
      const tam = parseFloat(ficha.tamanhoPorcao);
      if (!isNaN(tam) && tam > 0) {
        const nFmt = nPorcoes >= 10 ? Math.round(nPorcoes) : (Math.round(nPorcoes * 10) / 10);
        rendeTxt += `<br><span style="font-size:10px;color:var(--muted)">≈ ${nFmt} porções</span>`;
      }
    }

    // Cor do CMV
    let corCMV = '#888780';
    let textoCMV = '—';
    if (cmv !== null) {
      const pct = cmv * 100;
      textoCMV = pct.toFixed(1) + '%';
      const ratio = cmv / cmvAlvo;
      if (ratio < 0.80) corCMV = '#173404';      // verde
      else if (ratio < 1.0) corCMV = '#854F0B';   // amarelo
      else if (ratio < 1.2) corCMV = '#633806';   // âmbar
      else corCMV = '#791F1F';                    // vermelho
    }

    const tagPP = ficha.ehPrePreparo ? '<span class="pp-tag">PP</span>' : '';

    html += `<tr>`;
    html += `<td><strong>${escHtml(ficha.nome)}</strong>${tagPP}</td>`;
    html += `<td class="num">${rendeTxt}</td>`;
    html += `<td class="num">${nIng}</td>`;
    html += `<td class="num">${fmtMoeda(custoReceita)}</td>`;
    html += `<td class="num">${fmtMoeda(custoPorcao)}</td>`;
    html += `<td class="num">${(ficha.precoVenda || 0) > 0 ? fmtMoeda(ficha.precoVenda) : '—'}</td>`;
    html += `<td class="num cmv-cell" style="color:${corCMV}">${textoCMV}</td>`;
    html += `<td class="num">${Math.round(cmvAlvo * 100)}%</td>`;
    html += `<td class="num">${precoSugerido > 0 ? fmtMoeda(precoSugerido) : '—'}</td>`;
    html += `</tr>`;
  }

  html += '</tbody></table>';
  el.innerHTML = html;
}

// Função auxiliar: troca o document.title (que vira nome do PDF),
// espera a logo carregar, chama window.print() e restaura tudo
function executarImpressao(tituloDoArquivo, classeBody) {
  const tituloOriginal = document.title;

  // TROCA O TÍTULO IMEDIATAMENTE - antes de qualquer await
  // o navegador captura este valor quando window.print() é chamado
  document.title = tituloDoArquivo;

  // Aguarda a logo Primus terminar de carregar (necessário p/ imprimir com a imagem)
  const logoImg = document.querySelector('img[src="img/logo-primus.png"]');
  const aguardarLogo = new Promise((resolve) => {
    if (!logoImg || logoImg.complete) {
      resolve();
    } else {
      logoImg.addEventListener('load', resolve, { once: true });
      logoImg.addEventListener('error', resolve, { once: true });
      // Timeout de segurança: 2s
      setTimeout(resolve, 2000);
    }
  });

  aguardarLogo.then(() => {
    document.body.classList.add(classeBody);

    // Espera o próximo frame para garantir que o título já está renderizado
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        // Restaura título e remove classe após o diálogo de print fechar
        setTimeout(() => {
          document.title = tituloOriginal;
          document.body.classList.remove(classeBody);
        }, 1000);
      });
    });
  });
}

function imprimirRelatorio() {
  if (!fichas.length) {
    showToast('⚠ Cadastre fichas técnicas antes de imprimir', 'error');
    return;
  }
  // Re-renderiza pra garantir dados atualizados (e atualiza a data)
  renderRelatorioFichas();

  const dataFmt = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
  executarImpressao(`Relatorio de Fichas Tecnicas - ${dataFmt}`, 'printing-relatorio');
}

// ============================================================================
// IMPRESSÃO DE FICHA TÉCNICA INDIVIDUAL
// ============================================================================

function imprimirFichaIndividual(fichaId) {
  const ficha = fichas.find(f => f.id === fichaId);
  if (!ficha) {
    showToast('⚠ Ficha não encontrada', 'error');
    return;
  }

  // Calcula tudo
  const custoReceita = calcularCustoReceita(ficha, insumos, fichas);
  const custoPorcao = calcularCustoPorPorcao(ficha, insumos, fichas);
  const cmv = calcularCMV(ficha, insumos, fichas);
  const cmvAlvo = obterCMVAlvoEfetivo(ficha, configPrecificacao);
  const precoSugerido = calcularPrecoSugerido(ficha, insumos, configPrecificacao, fichas);
  const nPorcoes = calcularNumeroPorcoes(ficha);

  const unidade = ficha.unidadeRendimento || 'KG';
  const unidadeLower = unidade.toLowerCase();
  const tamanhoPorcao = parseFloat(ficha.tamanhoPorcao);

  // Cor do CMV
  let corCMV = '#444';
  let textoCMV = '—';
  if (cmv !== null) {
    textoCMV = (cmv * 100).toFixed(1) + '%';
    const ratio = cmv / cmvAlvo;
    if (ratio < 0.80) corCMV = '#173404';
    else if (ratio < 1.0) corCMV = '#854F0B';
    else if (ratio < 1.2) corCMV = '#633806';
    else corCMV = '#791F1F';
  }

  const nPorcoesFmt = nPorcoes >= 10 ? Math.round(nPorcoes) : (Math.round(nPorcoes * 10) / 10);

  // ----- Cabeçalho -----
  let html = '';
  html += `<div class="ficha-print-header">`;
  html += `<img src="img/logo-primus.png" alt="Primus Peixaria" class="ficha-print-logo" onerror="this.style.display='none'">`;
  html += `<div class="ficha-print-header-info">`;
  html += `<div class="ficha-print-empresa">PRIMUS PEIXARIA</div>`;
  html += `<div class="ficha-print-empresa-sub">Cuiabá - MT</div>`;
  html += `</div>`;
  html += `<div class="ficha-print-titulo-doc">FICHA TÉCNICA</div>`;
  html += `</div>`;

  // ----- Nome do prato -----
  const badgePP = ficha.ehPrePreparo ? '<span class="ficha-print-pp-badge">PRÉ-PREPARO</span>' : '';
  html += `<div class="ficha-print-nome">${escHtml(ficha.nome)}${badgePP}</div>`;

  // ----- Informações da receita -----
  html += `<div class="ficha-print-secao">`;
  html += `<div class="ficha-print-secao-titulo">📊 Informações da Receita</div>`;
  html += `<table class="ficha-print-infos"><tbody>`;
  html += `<tr><td>Rendimento total</td><td>${ficha.rendimento || 1} ${escHtml(unidade)}</td></tr>`;

  if (unidade !== 'PORCOES') {
    if (!isNaN(tamanhoPorcao) && tamanhoPorcao > 0) {
      html += `<tr><td>Tamanho da porção</td><td>${tamanhoPorcao} ${escHtml(unidade)} (≈ ${nPorcoesFmt} porções)</td></tr>`;
    } else {
      html += `<tr><td>Tamanho da porção</td><td><em style="color:#888">não definido</em></td></tr>`;
    }
  } else {
    html += `<tr><td>Número de porções</td><td>${nPorcoesFmt}</td></tr>`;
  }

  if ((ficha.precoVenda || 0) > 0) {
    html += `<tr><td>Preço de venda</td><td>${fmtMoeda(ficha.precoVenda)} <span style="color:#888;font-size:10px">(por porção)</span></td></tr>`;
  }
  if (ficha.tempoPreparo) {
    html += `<tr><td>Tempo de preparo</td><td>${escHtml(ficha.tempoPreparo)}</td></tr>`;
  }
  html += `</tbody></table>`;
  html += `</div>`;

  // ----- Ingredientes -----
  html += `<div class="ficha-print-secao">`;
  html += `<div class="ficha-print-secao-titulo">📋 Ingredientes</div>`;
  html += `<table class="ficha-print-ingredientes">`;
  html += `<thead><tr>`;
  html += `<th>Insumo</th>`;
  html += `<th class="num">Peso Líq.</th>`;
  html += `<th class="num">FC</th>`;
  html += `<th class="num">Peso Bruto</th>`;
  html += `<th class="num">Preço Unit.</th>`;
  html += `<th class="num">Custo</th>`;
  html += `</tr></thead><tbody>`;

  const ingredientes = ficha.ingredientes || [];
  if (!ingredientes.length) {
    html += `<tr><td colspan="6" style="text-align:center;color:#888;padding:12px">Nenhum ingrediente cadastrado</td></tr>`;
  } else {
    for (const ing of ingredientes) {
      const calc = calcularCustoIngrediente(ing, insumos, fichas);
      if (!calc.encontrado) {
        html += `<tr><td colspan="6" style="color:#791F1F">⚠ Insumo não encontrado</td></tr>`;
        continue;
      }
      const unidadeIng = calc.unidade || 'KG';
      html += `<tr>`;
      html += `<td>${escHtml(calc.insumoNome)}</td>`;
      html += `<td class="num">${(ing.pesoLiquido || 0).toFixed(3)} ${escHtml(unidadeIng)}</td>`;
      html += `<td class="num">${calc.fc.toFixed(2)}</td>`;
      html += `<td class="num">${calc.pesoBruto.toFixed(3)} ${escHtml(unidadeIng)}</td>`;
      html += `<td class="num">${calc.precoUnitario > 0 ? fmtMoeda(calc.precoUnitario) + '/' + escHtml(unidadeIng) : '<em style="color:#888">sem preço</em>'}</td>`;
      html += `<td class="num">${fmtMoeda(calc.custoIngrediente)}</td>`;
      html += `</tr>`;
    }
  }

  html += `</tbody><tfoot>`;
  html += `<tr><td colspan="5" style="text-align:right">CUSTO TOTAL DA RECEITA</td><td class="num">${fmtMoeda(custoReceita)}</td></tr>`;
  html += `<tr><td colspan="5" style="text-align:right">CUSTO POR PORÇÃO <span style="font-weight:400;color:#888;font-size:9px">(${nPorcoesFmt} porções)</span></td><td class="num">${fmtMoeda(custoPorcao)}</td></tr>`;
  html += `</tfoot></table>`;
  html += `</div>`;

  // ----- Análise Financeira (só se tiver preço de venda) -----
  if ((ficha.precoVenda || 0) > 0 && custoPorcao > 0) {
    const margemContrib = ficha.precoVenda - custoPorcao;
    const pctMargem = (margemContrib / ficha.precoVenda) * 100;

    html += `<div class="ficha-print-secao">`;
    html += `<div class="ficha-print-secao-titulo">💰 Análise Financeira</div>`;
    html += `<table class="ficha-print-infos"><tbody>`;
    html += `<tr><td>Preço de venda</td><td><strong>${fmtMoeda(ficha.precoVenda)}</strong></td></tr>`;
    html += `<tr><td>Custo por porção</td><td>${fmtMoeda(custoPorcao)}</td></tr>`;
    html += `<tr><td>CMV atual</td><td><strong style="color:${corCMV}">${textoCMV}</strong></td></tr>`;
    html += `<tr><td>CMV alvo</td><td>${Math.round(cmvAlvo * 100)}%</td></tr>`;
    html += `<tr><td>Margem de contribuição</td><td><strong>${fmtMoeda(margemContrib)}</strong> <span style="color:#888;font-size:10px">(${pctMargem.toFixed(1)}%)</span></td></tr>`;
    if (precoSugerido > 0) {
      html += `<tr><td>Preço sugerido (CMV alvo)</td><td>${fmtMoeda(precoSugerido)}</td></tr>`;
    }
    html += `</tbody></table>`;
    html += `</div>`;
  }

  // ----- Modo de preparo -----
  if (ficha.modoPreparo) {
    html += `<div class="ficha-print-secao">`;
    html += `<div class="ficha-print-secao-titulo">👨‍🍳 Modo de Preparo</div>`;
    html += `<div class="ficha-print-modo">${escHtml(ficha.modoPreparo)}</div>`;
    html += `</div>`;
  }

  // ----- Observações -----
  if (ficha.observacoes) {
    html += `<div class="ficha-print-secao">`;
    html += `<div class="ficha-print-secao-titulo">📝 Observações</div>`;
    html += `<div class="ficha-print-modo">${escHtml(ficha.observacoes)}</div>`;
    html += `</div>`;
  }

  // ----- Rodapé -----
  const agora = new Date();
  const dataFmt = `${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  html += `<div class="ficha-print-rodape">Ficha técnica gerada em ${dataFmt}</div>`;

  // Insere no DOM
  $('ficha-impressao').innerHTML = html;

  // Nome do arquivo PDF: "Ficha Tecnica - Nome do Prato"
  // Remove caracteres especiais que dão problema em nome de arquivo
  const nomeArquivo = `Ficha Tecnica - ${(ficha.nome || 'sem nome').replace(/[\\/:*?"<>|]/g, '')}`;

  const tituloOriginal = document.title;

  // TROCA O TÍTULO IMEDIATAMENTE
  document.title = nomeArquivo;

  const logoImg = document.querySelector('img[src="img/logo-primus.png"]');
  const aguardarLogo = new Promise((resolve) => {
    if (!logoImg || logoImg.complete) {
      resolve();
    } else {
      logoImg.addEventListener('load', resolve, { once: true });
      logoImg.addEventListener('error', resolve, { once: true });
      setTimeout(resolve, 2000);
    }
  });

  aguardarLogo.then(() => {
    document.body.classList.add('printing-ficha');

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        setTimeout(() => {
          document.title = tituloOriginal;
          document.body.classList.remove('printing-ficha');
          $('ficha-impressao').innerHTML = '';
        }, 1000);
      });
    });
  });
}

// ============================================================================
// INSUMOS - render + modal
// ============================================================================

function renderInsumos() {
  const el = $('list-insumos');
  $('stat-insumos-total').textContent = insumos.length;
  const comPreco = insumos.filter(i => i.precoPorUnidade != null && i.precoPorUnidade > 0).length;
  $('stat-insumos-com-preco').textContent = comPreco;

  const filtrados = insumos.filter(i => {
    if (!searchInsumos) return true;
    const t = searchInsumos.toLowerCase();
    return (i.nome || '').toLowerCase().includes(t)
        || (i.categoria || '').toLowerCase().includes(t)
        || (i.fornecedor || '').toLowerCase().includes(t);
  });

  if (!insumos.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">📦</div>
      <div class="empty-state-text">Nenhum insumo cadastrado.<br>Clique em <strong>"+ Novo Insumo"</strong> para começar.</div>
    </div>`;
    return;
  }

  if (!filtrados.length) {
    el.innerHTML = `<div class="empty-msg">Nenhum insumo encontrado para "<strong>${escHtml(searchInsumos)}</strong>"</div>`;
    $('search-insumos-clear').style.display = 'block';
    return;
  }

  let html = '';
  for (const ins of filtrados) {
    const unidade = (ins.unidade || 'KG').toLowerCase();
    const badge = `<span class="insumo-badge ${unidade}">${escHtml(ins.unidade || 'KG')}</span>`;
    const badgePP = ins.ehPrePreparo ? `<span class="insumo-badge pp">PRÉ-PREPARO</span>` : '';
    const fc = ins.fatorCorrecao ?? 1.0;
    const fcTxt = fc !== 1 ? ` · FC ${fc.toFixed(2)}` : '';
    const itensVinculados = itens.filter(it => it.insumoId === ins.id).length;
    const vinculadosTxt = itensVinculados > 0 ? ` · 🔗 ${itensVinculados} item(ns)` : '';
    const categoria = ins.categoria ? ` · ${escHtml(ins.categoria)}` : '';

    html += `<div class="insumo-card">`;
    html += `<div class="insumo-card-info">`;
    html += `<div class="insumo-card-nome">${escHtml(ins.nome)} ${badge} ${badgePP}</div>`;
    html += `<div class="insumo-card-meta">${categoria}${fcTxt}${vinculadosTxt}</div>`;
    html += `</div>`;
    html += `<div class="insumo-card-preco">`;
    if (ins.precoPorUnidade && ins.precoPorUnidade > 0) {
      // Badge de origem
      let badgeOrigemHtml = '';
      if (ins.origemPreco === 'compra') {
        badgeOrigemHtml = `<span style="display:inline-block;font-size:9px;font-weight:600;padding:1px 5px;border-radius:4px;background:#dcfce7;color:#15803d;margin-left:2px" title="Atualizado por compra real">🛒</span>`;
      } else if (ins.origemPreco === 'manual') {
        badgeOrigemHtml = `<span style="display:inline-block;font-size:9px;font-weight:600;padding:1px 5px;border-radius:4px;background:#e5e7eb;color:#374151;margin-left:2px" title="Cadastrado manualmente">✋</span>`;
      }
      html += `${fmtMoeda(ins.precoPorUnidade)} ${badgeOrigemHtml}<br><span style="font-weight:400;font-size:10px;color:var(--muted)">por ${escHtml(ins.unidade || 'KG')}</span>`;
    } else {
      html += `<span class="insumo-card-preco-sem">sem preço</span>`;
    }
    html += `</div>`;
    html += `<span class="item-actions">`;
    html += `<button class="icon-btn edit" data-action="editar-insumo" data-insumo-id="${ins.id}" title="Editar">✏️</button>`;
    html += `<button class="icon-btn danger" data-action="remover-insumo" data-insumo-id="${ins.id}" title="Remover">×</button>`;
    html += `</span>`;
    html += `</div>`;
  }

  el.innerHTML = html;
  $('search-insumos-clear').style.display = searchInsumos ? 'block' : 'none';
}

function abrirModalInsumo(insumoId = null) {
  insumoEditandoId = insumoId;

  // Variável usada pra detectar se o usuário mudou o preço (ao salvar)
  window._precoInsumoOriginal = null;

  if (insumoId) {
    const ins = insumos.find(i => i.id === insumoId);
    if (!ins) {
      showToast('⚠ Insumo não encontrado', 'error');
      return;
    }
    $('modal-insumo-title').textContent = '✏️ Editar Insumo';
    $('insumo-id').value = insumoId;
    $('insumo-nome').value = ins.nome || '';
    $('insumo-unidade').value = ins.unidade || 'KG';
    $('insumo-fc').value = (ins.fatorCorrecao ?? 1.0).toFixed(2);
    $('insumo-categoria').value = ins.categoria || '';
    $('insumo-fornecedor').value = ins.fornecedor || '';

    // Bloco de preço
    const preco = ins.precoPorUnidade;
    $('insumo-preco').value = (preco && preco > 0) ? preco.toFixed(2) : '';
    window._precoInsumoOriginal = preco;

    // Data da cotação (formato yyyy-mm-dd pro input type=date)
    if (ins.dataUltimaCompra) {
      const d = ins.dataUltimaCompra.toDate ? ins.dataUltimaCompra.toDate() : new Date(ins.dataUltimaCompra);
      const ano = d.getFullYear();
      const mes = String(d.getMonth() + 1).padStart(2, '0');
      const dia = String(d.getDate()).padStart(2, '0');
      $('insumo-data-cotacao').value = `${ano}-${mes}-${dia}`;
    } else {
      $('insumo-data-cotacao').value = '';
    }

    atualizarBadgeOrigem(ins.origemPreco);
  } else {
    $('modal-insumo-title').textContent = '📦 Novo Insumo';
    $('insumo-id').value = '';
    $('insumo-nome').value = '';
    $('insumo-unidade').value = 'KG';
    $('insumo-fc').value = '1.00';
    $('insumo-categoria').value = '';
    $('insumo-fornecedor').value = '';
    $('insumo-preco').value = '';
    $('insumo-data-cotacao').value = '';
    atualizarBadgeOrigem(null);
  }

  atualizarUnidadePrecoLabel();

  $('insumo-error').classList.remove('show');
  $('insumo-error').textContent = '';
  $('modal-insumo').classList.add('show');
  setTimeout(() => $('insumo-nome').focus(), 100);
}

// Atualiza a label "/kg", "/L" ou "/und" ao lado do preço
function atualizarUnidadePrecoLabel() {
  const unidade = $('insumo-unidade').value;
  const labels = { KG: '/kg', LITRO: '/L', UND: '/und' };
  $('insumo-preco-unidade').textContent = labels[unidade] || '/kg';
}

// Atualiza a badge de origem (Manual / Compra / —)
function atualizarBadgeOrigem(origem) {
  const badge = $('insumo-origem-badge');
  if (!badge) return;

  if (origem === 'compra') {
    badge.textContent = '🛒 Compra';
    badge.style.background = '#dcfce7';
    badge.style.color = '#15803d';
  } else if (origem === 'manual') {
    badge.textContent = '✋ Manual';
    badge.style.background = '#e5e7eb';
    badge.style.color = '#374151';
  } else {
    badge.textContent = '— Sem preço';
    badge.style.background = '#f3f4f6';
    badge.style.color = '#9ca3af';
  }
}

function fecharModalInsumo() {
  $('modal-insumo').classList.remove('show');
  insumoEditandoId = null;
}

async function salvarInsumo() {
  const nome = $('insumo-nome').value.trim();
  const unidade = $('insumo-unidade').value;
  const fcStr = $('insumo-fc').value;
  const categoria = $('insumo-categoria').value.trim();
  const fornecedor = $('insumo-fornecedor').value.trim();

  const fc = parseFloat(fcStr);
  const err = $('insumo-error');

  if (!nome) {
    err.textContent = 'Nome do insumo é obrigatório';
    err.classList.add('show');
    return;
  }
  if (!['KG', 'LITRO', 'UND'].includes(unidade)) {
    err.textContent = 'Unidade inválida';
    err.classList.add('show');
    return;
  }
  if (isNaN(fc) || fc <= 0 || fc > 1) {
    err.textContent = 'Fator de Correção deve ser entre 0,01 e 1,00';
    err.classList.add('show');
    return;
  }

  // Verifica duplicado
  const dup = insumos.find(i =>
    i.nome.toLowerCase() === nome.toLowerCase() && i.id !== insumoEditandoId
  );
  if (dup) {
    err.textContent = 'Já existe um insumo com esse nome';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-insumo-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  // Lê os novos campos de preço
  const precoStr = $('insumo-preco').value.trim();
  const precoNovo = precoStr === '' ? null : parseFloat(precoStr);
  const dataCotacaoStr = $('insumo-data-cotacao').value;

  // Valida preço se preenchido
  if (precoStr !== '' && (isNaN(precoNovo) || precoNovo < 0)) {
    err.textContent = 'Preço inválido';
    err.classList.add('show');
    btn.disabled = false;
    btn.textContent = '💾 Salvar';
    return;
  }

  // Converte data (formato yyyy-mm-dd do input) pra Date
  let dataCotacao = null;
  if (dataCotacaoStr) {
    dataCotacao = new Date(dataCotacaoStr + 'T12:00:00');
  }

  // Decide a origem do preço:
  // Se editando e o preço NÃO mudou em relação ao original, mantém origem atual
  // Se digitou preço (novo ou mudou), marca como 'manual'
  // Se apagou o preço, origem vira null
  let origemPreco = null;
  if (precoNovo !== null && precoNovo > 0) {
    const original = window._precoInsumoOriginal;
    if (insumoEditandoId && original !== null && Math.abs((original || 0) - precoNovo) < 0.001) {
      // Preço não mudou: mantém origem atual do insumo
      const insumoAtual = insumos.find(i => i.id === insumoEditandoId);
      origemPreco = insumoAtual?.origemPreco || 'manual';
    } else {
      origemPreco = 'manual';
    }
  }

  try {
    if (insumoEditandoId) {
      const payload = {
        nome,
        unidade,
        fatorCorrecao: fc,
        categoria,
        fornecedor,
        precoPorUnidade: precoNovo,
        origemPreco
      };
      // Só inclui dataUltimaCompra se uma data foi informada (não sobrescreve sem motivo)
      if (dataCotacao) {
        payload.dataUltimaCompra = dataCotacao;
      } else if (precoNovo === null) {
        payload.dataUltimaCompra = null;
      }
      await atualizarInsumo(insumoEditandoId, payload);
      showToast(`✓ "${nome}" atualizado`, 'success');
    } else {
      await criarInsumo({
        nome,
        unidade,
        fatorCorrecao: fc,
        categoria,
        fornecedor,
        precoPorUnidade: precoNovo,
        dataUltimaCompra: dataCotacao,
        origemPreco
      });
      showToast(`✓ Insumo "${nome}" criado`, 'success');
    }
    fecharModalInsumo();
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar';
  }
}

async function removerInsumo(insumoId) {
  const ins = insumos.find(i => i.id === insumoId);
  if (!ins) return;

  const itensVinculados = itens.filter(it => it.insumoId === insumoId);
  if (itensVinculados.length > 0) {
    if (!confirm(`Este insumo está vinculado a ${itensVinculados.length} item(ns) de compra.\n\nAo remover, esses itens ficarão sem vínculo (mas continuam no catálogo).\n\nContinuar?`)) return;
  } else {
    if (!confirm(`Remover o insumo "${ins.nome}"?`)) return;
  }

  try {
    // Desvincula itens primeiro
    for (const it of itensVinculados) {
      await atualizarItem(it.id, { insumoId: null });
    }
    await deletarInsumo(insumoId);
    showToast(`✓ "${ins.nome}" removido`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// CONFIGURAÇÕES DE PRECIFICAÇÃO
// ============================================================================

function aplicarConfigPrecificacaoUI() {
  const sel = $('config-metodo-precificacao');
  if (!sel) return;

  sel.value = configPrecificacao.metodo || 'cmv_alvo';
  $('config-cmv-alvo').value = Math.round((configPrecificacao.cmvAlvo ?? 0.30) * 100);
  $('config-markup-fator').value = (configPrecificacao.markupFator ?? 3.0).toFixed(1);
  $('config-margem-alvo').value = Math.round((configPrecificacao.margemAlvo ?? 0.70) * 100);

  atualizarVisibilidadeCamposMetodo();
}

function atualizarVisibilidadeCamposMetodo() {
  const metodo = $('config-metodo-precificacao').value;
  $('config-campo-cmv').style.display = metodo === 'cmv_alvo' ? 'block' : 'none';
  $('config-campo-markup').style.display = metodo === 'markup' ? 'block' : 'none';
  $('config-campo-margem').style.display = metodo === 'margem' ? 'block' : 'none';
}

async function salvarConfigPrecificacao() {
  const metodo = $('config-metodo-precificacao').value;
  const cmvAlvoPct = parseFloat($('config-cmv-alvo').value);
  const markupFator = parseFloat($('config-markup-fator').value);
  const margemAlvoPct = parseFloat($('config-margem-alvo').value);
  const err = $('config-error');

  if (metodo === 'cmv_alvo' && (isNaN(cmvAlvoPct) || cmvAlvoPct < 1 || cmvAlvoPct > 99)) {
    err.textContent = 'CMV alvo deve ser entre 1 e 99 (%)';
    err.classList.add('show');
    return;
  }
  if (metodo === 'markup' && (isNaN(markupFator) || markupFator <= 0)) {
    err.textContent = 'Markup fator deve ser maior que zero';
    err.classList.add('show');
    return;
  }
  if (metodo === 'margem' && (isNaN(margemAlvoPct) || margemAlvoPct < 1 || margemAlvoPct > 99)) {
    err.textContent = 'Margem alvo deve ser entre 1 e 99 (%)';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-config-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    const novaConfig = {
      metodo,
      cmvAlvo: cmvAlvoPct / 100,
      markupFator,
      margemAlvo: margemAlvoPct / 100
    };
    await setConfigPrecificacao(novaConfig);
    configPrecificacao = novaConfig;
    showToast('✓ Configurações salvas', 'success');
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar configurações';
  }
}

// ============================================================================
// RENDER: ABA FORNECEDORES
// ============================================================================

function renderFornecedores() {
  const el = $('list-fornecedores');
  $('stat-forn-total').textContent = fornecedores.length;

  const filtrados = fornecedores.filter(f => {
    if (!searchFornecedores) return true;
    const t = searchFornecedores.toLowerCase();
    return (f.nome || '').toLowerCase().includes(t)
        || (f.telefone || '').toLowerCase().includes(t)
        || (f.observacao || '').toLowerCase().includes(t);
  });

  if (!fornecedores.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🚚</div>
      <div class="empty-state-text">Nenhum fornecedor cadastrado.<br>Clique em <strong>"+ Novo Fornecedor"</strong> para começar.</div>
    </div>`;
    return;
  }

  if (!filtrados.length) {
    el.innerHTML = `<div class="empty-msg">Nenhum fornecedor encontrado para "<strong>${escHtml(searchFornecedores)}</strong>"</div>`;
    return;
  }

  let html = '<div class="section" style="border-color:var(--wine-soft)">';
  html += `<table>`;
  html += `<thead><tr>
    <th>Nome</th>
    <th>Telefone</th>
    <th>Observação</th>
    <th class="col-actions"></th>
  </tr></thead><tbody>`;

  for (const f of filtrados) {
    html += `<tr>`;
    html += `<td><strong>${escHtml(f.nome)}</strong></td>`;
    html += `<td>${escHtml(f.telefone || '—')}</td>`;
    html += `<td style="color:var(--muted);font-size:12px">${escHtml(f.observacao || '—')}</td>`;
    html += `<td class="col-actions"><span class="item-actions">`;
    html += `<button class="icon-btn edit" data-action="editar-forn" data-forn-id="${f.id}" title="Editar">✏️</button>`;
    html += `<button class="icon-btn danger" data-action="remover-forn" data-forn-id="${f.id}" title="Remover">×</button>`;
    html += `</span></td>`;
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;

  el.innerHTML = html;
  $('search-forn-clear').style.display = searchFornecedores ? 'block' : 'none';
}

// ============================================================================
// RENDER: ABA EQUIPE
// ============================================================================

function renderEquipe() {
  const el = $('list-equipe');
  $('stat-equipe-total').textContent = usuarios.length;

  if (!usuarios.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">👥</div>
      <div class="empty-state-text">Carregando equipe...</div>
    </div>`;
    return;
  }

  let html = '<div class="section" style="border-color:var(--wine-soft)">';
  html += `<table>`;
  html += `<thead><tr>
    <th>Nome</th>
    <th>Usuário</th>
    <th>Cargo</th>
    <th>Último login</th>
    <th class="col-actions"></th>
  </tr></thead><tbody>`;

  for (const u of usuarios) {
    const isDono = u.role === 'dono';
    const isEu = u.id === userCtx?.uid;
    let ultimoLogin = '—';
    if (u.ultimoLogin) {
      const d = u.ultimoLogin.toDate ? u.ultimoLogin.toDate() : new Date(u.ultimoLogin);
      ultimoLogin = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    html += `<tr>`;
    html += `<td><strong>${escHtml(u.nome)}</strong>${isEu ? ' <span style="color:var(--gold-dark);font-size:11px">(você)</span>' : ''}</td>`;
    html += `<td style="color:var(--muted);font-size:12px">@${escHtml(u.username)}</td>`;
    html += `<td>${isDono ? '<span style="background:var(--gold);color:var(--wine);padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700">DONO</span>' : '<span style="background:var(--wine-soft);color:var(--wine);padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600">MEMBRO</span>'}</td>`;
    html += `<td style="color:var(--muted);font-size:12px">${ultimoLogin}</td>`;
    html += `<td class="col-actions"><span class="item-actions">`;
    if (!isDono && !isEu) {
      html += `<button class="icon-btn danger" data-action="remover-membro" data-uid="${u.id}" title="Remover membro">×</button>`;
    }
    html += `</span></td>`;
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;

  el.innerHTML = html;
}

// ============================================================================
// HISTÓRICO
// ============================================================================

function renderHistorico() {
  const el = $('history-list');
  if (!historico.length) {
    el.innerHTML = `<div class="history-empty">📭 Nenhuma compra finalizada ainda.<br><br>Quando finalizar uma compra na <strong>Lista Atual</strong>, ela aparecerá aqui.</div>`;
    return;
  }
  let html = '<div class="section" style="border-color:var(--wine-soft)">';
  for (const h of historico) {
    const d = h.data && h.data.toDate ? h.data.toDate() : new Date(h.data);
    const dataStr = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    html += `<div class="history-item">`;
    html += `<div class="history-info">`;
    html += `<div class="history-date">${dataStr}</div>`;
    html += `<div class="history-meta">${h.qtdItens || 0} itens · finalizado por ${escHtml(h.finalizadoPorNome || '?')}</div>`;
    html += `</div>`;
    html += `<div class="history-total">${fmtMoeda(h.total)}</div>`;
    html += `<div class="history-actions">`;
    html += `<button class="btn btn-sm" data-action="ver-compra" data-hist-id="${h.id}">👁 Ver</button>`;
    if (userCtx?.role === 'dono') {
      html += `<button class="btn btn-sm btn-ghost" data-action="excluir-compra" data-hist-id="${h.id}">🗑</button>`;
    }
    html += `</div></div>`;
  }
  html += '</div>';
  el.innerHTML = html;
}

function verCompra(id) {
  const h = historico.find(x => x.id === id);
  if (!h) return;
  const d = h.data && h.data.toDate ? h.data.toDate() : new Date(h.data);

  // Título
  $('modal-hist-title').textContent = `🛒 Compra de ${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

  // Meta
  const itensCount = (h.itens || []).length;
  $('modal-hist-meta').innerHTML = `
    <div>Finalizado por: <strong>${escHtml(h.finalizadoPorNome || '?')}</strong></div>
    <div>${itensCount} ${itensCount === 1 ? 'item' : 'itens'}</div>
  `;

  // Agrupa por categoria e calcula subtotais
  const porCategoria = {};
  const ordemCategorias = [];
  for (const i of (h.itens || [])) {
    const cat = i.categoriaNome || 'Sem categoria';
    if (!porCategoria[cat]) {
      porCategoria[cat] = { itens: [], subtotal: 0 };
      ordemCategorias.push(cat);
    }
    porCategoria[cat].itens.push(i);
    porCategoria[cat].subtotal += i.subtotal || 0;
  }

  // Monta HTML
  let html = '';
  for (const cat of ordemCategorias) {
    const grupo = porCategoria[cat];
    html += `<div class="hist-categoria">`;
    html += `<span>${escHtml(cat)} <span style="opacity:0.7;font-weight:400">(${grupo.itens.length})</span></span>`;
    html += `<span class="hist-categoria-subtotal">${fmtMoeda(grupo.subtotal)}</span>`;
    html += `</div>`;

    for (const i of grupo.itens) {
      const semPreco = !i.preco || i.preco === 0;
      html += `<div class="hist-item${semPreco ? ' sem-preco' : ''}">`;
      const rotuloHist = [i.marca, fmtTamanho(i.tamanhoValor, i.tamanhoUnidade)].filter(Boolean).join(' · ');
      html += `<span class="hist-item-nome">${escHtml(i.nome)}${rotuloHist ? `<br><small style="color:var(--muted);font-weight:400">🏷️ ${escHtml(rotuloHist)}</small>` : ''}</span>`;
      html += `<span class="hist-item-qtd">${i.qtd} ${escHtml(i.tipo || '')}</span>`;
      if (i.preco) {
        html += `<span class="hist-item-preco">× ${fmtMoeda(i.preco)}</span>`;
        html += `<span class="hist-item-subtotal">${fmtMoeda(i.subtotal)}</span>`;
      } else {
        html += `<span class="hist-item-preco">—</span>`;
        html += `<span class="hist-item-subtotal">sem preço</span>`;
      }
      html += `</div>`;
    }
  }

  $('modal-hist-conteudo').innerHTML = html;
  $('modal-hist-total').textContent = `TOTAL: ${fmtMoeda(h.total)}`;

  $('modal-historico-detalhes').classList.add('show');
}

async function excluirCompraConfirm(id) {
  if (!confirm('Excluir esta compra do histórico? Esta ação não pode ser desfeita.')) return;
  try {
    await deletarHistorico(id);
    showToast('✓ Compra excluída', 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// EDIÇÃO DE ITEM
// ============================================================================

let itemEditandoId = null;

function abrirModalEditar(itemId) {
  const item = itens.find(i => i.id === itemId);
  if (!item) {
    showToast('⚠ Item não encontrado', 'error');
    return;
  }

  itemEditandoId = itemId;
  $('edit-id').value = itemId;
  $('edit-nome').value = item.nome || '';
  $('edit-tipo').value = item.tipo || '';
  $('edit-categoria').value = item.categoriaId || '';
  $('edit-ordem').value = item.ordem ?? 0;

  popularSelectFornecedor();
  popularSelectInsumo();

  const fornAtual = item.fornecedorPreferido || '';
  const sel = $('edit-fornecedor-select');
  const inputLivre = $('edit-fornecedor-livre');
  inputLivre.style.display = 'none';
  inputLivre.value = '';

  const fornCadastrado = fornecedores.find(f => f.nome === fornAtual);
  if (fornAtual && !fornCadastrado) {
    sel.value = '__novo__';
    inputLivre.style.display = 'block';
    inputLivre.value = fornAtual;
  } else {
    sel.value = fornAtual;
  }

  // Insumo vínculo
  $('edit-insumo-select').value = item.insumoId || '';

  // Fator de conversão (carrega do item ou usa 1)
  $('edit-fator-conversao').value = item.fatorConversao ?? 1;
  atualizarVisibilidadeCampoFator();

  // v20: marcas preferidas + tamanho padrão
  $('edit-marcas').value = marcasDoItem(item).join(', ');
  $('edit-tamanho').value = fmtTamanho(item.tamanhoPadraoValor, item.tamanhoPadraoUnidade);
  atualizarHintTamanho();

  $('edit-error').classList.remove('show');
  $('edit-error').textContent = '';

  $('modal-editar').classList.add('show');
  setTimeout(() => $('edit-nome').focus(), 100);
}

function fecharModalEditar() {
  $('modal-editar').classList.remove('show');
  itemEditandoId = null;
}

// Mostra/esconde o campo de Fator de Conversão conforme tem vínculo de insumo
function atualizarVisibilidadeCampoFator() {
  const insumoId = $('edit-insumo-select').value;
  const campo = $('campo-fator-conversao');

  if (!insumoId) {
    campo.style.display = 'none';
    return;
  }

  // Tem vínculo: mostra
  campo.style.display = 'block';

  // Atualiza label de unidade com a unidade do insumo selecionado
  const ins = insumos.find(i => i.id === insumoId);
  const unidade = ins?.unidade || 'KG';
  $('fator-unidade-label').textContent = unidade;
  $('fator-unidade-suffix').textContent = unidade;

  // Texto de exemplo conforme a unidade
  let exemplo = '';
  if (unidade === 'KG') {
    exemplo = 'Ex: se 1 saco contém 20 kg do insumo, digite <strong>20</strong>. Se for o mesmo (kg = kg), digite <strong>1</strong>.';
  } else if (unidade === 'LITRO') {
    exemplo = 'Ex: se 1 galão contém 5 L do insumo, digite <strong>5</strong>. Se for o mesmo (L = L), digite <strong>1</strong>.';
  } else {
    exemplo = 'Ex: se 1 cartela contém 30 unidades, digite <strong>30</strong>. Se for o mesmo (und = und), digite <strong>1</strong>.';
  }
  $('fator-exemplo').innerHTML = exemplo;
}

// Tenta extrair um número do nome do item (auto-sugestão do fator)
function detectarFatorPeloNome(nomeItem) {
  if (!nomeItem) return null;
  // Procura padrões tipo: "20kg", "20 kg", "5L", "5 L", "30un", "30 und"
  const padroes = [
    /(\d+(?:[.,]\d+)?)\s*kg/i,
    /(\d+(?:[.,]\d+)?)\s*l(?:itro)?s?\b/i,
    /(\d+(?:[.,]\d+)?)\s*(?:und|un|unid|unidades)/i,
    /\b(\d+(?:[.,]\d+)?)\b/  // último recurso: qualquer número
  ];

  for (const p of padroes) {
    const m = nomeItem.match(p);
    if (m && m[1]) {
      const valor = parseFloat(m[1].replace(',', '.'));
      if (!isNaN(valor) && valor > 0) return valor;
    }
  }
  return null;
}

// Quando o usuário troca o insumo selecionado, sugere o fator se ainda for o default
function aoMudarInsumoSelecionado() {
  atualizarVisibilidadeCampoFator();

  const insumoId = $('edit-insumo-select').value;
  if (!insumoId) return;

  // Se o fator atual é 1 (default), tenta detectar pelo nome do item
  const fatorAtual = parseFloat($('edit-fator-conversao').value);
  if (fatorAtual === 1 || isNaN(fatorAtual)) {
    const nomeItem = $('edit-nome').value;
    const tipoItem = $('edit-tipo').value;
    // Procura tanto no nome quanto no tipo
    const detectado = detectarFatorPeloNome(nomeItem + ' ' + tipoItem);
    if (detectado && detectado !== 1) {
      $('edit-fator-conversao').value = detectado;
    }
  }
}

async function salvarEdicaoItem() {
  if (!itemEditandoId) return;

  const nome = $('edit-nome').value.trim();
  const tipo = $('edit-tipo').value.trim();
  const categoriaId = $('edit-categoria').value;
  const ordemStr = $('edit-ordem').value;
  const ordem = ordemStr === '' ? 0 : parseInt(ordemStr, 10);
  const insumoId = $('edit-insumo-select').value || null;

  // Fator de conversão: só aplica se tem vínculo, senão = 1
  let fatorConversao = 1;
  if (insumoId) {
    const fatorStr = $('edit-fator-conversao').value;
    fatorConversao = parseFloat(fatorStr);
  }

  const sel = $('edit-fornecedor-select');
  const inputLivre = $('edit-fornecedor-livre');
  let fornecedor = '';
  if (sel.value === '__novo__') {
    fornecedor = inputLivre.value.trim();
  } else {
    fornecedor = sel.value;
  }

  const err = $('edit-error');

  if (!nome) {
    err.textContent = 'Nome do produto é obrigatório';
    err.classList.add('show');
    return;
  }
  if (!categoriaId) {
    err.textContent = 'Selecione uma categoria';
    err.classList.add('show');
    return;
  }
  if (isNaN(ordem) || ordem < 0) {
    err.textContent = 'Posição deve ser um número (0 ou maior)';
    err.classList.add('show');
    return;
  }
  // v20: marcas + tamanho padrão
  const marcasPreferidas = $('edit-marcas').value.split(/[,;\/]/).map(m => m.trim()).filter(Boolean);
  const tamanhoTxt = $('edit-tamanho').value.trim();
  const tamanhoPadrao = parseTamanho(tamanhoTxt);
  if (tamanhoTxt && !tamanhoPadrao) {
    err.textContent = 'Tamanho inválido. Use por ex.: 1 kg, 400 g, 900 ml, 5 L, 30 un';
    err.classList.add('show');
    return;
  }
  if (insumoId && tamanhoPadrao) {
    const insV = insumos.find(i => i.id === insumoId);
    const baseV = insV ? tamanhoParaBaseInsumo(tamanhoPadrao.valor, tamanhoPadrao.unidade, insV.unidade || 'KG') : null;
    if (baseV) fatorConversao = baseV;  // o tamanho padrão define o fator
  }

  if (insumoId && (isNaN(fatorConversao) || fatorConversao <= 0)) {
    err.textContent = 'Fator de conversão deve ser maior que zero';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-edit-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    if (sel.value === '__novo__' && fornecedor) {
      const jaExiste = fornecedores.find(f => f.nome.toLowerCase() === fornecedor.toLowerCase());
      if (!jaExiste) {
        await criarFornecedor({ nome: fornecedor, telefone: '', observacao: '' });
        showToast(`✓ Novo fornecedor "${fornecedor}" cadastrado`, 'success');
      }
    }

    await atualizarItem(itemEditandoId, {
      nome,
      tipo,
      categoriaId,
      fornecedorPreferido: fornecedor,
      insumoId,
      fatorConversao,
      ordem,
      marcasPreferidas,
      tamanhoPadraoValor: tamanhoPadrao ? tamanhoPadrao.valor : null,
      tamanhoPadraoUnidade: tamanhoPadrao ? tamanhoPadrao.unidade : null
    });
    showToast(`✓ "${nome}" atualizado`, 'success');
    // v13: recalcula o preço do insumo na hora (último preço pago ÷ fator),
    // sem esperar a próxima compra finalizada.
    try {
      await recalcularInsumoDoItem(itemEditandoId, insumoId, fatorConversao);
    } catch (e) {
      console.error('Erro ao recalcular insumo do item:', e);
      showToast('⚠ Item salvo, mas não consegui recalcular o preço do insumo', 'error');
    }
    fecharModalEditar();
  } catch (e) {
    err.textContent = 'Erro ao salvar: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar alterações';
  }
}

// ============================================================================
// v13: RECÁLCULO DO INSUMO AO SALVAR O ITEM
// Preço do insumo = último preço pago no item ÷ fator de conversão
// (mesma regra da compra finalizada, em db.js). Não sobrescreve preço manual
// cadastrado DEPOIS da última compra do item.
// ============================================================================

async function recalcularInsumoDoItem(itemId, insumoId, fator) {
  if (!itemId || !insumoId) return;
  const item = itens.find(i => i.id === itemId);
  const insumo = insumos.find(i => i.id === insumoId);
  if (!item || !insumo) return;

  const ultimoPreco = parseFloat(item.ultimoPreco) || 0;
  // v20: se a última compra registrou o tamanho real, ele vale mais que o fator
  const histUlt = (item.historicoPrecos || []).slice(-1)[0];
  const f = (histUlt && histUlt.tamanhoBase > 0) ? histUlt.tamanhoBase : (parseFloat(fator) || 1);
  if (ultimoPreco <= 0 || f <= 0) return;  // nunca comprado: nada a recalcular

  const novoPreco = ultimoPreco / f;
  const precoAtual = parseFloat(insumo.precoPorUnidade) || 0;
  if (Math.abs(novoPreco - precoAtual) < 0.005) return;  // já está certo

  // Data da última compra do item (último registro do histórico)
  const hist = item.historicoPrecos || [];
  const ultimoHist = hist.length ? hist[hist.length - 1] : null;
  const dataCompra = ultimoHist && ultimoHist.data ? new Date(ultimoHist.data) : null;

  // Preço manual mais recente que a última compra → respeita o manual
  if (insumo.origemPreco === 'manual' && insumo.dataUltimaCompra && dataCompra) {
    const dIns = insumo.dataUltimaCompra.toDate ? insumo.dataUltimaCompra.toDate() : new Date(insumo.dataUltimaCompra);
    if (dIns > dataCompra) {
      showToast(`ℹ "${insumo.nome}" mantido em ${fmtMoeda(precoAtual)} (preço manual mais recente que a última compra)`, 'info');
      return;
    }
  }

  await atualizarInsumo(insumoId, {
    precoPorUnidade: novoPreco,
    origemPreco: 'compra',
    dataUltimaCompra: dataCompra && !isNaN(dataCompra) ? dataCompra : new Date()
  });
  showToast(`🔁 Insumo "${insumo.nome}": ${fmtMoeda(precoAtual)} → ${fmtMoeda(novoPreco)} por ${(insumo.unidade || 'KG').toLowerCase()}`, 'success');
}

// ============================================================================
// FORNECEDORES (modal CRUD)
// ============================================================================

let fornEditandoId = null;

function abrirModalFornecedor(fornId = null) {
  fornEditandoId = fornId;
  const titulo = fornId ? '✏️ Editar Fornecedor' : '🚚 Novo Fornecedor';
  $('modal-forn-title').textContent = titulo;

  if (fornId) {
    const f = fornecedores.find(x => x.id === fornId);
    if (!f) {
      showToast('⚠ Fornecedor não encontrado', 'error');
      return;
    }
    $('forn-id').value = fornId;
    $('forn-nome').value = f.nome || '';
    $('forn-telefone').value = f.telefone || '';
    $('forn-obs').value = f.observacao || '';
  } else {
    $('forn-id').value = '';
    $('forn-nome').value = '';
    $('forn-telefone').value = '';
    $('forn-obs').value = '';
  }

  $('forn-error').classList.remove('show');
  $('forn-error').textContent = '';

  $('modal-fornecedor').classList.add('show');
  setTimeout(() => $('forn-nome').focus(), 100);
}

function fecharModalFornecedor() {
  $('modal-fornecedor').classList.remove('show');
  fornEditandoId = null;
}

async function salvarFornecedor() {
  const nome = $('forn-nome').value.trim();
  const telefone = $('forn-telefone').value.trim();
  const observacao = $('forn-obs').value.trim();

  const err = $('forn-error');

  if (!nome) {
    err.textContent = 'Nome do fornecedor é obrigatório';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-forn-salvar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    if (fornEditandoId) {
      await atualizarFornecedor(fornEditandoId, { nome, telefone, observacao });
      showToast(`✓ "${nome}" atualizado`, 'success');
    } else {
      const jaExiste = fornecedores.find(f => f.nome.toLowerCase() === nome.toLowerCase());
      if (jaExiste) {
        err.textContent = 'Já existe um fornecedor com esse nome';
        err.classList.add('show');
        btn.disabled = false;
        btn.textContent = '💾 Salvar';
        return;
      }
      await criarFornecedor({ nome, telefone, observacao });
      showToast(`✓ "${nome}" cadastrado`, 'success');
    }
    fecharModalFornecedor();
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar';
  }
}

async function removerFornecedor(fornId) {
  const f = fornecedores.find(x => x.id === fornId);
  if (!f) return;

  const itensComFornecedor = itens.filter(i => i.fornecedorPreferido === f.nome);
  let msg = `Remover "${f.nome}"?`;
  if (itensComFornecedor.length > 0) {
    msg += `\n\n⚠ ${itensComFornecedor.length} item(ns) usam esse fornecedor. Eles ficarão sem fornecedor preferido.`;
  }

  if (!confirm(msg)) return;

  try {
    await deletarFornecedor(fornId);
    showToast(`✓ "${f.nome}" removido`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// MEMBROS (modal)
// ============================================================================

function abrirModalMembro() {
  if (userCtx?.role !== 'dono') {
    showToast('⚠ Apenas o dono pode criar novos membros', 'error');
    return;
  }
  $('membro-nome').value = '';
  $('membro-username').value = '';
  $('membro-pin').value = '';
  $('membro-error').classList.remove('show');
  $('membro-error').textContent = '';
  $('modal-membro').classList.add('show');
  setTimeout(() => $('membro-nome').focus(), 100);
}

function fecharModalMembro() {
  $('modal-membro').classList.remove('show');
}

async function salvarNovoMembro() {
  const nome = $('membro-nome').value.trim();
  const username = $('membro-username').value.trim();
  const pin = $('membro-pin').value.trim();
  const err = $('membro-error');

  if (!nome) {
    err.textContent = 'Nome é obrigatório';
    err.classList.add('show');
    return;
  }
  if (!username) {
    err.textContent = 'Usuário é obrigatório';
    err.classList.add('show');
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    err.textContent = 'PIN deve ter exatamente 4 dígitos numéricos';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-membro-salvar');
  btn.disabled = true;
  btn.textContent = 'Criando...';

  try {
    await criarMembro({ nome, username, pin, role: 'membro' });
    fecharModalMembro();
    showToast(`✓ Membro "${nome}" criado! Refazendo login...`, 'success');
    setTimeout(() => location.reload(), 2000);
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
    btn.disabled = false;
    btn.textContent = '+ Criar Membro';
  }
}

async function removerMembro(uid) {
  if (userCtx?.role !== 'dono') {
    showToast('⚠ Apenas o dono pode remover membros', 'error');
    return;
  }
  const u = usuarios.find(x => x.id === uid);
  if (!u) return;
  if (u.role === 'dono') {
    showToast('⚠ Não é possível remover o dono', 'error');
    return;
  }
  if (!confirm(`Remover o membro "${u.nome}"?\n\nA conta dele(a) será desativada e ele(a) não conseguirá mais fazer login.`)) return;

  try {
    await deletarUsuario(uid);
    showToast(`✓ "${u.nome}" removido`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// ADICIONAR ITEM À LISTA ATUAL
// ============================================================================

function abrirModalAddAtual() {
  if (!temListaAtualAtiva()) {
    showToast('⚠ Não há lista atual em andamento', 'error');
    return;
  }
  $('search-add-atual').value = '';
  searchAddAtual = '';
  $('add-atual-novo-form').style.display = 'none';
  $('add-atual-nome').value = '';
  $('add-atual-tipo').value = '';
  $('add-atual-error').classList.remove('show');
  $('add-atual-error').textContent = '';
  $('modal-add-atual').classList.add('show');
  renderResultadosAddAtual();
  setTimeout(() => $('search-add-atual').focus(), 100);
}

function fecharModalAddAtual() {
  $('modal-add-atual').classList.remove('show');
}

function renderResultadosAddAtual() {
  const el = $('add-atual-resultados');
  if (!el) return;

  const itensDisponiveis = itens.filter(i => !listaAtualMap[i.id]);

  const filtrados = itensDisponiveis.filter(i => {
    if (!searchAddAtual) return true;
    return matchesSearch(i, searchAddAtual);
  });

  if (!filtrados.length) {
    if (searchAddAtual) {
      el.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);font-size:13px">
        Nenhum item encontrado para "<strong>${escHtml(searchAddAtual)}</strong>"<br>
        <span style="font-size:11px">Use o botão abaixo para criar um item novo.</span>
      </div>`;
    } else if (!itensDisponiveis.length) {
      el.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);font-size:13px">
        Todos os itens do catálogo já estão na lista atual.<br>
        <span style="font-size:11px">Use o botão abaixo para criar um item novo.</span>
      </div>`;
    } else {
      el.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);font-size:13px">
        Digite no campo acima para buscar um item.
      </div>`;
    }
    $('search-add-atual-clear').style.display = searchAddAtual ? 'block' : 'none';
    return;
  }

  let html = '<table>';
  html += `<thead><tr>
    <th class="col-item">Item</th>
    <th>Categoria</th>
    <th class="col-tipo">Tipo</th>
    <th style="text-align:right">Méd. ${mediaN}</th>
    <th style="text-align:right">Última</th>
    <th class="col-actions"></th>
  </tr></thead><tbody>`;

  const limited = filtrados.slice(0, 30);

  for (const item of limited) {
    const cat = categorias.find(c => c.id === item.categoriaId);
    const media = calcularMediaPrecos(item, mediaN);
    const ultimo = item.ultimoPreco;

    html += `<tr>`;
    html += `<td class="col-item"><strong>${escHtml(item.nome)}</strong></td>`;
    html += `<td style="font-size:11px;color:${escHtml(cat?.cor || '#999')};font-weight:600">${escHtml(cat?.nome || '?')}</td>`;
    html += `<td class="col-tipo">${escHtml(item.tipo || '—')}</td>`;
    html += `<td style="text-align:right;font-size:12px">${media ? `<span style="color:var(--wine);font-weight:600">${fmtMoeda(media)}</span>` : `<span style="color:#bbb">—</span>`}</td>`;
    html += `<td style="text-align:right;font-size:12px">${ultimo ? `<span style="color:var(--wine);font-weight:600">${fmtMoeda(ultimo)}</span>` : `<span style="color:#bbb">—</span>`}</td>`;
    html += `<td class="col-actions"><button class="btn btn-sm btn-primary" data-action="add-to-atual" data-item-id="${item.id}">+ Add</button></td>`;
    html += `</tr>`;
  }

  if (filtrados.length > 30) {
    html += `<tr><td colspan="6" style="text-align:center;color:var(--muted);font-size:11px;padding:8px">+ ${filtrados.length - 30} resultados. Refine a busca para ver mais.</td></tr>`;
  }

  html += `</tbody></table>`;
  el.innerHTML = html;
  $('search-add-atual-clear').style.display = searchAddAtual ? 'block' : 'none';
}

async function adicionarItemDoCatalogoAtual(itemId) {
  const item = itens.find(i => i.id === itemId);
  if (!item) return;
  try {
    await adicionarItemListaAtual(itemId, 0);
    showToast(`✓ "${item.nome}" adicionado à lista`, 'success');
  } catch (e) {
    showToast('⚠ ' + e.message, 'error');
  }
}

async function criarItemENoAtual() {
  const nome = $('add-atual-nome').value.trim();
  const tipo = $('add-atual-tipo').value.trim();
  const catId = $('add-atual-cat').value;
  const err = $('add-atual-error');

  if (!nome) {
    err.textContent = 'Nome do produto é obrigatório';
    err.classList.add('show');
    return;
  }
  if (!catId) {
    err.textContent = 'Selecione uma categoria';
    err.classList.add('show');
    return;
  }

  err.classList.remove('show');
  const btn = $('btn-add-atual-criar');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    const itensCat = itens.filter(i => i.categoriaId === catId);
    const proxOrdem = itensCat.length;

    const novoId = await criarItem({ nome, tipo, categoriaId: catId, ordem: proxOrdem });
    await adicionarItemListaAtual(novoId, 0);

    showToast(`✓ "${nome}" criado e adicionado à lista`, 'success');
    fecharModalAddAtual();
  } catch (e) {
    err.textContent = 'Erro: ' + e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '+ Cadastrar e adicionar à lista';
  }
}

// ============================================================================
// AÇÕES
// ============================================================================

async function adicionarItem() {
  const nome = $('new-name').value.trim();
  const tipo = $('new-tipo').value.trim();
  const catId = $('new-cat').value;

  if (!nome) {
    showToast('Digite um nome para o produto');
    return;
  }
  if (!catId) {
    showToast('Selecione uma categoria');
    return;
  }

  const itensCat = itens.filter(i => i.categoriaId === catId);
  const proxOrdem = itensCat.length;

  try {
    await criarItem({ nome, tipo, categoriaId: catId, ordem: proxOrdem });
    $('new-name').value = '';
    $('new-tipo').value = '';
    $('new-name').focus();
    showToast(`✓ "${nome}" adicionado`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function atualizarQtdCriar(itemId, valor) {
  try { await setItemListaEmCriacao(itemId, valor); }
  catch (e) { showToast('⚠ Erro: ' + e.message, 'error'); }
}

async function atualizarPrecoAtual(itemId, valor) {
  try { await atualizarPrecoListaAtual(itemId, valor); }
  catch (e) { showToast('⚠ Erro: ' + e.message, 'error'); }
}

async function atualizarQtdAtual(itemId, valor) {
  try { await atualizarQtdListaAtual(itemId, valor); }
  catch (e) { showToast('⚠ Erro: ' + e.message, 'error'); }
}

// ============================================================================
// v20: UI — tamanho no cadastro do item + painel 🏷️ na Lista Atual
// ============================================================================

// Modal do item: mostra o que o tamanho significa e sincroniza o fator
function atualizarHintTamanho() {
  const hint = $('edit-tamanho-hint');
  if (!hint) return;
  const txt = $('edit-tamanho').value.trim();
  const padrao = 'O que vocês costumam comprar. Na compra dá pra trocar por outro tamanho.';
  if (!txt) { hint.innerHTML = padrao; hint.style.color = 'var(--muted)'; return; }
  const t = parseTamanho(txt);
  if (!t) {
    hint.innerHTML = '⚠ Formato não reconhecido. Ex.: <b>1 kg</b>, <b>400 g</b>, <b>900 ml</b>, <b>5 L</b>, <b>30 un</b>';
    hint.style.color = '#991b1b';
    return;
  }
  const insumoId = $('edit-insumo-select').value;
  const ins = insumoId ? insumos.find(i => i.id === insumoId) : null;
  if (!ins) {
    hint.innerHTML = `📦 ${escHtml(fmtTamanho(t.valor, t.unidade))} por embalagem.`;
    hint.style.color = 'var(--muted)';
    return;
  }
  const base = tamanhoParaBaseInsumo(t.valor, t.unidade, ins.unidade || 'KG');
  if (base) {
    $('edit-fator-conversao').value = parseFloat(base.toFixed(4));
    hint.innerHTML = `🔁 Fator de conversão = <b>${parseFloat(base.toFixed(4)).toString().replace('.', ',')} ${escHtml(ins.unidade || 'KG')}</b> (calculado pelo tamanho).`;
    hint.style.color = '#166534';
  } else {
    hint.innerHTML = `⚠ Tamanho em <b>${escHtml(t.unidade)}</b>, mas o insumo "${escHtml(ins.nome)}" é em <b>${escHtml(ins.unidade || 'KG')}</b> — o fator não é calculado pelo tamanho (fica o do campo abaixo).`;
    hint.style.color = '#854F0B';
  }
}

function tamanhoAtualDaLinha(item, estado) {
  if (estado && estado.tamanhoValor > 0) return { valor: estado.tamanhoValor, unidade: estado.tamanhoUnidade };
  if (item && item.tamanhoPadraoValor > 0) return { valor: item.tamanhoPadraoValor, unidade: item.tamanhoPadraoUnidade };
  return null;
}

function renderPainelRotulo(item, estado) {
  const tamAtual = tamanhoAtualDaLinha(item, estado);
  const marcas = marcasDoItem(item);
  if (estado.marca && !marcas.some(m => m.toLowerCase() === estado.marca.toLowerCase())) marcas.push(estado.marca);
  const qtd = parseFloat(estado.qtd) || 0;

  let h = `<tr class="rotulo-row"><td colspan="9" style="background:var(--gold-soft);padding:10px 12px">`;
  h += `<div id="rotulo-painel" data-item-id="${item.id}" data-qtd="${qtd}" data-ant-valor="${tamAtual ? tamAtual.valor : ''}" data-ant-unidade="${tamAtual ? escHtml(tamAtual.unidade) : ''}" style="display:flex;flex-direction:column;gap:8px;font-size:12px">`;
  h += `<div style="font-weight:700;color:var(--wine)">🏷️ O que você está comprando de ${escHtml(item.nome)}?</div>`;
  // Marca
  h += `<div><label style="font-size:11px;color:var(--muted);font-weight:600">Marca</label><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:3px">`;
  for (const m of marcas) {
    h += `<button type="button" class="vinculo-btn-sm" data-action="rotulo-chip" data-item-id="${item.id}" data-marca="${escHtml(m)}">${escHtml(m)}</button>`;
  }
  h += `<input type="text" id="rotulo-marca" value="${escHtml(estado.marca || '')}" placeholder="${marcas.length ? 'ou digite outra' : 'Ex: Piracanjuba'}" style="flex:1;min-width:140px;padding:6px 8px;border:1px solid var(--line);border-radius:6px">`;
  h += `</div></div>`;
  // Tamanho
  h += `<div><label style="font-size:11px;color:var(--muted);font-weight:600">Tamanho da embalagem</label><div style="display:flex;gap:6px;align-items:center;margin-top:3px;flex-wrap:wrap">`;
  h += `<input type="text" id="rotulo-tamanho" value="${escHtml(tamAtual ? fmtTamanho(tamAtual.valor, tamAtual.unidade) : '')}" placeholder="Ex: 300 g" style="width:140px;padding:6px 8px;border:1px solid var(--line);border-radius:6px">`;
  if (item.tamanhoPadraoValor > 0) h += `<span style="font-size:10.5px;color:var(--muted)">padrão: ${escHtml(fmtTamanho(item.tamanhoPadraoValor, item.tamanhoPadraoUnidade))}</span>`;
  h += `</div><div id="rotulo-eq" style="margin-top:5px;font-size:11.5px"></div></div>`;
  // Ações
  h += `<div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap">`;
  if (estado.marca || estado.tamanhoValor) h += `<button type="button" class="btn btn-ghost btn-sm" data-action="rotulo-limpar" data-item-id="${item.id}">Limpar</button>`;
  h += `<button type="button" class="btn btn-ghost btn-sm" data-action="rotulo-fechar" data-item-id="${item.id}">Fechar</button>`;
  h += `<button type="button" class="btn btn-primary btn-sm" data-action="rotulo-salvar" data-item-id="${item.id}">💾 Salvar</button>`;
  h += `</div></div></td></tr>`;
  return h;
}

// Calcula, enquanto digita, a quantidade equivalente e avisos de unidade
function atualizarEquivalenciaRotulo() {
  const painel = $('rotulo-painel');
  const out = $('rotulo-eq');
  if (!painel || !out) return null;
  const item = itens.find(i => i.id === painel.dataset.itemId);
  const txt = $('rotulo-tamanho').value.trim();
  if (!txt) { out.innerHTML = ''; return null; }
  const novo = parseTamanho(txt);
  if (!novo) {
    out.innerHTML = `<span style="color:#991b1b">⚠ Formato não reconhecido. Ex.: 300 g, 1 kg, 900 ml, 30 un</span>`;
    return null;
  }
  let html = '';
  let eq = null;
  const ant = painel.dataset.antValor ? { valor: parseFloat(painel.dataset.antValor), unidade: painel.dataset.antUnidade } : null;
  const qtd = parseFloat(painel.dataset.qtd) || 0;
  if (ant) {
    eq = qtdEquivalente(qtd, ant, novo);
    if (eq && eq.qtd !== qtd) {
      html += `<label style="display:flex;gap:6px;align-items:center;color:var(--wine-dark);cursor:pointer"><input type="checkbox" id="rotulo-ajustar" checked> Ajustar a quantidade de <b>${qtd}</b> para <b>${eq.qtd}</b> (mantém ≈ ${escHtml(fmtTotalDim(eq.total, eq.dim))})</label>`;
    } else if (!eq && tamanhoDimensao(ant.valor, ant.unidade) && tamanhoDimensao(novo.valor, novo.unidade)) {
      html += `<span style="color:#854F0B">⚠ Unidade diferente da anterior (${escHtml(fmtTamanho(ant.valor, ant.unidade))}) — confira a quantidade.</span>`;
    }
  }
  const ins = item && item.insumoId ? insumos.find(i => i.id === item.insumoId) : null;
  if (ins && !tamanhoParaBaseInsumo(novo.valor, novo.unidade, ins.unidade || 'KG')) {
    html += `${html ? '<br>' : ''}<span style="color:#854F0B">⚠ O insumo "${escHtml(ins.nome)}" é em ${escHtml(ins.unidade || 'KG')} — este tamanho não entra no cálculo do preço do insumo (usa o fator padrão).</span>`;
  }
  out.innerHTML = html;
  return eq;
}

async function salvarRotuloAtual(itemId, limpar) {
  try {
    if (limpar) {
      await atualizarRotuloListaAtual(itemId, { marca: null, tamanhoValor: null, tamanhoUnidade: null });
      showToast('🏷️ Marca/tamanho removidos', 'success');
      rotuloAbertoItemId = null;
      renderListaAtual();
      return;
    }
    const marca = ($('rotulo-marca')?.value || '').trim();
    const txt = ($('rotulo-tamanho')?.value || '').trim();
    const tam = txt ? parseTamanho(txt) : null;
    if (txt && !tam) { showToast('⚠ Tamanho inválido (ex.: 300 g, 1 kg)', 'error'); return; }
    const eq = atualizarEquivalenciaRotulo();
    const ajustar = $('rotulo-ajustar')?.checked;
    const dados = { marca, tamanhoValor: tam ? tam.valor : null, tamanhoUnidade: tam ? tam.unidade : null };
    if (eq && ajustar) dados.qtd = eq.qtd;
    await atualizarRotuloListaAtual(itemId, dados);
    const rot = [marca, tam ? fmtTamanho(tam.valor, tam.unidade) : ''].filter(Boolean).join(' · ');
    showToast(`🏷️ ${rot || 'Salvo'}${dados.qtd != null ? ` · qtd ${dados.qtd}` : ''}`, 'success');
    rotuloAbertoItemId = null;
    renderListaAtual();
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function toggleComprado(itemId, comprado) {
  try { await atualizarCompradoListaAtual(itemId, comprado); }
  catch (e) { showToast('⚠ Erro: ' + e.message, 'error'); }
}

async function removerDaListaAtual(itemId) {
  const item = itens.find(i => i.id === itemId);
  if (!item) return;
  if (!confirm(`Remover "${item.nome}" desta compra?\n\n(O item continua no catálogo para próximas listas.)`)) return;
  try {
    await removerItemListaAtual(itemId);
    showToast(`✓ "${item.nome}" removido da lista`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

function toggleCatCriar(catId) {
  collapsedCriar[catId] = !collapsedCriar[catId];
  renderListaCriar();
}

function toggleCatAtual(catId) {
  collapsedAtual[catId] = !collapsedAtual[catId];
  renderListaAtual();
}

function expandirOuRecolherCriar(expandir) {
  if (expandir) collapsedCriar = {};
  else categorias.forEach(c => collapsedCriar[c.id] = true);
  renderListaCriar();
}

function expandirOuRecolherAtual(expandir) {
  if (expandir) collapsedAtual = {};
  else categorias.forEach(c => collapsedAtual[c.id] = true);
  renderListaAtual();
}

async function removerItem(itemId) {
  const item = itens.find(i => i.id === itemId);
  if (!item) return;
  if (!confirm(`Remover "${item.nome}" do catálogo?`)) return;
  try {
    await deletarItem(itemId);
    showToast('✓ Item removido', 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function tratarLimparCriar() {
  const total = Object.keys(listaEmCriacaoMap).length;
  if (total === 0) {
    showToast('Lista já está vazia');
    return;
  }
  if (!confirm(`Limpar todas as ${total} quantidades preenchidas?`)) return;
  try {
    await limparListaEmCriacao();
    showToast('✓ Limpo', 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// SALVAR LISTA
// ============================================================================

function abrirModalSalvar() {
  if (temListaAtualAtiva()) {
    showToast('⚠ Você tem uma Lista Atual em andamento. Finalize antes.', 'error');
    return;
  }
  if (Object.keys(listaEmCriacaoMap).length === 0) {
    showToast('⚠ Lista vazia. Preencha quantidades antes.', 'error');
    return;
  }
  $('modal-salvar').classList.add('show');
}

function fecharModalSalvar() {
  $('modal-salvar').classList.remove('show');
}

async function tratarSalvar(comPdf) {
  fecharModalSalvar();

  if (comPdf) {
    gerarPdfLista('criacao');
  }

  try {
    const qtdItens = await salvarListaParaAtual();
    showToast(`✓ Lista salva (${qtdItens} itens)`, 'success');
    setTimeout(() => switchTab('atual'), 400);
  } catch (e) {
    showToast('⚠ ' + e.message, 'error');
  }
}

// Cancela a lista atual inteira (sem finalizar). Resolve o "item fantasma"
// que trava a criação de uma nova lista.
async function tratarCancelarListaAtual() {
  const total = Object.keys(listaAtualMap).length;
  if (total === 0) {
    showToast('⚠ Não há lista atual para cancelar', 'error');
    return;
  }

  // Detecta "itens fantasma": presentes na lista atual mas ausentes do catálogo
  const idsCatalogo = new Set(itens.map(i => i.id));
  const fantasmas = Object.keys(listaAtualMap).filter(id => !idsCatalogo.has(id));

  let msg = `Cancelar a lista atual?

Isso remove os ${total} item(ns) da lista SEM finalizar a compra.`;
  if (fantasmas.length > 0) {
    msg += `

⚠ ${fantasmas.length} item(ns) fantasma detectado(s) (apagado(s) do catálogo mas preso(s) na lista). Cancelar destrava a criação de uma nova lista.`;
  }
  msg += `

Esta ação não pode ser desfeita.`;

  if (!confirm(msg)) return;

  try {
    const n = await cancelarListaAtual();
    showToast(`✓ Lista cancelada (${n} item(ns) removido(s))`, 'success');
  } catch (e) {
    showToast('⚠ ' + e.message, 'error');
  }
}

// ============================================================================
// REIMPRIMIR
// ============================================================================

function tratarReimprimir() {
  if (!Object.keys(listaAtualMap).length) {
    showToast('⚠ Não há lista atual para reimprimir', 'error');
    return;
  }
  gerarPdfLista('atual');
}

// ============================================================================
// PDF
// ============================================================================

function gerarPdfLista(origem = 'criacao') {
  const hoje = new Date();
  const dd = String(hoje.getDate()).padStart(2, '0');
  const mm = String(hoje.getMonth() + 1).padStart(2, '0');
  const aaaa = hoje.getFullYear();
  const nomeArquivo = `Lista_Compras_${dd}-${mm}-${aaaa}`;

  const getQtdParaPdf = (itemId) => {
    if (origem === 'atual') {
      return parseFloat(listaAtualMap[itemId]?.qtd || 0);
    }
    return getQtdEmCriacao(itemId);
  };

  const w = window.open('', '_blank');
  let html = `
    <html>
    <head>
      <title>${nomeArquivo}</title>
      <style>
        @page { margin: 1cm; size: A4; }
        body { font-family: Arial, sans-serif; font-size: 10px; color: #222; }
        h1 { color: #7A1F38; font-size: 16px; margin-bottom: 2px; border-bottom: 2px solid #E9A93A; padding-bottom: 4px; }
        .subtitle { font-size: 9px; color: #888; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 10px; }
        h2 { color: #fff; background: #7A1F38; padding: 4px 8px; font-size: 11px; margin-top: 8px; margin-bottom: 0; }
        table { width: 100%; border-collapse: collapse; }
        th { background: #faf6f3; font-size: 9px; text-transform: uppercase; padding: 3px 6px; border-bottom: 1px solid #ddd; color: #888; font-weight: 700; }
        td { padding: 3px 6px; border-bottom: 1px solid #eee; font-size: 10px; }
        .col-item { text-align: left; width: 38%; }
        .col-tipo { text-align: right; width: 10%; }
        .col-media { text-align: right; width: 12%; color: #888; font-size: 9px; }
        .col-ultimo { text-align: right; width: 12%; color: #888; font-size: 9px; }
        .col-qtd { text-align: right; width: 10%; font-weight: 700; color: #7A1F38; }
        .col-pago { text-align: right; width: 18%; }
        .preco-blank { border-bottom: 1px solid #999; display: inline-block; width: 70px; }
        .total { margin-top: 12px; padding: 8px 12px; background: #fdf4e0; border-left: 3px solid #E9A93A; font-size: 11px; }
        .total strong { color: #c98e1f; }
        .footer { margin-top: 14px; font-size: 8px; color: #888; text-align: center; border-top: 1px solid #ddd; padding-top: 6px; }
      </style>
    </head>
    <body>
      <h1>Peixaria Primus — Lista de Compras</h1>
      <div class="subtitle">${hoje.toLocaleDateString('pt-BR')} · ${hoje.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</div>
  `;

  let totalEstimado = 0;
  let totalItens = 0;

  for (const cat of categorias) {
    const itensCat = itens
      .filter(i => i.categoriaId === cat.id && getQtdParaPdf(i.id) > 0)
      .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
    if (itensCat.length === 0) continue;

    html += `<h2 style="background:${cat.cor}">${escHtml(cat.nome)}</h2>`;
    html += `<table>`;
    html += `<thead><tr>
      <th class="col-item">Item</th>
      <th class="col-tipo">Tipo</th>
      <th class="col-media">Méd. ${mediaN}</th>
      <th class="col-ultimo">Última</th>
      <th class="col-qtd">Qtd</th>
      <th class="col-pago">Preço pago</th>
    </tr></thead><tbody>`;

    for (const item of itensCat) {
      const qtd = getQtdParaPdf(item.id);
      const media = calcularMediaPrecos(item, mediaN);
      const ultimo = item.ultimoPreco;
      const ref = media || ultimo || 0;
      totalEstimado += qtd * ref;
      totalItens++;

      html += `<tr>
        <td class="col-item">${escHtml(item.nome)}${legendaMarcasTamanho(item) ? `<br><span style="font-size:9px;color:#888">${escHtml(legendaMarcasTamanho(item))}</span>` : ''}</td>
        <td class="col-tipo">${escHtml(item.tipo || '—')}</td>
        <td class="col-media">${media ? fmtMoeda(media) : '—'}</td>
        <td class="col-ultimo">${ultimo ? fmtMoeda(ultimo) : '—'}</td>
        <td class="col-qtd">${qtd}</td>
        <td class="col-pago"><span class="preco-blank"></span></td>
      </tr>`;
    }

    html += `</tbody></table>`;
  }

  html += `
    <div class="total">
      <strong>${totalItens} itens</strong> · Estimativa baseada em médias: <strong>${fmtMoeda(totalEstimado)}</strong>
    </div>
    <div class="footer">Peixaria Primus · Cuiabá/MT</div>
    <script>document.title = '${nomeArquivo}';</script>
    </body></html>
  `;

  w.document.write(html);
  w.document.close();
  setTimeout(() => w.print(), 500);
}

// ============================================================================
// FINALIZAR COMPRA
// ============================================================================

async function tratarFinalizarCompra() {
  const itensEnriquecidos = [];
  let total = 0;

  for (const item of itens) {
    const estado = listaAtualMap[item.id];
    if (!estado) continue;
    const qtd = parseFloat(estado.qtd) || 0;
    const preco = parseFloat(estado.preco) || 0;
    if (qtd <= 0) continue;
    const cat = categorias.find(c => c.id === item.categoriaId);
    const sub = qtd * preco;
    itensEnriquecidos.push({
      itemId: item.id,
      nome: item.nome,
      tipo: item.tipo || '',
      categoriaId: item.categoriaId,
      categoriaNome: cat?.nome || '?',
      categoriaCor: cat?.cor || '#7A1F38',
      qtd, preco, subtotal: sub,
      comprado: !!estado.comprado,
      fornecedor: item.fornecedorPreferido || '',
      insumoId: item.insumoId || null,
      // v20: o que foi comprado de fato
      marca: estado.marca || null,
      tamanhoValor: estado.tamanhoValor || null,
      tamanhoUnidade: estado.tamanhoUnidade || null,
      tamanhoBase: (() => {
        if (!item.insumoId || !(estado.tamanhoValor > 0)) return null;
        const ins = insumos.find(x => x.id === item.insumoId);
        return ins ? tamanhoParaBaseInsumo(estado.tamanhoValor, estado.tamanhoUnidade, ins.unidade || 'KG') : null;
      })()
    });
    total += sub;
  }

  if (!itensEnriquecidos.length) {
    showToast('⚠ Nenhum item com quantidade na lista', 'error');
    return;
  }

  const semPreco = itensEnriquecidos.filter(i => !i.preco).length;
  let msg = `Finalizar compra com ${itensEnriquecidos.length} itens (${fmtMoeda(total)})?`;
  if (semPreco > 0) {
    msg += `\n\n⚠ Atenção: ${semPreco} itens sem preço preenchido.`;
  }
  msg += '\n\nA lista será arquivada no histórico.';

  if (!confirm(msg)) return;

  try {
    await finalizarCompra(itensEnriquecidos, total);
    showToast('✓ Compra finalizada e arquivada', 'success');
    setTimeout(() => switchTab('historico'), 400);
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
    console.error(e);
  }
}

// ============================================================================
// TABS
// ============================================================================

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
  $('tab-criar').style.display = tab === 'criar' ? 'block' : 'none';
  $('tab-atual').style.display = tab === 'atual' ? 'block' : 'none';
  $('tab-historico').style.display = tab === 'historico' ? 'block' : 'none';
  $('tab-fornecedores').style.display = tab === 'fornecedores' ? 'block' : 'none';
  $('tab-cardapio').style.display = tab === 'cardapio' ? 'block' : 'none';
  $('tab-vendas').style.display = tab === 'vendas' ? 'block' : 'none';
  $('tab-limpeza').style.display = tab === 'limpeza' ? 'block' : 'none';
  $('tab-equipe').style.display = tab === 'equipe' ? 'block' : 'none';
  if (tab === 'historico') renderHistorico();
  if (tab === 'fornecedores') renderFornecedores();
  if (tab === 'cardapio') {
    switchSubTabCardapio(currentSubTabCardapio || 'insumos');
  }
  if (tab === 'vendas') {
    switchSubTabVendas(currentSubTabVendas || 'dados');
  }
  if (tab === 'limpeza') switchSubTabLimpeza(currentSubTabLimpeza || 'painel');
  if (tab === 'equipe') renderEquipe();
}

// ============================================================================
// ABA VENDAS - sub-navegação
// ============================================================================

function switchSubTabVendas(sub) {
  currentSubTabVendas = sub;
  document.querySelectorAll('[data-vendas-subtab]').forEach(b => {
    b.classList.toggle('active', b.dataset.vendasSubtab === sub);
  });
  $('vendas-subtab-importar').style.display = sub === 'importar' ? 'block' : 'none';
  $('vendas-subtab-calendario').style.display = sub === 'calendario' ? 'block' : 'none';
  $('vendas-subtab-dados').style.display = sub === 'dados' ? 'block' : 'none';
  $('vendas-subtab-vinculos').style.display = sub === 'vinculos' ? 'block' : 'none';
  $('vendas-subtab-cmv').style.display = sub === 'cmv' ? 'block' : 'none';
  $('vendas-subtab-analises').style.display = sub === 'analises' ? 'block' : 'none';
  $('vendas-subtab-clientes').style.display = sub === 'clientes' ? 'block' : 'none';
  $('vendas-subtab-compras').style.display = sub === 'compras' ? 'block' : 'none';

  if (sub === 'calendario') renderCalendario();
  if (sub === 'dados') renderDadosVendas();
  if (sub === 'vinculos') renderVinculos();
  if (sub === 'cmv') renderCMVReal();
  if (sub === 'analises') renderAnalises();
  if (sub === 'clientes') renderClientes();
  if (sub === 'compras') renderCompras();
}

// ============================================================================
// VENDAS - Importação
// ============================================================================

function analisarRelatorio() {
  const texto = $('vendas-textarea').value.trim();

  // Reset
  $('vendas-preview').style.display = 'none';
  $('vendas-erro').style.display = 'none';
  vendasPreviewParseado = null;

  if (!texto) {
    $('vendas-erro').textContent = '⚠ Cole o relatório do Gestor Food antes de analisar';
    $('vendas-erro').style.display = 'block';
    return;
  }

  const resultado = parseRelatorioGestorFood(texto);

  if (!resultado.sucesso) {
    $('vendas-erro').textContent = '⚠ ' + resultado.mensagem;
    $('vendas-erro').style.display = 'block';
    return;
  }

  vendasPreviewParseado = resultado;

  // Preenche resumo
  $('prev-dias').textContent = resultado.totalDias;
  $('prev-produtos').textContent = resultado.totalProdutos;
  $('prev-receita').textContent = fmtMoeda(resultado.totalReceita);

  // Período
  const periodoTxt = resultado.totalDias === 1
    ? `📅 Dia: ${formatarDataBR(resultado.dataInicio)}`
    : `📅 Período: ${formatarDataBR(resultado.dataInicio)} até ${formatarDataBR(resultado.dataFim)}`;
  $('prev-periodo').textContent = periodoTxt;

  // Verifica quais dias já existem
  const diasJaExistentes = [];
  const diasNovos = [];
  for (const data of Object.keys(resultado.vendasPorDia)) {
    if (vendasDias.find(vd => vd.data === data)) {
      diasJaExistentes.push(data);
    } else {
      diasNovos.push(data);
    }
  }

  // Alerta de sobrescrita
  if (diasJaExistentes.length > 0) {
    let alerta = `⚠️ <strong>Atenção:</strong> ${diasJaExistentes.length} dia(s) já estão importados e serão <strong>substituídos</strong>:<br>`;
    alerta += diasJaExistentes.map(d => formatarDataBR(d)).join(', ');
    $('prev-alerta').innerHTML = alerta;
    $('prev-alerta').style.display = 'block';
  } else {
    $('prev-alerta').style.display = 'none';
  }

  // Lista resumida de dias
  let listaHtml = '<div style="background:#fafaf9;border-radius:6px;padding:6px 10px;max-height:200px;overflow-y:auto">';
  for (const data of Object.keys(resultado.vendasPorDia).sort()) {
    const d = resultado.vendasPorDia[data];
    const tag = diasJaExistentes.includes(data)
      ? '<span class="dia-preview-substitui">⚠ SUBSTITUI</span>'
      : '<span class="dia-preview-novo">✓ NOVO</span>';
    listaHtml += `<div class="dia-preview-item">`;
    listaHtml += `<span><span class="dia-preview-data">${formatarDataBR(data)}</span> ${tag}</span>`;
    listaHtml += `<span class="dia-preview-info">${d.produtos.length} produtos · ${fmtMoeda(d.totalReceita)}</span>`;
    listaHtml += `</div>`;
  }
  listaHtml += '</div>';
  $('prev-dias-lista').innerHTML = listaHtml;

  $('vendas-preview').style.display = 'block';
  // Rola pra preview
  setTimeout(() => $('vendas-preview').scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
}

async function confirmarImportacao() {
  if (!vendasPreviewParseado) return;

  const btn = $('btn-confirmar-importacao');
  btn.disabled = true;
  btn.textContent = 'Importando...';

  try {
    const userName = userCtx?.username || 'sistema';
    await salvarVendasImportadas(vendasPreviewParseado.vendasPorDia, userName);

    const totalDias = vendasPreviewParseado.totalDias;
    showToast(`✓ ${totalDias} dia(s) importado(s) com sucesso!`, 'success');

    // Limpa tudo
    $('vendas-textarea').value = '';
    $('vendas-preview').style.display = 'none';
    vendasPreviewParseado = null;

    // Vai pra sub-aba calendário pra ver o resultado
    switchSubTabVendas('calendario');
  } catch (e) {
    showToast('⚠ Erro ao importar: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Confirmar Importação';
  }
}

function cancelarImportacao() {
  $('vendas-preview').style.display = 'none';
  vendasPreviewParseado = null;
}

function limparTextarea() {
  $('vendas-textarea').value = '';
  $('vendas-preview').style.display = 'none';
  $('vendas-erro').style.display = 'none';
  vendasPreviewParseado = null;
  $('vendas-textarea').focus();
}

// ============================================================================
// VENDAS - Calendário
// ============================================================================

const NOMES_MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

function renderCalendario() {
  // Atualiza título
  $('cal-titulo').textContent = `${NOMES_MESES[calendarioMes]} ${calendarioAno}`;

  // Stats globais
  $('cal-dias-total').textContent = `${vendasDias.length} dias`;

  // Stats do mês
  const mesStr = String(calendarioMes + 1).padStart(2, '0');
  const anoStr = String(calendarioAno);
  const diasDoMes = vendasDias.filter(vd => {
    return vd.data && vd.data.startsWith(`${anoStr}-${mesStr}`);
  });
  $('cal-dias-mes').textContent = diasDoMes.length;
  const receitaMes = diasDoMes.reduce((sum, vd) => sum + (vd.totalReceita || 0), 0);
  $('cal-receita-mes').textContent = fmtMoeda(receitaMes);

  // Monta grid
  const primeiroDia = new Date(calendarioAno, calendarioMes, 1);
  const ultimoDia = new Date(calendarioAno, calendarioMes + 1, 0);
  const diaSemanaInicio = primeiroDia.getDay();  // 0=domingo
  const totalDiasMes = ultimoDia.getDate();
  const hoje = new Date();
  const ehMesAtual = hoje.getFullYear() === calendarioAno && hoje.getMonth() === calendarioMes;

  let html = '<div class="calendario-grid">';

  // Cabeçalho com dias da semana
  html += '<div class="calendario-header">';
  ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].forEach(d => {
    html += `<div class="calendario-header-dia">${d}</div>`;
  });
  html += '</div>';

  // Corpo do calendário
  html += '<div class="calendario-body">';

  // Células vazias antes do dia 1
  for (let i = 0; i < diaSemanaInicio; i++) {
    html += '<div class="calendario-celula vazio"></div>';
  }

  // Células dos dias
  for (let dia = 1; dia <= totalDiasMes; dia++) {
    const diaStr = String(dia).padStart(2, '0');
    const dataISO = `${anoStr}-${mesStr}-${diaStr}`;
    const venda = vendasDias.find(vd => vd.data === dataISO);

    let cls = 'calendario-celula';
    if (venda) cls += ' tem-vendas';
    if (ehMesAtual && hoje.getDate() === dia) cls += ' hoje';

    if (venda) {
      const receita = venda.totalReceita || 0;
      const receitaFmt = receita >= 1000 ? `R$${(receita / 1000).toFixed(1)}k` : `R$${receita.toFixed(0)}`;
      html += `<div class="${cls}" data-dia="${dataISO}">`;
      html += `<div class="marca">✓</div>`;
      html += `<div>${dia}</div>`;
      html += `<div class="valor-receita">${receitaFmt}</div>`;
      html += `</div>`;
    } else {
      html += `<div class="${cls}">${dia}</div>`;
    }
  }

  html += '</div>';

  // Legenda
  html += '<div class="calendario-legenda">';
  html += '<div class="calendario-legenda-item"><div class="calendario-legenda-quadrado" style="background:#dcfce7;border-color:#86efac"></div>Com vendas importadas</div>';
  html += '<div class="calendario-legenda-item"><div class="calendario-legenda-quadrado" style="background:#fafaf9"></div>Sem importação</div>';
  html += '<div class="calendario-legenda-item">👆 Clique em um dia para ver detalhes</div>';
  html += '</div>';

  html += '</div>';

  $('calendario-grid').innerHTML = html;

  // Esconde detalhes se mudou de mês
  if (diaSelecionadoCalendario && !diaSelecionadoCalendario.startsWith(`${anoStr}-${mesStr}`)) {
    $('dia-detalhes').style.display = 'none';
    diaSelecionadoCalendario = null;
  }
}

function renderDetalhesDia(dataISO) {
  const dia = vendasDias.find(vd => vd.data === dataISO);
  if (!dia) {
    $('dia-detalhes').style.display = 'none';
    return;
  }

  diaSelecionadoCalendario = dataISO;

  const vendasDoDia = vendas.filter(v => v.data === dataISO);
  // Ordena por receita (maior primeiro)
  vendasDoDia.sort((a, b) => (b.total || 0) - (a.total || 0));

  $('dia-detalhes-titulo').textContent = `📅 ${formatarDataBR(dataISO)} — ${dia.totalPratos} produtos · ${fmtMoeda(dia.totalReceita)}`;

  let html = '';
  if (vendasDoDia.length === 0) {
    html = '<div style="text-align:center;color:var(--muted);padding:14px">Sem vendas neste dia</div>';
  } else {
    for (const v of vendasDoDia) {
      html += `<div class="venda-card">`;
      html += `<div class="venda-card-info">`;
      html += `<div class="venda-card-nome">${escHtml(v.produtoNome)}</div>`;
      html += `<div class="venda-card-meta">${v.quantidade} un · ${fmtMoeda(v.subtotal)} subtotal`;
      if (v.desconto < 0) html += ` · ${fmtMoeda(v.desconto)} desc`;
      html += `</div>`;
      html += `</div>`;
      html += `<div>`;
      html += `<div class="venda-card-valor">${fmtMoeda(v.total)}</div>`;
      html += `</div>`;
      html += `</div>`;
    }
  }

  $('dia-detalhes-conteudo').innerHTML = html;
  $('dia-detalhes').style.display = 'block';
  setTimeout(() => $('dia-detalhes').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
}

async function deletarDiaSelecionado() {
  if (!diaSelecionadoCalendario) return;
  const dataFmt = formatarDataBR(diaSelecionadoCalendario);
  if (!confirm(`Remover a importação do dia ${dataFmt}?\n\nTodas as vendas deste dia serão apagadas.`)) return;

  try {
    await deletarVendasDoDia(diaSelecionadoCalendario);
    showToast(`✓ Vendas de ${dataFmt} removidas`, 'success');
    $('dia-detalhes').style.display = 'none';
    diaSelecionadoCalendario = null;
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

function navegarMes(delta) {
  calendarioMes += delta;
  if (calendarioMes < 0) {
    calendarioMes = 11;
    calendarioAno--;
  } else if (calendarioMes > 11) {
    calendarioMes = 0;
    calendarioAno++;
  }
  $('dia-detalhes').style.display = 'none';
  diaSelecionadoCalendario = null;
  renderCalendario();
}

// ============================================================================
// VENDAS - Dados (agregação por produto)
// ============================================================================

function renderDadosVendas() {
  // Stats gerais
  const totalReceita = vendas.reduce((sum, v) => sum + (v.total || 0), 0);
  const totalQtd = vendas.reduce((sum, v) => sum + (v.quantidade || 0), 0);
  const ticket = totalQtd > 0 ? totalReceita / totalQtd : 0;

  $('dados-receita').textContent = fmtMoeda(totalReceita);
  $('dados-qtd').textContent = Math.round(totalQtd);
  $('dados-ticket').textContent = fmtMoeda(ticket);

  // Agrega por produto (soma todos os dias)
  const agrupado = {};
  for (const v of vendas) {
    const nome = v.produtoNome;
    if (!agrupado[nome]) {
      agrupado[nome] = { nome, quantidade: 0, total: 0, dias: new Set() };
    }
    agrupado[nome].quantidade += v.quantidade || 0;
    agrupado[nome].total += v.total || 0;
    agrupado[nome].dias.add(v.data);
  }

  let produtos = Object.values(agrupado);
  // Filtro de busca
  if (searchVendas) {
    const t = searchVendas.toLowerCase();
    produtos = produtos.filter(p => (p.nome || '').toLowerCase().includes(t));
  }
  // Ordena por receita (maior primeiro)
  produtos.sort((a, b) => b.total - a.total);

  const el = $('lista-vendas');

  if (!vendas.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">📊</div>
      <div class="empty-state-text">Nenhuma venda importada ainda.<br>Vá em <strong>📥 Importar</strong> para começar.</div>
    </div>`;
    $('search-vendas-clear').style.display = 'none';
    return;
  }

  if (!produtos.length) {
    el.innerHTML = `<div class="empty-msg">Nenhum produto encontrado para "<strong>${escHtml(searchVendas)}</strong>"</div>`;
    $('search-vendas-clear').style.display = 'block';
    return;
  }

  let html = '';
  for (const p of produtos) {
    html += `<div class="venda-card">`;
    html += `<div class="venda-card-info">`;
    html += `<div class="venda-card-nome">${escHtml(p.nome)}</div>`;
    html += `<div class="venda-card-meta">${Math.round(p.quantidade)} un vendidas · ${p.dias.size} dia(s)</div>`;
    html += `</div>`;
    html += `<div>`;
    html += `<div class="venda-card-valor">${fmtMoeda(p.total)}</div>`;
    html += `<div class="venda-card-qtd">${fmtMoeda(p.total / p.quantidade)}/un</div>`;
    html += `</div>`;
    html += `</div>`;
  }

  el.innerHTML = html;
  $('search-vendas-clear').style.display = searchVendas ? 'block' : 'none';
}

// ============================================================================
// VENDAS - Vínculos PDV ↔ Ficha (Fase 3B)
// ============================================================================

// Sincronização automática: sempre que chegam vendas, se houver vendas órfãs
// (sem ficha) de produtos que JÁ têm vínculo conhecido, aplica o vínculo sozinho.
// Roda em segundo plano, só quando há o que fazer. Flag evita reentrância/loop.
let _autoSincVinculosAtivo = false;
async function autoSincronizarVinculos() {
  if (_autoSincVinculosAtivo) return;
  const resolvidos = new Set();
  for (const v of vendas) {
    if (v.fichaId || v.ignorado) resolvidos.add((v.produtoNome || '').trim().toUpperCase());
  }
  const temOrfaComVinculo = vendas.some(v =>
    !v.fichaId && !v.ignorado && resolvidos.has((v.produtoNome || '').trim().toUpperCase())
  );
  if (!temOrfaComVinculo) return;
  _autoSincVinculosAtivo = true;
  try {
    const n = await ressincronizarVinculos();
    if (n > 0) showToast(`🔄 ${n} venda(s) vinculada(s) automaticamente`, 'success');
  } catch (e) {
    console.error('[auto-sinc vínculos]', e);
  } finally {
    _autoSincVinculosAtivo = false;
  }
}

async function tratarRessincronizarVinculos() {
  if (!confirm('Aplicar os vínculos que já existem às vendas que ainda estão sem ficha (ex: meses que você acabou de importar)?\n\nNÃO altera nada do que você já vinculou — só preenche as vendas órfãs com o mesmo vínculo dos produtos iguais.')) return;
  try {
    showToast('⏳ Re-sincronizando vínculos...', '');
    const n = await ressincronizarVinculos();
    showToast(n ? `✓ ${n} venda(s) revinculada(s)` : 'Nada a revincular — já está tudo sincronizado', 'success');
    renderVinculos();
  } catch (e) {
    console.error('[ressincronizar]', e);
    showToast('⚠ Erro ao re-sincronizar: ' + e.message, 'error');
  }
}

async function tratarCriarFichasPendentes() {
  let pessoas = {};
  try {
    pessoas = await getPessoasPorProduto();
  } catch (e) {
    showToast('⚠ Não consegui ler as pessoas por produto', 'error');
    return;
  }

  // Pratos = produtos vendidos com pessoas > 0 configurado, ainda sem ficha e não ignorados
  const produtos = agregarVendasPorProduto(vendas);
  const pendentes = produtos.filter(p => {
    const n = pessoas[(p.nome || '').trim().toUpperCase()];
    return (n > 0) && !p.fichaId && !p.ignorado;
  });

  if (!pendentes.length) {
    showToast('Nenhum prato pendente — os pratos já têm ficha', 'success');
    return;
  }

  const nomes = pendentes.map(p => p.nome);
  const msg = `Criar ${pendentes.length} ficha(s) vazia(s) para os pratos abaixo e já vinculá-las?\n\n`
    + nomes.slice(0, 15).join('\n')
    + (nomes.length > 15 ? `\n… e mais ${nomes.length - 15}` : '')
    + `\n\nElas aparecem em Fichas Técnicas marcadas como PENDENTE, pra você preencher os ingredientes depois.`;
  if (!confirm(msg)) return;

  let criadas = 0, erros = 0;
  for (const nome of nomes) {
    try {
      const fichaId = await criarFicha({ nome, nomeNoPDV: nome, ehPrePreparo: false, ingredientes: [] });
      await vincularVendaAFicha(nome, fichaId);
      criadas++;
    } catch (e) {
      console.error('[criarFichasPendentes]', nome, e);
      erros++;
    }
  }
  showToast(`✓ ${criadas} ficha(s) criada(s) e vinculada(s)` + (erros ? ` · ${erros} com erro` : ''), erros ? 'error' : 'success');
  renderVinculos();
}

function renderVinculos() {
  // Agrega vendas por produto
  const produtos = agregarVendasPorProduto(vendas);

  // Stats
  $('vinc-total').textContent = produtos.length;
  const vinculados = produtos.filter(p => p.fichaId).length;
  const ignorados = produtos.filter(p => p.ignorado).length;
  const pendentes = produtos.filter(p => !p.fichaId && !p.ignorado).length;
  $('vinc-vinculados').textContent = vinculados;
  $('vinc-pendentes').textContent = pendentes;

  // Aplica filtros
  let filtrados = produtos;
  if (filtroVinculos === 'pendentes') {
    filtrados = filtrados.filter(p => !p.fichaId && !p.ignorado);
  } else if (filtroVinculos === 'vinculados') {
    filtrados = filtrados.filter(p => p.fichaId);
  } else if (filtroVinculos === 'ignorados') {
    filtrados = filtrados.filter(p => p.ignorado);
  }

  if (searchVinculos) {
    const t = searchVinculos.toLowerCase();
    filtrados = filtrados.filter(p => (p.nome || '').toLowerCase().includes(t));
  }

  // Ordena: pendentes primeiro (maior receita), depois vinculados, depois ignorados
  filtrados.sort((a, b) => {
    const prioridadeA = a.ignorado ? 2 : (a.fichaId ? 1 : 0);
    const prioridadeB = b.ignorado ? 2 : (b.fichaId ? 1 : 0);
    if (prioridadeA !== prioridadeB) return prioridadeA - prioridadeB;
    return b.total - a.total;  // dentro do mesmo grupo, maior receita primeiro
  });

  const el = $('lista-vinculos');

  if (!vendas.length) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🔗</div>
      <div class="empty-state-text">Nenhuma venda importada ainda.<br>Vá em <strong>📥 Importar</strong> primeiro.</div>
    </div>`;
    return;
  }

  if (!filtrados.length) {
    const txt = filtroVinculos === 'pendentes'
      ? 'Não há produtos pendentes — todos foram vinculados ou ignorados! 🎉'
      : 'Nenhum produto encontrado com os filtros aplicados';
    el.innerHTML = `<div class="empty-msg">${txt}</div>`;
    return;
  }

  // Monta lista de opções de fichas (pra dropdown)
  const fichasOrdenadas = [...fichas].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));

  let html = '';
  for (const p of filtrados) {
    const ficha = p.fichaId ? fichas.find(f => f.id === p.fichaId) : null;

    let cls = 'vinculo-card';
    if (p.ignorado) cls += ' ignorado';
    else if (p.fichaId) cls += ' vinculado';
    else cls += ' pendente';

    html += `<div class="${cls}">`;

    // Header (nome + receita)
    html += `<div class="vinculo-header">`;
    html += `<div class="vinculo-nome">`;
    html += `<div class="vinculo-nome-produto">${escHtml(p.nome)}</div>`;
    html += `<div class="vinculo-nome-meta">${Math.round(p.quantidade)} un · ${p.dias} dia(s)</div>`;
    html += `</div>`;
    html += `<div class="vinculo-valor">${fmtMoeda(p.total)}</div>`;
    html += `</div>`;

    // Linha de ação (varia conforme status)
    html += `<div class="vinculo-acao">`;

    if (p.ignorado) {
      html += `<span class="vinculo-status ignorado">🚫 Ignorado</span>`;
      html += `<button class="vinculo-btn-sm" data-action="vinc-desfazer-ignorar" data-produto="${escHtml(p.nome)}">Desfazer</button>`;
    } else if (p.fichaId && ficha) {
      html += `<span class="vinculo-status ok">✅ Vinculado a: <strong>${escHtml(ficha.nome)}</strong></span>`;
      html += `<div style="flex:1"></div>`;
      html += `<button class="vinculo-btn-sm" data-action="vinc-editar" data-produto="${escHtml(p.nome)}">✏️ Trocar</button>`;
      html += `<button class="vinculo-btn-sm danger" data-action="vinc-desvincular" data-produto="${escHtml(p.nome)}">Desvincular</button>`;
    } else if (p.fichaId && !ficha) {
      html += `<span class="vinculo-status pendente">⚠ Ficha apagada</span>`;
      html += `<button class="vinculo-btn-sm" data-action="vinc-desvincular" data-produto="${escHtml(p.nome)}">Limpar</button>`;
    } else {
      // Pendente - mostra dropdown pra escolher
      html += `<span class="vinculo-status pendente">⚠️ Sem vínculo</span>`;
      html += `<select class="vinculo-select-ficha" data-action="vinc-selecionar" data-produto="${escHtml(p.nome)}">`;
      html += `<option value="">— Escolher ficha técnica —</option>`;
      for (const f of fichasOrdenadas) {
        if (f.ehPrePreparo) continue;  // pré-preparos não vendem direto
        html += `<option value="${f.id}">${escHtml(f.nome)}</option>`;
      }
      html += `</select>`;
      html += `<button class="vinculo-btn-sm" data-action="vinc-ignorar" data-produto="${escHtml(p.nome)}">🚫 Ignorar</button>`;
    }

    html += `</div>`;
    html += `</div>`;
  }

  el.innerHTML = html;
}

async function vinculoSelecionarFicha(produtoNome, fichaId) {
  if (!fichaId) return;
  try {
    const n = await vincularVendaAFicha(produtoNome, fichaId);
    showToast(`✓ ${n} venda(s) vinculada(s)`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function vinculoDesvincular(produtoNome) {
  if (!confirm(`Desvincular todas as vendas de "${produtoNome}"?`)) return;
  try {
    const n = await desvincularVenda(produtoNome);
    showToast(`✓ ${n} venda(s) desvinculada(s)`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function vinculoEditar(produtoNome) {
  // Permite trocar a ficha vinculada
  const fichasDisponiveis = fichas.filter(f => !f.ehPrePreparo);
  if (!fichasDisponiveis.length) {
    showToast('⚠ Nenhuma ficha disponível', 'error');
    return;
  }
  // Cria prompt simples com lista de opções (numerada)
  let opcoes = 'Escolha a nova ficha:\n\n';
  fichasDisponiveis.forEach((f, i) => {
    opcoes += `${i + 1}. ${f.nome}\n`;
  });
  opcoes += '\nDigite o número:';
  const escolha = prompt(opcoes);
  const idx = parseInt(escolha, 10) - 1;
  if (isNaN(idx) || idx < 0 || idx >= fichasDisponiveis.length) return;

  const novaFicha = fichasDisponiveis[idx];
  try {
    const n = await vincularVendaAFicha(produtoNome, novaFicha.id);
    showToast(`✓ Vinculado a "${novaFicha.nome}" (${n} vendas)`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function vinculoIgnorar(produtoNome) {
  try {
    const n = await marcarProdutoIgnorado(produtoNome, true);
    showToast(`🚫 ${n} venda(s) marcada(s) como ignorada(s)`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

async function vinculoDesfazerIgnorar(produtoNome) {
  try {
    const n = await marcarProdutoIgnorado(produtoNome, false);
    showToast(`✓ ${n} venda(s) reativada(s)`, 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// VENDAS - CMV Real (Fase 3C)
// ============================================================================

// Filtra vendas pelo período selecionado e retorna apenas as vinculadas a fichas
function filtrarVendasPeriodo() {
  return vendas.filter(v => v.fichaId && !v.ignorado && dentroPeriodoCMV(v.data));
}

// v16: semanas de SEGUNDA a DOMINGO. Datas sempre 'YYYY-MM-DD' (hora local).
function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function segundaDaSemana(dataStr) {
  const [a, m, d] = dataStr.split('-').map(n => parseInt(n, 10));
  const dt = new Date(a, m - 1, d);
  dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
  return isoLocal(dt);
}
function domingoDaSemana(segundaStr) {
  const [a, m, d] = segundaStr.split('-').map(n => parseInt(n, 10));
  return isoLocal(new Date(a, m - 1, d + 6));
}
function nomeSemana(segundaStr) {
  const dm = s => `${s.substring(8, 10)}/${s.substring(5, 7)}`;
  const dom = domingoDaSemana(segundaStr);
  return `${dm(segundaStr)} – ${dm(dom)}/${dom.substring(0, 4)}`;
}
function listarSemanasDisponiveis() {
  const set = new Set();
  for (const vd of vendasDias) {
    if (vd.data && vd.data.length >= 10) set.add(segundaDaSemana(vd.data));
  }
  return Array.from(set).sort().reverse();  // mais recentes primeiro
}

// Período selecionado no CMV Real → a data (YYYY-MM-DD) entra?
function dentroPeriodoCMV(data) {
  if (cmvPeriodoTipo === 'todos') return true;
  if (!data) return false;
  if (cmvPeriodoTipo === 'mes-atual') {
    const hoje = new Date();
    return data.startsWith(`${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`);
  }
  if (cmvPeriodoTipo === 'mes-especifico') return cmvMesEspecifico ? data.startsWith(cmvMesEspecifico) : true;
  if (cmvPeriodoTipo === 'semana-atual') return segundaDaSemana(data) === segundaDaSemana(isoLocal(new Date()));
  if (cmvPeriodoTipo === 'semana-especifica') return cmvSemanaEspecifica ? segundaDaSemana(data) === cmvSemanaEspecifica : true;
  return true;
}

// Calcula o CMV real agregado (e também por prato)
function calcularCMVRealCompleto() {
  const vendasVinculadas = filtrarVendasPeriodo();

  // Calcula receita total no período (incluindo pendentes/ignoradas, pra mostrar cobertura)
  const vendasTotaisDoPeriodo = vendas.filter(v => dentroPeriodoCMV(v.data));
  const receitaTotal = vendasTotaisDoPeriodo.reduce((s, v) => s + (v.total || 0), 0);

  // Agrupa por ficha (prato)
  const porFicha = {};

  for (const v of vendasVinculadas) {
    const ficha = fichas.find(f => f.id === v.fichaId);
    if (!ficha) continue;  // ficha foi apagada

    const fichaId = ficha.id;
    if (!porFicha[fichaId]) {
      // Verifica se a ficha tem todos os ingredientes com preço
      let incompleta = false;
      for (const ing of (ficha.ingredientes || [])) {
        const insumo = insumos.find(i => i.id === ing.insumoId);
        if (!insumo || !insumo.precoPorUnidade || insumo.precoPorUnidade <= 0) {
          incompleta = true;
          break;
        }
      }

      porFicha[fichaId] = {
        ficha,
        nome: ficha.nome,
        quantidade: 0,
        receita: 0,
        custo: 0,
        custoPorPorcao: calcularCustoPorPorcao(ficha, insumos, fichas),
        incompleta
      };
    }
    porFicha[fichaId].quantidade += v.quantidade || 0;
    porFicha[fichaId].receita += v.total || 0;
    porFicha[fichaId].custo += (v.quantidade || 0) * porFicha[fichaId].custoPorPorcao;
  }

  // Totais
  // v16: pratos sem custo (ficha sem ingredientes/preço) ficam FORA do CMV —
  // senão entram com custo 0 e puxam o CMV pra baixo (mesma regra da BCG v15).
  const todosPratos = Object.values(porFicha).map(p => ({
    ...p,
    cmv: p.receita > 0 ? p.custo / p.receita : 0
  }));
  const pratos = todosPratos.filter(p => p.custoPorPorcao > 0);
  const pratosSemCusto = todosPratos.filter(p => !(p.custoPorPorcao > 0)).sort((a, b) => b.receita - a.receita);
  const receitaSemCusto = pratosSemCusto.reduce((s, p) => s + p.receita, 0);

  const receitaVinculada = pratos.reduce((s, p) => s + p.receita, 0);
  const custoTotal = pratos.reduce((s, p) => s + p.custo, 0);
  const margem = receitaVinculada - custoTotal;
  const cmvReal = receitaVinculada > 0 ? custoTotal / receitaVinculada : 0;
  const cobertura = receitaTotal > 0 ? receitaVinculada / receitaTotal : 0;

  return {
    receitaVinculada,
    receitaTotal,
    cobertura,
    custoTotal,
    margem,
    cmvReal,
    pratos,
    pratosSemCusto,
    receitaSemCusto,
    cmvAlvo: configPrecificacao.cmvAlvo || 0.30
  };
}

// v16: CMV semana a semana (últimas 12 semanas com venda), independente do filtro
function calcularCMVSemanal(maxSemanas = 12) {
  const custoFicha = {};
  for (const f of fichas) custoFicha[f.id] = calcularCustoPorPorcao(f, insumos, fichas);
  const semanas = {};
  for (const v of vendas) {
    if (!v.data) continue;
    const seg = segundaDaSemana(v.data);
    if (!semanas[seg]) semanas[seg] = { segunda: seg, receitaTotal: 0, receita: 0, custo: 0 };
    const s = semanas[seg];
    s.receitaTotal += v.total || 0;
    if (!v.fichaId || v.ignorado) continue;
    const cpp = custoFicha[v.fichaId];
    if (!(cpp > 0)) continue;  // ficha apagada ou sem custo
    s.receita += v.total || 0;
    s.custo += (v.quantidade || 0) * cpp;
  }
  return Object.values(semanas)
    .sort((a, b) => b.segunda.localeCompare(a.segunda))
    .slice(0, maxSemanas)
    .map(s => ({
      ...s,
      cmv: s.receita > 0 ? s.custo / s.receita : null,
      cobertura: s.receitaTotal > 0 ? s.receita / s.receitaTotal : 0
    }));
}

function renderEvolucaoSemanalCMV() {
  const el = $('cmv-evolucao-semanal');
  if (!el) return;
  const alvoGlobal = configPrecificacao.cmvAlvo || 0.30;
  const semanas = calcularCMVSemanal(12);
  let html = `<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;flex-wrap:wrap;gap:6px">`;
  html += `<span style="font-size:13px;font-weight:700;color:var(--wine)">📅 CMV semana a semana</span>`;
  html += `<span style="font-size:10.5px;color:var(--muted)">seg–dom · últimas ${semanas.length} semanas · alvo ${Math.round(alvoGlobal * 100)}% · toque numa semana pra abrir</span>`;
  html += `</div>`;
  if (!semanas.length) {
    el.innerHTML = html + `<div class="empty-msg">Sem vendas importadas</div>`;
    return;
  }
  const maxCmv = Math.max(alvoGlobal * 1.5, ...semanas.map(s => s.cmv || 0));
  const semanaAtual = segundaDaSemana(isoLocal(new Date()));
  html += `<table class="cmv-tabela"><thead><tr><th>Semana</th><th class="num">Receita c/ custo</th><th class="num">Custo</th><th class="num">CMV</th><th style="width:28%"></th><th class="num">Cobertura</th></tr></thead><tbody>`;
  for (const s of semanas) {
    const selecionada = cmvPeriodoTipo === 'semana-especifica' && cmvSemanaEspecifica === s.segunda;
    let cor = 'background:#f1efe8;color:var(--muted)', barra = '#c9c6bd';
    if (s.cmv != null) {
      const ratio = s.cmv / alvoGlobal;
      if (ratio < 0.80) { cor = 'background:#dcfce7;color:#173404'; barra = '#4d9a2e'; }
      else if (ratio < 1.0) { cor = 'background:#fef9c3;color:#854F0B'; barra = '#E9A93A'; }
      else if (ratio < 1.2) { cor = 'background:#fed7aa;color:#633806'; barra = '#e08a3c'; }
      else { cor = 'background:#fecaca;color:#791F1F'; barra = '#c0392b'; }
    }
    const larg = s.cmv != null ? Math.min(100, (s.cmv / maxCmv) * 100) : 0;
    const posAlvo = Math.min(100, (alvoGlobal / maxCmv) * 100);
    const tagAtual = s.segunda === semanaAtual ? ' <span style="font-size:9.5px;color:var(--muted)">(em andamento)</span>' : '';
    html += `<tr data-action="cmv-abrir-semana" data-semana="${s.segunda}" style="cursor:pointer;${selecionada ? 'background:var(--gold-soft)' : ''}">`;
    html += `<td><strong>${nomeSemana(s.segunda)}</strong>${tagAtual}</td>`;
    html += `<td class="num">${fmtMoeda(s.receita)}</td>`;
    html += `<td class="num">${fmtMoeda(s.custo)}</td>`;
    html += `<td class="num"><span style="display:inline-block;padding:2px 7px;border-radius:6px;font-weight:700;${cor}">${s.cmv != null ? (s.cmv * 100).toFixed(1) + '%' : '—'}</span></td>`;
    html += `<td><div style="position:relative;height:10px;background:#f1efe8;border-radius:5px"><div style="width:${larg}%;height:100%;background:${barra};border-radius:5px"></div><div title="Alvo" style="position:absolute;top:-3px;bottom:-3px;left:${posAlvo}%;width:2px;background:var(--wine)"></div></div></td>`;
    html += `<td class="num" style="color:${s.cobertura < 0.8 ? '#854F0B' : 'var(--muted)'}">${Math.round(s.cobertura * 100)}%</td>`;
    html += `</tr>`;
  }
  html += `</tbody></table>`;
  html += `<div style="font-size:10.5px;color:var(--muted);margin-top:8px;font-style:italic">💡 CMV = custo ÷ receita só dos pratos com ficha e custo calculado. Cobertura = quanto da receita da semana entrou no cálculo. O custo usa os preços atuais dos insumos.</div>`;
  el.innerHTML = html;
}

// Lista os meses disponíveis (com pelo menos uma venda)
function listarMesesDisponiveis() {
  const meses = new Set();
  for (const vd of vendasDias) {
    if (vd.data && vd.data.length >= 7) {
      meses.add(vd.data.substring(0, 7));  // YYYY-MM
    }
  }
  return Array.from(meses).sort().reverse();  // mais recentes primeiro
}

function nomeMes(yyyyMM) {
  const NOMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const [ano, mes] = yyyyMM.split('-');
  return `${NOMES[parseInt(mes, 10) - 1]} ${ano}`;
}

// ===== Sub-aba Clientes: estimativa de pessoas atendidas (pessoas vêm da ficha) =====
const _CLI_DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function _cliIso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function _cliParse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function _cliAdd(s, n) { const d = _cliParse(s); d.setDate(d.getDate() + n); return _cliIso(d); }
function _cliDiff(a, b) { return Math.round((_cliParse(b) - _cliParse(a)) / 86400000); }
function _cliFmt(s) { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; }
function _cliSeg(s) { const d = _cliParse(s); const dow = d.getDay(); d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1)); return _cliIso(d); }
function _cliInt(v) { return Math.round(v || 0).toLocaleString('pt-BR'); }
function _cliPct(v) { return (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%'; }

// Pessoas que a venda representa — lê da ficha vinculada (null se sem ficha/pessoas ou ignorada)
function _cliPessoasDaVenda(v) {
  if (!v.fichaId || v.ignorado) return null;
  const f = fichas.find(x => x.id === v.fichaId);
  if (!f || !(f.pessoasServidas > 0)) return null;
  return f.pessoasServidas;
}

function _cliCalcular(de, ate) {
  const porDia = {};
  let clientes = 0, receita = 0, receitaSemConfig = 0;
  const semConfig = {};
  for (const v of vendas) {
    if (!v.data || v.data < de || v.data > ate) continue;
    const qtd = parseFloat(v.quantidade) || 0;
    const total = parseFloat(v.total) || 0;
    const pes = _cliPessoasDaVenda(v);
    const d = porDia[v.data] || (porDia[v.data] = { clientes: 0, receita: 0 });
    d.receita += total; receita += total;
    if (pes == null) {
      receitaSemConfig += total;
      semConfig[v.produtoNome] = (semConfig[v.produtoNome] || 0) + total;
    } else {
      const c = qtd * pes; d.clientes += c; clientes += c;
    }
  }
  return { porDia, clientes, receita, receitaSemConfig, diasComVenda: Object.keys(porDia).length, semConfig };
}

function _cliAgrupar(porDia, modo) {
  const grupos = {};
  for (const [data, d] of Object.entries(porDia)) {
    let chave, rotulo;
    if (modo === 'dia') { chave = data; rotulo = `${_cliFmt(data)} · ${_CLI_DIAS[_cliParse(data).getDay()]}`; }
    else if (modo === 'semana') { chave = _cliSeg(data); rotulo = `Semana de ${_cliFmt(chave)} a ${_cliFmt(_cliAdd(chave, 6))}`; }
    else if (modo === 'mes') { chave = data.slice(0, 7); const nm = _cliParse(chave + '-01').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); rotulo = nm.charAt(0).toUpperCase() + nm.slice(1); }
    else { const dow = _cliParse(data).getDay(); chave = String((dow + 6) % 7); rotulo = _CLI_DIAS[dow]; }
    const g = grupos[chave] || (grupos[chave] = { chave, rotulo, clientes: 0, receita: 0, dias: 0 });
    g.clientes += d.clientes; g.receita += d.receita; g.dias += 1;
  }
  return Object.values(grupos).sort((a, b) => a.chave.localeCompare(b.chave));
}

function _cliVariacao(atual, anterior) {
  if (!anterior) return '<span style="color:var(--muted)">sem base de comparação</span>';
  const v = (atual - anterior) / anterior;
  const cor = v >= 0 ? '#15803d' : '#791F1F';
  return `<span style="color:${cor};font-weight:700">${v >= 0 ? '▲' : '▼'} ${_cliPct(Math.abs(v))}</span> <span style="color:var(--muted)">vs. anterior</span>`;
}

function _cliUltimaData() { let max = ''; for (const v of vendas) if (v.data && v.data > max) max = v.data; return max || _cliIso(new Date()); }

function aplicarPeriodoClientes() {
  const p = $('cli-periodo').value;
  const fim = _cliUltimaData();
  let de, ate = fim;
  if (p === '7d') de = _cliAdd(fim, -6);
  else if (p === '30d') de = _cliAdd(fim, -29);
  else if (p === '90d') de = _cliAdd(fim, -89);
  else if (p === 'mes') de = fim.slice(0, 8) + '01';
  else if (p === 'mes_ant') { const d = _cliParse(fim.slice(0, 8) + '01'); d.setDate(0); ate = _cliIso(d); de = ate.slice(0, 8) + '01'; }
  else {
    if (!$('cli-de').value || !$('cli-ate').value) { $('cli-de').value = _cliAdd(fim, -29); $('cli-ate').value = fim; }
    renderClientes(); return;
  }
  $('cli-de').value = de; $('cli-ate').value = ate;
  renderClientes();
}

function renderClientes() {
  if (!$('cli-de').value || !$('cli-ate').value) { aplicarPeriodoClientes(); return; }
  const de = $('cli-de').value, ate = $('cli-ate').value;
  if (de > ate) { $('cli-kpis').innerHTML = '<div class="empty-msg">Escolha um período válido.</div>'; $('cli-tabela').innerHTML = ''; $('cli-aviso').innerHTML = ''; return; }

  const atual = _cliCalcular(de, ate);
  const nd = _cliDiff(de, ate) + 1;
  const anterior = _cliCalcular(_cliAdd(de, -nd), _cliAdd(de, -1));

  const media = atual.diasComVenda ? atual.clientes / atual.diasComVenda : 0;
  const ticket = atual.clientes ? atual.receita / atual.clientes : 0;
  const ticketAnt = anterior.clientes ? anterior.receita / anterior.clientes : 0;

  $('cli-kpis').innerHTML = `
    <div class="stat"><div class="stat-label">Clientes estimados</div><div class="stat-value" style="color:#7A1F38">${_cliInt(atual.clientes)}</div><div style="font-size:11px;margin-top:2px">${_cliVariacao(atual.clientes, anterior.clientes)}</div></div>
    <div class="stat"><div class="stat-label">Média por dia aberto</div><div class="stat-value">${_cliInt(media)}</div><div style="font-size:11px;margin-top:2px;color:var(--muted)">${atual.diasComVenda} dia(s) com venda</div></div>
    <div class="stat gold"><div class="stat-label">Faturamento no período</div><div class="stat-value">${fmtMoeda(atual.receita)}</div><div style="font-size:11px;margin-top:2px">${_cliVariacao(atual.receita, anterior.receita)}</div></div>
    <div class="stat"><div class="stat-label">Ticket médio por pessoa</div><div class="stat-value">${fmtMoeda(ticket)}</div><div style="font-size:11px;margin-top:2px">${_cliVariacao(ticket, ticketAnt)}</div></div>`;

  const fracSem = atual.receita ? atual.receitaSemConfig / atual.receita : 0;
  const top = Object.entries(atual.semConfig).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('cli-aviso').innerHTML = fracSem > 0.005
    ? `<div style="background:#fef3c7;border:1px solid #f0c674;border-radius:8px;padding:10px 14px;margin-top:14px;font-size:12px;color:#854F0B;line-height:1.5">⚠ ${_cliPct(fracSem)} do faturamento do período vem de produtos ainda <b>sem "pessoas"</b> na ficha — não entram na conta. Principais: ${top.map(([n]) => escHtml(n)).join(', ')}. Preencha em <b>Cardápio → Fichas Técnicas</b>.</div>`
    : '';

  const modo = $('cli-agrupar').value;
  const grupos = _cliAgrupar(atual.porDia, modo);
  const ehMedia = modo === 'diasemana';
  const valor = g => ehMedia ? g.clientes / g.dias : g.clientes;
  const max = Math.max(1, ...grupos.map(valor));

  $('cli-titulo-tabela').textContent = ehMedia ? 'Média de clientes por dia da semana' : 'Clientes estimados';
  let t = `<thead><tr style="text-align:left;color:var(--muted);font-size:11px"><th style="padding:7px 6px">${ehMedia ? 'Dia da semana' : 'Período'}</th><th style="padding:7px 6px;text-align:right">${ehMedia ? 'Média' : 'Clientes'}</th><th style="padding:7px 6px;width:30%"></th><th style="padding:7px 6px;text-align:right">${ehMedia ? 'Fat. médio' : 'Faturamento'}</th><th style="padding:7px 6px;text-align:right">Ticket</th>${ehMedia ? '<th style="padding:7px 6px;text-align:right">Dias</th>' : ''}</tr></thead><tbody>`;
  if (!grupos.length) t += `<tr><td colspan="6" style="padding:10px;color:var(--muted)">Nenhuma venda nesse período.</td></tr>`;
  for (const g of grupos) {
    const val = valor(g);
    const rec = ehMedia ? g.receita / g.dias : g.receita;
    t += `<tr style="border-top:1px solid var(--line)"><td style="padding:7px 6px">${escHtml(g.rotulo)}</td><td style="padding:7px 6px;text-align:right"><b>${_cliInt(val)}</b></td><td style="padding:7px 6px"><div style="height:10px;border-radius:5px;background:#7A1F38;width:${(val / max * 100).toFixed(1)}%;min-width:2px"></div></td><td style="padding:7px 6px;text-align:right">${fmtMoeda(rec)}</td><td style="padding:7px 6px;text-align:right;color:var(--muted)">${g.clientes ? fmtMoeda(g.receita / g.clientes) : '—'}</td>${ehMedia ? `<td style="padding:7px 6px;text-align:right">${g.dias}</td>` : ''}</tr>`;
  }
  $('cli-tabela').innerHTML = t + '</tbody>';
}

function imprimirRelatorioClientes() {
  const de = $('cli-de').value, ate = $('cli-ate').value;
  if (!de || !ate || de > ate) { showToast('⚠ Escolha um período válido antes de imprimir', 'error'); return; }

  const atual = _cliCalcular(de, ate);
  const media = atual.diasComVenda ? atual.clientes / atual.diasComVenda : 0;
  const ticket = atual.clientes ? atual.receita / atual.clientes : 0;
  const modo = $('cli-agrupar').value;
  const grupos = _cliAgrupar(atual.porDia, modo);
  const ehMedia = modo === 'diasemana';
  const valor = g => ehMedia ? g.clientes / g.dias : g.clientes;
  const hoje = new Date();

  const w = window.open('', '_blank');
  if (!w) { showToast('⚠ O navegador bloqueou a janela de impressão', 'error'); return; }
  let html = `
    <html><head><title>Clientes Estimados — Peixaria Primus</title>
    <style>
      @page { margin: 1cm; size: A4; }
      body { font-family: Arial, sans-serif; font-size: 11px; color: #222; }
      h1 { color: #7A1F38; font-size: 17px; margin-bottom: 2px; border-bottom: 2px solid #E9A93A; padding-bottom: 4px; }
      .subtitle { font-size: 9px; color: #888; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 12px; }
      .kpis { display: flex; gap: 10px; margin-bottom: 14px; }
      .kpi { flex: 1; border: 1px solid #e5e2da; border-radius: 8px; padding: 8px 10px; }
      .kpi .rot { font-size: 9px; color: #888; text-transform: uppercase; }
      .kpi .val { font-size: 18px; font-weight: 700; color: #7A1F38; }
      table { width: 100%; border-collapse: collapse; }
      th { background: #faf6f3; font-size: 9px; text-transform: uppercase; padding: 4px 6px; border-bottom: 1px solid #ddd; color: #888; text-align: right; }
      th.l { text-align: left; }
      td { padding: 4px 6px; border-bottom: 1px solid #eee; font-size: 10px; text-align: right; }
      td.l { text-align: left; }
      .footer { margin-top: 14px; font-size: 8px; color: #888; text-align: center; border-top: 1px solid #ddd; padding-top: 6px; }
    </style></head><body>
    <h1>Peixaria Primus — Clientes Estimados</h1>
    <div class="subtitle">Período: ${_cliFmt(de)} a ${_cliFmt(ate)} · ${atual.diasComVenda} dia(s) com venda · gerado em ${hoje.toLocaleDateString('pt-BR')} ${hoje.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
    <div class="kpis">
      <div class="kpi"><div class="rot">Clientes estimados</div><div class="val">${_cliInt(atual.clientes)}</div></div>
      <div class="kpi"><div class="rot">Média por dia</div><div class="val">${_cliInt(media)}</div></div>
      <div class="kpi"><div class="rot">Faturamento</div><div class="val">${fmtMoeda(atual.receita)}</div></div>
      <div class="kpi"><div class="rot">Ticket/pessoa</div><div class="val">${fmtMoeda(ticket)}</div></div>
    </div>
    <table><thead><tr>
      <th class="l">${ehMedia ? 'Dia da semana' : 'Período'}</th>
      <th>${ehMedia ? 'Média clientes' : 'Clientes'}</th>
      <th>${ehMedia ? 'Fat. médio' : 'Faturamento'}</th>
      <th>Ticket médio</th>${ehMedia ? '<th>Dias</th>' : ''}
    </tr></thead><tbody>`;
  if (!grupos.length) html += `<tr><td colspan="5" class="l">Nenhuma venda nesse período.</td></tr>`;
  for (const g of grupos) {
    const val = valor(g);
    const rec = ehMedia ? g.receita / g.dias : g.receita;
    html += `<tr><td class="l">${escHtml(g.rotulo)}</td><td><b>${_cliInt(val)}</b></td><td>${fmtMoeda(rec)}</td><td>${g.clientes ? fmtMoeda(g.receita / g.clientes) : '—'}</td>${ehMedia ? `<td>${g.dias}</td>` : ''}</tr>`;
  }
  html += `</tbody></table>
    <div class="footer">Peixaria Primus · Cuiabá/MT · estimativa baseada nas pessoas por prato das fichas técnicas</div>
    </body></html>`;
  w.document.write(html);
  w.document.close();
  setTimeout(() => w.print(), 400);
}

function renderCMVReal() {
  // Atualiza dropdown de meses (se mudou)
  const mesesDisponiveis = listarMesesDisponiveis();
  const selectMeses = $('cmv-filtro-mes');
  if (selectMeses.options.length !== mesesDisponiveis.length || selectMeses.options.length === 0) {
    selectMeses.innerHTML = mesesDisponiveis
      .map(m => `<option value="${m}">${nomeMes(m)}</option>`)
      .join('');
  }
  // Se mes-especifico mas sem mês selecionado, escolhe o mais recente
  if (cmvPeriodoTipo === 'mes-especifico' && !cmvMesEspecifico && mesesDisponiveis.length > 0) {
    cmvMesEspecifico = mesesDisponiveis[0];
    selectMeses.value = cmvMesEspecifico;
  }

  // Mostra/esconde select de mês específico
  selectMeses.style.display = cmvPeriodoTipo === 'mes-especifico' ? 'inline-block' : 'none';

  // v16: select de semanas
  const semanasDisponiveis = listarSemanasDisponiveis();
  const selectSemanas = $('cmv-filtro-semana');
  if (selectSemanas.options.length !== semanasDisponiveis.length || selectSemanas.options.length === 0) {
    selectSemanas.innerHTML = semanasDisponiveis
      .map(s => `<option value="${s}">${nomeSemana(s)}</option>`)
      .join('');
  }
  if (cmvPeriodoTipo === 'semana-especifica' && !cmvSemanaEspecifica && semanasDisponiveis.length > 0) {
    cmvSemanaEspecifica = semanasDisponiveis[0];
  }
  if (cmvSemanaEspecifica) selectSemanas.value = cmvSemanaEspecifica;
  selectSemanas.style.display = cmvPeriodoTipo === 'semana-especifica' ? 'inline-block' : 'none';
  $('cmv-filtro-periodo').value = cmvPeriodoTipo;

  // Texto do período
  const hoje = new Date();
  const NOMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  let periodoTxt = '';
  if (cmvPeriodoTipo === 'mes-atual') {
    periodoTxt = `${NOMES[hoje.getMonth()]} ${hoje.getFullYear()}`;
  } else if (cmvPeriodoTipo === 'mes-especifico' && cmvMesEspecifico) {
    periodoTxt = nomeMes(cmvMesEspecifico);
  } else if (cmvPeriodoTipo === 'semana-atual') {
    periodoTxt = `Semana ${nomeSemana(segundaDaSemana(isoLocal(hoje)))} (em andamento)`;
  } else if (cmvPeriodoTipo === 'semana-especifica' && cmvSemanaEspecifica) {
    periodoTxt = `Semana ${nomeSemana(cmvSemanaEspecifica)}`;
  } else {
    periodoTxt = `Todo histórico (${vendasDias.length} dias)`;
  }
  $('cmv-periodo-texto').textContent = periodoTxt;

  renderEvolucaoSemanalCMV();

  // Empty state se não tem vendas vinculadas
  if (!vendas.length) {
    $('cmv-valor-principal').textContent = '—';
    $('cmv-alvo-texto').textContent = 'Importe vendas primeiro';
    $('cmv-status-mensagem').textContent = 'Sem dados';
    $('cmv-status-mensagem').className = '';
    $('cmv-receita').textContent = 'R$ 0,00';
    $('cmv-custo').textContent = 'R$ 0,00';
    $('cmv-margem').textContent = 'R$ 0,00';
    $('cmv-cobertura').textContent = '—';
    $('cmv-margem-pct').textContent = '—';
    $('cmv-tabela-pratos').innerHTML = `<div class="empty-msg">Importe vendas primeiro</div>`;
    $('cmv-aviso-cobertura').style.display = 'none';
    desenharGaugeCMVReal(null, 0.30);
    return;
  }

  const r = calcularCMVRealCompleto();

  if (r.pratos.length === 0) {
    // Tem vendas mas nenhuma vinculada
    $('cmv-valor-principal').textContent = '—';
    $('cmv-alvo-texto').textContent = `Alvo: ${Math.round(r.cmvAlvo * 100)}%`;
    const msg = $('cmv-status-mensagem');
    msg.textContent = '⚠️ Vincule produtos em 🔗 Vínculos para calcular o CMV';
    msg.className = 'cmv-status-atencao';
    $('cmv-receita').textContent = fmtMoeda(0);
    $('cmv-custo').textContent = fmtMoeda(0);
    $('cmv-margem').textContent = fmtMoeda(0);
    $('cmv-cobertura').textContent = `de ${fmtMoeda(r.receitaTotal)} (0%)`;
    $('cmv-margem-pct').textContent = '—';
    $('cmv-tabela-pratos').innerHTML = `<div class="empty-msg">Nenhum prato vinculado neste período</div>`;
    $('cmv-aviso-cobertura').style.display = 'none';
    desenharGaugeCMVReal(null, r.cmvAlvo);
    return;
  }

  // Preenche stats
  $('cmv-receita').textContent = fmtMoeda(r.receitaVinculada);
  $('cmv-custo').textContent = fmtMoeda(r.custoTotal);
  $('cmv-margem').textContent = fmtMoeda(r.margem);
  $('cmv-margem-pct').textContent = r.receitaVinculada > 0
    ? `${((r.margem / r.receitaVinculada) * 100).toFixed(1)}% da receita`
    : '—';
  $('cmv-cobertura').textContent = `de ${fmtMoeda(r.receitaTotal)} (${Math.round(r.cobertura * 100)}%)`;

  // CMV principal
  const cmvPct = (r.cmvReal * 100).toFixed(1);
  $('cmv-valor-principal').textContent = `${cmvPct}%`;
  $('cmv-alvo-texto').textContent = `Alvo: ${Math.round(r.cmvAlvo * 100)}%`;

  // Cor do valor principal
  const ratio = r.cmvReal / r.cmvAlvo;
  let corValor;
  if (ratio < 0.80) corValor = '#173404';
  else if (ratio < 1.0) corValor = '#854F0B';
  else if (ratio < 1.2) corValor = '#633806';
  else corValor = '#791F1F';
  $('cmv-valor-principal').style.color = corValor;

  // Mensagem de status
  const msg = $('cmv-status-mensagem');
  const diffPontos = (r.cmvReal - r.cmvAlvo) * 100;
  if (ratio < 0.80) {
    msg.textContent = `✅ Excelente! Você está LUCRANDO ${Math.abs(diffPontos).toFixed(1)} pontos acima do alvo`;
    msg.className = 'cmv-status-otimo';
  } else if (ratio < 1.0) {
    msg.textContent = `🟡 Próximo ao alvo (${Math.abs(diffPontos).toFixed(1)} pontos abaixo) — saudável`;
    msg.className = 'cmv-status-bom';
  } else if (ratio < 1.2) {
    msg.textContent = `⚠️ Atenção: ${diffPontos.toFixed(1)} pontos acima do alvo — margem apertando`;
    msg.className = 'cmv-status-atencao';
  } else {
    msg.textContent = `🔴 Crítico: ${diffPontos.toFixed(1)} pontos acima do alvo — revisar preços/custos`;
    msg.className = 'cmv-status-critico';
  }

  // Aviso de cobertura
  const aviso = $('cmv-aviso-cobertura');
  let avisoHtml = '';
  if (r.cobertura < 0.80) {
    const naoVinculada = r.receitaTotal - r.receitaVinculada - r.receitaSemCusto;
    avisoHtml += `ℹ️ <strong>Cobertura ${Math.round(r.cobertura * 100)}%</strong> — ${fmtMoeda(Math.max(0, naoVinculada))} de receita ainda não tem ficha vinculada. Para análise mais precisa, vincule mais produtos em <strong>🔗 Vínculos</strong>.`;
  }
  if (r.pratosSemCusto.length) {
    const nomes = r.pratosSemCusto.slice(0, 8).map(p => escHtml(p.nome)).join(', ');
    const mais = r.pratosSemCusto.length > 8 ? ` e +${r.pratosSemCusto.length - 8}` : '';
    avisoHtml += `${avisoHtml ? '<br>' : ''}⚠ <strong>${r.pratosSemCusto.length} prato(s) fora do CMV</strong> (${fmtMoeda(r.receitaSemCusto)}) — vinculados, mas a ficha não tem custo (sem ingredientes ou sem preço): ${nomes}${mais}.`;
  }
  if (avisoHtml) {
    aviso.innerHTML = avisoHtml;
    aviso.style.display = 'block';
  } else {
    aviso.style.display = 'none';
  }

  // Desenha gauge
  desenharGaugeCMVReal(r.cmvReal, r.cmvAlvo);

  // Tabela de pratos
  renderTabelaCMV(r.pratos);
}

function renderTabelaCMV(pratos) {
  if (!pratos.length) {
    $('cmv-tabela-pratos').innerHTML = `<div class="empty-msg">Nenhum prato com vendas vinculadas</div>`;
    return;
  }

  // Ordena
  if (cmvOrdenacao === 'receita') {
    pratos.sort((a, b) => b.receita - a.receita);
  } else {
    pratos.sort((a, b) => b.cmv - a.cmv);  // pior CMV no topo (chama atenção)
  }

  let html = '<table class="cmv-tabela">';
  html += '<thead><tr>';
  html += '<th>Prato</th>';
  html += '<th class="num">Vendido</th>';
  html += '<th class="num">Receita</th>';
  html += '<th class="num">Custo</th>';
  html += '<th class="num">CMV</th>';
  html += '</tr></thead><tbody>';

  for (const p of pratos) {
    const cmvAlvo = p.ficha.cmvAlvoCustom ?? configPrecificacao.cmvAlvo ?? 0.30;
    const ratio = cmvAlvo > 0 ? p.cmv / cmvAlvo : 0;
    let corPct;
    if (ratio < 0.80) corPct = 'background:#dcfce7;color:#173404';
    else if (ratio < 1.0) corPct = 'background:#fef9c3;color:#854F0B';
    else if (ratio < 1.2) corPct = 'background:#fed7aa;color:#633806';
    else corPct = 'background:#fecaca;color:#791F1F';

    const cmvPct = (p.cmv * 100).toFixed(1);
    const incompletaBadge = p.incompleta ? `<span class="cmv-incompleta" title="Algum insumo desta ficha não tem preço cadastrado - o CMV está subestimado">⚠ incompleta</span>` : '';

    html += `<tr>`;
    html += `<td><strong>${escHtml(p.nome)}</strong>${incompletaBadge}</td>`;
    html += `<td class="num">${Math.round(p.quantidade)} un</td>`;
    html += `<td class="num">${fmtMoeda(p.receita)}</td>`;
    html += `<td class="num">${fmtMoeda(p.custo)}</td>`;
    html += `<td class="num"><span class="pct" style="${corPct}">${cmvPct}%</span></td>`;
    html += `</tr>`;
  }

  html += '</tbody></table>';
  $('cmv-tabela-pratos').innerHTML = html;
}

// Desenha o gauge principal de CMV Real (versão maior do gauge do modal de ficha)
function desenharGaugeCMVReal(cmv, cmvAlvo) {
  const arc = $('cmv-gauge-arc');
  const needle = $('cmv-gauge-needle');

  if (cmv === null || cmv <= 0) {
    arc.setAttribute('d', '');
    arc.setAttribute('stroke', '#888780');
    needle.setAttribute('x2', '100');
    needle.setAttribute('y2', '100');
    needle.setAttribute('stroke', '#444441');
    return;
  }

  const ratio = cmv / cmvAlvo;
  const ratioLimitado = Math.max(0, Math.min(2, ratio));
  const angulo = 180 - (ratioLimitado / 2) * 180;
  const anguloRad = angulo * Math.PI / 180;

  // Centro do gauge: (100, 100), raio: 70 (maior que o do modal)
  const cx = 100, cy = 100, r = 70;
  const px = cx + r * Math.cos(Math.PI - anguloRad);
  const py = cy - r * Math.sin(Math.PI - anguloRad);

  const startX = 30, startY = 100;
  const largeArc = (180 - angulo) > 180 ? 1 : 0;
  const arcPath = `M ${startX} ${startY} A ${r} ${r} 0 ${largeArc} 1 ${px.toFixed(2)} ${py.toFixed(2)}`;
  arc.setAttribute('d', arcPath);

  let corArco, corNeedle;
  if (ratio < 0.80) {
    corArco = '#639922'; corNeedle = '#173404';
  } else if (ratio < 1.0) {
    corArco = '#FAC775'; corNeedle = '#854F0B';
  } else if (ratio < 1.2) {
    corArco = '#EF9F27'; corNeedle = '#633806';
  } else {
    corArco = '#E24B4A'; corNeedle = '#791F1F';
  }

  arc.setAttribute('stroke', corArco);
  needle.setAttribute('x2', px.toFixed(2));
  needle.setAttribute('y2', py.toFixed(2));
  needle.setAttribute('stroke', corNeedle);
}

// ============================================================================
// VENDAS - Análises Estratégicas (Fase 3D)
// ============================================================================

// Filtra vendas vinculadas pelo período da análise
function filtrarVendasAnalises() {
  let v = vendas.filter(x => x.fichaId && !x.ignorado);
  if (analisesPeriodoTipo === 'mes-atual') {
    const h = new Date();
    const prefix = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
    v = v.filter(x => x.data && x.data.startsWith(prefix));
  } else if (analisesPeriodoTipo === 'mes-especifico' && analisesMesEspecifico) {
    v = v.filter(x => x.data && x.data.startsWith(analisesMesEspecifico));
  }
  return v;
}

// Agrupa vendas vinculadas por ficha
function agruparVendasPorFicha(vendasFiltradas) {
  const porFicha = {};
  for (const v of vendasFiltradas) {
    const ficha = fichas.find(f => f.id === v.fichaId);
    if (!ficha) continue;
    if (!porFicha[ficha.id]) {
      porFicha[ficha.id] = {
        ficha,
        nome: ficha.nome,
        quantidade: 0,
        receita: 0,
        custoPorPorcao: calcularCustoPorPorcao(ficha, insumos, fichas)
      };
    }
    porFicha[ficha.id].quantidade += v.quantidade || 0;
    porFicha[ficha.id].receita += v.total || 0;
  }
  // Calcula custo total e CMV de cada
  return Object.values(porFicha).map(p => ({
    ...p,
    custo: p.quantidade * p.custoPorPorcao,
    cmv: p.receita > 0 ? (p.quantidade * p.custoPorPorcao) / p.receita : 0,
    margem: p.receita - (p.quantidade * p.custoPorPorcao)
  }));
}

function calcularAnalises() {
  const vendasFiltradas = filtrarVendasAnalises();
  const pratos = agruparVendasPorFicha(vendasFiltradas);

  if (!pratos.length) {
    return { vazio: true };
  }

  const receitaTotal = pratos.reduce((s, p) => s + p.receita, 0);
  const cmvAlvoGlobal = configPrecificacao.cmvAlvo || 0.30;

  // v15: pratos sem custo (ficha sem ingredientes ou sem preço) dariam CMV 0%
  // e margem 100% falsos → ficam fora de âncora, margens, promoção e BCG.
  const pratosComCusto = pratos.filter(p => p.custoPorPorcao > 0);
  const pratosSemCusto = pratos.filter(p => !(p.custoPorPorcao > 0));
  const baseMargem = pratosComCusto.length ? pratosComCusto : pratos;

  // 🏆 Produto âncora: maior valor de "contribuição absoluta para margem"
  // = receita × (1 - cmv) = margem em valor absoluto
  const pratosOrdenadosPorContribuicao = [...baseMargem].sort((a, b) => b.margem - a.margem);
  const ancora = pratosOrdenadosPorContribuicao[0];
  const ancoraPctReceita = receitaTotal > 0 ? (ancora.receita / receitaTotal) * 100 : 0;

  // 🚀 Top 5 mais vendidos (por receita)
  const topReceita = [...pratos].sort((a, b) => b.receita - a.receita).slice(0, 5);

  // 💎 Top 5 maiores margens (menor CMV)
  // Filtra apenas pratos com volume mínimo (>= 3 vendas) pra não enviesar
  const topMargens = pratosComCusto
    .filter(p => p.quantidade >= 3)
    .sort((a, b) => a.cmv - b.cmv)
    .slice(0, 5);

  // 💡 Sugestões pra promoção: CMV bom + vendas abaixo da mediana
  // Calcula mediana das quantidades
  const qtds = pratosComCusto.map(p => p.quantidade).sort((a, b) => a - b);
  const mediana = qtds.length > 0 ? qtds[Math.floor(qtds.length / 2)] : 0;
  const promocao = pratosComCusto
    .filter(p => {
      const ratio = p.cmv / cmvAlvoGlobal;
      return ratio < 0.80 && p.quantidade < mediana && p.quantidade >= 2;
    })
    .sort((a, b) => a.cmv - b.cmv)
    .slice(0, 5);

  // ⚠️ Pratos pra revisar - 2 grupos
  // (a) CMV alto (> 120% do alvo)
  const cmvAlto = pratos
    .filter(p => (p.cmv / cmvAlvoGlobal) > 1.2)
    .sort((a, b) => b.cmv - a.cmv)
    .slice(0, 5);
  // (b) Baixa rotação (bottom 5 em quantidade, mas tendo pelo menos 1 venda)
  const baixaRotacao = pratos
    .filter(p => p.quantidade >= 1)
    .sort((a, b) => a.quantidade - b.quantidade)
    .slice(0, 5);

  // 📅 Demanda por dia da semana (usa TODAS vendas do período, não só vinculadas)
  let todasVendasPeriodo = vendas;
  if (analisesPeriodoTipo === 'mes-atual') {
    const h = new Date();
    const prefix = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
    todasVendasPeriodo = vendas.filter(x => x.data && x.data.startsWith(prefix));
  } else if (analisesPeriodoTipo === 'mes-especifico' && analisesMesEspecifico) {
    todasVendasPeriodo = vendas.filter(x => x.data && x.data.startsWith(analisesMesEspecifico));
  }

  const demandaPorDia = [0, 0, 0, 0, 0, 0, 0];  // [Dom, Seg, Ter, Qua, Qui, Sex, Sáb]
  for (const v of todasVendasPeriodo) {
    if (!v.data) continue;
    const [ano, mes, dia] = v.data.split('-');
    const d = new Date(parseInt(ano), parseInt(mes) - 1, parseInt(dia));
    const diaSemana = d.getDay();
    demandaPorDia[diaSemana] += v.total || 0;
  }

  // 📊 MATRIZ BCG (engenharia de cardápio): popularidade × margem
  // v15: margem alta = CMV real do período DENTRO do alvo (cmvAlvoCustom da
  // ficha ou o alvo global). Só entram pratos com custo calculado.
  const pratosBcg = pratosComCusto.map(p => ({
    ...p,
    margemUnit: p.quantidade > 0 ? (p.receita - p.custo) / p.quantidade : 0,
    margemPct: p.receita > 0 ? (p.receita - p.custo) / p.receita : 0,
    cmvAlvo: p.ficha.cmvAlvoCustom ?? cmvAlvoGlobal
  }));
  const popMedia = pratosBcg.length ? pratosBcg.reduce((s, p) => s + p.quantidade, 0) / pratosBcg.length : 0;
  const bcg = {
    estrela: [], vaca: [], interrogacao: [], abacaxi: [], popMedia, cmvAlvoGlobal,
    semCusto: [...pratosSemCusto].sort((x, y) => y.quantidade - x.quantidade)
  };
  for (const p of pratosBcg) {
    const popAlta = p.quantidade >= popMedia;
    const margemAlta = p.receita > 0 && p.cmv <= p.cmvAlvo;
    if (popAlta && margemAlta) bcg.estrela.push(p);
    else if (popAlta && !margemAlta) bcg.vaca.push(p);
    else if (!popAlta && margemAlta) bcg.interrogacao.push(p);
    else bcg.abacaxi.push(p);
  }
  bcg.estrela.sort((x, y) => y.receita - x.receita);
  bcg.vaca.sort((x, y) => y.quantidade - x.quantidade);
  bcg.interrogacao.sort((x, y) => y.margemPct - x.margemPct);
  bcg.abacaxi.sort((x, y) => x.quantidade - y.quantidade);

  return {
    vazio: false,
    receitaTotal,
    cmvAlvoGlobal,
    ancora: { ...ancora, pctReceita: ancoraPctReceita },
    topReceita,
    topMargens,
    promocao,
    cmvAlto,
    baixaRotacao,
    demandaPorDia,
    bcg
  };
}

function renderAnalises() {
  // Atualiza select de meses
  const mesesDisponiveis = listarMesesDisponiveis();
  const selectMeses = $('analises-filtro-mes');
  if (selectMeses.options.length !== mesesDisponiveis.length || selectMeses.options.length === 0) {
    selectMeses.innerHTML = mesesDisponiveis.map(m => `<option value="${m}">${nomeMes(m)}</option>`).join('');
  }
  if (analisesPeriodoTipo === 'mes-especifico' && !analisesMesEspecifico && mesesDisponiveis.length > 0) {
    analisesMesEspecifico = mesesDisponiveis[0];
    selectMeses.value = analisesMesEspecifico;
  }
  selectMeses.style.display = analisesPeriodoTipo === 'mes-especifico' ? 'inline-block' : 'none';

  // Texto do período
  const hoje = new Date();
  const NOMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  let periodoTxt = '';
  if (analisesPeriodoTipo === 'mes-atual') {
    periodoTxt = `${NOMES[hoje.getMonth()]} ${hoje.getFullYear()}`;
  } else if (analisesPeriodoTipo === 'mes-especifico' && analisesMesEspecifico) {
    periodoTxt = nomeMes(analisesMesEspecifico);
  } else {
    periodoTxt = `Todo histórico`;
  }
  $('analises-periodo-texto').textContent = periodoTxt;

  const a = calcularAnalises();

  if (a.vazio) {
    $('analises-conteudo').innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🎯</div>
      <div class="empty-state-text">Nenhuma análise disponível neste período.<br>Importe vendas e vincule produtos a fichas em <strong>🔗 Vínculos</strong>.</div>
    </div>`;
    return;
  }

  let html = '';

  // 🏆 PRODUTO ÂNCORA
  if (a.ancora) {
    const stars = '⭐⭐⭐⭐⭐';
    const cmvAlvoEfetivo = a.ancora.ficha.cmvAlvoCustom ?? a.cmvAlvoGlobal;
    html += `<div class="ancora-card">`;
    html += `<div class="ancora-label">🏆 Produto Âncora</div>`;
    html += `<div class="ancora-nome">${escHtml(a.ancora.nome)}</div>`;
    html += `<div class="ancora-stats"><strong>${fmtMoeda(a.ancora.receita)}</strong> em receita · CMV <strong>${(a.ancora.cmv * 100).toFixed(1)}%</strong> · ${Math.round(a.ancora.quantidade)} vendas</div>`;
    html += `<div class="ancora-contribui">Responde por ${a.ancora.pctReceita.toFixed(1)}% da sua receita vinculada</div>`;
    html += `<div class="ancora-stars">${stars} Carro-chefe</div>`;
    html += `</div>`;
  }

  // 📊 MATRIZ BCG DO CARDÁPIO (engenharia de cardápio)
  const bcg = a.bcg;
  if (bcg && (bcg.estrela.length + bcg.vaca.length + bcg.interrogacao.length + bcg.abacaxi.length) > 0) {
    const celulaBcg = (emoji, nome, acao, lista, cHeader, cBg, cBorda) => {
      let c = `<div style="background:${cBg};border:1px solid ${cBorda};border-radius:10px;padding:10px 11px">`;
      c += `<div style="font-weight:700;color:${cHeader};font-size:12.5px">${emoji} ${nome} <span style="font-weight:400;color:var(--muted)">(${lista.length})</span></div>`;
      c += `<div style="font-size:10.5px;color:${cHeader};opacity:.85;margin:2px 0 7px;line-height:1.35">${acao}</div>`;
      if (!lista.length) {
        c += `<div style="font-size:11px;color:var(--muted);font-style:italic">— nenhum prato aqui</div>`;
      } else {
        for (const p of lista.slice(0, 10)) {
          c += `<div style="display:flex;justify-content:space-between;gap:6px;font-size:11px;padding:3px 0;border-top:1px solid rgba(0,0,0,.06)">`;
          c += `<span style="font-weight:600;color:#2a2a2a">${escHtml(p.nome)}</span>`;
          c += `<span style="color:var(--muted);white-space:nowrap">${Math.round(p.quantidade)} un · ${(p.margemPct * 100).toFixed(0)}% · ${fmtMoeda(p.margemUnit)}/un</span>`;
          c += `</div>`;
        }
        if (lista.length > 10) c += `<div style="font-size:10.5px;color:var(--muted);margin-top:4px">+${lista.length - 10} mais</div>`;
      }
      c += `</div>`;
      return c;
    };

    html += `<div class="analise-section">`;
    html += `<div class="analise-section-titulo">📊 Matriz BCG do cardápio <span class="analise-section-subtitulo">(popularidade × margem · ${periodoTxt})</span></div>`;
    html += `<div style="font-size:11px;color:var(--muted);margin-bottom:10px;line-height:1.5">Cada prato vinculado cai num quadrante conforme vende <b>mais ou menos que a média</b> (${Math.round(bcg.popMedia)} un no período) e tem margem <b>dentro ou fora do CMV alvo</b> (${(bcg.cmvAlvoGlobal * 100).toFixed(0)}%, ou o alvo próprio da ficha): CMV real até o alvo = margem alta.</div>`;
    if (bcg.semCusto.length) {
      const nomesSemCusto = bcg.semCusto.slice(0, 8).map(p => escHtml(p.nome)).join(', ');
      const maisSemCusto = bcg.semCusto.length > 8 ? ` e +${bcg.semCusto.length - 8}` : '';
      html += `<div style="font-size:11px;color:#854F0B;background:#fff7e6;border:1px solid #f0cf7a;border-radius:8px;padding:7px 10px;margin-bottom:10px;line-height:1.45">⚠ <b>${bcg.semCusto.length} prato(s) fora da matriz</b> por não terem custo na ficha (sem ingredientes ou sem preço): ${nomesSemCusto}${maisSemCusto}.</div>`;
    }
    html += `<div style="display:flex;gap:7px;align-items:stretch">`;
    html += `<div style="display:flex;align-items:center;justify-content:center;writing-mode:vertical-rl;transform:rotate(180deg);font-size:9.5px;font-weight:700;color:var(--muted);letter-spacing:1.5px">↑ MAIOR MARGEM</div>`;
    html += `<div style="flex:1;min-width:0">`;
    html += `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">`;
    html += celulaBcg('❓', 'Interrogação', 'Lucra bem, mas vende pouco → promova ou dê destaque no cardápio.', bcg.interrogacao, '#854F0B', '#fff7e6', '#f0cf7a');
    html += celulaBcg('⭐', 'Estrela', 'Carro-chefe: vende muito e lucra bem → mantenha e valorize.', bcg.estrela, '#166534', '#e9f6ea', '#9fd39a');
    html += celulaBcg('🍍', 'Abacaxi', 'Vende e lucra pouco → reformule, reposicione ou tire.', bcg.abacaxi, '#991b1b', '#fdecec', '#f3b4b4');
    html += celulaBcg('🐄', 'Vaca-leiteira', 'Vende muito, mas lucra pouco → ajuste preço ou reduza custo.', bcg.vaca, '#1e40af', '#eaf1fb', '#b3cdef');
    html += `</div>`;
    html += `<div style="text-align:center;font-size:9.5px;font-weight:700;color:var(--muted);letter-spacing:1.5px;margin-top:5px">MAIOR POPULARIDADE →</div>`;
    html += `</div></div>`;
    html += `<div style="font-size:10.5px;color:var(--muted);margin-top:8px;font-style:italic">💡 Margem % = (receita − custo) ÷ receita = 1 − CMV real, com o preço real de venda do período (não o de tabela). O R$/un aparece só como referência.</div>`;
    html += `</div>`;
  }

  // 🚀 TOP 5 MAIS VENDIDOS (por receita)
  html += `<div class="analise-section">`;
  html += `<div class="analise-section-titulo">🚀 Top 5 — Mais vendidos <span class="analise-section-subtitulo">(por receita)</span></div>`;
  html += `<ul class="top-lista">`;
  for (let i = 0; i < a.topReceita.length; i++) {
    const p = a.topReceita[i];
    html += `<li class="top-item">`;
    html += `<span class="top-item-numero">${i + 1}</span>`;
    html += `<span class="top-item-nome">${escHtml(p.nome)}</span>`;
    html += `<span class="top-item-valores">`;
    html += `<div class="top-item-valor-principal">${fmtMoeda(p.receita)}</div>`;
    html += `<div class="top-item-valor-meta">${Math.round(p.quantidade)} un · CMV ${(p.cmv * 100).toFixed(1)}%</div>`;
    html += `</span>`;
    html += `</li>`;
  }
  html += `</ul></div>`;

  // 💎 TOP 5 MAIORES MARGENS
  html += `<div class="analise-section">`;
  html += `<div class="analise-section-titulo">💎 Top 5 — Maiores margens <span class="analise-section-subtitulo">(CMV mais baixo, mín. 3 vendas)</span></div>`;
  if (a.topMargens.length === 0) {
    html += `<div style="font-size:12px;color:var(--muted);font-style:italic">Sem dados suficientes (precisa de pratos com 3+ vendas)</div>`;
  } else {
    html += `<ul class="top-lista">`;
    for (let i = 0; i < a.topMargens.length; i++) {
      const p = a.topMargens[i];
      html += `<li class="top-item">`;
      html += `<span class="top-item-numero">${i + 1}</span>`;
      html += `<span class="top-item-nome">${escHtml(p.nome)}</span>`;
      html += `<span class="top-item-valores">`;
      html += `<div class="top-item-valor-principal" style="color:#173404">CMV ${(p.cmv * 100).toFixed(1)}%</div>`;
      html += `<div class="top-item-valor-meta">${Math.round(p.quantidade)} un · ${fmtMoeda(p.receita)}</div>`;
      html += `</span>`;
      html += `</li>`;
    }
    html += `</ul>`;
  }
  html += `</div>`;

  // 💡 SUGESTÕES PRA PROMOÇÃO
  html += `<div class="analise-section">`;
  html += `<div class="analise-section-titulo">💡 Sugestões pra promoção <span class="analise-section-subtitulo">(margem ótima mas vendendo pouco)</span></div>`;
  if (a.promocao.length === 0) {
    html += `<div style="font-size:12px;color:var(--muted);font-style:italic">Nenhum prato identificado neste período. Todos os pratos com margem boa já estão com bom volume de vendas! 🎉</div>`;
  } else {
    for (const p of a.promocao) {
      html += `<div class="sugestao-card">`;
      html += `<div class="sugestao-nome">${escHtml(p.nome)}</div>`;
      html += `<div class="sugestao-stats">CMV ${(p.cmv * 100).toFixed(1)}% · ${Math.round(p.quantidade)} un · ${fmtMoeda(p.receita)}</div>`;
      html += `<div class="sugestao-comentario">Margem ótima! Vale a pena destacar no cardápio ou promover.</div>`;
      html += `</div>`;
    }
  }
  html += `</div>`;

  // ⚠️ PRATOS PRA REVISAR
  html += `<div class="analise-section">`;
  html += `<div class="analise-section-titulo">⚠️ Pratos pra revisar</div>`;

  if (a.cmvAlto.length > 0) {
    html += `<div style="font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:600">CMV muito acima do alvo:</div>`;
    for (const p of a.cmvAlto) {
      html += `<div class="sugestao-card critico">`;
      html += `<div class="sugestao-nome">${escHtml(p.nome)}</div>`;
      html += `<div class="sugestao-stats">CMV <strong style="color:#791F1F">${(p.cmv * 100).toFixed(1)}%</strong> (alvo ${Math.round(a.cmvAlvoGlobal * 100)}%) · ${Math.round(p.quantidade)} un · ${fmtMoeda(p.receita)}</div>`;
      html += `<div class="sugestao-comentario">Margem comprimida. Considere ajustar preço de venda ou rever ingredientes.</div>`;
      html += `</div>`;
    }
    html += `<div style="height:10px"></div>`;
  }

  if (a.baixaRotacao.length > 0) {
    html += `<div style="font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:600">Baixa rotação no período:</div>`;
    for (const p of a.baixaRotacao) {
      html += `<div class="sugestao-card atencao">`;
      html += `<div class="sugestao-nome">${escHtml(p.nome)}</div>`;
      html += `<div class="sugestao-stats">${Math.round(p.quantidade)} un · CMV ${(p.cmv * 100).toFixed(1)}% · ${fmtMoeda(p.receita)}</div>`;
      html += `<div class="sugestao-comentario">Pouca venda no período. Avaliar se vale a pena manter no cardápio.</div>`;
      html += `</div>`;
    }
  }

  if (a.cmvAlto.length === 0 && a.baixaRotacao.length === 0) {
    html += `<div style="font-size:12px;color:var(--muted);font-style:italic">Nenhum prato com sinais de alerta. Seu cardápio está bem balanceado! 👏</div>`;
  }
  html += `</div>`;

  // 📅 DEMANDA POR DIA DA SEMANA
  const diasNomes = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const maxDemanda = Math.max(...a.demandaPorDia);
  const totalDemanda = a.demandaPorDia.reduce((s, v) => s + v, 0);
  const diasComVenda = a.demandaPorDia.filter(v => v > 0).length;

  if (totalDemanda > 0) {
    html += `<div class="analise-section">`;
    html += `<div class="analise-section-titulo">📅 Demanda por dia da semana <span class="analise-section-subtitulo">(receita por dia)</span></div>`;
    html += `<div class="demanda-barras">`;
    for (let i = 0; i < 7; i++) {
      const valor = a.demandaPorDia[i];
      const pct = maxDemanda > 0 ? (valor / maxDemanda) * 100 : 0;
      const ehPico = valor === maxDemanda && valor > 0;
      const fmt = valor >= 1000 ? `R$${(valor / 1000).toFixed(1)}k` : `R$${valor.toFixed(0)}`;
      html += `<div class="demanda-linha">`;
      html += `<span class="demanda-dia">${diasNomes[i]}</span>`;
      html += `<div class="demanda-barra-wrap"><div class="demanda-barra-fill" style="width:${pct.toFixed(1)}%"></div></div>`;
      html += `<span class="demanda-valor">${fmt}`;
      if (ehPico) html += `<span class="demanda-pico"> pico</span>`;
      html += `</span>`;
      html += `</div>`;
    }
    html += `</div>`;
    if (diasComVenda > 0) {
      html += `<div style="font-size:11px;color:var(--muted);margin-top:10px;font-style:italic">💡 Use essa visão pra programar compras: planeje estoque considerando os dias de pico.</div>`;
    }
    html += `</div>`;
  }

  $('analises-conteudo').innerHTML = html;
}

// ============================================================================
// VENDAS - Sugestão de Compras (Fase 3E)
// ============================================================================

// Filtra vendas pelo período base selecionado
function filtrarVendasCompras() {
  let v = vendas.filter(x => x.fichaId && !x.ignorado);
  if (comprasBaseTipo === 'mes-atual') {
    const h = new Date();
    const prefix = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
    v = v.filter(x => x.data && x.data.startsWith(prefix));
  } else if (comprasBaseTipo === 'mes-especifico' && comprasBaseMes) {
    v = v.filter(x => x.data && x.data.startsWith(comprasBaseMes));
  }
  return v;
}

// Conta quantos dias únicos têm vendas no período filtrado
function contarDiasBase() {
  let diasUnicos;
  if (comprasBaseTipo === 'mes-atual') {
    const h = new Date();
    const prefix = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
    diasUnicos = vendasDias.filter(d => d.data && d.data.startsWith(prefix));
  } else if (comprasBaseTipo === 'mes-especifico' && comprasBaseMes) {
    diasUnicos = vendasDias.filter(d => d.data && d.data.startsWith(comprasBaseMes));
  } else {
    diasUnicos = vendasDias;
  }
  return diasUnicos.length;
}

// Calcula receita histórica por dia da semana (pra fator de ajuste)
function calcularReceitaPorDiaSemana(vendasFiltradas) {
  const porDia = [0, 0, 0, 0, 0, 0, 0];  // [Dom, Seg, ..., Sáb]
  for (const v of vendasFiltradas) {
    if (!v.data) continue;
    const [ano, mes, dia] = v.data.split('-');
    const d = new Date(parseInt(ano), parseInt(mes) - 1, parseInt(dia));
    porDia[d.getDay()] += v.total || 0;
  }
  return porDia;
}

// Gera array de dias futuros a partir de hoje
function gerarDiasFuturos(quantidadeDias) {
  const dias = [];
  const hoje = new Date();
  for (let i = 1; i <= quantidadeDias; i++) {
    const d = new Date(hoje);
    d.setDate(hoje.getDate() + i);
    dias.push(d);
  }
  return dias;
}

// Encontra o item de catálogo correspondente a um insumo
function encontrarItemDoInsumo(insumoId) {
  return itens.find(i => i.insumoId === insumoId);
}

// Calcula classe ABC: A = top X que somam 80% do custo, B = +15%, C = restante 5%
function classificarABC(itensOrdenados) {
  // itensOrdenados deve estar em ordem decrescente de custo
  const total = itensOrdenados.reduce((s, i) => s + (i.custoProjetado || 0), 0);
  if (total === 0) return itensOrdenados.map(i => ({ ...i, classe: 'C' }));

  let acumulado = 0;
  return itensOrdenados.map(i => {
    acumulado += (i.custoProjetado || 0);
    const pct = acumulado / total;
    let classe = 'C';
    if (pct <= 0.80) classe = 'A';
    else if (pct <= 0.95) classe = 'B';
    return { ...i, classe };
  });
}

// Núcleo: calcula sugestões de compra completas
function calcularSugestaoCompras() {
  const vendasFiltradas = filtrarVendasCompras();
  if (!vendasFiltradas.length) return { vazio: true, motivo: 'sem-vendas' };

  const diasBase = contarDiasBase();
  if (diasBase === 0) return { vazio: true, motivo: 'sem-dias' };

  // 1. Calcula consumo do período (usando função pura do db.js)
  const consumos = calcularConsumoInsumos(vendasFiltradas, fichas, insumos);
  if (!consumos.length) return { vazio: true, motivo: 'sem-consumo' };

  // 2. Fator de ajuste pelo dia da semana
  const receitaPorDia = calcularReceitaPorDiaSemana(vendasFiltradas);
  const diasFuturos = gerarDiasFuturos(comprasHorizonte);
  const fatorAjuste = calcularFatorAjustePorDiaSemana(receitaPorDia, diasFuturos);

  // 3. Projeção: consumo médio diário × dias do horizonte × fator × (1 + margem)
  const margemMultiplicador = 1 + (comprasMargem / 100);
  const sugestoes = consumos.map(c => {
    const consumoMedioDia = c.consumoBruto / diasBase;
    const projecao = consumoMedioDia * comprasHorizonte * fatorAjuste;
    const sugestao = projecao * margemMultiplicador;
    const custoProjetado = sugestao * (c.insumo.precoPorUnidade || 0);
    const itemCatalogo = encontrarItemDoInsumo(c.insumoId);
    return {
      ...c,
      consumoMedioDia,
      projecao,
      sugestao,
      custoProjetado,
      itemCatalogo  // pode ser undefined
    };
  });

  // 4. Ordena por custo decrescente
  sugestoes.sort((a, b) => b.custoProjetado - a.custoProjetado);

  // 5. Aplica classificação ABC
  const sugestoesClassificadas = classificarABC(sugestoes);

  // 6. Estatísticas
  const totalCusto = sugestoesClassificadas.reduce((s, i) => s + i.custoProjetado, 0);
  const receitaVinculadaPeriodo = vendasFiltradas.reduce((s, v) => s + (v.total || 0), 0);
  const receitaTotalPeriodo = (() => {
    let vp = vendas;
    if (comprasBaseTipo === 'mes-atual') {
      const h = new Date();
      const prefix = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
      vp = vendas.filter(x => x.data && x.data.startsWith(prefix));
    } else if (comprasBaseTipo === 'mes-especifico' && comprasBaseMes) {
      vp = vendas.filter(x => x.data && x.data.startsWith(comprasBaseMes));
    }
    return vp.reduce((s, v) => s + (v.total || 0), 0);
  })();
  const cobertura = receitaTotalPeriodo > 0 ? receitaVinculadaPeriodo / receitaTotalPeriodo : 0;

  return {
    vazio: false,
    sugestoes: sugestoesClassificadas,
    totalCusto,
    diasBase,
    fatorAjuste,
    cobertura,
    receitaVinculadaPeriodo,
    receitaTotalPeriodo
  };
}

// Helper: formata quantidade do insumo de acordo com a unidade
// v17: RASTREIO — quais pratos vendidos geram o consumo de um insumo.
// Reaproveita calcularConsumoInsumos (db.js) rodando por prato, então o número
// bate exatamente com a sugestão (FC, pré-preparos encadeados, rendimento).
function caminhosAteInsumo(ficha, insumoId, visitadas = new Set()) {
  if (!ficha || visitadas.has(ficha.id)) return [];
  visitadas.add(ficha.id);
  const caminhos = [];
  for (const ing of (ficha.ingredientes || [])) {
    if ((ing.tipo || 'insumo') === 'ficha') {
      const sub = fichas.find(f => f.id === ing.fichaId);
      for (const c of caminhosAteInsumo(sub, insumoId, new Set(visitadas))) {
        caminhos.push([sub.nome, ...c]);
      }
    } else if (ing.insumoId === insumoId) {
      caminhos.push([]);  // direto nesta ficha
    }
  }
  return caminhos;
}

function rastrearConsumoInsumo(insumoId) {
  const porFicha = {};
  for (const v of filtrarVendasCompras()) {
    if (!porFicha[v.fichaId]) porFicha[v.fichaId] = [];
    porFicha[v.fichaId].push(v);
  }
  const linhas = [];
  for (const fichaId of Object.keys(porFicha)) {
    const ficha = fichas.find(f => f.id === fichaId);
    if (!ficha) continue;
    const c = calcularConsumoInsumos(porFicha[fichaId], fichas, insumos).find(x => x.insumoId === insumoId);
    if (!c || !(c.consumoBruto > 0)) continue;
    const qtdVendida = porFicha[fichaId].reduce((s, v) => s + (v.quantidade || 0), 0);
    const vias = caminhosAteInsumo(ficha, insumoId).map(cam => cam.length ? 'via ' + cam.join(' → ') : 'direto');
    linhas.push({
      ficha, qtdVendida,
      consumo: c.consumoBruto,
      porUnidade: qtdVendida > 0 ? c.consumoBruto / qtdVendida : 0,
      vias: [...new Set(vias)]
    });
  }
  const total = linhas.reduce((s, l) => s + l.consumo, 0);
  linhas.sort((a, b) => b.consumo - a.consumo);
  return { total, linhas: linhas.map(l => ({ ...l, pct: total > 0 ? l.consumo / total : 0 })) };
}

function renderRastreioInsumo(s) {
  const r = rastrearConsumoInsumo(s.insumoId);
  const u = s.insumo.unidade || 'KG';
  const fmt = n => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toFixed(3));
  let h = `<div class="compra-rastreio" style="margin:-4px 0 8px 34px;padding:10px 12px;background:#fff;border:1px dashed var(--gold);border-radius:8px;font-size:11.5px">`;
  h += `<div style="font-weight:700;color:var(--wine);margin-bottom:6px">🔍 De onde vem o consumo de ${escHtml(s.insumo.nome)} <span style="font-weight:400;color:var(--muted)">(${fmt(r.total)} ${u} no período base)</span></div>`;
  if (!r.linhas.length) {
    h += `<div style="color:var(--muted)">Nenhum prato vendido usa este insumo no período.</div></div>`;
    return h;
  }
  h += `<table class="cmv-tabela" style="font-size:11.5px"><thead><tr><th>Prato vendido</th><th class="num">Vendido</th><th class="num">${u} por unidade vendida</th><th class="num">Consumo</th><th class="num">%</th></tr></thead><tbody>`;
  for (const l of r.linhas) {
    h += `<tr>`;
    h += `<td><strong>${escHtml(l.ficha.nome)}</strong><div style="font-size:10px;color:var(--muted)">${l.vias.map(escHtml).join(' · ')}</div></td>`;
    h += `<td class="num">${Math.round(l.qtdVendida)}</td>`;
    h += `<td class="num">${fmt(l.porUnidade)} ${u}</td>`;
    h += `<td class="num">${fmt(l.consumo)} ${u}</td>`;
    h += `<td class="num"><strong>${(l.pct * 100).toFixed(0)}%</strong></td>`;
    h += `</tr>`;
  }
  h += `</tbody></table>`;
  h += `<div style="font-size:10.5px;color:var(--muted);margin-top:6px;font-style:italic">💡 Olhe a coluna "por unidade vendida": um valor absurdo (ex.: várias ${u} num prato só) aponta a ficha — ou o pré-preparo indicado em "via" — com quantidade, unidade ou rendimento errado.</div>`;
  h += `</div>`;
  return h;
}

function fmtQtdInsumo(qtd, unidade) {
  const u = unidade || 'KG';
  if (u === 'UND') {
    return `${Math.ceil(qtd)} ${u}`;
  }
  return `${qtd.toFixed(2)} ${u}`;
}

function renderCompras() {
  // Popular dropdown de meses
  const mesesDisponiveis = listarMesesDisponiveis();
  const selectMeses = $('compras-base-mes');
  if (selectMeses.options.length !== mesesDisponiveis.length || selectMeses.options.length === 0) {
    selectMeses.innerHTML = mesesDisponiveis.map(m => `<option value="${m}">${nomeMes(m)}</option>`).join('');
  }
  if (comprasBaseTipo === 'mes-especifico' && !comprasBaseMes && mesesDisponiveis.length > 0) {
    comprasBaseMes = mesesDisponiveis[0];
    selectMeses.value = comprasBaseMes;
  }
  selectMeses.style.display = comprasBaseTipo === 'mes-especifico' ? 'inline-block' : 'none';

  const r = calcularSugestaoCompras();
  comprasResultadoAtual = r;

  if (r.vazio) {
    let msg = '';
    if (r.motivo === 'sem-vendas') {
      msg = 'Sem vendas vinculadas a fichas no período. Vincule produtos em <strong>🔗 Vínculos</strong> primeiro.';
    } else if (r.motivo === 'sem-dias') {
      msg = 'Nenhum dia importado neste período. Vá em <strong>📥 Importar</strong> primeiro.';
    } else {
      msg = 'As fichas vinculadas não têm ingredientes cadastrados. Edite as fichas em <strong>🍽️ Cardápio</strong>.';
    }

    $('compras-vazio').innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🛒</div>
      <div class="empty-state-text">${msg}</div>
    </div>`;
    $('compras-vazio').style.display = 'block';
    $('compras-lista-wrap').style.display = 'none';
    $('compras-abc-wrap').style.display = 'none';
    $('compras-cobertura').textContent = '—';
    $('compras-base-dias').textContent = '—';
    $('compras-total-insumos').textContent = '0';
    $('compras-total-valor').textContent = 'R$ 0,00';
    $('compras-fator-ajuste').textContent = '—';
    return;
  }

  $('compras-vazio').style.display = 'none';
  $('compras-lista-wrap').style.display = 'block';
  $('compras-abc-wrap').style.display = 'block';

  // Stats
  $('compras-cobertura').textContent = `${Math.round(r.cobertura * 100)}%`;
  $('compras-base-dias').textContent = `${r.diasBase} dia${r.diasBase > 1 ? 's' : ''} de base`;
  $('compras-total-insumos').textContent = r.sugestoes.length;
  $('compras-total-valor').textContent = fmtMoeda(r.totalCusto);
  $('compras-fator-ajuste').textContent = r.fatorAjuste === 1
    ? 'sem ajuste'
    : `ajuste ${r.fatorAjuste > 1 ? '+' : ''}${((r.fatorAjuste - 1) * 100).toFixed(0)}% (dias semana)`;

  // Marca por padrão apenas os classe A se ainda não tiver seleção
  if (Object.keys(comprasSelecionados).length === 0) {
    for (const s of r.sugestoes) {
      if (s.classe === 'A') {
        comprasSelecionados[s.insumoId] = true;
      }
    }
  }

  // Lista de insumos
  let html = '';
  for (const s of r.sugestoes) {
    const checked = comprasSelecionados[s.insumoId] ? 'checked' : '';
    const itemTag = s.itemCatalogo
      ? `<span class="classe-label ${s.classe === 'A' ? 'classe-A-tag' : ''}">${s.classe}</span>`
      : `<span class="classe-label ${s.classe === 'A' ? 'classe-A-tag' : ''}">${s.classe}</span><span class="sem-item-tag" title="Este insumo não tem item de compra vinculado no catálogo">⚠ sem item</span>`;

    const disabled = !s.itemCatalogo ? 'disabled title="Sem item de compra vinculado"' : '';

    html += `<div class="compra-card ${s.classe === 'A' ? 'classe-A' : ''}">`;
    html += `<input type="checkbox" class="compra-check" data-insumo="${s.insumoId}" ${checked} ${disabled}>`;
    html += `<div class="compra-info">`;
    html += `<div class="compra-nome">${escHtml(s.insumo.nome)}</div>`;
    html += `<div class="compra-meta">${itemTag} · ${s.consumoMedioDia.toFixed(2)} ${s.insumo.unidade}/dia</div>`;
    html += `</div>`;
    html += `<div class="compra-quantidade">${fmtQtdInsumo(s.sugestao, s.insumo.unidade)}</div>`;
    html += `<div class="compra-valor">${fmtMoeda(s.custoProjetado)}</div>`;
    html += `<button class="icon-btn" data-action="rastrear-insumo" data-insumo="${s.insumoId}" title="De onde vem este consumo?" style="margin-left:6px">${comprasRastreioAberto === s.insumoId ? '✖' : '🔍'}</button>`;
    html += `</div>`;
    if (comprasRastreioAberto === s.insumoId) html += renderRastreioInsumo(s);
  }
  $('compras-lista').innerHTML = html;

  atualizarComprasSelecionados();

  // Curva ABC
  renderCurvaABC(r.sugestoes);
}

function atualizarComprasSelecionados() {
  if (!comprasResultadoAtual || comprasResultadoAtual.vazio) return;
  let valor = 0;
  let count = 0;
  let temItemValido = false;
  for (const s of comprasResultadoAtual.sugestoes) {
    if (comprasSelecionados[s.insumoId]) {
      valor += s.custoProjetado;
      count++;
      if (s.itemCatalogo) temItemValido = true;
    }
  }
  $('compras-selecionados-valor').textContent = fmtMoeda(valor);
  $('compras-selecionados-count').textContent = `${count} ${count === 1 ? 'insumo' : 'insumos'}`;
  $('btn-criar-lista-compras').disabled = !temItemValido;
}

function renderCurvaABC(sugestoes) {
  const grupos = { A: [], B: [], C: [] };
  for (const s of sugestoes) grupos[s.classe].push(s);

  const total = sugestoes.reduce((s, i) => s + (i.custoProjetado || 0), 0);

  let html = '';
  for (const letra of ['A', 'B', 'C']) {
    const itens = grupos[letra];
    if (itens.length === 0) continue;
    const custoGrupo = itens.reduce((s, i) => s + i.custoProjetado, 0);
    const pctGrupo = total > 0 ? (custoGrupo / total) * 100 : 0;

    const descricoes = {
      A: 'Críticos — 80% do custo',
      B: 'Importantes — 15% do custo',
      C: 'Secundários — 5% do custo'
    };

    html += `<div class="abc-grupo">`;
    html += `<div class="abc-letra ${letra}">${letra}</div>`;
    html += `<div class="abc-info">`;
    html += `<div class="abc-titulo">${descricoes[letra]}</div>`;
    html += `<div class="abc-percentual">${itens.length} ${itens.length === 1 ? 'insumo' : 'insumos'} · ${fmtMoeda(custoGrupo)} (${pctGrupo.toFixed(1)}% do total)</div>`;
    html += `<div class="abc-insumos">${itens.slice(0, 8).map(i => escHtml(i.insumo.nome)).join(', ')}${itens.length > 8 ? ` <em>+${itens.length - 8} outros</em>` : ''}</div>`;
    html += `</div>`;
    html += `</div>`;
  }

  $('compras-abc-conteudo').innerHTML = html;
}

async function criarListaDaSugestao() {
  if (!comprasResultadoAtual || comprasResultadoAtual.vazio) return;

  const itensParaAdicionar = [];
  let semItemCount = 0;
  for (const s of comprasResultadoAtual.sugestoes) {
    if (!comprasSelecionados[s.insumoId]) continue;
    if (!s.itemCatalogo) {
      semItemCount++;
      continue;
    }
    // Arredonda quantidade pra cima se UND, senão 2 decimais
    const qtdFinal = s.insumo.unidade === 'UND' ? Math.ceil(s.sugestao) : parseFloat(s.sugestao.toFixed(2));
    itensParaAdicionar.push({ itemId: s.itemCatalogo.id, qtd: qtdFinal });
  }

  if (!itensParaAdicionar.length) {
    showToast('⚠ Nenhum insumo selecionado com item de compra válido', 'error');
    return;
  }

  const btn = $('btn-criar-lista-compras');
  btn.disabled = true;
  btn.textContent = 'Adicionando...';

  try {
    const n = await adicionarItensListaEmCriacaoEmLote(itensParaAdicionar);
    let msg = `✓ ${n} ${n === 1 ? 'item adicionado' : 'itens adicionados'} à Lista em Criação`;
    if (semItemCount > 0) {
      msg += ` (${semItemCount} sem item de compra ignorados)`;
    }
    showToast(msg, 'success');

    // Reseta seleção pra não duplicar acidentalmente
    comprasSelecionados = {};

    // Vai pra aba Criar Lista
    setTimeout(() => switchTab('criar'), 600);
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '📥 Adicionar à Lista em Criação';
  }
}

// ============================================================================
// LIMPEZA — Painel de consumo (Fase 1)
// Leitura pura: cruza compras finalizadas da categoria com o faturamento
// importado em Vendas. Não grava nada no Firestore.
// ============================================================================

const LIMPEZA_LS_CATEGORIA = 'primus_limpeza_categoria';
const LIMPEZA_LS_ALVO = 'primus_limpeza_alvo';

function limpezaCarregarPrefs() {
  try {
    const cat = localStorage.getItem(LIMPEZA_LS_CATEGORIA);
    if (cat) limpezaCategoriaId = cat;
    const alvo = parseFloat(localStorage.getItem(LIMPEZA_LS_ALVO));
    if (!isNaN(alvo) && alvo > 0) limpezaAlvoPct = alvo;
  } catch (e) { /* localStorage indisponível: segue com os defaults */ }
}

function limpezaSalvarPref(chave, valor) {
  try { localStorage.setItem(chave, String(valor)); } catch (e) { /* ignora */ }
}

// Resolve a categoria de limpeza: preferência salva > nome contendo "limpeza" > null
function limpezaResolverCategoria() {
  if (limpezaCategoriaId && categorias.some(c => c.id === limpezaCategoriaId)) {
    return limpezaCategoriaId;
  }
  const auto = categorias.find(c => /limpeza/i.test(c.nome || ''));
  limpezaCategoriaId = auto ? auto.id : null;
  return limpezaCategoriaId;
}

// Data de um doc do histórico em 'YYYY-MM-DD' (Timestamp do Firestore ou string)
function limpezaDataISO(h) {
  // serverTimestamp() chega null no snapshot local antes de o servidor confirmar.
  // Sem esta guarda, new Date(null) vira 01/01/1970 e a compra polui o histórico.
  if (!h || !h.data) return null;
  const d = h.data.toDate ? h.data.toDate() : new Date(h.data);
  if (!d || isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Agrega TODO o histórico + vendas por mês:
// { 'YYYY-MM': { mes, gasto, receita, diasComVenda, compras, itens } }
function limpezaAgregarPorMes(catId) {
  const mapa = {};
  const garante = (m) => {
    if (!mapa[m]) mapa[m] = { mes: m, gasto: 0, receita: 0, diasComVenda: 0, compras: 0, itens: 0 };
    return mapa[m];
  };

  for (const h of historico) {
    const iso = limpezaDataISO(h);
    if (!iso) continue;
    let gastoCompra = 0;
    let n = 0;
    for (const it of (h.itens || [])) {
      if (it.categoriaId !== catId) continue;
      gastoCompra += parseFloat(it.subtotal) || 0;
      n++;
    }
    if (n === 0) continue;
    const reg = garante(iso.substring(0, 7));
    reg.gasto += gastoCompra;
    reg.compras++;
    reg.itens += n;
  }

  for (const vd of vendasDias) {
    if (!vd.data || vd.data.length < 7) continue;
    const reg = garante(vd.data.substring(0, 7));
    reg.receita += parseFloat(vd.totalReceita) || 0;
    reg.diasComVenda++;
  }

  return mapa;
}

function limpezaMesAtualStr() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
}

function limpezaMesesDoPeriodo(mapa) {
  if (limpezaPeriodoTipo === 'mes-atual') return [limpezaMesAtualStr()];
  if (limpezaPeriodoTipo === 'mes-especifico') return limpezaMesEspecifico ? [limpezaMesEspecifico] : [];
  return Object.keys(mapa).sort();
}

// Núcleo do cálculo do período selecionado.
// Regra importante: o % só usa meses que têm faturamento importado. Mês com
// compra e sem venda entra no gasto total mas fica FORA do percentual, senão
// o indicador mente (gasto sem receita = % infinito).
function calcularLimpezaPeriodo() {
  const catId = limpezaResolverCategoria();
  const mapa = limpezaAgregarPorMes(catId);

  // Se o modo é "mês específico" e não há mês válido escolhido, assume o mais
  // recente. Precisa acontecer ANTES do filtro, senão o primeiro render depois
  // de trocar o período vem vazio.
  if (limpezaPeriodoTipo === 'mes-especifico') {
    const disp = Object.keys(mapa).sort().reverse();
    if (!limpezaMesEspecifico || !disp.includes(limpezaMesEspecifico)) {
      limpezaMesEspecifico = disp[0] || null;
    }
  }

  const meses = limpezaMesesDoPeriodo(mapa);

  let gasto = 0, receita = 0, dias = 0, compras = 0, gastoSemReceita = 0;
  const mesesSemReceita = [];

  for (const m of meses) {
    const reg = mapa[m];
    if (!reg) continue;
    gasto += reg.gasto;
    compras += reg.compras;
    if (reg.receita > 0) {
      receita += reg.receita;
      dias += reg.diasComVenda;
    } else if (reg.gasto > 0) {
      gastoSemReceita += reg.gasto;
      mesesSemReceita.push(m);
    }
  }

  const gastoComparavel = gasto - gastoSemReceita;
  const pct = receita > 0 ? (gastoComparavel / receita) * 100 : null;

  // Média dos 3 últimos meses com gasto: suaviza compra em lote (galão de 20L)
  const mesesComGasto = Object.keys(mapa).filter(m => mapa[m].gasto > 0).sort().reverse();
  const ult3 = mesesComGasto.slice(0, 3);
  const media3 = ult3.length ? ult3.reduce((s, m) => s + mapa[m].gasto, 0) / ult3.length : 0;

  return {
    catId, mapa, meses,
    gasto, gastoComparavel, gastoSemReceita, mesesSemReceita,
    receita, dias, compras, pct,
    media3, media3Qtd: ult3.length,
    gastoPorDia: dias > 0 ? gastoComparavel / dias : null
  };
}

// Agrega os itens da categoria no período: onde o dinheiro foi
function limpezaTopProdutos(catId, meses) {
  const setMeses = new Set(meses);
  const agg = {};

  for (const h of historico) {
    const iso = limpezaDataISO(h);
    if (!iso || !setMeses.has(iso.substring(0, 7))) continue;
    for (const it of (h.itens || [])) {
      if (it.categoriaId !== catId) continue;
      const chave = it.itemId || it.nome || '?';
      if (!agg[chave]) {
        agg[chave] = {
          nome: it.nome || '?', tipo: it.tipo || '',
          total: 0, qtd: 0, compras: 0, precoMin: null, precoMax: null
        };
      }
      const a = agg[chave];
      a.total += parseFloat(it.subtotal) || 0;
      a.qtd += parseFloat(it.qtd) || 0;
      a.compras++;
      const p = parseFloat(it.preco) || 0;
      if (p > 0) {
        a.precoMin = a.precoMin === null ? p : Math.min(a.precoMin, p);
        a.precoMax = a.precoMax === null ? p : Math.max(a.precoMax, p);
      }
    }
  }

  return Object.values(agg).sort((a, b) => b.total - a.total);
}

// Gauge do painel (mesma mecânica e mesmas cores do CMV Real)
function desenharGaugeLimpeza(pct, alvo) {
  const arc = $('limpeza-gauge-arc');
  const needle = $('limpeza-gauge-needle');
  if (!arc || !needle) return;

  if (pct === null || pct <= 0 || !alvo || alvo <= 0) {
    arc.setAttribute('d', '');
    arc.setAttribute('stroke', '#888780');
    needle.setAttribute('x2', '100');
    needle.setAttribute('y2', '100');
    needle.setAttribute('stroke', '#444441');
    return;
  }

  const ratio = pct / alvo;
  const ratioLimitado = Math.max(0, Math.min(2, ratio));
  const angulo = 180 - (ratioLimitado / 2) * 180;
  const anguloRad = angulo * Math.PI / 180;

  const cx = 100, cy = 100, r = 70;
  const px = cx + r * Math.cos(Math.PI - anguloRad);
  const py = cy - r * Math.sin(Math.PI - anguloRad);
  const largeArc = (180 - angulo) > 180 ? 1 : 0;
  arc.setAttribute('d', `M 30 100 A ${r} ${r} 0 ${largeArc} 1 ${px.toFixed(2)} ${py.toFixed(2)}`);

  let corArco, corNeedle;
  if (ratio < 0.80) { corArco = '#639922'; corNeedle = '#173404'; }
  else if (ratio < 1.0) { corArco = '#FAC775'; corNeedle = '#854F0B'; }
  else if (ratio < 1.2) { corArco = '#EF9F27'; corNeedle = '#633806'; }
  else { corArco = '#E24B4A'; corNeedle = '#791F1F'; }

  arc.setAttribute('stroke', corArco);
  needle.setAttribute('x2', px.toFixed(2));
  needle.setAttribute('y2', py.toFixed(2));
  needle.setAttribute('stroke', corNeedle);
}

function limpezaResetCard(msgAlvo, msgStatus) {
  $('limpeza-valor-principal').textContent = '—';
  $('limpeza-valor-principal').style.color = 'var(--wine)';
  $('limpeza-alvo-texto').textContent = msgAlvo;
  const msg = $('limpeza-status-mensagem');
  msg.textContent = msgStatus;
  msg.className = '';
  desenharGaugeLimpeza(null, limpezaAlvoPct);
}

function renderLimpeza() {
  const catId = limpezaResolverCategoria();

  // Select de categorias
  const selCat = $('limpeza-categoria');
  selCat.innerHTML = categorias.length
    ? categorias.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('')
    : '<option value="">— sem categorias —</option>';
  if (catId) selCat.value = catId;

  $('limpeza-alvo').value = limpezaAlvoPct;

  // Sem categoria resolvida: nada a calcular
  if (!catId) {
    $('limpeza-periodo-texto').textContent = '—';
    limpezaResetCard('Selecione uma categoria', 'Nenhuma categoria de limpeza escolhida');
    $('limpeza-gasto').textContent = fmtMoeda(0);
    $('limpeza-receita').textContent = fmtMoeda(0);
    $('limpeza-por-dia').textContent = '—';
    $('limpeza-gasto-meta').textContent = '—';
    $('limpeza-receita-meta').textContent = '—';
    $('limpeza-media3').textContent = '—';
    $('limpeza-aviso').style.display = 'none';
    $('limpeza-tabela-meses').innerHTML = '<div class="empty-msg">Escolha a categoria de limpeza no filtro acima</div>';
    $('limpeza-tabela-produtos').innerHTML = '<div class="empty-msg">Escolha a categoria de limpeza no filtro acima</div>';
    return;
  }

  const r = calcularLimpezaPeriodo();

  // Select de meses disponíveis (qualquer mês com gasto ou receita)
  const mesesDisp = Object.keys(r.mapa).sort().reverse();
  const selMes = $('limpeza-filtro-mes');
  selMes.innerHTML = mesesDisp.map(m => `<option value="${m}">${nomeMes(m)}</option>`).join('');
  if (limpezaPeriodoTipo === 'mes-especifico') {
    if (!limpezaMesEspecifico || !mesesDisp.includes(limpezaMesEspecifico)) {
      limpezaMesEspecifico = mesesDisp[0] || null;
    }
    if (limpezaMesEspecifico) selMes.value = limpezaMesEspecifico;
  }
  selMes.style.display = limpezaPeriodoTipo === 'mes-especifico' ? 'inline-block' : 'none';

  // Texto do período
  let periodoTxt;
  if (limpezaPeriodoTipo === 'mes-atual') periodoTxt = nomeMes(limpezaMesAtualStr());
  else if (limpezaPeriodoTipo === 'mes-especifico') periodoTxt = limpezaMesEspecifico ? nomeMes(limpezaMesEspecifico) : '—';
  else periodoTxt = `Todo o histórico (${mesesDisp.length} ${mesesDisp.length === 1 ? 'mês' : 'meses'})`;
  $('limpeza-periodo-texto').textContent = periodoTxt;

  // Stats
  $('limpeza-gasto').textContent = fmtMoeda(r.gasto);
  $('limpeza-gasto-meta').textContent = r.compras > 0
    ? `${r.compras} ${r.compras === 1 ? 'compra' : 'compras'} no período`
    : 'nenhuma compra no período';

  $('limpeza-receita').textContent = fmtMoeda(r.receita);
  $('limpeza-receita-meta').textContent = r.dias > 0
    ? `${r.dias} ${r.dias === 1 ? 'dia' : 'dias'} com venda importada`
    : 'sem vendas importadas';

  $('limpeza-por-dia').textContent = r.gastoPorDia !== null ? fmtMoeda(r.gastoPorDia) : '—';
  $('limpeza-media3').textContent = r.media3Qtd > 0
    ? `Média ${r.media3Qtd}m: ${fmtMoeda(r.media3)}/mês`
    : '—';

  // Avisos
  const avisos = [];
  if (r.mesesSemReceita.length > 0) {
    avisos.push(`<strong>${fmtMoeda(r.gastoSemReceita)}</strong> de compra em ${r.mesesSemReceita.map(nomeMes).join(', ')} ficou fora do percentual porque esses meses não têm vendas importadas. O valor continua somado no gasto total.`);
  }
  if (r.compras > 0 && r.compras < 2 && limpezaPeriodoTipo !== 'todos') {
    avisos.push('Só <strong>1 compra</strong> no período. Compra de limpeza costuma ser em lote — um mês isolado tende a exagerar ou subestimar. Compare com a média de 3 meses antes de concluir qualquer coisa.');
  }
  const aviso = $('limpeza-aviso');
  if (avisos.length) {
    aviso.innerHTML = 'ℹ️ ' + avisos.join('<br><br>ℹ️ ');
    aviso.style.display = 'block';
  } else {
    aviso.style.display = 'none';
  }

  // Card principal
  // Gasto zero NÃO é "excelente" — é ausência de dado. Trata como vazio.
  if (r.pct === null || r.gastoComparavel <= 0) {
    let motivo;
    if (r.gasto > 0 && r.pct === null) motivo = 'Importe as vendas do período em 🛍️ Vendas para calcular o %';
    else if (r.gasto > 0) motivo = 'Compras do período ainda sem faturamento correspondente';
    else motivo = 'Nenhuma compra dessa categoria no período';
    limpezaResetCard(`Alvo: ${limpezaAlvoPct.toFixed(1)}%`, motivo);
  } else {
    const pct = r.pct;
    const alvo = limpezaAlvoPct;
    const ratio = pct / alvo;
    const diff = pct - alvo;

    $('limpeza-valor-principal').textContent = `${pct.toFixed(2)}%`;
    $('limpeza-alvo-texto').textContent = `Alvo: ${alvo.toFixed(1)}% · ${fmtMoeda(r.gastoComparavel)} sobre ${fmtMoeda(r.receita)}`;

    let corValor;
    if (ratio < 0.80) corValor = '#173404';
    else if (ratio < 1.0) corValor = '#854F0B';
    else if (ratio < 1.2) corValor = '#633806';
    else corValor = '#791F1F';
    $('limpeza-valor-principal').style.color = corValor;

    const msg = $('limpeza-status-mensagem');
    if (ratio < 0.80) {
      msg.textContent = `✅ ${Math.abs(diff).toFixed(2)} pontos abaixo do alvo`;
      msg.className = 'cmv-status-otimo';
    } else if (ratio < 1.0) {
      msg.textContent = `🟡 Dentro do alvo (${Math.abs(diff).toFixed(2)} pontos de folga)`;
      msg.className = 'cmv-status-bom';
    } else if (ratio < 1.2) {
      msg.textContent = `⚠️ ${diff.toFixed(2)} pontos acima do alvo`;
      msg.className = 'cmv-status-atencao';
    } else {
      msg.textContent = `🔴 ${diff.toFixed(2)} pontos acima do alvo — investigar`;
      msg.className = 'cmv-status-critico';
    }

    desenharGaugeLimpeza(pct, alvo);
  }

  renderLimpezaTabelaMeses(r);
  renderLimpezaTabelaProdutos(r);
}

function renderLimpezaTabelaMeses(r) {
  const el = $('limpeza-tabela-meses');
  const meses = Object.keys(r.mapa).filter(m => r.mapa[m].gasto > 0 || r.mapa[m].receita > 0).sort().reverse();

  if (!meses.length) {
    el.innerHTML = '<div class="empty-msg">Nenhuma compra dessa categoria no histórico ainda</div>';
    return;
  }

  const noPeriodo = new Set(r.meses);

  let html = '<table class="cmv-tabela">';
  html += '<thead><tr><th>Mês</th><th class="num">Gasto</th><th class="num">Faturamento</th><th class="num">% do fat.</th><th class="num">Por dia</th></tr></thead><tbody>';

  for (const m of meses.slice(0, 18)) {
    const reg = r.mapa[m];
    const pct = reg.receita > 0 ? (reg.gasto / reg.receita) * 100 : null;
    const porDia = reg.diasComVenda > 0 ? reg.gasto / reg.diasComVenda : null;
    const destaque = noPeriodo.has(m) ? ' style="font-weight:700"' : '';

    let celPct;
    if (pct === null) {
      celPct = '<span style="color:var(--muted)" title="Sem vendas importadas neste mês">—</span>';
    } else {
      const ratio = pct / limpezaAlvoPct;
      let cor;
      if (ratio < 0.80) cor = 'background:#dcfce7;color:#173404';
      else if (ratio < 1.0) cor = 'background:#fef9c3;color:#854F0B';
      else if (ratio < 1.2) cor = 'background:#fed7aa;color:#633806';
      else cor = 'background:#fecaca;color:#791F1F';
      celPct = `<span class="pct" style="${cor}">${pct.toFixed(2)}%</span>`;
    }

    html += `<tr${destaque}>`;
    html += `<td>${escHtml(nomeMes(m))}</td>`;
    html += `<td class="num">${fmtMoeda(reg.gasto)}</td>`;
    html += `<td class="num">${reg.receita > 0 ? fmtMoeda(reg.receita) : '—'}</td>`;
    html += `<td class="num">${celPct}</td>`;
    html += `<td class="num">${porDia !== null ? fmtMoeda(porDia) : '—'}</td>`;
    html += '</tr>';
  }

  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderLimpezaTabelaProdutos(r) {
  const el = $('limpeza-tabela-produtos');
  const produtos = limpezaTopProdutos(r.catId, r.meses);

  if (!produtos.length) {
    el.innerHTML = '<div class="empty-msg">Nenhum item dessa categoria comprado no período</div>';
    return;
  }

  const totalGeral = produtos.reduce((s, p) => s + p.total, 0);

  let html = '<table class="cmv-tabela">';
  html += '<thead><tr><th>Item</th><th class="num">Qtd</th><th class="num">Gasto</th><th class="num">% do total</th><th class="num">Preço pago</th></tr></thead><tbody>';

  for (const p of produtos.slice(0, 15)) {
    const share = totalGeral > 0 ? (p.total / totalGeral) * 100 : 0;

    // Preço: mostra faixa quando variou; sinaliza variação grande (possível erro de digitação)
    let celPreco = '—';
    if (p.precoMin !== null) {
      if (p.precoMax > p.precoMin * 1.0001) {
        const variacao = p.precoMin > 0 ? (p.precoMax / p.precoMin) : 1;
        const alerta = variacao >= 2
          ? ' <span title="Variação grande de preço entre compras — vale conferir se algum lançamento foi digitado errado" style="color:#791F1F">⚠</span>'
          : '';
        celPreco = `${fmtMoeda(p.precoMin)}–${fmtMoeda(p.precoMax)}${alerta}`;
      } else {
        celPreco = fmtMoeda(p.precoMin);
      }
    }

    const tipo = p.tipo ? ` <span style="color:var(--muted);font-weight:400">· ${escHtml(p.tipo)}</span>` : '';

    html += '<tr>';
    html += `<td><strong>${escHtml(p.nome)}</strong>${tipo}</td>`;
    html += `<td class="num">${p.qtd % 1 === 0 ? p.qtd : p.qtd.toFixed(2)}</td>`;
    html += `<td class="num">${fmtMoeda(p.total)}</td>`;
    html += `<td class="num">${share.toFixed(1)}%</td>`;
    html += `<td class="num">${celPreco}</td>`;
    html += '</tr>';
  }

  html += '</tbody></table>';

  if (produtos.length > 15) {
    html += `<div style="font-size:11px;color:var(--muted);margin-top:8px;text-align:right">mostrando os 15 maiores de ${produtos.length} itens</div>`;
  }

  el.innerHTML = html;
}

// ============================================================================
// LIMPEZA — Saídas do depósito (Fase 2)
// ============================================================================

function switchSubTabLimpeza(sub) {
  currentSubTabLimpeza = sub;
  document.querySelectorAll('[data-limpeza-subtab]').forEach(b => {
    b.classList.toggle('active', b.dataset.limpezaSubtab === sub);
  });
  $('limpeza-subtab-painel').style.display = sub === 'painel' ? 'block' : 'none';
  $('limpeza-subtab-saidas').style.display = sub === 'saidas' ? 'block' : 'none';

  if (sub === 'painel') renderLimpeza();
  if (sub === 'saidas') renderSaidas();
}

// Itens do catálogo marcados como controlados no depósito
function itensControlados() {
  return itens
    .filter(i => i.controleLimpeza)
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
}

// Custo de UMA EMBALAGEM (unidade de compra): média dos últimos N preços
function custoUnitarioItem(item) {
  if (!item) return 0;
  const media = calcularMediaPrecos(item, mediaN);
  if (media && media > 0) return media;
  const ultimo = parseFloat(item.ultimoPreco) || 0;
  return ultimo > 0 ? ultimo : 0;
}

// ---------------------------------------------------------------------------
// Unidades de consumo
// A compra continua em embalagem. Isto descreve só como o item SAI do depósito.
// ---------------------------------------------------------------------------

const UNIDADES_CONSUMO = [
  { v: 'un', t: 'un' },
  { v: 'ml', t: 'ml' },
  { v: 'L',  t: 'L'  },
  { v: 'g',  t: 'g'  },
  { v: 'kg', t: 'kg' }
];

function unidadeConsumoDe(item) {
  const u = item?.limpezaUnidadeConsumo;
  return UNIDADES_CONSUMO.some(x => x.v === u) ? u : 'un';
}

function fatorConsumoDe(item) {
  const f = parseFloat(item?.limpezaFator);
  return (!isNaN(f) && f > 0) ? f : 1;
}

// Custo de 1 unidade de consumo (ex: 1 ml de Qboa)
function custoPorUnidadeConsumo(item) {
  return custoUnitarioItem(item) / fatorConsumoDe(item);
}

// Valores por ml/g ficam na casa dos milésimos; fmtMoeda mostraria R$ 0,00
function fmtMoedaPrecisa(v) {
  const n = Number(v) || 0;
  if (n > 0 && n < 0.01) return 'R$ ' + n.toFixed(4).replace('.', ',');
  return fmtMoeda(n);
}

// Detecta "5L", "galão 20 L", "500ml" no nome/tipo pra sugerir o rendimento
function detectarRendimento(item) {
  const txt = `${item?.nome || ''} ${item?.tipo || ''}`;
  const m = txt.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|kg|g)\b/i);
  if (!m) return null;
  const valor = parseFloat(m[1].replace(',', '.'));
  if (!valor || valor <= 0) return null;
  const u = m[2].toLowerCase();
  if (u === 'l')  return { unidade: 'ml', fator: valor * 1000 };
  if (u === 'ml') return { unidade: 'ml', fator: valor };
  if (u === 'kg') return { unidade: 'g',  fator: valor * 1000 };
  return { unidade: 'g', fator: valor };
}

// Se o item já tem insumo vinculado, o fator de conversão da compra já existe
function sugestaoConsumo(item) {
  if (!item) return null;
  const insumo = item.insumoId ? insumos.find(i => i.id === item.insumoId) : null;
  const fatorCompra = parseFloat(item.fatorConversao);
  if (insumo && !isNaN(fatorCompra) && fatorCompra > 0 && fatorCompra !== 1) {
    if (insumo.unidade === 'LITRO') return { unidade: 'ml', fator: fatorCompra * 1000, origem: 'vínculo com insumo' };
    if (insumo.unidade === 'KG')    return { unidade: 'g',  fator: fatorCompra * 1000, origem: 'vínculo com insumo' };
    return { unidade: 'un', fator: fatorCompra, origem: 'vínculo com insumo' };
  }
  const det = detectarRendimento(item);
  return det ? { ...det, origem: 'nome do item' } : null;
}

// Item que aparenta ser volume/peso mas continua sem conversão configurada
function precisaConfigurarConsumo(item) {
  if (fatorConsumoDe(item) !== 1) return false;
  return !!sugestaoConsumo(item);
}

function fmtQtdConsumo(qtd, unidade) {
  const n = Number(qtd) || 0;
  const txt = n % 1 === 0 ? String(n) : n.toFixed(2);
  return `${txt} ${unidade || 'un'}`;
}

function saidasMesesDisponiveis() {
  const meses = new Set();
  for (const s of consumoLimpeza) {
    if (s.data && s.data.length >= 7) meses.add(s.data.substring(0, 7));
  }
  return Array.from(meses).sort().reverse();
}

function saidasDoPeriodo() {
  let lista = consumoLimpeza.slice();
  if (saidasMes !== 'todos') {
    lista = lista.filter(s => s.data && s.data.startsWith(saidasMes));
  }
  if (saidasPessoa !== 'todos') {
    lista = lista.filter(s => (s.solicitante || 'Não informado') === saidasPessoa);
  }
  return lista.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
}

// ============================================================================
// LIMPEZA — Modal de registrar saída
// ============================================================================

function abrirModalSaida() {
  const controlados = itensControlados();

  if (!controlados.length) {
    showToast('⚠ Nenhum item controlado ainda. Abra ⚙️ Configurar primeiro.', 'error');
    abrirModalLimpezaConfig();
    return;
  }

  const selItem = $('saida-item');
  selItem.innerHTML = controlados
    .map(i => `<option value="${i.id}">${escHtml(i.nome)}${i.tipo ? ' · ' + escHtml(i.tipo) : ''} (sai em ${unidadeConsumoDe(i)})</option>`)
    .join('');

  const selSol = $('saida-solicitante');
  const ativos = limpezaSolicitantes.filter(s => s.ativo !== false);
  selSol.innerHTML = ativos.length
    ? ativos.map(s => `<option value="${s.id}">${escHtml(s.nome)}</option>`).join('')
    : '<option value="">— cadastre em ⚙️ Configurar —</option>';

  $('saida-qtd').value = '';
  $('saida-obs').value = '';
  const hoje = new Date();
  $('saida-data').value = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  $('saida-error').classList.remove('show');

  atualizarPreviewSaida();
  $('modal-saida').classList.add('show');
  setTimeout(() => $('saida-qtd').focus(), 80);
}

function fecharModalSaida() {
  $('modal-saida').classList.remove('show');
}

function atualizarPreviewSaida() {
  const item = itens.find(i => i.id === $('saida-item').value);
  const custoEmbalagem = custoUnitarioItem(item);
  const unidade = unidadeConsumoDe(item);
  const fator = fatorConsumoDe(item);
  const custoUnid = custoPorUnidadeConsumo(item);
  const qtd = parseFloat($('saida-qtd').value) || 0;

  // Rótulo da unidade ao lado do campo de quantidade
  $('saida-unidade-label').textContent = unidade;

  const info = $('saida-item-custo');
  if (!item) {
    info.textContent = '—';
    info.style.color = 'var(--muted)';
  } else if (custoEmbalagem <= 0) {
    info.textContent = '⚠ Sem preço de compra registrado — a saída entra com custo R$ 0,00';
    info.style.color = '#791F1F';
  } else if (fator !== 1) {
    info.textContent = `${fmtMoeda(custoEmbalagem)} a embalagem (rende ${fator} ${unidade}) · ${fmtMoedaPrecisa(custoUnid)} por ${unidade}`;
    info.style.color = 'var(--muted)';
  } else if (precisaConfigurarConsumo(item)) {
    info.textContent = `⚠ ${fmtMoeda(custoEmbalagem)} por embalagem — este item parece ser vendido a granel e ainda não tem conversão. Configure em ⚙️ Configurar.`;
    info.style.color = '#854F0B';
  } else {
    info.textContent = `${fmtMoeda(custoEmbalagem)} por ${unidade} (média das últimas ${mediaN} compras)`;
    info.style.color = 'var(--muted)';
  }

  const prev = $('saida-preview');
  if (qtd > 0 && item) {
    let txt = `Saída de <strong>${fmtQtdConsumo(qtd, unidade)}</strong> · custo <strong>${fmtMoeda(qtd * custoUnid)}</strong>`;
    if (fator !== 1) {
      txt += `<div style="font-size:11px;margin-top:4px;opacity:0.85">equivale a ${(qtd / fator).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} embalagem(ns)</div>`;
    }
    prev.innerHTML = txt;
    prev.style.display = 'block';
  } else {
    prev.style.display = 'none';
  }
}

async function salvarSaida() {
  const err = $('saida-error');
  err.classList.remove('show');

  const item = itens.find(i => i.id === $('saida-item').value);
  const qtd = parseFloat($('saida-qtd').value) || 0;
  const data = $('saida-data').value;
  const solId = $('saida-solicitante').value;
  const sol = limpezaSolicitantes.find(s => s.id === solId);

  if (!item) { err.textContent = 'Escolha um item.'; err.classList.add('show'); return; }
  if (qtd <= 0) { err.textContent = 'Quantidade precisa ser maior que zero.'; err.classList.add('show'); return; }
  if (!data) { err.textContent = 'Informe a data.'; err.classList.add('show'); return; }
  if (!sol) { err.textContent = 'Escolha quem pediu (cadastre em ⚙️ Configurar).'; err.classList.add('show'); return; }

  const btn = $('btn-salvar-saida');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    await registrarSaidaLimpeza({
      itemId: item.id,
      itemNome: item.nome,
      itemTipo: item.tipo || '',
      qtd,
      solicitanteId: sol.id,
      solicitante: sol.nome,
      data,
      unidadeConsumo: unidadeConsumoDe(item),
      fatorConsumo: fatorConsumoDe(item),
      custoUnit: custoPorUnidadeConsumo(item),
      obs: $('saida-obs').value.trim()
    });
    fecharModalSaida();
    showToast('✓ Saída registrada', 'success');
  } catch (e) {
    err.textContent = e.message;
    err.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Registrar';
  }
}

async function excluirSaida(id) {
  const s = consumoLimpeza.find(x => x.id === id);
  if (!s) return;
  if (!confirm(`Excluir a saída de ${fmtQtdConsumo(s.qtd, s.unidadeConsumo)} de ${s.itemNome} (${s.solicitante})?\n\nEsta ação não pode ser desfeita.`)) return;
  try {
    await deletarSaidaLimpeza(id);
    showToast('✓ Saída excluída', 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// LIMPEZA — Modal de configuração (itens controlados + solicitantes)
// ============================================================================

function abrirModalLimpezaConfig() {
  searchLimpezaCatalogo = '';
  $('search-limpeza-catalogo').value = '';
  $('novo-solicitante-nome').value = '';
  $('limpeza-config-error').classList.remove('show');
  renderConfigItensLimpeza();
  renderConfigSolicitantes();
  $('modal-limpeza-config').classList.add('show');
}

function fecharModalLimpezaConfig() {
  $('modal-limpeza-config').classList.remove('show');
}

function renderConfigItensLimpeza() {
  const el = $('limpeza-config-itens');
  const catId = limpezaResolverCategoria();
  const termo = searchLimpezaCatalogo.toLowerCase();

  // Mostra a categoria de limpeza por padrão; a busca varre o catálogo inteiro
  let lista = termo
    ? itens.filter(i => (i.nome || '').toLowerCase().includes(termo))
    : itens.filter(i => i.categoriaId === catId);

  lista = lista.sort((a, b) => {
    const ca = a.controleLimpeza ? 0 : 1;
    const cb = b.controleLimpeza ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return (a.nome || '').localeCompare(b.nome || '', 'pt-BR');
  });

  if (!lista.length) {
    el.innerHTML = '<div class="empty-msg">Nenhum item encontrado</div>';
    return;
  }

  let html = '';
  for (const i of lista.slice(0, 60)) {
    const custo = custoUnitarioItem(i);
    const avisoPreco = custo > 0
      ? `<span style="color:var(--muted)">${fmtMoeda(custo)}</span>`
      : `<span style="color:#791F1F" title="Sem preço de compra: as saídas deste item entram com custo zero">⚠ sem preço</span>`;

    const unidade = unidadeConsumoDe(i);
    const fator = fatorConsumoDe(i);
    const alerta = (i.controleLimpeza && precisaConfigurarConsumo(i)) ? ' ⚠' : '';

    html += `<div style="border-bottom:1px solid var(--line)">`;
    html += `<label style="display:flex;align-items:center;gap:10px;padding:9px 12px;cursor:pointer">`;
    html += `<input type="checkbox" data-action="toggle-controle" data-item-id="${i.id}"${i.controleLimpeza ? ' checked' : ''} style="margin:0;width:auto">`;
    html += `<span style="flex:1;font-size:13px">${escHtml(i.nome)}${i.tipo ? ` <span style="color:var(--muted);font-size:11px">· ${escHtml(i.tipo)}</span>` : ''}<span style="color:#854F0B">${alerta}</span></span>`;
    html += `<span style="font-size:11px">${avisoPreco}</span>`;
    html += `</label>`;

    // Conversão de consumo: só aparece pros itens controlados
    if (i.controleLimpeza) {
      const sug = sugestaoConsumo(i);
      const mostraSugestao = sug && fator === 1;

      html += `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:0 12px 10px 40px;font-size:12px;color:var(--muted)">`;
      html += `<span>Retira em</span>`;
      html += `<select data-action="unidade-consumo" data-item-id="${i.id}" style="padding:4px 6px;font-size:12px;border:1px solid var(--line);border-radius:5px;background:#fff">`;
      html += UNIDADES_CONSUMO.map(u => `<option value="${u.v}"${u.v === unidade ? ' selected' : ''}>${u.t}</option>`).join('');
      html += `</select>`;
      html += `<span>· 1 ${escHtml(i.tipo || 'embalagem')} rende</span>`;
      html += `<input type="number" data-action="fator-consumo" data-item-id="${i.id}" value="${fator}" min="0.001" step="any" style="width:88px;padding:4px 6px;font-size:12px;border:1px solid var(--line);border-radius:5px;background:#fff;margin-bottom:0">`;
      html += `<span>${escHtml(unidade)}</span>`;

      if (custo > 0 && fator !== 1) {
        html += `<span style="margin-left:auto;color:var(--wine);font-weight:600">${fmtMoedaPrecisa(custo / fator)}/${escHtml(unidade)}</span>`;
      }

      if (mostraSugestao) {
        html += `<div style="width:100%;margin-top:6px">`;
        html += `<button class="vinculo-btn-sm" data-action="aplicar-sugestao" data-item-id="${i.id}" data-sug-unidade="${sug.unidade}" data-sug-fator="${sug.fator}">`;
        html += `Usar ${sug.fator} ${sug.unidade} (detectado pelo ${escHtml(sug.origem)})`;
        html += `</button></div>`;
      }

      html += `</div>`;
    }

    html += `</div>`;
  }

  if (lista.length > 60) {
    html += `<div style="padding:8px 12px;font-size:11px;color:var(--muted);text-align:center">mostrando 60 de ${lista.length} — use a busca</div>`;
  }

  el.innerHTML = html;
}

// Salva a conversão de consumo. Passa null no campo que não mudou.
async function salvarConsumoLimpeza(itemId, unidade, fator) {
  const item = itens.find(i => i.id === itemId);
  if (!item) return;

  const u = unidade ?? unidadeConsumoDe(item);
  const f = fator ?? fatorConsumoDe(item);

  const err = $('limpeza-config-error');
  err.classList.remove('show');

  try {
    await setItemConsumoLimpeza(itemId, u, f);
  } catch (e) {
    err.textContent = e.message;
    err.classList.add('show');
    renderConfigItensLimpeza();
  }
}

async function toggleControleLimpeza(itemId, controlado) {
  try {
    await setItemControleLimpeza(itemId, controlado);
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
    renderConfigItensLimpeza();
  }
}

function renderConfigSolicitantes() {
  const el = $('limpeza-config-solicitantes');
  if (!limpezaSolicitantes.length) {
    el.innerHTML = '<div class="empty-msg">Ninguém cadastrado ainda</div>';
    return;
  }

  let html = '';
  for (const s of limpezaSolicitantes) {
    const usos = consumoLimpeza.filter(c => c.solicitanteId === s.id).length;
    html += `<div style="display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line)">`;
    html += `<span style="flex:1;font-size:13px">${escHtml(s.nome)}</span>`;
    html += `<span style="font-size:11px;color:var(--muted)">${usos} ${usos === 1 ? 'saída' : 'saídas'}</span>`;
    html += `<button class="vinculo-btn-sm danger" data-action="del-solicitante" data-sol-id="${s.id}">Remover</button>`;
    html += `</div>`;
  }
  el.innerHTML = html;
}

async function adicionarSolicitante() {
  const err = $('limpeza-config-error');
  err.classList.remove('show');
  const nome = $('novo-solicitante-nome').value.trim();
  if (!nome) { err.textContent = 'Digite um nome.'; err.classList.add('show'); return; }

  try {
    await criarSolicitanteLimpeza(nome);
    $('novo-solicitante-nome').value = '';
    showToast('✓ Adicionado', 'success');
  } catch (e) {
    err.textContent = e.message;
    err.classList.add('show');
  }
}

async function removerSolicitante(id) {
  const s = limpezaSolicitantes.find(x => x.id === id);
  if (!s) return;
  const usos = consumoLimpeza.filter(c => c.solicitanteId === s.id).length;
  let msg = `Remover ${s.nome} da lista?`;
  if (usos > 0) {
    msg += `\n\nAs ${usos} saída(s) já registradas continuam no histórico com o nome dela — nada é apagado.`;
  }
  if (!confirm(msg)) return;

  try {
    await deletarSolicitanteLimpeza(id);
    showToast('✓ Removido', 'success');
  } catch (e) {
    showToast('⚠ Erro: ' + e.message, 'error');
  }
}

// ============================================================================
// LIMPEZA — Render da sub-aba Saídas
// ============================================================================

function renderSaidas() {
  // Filtro de mês
  const meses = saidasMesesDisponiveis();
  const selMes = $('saidas-filtro-mes');
  const opcoesMes = ['<option value="todos">Todos os meses</option>']
    .concat(meses.map(m => `<option value="${m}">${nomeMes(m)}</option>`));
  selMes.innerHTML = opcoesMes.join('');
  if (saidasMes !== 'todos' && !meses.includes(saidasMes)) saidasMes = meses[0] || 'todos';
  selMes.value = saidasMes;

  // Filtro de pessoa
  const pessoas = Array.from(new Set(consumoLimpeza.map(s => s.solicitante || 'Não informado'))).sort();
  const selPessoa = $('saidas-filtro-pessoa');
  selPessoa.innerHTML = ['<option value="todos">Todas</option>']
    .concat(pessoas.map(p => `<option value="${escHtml(p)}">${escHtml(p)}</option>`)).join('');
  if (saidasPessoa !== 'todos' && !pessoas.includes(saidasPessoa)) saidasPessoa = 'todos';
  selPessoa.value = saidasPessoa;

  const lista = saidasDoPeriodo();
  const custoTotal = lista.reduce((s, x) => s + (parseFloat(x.custoTotal) || 0), 0);
  const semCusto = lista.filter(x => !(parseFloat(x.custoTotal) > 0)).length;
  const pessoasPeriodo = new Set(lista.map(s => s.solicitante || 'Não informado'));

  $('saidas-total-registros').textContent = lista.length;
  $('saidas-total-custo').textContent = fmtMoeda(custoTotal);
  $('saidas-total-pessoas').textContent = lista.length ? pessoasPeriodo.size : 0;
  $('saidas-custo-meta').textContent = semCusto > 0
    ? `${semCusto} sem preço conhecido`
    : 'todas com custo';
  $('saidas-resumo-texto').textContent = saidasMes === 'todos'
    ? `${consumoLimpeza.length} registros no total`
    : nomeMes(saidasMes);

  // Avisos
  const avisos = [];
  if (semCusto > 0) {
    avisos.push(`<strong>${semCusto}</strong> saída(s) entraram com custo R$ 0,00 porque o item ainda não tem preço de compra registrado. O custo total está subestimado.`);
  }
  if (consumoLimpeza.length >= 800) {
    avisos.push('O painel carrega as <strong>800 saídas mais recentes</strong>. Registros mais antigos que isso não entram nos totais.');
  }
  const aviso = $('saidas-aviso');
  if (avisos.length) {
    aviso.innerHTML = 'ℹ️ ' + avisos.join('<br><br>ℹ️ ');
    aviso.style.display = 'block';
  } else {
    aviso.style.display = 'none';
  }

  renderSaidasPorPessoa(lista, custoTotal);
  renderSaidasPorItem(lista, custoTotal);
  renderSaidasLista(lista);
}

function renderSaidasPorPessoa(lista, custoTotal) {
  const el = $('saidas-tabela-pessoas');
  if (!lista.length) {
    el.innerHTML = '<div class="empty-msg">Nenhuma saída no período</div>';
    return;
  }

  const agg = {};
  for (const s of lista) {
    const nome = s.solicitante || 'Não informado';
    if (!agg[nome]) agg[nome] = { nome, custo: 0, registros: 0, itens: new Set() };
    agg[nome].custo += parseFloat(s.custoTotal) || 0;
    agg[nome].registros++;
    agg[nome].itens.add(s.itemNome || '?');
  }

  const linhas = Object.values(agg).sort((a, b) => b.custo - a.custo);

  let html = '<table class="cmv-tabela">';
  html += '<thead><tr><th>Pessoa</th><th class="num">Retiradas</th><th class="num">Itens diferentes</th><th class="num">Custo</th><th class="num">% do total</th></tr></thead><tbody>';
  for (const p of linhas) {
    const share = custoTotal > 0 ? (p.custo / custoTotal) * 100 : 0;
    html += '<tr>';
    html += `<td><strong>${escHtml(p.nome)}</strong></td>`;
    html += `<td class="num">${p.registros}</td>`;
    html += `<td class="num">${p.itens.size}</td>`;
    html += `<td class="num">${fmtMoeda(p.custo)}</td>`;
    html += `<td class="num">${share.toFixed(1)}%</td>`;
    html += '</tr>';
  }
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderSaidasPorItem(lista, custoTotal) {
  const el = $('saidas-tabela-itens');
  if (!lista.length) {
    el.innerHTML = '<div class="empty-msg">Nenhuma saída no período</div>';
    return;
  }

  const agg = {};
  for (const s of lista) {
    const chave = s.itemId || s.itemNome || '?';
    if (!agg[chave]) agg[chave] = { nome: s.itemNome || '?', tipo: s.itemTipo || '', unidade: s.unidadeConsumo || 'un', qtd: 0, custo: 0, registros: 0 };
    agg[chave].qtd += parseFloat(s.qtd) || 0;
    agg[chave].custo += parseFloat(s.custoTotal) || 0;
    agg[chave].registros++;
  }

  const linhas = Object.values(agg).sort((a, b) => b.custo - a.custo);

  let html = '<table class="cmv-tabela">';
  html += '<thead><tr><th>Item</th><th class="num">Qtd</th><th class="num">Saídas</th><th class="num">Custo</th><th class="num">% do total</th></tr></thead><tbody>';
  for (const i of linhas) {
    const share = custoTotal > 0 ? (i.custo / custoTotal) * 100 : 0;
    const tipo = i.tipo ? ` <span style="color:var(--muted);font-weight:400">· ${escHtml(i.tipo)}</span>` : '';
    html += '<tr>';
    html += `<td><strong>${escHtml(i.nome)}</strong>${tipo}</td>`;
    html += `<td class="num">${fmtQtdConsumo(i.qtd, i.unidade)}</td>`;
    html += `<td class="num">${i.registros}</td>`;
    html += `<td class="num">${fmtMoeda(i.custo)}</td>`;
    html += `<td class="num">${share.toFixed(1)}%</td>`;
    html += '</tr>';
  }
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderSaidasLista(lista) {
  const el = $('saidas-lista');
  if (!lista.length) {
    el.innerHTML = '<div class="empty-msg">Nenhuma saída registrada no período</div>';
    return;
  }

  const podeExcluir = userCtx?.role === 'dono' || userCtx?.role === 'membro';

  let html = '';
  let dataAtual = null;
  for (const s of lista.slice(0, 200)) {
    if (s.data !== dataAtual) {
      dataAtual = s.data;
      html += `<div style="font-size:11px;font-weight:700;color:var(--wine);text-transform:uppercase;letter-spacing:0.5px;padding:10px 0 6px">${escHtml(formatarDataBR(s.data))}</div>`;
    }

    const custo = parseFloat(s.custoTotal) || 0;
    const custoTxt = custo > 0
      ? fmtMoeda(custo)
      : '<span style="color:#791F1F" title="Item sem preço de compra registrado">R$ 0,00 ⚠</span>';
    const obs = s.obs ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">${escHtml(s.obs)}</div>` : '';

    html += `<div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border:1px solid var(--line);border-radius:8px;margin-bottom:6px;background:#fff">`;
    html += `<div style="flex:1;min-width:0">`;
    html += `<div style="font-size:13px"><strong>${escHtml(fmtQtdConsumo(s.qtd, s.unidadeConsumo))}</strong> · ${escHtml(s.itemNome || '?')}</div>`;
    html += `<div style="font-size:11px;color:var(--muted);margin-top:2px">👤 ${escHtml(s.solicitante || 'Não informado')}</div>`;
    html += obs;
    html += `</div>`;
    html += `<div style="font-size:13px;font-weight:700;color:var(--wine);white-space:nowrap">${custoTxt}</div>`;
    if (podeExcluir) {
      html += `<button class="vinculo-btn-sm danger" data-action="del-saida" data-saida-id="${s.id}">🗑</button>`;
    }
    html += `</div>`;
  }

  if (lista.length > 200) {
    html += `<div style="font-size:11px;color:var(--muted);text-align:center;padding:8px">mostrando os 200 mais recentes de ${lista.length}</div>`;
  }

  el.innerHTML = html;
}

// ============================================================================
// EVENTOS
// ============================================================================

function setupEventos() {
  $('btn-login').addEventListener('click', tratarLogin);
  $('login-pin').addEventListener('keydown', e => { if (e.key === 'Enter') tratarLogin(); });
  $('login-username').addEventListener('keydown', e => { if (e.key === 'Enter') $('login-pin').focus(); });
  $('goto-criar').addEventListener('click', () => {
    $('form-login').style.display = 'none';
    $('form-criar').style.display = 'block';
  });
  $('goto-login').addEventListener('click', () => {
    $('form-criar').style.display = 'none';
    $('form-login').style.display = 'block';
  });
  $('btn-criar').addEventListener('click', tratarCriarWorkspace);
  $('criar-pin').addEventListener('keydown', e => { if (e.key === 'Enter') tratarCriarWorkspace(); });

  $('user-chip').addEventListener('click', tratarLogout);

  document.querySelectorAll('.tab').forEach(t => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  });

  // Sub-navegação do Cardápio
  document.querySelectorAll('[data-subtab]').forEach(b => {
    b.addEventListener('click', () => switchSubTabCardapio(b.dataset.subtab));
  });

  // Sub-navegação de Vendas
  document.querySelectorAll('[data-vendas-subtab]').forEach(b => {
    b.addEventListener('click', () => switchSubTabVendas(b.dataset.vendasSubtab));
  });

  // Vendas - Importação
  $('btn-analisar-relatorio').addEventListener('click', analisarRelatorio);
  $('btn-confirmar-importacao').addEventListener('click', confirmarImportacao);
  $('btn-cancelar-importacao').addEventListener('click', cancelarImportacao);
  $('btn-limpar-textarea').addEventListener('click', limparTextarea);

  // Vendas - Calendário
  $('btn-cal-anterior').addEventListener('click', () => navegarMes(-1));
  $('btn-cal-proximo').addEventListener('click', () => navegarMes(1));
  $('calendario-grid').addEventListener('click', e => {
    const cel = e.target.closest('.calendario-celula.tem-vendas');
    if (cel && cel.dataset.dia) {
      renderDetalhesDia(cel.dataset.dia);
    }
  });
  $('btn-deletar-dia').addEventListener('click', deletarDiaSelecionado);

  // Vendas - Dados (busca)
  $('search-vendas').addEventListener('input', e => {
    searchVendas = e.target.value.trim();
    renderDadosVendas();
  });
  $('search-vendas-clear').addEventListener('click', () => {
    $('search-vendas').value = '';
    searchVendas = '';
    renderDadosVendas();
  });

  // Vendas - Vínculos (filtros e busca)
  $('filtro-vinculos').addEventListener('change', e => {
    filtroVinculos = e.target.value;
    renderVinculos();
  });
  $('search-vinculos').addEventListener('input', e => {
    searchVinculos = e.target.value.trim();
    renderVinculos();
  });
  $('search-vinculos-clear').addEventListener('click', () => {
    $('search-vinculos').value = '';
    searchVinculos = '';
    renderVinculos();
  });

  // Vendas - Vínculos: criar fichas-esqueleto dos pratos pendentes
  const btnCriarFichasPend = $('btn-criar-fichas-pendentes');
  if (btnCriarFichasPend) btnCriarFichasPend.addEventListener('click', tratarCriarFichasPendentes);
  const btnRessinc = $('btn-ressincronizar-vinculos');
  if (btnRessinc) btnRessinc.addEventListener('click', tratarRessincronizarVinculos);

  // Vendas - Vínculos (ações nos cards) - delegação
  $('lista-vinculos').addEventListener('change', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'vinc-selecionar') {
      const produto = target.dataset.produto;
      const fichaId = target.value;
      if (fichaId) vinculoSelecionarFicha(produto, fichaId);
    }
  });
  $('lista-vinculos').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const produto = target.dataset.produto;
    if (target.dataset.action === 'vinc-desvincular') vinculoDesvincular(produto);
    else if (target.dataset.action === 'vinc-editar') vinculoEditar(produto);
    else if (target.dataset.action === 'vinc-ignorar') vinculoIgnorar(produto);
    else if (target.dataset.action === 'vinc-desfazer-ignorar') vinculoDesfazerIgnorar(produto);
  });

  // Vendas - CMV Real
  $('cmv-filtro-periodo').addEventListener('change', e => {
    cmvPeriodoTipo = e.target.value;
    if (cmvPeriodoTipo === 'mes-especifico' && !cmvMesEspecifico) {
      const meses = listarMesesDisponiveis();
      if (meses.length > 0) cmvMesEspecifico = meses[0];
    }
    renderCMVReal();
  });
  $('cmv-filtro-mes').addEventListener('change', e => {
    cmvMesEspecifico = e.target.value;
    renderCMVReal();
  });
  $('cmv-filtro-semana').addEventListener('change', e => {
    cmvSemanaEspecifica = e.target.value;
    renderCMVReal();
  });
  $('cmv-evolucao-semanal').addEventListener('click', e => {
    const tr = e.target.closest('[data-action="cmv-abrir-semana"]');
    if (!tr) return;
    cmvPeriodoTipo = 'semana-especifica';
    cmvSemanaEspecifica = tr.dataset.semana;
    renderCMVReal();
    $('cmv-filtro-periodo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('cli-periodo').addEventListener('change', aplicarPeriodoClientes);
  ['cli-de', 'cli-ate'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => { $('cli-periodo').value = 'custom'; renderClientes(); }); });
  $('cli-agrupar').addEventListener('change', renderClientes);
  const btnImprimirCli = $('btn-imprimir-clientes');
  if (btnImprimirCli) btnImprimirCli.addEventListener('click', imprimirRelatorioClientes);
  $('cmv-ordenar-receita').addEventListener('click', () => {
    cmvOrdenacao = 'receita';
    renderCMVReal();
  });
  $('cmv-ordenar-cmv').addEventListener('click', () => {
    cmvOrdenacao = 'cmv';
    renderCMVReal();
  });

  // Vendas - Análises (Fase 3D)
  $('analises-filtro-periodo').addEventListener('change', e => {
    analisesPeriodoTipo = e.target.value;
    if (analisesPeriodoTipo === 'mes-especifico' && !analisesMesEspecifico) {
      const meses = listarMesesDisponiveis();
      if (meses.length > 0) analisesMesEspecifico = meses[0];
    }
    renderAnalises();
  });
  $('analises-filtro-mes').addEventListener('change', e => {
    analisesMesEspecifico = e.target.value;
    renderAnalises();
  });

  // Vendas - Sugestão de Compras (Fase 3E)
  $('compras-base').addEventListener('change', e => {
    comprasBaseTipo = e.target.value;
    if (comprasBaseTipo === 'mes-especifico' && !comprasBaseMes) {
      const meses = listarMesesDisponiveis();
      if (meses.length > 0) comprasBaseMes = meses[0];
    }
    comprasSelecionados = {};  // reseta seleção quando muda período
    renderCompras();
  });
  $('compras-base-mes').addEventListener('change', e => {
    comprasBaseMes = e.target.value;
    comprasSelecionados = {};
    renderCompras();
  });
  $('compras-horizonte').addEventListener('change', e => {
    comprasHorizonte = parseInt(e.target.value, 10) || 7;
    renderCompras();
  });
  $('compras-margem').addEventListener('change', e => {
    comprasMargem = parseFloat(e.target.value) || 0;
    renderCompras();
  });

  // v17: 🔍 de onde vem o consumo
  $('compras-lista').addEventListener('click', e => {
    const btn = e.target.closest('[data-action="rastrear-insumo"]');
    if (!btn) return;
    const id = btn.dataset.insumo;
    comprasRastreioAberto = comprasRastreioAberto === id ? null : id;
    renderCompras();
  });

  // Lista de compras: checkbox individual
  $('compras-lista').addEventListener('change', e => {
    if (e.target.classList.contains('compra-check')) {
      const insumoId = e.target.dataset.insumo;
      if (e.target.checked) comprasSelecionados[insumoId] = true;
      else delete comprasSelecionados[insumoId];
      atualizarComprasSelecionados();
    }
  });

  // Selecionar/desmarcar todos
  $('compras-selecionar-todos').addEventListener('click', () => {
    if (!comprasResultadoAtual || comprasResultadoAtual.vazio) return;
    for (const s of comprasResultadoAtual.sugestoes) {
      if (s.itemCatalogo) comprasSelecionados[s.insumoId] = true;
    }
    renderCompras();
  });
  $('compras-deselecionar').addEventListener('click', () => {
    comprasSelecionados = {};
    renderCompras();
  });

  // Botão criar lista
  $('btn-criar-lista-compras').addEventListener('click', criarListaDaSugestao);

  $('btn-criar-recolher').addEventListener('click', () => expandirOuRecolherCriar(false));
  $('btn-criar-expandir').addEventListener('click', () => expandirOuRecolherCriar(true));
  $('btn-criar-limpar').addEventListener('click', tratarLimparCriar);
  $('btn-salvar-lista').addEventListener('click', abrirModalSalvar);
  $('btn-add-item').addEventListener('click', adicionarItem);
  ['new-name', 'new-tipo'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') adicionarItem(); });
  });
  $('search-criar').addEventListener('input', e => {
    searchCriar = e.target.value.trim();
    renderListaCriar();
  });
  $('search-criar-clear').addEventListener('click', () => {
    $('search-criar').value = '';
    searchCriar = '';
    renderListaCriar();
  });

  $('media-n').addEventListener('change', async e => {
    mediaN = parseInt(e.target.value, 10) || 5;
    try {
      await setConfigMediaN(mediaN);
      renderTudo();
      showToast(`✓ Média configurada para ${mediaN} compras`, 'success');
    } catch (e) {
      showToast('⚠ Erro: ' + e.message, 'error');
    }
  });

  $('btn-atual-recolher').addEventListener('click', () => expandirOuRecolherAtual(false));
  $('btn-atual-expandir').addEventListener('click', () => expandirOuRecolherAtual(true));
  $('btn-reimprimir').addEventListener('click', tratarReimprimir);
  $('btn-add-item-atual').addEventListener('click', abrirModalAddAtual);
  $('btn-finalizar').addEventListener('click', tratarFinalizarCompra);
  $('btn-cancelar-lista-atual').addEventListener('click', tratarCancelarListaAtual);

  // Limpeza - Painel (Fase 1)
  $('limpeza-categoria').addEventListener('change', e => {
    limpezaCategoriaId = e.target.value || null;
    limpezaSalvarPref(LIMPEZA_LS_CATEGORIA, limpezaCategoriaId || '');
    renderLimpeza();
  });
  $('limpeza-filtro-periodo').addEventListener('change', e => {
    limpezaPeriodoTipo = e.target.value;
    renderLimpeza();
  });
  $('limpeza-filtro-mes').addEventListener('change', e => {
    limpezaMesEspecifico = e.target.value;
    renderLimpeza();
  });
  document.querySelectorAll('[data-limpeza-subtab]').forEach(b => {
    b.addEventListener('click', () => switchSubTabLimpeza(b.dataset.limpezaSubtab));
  });

  // Limpeza - Saídas (Fase 2)
  $('btn-nova-saida').addEventListener('click', abrirModalSaida);
  $('btn-config-limpeza').addEventListener('click', abrirModalLimpezaConfig);
  $('btn-salvar-saida').addEventListener('click', salvarSaida);
  $('saida-item').addEventListener('change', atualizarPreviewSaida);
  $('saida-qtd').addEventListener('input', atualizarPreviewSaida);
  $('modal-saida').addEventListener('click', e => { if (e.target.id === 'modal-saida') fecharModalSaida(); });
  $('modal-limpeza-config').addEventListener('click', e => { if (e.target.id === 'modal-limpeza-config') fecharModalLimpezaConfig(); });

  $('saidas-filtro-mes').addEventListener('change', e => {
    saidasMes = e.target.value;
    renderSaidas();
  });
  $('saidas-filtro-pessoa').addEventListener('change', e => {
    saidasPessoa = e.target.value;
    renderSaidas();
  });
  $('saidas-lista').addEventListener('click', e => {
    const b = e.target.closest('[data-action="del-saida"]');
    if (b) excluirSaida(b.dataset.saidaId);
  });

  $('btn-add-solicitante').addEventListener('click', adicionarSolicitante);
  $('novo-solicitante-nome').addEventListener('keydown', e => {
    if (e.key === 'Enter') adicionarSolicitante();
  });
  $('limpeza-config-solicitantes').addEventListener('click', e => {
    const b = e.target.closest('[data-action="del-solicitante"]');
    if (b) removerSolicitante(b.dataset.solId);
  });
  $('limpeza-config-itens').addEventListener('change', e => {
    const cb = e.target.closest('[data-action="toggle-controle"]');
    if (cb) { toggleControleLimpeza(cb.dataset.itemId, cb.checked); return; }

    const sel = e.target.closest('[data-action="unidade-consumo"]');
    if (sel) { salvarConsumoLimpeza(sel.dataset.itemId, sel.value, null); return; }

    const inp = e.target.closest('[data-action="fator-consumo"]');
    if (inp) { salvarConsumoLimpeza(inp.dataset.itemId, null, inp.value); return; }
  });
  $('limpeza-config-itens').addEventListener('click', e => {
    const b = e.target.closest('[data-action="aplicar-sugestao"]');
    if (b) salvarConsumoLimpeza(b.dataset.itemId, b.dataset.sugUnidade, b.dataset.sugFator);
  });
  $('search-limpeza-catalogo').addEventListener('input', e => {
    searchLimpezaCatalogo = e.target.value.trim();
    renderConfigItensLimpeza();
  });
  $('search-limpeza-catalogo-clear').addEventListener('click', () => {
    $('search-limpeza-catalogo').value = '';
    searchLimpezaCatalogo = '';
    renderConfigItensLimpeza();
  });

  $('limpeza-alvo').addEventListener('change', e => {
    const v = parseFloat(e.target.value);
    if (isNaN(v) || v <= 0) {
      e.target.value = limpezaAlvoPct;
      return;
    }
    limpezaAlvoPct = v;
    limpezaSalvarPref(LIMPEZA_LS_ALVO, v);
    renderLimpeza();
  });
  $('search-atual').addEventListener('input', e => {
    searchAtual = e.target.value.trim();
    renderListaAtual();
  });
  $('search-atual-clear').addEventListener('click', () => {
    $('search-atual').value = '';
    searchAtual = '';
    renderListaAtual();
  });

  // Insumos
  $('btn-novo-insumo').addEventListener('click', () => abrirModalInsumo());
  $('search-insumos').addEventListener('input', e => {
    searchInsumos = e.target.value.trim();
    renderInsumos();
  });
  $('search-insumos-clear').addEventListener('click', () => {
    $('search-insumos').value = '';
    searchInsumos = '';
    renderInsumos();
  });
  $('btn-insumo-salvar').addEventListener('click', salvarInsumo);
  $('btn-insumo-cancelar').addEventListener('click', fecharModalInsumo);
  ['insumo-nome', 'insumo-fc', 'insumo-categoria', 'insumo-fornecedor'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') salvarInsumo(); });
  });

  // Quando muda unidade, atualiza label /kg /L /und ao lado do preço
  $('insumo-unidade').addEventListener('change', atualizarUnidadePrecoLabel);

  // Quando digita preço, atualiza badge ao vivo
  $('insumo-preco').addEventListener('input', () => {
    const valor = parseFloat($('insumo-preco').value);
    if (!isNaN(valor) && valor > 0) {
      // Se editando e o preço não mudou, mantém a badge original
      const original = window._precoInsumoOriginal;
      if (insumoEditandoId && original !== null && Math.abs((original || 0) - valor) < 0.001) {
        const insumoAtual = insumos.find(i => i.id === insumoEditandoId);
        atualizarBadgeOrigem(insumoAtual?.origemPreco || 'manual');
      } else {
        atualizarBadgeOrigem('manual');
        // Auto-preenche data de hoje se estiver vazia (preço mudou ou novo)
        if (!$('insumo-data-cotacao').value) {
          const hoje = new Date();
          const ano = hoje.getFullYear();
          const mes = String(hoje.getMonth() + 1).padStart(2, '0');
          const dia = String(hoje.getDate()).padStart(2, '0');
          $('insumo-data-cotacao').value = `${ano}-${mes}-${dia}`;
        }
      }
    } else {
      atualizarBadgeOrigem(null);
    }
  });
  $('list-insumos').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'editar-insumo') abrirModalInsumo(target.dataset.insumoId);
    else if (target.dataset.action === 'remover-insumo') removerInsumo(target.dataset.insumoId);
  });

  // === FICHAS TÉCNICAS ===
  $('btn-nova-ficha').addEventListener('click', () => abrirModalFicha());
  const btnPreencherPessoas = $('btn-preencher-pessoas');
  if (btnPreencherPessoas) btnPreencherPessoas.addEventListener('click', tratarPreencherPessoasFichas);
  const btnAuditarFichas = $('btn-auditar-fichas');
  if (btnAuditarFichas) btnAuditarFichas.addEventListener('click', abrirRelatorioAuditoriaFichas);
  $('filtro-fichas').addEventListener('change', e => {
    filtroFichas = e.target.value;
    renderFichas();
  });
  $('search-fichas').addEventListener('input', e => {
    searchFichas = e.target.value.trim();
    renderFichas();
  });
  $('search-fichas-clear').addEventListener('click', () => {
    $('search-fichas').value = '';
    searchFichas = '';
    renderFichas();
  });
  $('list-fichas').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'editar-ficha') abrirModalFicha(target.dataset.fichaId);
    else if (target.dataset.action === 'remover-ficha') removerFicha(target.dataset.fichaId);
    else if (target.dataset.action === 'imprimir-ficha') imprimirFichaIndividual(target.dataset.fichaId);
  });

  // Modal de ficha - botões
  $('btn-ficha-salvar').addEventListener('click', salvarFicha);
  $('btn-ficha-cancelar').addEventListener('click', fecharModalFicha);
  $('btn-add-ingrediente').addEventListener('click', adicionarIngrediente);

  // Relatório de fichas (Ideia 2)
  $('btn-imprimir-relatorio').addEventListener('click', imprimirRelatorio);

  // Modal de ficha - inputs principais (atualizam painel ao vivo)
  // Função única: lê todos os campos da UI e atualiza fichaEmEdicao + painel
  function sincronizarCamposFicha() {
    if (!fichaEmEdicao) return;
    fichaEmEdicao.unidadeRendimento = $('ficha-unidade-rendimento').value;

    // Rendimento: lê valor na unidade de exibição e converte pra base
    const dispR = $('ficha-rendimento-display')
      ? $('ficha-rendimento-display').value
      : unidadeDisplayPadrao(fichaEmEdicao.unidadeRendimento);
    fichaEmEdicao.rendimentoUnidadeDisplay = dispR;
    const rDisp = parseFloat($('ficha-rendimento').value);
    fichaEmEdicao.rendimento = (!isNaN(rDisp) && rDisp > 0) ? converterParaBase(rDisp, dispR) : 1;

    // Tamanho da porção (null se unidade for PORCOES ou vazio)
    if (fichaEmEdicao.unidadeRendimento === 'PORCOES') {
      fichaEmEdicao.tamanhoPorcao = null;
    } else {
      const dispT = $('ficha-tamanho-porcao-display')
        ? $('ficha-tamanho-porcao-display').value
        : unidadeDisplayPadrao(fichaEmEdicao.unidadeRendimento);
      fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = dispT;
      const tDisp = parseFloat($('ficha-tamanho-porcao').value);
      fichaEmEdicao.tamanhoPorcao = (!isNaN(tDisp) && tDisp > 0) ? converterParaBase(tDisp, dispT) : null;
    }

    fichaEmEdicao.precoVenda = parseFloat($('ficha-preco-venda').value) || 0;
    const cmvPct = parseFloat($('ficha-cmv-custom').value);
    fichaEmEdicao.cmvAlvoCustom = isNaN(cmvPct) ? null : (cmvPct / 100);

    atualizarVisibilidadeTamanhoPorcao();
    atualizarPainelPrecificacao();
  }

  // Trocar a UNIDADE DE RENDIMENTO (KG/LITRO/UND/PORCOES): mantém o número digitado
  // e reinterpreta na nova unidade base (ex: 2 kg -> 2 L), resetando o display pra base.
  function onTrocarUnidadeRendimento() {
    if (!fichaEmEdicao) return;
    const novaBase = $('ficha-unidade-rendimento').value;
    fichaEmEdicao.unidadeRendimento = novaBase;
    const dispBase = displayInicial(novaBase, null, true); // força unidade base (kg/L/un/porções)
    fichaEmEdicao.rendimentoUnidadeDisplay = dispBase;
    fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = dispBase;
    popularSelectUnidadeDisplay($('ficha-rendimento-display'), novaBase, dispBase);
    if (fichaEmEdicao.rendimento > 0) {
      $('ficha-rendimento').value = converterParaDisplay(fichaEmEdicao.rendimento, dispBase);
    }
    if (fichaEmEdicao.tamanhoPorcao != null && fichaEmEdicao.tamanhoPorcao > 0) {
      $('ficha-tamanho-porcao').value = converterParaDisplay(fichaEmEdicao.tamanhoPorcao, dispBase);
    }
    atualizarVisibilidadeTamanhoPorcao();
    atualizarPainelPrecificacao();
  }

  // Trocar só a EXIBIÇÃO do rendimento (g<->kg): base intacta, reconverte o input.
  function onTrocarDisplayRendimento() {
    if (!fichaEmEdicao) return;
    const novoDisp = $('ficha-rendimento-display').value;
    fichaEmEdicao.rendimentoUnidadeDisplay = novoDisp;
    if (fichaEmEdicao.rendimento > 0) {
      $('ficha-rendimento').value = converterParaDisplay(fichaEmEdicao.rendimento, novoDisp);
    }
    atualizarPainelPrecificacao();
  }

  // Trocar só a EXIBIÇÃO do tamanho da porção (g<->kg): base intacta, reconverte o input.
  function onTrocarDisplayTamanho() {
    if (!fichaEmEdicao) return;
    const novoDisp = $('ficha-tamanho-porcao-display').value;
    fichaEmEdicao.tamanhoPorcaoUnidadeDisplay = novoDisp;
    if (fichaEmEdicao.tamanhoPorcao != null && fichaEmEdicao.tamanhoPorcao > 0) {
      $('ficha-tamanho-porcao').value = converterParaDisplay(fichaEmEdicao.tamanhoPorcao, novoDisp);
    }
    atualizarPainelPrecificacao();
  }

  // Inputs de VALOR (não os selects de unidade): converte display->base ao vivo
  ['ficha-rendimento', 'ficha-tamanho-porcao', 'ficha-preco-venda', 'ficha-cmv-custom'].forEach(id => {
    const el = $(id);
    if (el) {
      el.addEventListener('input', sincronizarCamposFicha);
      el.addEventListener('change', sincronizarCamposFicha);
    }
  });

  // Selects de unidade: handlers dedicados (fora do sincronizador genérico)
  if ($('ficha-unidade-rendimento')) $('ficha-unidade-rendimento').addEventListener('change', onTrocarUnidadeRendimento);
  if ($('ficha-eh-pp')) $('ficha-eh-pp').addEventListener('change', atualizarVisibilidadePessoas);
  if ($('ficha-rendimento-display')) $('ficha-rendimento-display').addEventListener('change', onTrocarDisplayRendimento);
  if ($('ficha-tamanho-porcao-display')) $('ficha-tamanho-porcao-display').addEventListener('change', onTrocarDisplayTamanho);

  // Modal de ficha - container de ingredientes (delegação)
  $('ingredientes-container').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'remover-ing') {
      removerIngrediente(parseInt(target.dataset.idx, 10));
    }
  });

  $('ingredientes-container').addEventListener('change', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const idx = parseInt(target.dataset.idx, 10);
    if (target.dataset.action === 'update-ing-select') {
      atualizarIngredienteSelecionado(idx, target.value);
    } else if (target.dataset.action === 'update-ing-peso') {
      atualizarIngredientePeso(idx, target.value);
    } else if (target.dataset.action === 'update-ing-unidade') {
      atualizarIngredienteUnidadeDisplay(idx, target.value);
    }
  });

  $('ingredientes-container').addEventListener('input', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const idx = parseInt(target.dataset.idx, 10);
    if (target.dataset.action === 'update-ing-peso') {
      atualizarIngredientePeso(idx, target.value);
    }
  });

  // Click outside modal-ficha
  $('modal-ficha').addEventListener('click', e => {
    if (e.target.id === 'modal-ficha') fecharModalFicha();
  });

  // Configurações de precificação
  $('config-metodo-precificacao').addEventListener('change', atualizarVisibilidadeCamposMetodo);
  $('btn-config-salvar').addEventListener('click', salvarConfigPrecificacao);

  // Modal Adicionar à Lista Atual
  $('search-add-atual').addEventListener('input', e => {
    searchAddAtual = e.target.value.trim();
    renderResultadosAddAtual();
  });
  $('search-add-atual-clear').addEventListener('click', () => {
    $('search-add-atual').value = '';
    searchAddAtual = '';
    renderResultadosAddAtual();
    $('search-add-atual').focus();
  });
  $('btn-toggle-novo-item').addEventListener('click', () => {
    const form = $('add-atual-novo-form');
    const visible = form.style.display !== 'none';
    form.style.display = visible ? 'none' : 'block';
    if (!visible) {
      if (searchAddAtual) $('add-atual-nome').value = searchAddAtual;
      setTimeout(() => $('add-atual-nome').focus(), 100);
    }
  });
  $('btn-add-atual-criar').addEventListener('click', criarItemENoAtual);
  ['add-atual-nome', 'add-atual-tipo'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') criarItemENoAtual(); });
  });

  // Gerenciar Categorias
  $('btn-gerenciar-cats').addEventListener('click', abrirModalCategorias);
  $('btn-cat-salvar').addEventListener('click', salvarCategoria);
  $('btn-cat-cancelar').addEventListener('click', resetarFormularioCategoria);
  $('cat-nome').addEventListener('keydown', e => { if (e.key === 'Enter') salvarCategoria(); });
  document.querySelectorAll('#cat-color-palette .color-option').forEach(opt => {
    opt.addEventListener('click', () => {
      catCorSelecionada = opt.dataset.cor;
      atualizarCoresSelecionada();
    });
  });
  $('cats-list').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'editar-cat') editarCategoria(target.dataset.catId);
    else if (target.dataset.action === 'remover-cat') removerCategoria(target.dataset.catId);
  });

  $('btn-novo-fornecedor').addEventListener('click', () => abrirModalFornecedor());
  $('search-fornecedores').addEventListener('input', e => {
    searchFornecedores = e.target.value.trim();
    renderFornecedores();
  });
  $('search-forn-clear').addEventListener('click', () => {
    $('search-fornecedores').value = '';
    searchFornecedores = '';
    renderFornecedores();
  });

  $('btn-novo-membro').addEventListener('click', abrirModalMembro);

  $('btn-salvar-com-pdf').addEventListener('click', () => tratarSalvar(true));
  $('btn-salvar-sem-pdf').addEventListener('click', () => tratarSalvar(false));

  $('btn-edit-salvar').addEventListener('click', salvarEdicaoItem);
  $('btn-edit-cancelar').addEventListener('click', fecharModalEditar);

  $('btn-forn-salvar').addEventListener('click', salvarFornecedor);
  $('btn-forn-cancelar').addEventListener('click', fecharModalFornecedor);

  $('btn-membro-salvar').addEventListener('click', salvarNovoMembro);
  $('btn-membro-cancelar').addEventListener('click', fecharModalMembro);

  $('edit-fornecedor-select').addEventListener('change', e => {
    const inputLivre = $('edit-fornecedor-livre');
    if (e.target.value === '__novo__') {
      inputLivre.style.display = 'block';
      inputLivre.focus();
    } else {
      inputLivre.style.display = 'none';
      inputLivre.value = '';
    }
  });

  // Vínculo de insumo: mostra/esconde campo de fator + auto-detecta
  $('edit-insumo-select').addEventListener('change', aoMudarInsumoSelecionado);
  $('edit-insumo-select').addEventListener('change', atualizarHintTamanho);
  $('edit-tamanho').addEventListener('input', atualizarHintTamanho);

  document.querySelectorAll('[data-close-modal]').forEach(b => {
    b.addEventListener('click', () => {
      $(b.dataset.closeModal).classList.remove('show');
    });
  });
  $('modal-salvar').addEventListener('click', e => { if (e.target.id === 'modal-salvar') fecharModalSalvar(); });
  $('modal-editar').addEventListener('click', e => { if (e.target.id === 'modal-editar') fecharModalEditar(); });
  $('modal-fornecedor').addEventListener('click', e => { if (e.target.id === 'modal-fornecedor') fecharModalFornecedor(); });
  $('modal-membro').addEventListener('click', e => { if (e.target.id === 'modal-membro') fecharModalMembro(); });
  $('modal-historico-detalhes').addEventListener('click', e => { if (e.target.id === 'modal-historico-detalhes') $('modal-historico-detalhes').classList.remove('show'); });
  $('modal-add-atual').addEventListener('click', e => { if (e.target.id === 'modal-add-atual') fecharModalAddAtual(); });
  $('modal-categorias').addEventListener('click', e => { if (e.target.id === 'modal-categorias') fecharModalCategorias(); });
  $('modal-insumo').addEventListener('click', e => { if (e.target.id === 'modal-insumo') fecharModalInsumo(); });

  $('list-criar').addEventListener('change', e => {
    const action = e.target.dataset.action;
    const itemId = e.target.dataset.itemId;
    if (!action || !itemId) return;
    if (action === 'update-qtd-criar') atualizarQtdCriar(itemId, e.target.value);
  });
  $('list-criar').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const itemId = target.dataset.itemId;
    if (action === 'toggle-cat-criar') toggleCatCriar(target.dataset.catId);
    else if (action === 'remover-item') removerItem(itemId);
    else if (action === 'editar-item') abrirModalEditar(itemId);
  });

  $('list-atual').addEventListener('change', e => {
    const action = e.target.dataset.action;
    const itemId = e.target.dataset.itemId;
    if (!action || !itemId) return;
    if (action === 'update-qtd-atual') atualizarQtdAtual(itemId, e.target.value);
    else if (action === 'update-preco-atual') atualizarPrecoAtual(itemId, e.target.value);
    else if (action === 'toggle-comprado') toggleComprado(itemId, e.target.checked);
  });
  $('list-atual').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const itemId = target.dataset.itemId;
    if (action === 'toggle-cat-atual') toggleCatAtual(target.dataset.catId);
    else if (action === 'remover-da-atual') removerDaListaAtual(itemId);
    else if (action === 'editar-item') abrirModalEditar(itemId);
    // v20: painel marca/tamanho
    else if (action === 'rotulo-abrir') { rotuloAbertoItemId = rotuloAbertoItemId === itemId ? null : itemId; renderListaAtual(); }
    else if (action === 'rotulo-fechar') { rotuloAbertoItemId = null; renderListaAtual(); }
    else if (action === 'rotulo-chip') { const inp = $('rotulo-marca'); if (inp) { inp.value = target.dataset.marca; inp.focus(); } }
    else if (action === 'rotulo-salvar') salvarRotuloAtual(itemId, false);
    else if (action === 'rotulo-limpar') salvarRotuloAtual(itemId, true);
  });
  $('list-atual').addEventListener('input', e => {
    if (e.target.id === 'rotulo-tamanho') atualizarEquivalenciaRotulo();
  });

  $('add-atual-resultados').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'add-to-atual') {
      adicionarItemDoCatalogoAtual(target.dataset.itemId);
    }
  });

  $('history-list').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'ver-compra') verCompra(target.dataset.histId);
    else if (target.dataset.action === 'excluir-compra') excluirCompraConfirm(target.dataset.histId);
  });

  $('list-fornecedores').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'editar-forn') abrirModalFornecedor(target.dataset.fornId);
    else if (target.dataset.action === 'remover-forn') removerFornecedor(target.dataset.fornId);
  });

  $('list-equipe').addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    if (target.dataset.action === 'remover-membro') removerMembro(target.dataset.uid);
  });

  ['edit-nome', 'edit-tipo', 'edit-fornecedor-livre', 'edit-ordem'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') salvarEdicaoItem(); });
  });

  ['forn-nome', 'forn-telefone', 'forn-obs'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') salvarFornecedor(); });
  });

  ['membro-nome', 'membro-username', 'membro-pin'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') salvarNovoMembro(); });
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('modal-salvar').classList.contains('show')) { fecharModalSalvar(); return; }
      if ($('modal-editar').classList.contains('show')) { fecharModalEditar(); return; }
      if ($('modal-fornecedor').classList.contains('show')) { fecharModalFornecedor(); return; }
      if ($('modal-membro').classList.contains('show')) { fecharModalMembro(); return; }
      if ($('modal-add-atual').classList.contains('show')) { fecharModalAddAtual(); return; }
      if ($('modal-categorias').classList.contains('show')) { fecharModalCategorias(); return; }
      if ($('modal-insumo').classList.contains('show')) { fecharModalInsumo(); return; }
      if ($('modal-ficha').classList.contains('show')) { fecharModalFicha(); return; }
      if ($('modal-historico-detalhes').classList.contains('show')) { $('modal-historico-detalhes').classList.remove('show'); return; }
    }
  });

  ['login-pin', 'criar-pin', 'membro-pin'].forEach(id => {
    $(id).addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
    });
  });

  $('membro-username').addEventListener('input', e => {
    e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '');
  });
}

// ============================================================================
// INICIALIZAÇÃO
// ============================================================================

function init() {
  limpezaCarregarPrefs();
  setupEventos();
  mostrarSplash();

  observarAuth(estado => {
    if (!estado) {
      userCtx = null;
      setUserContext(null);
      mostrarLogin();
    } else {
      onLogado(estado);
    }
  });
}

init();
