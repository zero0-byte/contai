<div align="center">

# 💸 Cont.Ai

**Controle de gastos pensado para o mês de quem recebe salário: do dia do pagamento até a véspera do próximo.**

Um app web instalável (PWA) para saber, a qualquer momento, quanto já foi gasto, quanto ainda dá para gastar e quanto vai sobrar.

[**Abrir o app →**](https://appcontai.netlify.app)

![JavaScript](https://img.shields.io/badge/JavaScript-puro-F7DF1E?logo=javascript&logoColor=black)
![PWA](https://img.shields.io/badge/PWA-instal%C3%A1vel-5A0FC8?logo=pwa&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Auth%20%2B%20Firestore-FFCA28?logo=firebase&logoColor=black)
![Netlify](https://img.shields.io/badge/Netlify-deploy%20cont%C3%ADnuo-00C7B7?logo=netlify&logoColor=white)
![Testes](https://img.shields.io/badge/testes-42%20passando-34d399)
![Sem build](https://img.shields.io/badge/build-nenhum-94a3b8)

<img src="docs/img/banner.png" alt="Telas do Cont.Ai: resumo do período, novo gasto, tema claro, cartões e comparação de meses" width="100%">

</div>

## A ideia

A maioria dos apps de finanças organiza tudo pelo mês do calendário, mas o dinheiro de quem é CLT não funciona assim: ele chega no dia 5, no dia 15, no quinto dia útil. O Cont.Ai conta o mês **a partir do dia em que o salário cai** e responde três perguntas logo na primeira tela:

- **Quanto eu já gastei** neste período?
- **Quanto ainda posso gastar**, e quanto isso dá por dia até o próximo pagamento?
- **Quanto vai sobrar** se eu mantiver o limite?

Tudo também aparece em **horas de trabalho** (o valor da hora sai do salário, no mesmo cálculo da CLT), para que um gasto de R$ 210 vire "8,9h de trabalho".

## Funcionalidades

| | |
|---|---|
| 📅 **Mês do salário** | O período vai do dia do pagamento até a véspera do mesmo dia no mês seguinte. Também funciona para renda variável (freelas e bicos). |
| ⚡ **Lançar em segundos** | Gastei, Recebi ou Guardei na mesma tela. Os gastos que mais se repetem viram botões de um toque. |
| 🍩 **Por categoria** | Gráfico de rosca (toque numa fatia para filtrar), limite por categoria e comparação com o mês anterior (▲ subiu, ▼ caiu). |
| 💳 **Cartões de crédito** | Em qual fatura cai cada compra, quando fecha, quando vence, limite usado, parcelamentos e ajuste do valor da fatura. |
| 🐷 **Guardado e metas** | Saldo do que foi guardado, retiradas do período e o quanto falta por mês para cada meta. |
| 🤝 **Dividir gastos** | Divida com o e-mail de outra pessoa: o gasto aparece na conta dela para aceitar ou recusar. |
| 🏦 **Importar extrato** | Arquivos OFX ou CSV do banco ou da fatura, com prévia e sem duplicar lançamentos. |
| 📊 **Exportar planilha** | Um arquivo `.xlsx` de verdade, gerado no navegador, com resumo mensal e tabela dinâmica. |
| 🔁 **Gastos fixos e lembretes** | Aluguel, internet e assinaturas lançados sozinhos no dia; aviso de contas e faturas vencendo. |
| 📴 **Funciona sem internet** | Lançamentos feitos offline ficam no aparelho e sobem sozinhos quando a conexão volta. |
| 🧭 **Passo a passo** | No primeiro login, um tour guiado mostra cada parte da tela. Cada novidade entra no tour. |
| 🌗 **Tema claro e escuro** | Segue o sistema ou fica fixo, e respeita a área segura do iPhone. |

## Telas

<table>
  <tr>
    <td align="center"><img src="docs/img/1-inicio.png" width="230" alt="Resumo do período"><br><sub>Resumo do período</sub></td>
    <td align="center"><img src="docs/img/2-lancar.png" width="230" alt="Novo gasto"><br><sub>Novo gasto</sub></td>
    <td align="center"><img src="docs/img/3-categorias.png" width="230" alt="Por categoria"><br><sub>Por categoria</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/4-cartoes.png" width="230" alt="Cartões e faturas"><br><sub>Cartões e faturas</sub></td>
    <td align="center"><img src="docs/img/6-comparar.png" width="230" alt="Comparar meses"><br><sub>Comparar meses</sub></td>
    <td align="center"><img src="docs/img/5-menu.png" width="230" alt="Menu"><br><sub>Menu</sub></td>
  </tr>
</table>

<sub>As telas usam dados de exemplo.</sub>

## Como foi feito

O Cont.Ai é um projeto pessoal que eu desenvolvi usando **IA como ferramenta de desenvolvimento** (Claude Code). Eu defino o que o app precisa fazer, testo no meu iPhone no dia a dia e decido o que entra; a IA me ajuda a escrever, revisar e testar o código. Cada mudança passa por um pull request com prévia publicada, e vai para produção ao entrar na `main`.

Algumas decisões do projeto:

- **Sem framework e sem build.** HTML, CSS e JavaScript puro em módulos ES. O que está no repositório é exatamente o que roda no navegador.
- **Sem dependências no app.** Até a planilha `.xlsx` (que é um ZIP com XML dentro) é montada à mão em [`xlsx.js`](xlsx.js).
- **Contas separadas da interface.** Faturas, extratos, lembretes e comparações ficam em módulos sem Firebase, cobertos por testes com o `node --test`, sem instalar nada.
- **Offline primeiro.** O Firestore guarda uma cópia no aparelho (IndexedDB) e o service worker guarda os arquivos do app.

## Arquitetura

```mermaid
flowchart LR
  subgraph Aparelho["📱 iPhone / navegador"]
    UI["PWA<br/>HTML + CSS + JS"]
    SW["Service worker<br/>(cache do app)"]
    IDB[("Cópia offline<br/>IndexedDB")]
  end
  subgraph Google["Firebase"]
    AUTH["Authentication<br/>e-mail e senha"]
    FS[("Firestore<br/>dados de cada conta")]
  end
  subgraph Netlify["Netlify"]
    CDN["Site estático<br/>+ cabeçalhos de segurança"]
  end
  GH["GitHub<br/>main"] -- deploy automático --> CDN
  GH -- GitHub Action --> RULES["Regras do Firestore"]
  RULES --> FS
  CDN --> UI
  UI <--> SW
  UI <--> IDB
  UI <--> AUTH
  IDB <-. sincroniza .-> FS
```

| Camada | Tecnologia |
|---|---|
| Interface | HTML, CSS e JavaScript (módulos ES), PWA com service worker |
| Login | Firebase Authentication (e-mail e senha, com e-mail confirmado) |
| Dados | Cloud Firestore com cache offline persistente |
| Hospedagem | Netlify, com deploy a cada merge na `main` e prévia em cada pull request |
| Regras do banco | Publicadas por uma GitHub Action a cada mudança em `firestore.rules` |
| Testes | `node --test`, 42 testes das regras de negócio, sem dependências |

## Segurança

- **Cada conta só enxerga os próprios dados.** As [regras do Firestore](firestore.rules) conferem o dono de cada documento e validam o formato de tudo o que é gravado.
- **E-mail confirmado é obrigatório.** As regras exigem `email_verified`, então não dá para criar conta com o e-mail de outra pessoa.
- **Nenhum segredo no código.** As chaves de servidor ficam nas variáveis do Netlify e nos segredos do GitHub. A chave do Firebase que aparece no código é a chave pública de app web, feita para ficar no navegador; quem protege os dados são as regras.
- **Cabeçalhos de segurança** no [`netlify.toml`](netlify.toml): Content Security Policy restrita, HSTS, `X-Frame-Options` e outros.
- **Texto digitado pelo usuário é sempre escapado** antes de ir para a tela.
- **Sair da conta apaga a cópia offline** guardada no navegador.

## Rodar localmente

Não há nada para instalar. O app precisa ser aberto por HTTP (módulos ES e service worker não funcionam abrindo o arquivo direto):

```bash
git clone https://github.com/zero0-byte/contai.git
cd contai
python3 -m http.server 8000     # ou: npx serve .
```

Depois abra `http://localhost:8000`. Para rodar os testes (Node 20 ou mais novo):

```bash
npm test
```

## Estrutura

```
├── index.html            telas do app
├── styles.css            tema claro/escuro e layout mobile
├── core.js               Firebase, regras do período, formatação e gravação
├── app.js                tela principal: resumo, categorias, lançamentos
├── billing.js            contas das faturas do cartão (sem Firebase)
├── statement.js          leitura de extratos OFX e CSV (sem Firebase)
├── xlsx.js               gerador de planilha .xlsx sem biblioteca
├── tour.js               passo a passo do primeiro login
├── sw.js                 service worker
├── firestore.rules       regras de segurança do banco
├── tests/                testes das regras de negócio
├── netlify/              funções do servidor
└── docs/                 documentação técnica e imagens
```

A explicação detalhada de cada parte (modelo de dados, regras do período, cartões, importação de extrato, publicação) está em [**docs/DOCUMENTACAO.md**](docs/DOCUMENTACAO.md).

## Autor

Feito por **Vinicius** ([@zero0-byte](https://github.com/zero0-byte)), com a ajuda do Claude Code.

<sub>© 2026 Vinicius. Todos os direitos reservados. O código está aqui para consulta e portfólio.</sub>
