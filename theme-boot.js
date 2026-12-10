// Aplica o tema escolhido antes de a página aparecer, para não piscar o tema errado.
// Script comum (não módulo) carregado no <head>; o resto do tema fica em theme.js.
(function () {
  try {
    var theme = localStorage.getItem("contai.theme");
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  } catch (e) {}
})();
