// ============================================================
// PRIMUS ETIQUETAS - js/ui.js (v2)
// v2: campoQuantidade() - quantidade digitada ou pelos botoes - e +
// Utilitarios de tela compartilhados (telas, modais, avisos, texto)
// ============================================================

export const $ = (id) => document.getElementById(id);

export function mostrarTela(id) {
  for (const t of document.querySelectorAll(".tela")) t.hidden = t.id !== id;
  window.scrollTo(0, 0);
}

export function mostrarErro(idCaixa, msg) {
  const el = $(idCaixa);
  el.textContent = msg || "";
  el.hidden = !msg;
}

export function ocupado(botao, sim, textoOcupado) {
  if (sim) {
    botao.dataset.texto = botao.textContent;
    botao.textContent = textoOcupado || "Aguarde...";
    botao.disabled = true;
  } else {
    botao.textContent = botao.dataset.texto || botao.textContent;
    botao.disabled = false;
  }
}

export function abrirModal(id) {
  $(id).hidden = false;
  $(id).scrollTop = 0;
  document.body.classList.add("com-modal");
}

export function fecharModal(id) {
  $(id).hidden = true;
  if (!document.querySelector(".modal:not([hidden])")) document.body.classList.remove("com-modal");
}

export function fecharTodosModais() {
  for (const m of document.querySelectorAll(".modal")) m.hidden = true;
  document.body.classList.remove("com-modal");
}

let timerAviso = null;
export function aviso(msg) {
  const el = $("aviso");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => { el.hidden = true; }, 3200);
}

export function escapar(texto) {
  return String(texto == null ? "" : texto)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function focarSemRolar(id) {
  const el = $(id);
  if (el) el.focus({ preventScroll: true });
}

// Quantidade: digitar no campo ou usar os botoes - e +. O valor fica sempre entre 1 e max.
// Enquanto digita, o campo vazio mantem o ultimo valor valido; ao sair do campo, ele volta a mostrar esse valor.
export function campoQuantidade({ campo, menos, mais, max, aoMudar }) {
  const c = $(campo), bMenos = $(menos), bMais = $(mais);
  let valor = 1;
  const limitar = (n) => Math.min(max, Math.max(1, n));
  const botoes = () => { bMenos.disabled = valor <= 1; bMais.disabled = valor >= max; };
  function desenhar() {
    if (document.activeElement !== c) c.value = String(valor);
    botoes();
  }
  function mudar(n) {
    valor = limitar(n);
    desenhar();
    aoMudar(valor);
  }
  bMenos.addEventListener("click", () => mudar(valor - 1));
  bMais.addEventListener("click", () => mudar(valor + 1));
  c.addEventListener("focus", () => c.select());
  c.addEventListener("input", () => {
    const digitos = c.value.replace(/\D/g, "").slice(0, String(max).length);
    if (digitos !== c.value) c.value = digitos;
    if (digitos === "") return;
    const n = Number(digitos);
    if (n > max) {
      c.value = String(max);
      aviso(`No máximo ${max} etiquetas por vez.`);
    }
    valor = limitar(n);
    botoes();
    aoMudar(valor);
  });
  c.addEventListener("blur", () => { c.value = String(valor); });
  c.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); c.blur(); } });
  return {
    obter: () => valor,
    definir: (n) => { valor = limitar(n); desenhar(); },
    desenhar
  };
}
