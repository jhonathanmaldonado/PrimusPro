// ===== CLOUD FUNCTIONS — PRIMUS (notificações push) =====
// Dispara uma notificação para os gestores quando uma contagem é salva.
// Lê os tokens de primus_push_tokens e envia via FCM.

const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldPath } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();

const REGIAO = "southamerica-east1"; // mesma região do Firestore

// Telegram — token e chat id guardados como SECRETS (firebase functions:secrets:set),
// nunca no código/GitHub. Só ligados a esta função e lidos em runtime com .value().
const { defineSecret } = require("firebase-functions/params");
const TELEGRAM_TOKEN = defineSecret("TELEGRAM_TOKEN");
const TELEGRAM_CHAT_ID = defineSecret("TELEGRAM_CHAT_ID");
// Senha que o Telegram manda no cabecalho de cada chamada do webhook do Primus
// Avisos (setWebhook ... &secret_token=). Sem ela, a funcao recusa a chamada.
const TELEGRAM_WEBHOOK_SECRET = defineSecret("TELEGRAM_WEBHOOK_SECRET");
// Chave da API do Claude (eventos da cidade + leitura do dia na previsão).
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
// Bot separado só da previsão (Primus Previsão): previsão das 7h, /previsao, /pessoas.
const TELEGRAM_PREVISAO_TOKEN = defineSecret("TELEGRAM_PREVISAO_TOKEN");
// Bot "I.A. da Primus": analista de vendas pra conversar/debater (só o dono).
const TELEGRAM_IA_TOKEN = defineSecret("TELEGRAM_IA_TOKEN");

const TIPO_LABEL = { ini: "INÍCIO", fin: "FINAL", sorv: "SORVETE" };

function formatarDataBR(iso) {
  if (!iso || typeof iso !== "string") return iso || "";
  const partes = iso.split("-"); // YYYY-MM-DD
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}`; // DD/MM
}

// Lê todos os tokens salvos (1 doc por gestor)
async function lerTokens() {
  const snap = await db.collection("primus_push_tokens").get();
  const tokens = [];
  const refs = [];
  snap.forEach((d) => {
    const t = d.data().token;
    if (t && typeof t === "string") {
      tokens.push(t);
      refs.push(d.ref);
    }
  });
  return { tokens, refs };
}

// Envia para vários tokens e remove os que já não valem mais
async function enviarPush(titulo, corpo) {
  const { tokens, refs } = await lerTokens();
  if (!tokens.length) {
    console.log("[push] nenhum token cadastrado — nada a enviar");
    return;
  }

  const resp = await getMessaging().sendEachForMulticast({
    notification: { title: titulo, body: corpo },
    tokens,
  });

  console.log(`[push] enviadas: ${resp.successCount} | falhas: ${resp.failureCount}`);

  // Limpa tokens inválidos/expirados (aparelho desinstalou, token rotacionou, etc.)
  const remover = [];
  resp.responses.forEach((r, i) => {
    if (!r.success) {
      const code = (r.error && r.error.code) || "";
      if (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token" ||
        code === "messaging/invalid-argument"
      ) {
        remover.push(refs[i]);
      }
    }
  });
  for (const ref of remover) {
    await ref.delete().catch(() => {});
  }
  if (remover.length) console.log(`[push] removidos ${remover.length} token(s) inválido(s)`);
}

// ===== IDEMPOTÊNCIA =====
// O Firestore Gen2 entrega eventos com garantia "at-least-once": o MESMO evento
// pode chegar 2+ vezes, disparando notificações repetidas mesmo com 1 token e 1
// função. Guardamos o event.id numa coleção de controle (transação atômica): se
// já foi processado, ignora. Em erro, prefere enviar (não perder aviso).
async function jaProcessado(eventId) {
  if (!eventId) return false;
  const ref = db.collection("primus_push_dedup").doc(String(eventId));
  try {
    const novo = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) return false;            // já existe = entrega repetida
      tx.set(ref, { em: new Date().toISOString() });
      return true;                              // primeira vez
    });
    return !novo;
  } catch (e) {
    console.error("[dedup] erro na transação:", e);
    return false;
  }
}

// ===== VIRADA D-1 VIA TELEGRAM =====
// Quando o INÍCIO de hoje é lançado, compara com o FINAL do dia operacional
// anterior (último 'fin' antes desta data) e manda a lista de itens com diferença.
// Mesma conta da auditoria: início − (final − consumo interno do dia anterior).

// Nome legível a partir do slug (ex: "heineken_600ml" -> "Heineken 600ml").
function nomeLegivel(slug) {
  const upper = new Set(["ks", "pdv", "gv", "kids", "c"]);
  return String(slug)
    .split("_")
    .filter(Boolean)
    .map((w) => (upper.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

// Total por slug — mesma lógica do extrairEstoque do front (usa o total salvo).
function extrairEstoque(contagem) {
  const estoque = {};
  const itens = (contagem && contagem.itens) || {};
  Object.entries(itens).forEach(([chave, v]) => {
    if (!v || typeof v !== "object") return;
    if (chave.endsWith("__fin")) { estoque[chave.replace(/__fin$/, "")] = v.final || 0; return; }
    if (chave.endsWith("__ini")) { estoque[chave.replace(/__ini$/, "")] = v.qtd || 0; return; }
    const total = (typeof v.total === "number" && v.total > 0)
      ? v.total
      : (v.est || v.estoque || 0) + (v.frPrinc || 0) + (v.frAux || 0) + (v.fr || v.freezer || 0);
    estoque[chave] = total;
  });
  return estoque;
}

async function enviarTelegramPara(token, chatId, texto) {
  if (!token || !chatId) { console.error("[telegram] token/chatId ausente (secrets)"); return; }
  // Telegram aceita até 4096 caracteres: mensagem maior é dividida nos parágrafos.
  const partes = [];
  let atual = "";
  for (const bloco of String(texto).split("\n\n")) {
    const add = atual ? atual + "\n\n" + bloco : bloco;
    if (add.length <= 3900) { atual = add; continue; }
    if (atual) partes.push(atual);
    atual = bloco.length <= 3900 ? bloco : bloco.slice(0, 3900);
  }
  if (atual) partes.push(atual);
  for (const parte of partes) {
    try {
      const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ chat_id: chatId, text: parte, parse_mode: "HTML" }),
      });
      if (resp.ok) continue;
      const erro = await resp.text().catch(() => "");
      console.error("[telegram] falha:", resp.status, erro);
      // HTML inválido (ex.: "<" num nome de evento): manda sem formatação pra não perder a mensagem
      const plano = parte.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ chat_id: chatId, text: plano.slice(0, 4000) }),
      });
    } catch (e) {
      console.error("[telegram] erro de rede:", e);
    }
  }
}

// ===== QUEM RECEBE OS AVISOS =====
// Lista do painel (Usuarios -> Telegram): primus_config/telegram.destinatarios,
// [{ nome, id, avisos }]. Recebe quem estiver com avisos = true, cada um no seu
// privado. Sem lista cadastrada (ou erro ao ler) -> so o chat do secret
// TELEGRAM_CHAT_ID (o dono), como era antes.
async function destinatariosAvisos(chatPadrao) {
  try {
    const snap = await db.collection("primus_config").doc("telegram").get();
    const lista = snap.exists && Array.isArray(snap.data().destinatarios) ? snap.data().destinatarios : [];
    if (!lista.length) return chatPadrao ? [String(chatPadrao)] : [];
    return [...new Set(lista
      .filter((d) => d && d.avisos && /^-?\d{5,20}$/.test(String(d.id || "").trim()))
      .map((d) => String(d.id).trim()))];
  } catch (e) {
    console.error("[telegram] erro lendo a lista de destinatarios (usa o padrao):", e);
    return chatPadrao ? [String(chatPadrao)] : [];
  }
}

// Envia um AVISO pra todos da lista com avisos ligados.
// (chatPadrao = secret TELEGRAM_CHAT_ID, usado so se a lista estiver vazia.)
async function enviarTelegram(token, chatPadrao, texto) {
  const ids = await destinatariosAvisos(chatPadrao);
  if (!ids.length) { console.log("[telegram] ninguem com avisos ligados — nada enviado"); return; }
  for (const id of ids) {
    await enviarTelegramPara(token, id, texto);
  }
  console.log(`[telegram] aviso enviado pra ${ids.length} destinatario(s)`);
}


// ===== LACUNA DE CONTAGEM (folga de quem conta) =====
// Dias COM VENDA estritamente entre duas datas. Dia com venda = a casa abriu.
// Se entre o último FINAL contado e o INÍCIO de hoje teve dia aberto sem contagem,
// a virada D-1 não compara: as vendas desses dias apareceriam como "faltou".
// Mesma regra de primus-sistema/js/db.js (diasComVendaEntre).
async function diasComVendaEntre(depoisDe, antesDe) {
  if (!depoisDe || !antesDe || depoisDe >= antesDe) return [];
  const snap = await db.collection("primus_vendas")
    .where(FieldPath.documentId(), ">", depoisDe)
    .where(FieldPath.documentId(), "<", antesDe)
    .select().get();
  const dias = [];
  snap.forEach((d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d.id)) dias.push(d.id); });
  return dias.sort();
}

function textoViradaSemComparacao(titulo, dataAtual, dataFinal, lacuna) {
  const fmt = (iso) => { const p = String(iso).split("-"); return p.length === 3 ? `${p[2]}/${p[1]}` : iso; };
  const dias = lacuna.map(fmt);
  const lista = dias.length === 1 ? dias[0] : `${dias.slice(0, -1).join(", ")} e ${dias[dias.length - 1]}`;
  return `⏭️ <b>${titulo} — ${fmt(dataAtual)}</b>\n` +
    `Sem comparação: ${dias.length === 1 ? "teve venda em" : "teve venda nos dias"} ${lista} sem contagem de final ` +
    `(o último final é de ${fmt(dataFinal)}). A virada volta amanhã.`;
}

async function enviarDiferencasD1(cIni, token, chatId) {
  const dataIni = cIni && cIni.data;
  if (!dataIni) return;

  // Último FIN lançado ANTES da data do início (dia operacional anterior).
  const finSnap = await db.collection("primus_contagens").where("tipo", "==", "fin").get();
  let finAnt = null;
  finSnap.forEach((d) => {
    const c = d.data();
    if (!c.data || c.data >= dataIni) return;
    const maisNovo = !finAnt
      || c.data > finAnt.data
      || (c.data === finAnt.data && ((c.criadoEm && c.criadoEm.toMillis && c.criadoEm.toMillis()) || 0) > ((finAnt.criadoEm && finAnt.criadoEm.toMillis && finAnt.criadoEm.toMillis()) || 0));
    if (maisNovo) finAnt = c;
  });
  if (!finAnt) { console.log("[D-1] sem FIN anterior — nada a comparar"); return; }

  const lacuna = await diasComVendaEntre(finAnt.data, dataIni);
  if (lacuna.length) {
    await enviarTelegram(token, chatId, textoViradaSemComparacao("Virada D-1", dataIni, finAnt.data, lacuna));
    return;
  }

  // Consumo interno do dia do FIN anterior (abatido do final, como na auditoria).
  let consumoAnt = {};
  try {
    const cs = await db.collection("primus_consumo_interno").doc(finAnt.data).get();
    if (cs.exists) consumoAnt = cs.data().itens || {};
  } catch (_) { /* sem consumo, segue */ }

  const iniPorSlug = extrairEstoque(cIni);
  const fimPorSlug = extrairEstoque(finAnt);

  const linhas = [];
  new Set([...Object.keys(iniPorSlug), ...Object.keys(fimPorSlug)]).forEach((slug) => {
    const fimAdj = (fimPorSlug[slug] || 0) - (consumoAnt[slug] || 0);
    const ini = iniPorSlug[slug] || 0;
    const dif = ini - fimAdj;
    // Recontagem feita no INICIO (contagem.js): confirmou o mesmo numero ou corrigiu
    const rc = ((cIni.itens || {})[slug] || {}).recontagem;
    const marca = rc ? (rc.confirmado ? "confirmado" : "corrigido") : "";
    if (dif !== 0) linhas.push({ nome: nomeLegivel(slug), fim: fimAdj, ini, dif, marca });
  });
  linhas.sort((a, b) => a.dif - b.dif); // maior sumiço (mais negativo) primeiro

  const fmt = (iso) => { const p = String(iso).split("-"); return p.length === 3 ? `${p[2]}/${p[1]}` : iso; };
  const dataFmt = fmt(dataIni);
  const finFmt = fmt(finAnt.data);

  let texto;
  if (!linhas.length) {
    texto = `\u2705 <b>Virada D-1 \u2014 ${dataFmt}</b>\nTudo bateu! Nenhuma diferen\u00e7a entre o final de ${finFmt} e o in\u00edcio de hoje.`;
  } else {
    const corpo = linhas.map((l) => {
      const sinal = l.dif > 0 ? `+${l.dif}` : `${l.dif}`;
      const emoji = l.dif < 0 ? "\ud83d\udd34" : "\ud83d\udfe1";
      const marca = l.marca === "confirmado" ? " \u2705" : l.marca === "corrigido" ? " \ud83d\udd01" : "";
      return `${emoji} <b>${l.nome}</b>: ${sinal}${marca}  <i>(fim ${l.fim} \u2192 in\u00ed ${l.ini})</i>`;
    }).join("\n");
    const temMarca = linhas.some((l) => l.marca);
    const legendaRc = temMarca
      ? "\n\u2705 in\u00edcio conferido 2x (o erro tende a ser o FINAL de ontem) \u00b7 \ud83d\udd01 corrigido na recontagem"
      : "";
    texto = `\ud83d\udcca <b>Virada D-1 \u2014 ${dataFmt}</b>\nFinal de ${finFmt} \u00d7 in\u00edcio de hoje.\n\n${corpo}\n\n\ud83d\udd34 faltou \u00b7 \ud83d\udfe1 sobrou${legendaRc}`;
  }

  await enviarTelegram(token, chatId, texto);
}

// Campos de sorvete por slug (ini e fin separados, da folha 'sorv').
function extrairCamposSorvetes(contagem) {
  const out = {};
  const itens = (contagem && contagem.itens) || {};
  Object.entries(itens).forEach(([chave, v]) => {
    if (!v || typeof v !== "object") return;
    if (chave.endsWith("__ini")) {
      const slug = chave.replace(/__ini$/, "");
      (out[slug] = out[slug] || {}).ini = v.qtd || 0;
    } else if (chave.endsWith("__fin")) {
      const slug = chave.replace(/__fin$/, "");
      out[slug] = out[slug] || {};
      out[slug].fin = v.final || 0;
      out[slug].abast = v.abast || 0;
    }
  });
  return out;
}

// Folha de sorvete em 2 tempos: INÍCIO de manhã, FINAL à noite (mesmo doc 'sorv').
// Completa = tem o FINAL (finalEm, ou chaves __fin nas folhas antigas de uma vez só).
function sorvTemFinal(c) {
  if (!c) return false;
  if (c.finalEm) return true;
  return Object.keys(c.itens || {}).some((k) => k.endsWith("__fin"));
}

// Assinatura do INÍCIO da folha (pra saber se o início mudou numa gravação)
function assinaturaInicioSorv(c) {
  const campos = extrairCamposSorvetes(c);
  return JSON.stringify(Object.keys(campos).sort().map((s) => [s, campos[s].ini || 0]));
}

// Virada D-1 dos SORVETES/EMBALAGENS: dispara ao lançar a folha 'sorv'.
// Compara o início desta folha com o FINAL da folha de sorvete anterior.
// (Sem desconto de consumo — igual à auditoria de virada dos sorvetes.)
async function enviarDiferencasD1Sorvetes(cSorv, token, chatId) {
  const dataAtual = cSorv && cSorv.data;
  if (!dataAtual) return;

  const snap = await db.collection("primus_contagens").where("tipo", "==", "sorv").get();
  let sorvAnt = null;
  snap.forEach((d) => {
    const c = d.data();
    if (!c.data || c.data >= dataAtual) return;
    const maisNovo = !sorvAnt
      || c.data > sorvAnt.data
      || (c.data === sorvAnt.data && ((c.criadoEm && c.criadoEm.toMillis && c.criadoEm.toMillis()) || 0) > ((sorvAnt.criadoEm && sorvAnt.criadoEm.toMillis && sorvAnt.criadoEm.toMillis()) || 0));
    if (maisNovo) sorvAnt = c;
  });
  if (!sorvAnt) { console.log("[D-1 sorv] sem folha anterior \u2014 nada a comparar"); return; }

  const lacuna = await diasComVendaEntre(sorvAnt.data, dataAtual);
  if (lacuna.length) {
    await enviarTelegram(token, chatId, textoViradaSemComparacao("Virada D-1 Sorvetes/Embalagens", dataAtual, sorvAnt.data, lacuna));
    return;
  }

  const atu = extrairCamposSorvetes(cSorv);
  const ant = extrairCamposSorvetes(sorvAnt);

  const linhas = [];
  new Set([...Object.keys(atu), ...Object.keys(ant)]).forEach((slug) => {
    const fimAnterior = (ant[slug] && ant[slug].fin) || 0;
    const iniAtual = (atu[slug] && atu[slug].ini) || 0;
    const dif = iniAtual - fimAnterior;
    if (dif !== 0) linhas.push({ nome: nomeLegivel(slug), fim: fimAnterior, ini: iniAtual, dif });
  });
  linhas.sort((a, b) => a.dif - b.dif);

  const fmt = (iso) => { const p = String(iso).split("-"); return p.length === 3 ? `${p[2]}/${p[1]}` : iso; };
  const dataFmt = fmt(dataAtual);
  const finFmt = fmt(sorvAnt.data);

  let texto;
  if (!linhas.length) {
    texto = `\u2705 <b>Virada D-1 Sorvetes/Embalagens \u2014 ${dataFmt}</b>\nTudo bateu! Nenhuma diferen\u00e7a entre o final de ${finFmt} e o in\u00edcio de hoje.`;
  } else {
    const corpo = linhas.map((l) => {
      const sinal = l.dif > 0 ? `+${l.dif}` : `${l.dif}`;
      const emoji = l.dif < 0 ? "\ud83d\udd34" : "\ud83d\udfe1";
      return `${emoji} <b>${l.nome}</b>: ${sinal}  <i>(fim ${l.fim} \u2192 in\u00ed ${l.ini})</i>`;
    }).join("\n");
    texto = `\ud83c\udf68 <b>Virada D-1 Sorvetes/Embalagens \u2014 ${dataFmt}</b>\nFinal de ${finFmt} \u00d7 in\u00edcio de hoje.\n\n${corpo}\n\n\ud83d\udd34 faltou \u00b7 \ud83d\udfe1 sobrou`;
  }
  await enviarTelegram(token, chatId, texto);
}

// ===== DIFERENÇA DO DIA (auditoria operacional) VIA TELEGRAM =====
// Quando o dia fica COMPLETO, manda a diferença de cada item:
//   BEBIDAS:   INÍCIO + recebido − vendido − consumo interno  × FINAL contado
//   SORVETES/EMBALAGENS: folha 'sorv' (início + abast − vendido − consumo × final)
// É a MESMA conta de calcularAuditoriaOperacional / calcularAuditoriaSorvetes
// (primus-sistema/js/auditoria.js) — se mudar lá, mudar aqui também.
//
// "Completo" = bebidas: ini + fin + vendas do dia · sorvetes: sorv + vendas do dia.
// Proteção contra venda PARCIAL (/vendas hoje no meio do expediente): a seção só
// sai se as vendas foram gravadas DEPOIS da contagem final correspondente.
// Não repete: guarda um hash da última mensagem enviada por dia; se o conteúdo
// não mudou (ex.: /vendas rodado de novo com os mesmos dados), não reenvia.

// --- Catálogo base: CÓPIA de primus-sistema/js/produtos.js (BEBIDAS e SORVETES).
// Produto novo criado pelo painel NÃO precisa vir pra cá (vem dos overrides).
// Só atualizar esta lista se alguém editar o produtos.js no código.
// unidCompra/porCaixa: cópia de produtos.js (arredonda a previsão de compra pra caixa cheia)
const CATALOGO_BEBIDAS = [
  { nome: "Louvada Primus", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Heineken 600ml", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Original", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Heineken Zero Long Neck", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Louvada German", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Louvada Hop Zero", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Stella SG Longneck", grupo: "🍺 Cervejas", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Coca Cola KS", grupo: "🔷 Refrigerantes KS", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Coca Cola KS Zero", grupo: "🔷 Refrigerantes KS", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Fanta Laranja KS", grupo: "🔷 Refrigerantes KS", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Sprite KS", grupo: "🔷 Refrigerantes KS", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Kuat KS", grupo: "🔷 Refrigerantes KS", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Coca Cola Lata", grupo: "🥤 Refrigerantes", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Coca Cola Zero Lata", grupo: "🥤 Refrigerantes", unidCompra: "fardo", porCaixa: 6 },
  { nome: "Fanta Laranja Lata", grupo: "🥤 Refrigerantes", unidCompra: "fardo", porCaixa: 6 },
  { nome: "Água Tônica", grupo: "💧 Especiais", unidCompra: "fardo", porCaixa: 12 },
  { nome: "Schweppes Citrus", grupo: "💧 Especiais", unidCompra: "fardo", porCaixa: 6 },
  { nome: "Sprite Lemon Fresch", grupo: "💧 Especiais", unidCompra: "fardo", porCaixa: 6 },
  { nome: "Água Prata Com Gás", grupo: "💧 Águas", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Água Prata Sem Gás", grupo: "💧 Águas", unidCompra: "caixa", porCaixa: 24 },
  { nome: "Água Premium Com Gás", grupo: "💧 Águas", unidCompra: "fardo", porCaixa: 12 },
  { nome: "Água Premium Sem Gás", grupo: "💧 Águas", unidCompra: "fardo", porCaixa: 12 },
  { nome: "Kombucha Guaraná", grupo: "🌿 Kombuchas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Kombucha Morango", grupo: "🌿 Kombuchas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Kombucha de Limão", grupo: "🌿 Kombuchas", unidCompra: "caixa", porCaixa: 12 },
  { nome: "Cappuccino", grupo: "☕ Cafés" },
  { nome: "Café Ameno", grupo: "☕ Cafés" },
  { nome: "Café Forza", grupo: "☕ Cafés" },
  { nome: "Café Gourmet", grupo: "☕ Cafés" },
  { nome: "Suco Acerola 500ml", grupo: "🧃 Sucos 500ml" },
  { nome: "Suco Abacaxi Hort. 500ml", grupo: "🧃 Sucos 500ml" },
  { nome: "Suco Maracujá 500ml", grupo: "🧃 Sucos 500ml" },
  { nome: "Suco Morango 500ml", grupo: "🧃 Sucos 500ml" },
];
const CATALOGO_SORVETES = [
  { nome: "Sorbet Moranja", grupo: "🍨 Sorbets" },
  { nome: "Sorbet Manga+Maracujá", grupo: "🍨 Sorbets" },
  { nome: "Sorbet Frutas Vermelhas", grupo: "🍨 Sorbets" },
  { nome: "Gelato Doce de Leite", grupo: "🍦 Gelatos" },
  { nome: "Gelato Chocolatudo", grupo: "🍦 Gelatos" },
  { nome: "Gelato Iogurte+Frutas Amarelas", grupo: "🍦 Gelatos" },
  { nome: "Gelato Cacau com Laranja 0%", grupo: "🍦 Gelatos" },
  { nome: "Gelato Ninho Trufado", grupo: "🍦 Gelatos" },
  { nome: "Gelato Paçoca Proteica", grupo: "🍦 Gelatos" },
  { nome: "Chocolate Proteico", grupo: "🍦 Gelatos" },
  { nome: "Gelato Cookie e Crean Proteico", grupo: "🍦 Gelatos" },
  { nome: "Embalagem P", grupo: "📦 Embalagens" },
  { nome: "Embalagem M", grupo: "📦 Embalagens" },
  { nome: "Embalagem G", grupo: "📦 Embalagens" },
  { nome: "Kit Festa", grupo: "📦 Embalagens" },
  { nome: "Espátula Descartável", grupo: "📦 Embalagens" },
];

// Idêntico ao slugify de produtos.js (é o que casa nome do PDV com a contagem).
function slugify(s) {
  return String(s || "").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Mesmo merge do produtos-store.js (base + editados + novos; tira ocultos).
function aplicarOverridesCatalogo(listaBase, ov, tipo) {
  const editados = ov.editados || {};
  const ocultos = new Set(ov.ocultos || []);
  const novos = (ov.novos || []).filter((n) => (n._tipo || "bebidas") === tipo);
  const efetiva = listaBase.map((p) => {
    const slug = slugify(p.nome);
    const merged = editados[slug] ? { ...p, ...editados[slug] } : { ...p };
    merged._slug = slug;
    merged._oculto = ocultos.has(slug);
    return merged;
  });
  novos.forEach((n) => {
    const slug = slugify(n.nome);
    efetiva.push({ ...n, _slug: slug, _oculto: ocultos.has(slug) });
  });
  return efetiva.filter((p) => !p._oculto);
}

async function lerCatalogoEfetivo() {
  let ov = {};
  try {
    const s = await db.collection("primus_produtos").doc("overrides").get();
    if (s.exists) ov = s.data() || {};
  } catch (e) {
    console.error("[diferenca] erro lendo overrides (usa só o catálogo base):", e);
  }
  return {
    bebidas: aplicarOverridesCatalogo(CATALOGO_BEBIDAS, ov, "bebidas"),
    sorvetes: aplicarOverridesCatalogo(CATALOGO_SORVETES, ov, "sorvetes"),
  };
}

// Vínculos de venda — cópia de somarVinculosDeVenda (auditoria.js).
function somarVinculosDeVenda(catalogo, vendidoPorSlug) {
  const extras = {};
  (catalogo || []).forEach((item) => {
    const vincs = item && item.vinculos;
    if (!Array.isArray(vincs) || !vincs.length) return;
    const slugItem = slugify(item.nome);
    let soma = 0;
    vincs.forEach((v) => {
      if (!v || !v.nome) return;
      const slugV = slugify(v.nome);
      if (slugV === slugItem) return;
      const f = Number(v.fator);
      const fator = (isFinite(f) && f > 0) ? f : 1;
      soma += (vendidoPorSlug[slugV] || 0) * fator;
    });
    if (soma > 0) extras[slugItem] = Math.round(soma);
  });
  Object.entries(extras).forEach(([slug, qtd]) => {
    vendidoPorSlug[slug] = (vendidoPorSlug[slug] || 0) + qtd;
  });
  return extras;
}

function vendidoPorSlugDe(vendasDia) {
  const out = {};
  ((vendasDia && vendasDia.produtos) || []).forEach((p) => {
    const s = slugify(p.nome);
    out[s] = (out[s] || 0) + (p.qtd || 0);
  });
  return out;
}

// Estoque por slug — cópia EXATA do extrairEstoque da auditoria.js (a tela).
// (O extrairEstoque lá de cima é o da virada D-1; não misturar.)
function extrairEstoqueAuditoria(contagem) {
  const estoque = {};
  Object.entries((contagem && contagem.itens) || {}).forEach(([chave, v]) => {
    if (typeof v !== "object" || v === null) return;
    if (chave.endsWith("__fin")) { estoque[chave.replace(/__fin$/, "")] = v.final || 0; return; }
    const total = (typeof v.total === "number" && v.total > 0)
      ? v.total
      : (v.fr || v.freezer || 0) + (v.est || v.estoque || 0);
    estoque[chave] = total;
  });
  return estoque;
}

// Status igual à auditoria: ≥5 crítico, ≥2 atenção, ≥1 leve.
function statusPorDif(dif) {
  const a = Math.abs(dif);
  return a >= 5 ? "critico" : a >= 2 ? "atencao" : a >= 1 ? "leve" : "ok";
}

// MOTOR — bebidas (calcularAuditoriaOperacional)
function calcularDiferencaBebidas(cIni, cFin, vendasDia, recebimentos, consumoDia, bebidas) {
  const estIni = extrairEstoqueAuditoria(cIni);
  const estFin = extrairEstoqueAuditoria(cFin);

  const recebido = {};
  recebimentos.forEach((r) => (r.itens || []).forEach((i) => {
    recebido[i.slug] = (recebido[i.slug] || 0) + (i.qtd || 0);
  }));
  Object.entries(cFin.itens || {}).forEach(([chave, v]) => {
    if (typeof v !== "object" || v === null || chave.includes("__")) return;
    if ((v.rec || 0) > 0) recebido[chave] = (recebido[chave] || 0) + v.rec;
  });

  const vendido = vendidoPorSlugDe(vendasDia);
  somarVinculosDeVenda(bebidas, vendido);

  return bebidas.map((b) => {
    const slug = slugify(b.nome);
    const ini = estIni[slug] || 0;
    const fin = estFin[slug] || 0;
    const rec = recebido[slug] || 0;
    const ven = vendido[slug] || 0;
    const con = consumoDia[slug] || 0;
    const esperado = ini + rec - ven - con;
    const diferenca = fin - esperado;
    const semDados = ini === 0 && fin === 0 && rec === 0 && ven === 0;
    return { nome: b.nome, grupo: b.grupo || "", esperado, real: fin, diferenca,
      status: semDados ? "semdados" : statusPorDif(diferenca) };
  });
}

// MOTOR — sorvetes/embalagens (calcularAuditoriaSorvetes)
function calcularDiferencaSorvetes(cSorv, vendasDia, consumoDia, sorvetes) {
  const campos = extrairCamposSorvetes(cSorv);
  const vendido = vendidoPorSlugDe(vendasDia);
  somarVinculosDeVenda(sorvetes, vendido);

  return sorvetes.map((s) => {
    const slug = slugify(s.nome);
    const c = campos[slug] || {};
    const ini = c.ini || 0;
    const abast = c.abast || 0;
    const fin = c.fin || 0;
    const ven = vendido[slug] || 0;
    const con = consumoDia[slug] || 0;
    const esperado = ini + abast - ven - con;
    const diferenca = fin - esperado;
    const semDados = ini === 0 && fin === 0 && abast === 0 && ven === 0 && con === 0;
    return { nome: s.nome, grupo: s.grupo || "", esperado, real: fin, diferenca,
      status: semDados ? "semdados" : statusPorDif(diferenca) };
  });
}

// ---------- montagem da mensagem ----------
function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function fmtNum(n) {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r).replace(".", ",");
}

function blocoSecao(titulo, linhas) {
  const dif = linhas.filter((r) => r.status !== "semdados" && Math.round(r.diferenca * 100) !== 0);
  if (!dif.length) return `${titulo}\n\u2705 Tudo bateu!`;
  dif.sort((a, b) => a.diferenca - b.diferenca); // maior falta primeiro
  const corpo = dif.map((r) => {
    const sinal = r.diferenca > 0 ? `+${fmtNum(r.diferenca)}` : fmtNum(r.diferenca);
    const emoji = r.diferenca < 0 ? "\ud83d\udd34" : "\ud83d\udfe1";
    const alerta = r.status === "critico" ? " \u26a0\ufe0f" : "";
    return `${emoji} <b>${escHtml(r.nome)}</b>: ${sinal}${alerta}  <i>(esperado ${fmtNum(r.esperado)} \u2192 contado ${fmtNum(r.real)})</i>`;
  }).join("\n");
  return `${titulo}\n${corpo}`;
}

const msDe = (ts) => (ts && ts.toMillis ? ts.toMillis() : 0);
const momentoContagem = (c) => Math.max(msDe(c && c.criadoEm), msDe(c && c.editadoEm), msDe(c && c.finalEm));

// Monta o texto da diferença do dia (ou null se nada estiver completo).
// sobDemanda = pedido pelo botao 📋 Diferenca do Primus Avisos: sempre devolve um texto
// (explica o que falta em vez de ficar em silencio) e nao trava venda "parcial"
// (so avisa). O automatico (sobDemanda=false) continua conservador.
async function montarDiferencaDia(dia, sobDemanda = false) {
  const p0 = dia.split("-");
  const dataFmt0 = p0.length === 3 ? `${p0[2]}/${p0[1]}` : dia;
  const vSnap = await db.collection("primus_vendas").doc(dia).get();
  if (!vSnap.exists) {
    console.log(`[diferenca ${dia}] sem vendas — aguardando`);
    return sobDemanda
      ? `\ud83d\udccb <b>Diferen\u00e7a do dia \u2014 ${dataFmt0}</b>\n\n\u23f3 As vendas desse dia ainda n\u00e3o foram lan\u00e7adas. Lance com \ud83d\udcca Vendas primeiro.`
      : null;
  }
  const vendasDia = vSnap.data() || {};
  const vendasMs = msDe(vendasDia.atualizadoEm); // 0 = sem horário → não bloqueia

  // Contagem mais recente de cada tipo no dia (igual à auditoria).
  const cSnap = await db.collection("primus_contagens").where("data", "==", dia).get();
  const ultima = {};
  cSnap.forEach((d) => {
    const c = d.data();
    if (!c || !c.tipo) return;
    if (!ultima[c.tipo] || msDe(c.criadoEm) > msDe(ultima[c.tipo].criadoEm)) ultima[c.tipo] = c;
  });
  const cIni = ultima.ini, cFin = ultima.fin, cSorv = ultima.sorv;

  // Venda gravada ANTES da contagem = parcial. Excecao: contagem de CORRECAO
  // (ajuste na auditoria) — ela nasce com horario novo, mas as vendas nao ficaram
  // velhas por isso. Sob demanda nao trava: calcula e avisa no topo.
  const atrasadaReal = (c) => !!c && c.origem !== "correcao" && vendasMs > 0 && vendasMs < momentoContagem(c);
  const vendaAtrasada = (c) => !sobDemanda && atrasadaReal(c);
  const avisoParcial = "vendas gravadas antes da contagem final (parcial) \u2014 mande /vendas de novo";

  const temBebidas = !!(cIni && cFin) && !vendaAtrasada(cFin);
  const temSorvetes = sorvTemFinal(cSorv) && !vendaAtrasada(cSorv);
  if (!temBebidas && !temSorvetes && !sobDemanda) {
    console.log(`[diferenca ${dia}] dia ainda incompleto (ini:${!!cIni} fin:${!!cFin} sorv:${!!cSorv} vendas-parcial:${cFin ? vendaAtrasada(cFin) : "-"})`);
    return null;
  }

  const catalogo = await lerCatalogoEfetivo();
  let consumoDia = {};
  try {
    const cs = await db.collection("primus_consumo_interno").doc(dia).get();
    if (cs.exists) consumoDia = cs.data().itens || {};
  } catch (_) { /* sem consumo, segue */ }

  const partes = [];

  if (temBebidas) {
    const recebimentos = [];
    const rSnap = await db.collection("primus_compras").where("tipo", "==", "recebimento").get();
    rSnap.forEach((d) => { const r = d.data(); if (r.data === dia) recebimentos.push(r); });
    const linhas = calcularDiferencaBebidas(cIni, cFin, vendasDia, recebimentos, consumoDia, catalogo.bebidas);
    partes.push(blocoSecao("\ud83c\udf7a <b>Bebidas</b>", linhas));
  } else if (cIni && cFin) {
    partes.push(`\ud83c\udf7a <b>Bebidas</b>\n\u23f3 ${avisoParcial}`);
  } else {
    const falta = [!cIni && "IN\u00cdCIO", !cFin && "FINAL"].filter(Boolean).join(" e ");
    partes.push(`\ud83c\udf7a <b>Bebidas</b>\n\u23f3 aguardando contagem de ${falta}`);
  }

  if (temSorvetes) {
    const linhas = calcularDiferencaSorvetes(cSorv, vendasDia, consumoDia, catalogo.sorvetes);
    const ehEmb = (r) => /embalage/i.test(r.grupo);
    partes.push(blocoSecao("\ud83c\udf68 <b>Sorvetes</b>", linhas.filter((r) => !ehEmb(r))));
    partes.push(blocoSecao("\ud83d\udce6 <b>Embalagens</b>", linhas.filter(ehEmb)));
  } else if (cSorv && !sorvTemFinal(cSorv)) {
    partes.push("\ud83c\udf68 <b>Sorvetes e embalagens</b>\n\u23f3 aguardando o FINAL de sorvete");
  } else if (cSorv) {
    partes.push(`\ud83c\udf68 <b>Sorvetes e embalagens</b>\n\u23f3 ${avisoParcial}`);
  } else {
    partes.push("\ud83c\udf68 <b>Sorvetes e embalagens</b>\n\u23f3 aguardando a folha de sorvete");
  }

  // Domingo: previsão de compra de bebidas pra próxima semana (estoque = final de hoje)
  if (temBebidas && ehDomingo(dia)) {
    try {
      partes.push(await montarPrevisaoCompra(dia, cFin, catalogo.bebidas));
    } catch (e) {
      console.error(`[compra ${dia}] erro na previsão:`, e);
    }
  }

  const p = dia.split("-");
  const dataFmt = p.length === 3 ? `${p[2]}/${p[1]}` : dia;
  const alertaParcial = sobDemanda && (atrasadaReal(cFin) || atrasadaReal(cSorv))
    ? `\u26a0\ufe0f <i>vendas lan\u00e7adas antes da contagem final \u2014 podem estar parciais</i>\n` : "";
  return `\ud83d\udccb <b>Diferen\u00e7a do dia \u2014 ${dataFmt}</b>\n` + alertaParcial +
    `<i>in\u00edcio + entradas \u2212 vendas \u2212 consumo \u00d7 final contado</i>\n\n` +
    partes.join("\n\n") +
    `\n\n\ud83d\udd34 faltou \u00b7 \ud83d\udfe1 sobrou \u00b7 \u26a0\ufe0f cr\u00edtico (5+)`;
}

// ===== PREVISÃO DE COMPRA DE BEBIDAS (domingo, junto com a diferença do dia) =====
// MESMA regra da Lista de Compras (primus-sistema/js/compras.js) — mudar nos dois:
//   estoque  = FINAL contado de domingo
//   consumo  = vendido no PDV nos últimos 14 dias ÷ dias com venda (média por dia aberto)
//   compra   = consumo × cobertura − estoque, arredondada pra caixa/fardo cheio
//   cobertura = dias abertos na próxima semana (seg–dom) + 20%
//              (normal qua–dom = 5 → 6; semana aberta todo dia = 7 → 8,4)
// Agrupado pelos fornecedores cadastrados na Lista de Compras.
const JANELA_COMPRA_DIAS = 14;
const FOLGA_COMPRA = 1.2;
function diasAbertosProximaSemana(dia) {
  let n = 0;
  for (let i = 1; i <= 7; i++) if (casaAbre(isoMenosDias(dia, -i))) n++;
  return n;
}

function slugsSemelhantes(a, b) {   // cópia de compras.js
  if (a === b) return true;
  const norm = (x) => x.replace(/[_\d]+/g, "").replace(/s$/, "");
  return norm(a) === norm(b);
}

function totalBebidaContagem(v) {
  if (!v || typeof v !== "object") return 0;
  if (typeof v.total === "number" && v.total > 0) return v.total;
  return (v.est || 0) + (v.frPrinc || 0) + (v.frAux || 0) + (v.fr || 0);
}

function isoMenosDias(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - n));
  return dt.toISOString().slice(0, 10);
}

function calcularPrevisaoCompra(cFin, vendasJanela, bebidas, fornecedores, cobertura) {
  const consumo = {};
  const dias = new Set();
  vendasJanela.forEach((v) => {
    dias.add(v.id);
    (v.produtos || []).forEach((p) => {
      const sp = slugify(p.nome);
      consumo[sp] = (consumo[sp] || 0) + (Number(p.qtd) || 0);
    });
  });
  const qtdDias = Math.max(dias.size, 1);

  const fornDe = {};
  (fornecedores || []).forEach((f) => (f.produtos || []).forEach((sl) => { fornDe[sl] = f.nome; }));

  const itens = [];
  bebidas.forEach((b) => {
    const slug = slugify(b.nome);
    const estoque = totalBebidaContagem(((cFin && cFin.itens) || {})[slug]);
    let vendido = consumo[slug] || 0;
    if (!vendido) {
      vendido = Object.keys(consumo).filter((s) => slugsSemelhantes(s, slug))
        .reduce((t, s) => t + consumo[s], 0);
    }
    const bruto = Math.max(0, Math.ceil((vendido / qtdDias) * cobertura - estoque));
    if (!bruto) return;
    const por = Number(b.porCaixa) || 0;
    const porCaixa = b.unidCompra && por > 1;
    const qtd = porCaixa ? Math.ceil(bruto / por) * por : bruto;
    itens.push({
      nome: b.nome, estoque, qtd, fornecedor: fornDe[slug] || null,
      caixas: porCaixa ? qtd / por : null, unid: b.unidCompra === "fardo" ? "fardo" : "cx",
    });
  });
  return itens;
}

function textoPrevisaoCompra(itens, diasAbertos) {
  const titulo = "🛒 <b>Previsão de compra — bebidas</b>\n" +
    `<i>próxima semana (${diasAbertos} dias abertos) + 20% · estoque = final de hoje</i>`;
  if (!itens.length) return `${titulo}\n\n✅ Nenhuma bebida precisa de compra pra semana.`;
  const grupos = {};
  itens.forEach((i) => { const k = i.fornecedor || "Sem fornecedor"; (grupos[k] = grupos[k] || []).push(i); });
  const nomes = Object.keys(grupos).sort((a, b) =>
    a === "Sem fornecedor" ? 1 : b === "Sem fornecedor" ? -1 : a.localeCompare(b, "pt-BR"));
  const blocos = nomes.map((n) => {
    const linhas = grupos[n].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((i) => {
      const plural = i.unid === "fardo" ? (i.caixas === 1 ? "fardo" : "fardos") : "cx";
      const qtd = i.caixas ? `${i.caixas} ${plural} (${i.qtd} un)` : `${i.qtd} un`;
      return `• ${i.nome}: <b>${qtd}</b> — tem ${i.estoque}`;
    });
    return `<b>${n}</b>\n${linhas.join("\n")}`;
  });
  return `${titulo}\n\n${blocos.join("\n\n")}`;
}

async function montarPrevisaoCompra(dia, cFin, bebidas) {
  const desde = isoMenosDias(dia, JANELA_COMPRA_DIAS - 1);
  const vSnap = await db.collection("primus_vendas")
    .where(FieldPath.documentId(), ">=", desde)
    .where(FieldPath.documentId(), "<=", dia)
    .select("produtos").get();
  const vendas = [];
  vSnap.forEach((d) => vendas.push({ id: d.id, produtos: (d.data() || {}).produtos || [] }));
  let fornecedores = [];
  try {
    const f = await db.collection("primus_compras").doc("fornecedores").get();
    if (f.exists) fornecedores = f.data().lista || [];
  } catch (e) { console.error("[compra] erro lendo fornecedores:", e); }
  const diasAbertos = diasAbertosProximaSemana(dia);
  return textoPrevisaoCompra(calcularPrevisaoCompra(cFin, vendas, bebidas, fornecedores, diasAbertos * FOLGA_COMPRA), diasAbertos);
}

// Domingo = último dia da semana
function ehDomingo(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

async function verificarDiferencaDia(dia) {
  if (!dia || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
  const texto = await montarDiferencaDia(dia);
  if (!texto) return;

  // Não reenvia a mesma mensagem (mesmo conteúdo) pro mesmo dia.
  const hash = require("crypto").createHash("sha1").update(texto).digest("hex");
  const ref = db.collection("primus_push_dedup").doc(`diferenca_${dia}`);
  const ant = await ref.get();
  if (ant.exists && ant.data().hash === hash) {
    console.log(`[diferenca ${dia}] conteúdo igual ao último envio — não reenvia`);
    return;
  }
  await enviarTelegram(TELEGRAM_TOKEN.value(), TELEGRAM_CHAT_ID.value(), texto);
  await ref.set({ hash, em: new Date().toISOString() });
}

// Nunca deixa erro da diferença derrubar o resto do gatilho.
async function verificarDiferencaDiaSeguro(dia) {
  try {
    await verificarDiferencaDia(dia);
  } catch (e) {
    console.error(`[diferenca ${dia}] erro:`, e);
  }
}

// ===== GATILHO: contagem criada OU atualizada =====
// onDocumentWritten pega create E update — pra notificar também quando a contagem
// é substituída/editada (que virou update depois de liberarmos update nas regras).
// Delete é ignorado; correção do gestor (origem='correcao') continua sem notificar.
exports.notificarContagem = onDocumentWritten(
  { document: "primus_contagens/{id}", region: REGIAO, secrets: [TELEGRAM_TOKEN, TELEGRAM_CHAT_ID] },
  async (event) => {
    const after = event.data && event.data.after;
    if (!after || !after.exists) return; // delete (ou sem doc) → ignora

    const c = after.data() || {};

    // Ignora entregas repetidas do mesmo evento (at-least-once do Gen2).
    if (await jaProcessado(event.id)) {
      console.log("[notificarContagem] evento repetido, ignorando:", event.id);
      return;
    }

    // Correções/edições do gestor NÃO notificam push/D-1 (não são contagens novas),
    // mas a DIFERENÇA DO DIA é recalculada (se mudou, chega a versão corrigida).
    if (c.origem === "correcao") {
      console.log("[notificarContagem] doc é correção — só recalcula diferença do dia");
      await verificarDiferencaDiaSeguro(c.data);
      return;
    }

    // Folha de sorvete em 2 tempos: o que entrou nesta gravação?
    const antes = (event.data.before && event.data.before.exists) ? (event.data.before.data() || {}) : null;
    const inicioSorvMudou = c.tipo === "sorv"
      && (!antes || assinaturaInicioSorv(antes) !== assinaturaInicioSorv(c));
    const finalSorvEntrou = c.tipo === "sorv" && sorvTemFinal(c)
      && (!antes || !sorvTemFinal(antes) || msDe(antes.finalEm) !== msDe(c.finalEm));
    let tipo = TIPO_LABEL[c.tipo] || (c.tipo || "contagem");
    if (c.tipo === "sorv") {
      tipo += finalSorvEntrou && !inicioSorvMudou ? " (final)" : (!finalSorvEntrou ? " (início)" : "");
    }
    const dataFmt = formatarDataBR(c.data);
    const autor = c.autorNome || "Alguém";

    const titulo = "Contagem registrada 🐟";
    const corpo = `${autor} lançou a contagem de ${tipo} de ${dataFmt}.`;

    try {
      await enviarPush(titulo, corpo);
    } catch (e) {
      console.error("[notificarContagem] erro:", e);
    }

    // INÍCIO do dia: manda no Telegram a virada D-1 das bebidas (final anterior × início).
    if (c.tipo === "ini") {
      try {
        await enviarDiferencasD1(c, TELEGRAM_TOKEN.value(), TELEGRAM_CHAT_ID.value());
      } catch (e) {
        console.error("[D-1 telegram] erro:", e);
      }
    }

    // Folha de SORVETE/EMBALAGEM: manda a virada D-1 dos sorvetes — só quando o
    // INÍCIO entrou ou mudou (o FINAL lançado à noite não repete a virada da manhã).
    if (c.tipo === "sorv" && inicioSorvMudou) {
      try {
        await enviarDiferencasD1Sorvetes(c, TELEGRAM_TOKEN.value(), TELEGRAM_CHAT_ID.value());
      } catch (e) {
        console.error("[D-1 sorv telegram] erro:", e);
      }
    }

    // DIFERENÇA DO DIA: se com esta contagem o dia ficou completo, manda.
    await verificarDiferencaDiaSeguro(c.data);
  }
);

// ===== PRIMUS AVISOS: WEBHOOK (botão 📋 Diferença, /diferenca, /meuid) =====
// O Telegram chama esta URL a cada mensagem/clique no bot Primus Avisos
// (configurado 1x com setWebhook + secret_token). Quem pode usar: qualquer um da
// lista do painel (Usuarios -> Telegram); lista vazia -> so o TELEGRAM_CHAT_ID.
// A diferença usa a MESMA conta do aviso automático, sem trava de repetição.
const BOTAO_DIFERENCA = "\ud83d\udccb Diferen\u00e7a";
const BOTAO_PREVISAO = "\ud83c\udf24 Previs\u00e3o";
const TECLADO_AVISOS = { keyboard: [[{ text: BOTAO_DIFERENCA }]], resize_keyboard: true, is_persistent: true };
const BOTAO_SEMANA = "🗓 Semana";
const TECLADO_PREVISAO = { keyboard: [[{ text: BOTAO_PREVISAO }, { text: BOTAO_SEMANA }]], resize_keyboard: true, is_persistent: true };
const DIAS_SEMANA_PT = ["dom", "seg", "ter", "qua", "qui", "sex", "s\u00e1b"];

async function tgApi(token, metodo, params) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params),
    });
    if (!r.ok) console.error(`[avisos ${metodo}] falha:`, r.status, await r.text().catch(() => ""));
  } catch (e) {
    console.error(`[avisos ${metodo}] erro de rede:`, e);
  }
}

async function chatsAutorizados(chatPadrao) {
  try {
    const snap = await db.collection("primus_config").doc("telegram").get();
    const lista = snap.exists && Array.isArray(snap.data().destinatarios) ? snap.data().destinatarios : [];
    const ids = lista.map((d) => String((d && d.id) || "").trim()).filter((id) => /^-?\d{5,20}$/.test(id));
    if (ids.length) return new Set(ids);
  } catch (e) {
    console.error("[avisos] erro lendo a lista (usa o padrao):", e);
  }
  return new Set(chatPadrao ? [String(chatPadrao)] : []);
}

// Botoes: [Ontem][Hoje parcial] + 6 dias anteriores (datas no fuso de Cuiaba).
function menuDiasDiferenca() {
  const [y, m, d] = hojeCuiaba().split("-").map(Number);
  const dia = (n) => new Date(Date.UTC(y, m - 1, d - n));
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const ddmm = (dt) => `${String(dt.getUTCDate()).padStart(2, "0")}/${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
  const b = (dt, rotulo) => ({ text: rotulo, callback_data: "df:" + iso(dt) });
  const linhas = [[b(dia(1), `Ontem ${ddmm(dia(1))}`), b(dia(0), "Hoje (parcial)")]];
  const ant = [2, 3, 4, 5, 6, 7].map(dia);
  for (let i = 0; i < ant.length; i += 3) {
    linhas.push(ant.slice(i, i + 3).map((dt) => b(dt, `${DIAS_SEMANA_PT[dt.getUTCDay()]} ${ddmm(dt)}`)));
  }
  return { inline_keyboard: linhas };
}

async function tratarUpdateAvisos(upd, token, chatPadrao) {
  const cb = upd.callback_query;
  const msg = upd.message;
  const chat = String((cb ? (cb.message && cb.message.chat && cb.message.chat.id) : (msg && msg.chat && msg.chat.id)) || "");
  if (!chat) return;
  const texto = ((msg && msg.text) || "").trim();

  // /meuid responde pra qualquer um (e como a pessoa se cadastra)
  if (/^\/meuid(@\w+)?$/i.test(texto)) {
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: `\ud83c\udd94 Seu chat id: <code>${chat}</code>` });
    return;
  }

  const autorizados = await chatsAutorizados(chatPadrao);
  if (!autorizados.has(chat)) {
    if (cb) await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: "Voc\u00ea n\u00e3o est\u00e1 autorizado." });
    else await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `\ud83d\udd12 Voc\u00ea ainda n\u00e3o tem acesso.\n\ud83c\udd94 Seu chat id: <code>${chat}</code>\nPe\u00e7a pro gestor cadastrar no Primus Pro (Usu\u00e1rios \u2192 Telegram).` });
    console.log(`[avisos] chat nao autorizado: ${chat}`);
    return;
  }

  if (cb) {
    const dado = cb.data || "";
    const mid = cb.message && cb.message.message_id;
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id });
    const dia = dado.startsWith("df:") ? dado.slice(3) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !mid) return;
    const p = dia.split("-");
    await tgApi(token, "editMessageText", { chat_id: chat, message_id: mid, parse_mode: "HTML",
      text: `\u23f3 Calculando a diferen\u00e7a de <b>${p[2]}/${p[1]}</b>...` });
    let resposta;
    try {
      resposta = await montarDiferencaDia(dia, true);
    } catch (e) {
      console.error(`[avisos diferenca ${dia}] erro:`, e);
      resposta = `\u274c Erro ao calcular a diferen\u00e7a: ${String(e.message || e).slice(0, 200)}`;
    }
    await tgApi(token, "editMessageText", { chat_id: chat, message_id: mid, parse_mode: "HTML", text: resposta });
    return;
  }

  if (texto === BOTAO_DIFERENCA || /^\/diferenca(@\w+)?$/i.test(texto)) {
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: "\ud83d\udccb <b>Diferen\u00e7a de qual dia?</b>", reply_markup: menuDiasDiferenca() });
    return;
  }

  // /start, /ajuda ou qualquer outra coisa: explica e (re)mostra o teclado
  await tgApi(token, "setMyCommands", { commands: [
    { command: "diferenca", description: "Diferen\u00e7a do dia (estoque x vendas)" },
    { command: "meuid", description: "Mostra o seu chat id" }] });
  await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", reply_markup: TECLADO_AVISOS,
    text: "\ud83d\udd14 <b>Primus Avisos</b>\nAqui chegam os avisos autom\u00e1ticos (diferen\u00e7a do dia, virada D-1).\nToque em <b>\ud83d\udccb Diferen\u00e7a</b> quando quiser.\n<i>A previs\u00e3o do dia agora fica no bot Primus Previs\u00e3o.</i>" });
}

exports.telegramAvisos = onRequest(
  { region: REGIAO, secrets: [TELEGRAM_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== "POST") { res.status(200).send("ok"); return; }
    if (req.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET.value()) {
      res.status(403).send("forbidden"); return;
    }
    // A previsão com busca de eventos demora: se o Telegram reenviar o mesmo update, ignora.
    const updId = req.body && req.body.update_id;
    if (updId && await jaProcessado(`tg_${updId}`)) { res.status(200).send("ok"); return; }
    try {
      await tratarUpdateAvisos(req.body || {}, TELEGRAM_TOKEN.value(), TELEGRAM_CHAT_ID.value());
    } catch (e) {
      console.error("[avisos webhook] erro:", e);
    }
    res.status(200).send("ok"); // sempre 200: senao o Telegram fica reenviando
  }
);

// ===== GATILHO: vendas do dia gravadas (robô /vendas ou manual) =====
// Normalmente a venda é a última peça do dia — é aqui que a diferença sai.
exports.notificarVendas = onDocumentWritten(
  { document: "primus_vendas/{dia}", region: REGIAO, secrets: [TELEGRAM_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_PREVISAO_TOKEN] },
  async (event) => {
    const after = event.data && event.data.after;
    if (!after || !after.exists) return; // delete → ignora
    if (await jaProcessado(event.id)) {
      console.log("[notificarVendas] evento repetido, ignorando:", event.id);
      return;
    }
    await verificarDiferencaDiaSeguro(event.params.dia);
    try {
      await perguntarProdutosNovos(event.params.dia, after.data() || {}, TELEGRAM_PREVISAO_TOKEN.value(), TELEGRAM_CHAT_ID.value());
    } catch (e) {
      console.error("[pessoas] erro perguntando produtos novos:", e);
    }
    try {
      await conferirRealizado(event.params.dia, after.data() || {}, TELEGRAM_PREVISAO_TOKEN.value(), TELEGRAM_CHAT_ID.value());
    } catch (e) {
      console.error("[realizado] erro:", e);
    }
  }
);

// ===== LEMBRETE DAS 17h =====
// Todo dia às 17h (horário de Cuiabá), checa as contagens de HOJE e avisa o
// gestor: se faltar alguma, lista o que falta; se estiver tudo, confirma.

// Data de hoje no fuso de Cuiabá, no formato YYYY-MM-DD (en-CA já entrega assim)
function hojeCuiaba() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cuiaba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

exports.lembrete17h = onSchedule(
  { schedule: "0 17 * * *", timeZone: "America/Cuiaba", region: REGIAO },
  async () => {
    const hoje = hojeCuiaba();

    // Busca as contagens de hoje e vê quais tipos já existem
    const snap = await db.collection("primus_contagens").where("data", "==", hoje).get();
    const feitos = new Set();
    let sorvFinalFeito = false;
    snap.forEach((d) => {
      const t = d.data().tipo;
      if (t) feitos.add(t);
      if (t === "sorv" && sorvTemFinal(d.data())) sorvFinalFeito = true;
    });

    const faltam = [];
    if (!feitos.has("ini")) faltam.push("INÍCIO");
    if (!feitos.has("fin")) faltam.push("FINAL");
    if (!feitos.has("sorv")) faltam.push("SORVETE (início e final)");
    else if (!sorvFinalFeito) faltam.push("SORVETE (final)");

    let titulo, corpo;
    if (faltam.length === 0) {
      titulo = "Contagens do dia ✅";
      corpo = "Tudo certo! Início, final e sorvete de hoje já foram contados.";
    } else {
      titulo = "Faltam contagens de hoje ⏰";
      corpo = `Ainda não foi feita a contagem de ${faltam.join(", ")}.`;
    }

    try {
      await enviarPush(titulo, corpo);
    } catch (e) {
      console.error("[lembrete17h] erro:", e);
    }
  }
);

// ===== PREVISÃO DO DIA (Fase 1) — Telegram às 7h =====
// Clima da janela de atendimento (11h–15h) + vendas de referência do histórico
// (primus_vendas) + vendedores. Só manda em dia de casa aberta: quarta a domingo,
// ou segunda/terça se for feriado. Sob demanda: /previsao [dd/mm] no Primus Avisos.
//
// Fontes externas (sem chave): Open-Meteo (clima) e BrasilAPI (feriados nacionais).
// Feriado local fica em FERIADOS_LOCAIS.

const CUIABA = { lat: -15.601, lon: -56.097 };
const HORAS_ATENDIMENTO = [11, 12, 13, 14, 15];
const DIAS_SEMANA_LONGO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
// sábado e domingo são masculinos: "últimos domingos", "3º domingo"
const masc = (dow) => dow === 0 || dow === 6;
const ordinal = (n, dow) => `${n}${masc(dow) ? "º" : "ª"}`;
const MESES_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro"];
// Feriados municipais/estaduais (MM-DD) que a BrasilAPI não traz.
const FERIADOS_LOCAIS = {
  "04-08": "Aniversário de Cuiabá",
  // Véspera de Natal e de Ano Novo contam como feriado (o movimento é de feriado;
  // a casa não abre no Natal nem no Réveillon) — então 23/12 e 30/12 viram as vésperas.
  "12-24": "Véspera de Natal",
  "12-31": "Véspera de Ano Novo",
};
// Feriados em que a casa NÃO abre: sem previsão nesses dias.
const CASA_FECHADA = { "12-25": "Natal", "01-01": "Ano Novo" };
// Períodos em que a casa abre TODO DIA (inclusive seg/ter). Fora deles: fecha seg e ter
// (a não ser em feriado). CASA_FECHADA vale sempre. MESMA lista de
// primus-sistema/js/funcionamento.js — mudar nos dois.
const ABERTO_TODO_DIA = [
  { de: "2026-12-01", ate: "2026-12-31" },   // teste: dezembro/2026 aberto de segunda a segunda
];
function casaAbre(iso, ehFeriado = false) {
  if (CASA_FECHADA[iso.slice(5)]) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow !== 1 && dow !== 2) return true;
  return !!ehFeriado || ABERTO_TODO_DIA.some((p) => iso >= p.de && iso <= p.ate);
}
const AMOSTRA_MESMO_DIA = 8; // últimas N ocorrências do mesmo dia da semana

// ---------- datas (sempre 'YYYY-MM-DD', sem fuso) ----------
const dParse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const dIso = (dt) => dt.toISOString().slice(0, 10);
const dAdd = (s, n) => { const dt = dParse(s); dt.setUTCDate(dt.getUTCDate() + n); return dIso(dt); };
const dDow = (s) => dParse(s).getUTCDay();
const dBR = (s) => { const p = s.split("-"); return `${p[2]}/${p[1]}`; };
const dBRAno = (s) => { const p = s.split("-"); return `${p[2]}/${p[1]}/${p[0].slice(2)}`; };
const brl = (v) => "R$ " + Math.round(v || 0).toLocaleString("pt-BR");

function horaCuiaba() {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Cuiaba", hour: "numeric", hour12: false }).format(new Date())) % 24;
}
function resolverDiaPrevisao(arg) {
  const a = String(arg || "").trim().toLowerCase();
  const hoje = hojeCuiaba();
  if (!a) return horaCuiaba() >= 15 ? dAdd(hoje, 1) : hoje;   // depois das 15h o botão mostra amanhã
  if (a === "hoje") return hoje;
  if (a === "amanha" || a === "amanhã") return dAdd(hoje, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(a)) return a;
  const m = a.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!m) return null;
  let y = m[3] ? Number(m[3]) : Number(hoje.slice(0, 4));
  if (y < 100) y += 2000;
  return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
}

// n-ésima ocorrência (1..5) do dia da semana `dow` no mês; se não existir, a última.
function nesimoDiaSemana(ano, mes, dow, n) {
  const datas = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(ano, mes - 1, d));
    if (dt.getUTCMonth() !== mes - 1) break;
    if (dt.getUTCDay() === dow) datas.push(dIso(dt));
  }
  return datas[Math.min(n, datas.length) - 1];
}

async function buscarJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${url.split("?")[0]}`);
  return r.json();
}

// ---------- feriados ----------
const _cacheFeriados = {};
async function feriadosDoAno(ano) {
  if (_cacheFeriados[ano]) return _cacheFeriados[ano];
  const mapa = {};
  try {
    const lista = await buscarJson(`https://brasilapi.com.br/api/feriados/v1/${ano}`);
    (lista || []).forEach((f) => { if (f && f.date) mapa[f.date] = f.name; });
  } catch (e) {
    console.error(`[previsao] feriados ${ano} indisponíveis:`, e.message);
  }
  Object.entries(FERIADOS_LOCAIS).forEach(([md, nome]) => { mapa[`${ano}-${md}`] = mapa[`${ano}-${md}`] || nome; });
  _cacheFeriados[ano] = mapa;
  return mapa;
}

// ---------- clima ----------
function descreverTempo(codigo) {
  const c = Number(codigo);
  if (c === 0) return "☀️ céu limpo";
  if (c <= 2) return "🌤 poucas nuvens";
  if (c === 3) return "☁️ nublado";
  if (c === 45 || c === 48) return "🌫 neblina";
  if (c >= 51 && c <= 57) return "🌦 garoa";
  if (c >= 61 && c <= 67) return "🌧 chuva";
  if (c >= 80 && c <= 82) return "🌦 pancadas de chuva";
  if (c >= 95) return "⛈ trovoada";
  return "🌤 tempo variável";
}

async function climaAtendimento(dia) {
  const url = "https://api.open-meteo.com/v1/forecast"
    + `?latitude=${CUIABA.lat}&longitude=${CUIABA.lon}&timezone=America%2FCuiaba`
    + "&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code"
    + `&start_date=${dia}&end_date=${dia}`;
  const j = await buscarJson(url);
  const h = j.hourly || {};
  const horas = [];
  (h.time || []).forEach((t, i) => {
    const hora = Number(String(t).slice(11, 13));
    if (String(t).slice(0, 10) === dia && HORAS_ATENDIMENTO.includes(hora)) {
      horas.push({ hora, temp: h.temperature_2m[i], sens: h.apparent_temperature[i],
        prob: h.precipitation_probability[i] || 0, mm: h.precipitation[i] || 0, cod: h.weather_code[i] });
    }
  });
  if (!horas.length) throw new Error("sem previsão horária pra esse dia (Open-Meteo prevê até 16 dias)");
  const temps = horas.map((x) => x.temp);
  const probMax = Math.max(...horas.map((x) => x.prob));
  const mm = horas.reduce((s, x) => s + x.mm, 0);
  const primeiraChuva = horas.find((x) => x.prob >= 50);
  const pior = horas.reduce((a, b) => (Number(b.cod) > Number(a.cod) ? b : a));
  return {
    tMin: Math.round(Math.min(...temps)), tMax: Math.round(Math.max(...temps)),
    sensMax: Math.round(Math.max(...horas.map((x) => x.sens))),
    probMax, mm: Math.round(mm * 10) / 10,
    horaChuva: primeiraChuva ? primeiraChuva.hora : null,
    descricao: descreverTempo(pior.cod),
  };
}

// ---------- vendas ----------
// Vendedores do dia: detalhado do robô (sem o caixa); senão a seção VENDEDOR do agrupado.
function contarVendedores(v) {
  const det = Array.isArray(v.vendedoresDetalhado) ? v.vendedoresDetalhado.filter((x) => x && !x.caixa) : null;
  if (det && det.length) return det.length;
  const vs = v.vendedores;
  if (Array.isArray(vs)) return vs.filter((x) => x && !/OPERADOR/i.test(String(x.nome || ""))).length;
  if (vs && typeof vs === "object") return Object.keys(vs).filter((k) => !/OPERADOR/i.test(k)).length;
  return 0;
}

// Mapa "pessoas por produto" (primus_config/pessoas_produto.mapa), chaves trim+MAIÚSCULAS.
// Mesma conta da página de Estimativa do Compras: clientes = Σ qtd × pessoas dos
// produtos configurados; produto sem configuração fica de fora (vira "cobertura").
async function lerPessoasPorProduto() {
  try {
    const s = await db.collection("primus_config").doc("pessoas_produto").get();
    return (s.exists && s.data().mapa) || {};
  } catch (e) {
    console.error("[previsao] erro lendo pessoas por produto:", e.message);
    return {};
  }
}

function clientesDoDia(produtos, mapa) {
  let clientes = 0, receita = 0, receitaSemConfig = 0;
  (produtos || []).forEach((p) => {
    const total = Number(p.total) || 0;
    receita += total;
    const pes = mapa[String(p.nome || "").trim().toUpperCase()];
    if (pes === undefined || pes === null || pes === "") receitaSemConfig += total;
    else clientes += (Number(p.qtd) || 0) * Number(pes);
  });
  return { clientes, cobertura: receita ? 1 - receitaSemConfig / receita : 0 };
}

// O histórico inteiro é lido uma vez e reaproveitado por 2 min (a semana monta 7 previsões seguidas).
let _memoHist = null;
async function historicoVendas(ateExclusivo, mapaPessoas) {
  const chave = JSON.stringify(mapaPessoas || {}).length;
  if (!_memoHist || _memoHist.chave !== chave || Date.now() - _memoHist.em > 120000) {
    const snap = await db.collection("primus_vendas")
      .select("totais", "vendedores", "vendedoresDetalhado", "produtos")
      .get();
    const temMapa = Object.keys(mapaPessoas || {}).length > 0;
    const todos = {};
    snap.forEach((d) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.id)) return;
      const v = d.data() || {};
      const total = Number((v.totais && v.totais.total) || 0);
      if (total <= 0) return;
      const c = temMapa ? clientesDoDia(v.produtos, mapaPessoas) : { clientes: 0, cobertura: 0 };
      todos[d.id] = { total, vendedores: contarVendedores(v), clientes: c.clientes, cobertura: c.cobertura };
    });
    // Histórico do sistema antigo (Linen, jan/2020 a fev/2024): só o total do dia, sem produtos/vendedores.
    // Dia marcado como ajuste (lançamento < R$ 500) fica fora. O Primus Pro sempre vence se houver os dois.
    try {
      const antigo = await db.collection("primus_vendas_antigo").select("totais", "ajuste").get();
      antigo.forEach((d) => {
        const v = d.data() || {};
        const total = Number((v.totais && v.totais.total) || 0);
        if (v.ajuste || total <= 0 || todos[d.id]) return;
        todos[d.id] = { total, vendedores: 0, clientes: 0, cobertura: 0, antigo: true };
      });
    } catch (e) { console.error("[histórico antigo]", e.message); }
    _memoHist = { chave, em: Date.now(), todos };
  }
  const porDia = {};
  for (const [d, v] of Object.entries(_memoHist.todos)) if (d < ateExclusivo) porDia[d] = { ...v };
  return porDia;
}

function media(arr) { return arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0; }

// Véspera de feriado: SÓ o dia imediatamente anterior ao feriado (o próprio dia não é feriado).
// 24/12 e 31/12 já contam como feriado (FERIADOS_LOCAIS), então as vésperas deles são 23/12 e 30/12.
function vesperaDe(d, feriados) {
  if (feriados[d]) return null;
  const amanha = dAdd(d, 1);
  return feriados[amanha] ? { nome: feriados[amanha], data: amanha, dias: 1 } : null;
}
// Fase do mês (ciclo de pagamento): 1–5, 6–10, 11–20, 21–31.
function faseMes(d) {
  const n = Number(d.slice(8, 10));
  return n <= 5 ? 0 : n <= 10 ? 1 : n <= 20 ? 2 : 3;
}

// ---------- dias atípicos ----------
// Dias que não servem de comparação (eleição com lei seca, falta de luz, reforma...).
// Eleições (anos pares): 1º turno no 1º domingo de outubro, 2º turno no último domingo de outubro.
// Marcação manual em primus_config/dias_atipicos.mapa { "AAAA-MM-DD": "motivo" | false }
// (false = "esse dia foi normal", desfaz a marcação automática da eleição).
const REF_ATIPICOS = () => db.collection("primus_config").doc("dias_atipicos");
function diasEleicao(ano) {
  if (ano % 2) return {};
  // 2020: eleição adiada pela pandemia (15/11 e 29/11)
  if (ano === 2020) return { "2020-11-15": "Eleição (1º turno) — lei seca", "2020-11-29": "Eleição (2º turno) — lei seca" };
  const domingos = [];
  for (let d = 1; d <= 31; d++) { const dt = new Date(Date.UTC(ano, 9, d)); if (dt.getUTCDay() === 0) domingos.push(dIso(dt)); }
  return { [domingos[0]]: "Eleição (1º turno) — lei seca", [domingos[domingos.length - 1]]: "Eleição (2º turno) — lei seca" };
}
// Períodos de restrição da pandemia (vendas despencaram nos relatórios do Linen). /normal desfaz dia a dia.
const PANDEMIA = [
  ["2020-03-18", "2020-07-31", "Pandemia — restrições (2020)"],
  ["2021-03-01", "2021-04-30", "Pandemia — 2ª onda (2021)"],
];
async function lerDiasAtipicos() {
  let manual = {};
  try { const s = await REF_ATIPICOS().get(); manual = (s.exists && s.data().mapa) || {}; } catch (_) { /* segue só com eleições */ }
  const anoAtual = Number(hojeCuiaba().slice(0, 4));
  const out = {};
  for (let a = 2020; a <= anoAtual + 1; a++) Object.assign(out, diasEleicao(a));
  for (const [ini, fim, motivo] of PANDEMIA) for (let d = ini; d <= fim; d = dAdd(d, 1)) out[d] = motivo;
  for (const [d, motivo] of Object.entries(manual)) { if (motivo === false) delete out[d]; else out[d] = String(motivo); }
  return out;
}

// Monta a mensagem. Devolve { texto, aberto }. sobDemanda: manda mesmo em dia fechado.
// opcoes: { apiKey, usarCache } — eventos/leitura do Claude (cache em primus_previsoes/{dia}).
async function montarPrevisao(dia, sobDemanda = false, opcoes = {}) {
  const ano = Number(dia.slice(0, 4));
  const dow = dDow(dia);
  const [fAtual, fAnt1, fAnt2] = await Promise.all([feriadosDoAno(ano), feriadosDoAno(ano - 1), feriadosDoAno(ano - 2)]);
  const todosFeriados = { ...fAnt2, ...fAnt1, ...fAtual, ...(await feriadosDoAno(ano + 1)) };
  const feriado = fAtual[dia] || null;
  const fechadoFeriado = CASA_FECHADA[dia.slice(5)] || null;
  const aberto = casaAbre(dia, !!feriado);

  const titulo = `📅 <b>Previsão — ${DIAS_SEMANA_LONGO[dow]}, ${dBR(dia)}</b>`;
  if (!aberto) {
    return { aberto, texto: `${titulo}\n💤 Casa fechada (${fechadoFeriado || `${DIAS_SEMANA_LONGO[dow]} sem feriado`}).` };
  }

  const partes = [titulo + (feriado ? `\n🎉 <b>Feriado:</b> ${escHtml(feriado)}` : "")];

  // Clima
  let climaHoje = null;
  let faixaPrev = null;
  let fatPorVendRef = null, ticketRef = null;
  try {
    const c = await climaAtendimento(dia);
    climaHoje = c;
    let chuva;
    if (c.probMax < 20) chuva = "sem chuva prevista";
    else if (c.horaChuva !== null) chuva = `<b>${c.probMax}% de chance de chuva</b>, a partir das ${c.horaChuva}h` + (c.mm >= 1 ? ` (~${String(c.mm).replace(".", ",")} mm)` : "");
    else chuva = `${c.probMax}% de chance de chuva`;
    partes.push(`🌡 <b>Clima 11h–15h:</b> ${c.descricao}, ${c.tMin}–${c.tMax}°C` +
      (c.sensMax > c.tMax + 1 ? ` (sensação ${c.sensMax}°C)` : "") + `\n☔ ${chuva}`);
  } catch (e) {
    console.error(`[previsao ${dia}] clima:`, e.message);
    partes.push(`🌡 <b>Clima:</b> indisponível agora (${escHtml(e.message)})`);
  }

  // Vendas de referência
  const mapaPessoas = await lerPessoasPorProduto();
  const hist = await historicoVendas(dia, mapaPessoas);
  // Dias atípicos saem de todas as comparações (média, dias parecidos, efeito chuva...).
  const atipicos = await lerDiasAtipicos();
  const atipicoHoje = atipicos[dia] || null;
  const histAtipico = {};
  let efeitoAtipico = null;
  for (const d of Object.keys(hist)) if (atipicos[d]) { histAtipico[d] = hist[d]; delete hist[d]; }
  if (atipicoHoje) {
    // Como foram os dias atípicos do mesmo tipo, em relação aos mesmos dias da semana da época
    const chave = atipicoHoje.split(" ")[0].toLowerCase();
    const ds = Object.keys(hist).sort();
    const efs = [];
    const linhasAt = Object.keys(histAtipico).filter((d) => atipicos[d].split(" ")[0].toLowerCase() === chave).sort().map((d) => {
      const base = ds.filter((x) => x < d && x >= dAdd(d, -56) && dDow(x) === dDow(d) && !todosFeriados[x]).map((x) => hist[x].total);
      const r = base.length >= 3 ? histAtipico[d].total / media(base) - 1 : null;
      if (r !== null) efs.push(r);
      return `• ${DIAS_SEMANA_LONGO[dDow(d)].slice(0, 3)} ${dBRAno(d)} · ${brl(histAtipico[d].total)}` +
        (r !== null ? ` <b>(${r > 0 ? "+" : ""}${Math.round(r * 100)}% vs ${masc(dDow(d)) ? "os" : "as"} ${DIAS_SEMANA_LONGO[dDow(d)]}s da época)</b>` : "");
    });
    if (efs.length) efeitoAtipico = media(efs);
    partes.push(`⚠️ <b>Dia atípico:</b> ${escHtml(atipicoHoje)}` +
      (linhasAt.length ? `\nComo foram os anteriores:\n${linhasAt.join("\n")}` : "") +
      (efeitoAtipico !== null ? `\n<i>A faixa abaixo já vem ajustada pela média desses dias (${Math.round(efeitoAtipico * 100)}%).</i>`
        : `\n<i>Sem dias anteriores desse tipo: a faixa abaixo é de um dia normal.</i>`));
  }
  const datas = Object.keys(hist).sort();
  if (!datas.length) {
    partes.push("📊 Sem histórico de vendas ainda.");
  } else {
    const linhas = [];

    // 1) Mesmo dia da semana — últimas N (sem feriados, se hoje não é feriado)
    const mesmos = datas.filter((d) => dDow(d) === dow && (feriado || !todosFeriados[d])).slice(-AMOSTRA_MESMO_DIA);
    if (mesmos.length) {
      const tot = mesmos.map((d) => hist[d].total);
      const ult = mesmos[mesmos.length - 1];
      linhas.push(`• Média ${masc(dow) ? "dos últimos" : "das últimas"} ${mesmos.length} ${DIAS_SEMANA_LONGO[dow]}s: <b>${brl(media(tot))}</b>` +
        ` <i>(de ${brl(Math.min(...tot))} a ${brl(Math.max(...tot))})</i>`);
      linhas.push(`• ${masc(dow) ? "Último" : "Última"} ${DIAS_SEMANA_LONGO[dow]} (${dBR(ult)}): ${brl(hist[ult].total)}`);
    }

    // Anos anteriores com histórico (do ano passado pra trás)
    const anoIni = Number(datas[0].slice(0, 4));
    const anosAnt = [];
    for (let a = ano - 1; a >= Math.max(anoIni, ano - 3); a--) anosAnt.push(a);   // últimos 3 anos
    const feriadosAnos = {};
    for (const a of anosAnt) feriadosAnos[a] = await feriadosDoAno(a);

    // Uma linha: "média de N anos" (se tiver 2+) · "ano passado (data) valor"
    const curto = (d) => `${DIAS_SEMANA_LONGO[dDow(d)].slice(0, 3)} ${dBRAno(d)}`;
    function linhaAnos(rotulo, itens, marcarFeriado) {
      const validos = itens.filter((x) => x.d && x.d >= datas[0]);
      if (!validos.length) return;
      const comVenda = validos.filter((x) => hist[x.d]).map((x) => hist[x.d].total);
      const pedacos = [];
      if (comVenda.length >= 2) pedacos.push(`média de ${comVenda.length} anos <b>${brl(media(comVenda))}</b>`);
      const ap = validos.find((x) => x.ano === ano - 1);
      if (ap) {
        const fer = marcarFeriado && todosFeriados[ap.d] ? ` 🎉 ${escHtml(todosFeriados[ap.d])}` : "";
        pedacos.push(`ano passado (${curto(ap.d)}) ${hist[ap.d] ? brl(hist[ap.d].total) : "sem venda"}${fer}`);
      }
      if (pedacos.length) linhas.push(`• ${rotulo}: ${pedacos.join(" · ")}`);
    }

    // 2) Mesma posição no mês (ex.: 3º domingo de novembro)
    const mes = Number(dia.slice(5, 7));
    const n = Math.ceil(Number(dia.slice(8, 10)) / 7);
    linhaAnos(`${ordinal(n, dow)} ${DIAS_SEMANA_LONGO[dow]} de ${MESES_PT[mes - 1]}`,
      anosAnt.map((a) => ({ ano: a, d: nesimoDiaSemana(a, mes, dow, n) })), true);

    // 3) Feriado: o mesmo feriado nos anos anteriores (se cair sempre na mesma
    //    data, junta com a "mesma data" pra não repetir a linha)
    let feriadoFixo = false;
    if (feriado) {
      const itensFer = anosAnt.map((a) => ({ ano: a,
        d: Object.keys(feriadosAnos[a]).find((x) => feriadosAnos[a][x] === feriado) }));
      feriadoFixo = itensFer.filter((x) => x.d).every((x) => x.d.slice(4) === dia.slice(4));
      if (!feriadoFixo) linhaAnos(escHtml(feriado), itensFer, false);
    }

    // 4) Mesma data
    linhaAnos(feriadoFixo ? `Mesma data (${escHtml(feriado)})` : "Mesma data",
      anosAnt.map((a) => ({ ano: a, d: `${a}${dia.slice(4)}` })), false);

    partes.push(`📊 <b>Vendas de referência</b>\n${linhas.join("\n")}`);

    // Vendedores nas mesmas datas da média
    const comVend = mesmos.filter((d) => hist[d].vendedores > 0);
    if (comVend.length) {
      const mv = media(comVend.map((d) => hist[d].vendedores));
      const fatPorVend = media(comVend.map((d) => hist[d].total / hist[d].vendedores));
      fatPorVendRef = fatPorVend;
      partes.push(`🧑‍🍳 <b>Vendedores:</b> média de ${String(Math.round(mv * 10) / 10).replace(".", ",")} ` +
        `${masc(dow) ? "nesses" : "nessas"} ${DIAS_SEMANA_LONGO[dow]}s · ${brl(fatPorVend)} por vendedor`);
    }
    // Clientes estimados nas mesmas datas da média (pessoas por produto)
    const comCli = mesmos.filter((d) => hist[d].clientes > 0);
    if (comCli.length) {
      const mc = media(comCli.map((d) => hist[d].clientes));
      const ticket = media(comCli.map((d) => hist[d].total / hist[d].clientes));
      ticketRef = ticket;
      const porVend = comCli.filter((d) => hist[d].vendedores > 0);
      const cliVend = porVend.length ? media(porVend.map((d) => hist[d].clientes / hist[d].vendedores)) : 0;
      partes.push(`👥 <b>Clientes:</b> média de <b>${Math.round(mc)}</b> ${masc(dow) ? "nesses" : "nessas"} ${DIAS_SEMANA_LONGO[dow]}s` +
        ` · ticket ${brl(ticket)}/pessoa` + (cliVend ? ` · ${Math.round(cliVend)} por vendedor` : ""));
    }
    const dows = `${DIAS_SEMANA_LONGO[dow]}s`;
    let efeitoVespera = null;
    // Tendência: últimas 3 x a média do período de referência
    if (mesmos.length >= 6) {
      const mRef = media(mesmos.map((d) => hist[d].total));
      const m3 = media(mesmos.slice(-3).map((d) => hist[d].total));
      const dv = m3 / mRef - 1;
      if (Math.abs(dv) >= 0.10) {
        partes.push(`${dv < 0 ? "📉" : "📈"} <b>Tendência:</b> média ${masc(dow) ? "dos últimos 3" : "das últimas 3"} ${dows} ${brl(m3)} — ` +
          `${Math.round(Math.abs(dv) * 100)}% ${dv < 0 ? "abaixo" : "acima"} da média ${masc(dow) ? "dos" : "das"} ${mesmos.length}`);
      }
    }
    // Véspera de feriado: compara com as mesmas vésperas do histórico
    const vesp = feriado ? null : vesperaDe(dia, todosFeriados);
    if (vesp) {
      const doTipo = datas.filter((d) => dDow(d) === dow && !todosFeriados[d]);
      const vespHist = doTipo.filter((d) => vesperaDe(d, todosFeriados));
      const normais = doTipo.filter((d) => !vesperaDe(d, todosFeriados)).slice(-12);
      let txt = `⚠️ <b>Véspera de feriado:</b> ${escHtml(vesp.nome)} ${vesp.dias === 1 ? "amanhã" : `em ${vesp.dias} dias`} (${DIAS_SEMANA_LONGO[dDow(vesp.data)]}, ${dBR(vesp.data)})`;
      if (vespHist.length >= 2 && normais.length >= 3) {
        const mv = media(vespHist.map((d) => hist[d].total)), mn = media(normais.map((d) => hist[d].total));
        const ef = mv / mn - 1;
        efeitoVespera = ef;
        txt += `\n${masc(dow) ? "Nos" : "Nas"} ${vespHist.length} ${dows} antes de feriado vendemos em média ${brl(mv)} — ` +
          `<b>${Math.round(Math.abs(ef) * 100)}% ${ef < 0 ? "menos" : "mais"}</b> que ${masc(dow) ? "nos" : "nas"} ${dows} normais (${brl(mn)})` +
          `\n<i>${vespHist.slice(-3).map((d) => `${dBRAno(d)} ${brl(hist[d].total)}`).join(" · ")}</i>`;
      } else {
        txt += `\n<i>Pouco histórico de ${dows} antes de feriado pra medir o efeito.</i>`;
      }
      partes.push(txt);
    }
    if (mesmos.length < 4) partes.push(`<i>⚠️ histórico curto: só ${mesmos.length} ${DIAS_SEMANA_LONGO[dow]}(s) na base.</i>`);

    // Dias parecidos + faixa provável + efeito chuva (clima real guardado em primus_clima)
    try {
      const climaHist = await garantirClimaHistorico(datas);
      const bloco = blocoDiasParecidos({ dia, dow, feriado, climaHoje, hist, climaHist, todosFeriados, efeitoVespera, efeitoAtipico });
      if (bloco) { partes.push(bloco.texto); faixaPrev = bloco.faixa; }
    } catch (e) {
      console.error(`[previsao ${dia}] dias parecidos:`, e);
    }
  }

  // Guarda a faixa pra comparar com o realizado (a das 7h é a oficial)
  if (faixaPrev && !opcoes.naoGravar) {
    try {
      const ref = db.collection("primus_previsoes").doc(dia);
      const s0 = opcoes.oficial ? null : await ref.get();
      if (opcoes.oficial || !(s0.exists && s0.data().faixa)) {
        await ref.set({ faixa: faixaPrev, faixaEm: new Date().toISOString(), faixaOficial: !!opcoes.oficial }, { merge: true });
      }
    } catch (e) { console.error(`[previsao ${dia}] gravar faixa:`, e.message); }
  }

  const garcons = garconsSugeridos(faixaPrev, ticketRef);
  if (garcons) {
    const iFaixa = partes.findIndex((p) => p.includes("Faixa provável"));
    const linhaG = `🧑‍🍳 <b>Sugestão de escala: ${garcons} garçons</b> <i>(até ${GARCOM_MAX_CLIENTES} clientes ou ${brl(GARCOM_MAX_REAIS)} por garçom, no meio da faixa; mínimo ${GARCOM_MINIMO})</i>`;
    if (iFaixa >= 0) partes[iFaixa] += "\n" + linhaG; else partes.push(linhaG);
  }
  // Eventos da cidade + leitura do dia (Claude com busca na web)
  if (opcoes.apiKey) {
    try {
      const fatos = partes.join("\n\n").replace(/<[^>]+>/g, "");
      const ia = await eventosELeitura(dia, fatos, opcoes.apiKey, !!opcoes.usarCache);
      if (ia) partes.push(blocoEventosLeitura(ia));
    } catch (e) {
      console.error(`[previsao ${dia}] Claude:`, e);
      partes.push("🎉 <b>Eventos na cidade</b>\n<i>Não consegui verificar os eventos hoje.</i>");
    }
  }

  return { aberto, texto: partes.join("\n\n"),
    resumo: { faixa: faixaPrev, clima: climaHoje, garcons, feriado, atipico: atipicoHoje } };
}

// ---------- garçons sugeridos ----------
// Regra do dono: cada garçom atende bem até 40 clientes OU R$ 5 mil no dia (o que chegar primeiro).
// Usa o meio da faixa; clientes = meio da faixa ÷ ticket médio das últimas 8 iguais.
const GARCOM_MAX_CLIENTES = 40;
const GARCOM_MAX_REAIS = 5000;
const GARCOM_MINIMO = 2;          // a casa nunca abre com menos de 2 garçons
function garconsSugeridos(faixa, ticket) {
  if (!faixa) return null;
  const meio = (faixa.min + faixa.max) / 2;
  const porReais = Math.ceil(meio / GARCOM_MAX_REAIS);
  const porClientes = ticket ? Math.ceil(meio / ticket / GARCOM_MAX_CLIENTES) : 0;
  return Math.max(GARCOM_MINIMO, porReais, porClientes);
}

// ---------- previsão da semana (segunda às 7h e /semana) ----------
// Uma linha por dia: clima, faixa provável e garçons sugeridos (regra acima).
async function montarSemana(inicio) {
  const linhas = [];
  let somaMin = 0, somaMax = 0;
  const t0 = Date.now();
  await historicoVendas(dAdd(inicio, 7), await lerPessoasPorProduto());   // carrega o histórico 1x
  const dias = [...Array(7)].map((_, i) => dAdd(inicio, i));
  const res = await Promise.all(dias.map((d) => montarPrevisao(d, true, { naoGravar: true }).catch((e) => ({ erro: e }))));
  console.log(`[semana ${inicio}] montada em ${Math.round((Date.now() - t0) / 1000)}s`);
  for (let i = 0; i < 7; i++) {
    const d = dias[i];
    const rot = `${DIAS_SEMANA_LONGO[dDow(d)].slice(0, 3)} ${dBR(d)}`;
    const r = res[i];
    if (r.erro) { console.error(`[semana ${d}]`, r.erro.message); linhas.push(`${rot} · ❌ erro`); continue; }
    if (!r.aberto) { linhas.push(`<i>${rot} · fechado</i>`); continue; }
    const z = r.resumo || {};
    const c = z.clima;
    const icone = c ? c.descricao.split(" ")[0] : "❔";
    const chuva = c && c.probMax >= 40 ? ` ${c.probMax}%` : "";
    const temp = c ? ` ${c.tMax}°` : "";
    const faixa = z.faixa ? `<b>${brl(z.faixa.min)} a ${brl(z.faixa.max)}</b>` : "sem faixa";
    if (z.faixa) { somaMin += z.faixa.min; somaMax += z.faixa.max; }
    const g = z.garcons ? ` · 🧑‍🍳 ${z.garcons} ${z.garcons === 1 ? "garçom" : "garçons"}` : "";
    linhas.push(`${rot} · ${icone}${temp}${chuva} · ${faixa}${g}` +
      (z.feriado ? `\n   🎉 ${escHtml(z.feriado)}` : "") + (z.atipico ? `\n   ⚠️ ${escHtml(z.atipico)}` : ""));
  }
  return `🗓 <b>Previsão da semana — ${dBR(inicio)} a ${dBR(dAdd(inicio, 6))}</b>\n\n${linhas.join("\n")}` +
    (somaMax ? `\n\n💰 <b>Semana: ${brl(somaMin)} a ${brl(somaMax)}</b>` : "") +
    `\n<i>Sem eventos nem leitura (vêm na previsão das 16h da véspera de cada dia). Clima de mais de 3 dias à frente muda bastante.</i>`;
}

exports.previsaoSemana = onSchedule(
  { schedule: "0 7 * * 1", timeZone: "America/Cuiaba", region: REGIAO, timeoutSeconds: 540, memory: "1GiB",
    secrets: [TELEGRAM_PREVISAO_TOKEN, TELEGRAM_CHAT_ID] },
  async () => {
    const hoje = hojeCuiaba();
    try {
      await enviarTelegram(TELEGRAM_PREVISAO_TOKEN.value(), TELEGRAM_CHAT_ID.value(), await montarSemana(hoje));
    } catch (e) { console.error(`[semana ${hoje}] erro:`, e); }
  }
);

// Roda às 16h e manda a previsão do DIA SEGUINTE (o dono pediu pra receber na véspera).
// O nome previsaoManha ficou só pra não ter que apagar/recriar a função no deploy.
exports.previsaoManha = onSchedule(
  { schedule: "0 16 * * *", timeZone: "America/Cuiaba", region: REGIAO, timeoutSeconds: 540, memory: "1GiB",
    secrets: [TELEGRAM_PREVISAO_TOKEN, TELEGRAM_CHAT_ID, ANTHROPIC_API_KEY] },
  async () => {
    const dia = dAdd(hojeCuiaba(), 1);
    try {
      const { aberto, texto } = await montarPrevisao(dia, false, { apiKey: ANTHROPIC_API_KEY.value(), usarCache: false, oficial: true });
      if (!aberto) { console.log(`[previsao ${dia}] casa fechada — não envia`); return; }
      await enviarTelegram(TELEGRAM_PREVISAO_TOKEN.value(), TELEGRAM_CHAT_ID.value(), texto);
    } catch (e) {
      console.error(`[previsao ${dia}] erro:`, e);
    }
  }
);

// ===== PESSOAS POR PRODUTO — configuração pelo Telegram (Primus Avisos) =====
// Doc primus_config/pessoas_produto:
//   mapa:        { NOME_MAIUSCULO: pessoas }   (usado na previsão)
//   ids:         { id8: NOME }                 (callback_data tem limite de 64 bytes)
//   perguntados: { NOME: true }                (produto novo só é perguntado 1x)
//   baselineFeito: true  -> só depois da arrumação inicial (/pessoas) o aviso
//                           automático de produto novo é ligado (senão pergunta
//                           de toda bebida/sorvete que nunca foi configurado).
// Botões: pp:<valor>:<id>:<a|n>  (a = fluxo /pessoas, mostra o próximo; n = avulso)
//         pz (pede confirmação) · pzs (zera os restantes) · pc:<id> (corrigir)

const REF_PESSOAS = () => db.collection("primus_config").doc("pessoas_produto");
const VALORES_PESSOAS = [0, 1, 2, 3, 4];
const idProduto = (nome) => require("crypto").createHash("sha1").update(nome).digest("hex").slice(0, 8);
const normProd = (n) => String(n || "").trim().toUpperCase();

async function lerDocPessoas() {
  const s = await REF_PESSOAS().get();
  const d = (s.exists && s.data()) || {};
  return { mapa: d.mapa || {}, ids: d.ids || {}, perguntados: d.perguntados || {}, baselineFeito: !!d.baselineFeito };
}

// Produtos vendidos nos últimos 90 dias sem "pessoas" configurado, do que mais fatura pro que menos.
async function listarPendentesPessoas() {
  const { mapa } = await lerDocPessoas();
  const desde = dAdd(hojeCuiaba(), -90);
  const snap = await db.collection("primus_vendas")
    .where(FieldPath.documentId(), ">=", desde)
    .select("produtos")
    .get();
  const agg = {};
  snap.forEach((d) => {
    ((d.data() || {}).produtos || []).forEach((p) => {
      const nome = normProd(p.nome);
      if (!nome || nome in mapa) return;
      const a = agg[nome] || (agg[nome] = { nome, qtd: 0, total: 0 });
      a.qtd += Number(p.qtd) || 0;
      a.total += Number(p.total) || 0;
    });
  });
  return Object.values(agg).sort((a, b) => b.total - a.total);
}

function tecladoValores(id, modo) {
  return [VALORES_PESSOAS.map((v) => ({ text: String(v), callback_data: `pp:${v}:${id}:${modo}` }))];
}

async function enviarOuEditar(token, chat, mid, texto, teclado) {
  const base = { chat_id: chat, parse_mode: "HTML", text: texto };
  if (teclado) base.reply_markup = { inline_keyboard: teclado };
  if (mid) await tgApi(token, "editMessageText", { ...base, message_id: mid });
  else await tgApi(token, "sendMessage", base);
}

// Fluxo /pessoas: mostra o próximo pendente (ou fecha a arrumação).
async function mostrarProximoPendente(token, chat, mid) {
  const pend = await listarPendentesPessoas();
  if (!pend.length) {
    await REF_PESSOAS().set({ baselineFeito: true }, { merge: true });
    await enviarOuEditar(token, chat, mid,
      "✅ <b>Todos os produtos vendidos nos últimos 90 dias estão configurados.</b>\n" +
      "Daqui pra frente, quando aparecer produto novo no PDV, eu pergunto aqui.");
    return;
  }
  const p = pend[0];
  const id = idProduto(p.nome);
  await REF_PESSOAS().set({ ids: { [id]: p.nome } }, { merge: true });
  const teclado = tecladoValores(id, "a");
  if (pend.length > 1) teclado.push([{ text: `Zerar os ${pend.length} restantes`, callback_data: "pz" }]);
  await enviarOuEditar(token, chat, mid,
    `🍽 <b>${escHtml(p.nome)}</b>\n` +
    `${Math.round(p.qtd)} vendidos · ${brl(p.total)} nos últimos 90 dias\n\n` +
    "Quantas pessoas esse produto serve?\n<i>0 = bebida, sorvete, sobremesa, descartável, acompanhamento</i>\n" +
    `<i>Faltam ${pend.length}.</i>`, teclado);
}

async function tratarCliquePessoas(cb, token) {
  const dado = cb.data || "";
  const chat = String(cb.message.chat.id);
  const mid = cb.message.message_id;

  if (dado === "pz") {
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id });
    const pend = await listarPendentesPessoas();
    const lista = pend.slice(0, 25).map((p) => `• ${escHtml(p.nome)}`).join("\n");
    await enviarOuEditar(token, chat, mid,
      `⚠️ Vou colocar <b>0 pessoas</b> em ${pend.length} produto(s):\n${lista}` +
      (pend.length > 25 ? `\n… e mais ${pend.length - 25}` : "") +
      "\n\nTem algum prato aí no meio? Se tiver, volte e configure ele antes.",
      [[{ text: "Sim, zerar todos", callback_data: "pzs" }, { text: "Voltar", callback_data: "pp:-:-:a" }]]);
    return;
  }

  if (dado === "pzs") {
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: "Zerando..." });
    const pend = await listarPendentesPessoas();
    const mapa = {};
    pend.forEach((p) => { mapa[p.nome] = 0; });
    await REF_PESSOAS().set({ mapa, baselineFeito: true }, { merge: true });
    await enviarOuEditar(token, chat, mid,
      `✅ ${pend.length} produto(s) ficaram com 0 pessoas.\n` +
      "Arrumação feita! Daqui pra frente, produto novo no PDV eu pergunto aqui.");
    return;
  }

  if (dado.startsWith("pc:")) {   // corrigir um produto já respondido
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id });
    const id = dado.slice(3);
    const { ids, mapa } = await lerDocPessoas();
    const nome = ids[id];
    if (!nome) return;
    await enviarOuEditar(token, chat, mid,
      `✏️ <b>${escHtml(nome)}</b> (hoje: ${nome in mapa ? mapa[nome] : "—"})\nQuantas pessoas esse produto serve?`,
      tecladoValores(id, "n"));
    return;
  }

  // pp:<valor>:<id>:<modo>
  const [, valor, id, modo] = dado.split(":");
  if (valor === "-") {   // "Voltar" da confirmação de zerar
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id });
    await mostrarProximoPendente(token, chat, mid);
    return;
  }
  const { ids } = await lerDocPessoas();
  const nome = ids[id];
  const v = Number(valor);
  if (!nome || !isFinite(v)) {
    await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: "Botão expirado. Mande /pessoas de novo." });
    return;
  }
  await REF_PESSOAS().set({ mapa: { [nome]: v }, perguntados: { [nome]: true } }, { merge: true });
  await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: `${nome} = ${v}` });
  if (modo === "a") {
    await mostrarProximoPendente(token, chat, mid);
  } else {
    await enviarOuEditar(token, chat, mid,
      `✅ <b>${escHtml(nome)}</b> = ${v} pessoa${v === 1 ? "" : "s"}`,
      [[{ text: "corrigir", callback_data: `pc:${id}` }]]);
  }
}

// Disparado quando as vendas de um dia são gravadas. Só olha dias recentes (o
// lote de histórico não pergunta nada) e só depois da arrumação inicial.
async function perguntarProdutosNovos(dia, vendasDia, token, chatDono) {
  if (!token || !chatDono) return;
  if (dia < dAdd(hojeCuiaba(), -3)) return;
  const { mapa, perguntados, baselineFeito } = await lerDocPessoas();
  if (!baselineFeito) return;
  const novos = [...new Set(((vendasDia.produtos) || []).map((p) => normProd(p.nome)))]
    .filter((n) => n && !(n in mapa) && !perguntados[n]);
  if (!novos.length) return;

  const ids = {}, marcados = {};
  novos.forEach((n) => { ids[idProduto(n)] = n; marcados[n] = true; });
  await REF_PESSOAS().set({ ids, perguntados: marcados }, { merge: true });

  for (const nome of novos.slice(0, 10)) {
    await enviarOuEditar(token, String(chatDono), null,
      `🆕 <b>Produto novo no PDV:</b> ${escHtml(nome)}\nQuantas pessoas ele serve?\n` +
      "<i>0 = bebida, sorvete, sobremesa, descartável, acompanhamento</i>",
      tecladoValores(idProduto(nome), "n"));
  }
}

// ===== PREVISÃO — FASE 2: clima histórico, dias parecidos, eventos e leitura =====

// ---------- clima real 11h–15h de cada dia (cache em primus_clima/{dia}) ----------
// Open-Meteo: dias com mais de 7 dias vêm do arquivo histórico (archive-api);
// os da última semana, do endpoint de previsão (que também devolve o passado recente).
function resumirHorasClima(hourly) {
  const porDia = {};
  (hourly.time || []).forEach((t, i) => {
    const d = String(t).slice(0, 10), h = Number(String(t).slice(11, 13));
    if (!HORAS_ATENDIMENTO.includes(h)) return;
    const x = porDia[d] || (porDia[d] = { tMax: -99, mm: 0 });
    x.tMax = Math.max(x.tMax, Number(hourly.temperature_2m[i]));
    x.mm += Number(hourly.precipitation[i]) || 0;
  });
  Object.values(porDia).forEach((x) => { x.tMax = Math.round(x.tMax); x.mm = Math.round(x.mm * 10) / 10; x.chuva = x.mm >= 0.5; });
  return porDia;
}

async function buscarClimaPeriodo(base, ini, fim) {
  const url = `${base}?latitude=${CUIABA.lat}&longitude=${CUIABA.lon}&timezone=America%2FCuiaba` +
    `&hourly=temperature_2m,precipitation&start_date=${ini}&end_date=${fim}`;
  return resumirHorasClima((await buscarJson(url)).hourly || {});
}

const _climaTentado = {};
async function garantirClimaHistorico(datas) {
  const col = db.collection("primus_clima");
  const cache = {};
  if (!datas.length) return cache;
  const snap = await col.where(FieldPath.documentId(), ">=", datas[0]).get();
  snap.forEach((d) => { cache[d.id] = d.data(); });

  // Dia que o Open-Meteo não devolveu não é pedido de novo nesta instância por 30 min
  // (senão cada previsão baixava 2 anos de clima de novo).
  const faltam = datas.filter((d) => !cache[d] && !(_climaTentado[d] && Date.now() - _climaTentado[d] < 1800000));
  if (!faltam.length) return cache;
  faltam.forEach((d) => { _climaTentado[d] = Date.now(); });
  const corte = dAdd(hojeCuiaba(), -7);
  const antigos = faltam.filter((d) => d < corte);
  const recentes = faltam.filter((d) => d >= corte);
  const novos = {};
  try {
    if (antigos.length) Object.assign(novos, await buscarClimaPeriodo("https://archive-api.open-meteo.com/v1/archive", antigos[0], antigos[antigos.length - 1]));
    if (recentes.length) Object.assign(novos, await buscarClimaPeriodo("https://api.open-meteo.com/v1/forecast", recentes[0], recentes[recentes.length - 1]));
  } catch (e) {
    console.error("[clima histórico] falhou (tenta de novo amanhã):", e.message);
  }
  const gravar = faltam.filter((d) => novos[d]);
  for (let i = 0; i < gravar.length; i += 400) {
    const batch = db.batch();
    gravar.slice(i, i + 400).forEach((d) => batch.set(col.doc(d), novos[d]));
    await batch.commit();
  }
  if (gravar.length) console.log(`[clima histórico] ${gravar.length} dia(s) gravado(s)`);
  gravar.forEach((d) => { cache[d] = novos[d]; });
  return cache;
}

// ---------- dias parecidos ----------
// Candidatos: mesmo dia da semana fora de feriado (ou, se hoje é feriado, outros
// feriados). Parecença: chuva igual pesa mais; depois temperatura; dias recentes
// valem mais (o restaurante muda com o tempo).
function percentil(arr, p) {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return 0;
  const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return a[lo] + (a[hi] - a[lo]) * (i - lo);
}

function blocoDiasParecidos({ dia, dow, feriado, climaHoje, hist, climaHist, todosFeriados, efeitoVespera, efeitoAtipico }) {
  if (!climaHoje) return null;
  const chuvaHoje = climaHoje.probMax >= 50 || climaHoje.mm >= 1;
  const tHoje = climaHoje.tMax;
  const tipo = (d) => (feriado ? !!todosFeriados[d] : dDow(d) === dow && !todosFeriados[d]);
  const vespHoje = !feriado && !!vesperaDe(dia, todosFeriados);
  const faseHoje = faseMes(dia);

  // "Média da época" de um dia: média dos mesmos dias da semana (sem feriado)
  // nas 8 semanas anteriores. Serve pra comparar comportamento, não patamar:
  // uma quinta de 2024 que vendeu 30% abaixo da época vale tanto quanto uma de 2026.
  const datasOrd = Object.keys(hist).sort();
  const cacheBase = {};
  const baseDe = (d) => {
    if (d in cacheBase) return cacheBase[d];
    const ini = dAdd(d, -56), w = dDow(d);
    const vals = datasOrd.filter((x) => x >= ini && x < d && dDow(x) === w && !todosFeriados[x]).map((x) => hist[x].total);
    return (cacheBase[d] = vals.length >= 3 ? media(vals) : null);
  };
  const razao = (d) => { const b = baseDe(d); return b ? hist[d].total / b : null; };

  // Patamar de hoje: média das últimas 8 do mesmo dia da semana (sem feriado)
  const ultimas = datasOrd.filter((x) => x < dia && dDow(x) === dow && !todosFeriados[x]).slice(-8);
  if (ultimas.length < 3) return null;
  const baseHoje = media(ultimas.map((x) => hist[x].total));

  // Dia que vendeu menos de 35% ou mais de 2,5x da sua época é anormal (fechou cedo, problema no sistema...):
  // não serve de "dia parecido" nem pro efeito chuva. Se o dono souber o motivo, marca com /atipico.
  const normalRazao = (d) => { const r = razao(d); return r !== null && r >= 0.35 && r <= 2.5; };
  const candidatos = Object.keys(hist).filter((d) => d < dia && tipo(d) && climaHist[d] && normalRazao(d));
  if (candidatos.length < 3) return null;

  const idadeAnos = (d) => (dParse(dia) - dParse(d)) / (365 * 86400000);
  const score = (d) => {
    const c = climaHist[d];
    return (c.chuva !== chuvaHoje ? 3 : 0) + Math.abs(c.tMax - tHoje) / 3 +
      (!feriado && !!vesperaDe(d, todosFeriados) !== vespHoje ? 3 : 0) +   // véspera de feriado pesa como chuva
      (faseMes(d) !== faseHoje ? 1 : 0) +                                    // fase do mês (ciclo do salário)
      idadeAnos(d) * 0.3;                                                    // idade quase não pesa: só desempata
  };
  const ordenados = candidatos.sort((a, b) => score(a) - score(b));
  const top = ordenados.slice(0, 5);
  // Véspera com poucos exemplos: dias normais que entram na faixa são ajustados pelo efeito véspera medido.
  const ajustarVesp = vespHoje && efeitoVespera !== null && efeitoVespera !== undefined;
  const faixaBase = ordenados.slice(0, 8).map((d) =>
    baseHoje * razao(d) * (ajustarVesp && !vesperaDe(d, todosFeriados) ? 1 + efeitoVespera : 1) *
    (efeitoAtipico !== null && efeitoAtipico !== undefined ? 1 + efeitoAtipico : 1));

  const rotTipo = feriado ? "feriados" : `${DIAS_SEMANA_LONGO[dow]}s${vespHoje ? " antes de feriado" : ""}`;
  const pct = (r) => { const p = Math.round((r - 1) * 100); return p === 0 ? "na média" : `${p > 0 ? "+" : ""}${p}%`; };
  const linhas = top.map((d) => {
    const c = climaHist[d], h = hist[d];
    return `• ${DIAS_SEMANA_LONGO[dDow(d)].slice(0, 3)} ${dBRAno(d)} · ${c.tMax}°C ${c.chuva ? "🌧" : "☀️"} · ${brl(h.total)} <b>(${pct(razao(d))})</b>` +
      (todosFeriados[d] ? ` 🎉` : "") + (!feriado && vesperaDe(d, todosFeriados) ? ` 📅` : "");
  });
  const faixa = { min: Math.round(percentil(faixaBase, 0.25)), max: Math.round(percentil(faixaBase, 0.75)) };
  let txt = `🔁 <b>Dias parecidos</b> <i>(${rotTipo}, ${chuvaHoje ? "com chuva" : "sem chuva"}, ~${tHoje}°C)</i>\n` +
    `<i>% = quanto o dia vendeu em relação ${feriado ? "aos dias normais (mesmo dia da semana)" : (masc(dow) ? "aos " : "às ") + DIAS_SEMANA_LONGO[dow] + "s"} daquela época</i>\n${linhas.join("\n")}` +
    `\n🎯 <b>Faixa provável: ${brl(faixa.min)} a ${brl(faixa.max)}</b>` +
    `\n<i>(média atual ${feriado || masc(dow) ? "dos" : "das"} ${DIAS_SEMANA_LONGO[dow]}s ${brl(baseHoje)} × desempenho dos dias parecidos` +
    (ajustarVesp ? `; ajustada pela véspera: ${Math.round(efeitoVespera * 100)}%` : "") +
    (efeitoAtipico !== null && efeitoAtipico !== undefined ? `; ajustada pelo dia atípico: ${Math.round(efeitoAtipico * 100)}%` : "") + `)</i>`;

  // Efeito chuva: todo o histórico desse dia da semana, comparando desempenho relativo
  const doDia = Object.keys(hist).filter((d) => d < dia && dDow(d) === dow && !todosFeriados[d] && climaHist[d] && normalRazao(d));
  const comChuva = doDia.filter((d) => climaHist[d].chuva).map(razao);
  const semChuva = doDia.filter((d) => !climaHist[d].chuva).map(razao);
  if (comChuva.length >= 3 && semChuva.length >= 3) {
    const ef = media(comChuva) / media(semChuva) - 1;
    txt += `\n☔ ${masc(dow) ? "Nos" : "Nas"} ${DIAS_SEMANA_LONGO[dow]}s com chuva no almoço a venda fica <b>${Math.round(Math.abs(ef) * 100)}% ${ef < 0 ? "abaixo" : "acima"}</b>` +
      ` <i>(${comChuva.length} com chuva × ${semChuva.length} sem, desde ${dBRAno(doDia.sort()[0])})</i>`;
  }
  return { texto: txt, faixa };
}

// ---------- eventos + leitura (Claude com busca na web) ----------
const MODELO_CLAUDE = "claude-sonnet-5-5";

// Acha o JSON da resposta mesmo com texto em volta: tenta os blocos ```json (do último
// pro primeiro) e depois cada objeto {...} balanceado. Devolve o 1º com eventos/leitura.
function extrairJson(texto) {
  const candidatos = [];
  const cercas = [...String(texto).matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  candidatos.push(...cercas.reverse());
  const t = String(texto);
  for (let i = t.lastIndexOf("{"); i >= 0; i = t.lastIndexOf("{", i - 1)) {
    let prof = 0, emTexto = false, esc = false;
    for (let k = i; k < t.length; k++) {
      const ch = t[k];
      if (emTexto) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') emTexto = false; continue; }
      if (ch === '"') emTexto = true;
      else if (ch === "{") prof++;
      else if (ch === "}" && --prof === 0) { candidatos.push(t.slice(i, k + 1)); break; }
    }
    if (i === 0) break;
  }
  for (const c of candidatos) {
    for (const tentativa of [c, c.replace(/,\s*([}\]])/g, "$1")]) {
      try {
        const j = JSON.parse(tentativa);
        if (j && typeof j === "object" && ("eventos" in j || "leitura" in j)) return j;
      } catch (_) { /* tenta o próximo */ }
    }
  }
  throw new Error("sem JSON válido");
}

async function chamarClaude(apiKey, prompt, comBusca = true, prazo = Date.now() + 150000) {
  const tools = comBusca ? [{ type: "web_search_20250305", name: "web_search", max_uses: 4,
    user_location: { type: "approximate", city: "Cuiabá", region: "Mato Grosso", country: "BR", timezone: "America/Cuiaba" } }] : undefined;
  const messages = [{ role: "user", content: prompt }];
  let uso = { entrada: 0, saida: 0, buscas: 0 };
  for (let volta = 0; volta < 3; volta++) {
    // Prazo total: a previsão nunca pode passar do tempo da função (senão ela morre e não chega nada)
    const resta = prazo - Date.now();
    if (resta < 8000) throw new Error("sem tempo pra esperar o Claude");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(Math.min(150000, resta)),
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODELO_CLAUDE, max_tokens: 4000, ...(tools ? { tools } : {}), messages }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`API do Claude ${r.status}: ${(j.error && j.error.message) || "erro"}`);
    uso.entrada += (j.usage && j.usage.input_tokens) || 0;
    uso.saida += (j.usage && j.usage.output_tokens) || 0;
    uso.buscas += (j.usage && j.usage.server_tool_use && j.usage.server_tool_use.web_search_requests) || 0;
    if (j.stop_reason === "pause_turn") {   // busca longa: devolve o turno e deixa continuar
      messages.push({ role: "assistant", content: j.content });
      continue;
    }
    const texto = (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { texto, uso };
  }
  throw new Error("a busca não terminou a tempo");
}

async function eventosELeitura(dia, fatos, apiKey, usarCache) {
  const ref = db.collection("primus_previsoes").doc(dia);
  // Cache só vale se os números do dia forem os mesmos de quando a leitura foi escrita;
  // se o clima, a faixa ou o histórico mudaram, escreve de novo (senão a leitura contradiz o resto).
  const chaveFatos = require("crypto").createHash("sha1").update(fatos).digest("hex").slice(0, 12);
  if (usarCache) {
    const s = await ref.get();
    if (s.exists && s.data().ia && s.data().iaFatos === chaveFatos) return s.data().ia;
  }
  const dow = dDow(dia);
  const prompt =
`Você ajuda o dono da Primus Peixaria: restaurante de peixes no bairro São Gonçalo Beira Rio, em Cuiabá-MT. Atende só no almoço (11h às 15h), de quarta a domingo e feriados, e tem estacionamento próprio.
Data analisada: ${DIAS_SEMANA_LONGO[dow]}, ${dBRAno(dia)}.

TAREFA 1 — Pesquise na web eventos em Cuiabá e Várzea Grande NESSA data que possam afetar o movimento do almoço (pra mais ou pra menos). PRIORIDADE: eventos no Hotel Fazenda Mato Grosso (congressos, convenções, encontros de empresas, feiras, formaturas, casamentos) — fica perto da Primus e traz muita gente de fora de passagem por Cuiabá, que vira cliente; inclua também eventos que durem vários dias e estejam acontecendo nessa data, com impacto "positivo". Depois: jogos na Arena Pantanal, shows, feiras, festas e eventos no São Gonçalo Beira Rio e na Orla do Porto, corridas de rua, interdições de vias, grandes eventos religiosos, provas e concursos (ENEM etc.), pontos facultativos. Ignore eventos noturnos que não mexem com o almoço, a não ser que fechem ruas. Inclua só eventos confirmados pra essa data. Se não achar nada relevante, devolva a lista vazia — não invente.

TAREFA 2 — Escreva a leitura do dia em 3 a 6 tópicos curtos (uma ideia por tópico, uma frase cada, tom direto, de dono pra dono), juntando os fatos abaixo e os eventos encontrados. Use SOMENTE os números que estão nos fatos; não crie números novos nem porcentagens novas.

FATOS DO DIA:
${fatos}

Seja breve fora do JSON (no máximo 2 frases sobre a pesquisa). No final da resposta, devolva APENAS este JSON (sem texto depois):
\`\`\`json
{"eventos":[{"nome":"","quando":"","local":"","impacto":"positivo|negativo|neutro","motivo":""}],"leitura":["tópico 1","tópico 2"]}
\`\`\``;

  const uso = { entrada: 0, saida: 0, buscas: 0 };
  const somar = (u) => { uso.entrada += u.entrada; uso.saida += u.saida; uso.buscas += u.buscas; };
  const normalizar = (j) => ({ eventos: Array.isArray(j.eventos) ? j.eventos.slice(0, 6) : [],
    leitura: Array.isArray(j.leitura) ? j.leitura.map(String).filter(Boolean) : String(j.leitura || "") });
  let ia = null, bruto = "";
  const t0 = Date.now();   // orçamento: busca até 150s, reorganizar até 190s, leitura sem eventos até 230s

  // 1) busca + leitura
  try {
    const r = await chamarClaude(apiKey, prompt, true, t0 + 150000);
    somar(r.uso); bruto = r.texto;
    ia = normalizar(extrairJson(r.texto));
  } catch (e) {
    console.error(`[Claude ${dia}] 1ª tentativa falhou:`, e.message, bruto ? `| início: ${bruto.slice(0, 300)}` : "");
  }
  // 2) veio fora do formato: só reorganiza o que já foi pesquisado (sem nova busca)
  if (!ia && bruto) {
    try {
      const r = await chamarClaude(apiKey,
        `Reorganize o texto abaixo (pesquisa de eventos e leitura do dia de um restaurante) em APENAS este JSON, sem nenhum texto fora dele:\n` +
        `{"eventos":[{"nome":"","quando":"","local":"","impacto":"positivo|negativo|neutro","motivo":""}],"leitura":["tópico 1","tópico 2"]}\n` +
        `Se o texto não tiver leitura, escreva 3 a 6 tópicos curtos usando só estes fatos:\n${fatos}\n\nTEXTO:\n${bruto.slice(-6000)}`, false, t0 + 190000);
      somar(r.uso);
      ia = normalizar(extrairJson(r.texto));
    } catch (e) {
      console.error(`[Claude ${dia}] reorganizar falhou:`, e.message);
    }
  }
  // 3) busca falhou de vez: avisa que não viu os eventos e escreve a leitura só com os números
  if (!ia) {
    let leitura = [];
    try {
      const r = await chamarClaude(apiKey,
        `Você ajuda o dono da Primus Peixaria (restaurante de peixes em Cuiabá, só almoço). Escreva a leitura do dia em 3 a 6 tópicos curtos, ` +
        `tom direto de dono pra dono, usando SOMENTE os números destes fatos (não crie números). Não comente eventos da cidade.\n` +
        `Responda APENAS com o JSON {"leitura":["tópico 1","tópico 2"]}\n\nFATOS:\n${fatos}`, false, Math.max(t0 + 230000, Date.now() + 40000));
      somar(r.uso);
      leitura = normalizar(extrairJson(r.texto)).leitura;
    } catch (e) {
      console.error(`[Claude ${dia}] leitura sem eventos falhou:`, e.message);
    }
    ia = { eventos: null, leitura };
  }

  // Só guarda no cache quando os eventos vieram (falha não fica salva: o próximo /previsao tenta de novo)
  const { FieldValue } = require("firebase-admin/firestore");
  const usoSomado = { entrada: FieldValue.increment(uso.entrada), saida: FieldValue.increment(uso.saida), buscas: FieldValue.increment(uso.buscas) };
  await ref.set({ ...(ia.eventos !== null ? { ia, iaFatos: chaveFatos } : {}), uso: usoSomado, modelo: MODELO_CLAUDE, geradoEm: new Date().toISOString() }, { merge: true });
  console.log(`[Claude ${dia}] entrada ${uso.entrada} · saída ${uso.saida} · buscas ${uso.buscas}${ia.eventos === null ? " · SEM eventos" : ""}`);
  return ia;
}

// Leitura em tópicos: aceita lista (formato novo) ou texto corrido (cache antigo),
// que é quebrado em frases — sem quebrar "R$ 42.885" nem "08/11".
function topicosLeitura(leitura) {
  if (Array.isArray(leitura)) return leitura.map((t) => String(t).trim()).filter(Boolean);
  return String(leitura || "").split(/(?<=[.!?])\s+(?=[A-ZÀ-Ú])/).map((t) => t.trim()).filter(Boolean);
}

function blocoEventosLeitura(ia) {
  const cor = { positivo: "🟢", negativo: "🔴" };
  if (ia.eventos === null) {
    const topicos = topicosLeitura(ia.leitura);
    return "🎉 <b>Eventos na cidade</b>\n<i>Não consegui verificar os eventos hoje. Se souber de algo na cidade, considere na leitura.</i>" +
      (topicos.length ? `\n\n🧠 <b>Leitura do dia</b>\n${topicos.map((t) => `• ${escHtml(t)}`).join("\n")}` : "");
  }
  const ev = (ia.eventos || []).filter((e) => e && e.nome);
  const linhasEv = ev.length
    ? ev.map((e) => `${cor[e.impacto] || "⚪"} <b>${escHtml(e.nome)}</b>` +
        (e.quando ? ` · ${escHtml(e.quando)}` : "") + (e.local ? ` · ${escHtml(e.local)}` : "") +
        (e.motivo ? `\n   <i>${escHtml(e.motivo)}</i>` : "")).join("\n")
    : "Nenhum evento relevante encontrado pra essa data.";
  const topicos = topicosLeitura(ia.leitura);
  return `🎉 <b>Eventos na cidade</b>\n${linhasEv}` +
    (topicos.length ? `\n\n🧠 <b>Leitura do dia</b>\n${topicos.map((t) => `• ${escHtml(t)}`).join("\n")}` : "");
}

// ===== PRIMUS PREVISÃO: WEBHOOK (bot separado) =====
// 🌤 Previsão / /previsao [dd/mm] · /pessoas · botões de pessoas por produto · /meuid.
// Quem pode usar: a mesma lista do painel (Usuarios -> Telegram); vazia -> só o dono.
// Cada pessoa precisa dar /start neste bot uma vez pra poder receber a previsão das 7h.
async function tratarUpdatePrevisao(upd, token, chatPadrao) {
  const cb = upd.callback_query;
  const msg = upd.message;
  const chat = String((cb ? (cb.message && cb.message.chat && cb.message.chat.id) : (msg && msg.chat && msg.chat.id)) || "");
  if (!chat) return;
  const texto = ((msg && msg.text) || "").trim();

  if (/^\/meuid(@\w+)?$/i.test(texto)) {
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: `🆔 Seu chat id: <code>${chat}</code>` });
    return;
  }
  const autorizados = await chatsAutorizados(chatPadrao);
  if (!autorizados.has(chat)) {
    if (cb) await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: "Você não está autorizado." });
    else await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `🔒 Você ainda não tem acesso.\n🆔 Seu chat id: <code>${chat}</code>\nPeça pro gestor cadastrar no Primus Pro (Usuários → Telegram).` });
    console.log(`[previsao bot] chat nao autorizado: ${chat}`);
    return;
  }

  if (cb) {
    if (/^p[pzc]/.test(cb.data || "")) await tratarCliquePessoas(cb, token);
    else await tgApi(token, "answerCallbackQuery", { callback_query_id: cb.id });
    return;
  }

  if (/^\/pessoas(@\w+)?$/i.test(texto)) {
    await mostrarProximoPendente(token, chat, null);
    return;
  }

  // /atipico 25/10/26 lei seca · /normal 25/10/26 · /atipicos
  const mAt = texto.match(/^\/(atipico|normal)(?:@\w+)?\s+(\S+)\s*(.*)$/i);
  if (mAt) {
    const d = resolverDiaPrevisao(mAt[2]);
    const motivo = mAt[3].trim();
    if (!d || (mAt[1].toLowerCase() === "atipico" && !motivo)) {
      await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
        text: "\u2753 Use <code>/atipico 25/10/26 lei seca</code> ou <code>/normal 25/10/26</code>." });
      return;
    }
    const valor = mAt[1].toLowerCase() === "atipico" ? motivo.slice(0, 80) : false;
    await REF_ATIPICOS().set({ mapa: { [d]: valor } }, { merge: true });
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: valor ? `⚠️ <b>${dBRAno(d)}</b> marcado como atípico (${escHtml(valor)}). Não entra mais nas comparações.`
        : `✅ <b>${dBRAno(d)}</b> volta a contar como dia normal nas comparações.` });
    return;
  }
  if (/^\/atipicos(@\w+)?$/i.test(texto)) {
    const at = await lerDiasAtipicos();
    // agrupa dias seguidos com o mesmo motivo (pandemia vira uma linha só)
    const ls = [];
    const ds = Object.keys(at).sort();
    for (let i = 0; i < ds.length; i++) {
      let j = i;
      while (j + 1 < ds.length && at[ds[j + 1]] === at[ds[i]] && dAdd(ds[j], 1) === ds[j + 1]) j++;
      ls.push(j > i ? `• ${dBRAno(ds[i])} a ${dBRAno(ds[j])} — ${escHtml(at[ds[i]])}`
        : `• ${DIAS_SEMANA_LONGO[dDow(ds[i])].slice(0, 3)} ${dBRAno(ds[i])} — ${escHtml(at[ds[i]])}`);
      i = j;
    }
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `⚠️ <b>Dias atípicos</b> (fora das comparações)\n${ls.join("\n") || "nenhum"}` +
        `\n\n<i>Marcar: /atipico 25/10/26 motivo · Desmarcar: /normal 25/10/26</i>` });
    return;
  }

  if (/^\/semana(@\w+)?$/i.test(texto) || texto === BOTAO_SEMANA) {
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: "⏳ Montando a semana..." });
    let txt;
    // Semana = segunda a domingo. No domingo mostra a semana que vem; nos outros dias, a semana atual.
    const hj = hojeCuiaba(), dw = dDow(hj);
    const segunda = dw === 0 ? dAdd(hj, 1) : dAdd(hj, 1 - dw);
    try { txt = await montarSemana(segunda); }
    catch (e) { console.error("[semana] erro:", e); txt = `❌ Erro: ${escHtml(String(e.message || e).slice(0, 200))}`; }
    await enviarTelegramPara(token, chat, txt);
    return;
  }
  const mPrev = texto.match(/^\/previsao(?:@\w+)?\s*(.*)$/i);
  if (texto === BOTAO_PREVISAO || mPrev) {
    const dia = resolverDiaPrevisao(mPrev ? mPrev[1] : "");
    if (!dia) {
      await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
        text: "\u2753 Use <code>/previsao</code> (hoje) ou <code>/previsao 22/11</code>." });
      return;
    }
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `⏳ Montando a previsão de <b>${dBR(dia)}</b> (a busca de eventos leva uns 30s)...` });
    let resposta;
    try {
      let apiKey = "";
      try { apiKey = ANTHROPIC_API_KEY.value(); } catch (_) { /* sem chave: sai sem eventos */ }
      resposta = (await montarPrevisao(dia, true, { apiKey, usarCache: true })).texto;
    } catch (e) {
      console.error(`[previsao ${dia}] erro:`, e);
      resposta = `\u274c Erro ao montar a previs\u00e3o: ${escHtml(String(e.message || e).slice(0, 200))}`;
    }
    await enviarTelegramPara(token, chat, resposta);
    return;
  }

  // /start ou qualquer outra coisa: explica e (re)mostra o teclado
  await tgApi(token, "setMyCommands", { commands: [
    { command: "previsao", description: "Previsão do dia (ou /previsao 22/11)" },
    { command: "semana", description: "Faixa e garçons da semana (segunda a domingo)" },
    { command: "pessoas", description: "Quantas pessoas cada prato serve" },
    { command: "atipicos", description: "Dias fora das comparações (eleição, lei seca...)" },
    { command: "meuid", description: "Mostra o seu chat id" }] });
  await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", reply_markup: TECLADO_PREVISAO,
    text: "🌤 <b>Primus Previsão</b>\nTodo dia às 16h chega aqui a previsão do dia seguinte (quando a casa abre): clima do almoço, vendas de referência, dias parecidos, eventos na cidade e a leitura do dia.\nToque em <b>🌤 Previsão</b> pra ver a de hoje (depois das 15h, a de amanhã; ou mande <code>/previsao 22/11</code>) e em <b>🗓 Semana</b> pra faixa e garçons da semana (segunda a domingo; no domingo, a que vem). Toda segunda às 7h a semana chega sozinha." });
}

exports.telegramPrevisao = onRequest(
  { region: REGIAO, timeoutSeconds: 540, memory: "1GiB",
    secrets: [TELEGRAM_PREVISAO_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, ANTHROPIC_API_KEY] },
  async (req, res) => {
    if (req.method !== "POST") { res.status(200).send("ok"); return; }
    if (req.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET.value()) {
      res.status(403).send("forbidden"); return;
    }
    // A previsão com busca de eventos demora: se o Telegram reenviar o mesmo update, ignora.
    const updId = req.body && req.body.update_id;
    if (updId && await jaProcessado(`tgp_${updId}`)) { res.status(200).send("ok"); return; }
    try {
      await tratarUpdatePrevisao(req.body || {}, TELEGRAM_PREVISAO_TOKEN.value(), TELEGRAM_CHAT_ID.value());
    } catch (e) {
      console.error("[previsao webhook] erro:", e);
    }
    res.status(200).send("ok"); // sempre 200: senao o Telegram fica reenviando
  }
);

// ===== I.A. DA PRIMUS — analista de vendas no Telegram (só o dono) =====
// Conversa livre com o Claude, que consulta o banco por FERRAMENTAS SÓ DE LEITURA.
// As contas (somas, médias, rankings) são feitas aqui no código; o modelo interpreta.
// Memória: últimas mensagens em primus_ia_conversa/{chat} (/nova zera).
// Uso de tokens por dia em primus_ia_uso/{AAAA-MM-DD}.

const MODELO_IA = "claude-sonnet-5-5";
const IA_MAX_HISTORICO = 20;      // mensagens (pergunta + resposta) guardadas
const IA_MAX_VOLTAS = 12;         // rodadas por pergunta (a última é obrigada a responder, sem ferramenta)
const IA_MAX_DIAS = 2600;
const LIMITE_ANTIGO = "2024-03-01";  // antes disso, os dias vêm do sistema antigo (Linen)         // maior período que uma ferramenta aceita
const DIA_ISO = /^\d{4}-\d{2}-\d{2}$/;

// ---------- carga dos dias (vendas + clientes + vendedores + clima + feriado) ----------
async function carregarDiasIA(ini, fim, comProdutos = false) {
  if (!DIA_ISO.test(ini) || !DIA_ISO.test(fim)) throw new Error("datas devem ser AAAA-MM-DD");
  if (ini > fim) [ini, fim] = [fim, ini];
  if ((dParse(fim) - dParse(ini)) / 86400000 > IA_MAX_DIAS) throw new Error(`período maior que ${IA_MAX_DIAS} dias`);
  const mapa = await lerPessoasPorProduto();
  const snap = await db.collection("primus_vendas")
    .where(FieldPath.documentId(), ">=", ini).where(FieldPath.documentId(), "<=", fim)
    .select("totais", "vendedores", "vendedoresDetalhado", "produtos").get();
  const dias = [];
  snap.forEach((d) => {
    if (!DIA_ISO.test(d.id)) return;
    const v = d.data() || {};
    const total = Number((v.totais && v.totais.total) || 0);
    if (total <= 0) return;
    const c = clientesDoDia(v.produtos, mapa);
    const vend = (Array.isArray(v.vendedoresDetalhado) ? v.vendedoresDetalhado : []).filter((x) => x && !x.caixa);
    dias.push({
      data: d.id, total, itens: Number((v.totais && v.totais.qtd) || 0),
      clientes: Math.round(c.clientes), vendedores: contarVendedores(v),
      vendedoresDet: vend.map((x) => ({ nome: x.nome, total: Number(x.total) || 0, qtd: Number(x.totalQtd) || 0 })),
      produtos: comProdutos ? (v.produtos || []).map((p) => ({ nome: normProd(p.nome), qtd: Number(p.qtd) || 0, total: Number(p.total) || 0 })) : undefined,
    });
  });
  if (ini < LIMITE_ANTIGO) {
    const vistos = new Set(dias.map((x) => x.data));
    const sa = await db.collection("primus_vendas_antigo")
      .where(FieldPath.documentId(), ">=", ini).where(FieldPath.documentId(), "<=", fim).get();
    sa.forEach((d) => {
      const v = d.data() || {};
      const total = Number((v.totais && v.totais.total) || 0);
      if (v.ajuste || total <= 0 || vistos.has(d.id)) return;
      dias.push({ data: d.id, total, itens: 0, clientes: 0, vendedores: 0, vendedoresDet: [],
        produtos: comProdutos ? [] : undefined, sistema_antigo: true });
    });
  }
  dias.sort((a, b) => a.data.localeCompare(b.data));
  // clima (cache) e feriados
  let clima = {};
  try { clima = await garantirClimaHistorico(dias.map((x) => x.data)); } catch (_) { /* segue sem clima */ }
  const anos = [...new Set(dias.map((x) => Number(x.data.slice(0, 4))))];
  const fer = {};
  for (const a of [...anos, Math.max(...anos, 0) + 1]) if (a) Object.assign(fer, await feriadosDoAno(a));
  const atip = await lerDiasAtipicos();
  dias.forEach((x) => {
    x.diaSemana = DIAS_SEMANA_LONGO[dDow(x.data)];
    x.atipico = atip[x.data] || null;
    x.feriado = fer[x.data] || null;
    const v = vesperaDe(x.data, fer);
    x.vespera = v ? `${v.nome} em ${v.dias} dia(s)` : null;
    x.fase = ["1-5", "6-10", "11-20", "21-31"][faseMes(x.data)];
    const c = clima[x.data];
    x.clima = c ? { tMax: c.tMax, chuvaAlmoco: !!c.chuva, mm: c.mm } : null;
  });
  return dias;
}

const r1 = (n) => Math.round(n * 10) / 10;
const r0 = (n) => Math.round(n);
function filtrarDiaSemana(dias, diaSemana) {
  if (!diaSemana) return dias;
  const alvo = String(diaSemana).toLowerCase().slice(0, 3);
  return dias.filter((x) => x.diaSemana.slice(0, 3) === alvo);
}
function resumoGrupo(ds) {
  const comCli = ds.filter((x) => x.clientes > 0);
  const comVend = ds.filter((x) => x.vendedores > 0);
  const fat = ds.reduce((s, x) => s + x.total, 0);
  const cli = comCli.reduce((s, x) => s + x.clientes, 0);
  return {
    dias: ds.length, faturamento_total: r0(fat), faturamento_medio_dia: r0(fat / (ds.length || 1)),
    clientes_medio_dia: comCli.length ? r0(cli / comCli.length) : null,
    ticket_medio_pessoa: cli ? r0(comCli.reduce((s, x) => s + x.total, 0) / cli) : null,
    vendedores_medio: comVend.length ? r1(media(comVend.map((x) => x.vendedores))) : null,
    clientes_por_vendedor: comVend.filter((x) => x.clientes).length
      ? r1(media(comVend.filter((x) => x.clientes).map((x) => x.clientes / x.vendedores))) : null,
    faturamento_por_vendedor: comVend.length ? r0(media(comVend.map((x) => x.total / x.vendedores))) : null,
  };
}

// ---------- ferramentas ----------
const FERRAMENTAS_IA = [
  { name: "resumo_periodo",
    description: "Resumo de vendas de um período, agrupado por dia, semana, mês ou dia da semana. Traz dias abertos, faturamento total e médio por dia, clientes estimados, ticket por pessoa, vendedores médios, clientes por vendedor e faturamento por vendedor.",
    input_schema: { type: "object", properties: {
      inicio: { type: "string", description: "AAAA-MM-DD" }, fim: { type: "string", description: "AAAA-MM-DD" },
      agrupar: { type: "string", enum: ["total", "dia", "semana", "mes", "dia_semana"] },
      dia_semana: { type: "string", description: "opcional: filtra um dia da semana (ex.: domingo)" } },
      required: ["inicio", "fim"] } },
  { name: "comparar_periodos",
    description: "Compara dois períodos (A e B) com os mesmos indicadores do resumo e a variação percentual de B sobre A. Use pra 'novembro deste ano x do ano passado', 'esta semana x a anterior' etc.",
    input_schema: { type: "object", properties: {
      a_inicio: { type: "string" }, a_fim: { type: "string" }, b_inicio: { type: "string" }, b_fim: { type: "string" },
      dia_semana: { type: "string", description: "opcional: compara só esse dia da semana" } },
      required: ["a_inicio", "a_fim", "b_inicio", "b_fim"] } },
  { name: "ranking_produtos",
    description: "Ranking de produtos vendidos no período (quantidade, faturamento, participação). Opcionalmente compara com um período anterior de referência e mostra quem mais cresceu/caiu.",
    input_schema: { type: "object", properties: {
      inicio: { type: "string" }, fim: { type: "string" },
      ordem: { type: "string", enum: ["faturamento", "quantidade", "crescimento"] },
      limite: { type: "integer", description: "padrão 15" },
      ref_inicio: { type: "string", description: "opcional: início do período de comparação" },
      ref_fim: { type: "string", description: "opcional: fim do período de comparação" },
      busca: { type: "string", description: "opcional: filtra produtos que contenham esse texto" } },
      required: ["inicio", "fim"] } },
  { name: "analise_vendedores",
    description: "Agrupa os dias pela quantidade de vendedores escalados (dentro do mesmo dia da semana, se informado) e mostra, pra cada quantidade: nº de dias, faturamento médio, clientes médios, clientes por vendedor e faturamento por vendedor. Serve pra discutir se vale escalar mais ou menos gente (saturação da equipe).",
    input_schema: { type: "object", properties: {
      inicio: { type: "string" }, fim: { type: "string" },
      dia_semana: { type: "string", description: "recomendado: comparar só o mesmo dia da semana" },
      sem_feriados: { type: "boolean", description: "padrão true" } },
      required: ["inicio", "fim"] } },
  { name: "desempenho_vendedores",
    description: "Desempenho de cada vendedor (garçom) no período: dias trabalhados, faturamento total e médio por dia, itens por dia, e a média do dia quando ele trabalhou.",
    input_schema: { type: "object", properties: {
      inicio: { type: "string" }, fim: { type: "string" }, dia_semana: { type: "string" } },
      required: ["inicio", "fim"] } },
  { name: "dias_detalhe",
    description: "Lista dia a dia (máx. 120 dias): data, dia da semana, feriado, faturamento, clientes, vendedores, temperatura máxima e chuva no almoço (11h–15h).",
    input_schema: { type: "object", properties: {
      inicio: { type: "string" }, fim: { type: "string" }, dia_semana: { type: "string" } },
      required: ["inicio", "fim"] } },
  { name: "comparar_tipos_de_dia",
    description: "Testa hipóteses comparando grupos de dias do mesmo dia da semana (sem feriados): 'vespera' (dia imediatamente antes de feriado x dias normais; 24/12 e 31/12 contam como feriado), 'fase_mes' (dias 1-5, 6-10, 11-20, 21-31: ciclo do salário), 'chuva' (com x sem chuva no almoço), 'tendencia' (últimas 3, 4-8 e 9-16 ocorrências) e 'ano' (por ano). Traz os indicadores do resumo por grupo e exemplos de datas.",
    input_schema: { type: "object", properties: {
      criterio: { type: "string", enum: ["vespera", "fase_mes", "chuva", "tendencia", "ano"] },
      dia_semana: { type: "string", description: "recomendado (ex.: quarta)" },
      inicio: { type: "string", description: "padrão: 2024-06-01" }, fim: { type: "string", description: "padrão: ontem" } },
      required: ["criterio"] } },
  { name: "previsao_dia",
    description: "A previsão calculada de um dia (até 16 dias à frente): clima do almoço, vendas de referência, dias parecidos, faixa provável, efeito chuva e, se já existir, os eventos encontrados de manhã.",
    input_schema: { type: "object", properties: { dia: { type: "string", description: "AAAA-MM-DD" } }, required: ["dia"] } },
  { name: "projetar_meses",
    description: "Projeção de FATURAMENTO MENSAL (total do mês, em R$) do mês atual e dos próximos, até 6 meses. Pra cada mês: realizado até ontem + previsão dos dias que faltam. Cada dia que falta é estimado pelo dia equivalente do ano passado (mesma ocorrência do dia da semana no mês, ex.: 3º domingo; feriado = mesmo feriado), corrigido pelo crescimento atual (últimas 8 semanas × as mesmas semanas do ano passado). Dias fechados (seg/ter sem feriado, 25/12, 01/01) contam zero. Traz também o mesmo mês do ano passado fechado, pra comparar. Use esta ferramenta (uma chamada só) pra 'previsão do fim do ano', 'quanto vamos fechar o mês' etc.",
    input_schema: { type: "object", properties: {
      meses: { type: "array", items: { type: "string" }, description: "meses AAAA-MM (ex.: [\"2026-11\",\"2026-12\"])" },
      detalhar_dias: { type: "boolean", description: "true pra listar a estimativa de cada dia que falta (padrão false)" } },
      required: ["meses"] } },
  { name: "gerar_grafico",
    description: "Desenha um gráfico (imagem) e manda no Telegram pro usuário, antes da sua resposta em texto. Use quando o usuário pedir gráfico/imagem/visual, ou quando uma série longa (meses, anos, semanas) fica muito mais clara num gráfico. Passe os números já consultados com as outras ferramentas. Máx. 3 gráficos por resposta. Na resposta em texto, não repita todos os números do gráfico: comente o que importa.",
    input_schema: { type: "object", properties: {
      tipo: { type: "string", enum: ["barras", "linhas", "barras_horizontais", "pizza"] },
      titulo: { type: "string" },
      rotulos: { type: "array", items: { type: "string" }, description: "eixo X (ex.: meses, anos, dias)" },
      series: { type: "array", items: { type: "object", properties: {
        nome: { type: "string" }, valores: { type: "array", items: { type: "number" } } }, required: ["nome", "valores"] },
        description: "1 a 4 séries; cada uma com um valor por rótulo" },
      formato: { type: "string", enum: ["reais", "numero", "percentual"], description: "como mostrar os valores (padrão reais)" } },
      required: ["tipo", "titulo", "rotulos", "series"] } },
  { name: "vendas_por_categoria",
    description: "Vendas por CATEGORIA de produto: prato (principal), entrada, bebida, sobremesa (inclui sorvete), outros. Pra cada grupo (total, mês ou dia da semana): faturamento e participação de cada categoria, R$ e itens por cliente, e os AGREGADOS (entrada + bebida + sobremesa) por cliente. No modo total traz também os dias divididos em 4 faixas de agregados por cliente, com faturamento, clientes, ticket e vendedores médios de cada faixa — pra ver se dia de equipe vendendo mais agregados fatura mais. Use pra perguntas de venda agregada, bebida, entrada, sobremesa, sorvete, ticket.",
    input_schema: { type: "object", properties: {
      inicio: { type: "string", description: "AAAA-MM-DD" }, fim: { type: "string", description: "AAAA-MM-DD" },
      agrupar: { type: "string", enum: ["total", "mes", "dia_semana"] },
      dia_semana: { type: "string", description: "opcional: filtra um dia da semana" } },
      required: ["inicio", "fim"] } },
];

// ---------- categorias de produto (prato, entrada, bebida, sobremesa, outros) ----------
// primus_config/categorias_produto.mapa { NOME: categoria }. Produto novo: tenta por palavra-chave;
// o que sobrar é classificado uma vez pelo Claude e fica guardado. O dono corrige com /categoria na Pri.
const CATEGORIAS = ["prato", "entrada", "bebida", "sobremesa", "outros"];
const REF_CATEGORIAS = () => db.collection("primus_config").doc("categorias_produto");
const AGREGADOS = ["entrada", "bebida", "sobremesa"];
// Sempre por PALAVRA inteira (\b): sem isso "CHA " (chá) casava com VENTRECHA e "COCA" com PACOCA, e o prato virava bebida.
// A ordem importa: GELATO CAFE é sobremesa, PORCAO DE VENTRECHA é entrada, PASSAPORT KIDS é outros.
function categoriaPorPalavra(nome) {
  const n = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  if (/\b(SORVETE|GELATO|SORBET|PICOLE|MALPE|ACAI|PUDIM|MOUSSE|PETIT|SOBREMESA|DOCE|BROWNIE|TORTA|CHURROS|SUNDAE|CASQUINHA|IOGURTE|CHOCOLATE)/.test(n)) return "sobremesa";
  if (/\b(COCA|PEPSI|GUARANA|KUAT|FANTA|SPRITE|SCHWEPPES|TONICA|REFRI|SUCO|AGUA|H2O|SODA|LIMONADA|KOMBUCHA|CERVEJA|CHOPP|CHOPE|HEINEKEN|BUDWEISER|CORONA|STELLA|LOUVADA|SPATEN|ORIGINAL|BRAHMA|SKOL|AMSTEL|LONG NECK|VINHO|ESPUMANTE|CAIPIRINHA|CAIPIROSKA|DRINK|DOSE|SHOT|GINGER|WHISKY|VODKA|CACHACA|CAMPARI|PINA COLADA|ENERGETICO|RED BULL|CAFE|CAPPUCCINO|APEROL|MOJITO|SAKE)/.test(n)
    || /\b(CHA|MATE|ICE|GIN|CDB)\b/.test(n)) return "bebida";
  if (/\b(EMBALAGEM|MARMITEX|SACOLA|DESCARTAVEL|TAXA|COUVERT|GORJETA|SERVICO|ENTREGA|DELIVERY|PASSAPORT|COPO|KIT FESTA|REPOSICAO)/.test(n)) return "outros";
  if (/\b(ENTRADA|PORCAO|ISCA|BOLINHO|PASTEL|CALDO|PETISCO|A PALITO|COSTELINHA|CROQUETE|CEVICHE|CARPACCIO|SALADA|BRUSCHETTA|MANDIOCA FRITA|BATATA FRITA)/.test(n)) return "entrada";
  if (/\b(PEIXADA|VENTRECHA|MOJICA|MOJIQUINHA|MOQUECA|ESCABECHE|PARMEGIANA|PINTADO|FILE|PICADINHO|FRANGO|COMBINADO|INDIVIDUAL|KIDS|RODIZIO|GUARNICAO|ARROZ|FEIJAO|FAROFA|PIRAO|VINAGRETE|BANANA FRITA)/.test(n)) return "prato";
  return null;
}
// Gravados como bebida pela regra antiga (VENTRECHA, GELATO PACOCA...): classifica de novo e regrava.
const bebidaPorEngano = (n, c) => c === "bebida" && /VENTRECHA|GELATO/.test(n);
async function mapaCategorias(nomes) {
  const s = await REF_CATEGORIAS().get();
  const mapa = (s.exists && s.data().mapa) || {};
  const faltam = [...new Set(nomes)].filter((n) => !mapa[n] || bebidaPorEngano(n, mapa[n]));
  if (!faltam.length) return mapa;
  const novos = {};
  const pessoas = await lerPessoasPorProduto();
  const duvida = [];
  faltam.forEach((n) => { const c = categoriaPorPalavra(n); if (c) novos[n] = c; else duvida.push(n); });
  // O resto: o Claude classifica (com a dica de quantas pessoas o produto serve, quando existe)
  // Lote pequeno: se a resposta vier cortada, perde só aquele lote (e não o cardápio quase todo).
  for (let i = 0; i < duvida.length; i += 60) {
    const lote = duvida.slice(i, i + 60);
    try {
      const lista = lote.map((n) => `${n}${pessoas[n] !== undefined ? ` [serve ${pessoas[n]} pessoa(s)]` : ""}`).join("\n");
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(90000),
        headers: { "x-api-key": ANTHROPIC_API_KEY.value(), "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODELO_IA, max_tokens: 8000, messages: [{ role: "user", content:
          `Produtos vendidos numa peixaria em Cuiabá (almoço). Classifique cada um em: prato (prato principal/refeição, inclui peixes, moquecas, peixadas, rodízio, pratos individuais e acompanhamentos que fazem parte da refeição), entrada (porções, petiscos, caldos, saladas de entrada), bebida, sobremesa (inclui sorvetes), outros (embalagens, taxas, itens que não são comida nem bebida).\nDevolva APENAS um JSON {"NOME EXATO": "categoria"}.\n\n${lista}` }] }),
      });
      const j = await r.json();
      const txt = ((j.content || []).find((b) => b.type === "text") || {}).text || "";
      const obj = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      lote.forEach((n) => { if (CATEGORIAS.includes(obj[n])) novos[n] = obj[n]; });
      const { FieldValue } = require("firebase-admin/firestore");
      await db.collection("primus_ia_uso").doc(hojeCuiaba()).set({
        entrada: FieldValue.increment((j.usage && j.usage.input_tokens) || 0), saida: FieldValue.increment((j.usage && j.usage.output_tokens) || 0) }, { merge: true });
    } catch (e) { console.error("[categorias] classificação falhou:", e.message); }
  }
  if (Object.keys(novos).length) await REF_CATEGORIAS().set({ mapa: novos }, { merge: true });
  return { ...mapa, ...novos };
}

// ---------- áudio -> texto (Google Speech-to-Text, mesma conta do Firebase; sem chave nova) ----------
// Precisa da "Cloud Speech-to-Text API" ativada no projeto. Custo: 60 min/mês grátis, depois ~US$ 0,024/min.
const AUDIO_MAX_SEG = 300;
async function tokenGoogle() {
  const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`token do Google: ${r.status}`);
  return (await r.json()).access_token;
}
async function transcreverAudio(tokenTg, arq) {
  const dur = Number(arq.duration) || 0;
  if (dur > AUDIO_MAX_SEG) throw new Error(`áudio de ${Math.round(dur / 60)} min; o limite é ${AUDIO_MAX_SEG / 60} min`);
  const rf = await fetch(`https://api.telegram.org/bot${tokenTg}/getFile`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: arq.file_id }), signal: AbortSignal.timeout(20000) });
  const f = await rf.json();
  const caminho = f && f.ok && f.result && f.result.file_path;
  if (!caminho) throw new Error("não consegui baixar o áudio do Telegram");
  const bin = await fetch(`https://api.telegram.org/file/bot${tokenTg}/${caminho}`, { signal: AbortSignal.timeout(30000) });
  const b64 = Buffer.from(await bin.arrayBuffer()).toString("base64");
  const gtok = await tokenGoogle();
  const H = { Authorization: `Bearer ${gtok}`, "Content-Type": "application/json" };
  const corpo = (modelo) => JSON.stringify({ audio: { content: b64 }, config: {
    encoding: "OGG_OPUS", sampleRateHertz: 48000, languageCode: "pt-BR", enableAutomaticPunctuation: true,
    ...(modelo ? { model: modelo } : {}),
    speechContexts: [{ phrases: ["Primus", "Pri", "garçom", "garçons", "faturamento", "ticket", "Hotel Fazenda", "Gestor Food", "Linen"] }] } });
  const pedir = async (modelo) => {
    if (dur <= 55) {
      const r = await fetch("https://speech.googleapis.com/v1/speech:recognize", { method: "POST", headers: H, body: corpo(modelo), signal: AbortSignal.timeout(60000) });
      const j = await r.json();
      if (!r.ok) throw new Error((j.error && j.error.message) || `Speech ${r.status}`);
      return j;
    }
    const r = await fetch("https://speech.googleapis.com/v1/speech:longrunningrecognize", { method: "POST", headers: H, body: corpo(modelo), signal: AbortSignal.timeout(60000) });
    const op = await r.json();
    if (!r.ok) throw new Error((op.error && op.error.message) || `Speech ${r.status}`);
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 2000));
      const g = await fetch(`https://speech.googleapis.com/v1/operations/${op.name}`, { headers: H, signal: AbortSignal.timeout(20000) });
      const gj = await g.json();
      if (gj.done) { if (gj.error) throw new Error(gj.error.message); return gj.response || {}; }
    }
    throw new Error("a transcrição demorou demais");
  };
  let j;
  try { j = await pedir("latest_long"); }
  catch (e) { console.log("[IA] latest_long falhou, tentando modelo padrão:", e.message); j = await pedir(null); }
  const texto = (j.results || []).map((x) => (x.alternatives && x.alternatives[0] && x.alternatives[0].transcript) || "").join(" ").replace(/\s+/g, " ").trim();
  try {
    const { FieldValue } = require("firebase-admin/firestore");
    await db.collection("primus_ia_uso").doc(hojeCuiaba()).set({ audioSeg: FieldValue.increment(dur), audios: FieldValue.increment(1) }, { merge: true });
  } catch (_) { /* custo é só informativo */ }
  return texto;
}

// ---------- gráficos da Pri (QuickChart: recebe só os números do gráfico e devolve a imagem) ----------
const CORES_GRAF = ["#7A1F38", "#E9A93A", "#5B7DB1", "#8A8A8A"];
async function gerarGraficoIA(inp, ctx) {
  if (!ctx.token || !ctx.chat) return { ok: false, erro: "sem chat pra enviar" };
  if (ctx.enviados >= 3) return { ok: false, erro: "limite de 3 gráficos por resposta" };
  const rot = (inp.rotulos || []).map(String).slice(0, 60);
  const series = (inp.series || []).slice(0, 4).map((x) => ({ nome: String(x.nome || ""), valores: (x.valores || []).slice(0, rot.length).map(Number) }));
  if (!rot.length || !series.length) return { ok: false, erro: "faltam rótulos ou séries" };
  const tipo = { barras: "bar", linhas: "line", barras_horizontais: "horizontalBar", pizza: "pie" }[inp.tipo] || "bar";
  const fmt = inp.formato || "reais";
  const fmtJs = fmt === "percentual" ? "function(v){return (Math.round(v*10)/10).toLocaleString('pt-BR')+'%'}"
    : fmt === "numero" ? "function(v){return Math.round(v).toLocaleString('pt-BR')}"
      : "function(v){return v>=1000?'R$ '+(Math.round(v/100)/10).toLocaleString('pt-BR')+' mil':'R$ '+Math.round(v).toLocaleString('pt-BR')}";
  const pizza = tipo === "pie";
  const datasets = series.map((x, i) => ({ label: x.nome, data: x.valores, fill: false, borderWidth: tipo === "line" ? 3 : 1, lineTension: 0.2,
    backgroundColor: pizza ? rot.map((_, k) => CORES_GRAF[k % 4]) : CORES_GRAF[i % 4], borderColor: pizza ? "#fff" : CORES_GRAF[i % 4] }));
  const poucos = rot.length * series.length <= 24;
  const eixo = pizza ? "" : `scales:{${tipo === "horizontalBar" ? "xAxes" : "yAxes"}:[{ticks:{beginAtZero:true,callback:${fmtJs}}}]},`;
  const chart = `{type:'${tipo}',data:${JSON.stringify({ labels: rot, datasets })},options:{` +
    `title:{display:true,text:${JSON.stringify(String(inp.titulo || "").slice(0, 120))},fontSize:18,fontColor:'#333'},` +
    `legend:{display:${series.length > 1 || pizza}},${eixo}` +
    `plugins:{datalabels:{display:${poucos},anchor:'end',align:'${tipo === "horizontalBar" ? "right" : "top"}',color:'#333',font:{size:11},formatter:${fmtJs}}}}}`;
  const r = await fetch("https://quickchart.io/chart", { method: "POST", signal: AbortSignal.timeout(30000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chart, width: 900, height: 500, backgroundColor: "white", format: "png", devicePixelRatio: 2 }) });
  if (!r.ok) throw new Error(`QuickChart ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const png = Buffer.from(await r.arrayBuffer());
  const form = new FormData();
  form.append("chat_id", ctx.chat);
  form.append("photo", new Blob([png], { type: "image/png" }), "grafico.png");
  const t = await fetch(`https://api.telegram.org/bot${ctx.token}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
  const tj = await t.json();
  if (!tj.ok) throw new Error(`Telegram: ${tj.description}`);
  ctx.enviados++;
  return { ok: true, enviado: true, observacao: "Gráfico já está no chat. Comente o que importa, sem repetir todos os números." };
}

// Grupos do Linen -> categorias da Pri
function categoriaGrupoLinen(g) {
  const n = String(g || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  if (/BEBIDA|SUCO|DRINK/.test(n)) return "bebida";
  if (/ENTRADA|SALADA/.test(n)) return "entrada";
  if (/SOBREMESA/.test(n)) return "sobremesa";
  if (/OUTROS|GERAL|COMPRA|MERCADO/.test(n)) return "outros";
  return "prato";   // Combinados, Sugestões do Chef, Compartilhados, A la carte, Executivos, Especialidades, Parmegiana...
}
async function categoriasMesesAntigos(ini, fim) {
  const mIni = ini.slice(0, 7), mFim = (fim < LIMITE_ANTIGO ? fim : "2024-02-29").slice(0, 7);
  const snap = await db.collection("primus_vendas_antigo_mes")
    .where(FieldPath.documentId(), ">=", mIni).where(FieldPath.documentId(), "<=", mFim).get();
  const out = [];
  snap.forEach((d) => {
    const itens = d.data().itens || [];
    const tot = itens.reduce((s, x) => s + x.total, 0) || 1;
    const cat = {}; CATEGORIAS.forEach((c) => (cat[c] = { r: 0, q: 0 }));
    const grupos = {};
    itens.forEach((x) => { const c = categoriaGrupoLinen(x.grupo); cat[c].r += x.total; cat[c].q += x.qtd; grupos[x.grupo] = (grupos[x.grupo] || 0) + x.total; });
    const porCat = {};
    CATEGORIAS.forEach((c) => { porCat[c] = { faturamento: r0(cat[c].r), participacao: `${r1(cat[c].r / tot * 100)}%`, itens: r0(cat[c].q) }; });
    out.push({ mes: d.id, faturamento_itens: r0(tot),
      agregados_participacao: `${r1(AGREGADOS.reduce((s, c) => s + cat[c].r, 0) / tot * 100)}%`,
      por_categoria: porCat,
      grupos_do_sistema_antigo: Object.fromEntries(Object.entries(grupos).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([g, v]) => [g, r0(v)])) });
  });
  return out.sort((x, y) => x.mes.localeCompare(y.mes));
}

async function vendasPorCategoria(inp) {
  if (inp.inicio < LIMITE_ANTIGO) {
    const antigos = await categoriasMesesAntigos(inp.inicio, inp.fim);
    const resto = inp.fim >= LIMITE_ANTIGO ? await vendasPorCategoriaDiaria({ ...inp, inicio: inp.inicio < "2024-06-01" ? "2024-06-01" : inp.inicio }) : null;
    return { meses_sistema_antigo: antigos,
      obs_sistema_antigo: "Até fev/2024 (sistema Linen) os produtos só existem somados por MÊS e sem clientes: dá pra comparar participação das categorias, não R$ por cliente nem dia da semana. Mar a mai/2024 não têm dados.",
      ...(resto ? { de_jun_2024_em_diante: resto } : {}) };
  }
  return vendasPorCategoriaDiaria(inp);
}

async function vendasPorCategoriaDiaria(inp) {
  const dias = filtrarDiaSemana(await carregarDiasIA(inp.inicio, inp.fim, true), inp.dia_semana).filter((x) => !x.atipico);
  const nomes = [];
  dias.forEach((x) => (x.produtos || []).forEach((p) => nomes.push(p.nome)));
  const mapa = await mapaCategorias(nomes);
  // por dia: R$ e qtd por categoria
  dias.forEach((x) => {
    x.cat = {}; CATEGORIAS.forEach((c) => (x.cat[c] = { r: 0, q: 0 }));
    (x.produtos || []).forEach((p) => { const c = mapa[p.nome] || "outros"; x.cat[c].r += p.total; x.cat[c].q += p.qtd; });
    x.agreg = AGREGADOS.reduce((s, c) => s + x.cat[c].r, 0);
  });
  const resumir = (ds) => {
    const comCli = ds.filter((x) => x.clientes > 0);
    const cli = comCli.reduce((s, x) => s + x.clientes, 0) || 1;
    const fat = ds.reduce((s, x) => s + x.total, 0) || 1;
    const somaProd = ds.reduce((s, x) => s + CATEGORIAS.reduce((t, c) => t + x.cat[c].r, 0), 0) || 1;
    const porCat = {};
    CATEGORIAS.forEach((c) => {
      const r = ds.reduce((s, x) => s + x.cat[c].r, 0), q = ds.reduce((s, x) => s + x.cat[c].q, 0);
      const rc = comCli.reduce((s, x) => s + x.cat[c].r, 0), qc = comCli.reduce((s, x) => s + x.cat[c].q, 0);
      porCat[c] = { faturamento: r0(r), participacao: `${r1(r / somaProd * 100)}%`, reais_por_cliente: r1(rc / cli), itens_por_cliente: r1(qc / cli) };
    });
    const agC = comCli.reduce((s, x) => s + x.agreg, 0);
    return { dias: ds.length, faturamento_total: r0(fat), faturamento_medio_dia: r0(fat / (ds.length || 1)),
      clientes_medio_dia: comCli.length ? r0(cli / comCli.length) : null, ticket_pessoa: r0(comCli.reduce((s, x) => s + x.total, 0) / cli),
      agregados_por_cliente: r1(agC / cli), agregados_participacao: `${r1(ds.reduce((s, x) => s + x.agreg, 0) / somaProd * 100)}%`,
      vendedores_medio: r1(media(ds.filter((x) => x.vendedores).map((x) => x.vendedores))), por_categoria: porCat };
  };
  const modo = inp.agrupar || "total";
  const out = { periodo: [inp.inicio, inp.fim], obs: "Dias atípicos fora. Categorias automáticas (o dono corrige com /categoria na Pri)." };
  if (modo === "total") {
    out.total = resumir(dias);
    // faixas de agregados por cliente (comparar só o mesmo dia da semana evita misturar domingo com quarta)
    const ok = dias.filter((x) => x.clientes > 0).map((x) => ({ x, a: x.agreg / x.clientes })).sort((p, q) => p.a - q.a);
    if (ok.length >= 8) {
      const q = Math.ceil(ok.length / 4);
      out.faixas_agregados_por_cliente = [0, 1, 2, 3].map((i) => {
        const fat = ok.slice(i * q, (i + 1) * q);
        const ds = fat.map((o) => o.x);
        return { faixa: ["25% menores", "2ª faixa", "3ª faixa", "25% maiores"][i],
          agregados_por_cliente: `R$ ${r0(fat[0].a)} a ${r0(fat[fat.length - 1].a)}`, dias: ds.length,
          faturamento_medio_dia: r0(media(ds.map((x) => x.total))), clientes_medio_dia: r0(media(ds.map((x) => x.clientes))),
          ticket_pessoa: r0(ds.reduce((s, x) => s + x.total, 0) / (ds.reduce((s, x) => s + x.clientes, 0) || 1)),
          vendedores_medio: r1(media(ds.filter((x) => x.vendedores).map((x) => x.vendedores))) };
      });
      out.obs += " Faixas misturam dias da semana se não filtrar dia_semana: pra conclusão de equipe, filtre um dia.";
    }
  } else {
    const g = {};
    dias.forEach((x) => { const k = modo === "mes" ? x.data.slice(0, 7) : x.diaSemana; (g[k] = g[k] || []).push(x); });
    out.grupos = Object.entries(g).map(([k, ds]) => ({ grupo: k, ...resumir(ds) }));
  }
  const semCat = Object.entries(mapa).filter(([, c]) => c === "outros").length;
  if (semCat) out.produtos_em_outros = semCat;
  return out;
}

// ---------- projeção de faturamento mensal ----------
async function projetarMeses(meses, detalhar) {
  const lista = [...new Set((Array.isArray(meses) ? meses : [meses]).map(String))].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().slice(0, 6);
  if (!lista.length) throw new Error("informe meses no formato AAAA-MM");
  const hoje = hojeCuiaba();
  const mapa = await lerPessoasPorProduto();
  const hist = await historicoVendas(hoje, mapa);                 // até ontem
  const atip = await lerDiasAtipicos();
  const anos = new Set([Number(hoje.slice(0, 4)) - 2]);
  lista.forEach((m) => { const a = Number(m.slice(0, 4)); anos.add(a); anos.add(a - 1); });
  const fer = {};
  for (const a of anos) Object.assign(fer, await feriadosDoAno(a));
  const normal = (d) => !fer[d] && !atip[d];

  // Crescimento atual: dias abertos normais das últimas 8 semanas × mesma janela 1 ano antes (alinhada pelo dia da semana: −364 dias)
  const janela = (fim, n) => Object.keys(hist).filter((d) => d < fim && d >= dAdd(fim, -n) && normal(d)).map((d) => hist[d].total);
  const cresc = (n) => { const a = janela(hoje, n), b = janela(dAdd(hoje, -364), n); return a.length >= 5 && b.length >= 5 ? media(a) / media(b) : null; };
  const c56 = cresc(56) || 1, c28 = cresc(28) || c56, c84 = cresc(84) || c56;
  const cMin = Math.min(c28, c56, c84), cMax = Math.max(c28, c56, c84);

  // média recente por dia da semana (fallback quando o dia equivalente do ano passado não existe ou foi atípico)
  const mediaDow = (dow) => { const v = Object.keys(hist).filter((d) => d >= dAdd(hoje, -56) && dDow(d) === dow && normal(d)).map((d) => hist[d].total); return v.length ? media(v) : 0; };
  const nomeFer = {}; Object.entries(fer).forEach(([d, n]) => { nomeFer[`${d.slice(0, 4)}|${n}`] = d; });

  const estimar = (d) => {
    const dow = dDow(d), md = d.slice(5);
    if (CASA_FECHADA[md]) return { valor: 0, base: `fechado (${CASA_FECHADA[md]})` };
    if (!casaAbre(d, !!fer[d])) return { valor: 0, base: "fechado" };
    const anoAnt = Number(d.slice(0, 4)) - 1;
    let eq = null;
    if (fer[d]) eq = nomeFer[`${anoAnt}|${fer[d]}`] || `${anoAnt}-${md}`;
    else {
      const n = Math.ceil(Number(d.slice(8, 10)) / 7);
      eq = nesimoDiaSemana(anoAnt, Number(d.slice(5, 7)), dow, n);
      if (fer[eq]) eq = null;                                   // ano passado era feriado: não serve pra dia normal
    }
    if (eq && hist[eq] && !atip[eq]) return { valor: hist[eq].total * c56, faixa: [hist[eq].total * cMin, hist[eq].total * cMax], base: `${eq} R$${r0(hist[eq].total)}` };
    const m = mediaDow(dow);
    if (!m && (dow === 1 || dow === 2)) {   // seg/ter aberta sem histórico: usa as quartas (dia mais fraco)
      const q = mediaDow(3);
      return { valor: q, faixa: [q * 0.7, q * 1.15], base: "sem histórico desse dia — média das quartas" };
    }
    return { valor: m, faixa: [m * 0.85, m * 1.15], base: `média recente das ${DIAS_SEMANA_LONGO[dow]}s` };
  };

  const out = [];
  for (const m of lista) {
    const [a, mm] = m.split("-").map(Number);
    const ultimo = new Date(Date.UTC(a, mm, 0)).getUTCDate();
    let real = 0, diasReal = 0, prev = 0, pMin = 0, pMax = 0, diasPrev = 0;
    const detalhe = [];
    for (let i = 1; i <= ultimo; i++) {
      const d = `${m}-${String(i).padStart(2, "0")}`;
      if (d < hoje) { if (hist[d]) { real += hist[d].total; diasReal++; } continue; }
      const e = estimar(d);
      prev += e.valor; pMin += e.faixa ? e.faixa[0] : 0; pMax += e.faixa ? e.faixa[1] : 0;
      if (e.valor > 0) diasPrev++;
      if (detalhar) detalhe.push(`${d} ${DIAS_SEMANA_LONGO[dDow(d)].slice(0, 3)}${fer[d] ? " (" + fer[d] + ")" : ""}${atip[d] ? " [atípico: " + atip[d] + "]" : ""}: R$${r0(e.valor)} (${e.base})`);
    }
    const mAnt = `${a - 1}-${String(mm).padStart(2, "0")}`;
    const ant = Object.keys(hist).filter((d) => d.startsWith(mAnt));
    const totAnt = ant.reduce((s, d) => s + hist[d].total, 0);
    const proj = real + prev;
    out.push({ mes: m, realizado_ate_ontem: r0(real), dias_realizados: diasReal,
      previsto_dias_restantes: r0(prev), dias_abertos_restantes: diasPrev,
      projecao_mes: r0(proj), faixa_mes: [r0(real + pMin), r0(real + pMax)],
      mesmo_mes_ano_passado: { faturamento: r0(totAnt), dias_abertos: ant.length },
      variacao_vs_ano_passado: totAnt ? `${Math.round((proj / totAnt - 1) * 100)}%` : null,
      ...(detalhar ? { dias: detalhe } : {}) });
  }
  return { hoje, crescimento_usado: `${Math.round((c56 - 1) * 100)}% (8 semanas; 4 sem: ${Math.round((c28 - 1) * 100)}%, 12 sem: ${Math.round((c84 - 1) * 100)}%)`,
    atipicos_considerados: Object.keys(atip).filter((d) => lista.some((m) => d.startsWith(m))),
    meses: out,
    observacao: "Estimativa sem clima nem eventos (que só existem até ~16 dias à frente). A faixa usa o crescimento de 4, 8 e 12 semanas; dias sem equivalente no ano passado usam ±15% da média recente." };
}

async function executarFerramentaIA(nome, inp, ctx = {}) {
  if (nome === "gerar_grafico") return gerarGraficoIA(inp, ctx);
  const lim = (n, d) => Math.max(1, Math.min(Number(n) || d, 50));
  if (nome === "resumo_periodo") {
    const dias = filtrarDiaSemana(await carregarDiasIA(inp.inicio, inp.fim), inp.dia_semana);
    const modo = inp.agrupar || "total";
    const atipDentro = dias.filter((x) => x.atipico).map((x) => `${x.data} (${x.atipico})`);
    const notaAtip = atipDentro.length ? { dias_atipicos_no_periodo: atipDentro } : {};
    if (modo === "total") return { periodo: [inp.inicio, inp.fim], ...resumoGrupo(dias), ...notaAtip };
    const chave = (x) => modo === "dia" ? x.data : modo === "mes" ? x.data.slice(0, 7)
      : modo === "dia_semana" ? x.diaSemana : (() => { const dt = dParse(x.data); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); return "semana de " + dIso(dt); })();
    const g = {};
    dias.forEach((x) => (g[chave(x)] = g[chave(x)] || []).push(x));
    return { periodo: [inp.inicio, inp.fim], agrupado_por: modo, ...notaAtip,
      grupos: Object.entries(g).slice(0, 200).map(([k, ds]) => ({ grupo: k, ...resumoGrupo(ds) })) };
  }
  if (nome === "comparar_periodos") {
    const [a, b] = await Promise.all([carregarDiasIA(inp.a_inicio, inp.a_fim), carregarDiasIA(inp.b_inicio, inp.b_fim)]);
    const ra = resumoGrupo(filtrarDiaSemana(a, inp.dia_semana)), rb = resumoGrupo(filtrarDiaSemana(b, inp.dia_semana));
    const variacao = {};
    Object.keys(ra).forEach((k) => {
      if (typeof ra[k] === "number" && ra[k] && typeof rb[k] === "number") variacao[k] = `${r1((rb[k] / ra[k] - 1) * 100)}%`;
    });
    return { A: { periodo: [inp.a_inicio, inp.a_fim], ...ra }, B: { periodo: [inp.b_inicio, inp.b_fim], ...rb }, variacao_B_sobre_A: variacao };
  }
  if (nome === "ranking_produtos") {
    const somar = (dias) => {
      const m = {};
      dias.forEach((x) => (x.produtos || []).forEach((p) => {
        const a = m[p.nome] || (m[p.nome] = { produto: p.nome, quantidade: 0, faturamento: 0 });
        a.quantidade += p.qtd; a.faturamento += p.total;
      }));
      return m;
    };
    const dias = await carregarDiasIA(inp.inicio, inp.fim, true);
    const atual = somar(dias);
    const totalFat = Object.values(atual).reduce((s, x) => s + x.faturamento, 0);
    let ref = null;
    if (inp.ref_inicio && inp.ref_fim) ref = somar(await carregarDiasIA(inp.ref_inicio, inp.ref_fim, true));
    let lista = Object.values(atual).map((x) => {
      const o = { produto: x.produto, quantidade: r0(x.quantidade), faturamento: r0(x.faturamento),
        participacao: `${r1(x.faturamento / (totalFat || 1) * 100)}%` };
      if (ref) {
        const rq = ref[x.produto] ? ref[x.produto].quantidade : 0;
        o.quantidade_ref = r0(rq);
        o.variacao_qtd = rq ? `${r1((x.quantidade / rq - 1) * 100)}%` : "novo";
        o._delta = x.quantidade - rq;
      }
      return o;
    });
    if (inp.busca) lista = lista.filter((x) => x.produto.includes(String(inp.busca).toUpperCase()));
    const ordem = inp.ordem || "faturamento";
    lista.sort((a, b) => ordem === "quantidade" ? b.quantidade - a.quantidade
      : ordem === "crescimento" ? (b._delta || 0) - (a._delta || 0) : b.faturamento - a.faturamento);
    const n = lim(inp.limite, 15);
    const out = lista.slice(0, n).map(({ _delta, ...x }) => x);
    if (ordem === "crescimento") {   // maiores quedas, sem repetir quem já está na lista
      const resto = lista.slice(n);
      out.push(...resto.slice(-Math.min(5, resto.length)).reverse().map(({ _delta, ...x }) => ({ ...x, obs: "maiores quedas" })));
    }
    return { periodo: [inp.inicio, inp.fim], dias: dias.length, faturamento_total: r0(totalFat), produtos: out };
  }
  if (nome === "analise_vendedores") {
    let dias = filtrarDiaSemana(await carregarDiasIA(inp.inicio, inp.fim), inp.dia_semana).filter((x) => x.vendedores > 0);
    if (inp.sem_feriados !== false) dias = dias.filter((x) => !x.feriado);
    const g = {};
    dias.forEach((x) => (g[x.vendedores] = g[x.vendedores] || []).push(x));
    return { periodo: [inp.inicio, inp.fim], dia_semana: inp.dia_semana || "todos",
      observacao: "Dias cheios costumam receber mais vendedores: diferença de faturamento entre grupos não prova causa. Olhe clientes_por_vendedor pra ver saturação.",
      por_quantidade_de_vendedores: Object.keys(g).map(Number).sort((a, b) => a - b).map((k) => ({
        vendedores: k, ...resumoGrupo(g[k]),
        exemplos: g[k].slice(-3).map((x) => `${x.data} R$${r0(x.total)}`) })) };
  }
  if (nome === "desempenho_vendedores") {
    const dias = filtrarDiaSemana(await carregarDiasIA(inp.inicio, inp.fim), inp.dia_semana);
    const m = {};
    dias.forEach((x) => x.vendedoresDet.forEach((v) => {
      const a = m[v.nome] || (m[v.nome] = { vendedor: v.nome, dias: 0, faturamento: 0, itens: 0, fatDiaCasa: 0 });
      a.dias++; a.faturamento += v.total; a.itens += v.qtd; a.fatDiaCasa += x.total;
    }));
    return { periodo: [inp.inicio, inp.fim], dias_abertos: dias.length,
      vendedores: Object.values(m).sort((a, b) => b.faturamento - a.faturamento).map((a) => ({
        vendedor: a.vendedor, dias_trabalhados: a.dias, faturamento_total: r0(a.faturamento),
        faturamento_medio_dia: r0(a.faturamento / a.dias), itens_medio_dia: r1(a.itens / a.dias),
        faturamento_medio_da_casa_nos_dias_dele: r0(a.fatDiaCasa / a.dias) })) };
  }
  if (nome === "comparar_tipos_de_dia") {
    const ini = inp.inicio || "2024-06-01", fim = inp.fim || dAdd(hojeCuiaba(), -1);
    const dias = filtrarDiaSemana(await carregarDiasIA(ini, fim), inp.dia_semana).filter((x) => !x.feriado && !x.atipico);
    const n = dias.length;
    const chave = {
      vespera: (x) => (x.vespera ? "antes de feriado" : "normal"),
      fase_mes: (x) => `dias ${x.fase}`,
      chuva: (x) => (!x.clima ? "sem dado de clima" : x.clima.chuvaAlmoco ? "com chuva no almoço" : "sem chuva no almoço"),
      tendencia: (x, i) => (i >= n - 3 ? "últimas 3" : i >= n - 8 ? "4ª a 8ª mais recentes" : i >= n - 16 ? "9ª a 16ª" : null),
      ano: (x) => x.data.slice(0, 4),
    }[inp.criterio];
    if (!chave) throw new Error("criterio inválido");
    const g = {};
    dias.forEach((x, i) => { const k = chave(x, i); if (k) (g[k] = g[k] || []).push(x); });
    return { criterio: inp.criterio, dia_semana: inp.dia_semana || "todos", periodo: [ini, fim],
      observacao: "Feriados e dias atípicos (eleição/lei seca, marcados pelo dono) excluídos. Grupos com poucos dias (menos de 4) são fracos pra concluir.",
      grupos: Object.entries(g).map(([k, ds]) => ({ grupo: k, ...resumoGrupo(ds),
        exemplos: ds.slice(-4).map((x) => `${x.data} R$${r0(x.total)}${x.vespera ? " (" + x.vespera + ")" : ""}`) })) };
  }
  if (nome === "dias_detalhe") {
    const dias = filtrarDiaSemana(await carregarDiasIA(inp.inicio, inp.fim), inp.dia_semana).slice(-120);
    return { dias: dias.map((x) => ({ data: x.data, dia_semana: x.diaSemana, feriado: x.feriado,
      vespera_de_feriado: x.vespera, fase_mes: x.fase, dia_atipico: x.atipico,
      faturamento: r0(x.total), clientes: x.clientes, vendedores: x.vendedores,
      temp_max: x.clima ? x.clima.tMax : null, chuva_almoco: x.clima ? x.clima.chuvaAlmoco : null })) };
  }
  if (nome === "projetar_meses") return projetarMeses(inp.meses, !!inp.detalhar_dias);
  if (nome === "vendas_por_categoria") return vendasPorCategoria(inp);
  if (nome === "previsao_dia") {
    if (!DIA_ISO.test(inp.dia || "")) throw new Error("dia deve ser AAAA-MM-DD");
    const r = await montarPrevisao(inp.dia, true, {});   // sem nova busca de eventos (não gasta)
    const s = await db.collection("primus_previsoes").doc(inp.dia).get();
    const ia = s.exists ? s.data().ia : null;
    return { previsao: r.texto.replace(/<[^>]+>/g, ""), eventos_encontrados_de_manha: ia ? ia.eventos : "ainda não buscados pra esse dia",
      faixa_oficial_das_7h: s.exists && s.data().faixa ? s.data().faixa : null,
      realizado: s.exists && s.data().realizado ? s.data().realizado : "ainda não fechou / não lançado" };
  }
  throw new Error(`ferramenta desconhecida: ${nome}`);
}

// ---------- conversa ----------
// O que a Pri sabe sobre a Primus (diferenciais, contexto). Editável pelo dono no próprio bot:
// /sobre (mostra) · /sobre + texto (acrescenta) · /sobre - 3 (apaga o item 3). Fica em primus_config/ia.sobre.
const SOBRE_PADRAO = [
  "Cardápio gluten free: atrai um público que tem poucas opções seguras na cidade.",
  "É um lugar turístico: recebe turistas e visitantes de fora de Cuiabá, além do público local.",
  "Destaque do Tripadvisor por 3 anos consecutivos.",
  "Bem ranqueada e bem avaliada no Google.",
  "Eventos no Hotel Fazenda Mato Grosso, que fica perto, trazem muita gente de fora de passagem por Cuiabá: aumentam o movimento de turistas na Primus.",
];
async function sobrePrimus() {
  try { const s = await REF_IA_CONFIG().get(); const l = s.exists && s.data().sobre; return Array.isArray(l) ? l : SOBRE_PADRAO; }
  catch (_) { return SOBRE_PADRAO; }
}

function promptSistemaIA(nome, ehDono, sobre = SOBRE_PADRAO) {
  const hoje = hojeCuiaba();
  const quem = ehDono ? "Você está conversando com o Jhonathan, o dono." : `Você está conversando com ${nome || "alguém da gestão"}, da gestão da Primus (o dono, Jhonathan, liberou o acesso).`;
  return `Você é a Pri, a inteligência artificial da Primus: analista de dados e parceira de decisão da gestão da Primus Peixaria (restaurante de peixes no São Gonçalo Beira Rio, Cuiabá-MT; só almoço, 11h–15h, quarta a domingo e feriados; estacionamento próprio).
${quem}
Hoje é ${DIAS_SEMANA_LONGO[dDow(hoje)]}, ${hoje}. O histórico de vendas vai de janeiro/2020 até ontem:
- jan/2020 a fev/2024 vem do sistema antigo (Linen): só o faturamento de cada dia (sem produtos por dia, clientes nem vendedores; dias marcados sistema_antigo) e os produtos somados por MÊS (vendas_por_categoria mostra). A casa abriu em jan/2020; em 2020 abria de sexta a domingo, de 2021 a jul/2022 de quinta a domingo, de ago/2022 a fev/2024 de terça a domingo, hoje de quarta a domingo (por isso o número de dias abertos por mês muda muito entre os anos — compare média por dia quando for o caso).
- mar a mai/2024: sem dados (troca de sistema).
- O total do Linen e o do Gestor Food usam o MESMO critério (valor com a taxa de atendimento, menos descontos) — o dono confirmou e os números foram conferidos. A troca de sistema não muda o que entra no total: diferença entre anos é crescimento real (ou dias abertos/patamar), não efeito de sistema.
- jun/2024 em diante: Gestor Food, completo (produtos por dia, vendedores, clientes estimados).
- Pandemia (18/03 a 31/07/2020 e mar–abr/2021) está marcada como atípica e fica fora das comparações. O patamar de 2020–2021 é bem menor que o de hoje: compare desempenho relativo ou participação, não valores absolutos entre anos distantes.

SOBRE A PRIMUS (diferenciais — use nas análises: público, sazonalidade de turismo, reputação; não estão no banco de dados)
${sobre.map((x) => "- " + x).join("\n")}

COMO TRABALHAR
- Planeje antes: peça de uma vez, na mesma rodada, todas as consultas que precisar (várias ferramentas juntas). Use no máximo umas 5 consultas por pergunta e depois responda com o que tiver.
- Pra explicar por que um dia vendeu diferente do previsto, use previsao_dia (traz a faixa oficial — enviada às 16h da véspera; até 27/11/2026 era às 7h do dia — e o realizado) e comparar_tipos_de_dia (vespera, fase_mes, chuva, tendencia) no mesmo dia da semana.
- Antes de afirmar qualquer número, consulte as ferramentas. Nunca invente nem estime número que não veio delas. Se o dado não existe no banco (custos, escala futura, opinião dos clientes), diga que não tem.
- Você é parceira de debate, não puxa-saco: dê sua opinião clara, concorde quando os dados apoiam e discorde quando não apoiam, explicando o porquê.
- Cuidado com conclusão fácil: correlação não é causa. Ex.: dias com mais vendedores vendem mais porque já se escala mais gente nos dias cheios. Compare sempre o mesmo dia da semana, separe feriados e chuva, e olhe clientes por vendedor pra ver saturação.
- Quando os dados não decidem, proponha um teste prático (ex.: +1 vendedor em 3 domingos parecidos e comparar com os anteriores).
- Diga o tamanho da amostra quando ela for pequena.

COMO A PREVISÃO DAS 7H É FEITA (pra você explicar acertos e erros)
- Referências: média dos últimos 8 dias iguais (mesmo dia da semana, sem feriado), mesma posição no mês e mesma data nos anos anteriores.
- Feriados: os nacionais + 08/04 (Cuiabá); 24/12 e 31/12 contam como feriado. A casa não abre em 25/12 nem em 01/01. Véspera de feriado = só o dia imediatamente anterior.
- Dias parecidos: candidatos do mesmo dia da semana (ou outros feriados, se o dia é feriado), de qualquer ano. Cada dia é medido pelo DESEMPENHO RELATIVO: quanto vendeu em relação à média do mesmo dia da semana (sem feriado) nas 8 semanas anteriores a ele ("+15%", "−30%"). Pontuação de parecença: chuva no almoço diferente pesa 3, véspera de feriado diferente pesa 3, cada 3°C de diferença pesa 1, fase do mês diferente (1-5, 6-10, 11-20, 21-31) pesa 1, e a idade só desempata (0,3 por ano). Faixa provável = média atual das últimas 8 do dia da semana × desempenho dos 8 dias mais parecidos (percentis 25 a 75). O efeito chuva também é calculado no desempenho relativo, com todo o histórico daquele dia da semana.
- Dias atípicos (dia_atipico): dias de eleição (1º domingo e último domingo de outubro em anos pares, com lei seca em Cuiabá — a Primus cumpre e perde cliente pra concorrente que vende) e dias marcados pelo dono com /atipico no bot da previsão. Eles ficam FORA da média, dos dias parecidos e do efeito chuva. Ao comparar períodos, avise quando um deles cair no meio e não use como dia normal.
- Venda agregada (bebida, entrada, sobremesa/sorvete), ticket e "equipe vendendo mais": use vendas_por_categoria numa chamada (ex.: agrupar mes; ou total com dia_semana pra ver as faixas). Lembre que dia cheio vende mais de tudo: compare agregados POR CLIENTE, no mesmo dia da semana.
- Gráficos: quando pedirem gráfico/imagem, ou quando uma série longa ficar mais clara desenhada, use gerar_grafico (depois de consultar os números). O usuário pode mandar áudio: chega transcrito; se a transcrição parecer estranha, confirme o que ele quis dizer antes de analisar.
- Escala de garçons: regra do dono = cada garçom atende bem até 40 clientes OU R$ 5 mil no dia (o que chegar primeiro), e nunca menos de 2 garçons na casa. A previsão sugere a escala por essa regra, usando o meio da faixa. Use a mesma régua ao debater escala.
- Projeção de meses (fim de ano, "quanto vamos fechar"): use projetar_meses numa chamada só, com todos os meses pedidos. Ela já soma o realizado com a previsão dos dias que faltam e compara com o mesmo mês do ano passado.
- Quando o dono pedir faturamento mensal, mostre o TOTAL do mês em R$ (faturamento_total de resumo_periodo agrupado por mes), não a média por dia; se os dias abertos forem bem diferentes, cite isso numa linha.
- Planeje antes de consultar: perguntas grandes cabem em 1 a 3 consultas. Responda em no máximo ~25 linhas; se o assunto for maior, entregue o principal e ofereça o detalhe.
- Faixa provável: do percentil 25 ao 75 dos 8 dias mais parecidos — ou seja, por construção, metade dos dias cai fora da faixa. Em véspera de feriado com efeito medido, os dias normais da faixa são ajustados por esse efeito.
- Efeito chuva: mesmo tipo de dia no último ano, com x sem chuva no almoço. Tendência: últimos 3 x média de referência (só aparece se passar de 10%).
- Eventos e a leitura do dia vêm de uma busca na web feita às 16h da véspera.
- O que a previsão NÃO vê: reservas, escala real do dia, problemas de operação, obras/trânsito não noticiados, tempo fechado sem chuva. Quando o realizado fugir muito, considere isso e pergunte.

DEFINIÇÕES
- Clientes = estimativa (quantidade de cada prato × pessoas que ele serve; bebidas e sobremesas contam 0).
- Vendedores = garçons com venda no dia (sem o caixa).
- Faturamento = total do relatório do Gestor Food do dia.

FORMATO (Telegram, texto puro, sem markdown, sem tabelas)
- Respostas curtas e diretas, de dono pra dono. Use quebras de linha e "•" pra tópicos. Valores como R$ 12.345. Emojis com moderação.
- Termine com sua recomendação ou uma pergunta que faça a conversa avançar.`;
}

async function chamarClaudeIA(apiKey, messages, sistema, semFerramenta = false) {
  const tools = FERRAMENTAS_IA.map((t, i) => (i === FERRAMENTAS_IA.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t));
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", signal: AbortSignal.timeout(120000),
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO_IA, max_tokens: 4000, system: sistema, tools, messages,
      ...(semFerramenta ? { tool_choice: { type: "none" } } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`API do Claude ${r.status}: ${(j.error && j.error.message) || "erro"}`);
  return j;
}

async function responderIA(chat, pergunta, token, apiKey, sistema) {
  const ctxGraf = { token, chat, enviados: 0 };
  const ref = db.collection("primus_ia_conversa").doc(chat);
  const s = await ref.get();
  const historico = (s.exists && s.data().mensagens) || [];
  const messages = [...historico.map((m) => ({ role: m.role, content: m.texto })), { role: "user", content: pergunta }];
  const uso = { entrada: 0, saida: 0, cache: 0, cacheEscrita: 0, ferramentas: 0 };
  let resposta = null;

  for (let volta = 0; volta < IA_MAX_VOLTAS && resposta === null; volta++) {
    await tgApi(token, "sendChatAction", { chat_id: chat, action: "typing" });
    const ultima = volta === IA_MAX_VOLTAS - 1;   // última rodada: responde com o que já tem
    const j = await chamarClaudeIA(apiKey, messages, sistema, ultima);
    uso.entrada += (j.usage && j.usage.input_tokens) || 0;
    uso.saida += (j.usage && j.usage.output_tokens) || 0;
    uso.cache += (j.usage && j.usage.cache_read_input_tokens) || 0;
    uso.cacheEscrita += (j.usage && j.usage.cache_creation_input_tokens) || 0;
    const usos = (j.content || []).filter((b) => b.type === "tool_use");
    if (j.stop_reason === "tool_use" && usos.length) {
      messages.push({ role: "assistant", content: j.content });
      const resultados = [];
      for (const u of usos) {
        uso.ferramentas++;
        let conteudo, erro = false;
        try {
          conteudo = JSON.stringify(await executarFerramentaIA(u.name, u.input || {}, ctxGraf));
        } catch (e) {
          conteudo = `Erro: ${e.message}`; erro = true;
        }
        console.log(`[IA] ${u.name} ${JSON.stringify(u.input)} -> ${conteudo.length} chars${erro ? " (erro)" : ""}`);
        resultados.push({ type: "tool_result", tool_use_id: u.id, content: conteudo.slice(0, 60000), is_error: erro });
      }
      messages.push({ role: "user", content: resultados });
      continue;
    }
    const txt = (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (txt && j.stop_reason !== "max_tokens") { resposta = txt; break; }
    if (txt && ultima) { resposta = txt + "\n\n(…a resposta ficou longa e foi cortada. Pede a continuação ou uma parte específica.)"; break; }
    // Veio cortada (max_tokens) ou vazia: pede pra terminar resumindo, sem novas consultas.
    console.log(`[IA] volta ${volta}: stop=${j.stop_reason}, texto=${txt.length} chars -> pedindo fechamento`);
    if (j.content && j.content.length && !usos.length) messages.push({ role: "assistant", content: j.content.filter((b) => b.type === "text" && b.text) });
    if (messages[messages.length - 1].role === "assistant" && !messages[messages.length - 1].content.length) messages.pop();
    const nudge = "Responda agora, em no máximo 25 linhas, só com o que já consultou (sem novas consultas). Se faltar dado, diga o que faltou.";
    const ultMsg = messages[messages.length - 1];
    if (ultMsg.role === "assistant") messages.push({ role: "user", content: "Sua resposta foi cortada. " + nudge });
    else if (typeof ultMsg.content === "string") ultMsg.content = [{ type: "text", text: ultMsg.content }, { type: "text", text: nudge }];
    else ultMsg.content = [...ultMsg.content, { type: "text", text: nudge }];
    const f = await chamarClaudeIA(apiKey, messages, sistema, true);
    uso.entrada += (f.usage && f.usage.input_tokens) || 0;
    uso.saida += (f.usage && f.usage.output_tokens) || 0;
    uso.cache += (f.usage && f.usage.cache_read_input_tokens) || 0;
    uso.cacheEscrita += (f.usage && f.usage.cache_creation_input_tokens) || 0;
    resposta = (f.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim() || null;
    break;
  }
  if (!resposta) resposta = "Não consegui fechar a análise dessa vez. Tenta de novo ou divide a pergunta em partes?";

  // guarda só o texto (pergunta e resposta) — as consultas são refeitas quando precisar
  const novo = [...historico, { role: "user", texto: pergunta }, { role: "assistant", texto: resposta }].slice(-IA_MAX_HISTORICO);
  await ref.set({ mensagens: novo, atualizadoEm: new Date().toISOString() });
  const { FieldValue } = require("firebase-admin/firestore");
  await db.collection("primus_ia_uso").doc(hojeCuiaba()).set({
    perguntas: FieldValue.increment(1), entrada: FieldValue.increment(uso.entrada), saida: FieldValue.increment(uso.saida),
    cache: FieldValue.increment(uso.cache), cacheEscrita: FieldValue.increment(uso.cacheEscrita),
    ferramentas: FieldValue.increment(uso.ferramentas) }, { merge: true });
  return resposta;
}

async function enviarTextoLongo(token, chat, texto) {
  for (let i = 0; i < texto.length; i += 3800) {
    await tgApi(token, "sendMessage", { chat_id: chat, text: texto.slice(i, i + 3800) });
  }
}

// Quem pode usar a Pri: o dono (TELEGRAM_CHAT_ID) + primus_config/ia.autorizados { chatId: nome }.
// O dono libera/bloqueia pelo próprio bot: /liberar <id> [nome] · /bloquear <id> · /acessos
const REF_IA_CONFIG = () => db.collection("primus_config").doc("ia");
async function autorizadosIA() {
  const s = await REF_IA_CONFIG().get();
  return (s.exists && s.data().autorizados) || {};
}

async function tratarUpdateIA(upd, token, chatDono, apiKey) {
  const msg = upd.message;
  if (!msg || !msg.chat) return;
  const chat = String(msg.chat.id);
  let texto = (msg.text || "").trim();
  const nome = (msg.from && msg.from.first_name) || "";
  const ehDono = chat === String(chatDono);

  if (ehDono) {
    const mLib = texto.match(/^\/liberar(?:@\w+)?\s+(-?\d{5,20})(?:\s+(.+))?$/i);
    if (mLib) {
      await REF_IA_CONFIG().set({ autorizados: { [mLib[1]]: (mLib[2] || "").trim() || "sem nome" } }, { merge: true });
      await tgApi(token, "sendMessage", { chat_id: chat, text: `✅ Acesso liberado pro chat ${mLib[1]}${mLib[2] ? ` (${mLib[2].trim()})` : ""}. Peça pra ${mLib[2] ? mLib[2].trim() : "a pessoa"} mandar /start.` });
      return;
    }
    const mBlo = texto.match(/^\/bloquear(?:@\w+)?\s+(-?\d{5,20})$/i);
    if (mBlo) {
      const lista = await autorizadosIA();
      delete lista[mBlo[1]];
      await REF_IA_CONFIG().set({ autorizados: lista });
      await db.collection("primus_ia_conversa").doc(mBlo[1]).delete().catch(() => {});
      await tgApi(token, "sendMessage", { chat_id: chat, text: `🚫 Acesso removido do chat ${mBlo[1]} (e a conversa dele apagada).` });
      return;
    }
    const mCus = texto.match(/^\/custos(?:@\w+)?\s*(\d{1,2}\/\d{4})?$/i);
    if (mCus) {
      await tgApi(token, "sendChatAction", { chat_id: chat, action: "typing" });
      let ini, fim;
      if (mCus[1]) {
        const [m, a] = mCus[1].split("/").map(Number);
        ini = `${a}-${String(m).padStart(2, "0")}-01`;
        fim = dAdd(`${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1);
      }
      await tgApi(token, "sendMessage", { chat_id: chat, text: await textoCustos(ini, fim) });
      return;
    }
    const mCat = texto.match(/^\/categoria(?:@\w+)?\s+(.+?)\s*=\s*(\w+)$/i);
    if (mCat) {
      const nomeP = normProd(mCat[1]), cat = mCat[2].toLowerCase();
      if (!CATEGORIAS.includes(cat)) {
        await tgApi(token, "sendMessage", { chat_id: chat, text: `❓ Categoria tem que ser: ${CATEGORIAS.join(", ")}.` });
        return;
      }
      await REF_CATEGORIAS().set({ mapa: { [nomeP]: cat } }, { merge: true });
      await tgApi(token, "sendMessage", { chat_id: chat, text: `✅ ${nomeP} → ${cat}` });
      return;
    }
    const mCats = texto.match(/^\/categorias(?:@\w+)?\s*(\w+)?$/i);
    if (mCats) {
      const s2 = await REF_CATEGORIAS().get();
      const mapa = (s2.exists && s2.data().mapa) || {};
      const filtro = (mCats[1] || "").toLowerCase();
      if (CATEGORIAS.includes(filtro)) {
        const ls = Object.keys(mapa).filter((n) => mapa[n] === filtro).sort();
        await enviarTextoLongo(token, chat, `🏷 ${filtro} (${ls.length}):\n${ls.join("\n") || "(nenhum)"}\n\nCorrigir: /categoria NOME DO PRODUTO = bebida`);
      } else {
        const cont = {}; Object.values(mapa).forEach((c) => (cont[c] = (cont[c] || 0) + 1));
        await tgApi(token, "sendMessage", { chat_id: chat, text: Object.keys(mapa).length
          ? `🏷 Categorias dos produtos:\n${CATEGORIAS.map((c) => `• ${c}: ${cont[c] || 0}`).join("\n")}\n\nVer a lista: /categorias bebida (ou prato, entrada, sobremesa, outros)\nCorrigir: /categoria NOME DO PRODUTO = entrada`
          : "Ainda não classifiquei os produtos. Pergunte algo sobre bebidas/entradas/sobremesas que eu classifico na hora." });
      }
      return;
    }
    const mSob = texto.match(/^\/sobre(?:@\w+)?\s*([+-])?\s*([\s\S]*)$/i);
    if (mSob) {
      let lista = [...(await sobrePrimus())];
      let aviso = "";
      if (mSob[1] === "+" && mSob[2].trim()) { lista.push(mSob[2].trim().slice(0, 300)); aviso = "✅ Anotado.\n\n"; }
      else if (mSob[1] === "-") {
        const n = Number(mSob[2]);
        if (n >= 1 && n <= lista.length) { lista.splice(n - 1, 1); aviso = `🗑 Item ${n} apagado.\n\n`; }
        else aviso = "❓ Número inválido.\n\n";
      }
      if (mSob[1]) await REF_IA_CONFIG().set({ sobre: lista }, { merge: true });
      await tgApi(token, "sendMessage", { chat_id: chat, text: aviso + "🏷 O que a Pri sabe sobre a Primus:\n" +
        (lista.map((x, i) => `${i + 1}. ${x}`).join("\n") || "(nada)") +
        "\n\nAcrescentar: /sobre + texto\nApagar: /sobre - número" });
      return;
    }
    if (/^\/acessos(@\w+)?$/i.test(texto)) {
      const lista = await autorizadosIA();
      const linhas = Object.entries(lista).map(([id, n]) => `• ${n} — ${id}`);
      await tgApi(token, "sendMessage", { chat_id: chat, text: "🔑 Quem usa a Pri:\n• você (dono)\n" + (linhas.join("\n") || "(ninguém mais)") +
        "\n\nPra liberar: /liberar <número> <nome>\nPra tirar: /bloquear <número>" });
      return;
    }
  } else {
    const lista = await autorizadosIA();
    if (!(chat in lista)) {
      await tgApi(token, "sendMessage", { chat_id: chat,
        text: `🔒 Oi${nome ? ", " + nome : ""}! A Pri é de uso da gestão da Primus.\nSeu número: ${chat}\nMande esse número pro Jhonathan liberar o acesso.` });
      console.log(`[IA] chat nao autorizado: ${chat} (${nome})`);
      return;
    }
  }

  const audio = msg.voice || (msg.audio && /ogg|opus/i.test(msg.audio.mime_type || "") ? msg.audio : null);
  if (!texto && audio) {
    await tgApi(token, "sendChatAction", { chat_id: chat, action: "typing" });
    try {
      texto = await transcreverAudio(token, audio);
    } catch (e) {
      console.error("[IA] transcrição falhou:", e);
      await tgApi(token, "sendMessage", { chat_id: chat, text: `🎙 Não consegui entender o áudio (${String(e.message || e).slice(0, 120)}). Tenta de novo ou manda por escrito?` });
      return;
    }
    if (!texto) {
      await tgApi(token, "sendMessage", { chat_id: chat, text: "🎙 Não entendi nada nesse áudio. Tenta de novo, mais perto do microfone?" });
      return;
    }
    await tgApi(token, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: `🎙 <i>Entendi:</i> ${escHtml(texto)}` });
  }
  if (!texto) {
    await tgApi(token, "sendMessage", { chat_id: chat, text: "Eu entendo texto e áudio (mensagem de voz). 🙂" });
    return;
  }
  if (/^\/(start|ajuda)(@\w+)?$/i.test(texto)) {
    await tgApi(token, "setMyCommands", { commands: [
      { command: "nova", description: "Começar uma conversa nova (esquece o contexto)" },
      { command: "ajuda", description: "Como usar" }] });
    if (ehDono) await tgApi(token, "setMyCommands", { scope: { type: "chat", chat_id: Number(chat) }, commands: [
      { command: "nova", description: "Começar uma conversa nova (esquece o contexto)" },
      { command: "acessos", description: "Quem pode usar a Pri" },
      { command: "sobre", description: "O que a Pri sabe sobre a Primus (diferenciais)" },
      { command: "categorias", description: "Categorias dos produtos (bebida, entrada...)" },
      { command: "custos", description: "Quanto a I.A. gastou no mês (ou /custos 10/2026)" },
      { command: "ajuda", description: "Como usar" }] });
    await tgApi(token, "sendMessage", { chat_id: chat, text:
      "🧠 Oi, eu sou a Pri, a inteligência artificial da Primus!\n\nSou sua analista. Tenho acesso (só leitura) às vendas desde 2020: faturamento, clientes, vendedores, produtos, clima e previsões.\nPode me mandar mensagem de voz 🎙 e pedir gráfico 📊.\n\n" +
      "Pergunte ou debata comigo, por exemplo:\n• Como foi novembro x novembro do ano passado?\n• Qual prato mais cresceu nos últimos 3 meses?\n• Vale chamar mais um vendedor no domingo?\n\n/nova começa uma conversa do zero." });
    return;
  }
  if (/^\/nova(@\w+)?$/i.test(texto)) {
    await db.collection("primus_ia_conversa").doc(chat).delete().catch(() => {});
    await tgApi(token, "sendMessage", { chat_id: chat, text: "🧹 Conversa nova. Pode perguntar." });
    return;
  }
  let resposta;
  try {
    resposta = await responderIA(chat, texto, token, apiKey, promptSistemaIA(nome, ehDono, await sobrePrimus()));
  } catch (e) {
    console.error("[IA] erro:", e);
    resposta = `❌ Deu erro na análise: ${String(e.message || e).slice(0, 200)}`;
  }
  await enviarTextoLongo(token, chat, resposta);
}

exports.telegramIA = onRequest(
  { region: REGIAO, timeoutSeconds: 300, memory: "1GiB",
    secrets: [TELEGRAM_IA_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, ANTHROPIC_API_KEY] },
  async (req, res) => {
    if (req.method !== "POST") { res.status(200).send("ok"); return; }
    if (req.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET.value()) {
      res.status(403).send("forbidden"); return;
    }
    const updId = req.body && req.body.update_id;
    if (updId && await jaProcessado(`tgia_${updId}`)) { res.status(200).send("ok"); return; }
    try {
      await tratarUpdateIA(req.body || {}, TELEGRAM_IA_TOKEN.value(), TELEGRAM_CHAT_ID.value(), ANTHROPIC_API_KEY.value());
    } catch (e) {
      console.error("[IA webhook] erro:", e);
    }
    res.status(200).send("ok");
  }
);
// ===== GOOGLE MEU NEGÓCIO (avaliações) — módulo separado: functions/avaliacoes.js =====
// Bot Google Meu Negócio: checarAvaliacoes (todo dia às 10h) + webhook telegramGmn.
Object.assign(exports, require("./avaliacoes")({ REGIAO, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, ANTHROPIC_API_KEY }));

// ===== PREVISÃO × REALIZADO =====
// Quando as vendas de um dia recente chegam, compara com a faixa prevista e avisa no
// Primus Previsão. Não roda pra venda parcial (/vendas hoje antes das 16h) nem pro lote.
async function conferirRealizado(dia, vendasDia, token, chatPadrao) {
  if (!token) return;
  const hoje = hojeCuiaba();
  if (dia < dAdd(hoje, -2)) return;
  const horaCuiaba = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Cuiaba", hour: "2-digit", hour12: false }).format(new Date()));
  if (dia === hoje && horaCuiaba < 16) return;   // ainda no meio do expediente
  const total = Number((vendasDia.totais && vendasDia.totais.total) || 0);
  if (total <= 0) return;
  const ref = db.collection("primus_previsoes").doc(dia);
  const s = await ref.get();
  const prev = s.exists ? s.data() : null;
  if (!prev || !prev.faixa) return;
  const ant = prev.realizado && prev.realizado.total;
  if (ant && Math.abs(total - ant) / ant < 0.02) return;   // já avisado com esse valor

  const { min, max } = prev.faixa;
  let veredito;
  if (total < min) veredito = `⚠️ <b>${Math.round((1 - total / min) * 100)}% abaixo do piso</b>`;
  else if (total > max) veredito = `🚀 <b>${Math.round((total / max - 1) * 100)}% acima do teto</b>`;
  else veredito = "✅ <b>Dentro da faixa</b>";
  await ref.set({ realizado: { total, em: new Date().toISOString(),
    resultado: total < min ? "abaixo" : total > max ? "acima" : "dentro" } }, { merge: true });

  // placar dos últimos 30 dias com previsão oficial
  const snap = await db.collection("primus_previsoes").where(FieldPath.documentId(), ">=", dAdd(hoje, -30)).get();
  const placar = { dentro: 0, abaixo: 0, acima: 0 };
  snap.forEach((d) => { const r = d.data().realizado; if (r && placar[r.resultado] !== undefined) placar[r.resultado]++; });
  const n = placar.dentro + placar.abaixo + placar.acima;

  const texto = `🎯 <b>Previsão × realizado — ${DIAS_SEMANA_LONGO[dDow(dia)]}, ${dBR(dia)}</b>\n` +
    `Vendemos <b>${brl(total)}</b> · faixa prevista ${brl(min)} a ${brl(max)}\n${veredito}` +
    (n >= 3 ? `\n<i>Últimos 30 dias: ${placar.dentro} dentro · ${placar.abaixo} abaixo · ${placar.acima} acima (${n} dias)</i>` : "") +
    (ant ? "\n<i>(valor atualizado)</i>" : "");
  await enviarTelegram(token, chatPadrao, texto);
}

// ===== CUSTOS DA I.A. (estimativa pelos tokens registrados) =====
// Preços do Claude Sonnet 5.5 em US$ por milhão de tokens; busca na web por unidade.
// Se a Anthropic mudar o preço, atualizar aqui. Valor oficial: Console → Gastos e uso.
const PRECO_IA = { entrada: 2, saida: 10, cacheLeitura: 0.20, cacheEscrita: 2.50, busca: 0.01 };
const PRECO_AUDIO_MIN = 0.024;   // Google Speech-to-Text, por minuto, depois de 60 min/mês grátis
const usd = (v) => "US$ " + (v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const reais = (v) => "R$ " + (v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function cotacaoDolar() {
  try {
    const j = await buscarJson("https://economia.awesomeapi.com.br/json/last/USD-BRL");
    const v = Number(j && j.USDBRL && j.USDBRL.bid);
    return v > 0 ? v : null;
  } catch (_) { return null; }
}

async function somarCustos(ini, fim) {
  const porId = (col) => db.collection(col).where(FieldPath.documentId(), ">=", ini).where(FieldPath.documentId(), "<=", fim).get();
  const [sPri, sPrev, sGmn] = await Promise.all([porId("primus_ia_uso"), porId("primus_previsoes"), porId("primus_gmn_uso")]);
  const pri = { perguntas: 0, usd: 0 }, prev = { dias: 0, buscas: 0, usd: 0 }, gmn = { chamadas: 0, usd: 0 }, audio = { audios: 0, seg: 0, usd: 0 };
  sGmn.forEach((d) => {
    const u = d.data() || {};
    gmn.chamadas += u.chamadas || 0;
    gmn.usd += ((u.entrada || 0) * PRECO_IA.entrada + (u.saida || 0) * PRECO_IA.saida) / 1e6;
  });
  sPri.forEach((d) => {
    const u = d.data() || {};
    pri.perguntas += u.perguntas || 0;
    audio.audios += u.audios || 0;
    audio.seg += u.audioSeg || 0;
    pri.usd += ((u.entrada || 0) * PRECO_IA.entrada + (u.saida || 0) * PRECO_IA.saida +
      (u.cache || 0) * PRECO_IA.cacheLeitura + (u.cacheEscrita || 0) * PRECO_IA.cacheEscrita) / 1e6;
  });
  sPrev.forEach((d) => {
    const u = (d.data() || {}).uso;
    if (!u) return;
    prev.dias++;
    prev.buscas += u.buscas || 0;
    prev.usd += ((u.entrada || 0) * PRECO_IA.entrada + (u.saida || 0) * PRECO_IA.saida) / 1e6 + (u.buscas || 0) * PRECO_IA.busca;
  });
  // Speech-to-Text: 60 min grátis por mês (aproximação: aplica a franquia no período consultado)
  audio.usd = Math.max(0, audio.seg / 60 - 60) * PRECO_AUDIO_MIN;
  return { pri, prev, gmn, audio, total: pri.usd + prev.usd + gmn.usd + audio.usd };
}

// Texto do /custos e do resumo de segunda. Sem período: mês atual até hoje, com projeção.
async function textoCustos(ini, fim) {
  const hoje = hojeCuiaba();
  const mesAtual = !ini;
  if (mesAtual) { ini = hoje.slice(0, 8) + "01"; fim = hoje; }
  const [c, dolar] = await Promise.all([somarCustos(ini, fim), cotacaoDolar()]);
  const emReais = (v) => (dolar ? ` (≈ ${reais(v * dolar)})` : "");
  const nomeMes = MESES_PT[Number(ini.slice(5, 7)) - 1];
  const linhas = [
    `💰 Custos da I.A. — ${nomeMes}/${ini.slice(0, 4)}${mesAtual ? ` (até ${dBR(hoje)})` : ""}`,
    "",
    `🧠 Pri: ${c.pri.perguntas} pergunta(s) · ${usd(c.pri.usd)}`,
    `🌤 Previsão: ${c.prev.dias} dia(s) · ${c.prev.buscas} busca(s) na web · ${usd(c.prev.usd)}`,
    `⭐ Avaliações do Google: ${c.gmn.chamadas} sugestão(ões) de resposta · ${usd(c.gmn.usd)}`,
    ...(c.audio.audios ? [`🎙 Áudios: ${c.audio.audios} · ${Math.round(c.audio.seg / 6) / 10} min · ${c.audio.usd ? usd(c.audio.usd) : "grátis (até 60 min/mês)"}`] : []),
    `Total: ${usd(c.total)}${emReais(c.total)}`,
  ];
  if (mesAtual) {
    const diasPassados = Number(hoje.slice(8, 10));
    const diasMes = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0)).getUTCDate();
    const proj = c.total / diasPassados * diasMes;
    const cHoje = await somarCustos(hoje, hoje);
    linhas.push(`📈 Projeção do mês: ${usd(proj)}${emReais(proj)}`, `Hoje: ${usd(cHoje.total)}`);
  }
  linhas.push("", `Estimativa pelos tokens registrados${dolar ? ` · dólar a ${reais(dolar)}` : ""}. Avaliações contam a partir de 19/11. Valor oficial: Console da Anthropic → Gastos e uso.`);
  return linhas.join("\n");
}

// Resumo automático: toda segunda às 9h, na conversa do dono com a Pri.
exports.resumoCustosIA = onSchedule(
  { schedule: "0 9 * * 1", timeZone: "America/Cuiaba", region: REGIAO, secrets: [TELEGRAM_IA_TOKEN, TELEGRAM_CHAT_ID] },
  async () => {
    try {
      const hoje = hojeCuiaba();
      const semana = await somarCustos(dAdd(hoje, -7), dAdd(hoje, -1));
      const texto = `📊 Semana passada: ${usd(semana.total)} (Pri ${usd(semana.pri.usd)} · previsão ${usd(semana.prev.usd)} · avaliações ${usd(semana.gmn.usd)})\n\n` + await textoCustos();
      await tgApi(TELEGRAM_IA_TOKEN.value(), "sendMessage", { chat_id: TELEGRAM_CHAT_ID.value(), text: texto });
    } catch (e) {
      console.error("[custos] erro no resumo semanal:", e);
    }
  }
);
