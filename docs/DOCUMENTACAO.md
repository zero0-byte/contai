# Cont.Ai — documentação técnica

> Visão geral do projeto no [README](../README.md). Aqui ficam os detalhes de cada parte do app.

Controle de gastos em HTML/CSS/JS puro (sem build), com Firebase Auth (e-mail/senha) e Firestore.

- **Dois jeitos de receber:** salário fixo (valor e dia do pagamento) ou renda variável (cada entrada é lançada)
- **Mês do usuário:** do dia do pagamento, ou do dia escolhido, até a véspera do mesmo dia no mês seguinte
- **Limite de gastos:** quanto se pode gastar por mês; o resumo mostra quanto vai sobrar
- **Recebimentos:** freelas, bicos e extras lançados pelo **+ → Recebi**, nos dois modos
- **Guardado:** saldo do que você tem guardado, com cada vez que guardou ou tirou, e quanto ainda dá para guardar no período
- **Categorias suas:** nenhuma vem pronta; cada nome novo digitado num gasto vira categoria
- **Instalação guiada:** na primeira visita pelo celular, um passo a passo para iPhone ou Android
- **Passo a passo do app:** no primeiro login, um tour que destaca cada parte da tela e explica para que serve; dá para pular e rever pelo menu ☰
- **Horas de trabalho (opcional):** todo valor também aparece em horas; o valor da hora é
  calculado pelo salário (CLT), digitado (PJ) ou deixado em branco (renda variável)
- **PWA:** instalável na tela de início do iPhone, com cache offline
- **Chat com o Claude (desligado, ver `CHAT_ENABLED` em `netlify/edge-functions/claude.js`):** conversa dentro do app, com acesso de leitura e escrita aos gastos
- **Repetir gasto com um toque:** os gastos que você mais repete viram botões no topo do lançamento
- **Menu ☰:** colar lista de gastos, gastos fixos, categorias, metas, comparar meses, exportar planilha
- **Parcelamentos, reserva para impostos (PJ) e limite por categoria**
- **Lembretes:** contas fixas e faturas vencendo e o limite do mês, com notificação no celular mesmo com o app fechado
- **Importar extrato:** arquivo OFX ou CSV do banco ou da fatura do cartão, com prévia e sem duplicar
- **Cartões de crédito:** quanto já tem na fatura aberta (contando os gastos fixos do cartão antes de serem lançados), a fatura fechada que falta pagar e o limite usado
- **Dividir com o e-mail da pessoa:** o gasto dividido aparece na conta dela para aceitar ou recusar (`shares/` no Firestore)

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html` | Estrutura das telas (login, resumo, lista, lançamento, chat, ajustes) |
| `styles.css` | Tema escuro, layout mobile, respeito às safe areas do iPhone |
| `core.js` | Configuração, Firebase, regras de ciclo, formatação e CRUD |
| `app.js` | Tela de gastos: autenticação, resumo, categorias, lançamentos |
| `chat.js` | Chat com o Claude: streaming, ferramentas e histórico |
| `netlify/edge-functions/claude.js` | `/api/chat`: confere o login e chama a Anthropic com a chave do servidor |
| `install.js` | Popup "Use o Cont.Ai como app" (iPhone / Android) |
| `sheets.js` | Arrastar a barrinha do topo de uma aba para baixo fecha a aba |
| `panel.js` | Aba genérica do menu e das telas extras; `el()` monta elementos sem HTML em texto |
| `bulk.js` | Colar lista de gastos: lê o texto, sugere categorias e mostra a prévia |
| `recurring.js` | Tela dos gastos fixos (o lançamento automático fica em `core.js`) |
| `catmanager.js` | Tela de categorias: nome, ícone, limite, juntar e apagar |
| `goals.js` | Metas do guardado e o progresso de cada uma |
| `history.js` | Comparar meses: gráfico de gasto x limite, tabela e o que mais subiu |
| `export.js` | Exportar tudo em CSV para Excel ou Google Planilhas |
| `cards.js` | Tela dos cartões: faturas, compras de cada fatura e cadastro |
| `reminders.js` | Tela de lembretes, notificações neste aparelho e o aviso ao abrir o app |
| `alerts.js` | O que vence e o aviso de limite, sem Firebase (app e função agendada) |
| `netlify/functions/reminders.mjs` | Função agendada: todo dia às 8h manda as notificações |
| `netlify/edge-functions/push.js` | `/api/push`: diz ao app se as notificações estão configuradas |
| `netlify/lib/` | Web Push (VAPID e aes128gcm) e Firestore REST, sem dependências |
| `scripts/vapid-keys.mjs` | Gera o par de chaves das notificações |
| `import.js` | Tela de importar extrato: escolher o arquivo, prévia e salvar |
| `statement.js` | Leitura do OFX e do CSV dos bancos, sem Firebase |
| `billing.js` | Contas da fatura (em qual cai a compra, quando fecha e vence), sem Firebase |
| `tests/` | Testes das contas puras (`npm test`, sem dependências) |
| `manifest.webmanifest` | Metadados do PWA |
| `sw.js` | Service worker (cache do shell) |
| `firestore.rules` | Regras de segurança |
| `netlify.toml` | Publicação: cabeçalhos, CSP e política de cache |
| `icons/` | Ícones do app |

## Meu dinheiro (o plano)

Botão 🎯 no topo, salvo em `users/{uid}.settings` e sincronizado entre aparelhos.
A primeira pergunta é **"Como você recebe?"**:

| | Salário fixo | Varia (bicos, freelas) |
|---|---|---|
| Quanto você recebe por mês? | o salário | não aparece |
| Que dia o salário cai? / Que dia seu mês começa? | dia do pagamento | dia escolhido (normalmente 1) |
| Quanto quer gastar, no máximo, por mês? | até o valor do salário | qualquer valor |
| Mostrar gastos em horas de trabalho | liga/desliga | idem |
| Quantas horas você trabalha por semana? | padrão 44h; a hora é salário ÷ (semana × 5) | não aparece |
| Quanto você ganha / cobra por hora? | só com "Eu sei quanto ganho por hora" | opcional; vazio = sem horas |

O divisor semana × 5 é o mesmo da CLT: 44h por semana dão 220h no mês. Planos de
antes desta versão que tinham um valor por hora ficam no modo "Eu sei quanto ganho
por hora" (`rateMode: "manual"`), sem mudar nada para quem já usava.

O dia vai de 1 a 28: acima disso o mês do app sumiria em fevereiro. No código esse
período se chama "ciclo"; nas telas ele é sempre "mês" ou "período".

**Recebimentos** (`users/{uid}/incomes`) são lançados pelo **+ → Recebi**. No
salário fixo eles somam como extras; na renda variável eles são toda a renda.

A linha de sobra do resumo (`planFor` em `core.js`):

| Situação | Rótulo | Valor |
|---|---|---|
| Salário fixo, mês em andamento | Vai sobrar | salário + extras − o maior entre gasto e limite |
| Renda variável, mês em andamento | Sobrando até agora | recebido − gasto |
| Mês encerrado (os dois modos) | Sobrou | recebido − gasto |

Passar do limite come a sobra antes de virar dívida: é isso que a barra mostra
ficando amarela.

### Guardado

O card **🐷 Guardado** mostra o saldo de todos os tempos (soma de `users/{uid}/savings`,
com "guardei" somando e "tirei" subtraindo), quanto entrou nele no período aberto e
quanto ainda dá para guardar: a sobra do período (`planFor`) menos o que já foi
guardado nele. Guardar não é gasto: não entra no limite nem no "Gasto no período".

Lança-se pelo **+ Guardar** do card ou pelo **+ → Guardei**; o **Tirar** registra uma
retirada. Na primeira vez, lance quanto você já tem guardado hoje.

Planos salvos antes desta versão tinham `settings.savings` (meta de poupança) em
vez de `settings.limit`; ao carregar, o limite é calculado como renda − meta.

Mudar o dia de início redesenha todos os períodos. Os lançamentos não se movem:
eles têm data própria e apenas passam a ser agrupados de outro jeito.

O plano também pode ser mudado pelo chat (`ajustar_plano`), com confirmação.

## O chat

Botão 💬 no topo da tela. O Claude recebe, a cada mensagem, o ciclo atual inteiro
(totais, categorias, gastos com os ids e recebimentos) e pode agir através de
seis ferramentas: `lancar_gasto`, `lancar_recebimento`, `editar_gasto`,
`excluir_gasto`, `consultar_ciclo` e `ajustar_plano`.

Cada ação executada aparece como uma linha confirmada na conversa (`✓ Lançado: R$ 32,00…`)
e reflete na hora na tela de gastos — a lista é um `onSnapshot`. Para desfazer, é só
tocar no lançamento e editar ou excluir na mão.

A conversa fica salva em `users/{uid}/chat` e pode ser apagada pelo 🗑 (os gastos
não são afetados).

### Sem chave no aparelho: a Edge Function

Ninguém digita chave no app. O navegador manda a conversa para **`/api/chat`**, no
próprio site, com o token de login do Firebase. Quem responde é a Edge Function
[`netlify/edge-functions/claude.js`](netlify/edge-functions/claude.js), que:

1. confere o token no Firebase (`accounts:lookup`) e recusa quem não está logado;
2. recusa e-mails fora de `CHAT_ALLOWED_EMAILS`;
3. chama a Anthropic com a chave de `ANTHROPIC_API_KEY` e devolve o stream como veio.

Modelo (`claude-opus-5`), `max_tokens`, `effort: "low"` e `fallbacks` são decididos
na função, não no navegador, então ninguém usa o endpoint para outro modelo ou
para respostas enormes. Edge Functions esperam a resposta sem contar esse tempo no
limite de CPU, então o streaming longo funciona.

**Configuração (uma vez só):** no Netlify, **Project configuration → Environment
variables → Add a variable**:

| Variável | Valor |
|---|---|
| `ANTHROPIC_API_KEY` | chave criada em `console.anthropic.com/settings/keys` (marque como secreta) |
| `CHAT_ALLOWED_EMAILS` | e-mails liberados, separados por vírgula; `*` libera qualquer conta logada |

Depois, um novo deploy (qualquer `git push`, ou **Deploys → Trigger deploy**) para a
função passar a enxergar as variáveis. O uso é cobrado nos créditos da conta da
Anthropic dona da chave; a assinatura do Claude.ai não serve para isso.

Com `*`, qualquer pessoa que criar conta no app conversa usando os seus créditos.
Para abrir o chat a outras pessoas sem esse risco, o próximo passo seria um limite
de mensagens por dia por usuário na função.

## Recursos do menu e do lançamento

- **Repetir com um toque** (`frequentExpenses` em `core.js`): entre os últimos 300
  gastos, os que se repetem ao menos 2 vezes com a mesma categoria, descrição e valor
  (parcelas e gastos fixos ficam de fora) viram botões no topo de "Novo gasto". Um
  toque lança na data da aba, e o aviso traz **Desfazer**.
- **Colar lista** (`bulk.js`): linhas "dia 22" ou "22/09" mudam a data dos itens de
  baixo; em cada item o número é o valor (prefere o que tem centavos) e o resto é a
  descrição. A categoria vem do que você já usou para a mesma descrição, senão de
  palavras conhecidas (`CATEGORY_WORDS`), senão "Outros". Colar a mesma lista de novo
  não duplica (mesma data, valor e descrição são pulados).
- **Gastos fixos** (`users/{uid}/recurring`): ao abrir o app, `runRecurring` lança os
  vencidos, até 3 meses para trás. O id do gasto lançado é `fixo-{id}-{AAAA-MM}`, então
  dois aparelhos abertos ao mesmo tempo não duplicam.
- **Parcelamentos:** o valor digitado é o total; as parcelas vão uma por mês com o
  mesmo `group`, e a primeira leva os centavos que sobram. Ao editar uma parcela, dá
  para excluir a compra inteira.
- **Reserva para impostos** (`settings.taxRate`, 0 a 50%): sai de tudo o que entra
  (salário e recebimentos) antes da sobra; o resumo mostra quanto separar.
- **Limite por categoria** (`limit` em cada categoria): a barra do card "Por categoria"
  passa a medir o limite, fica amarela a partir de 80% e vermelha acima; lançar um
  gasto que cruza essas marcas mostra um aviso. Tocar numa categoria filtra a lista.
- **Metas** (`users/{uid}/goals`): cada movimentação do guardado pode ter `goal`; o
  progresso é o que foi guardado nela menos o que foi tirado.
- **Comparar meses:** um gráfico só (gasto x limite, uma escala); o guardado fica na
  tabela, porque é outra grandeza.
- **Exportar planilha:** CSV com ponto e vírgula e vírgula decimal (padrão brasileiro)
  e BOM, para o Excel abrir os acentos certo. No celular abre a folha de compartilhar.

## Buscar e dividir gastos

- **Buscar lançamentos** (`search.js`, menu ☰): procura em todos os meses, sem acento e
  sem diferenciar maiúsculas, na descrição, na categoria e no nome de quem dividiu. Todas
  as palavras digitadas precisam aparecer. Mostra o total achado; tocar abre o lançamento.
- **Dividir gasto** (`split` no gasto): o valor digitado é o total da conta, mas o gasto
  guarda em `amount` só a sua parte, que é o que conta no limite e nos totais. O resto
  fica em `split: { with, total, other, paidBy, open }`. Quem pagou tem a receber a parte
  do outro. Dividir e parcelar ao mesmo tempo não é possível.
- **Contas divididas** (`splits.js`, menu ☰): saldo por pessoa com os gastos em aberto
  (`split.open`), agrupando nomes sem diferenciar maiúsculas e acentos. **Acertar** marca
  todos como `open: false` e zera a conta.

## Lembretes

Menu ☰ → **Lembretes** (`reminders.js`, as contas em `alerts.js`):

- **Próximos 7 dias:** gastos fixos ativos (os pagos no cartão ficam de fora: já estão
  na fatura) e as faturas dos cartões com valor, a fechada que falta pagar e a aberta.
- **O que avisar** (`users/{uid}/reminders/prefs`): contas fixas, faturas, limite do
  mês e com quantos dias de antecedência (0 a 7). O vencimento é avisado nesse dia e no
  próprio dia. O limite, ao chegar a 80% e ao passar de 100%, uma vez cada por mês
  (`lastLimit` guarda o último aviso).
- **Ao abrir o app**, uma vez por dia, um aviso do que vence hoje ou amanhã. Funciona
  sem configurar nada.
- **Notificações com o app fechado** (Web Push): "Ligar notificações neste aparelho"
  pede permissão e guarda a inscrição em `users/{uid}/devices/{id}`. No iPhone só
  funciona com o app instalado na tela de início, no iOS 16.4 ou mais novo. Todo dia às
  8h (11h UTC) a função agendada `netlify/functions/reminders.mjs` lê, com a conta de
  serviço, os dados de quem tem aparelho inscrito, calcula os avisos do dia e manda.
  Aparelho que desinstalou (resposta 404/410) é apagado.

**Configuração das notificações (uma vez só).** Sem isso o botão diz que não estão
configuradas, e o resto dos lembretes funciona igual.

1. Chaves VAPID: rode `node scripts/vapid-keys.mjs` (ou `npx web-push generate-vapid-keys`).
2. Conta de serviço: Console do Firebase → ⚙ **Configurações do projeto → Contas de
   serviço → Gerar nova chave privada**. Do JSON baixado, use `client_email` e `private_key`.
3. No Netlify, **Project configuration → Environment variables** (escopo Functions):

| Variável | Valor |
|---|---|
| `VAPID_PUBLIC_KEY` | a chave pública do passo 1 |
| `VAPID_PRIVATE_KEY` | a chave privada do passo 1 (secreta) |
| `VAPID_SUBJECT` | `mailto:` + um e-mail seu |
| `FIREBASE_CLIENT_EMAIL` | o `client_email` do JSON |
| `FIREBASE_PRIVATE_KEY` | o `private_key` do JSON, inteiro, com `-----BEGIN…` (secreta) |

4. Um novo deploy para as funções verem as variáveis.

A conta de serviço lê e grava tudo no Firestore, sem passar pelas regras: por isso
só ela e só no Netlify. Não coloque o JSON inteiro numa variável (o limite das
variáveis das funções é 4 KB no total).

## Importar extrato

Menu ☰ → **Importar extrato** (`import.js`, a leitura em `statement.js`):

- **Arquivo:** OFX (padrão de quase todos os bancos) ou CSV. No CSV, as colunas de data,
  descrição e valor são achadas pelo nome (Data, Lançamento, Histórico, Valor, Débito,
  Crédito, `date,title,amount` do Nubank...) ou, sem cabeçalho, pelo conteúdo. Valores
  em "1.234,56" ou "1234.56", datas em "22/09/2026" ou "2026-09-22". Arquivo em
  Windows-1252 (comum nos bancos) é lido com os acentos certos.
- **Sinal:** no extrato da conta, saída é gasto e entrada é recebimento. Na fatura do
  cartão em CSV as compras vêm positivas (vale o sinal da maioria das linhas); no OFX,
  saída é sempre negativa.
- **Prévia:** gastos vêm marcados, com a categoria sugerida como no "Colar lista".
  Pagamento de fatura, aplicações, resgates e transferências entre contas vêm
  desmarcados (não são gasto novo). Entradas vêm desmarcadas: o salário fixo já conta
  pelo plano; marque o freela ou o pix que quiser lançar.
- **É a fatura de um cartão?** Escolhendo o cartão, os gastos entram nele (`card`).
- **Sem duplicar:** cada linha vira um documento com id fixo (`imp-…`, do FITID do OFX
  ou de data + valor + descrição). Importar o mesmo arquivo de novo pula o que já
  existe, e também o que foi lançado à mão com a mesma data, valor e descrição.

## Cartões de crédito

- **Cadastro** (`users/{uid}/cards`, menu ☰ → Cartões e faturas): nome, dia em que a
  fatura fecha, dia em que vence e o limite (opcional).
- **No lançamento**, "Como pagou?" aparece quando há cartão: à vista (dinheiro, Pix,
  débito) ou um dos cartões. O gasto guarda o id em `card` e a dica mostra em qual
  fatura ele entra. Parcelas no cartão caem uma em cada fatura. Gastos fixos também
  podem ser no cartão (Netflix, Spotify).
- **O gasto conta no mês em que foi feito**, como qualquer outro: o limite e o resumo
  não mudam. A fatura é outra visão dos mesmos gastos.
- **Qual fatura** (`billing.js`): cada fatura tem o nome do mês em que fecha. Compra
  feita no dia do fechamento já vai para a fatura seguinte (o "melhor dia de compra").
  Vencimento depois do fechamento é no mesmo mês; antes, no mês seguinte. Dia 31 num
  mês mais curto vira o último dia.
- **Na tela**: fatura aberta (quanto já tem e quando fecha), fatura fechada que ainda
  não venceu (em amarelo a 3 dias do vencimento) e o limite usado, que é uma estimativa:
  as compras desde a fatura que falta pagar, com as parcelas futuras. Tocar no cartão
  abre a fatura com as compras, e as setas andam entre os meses.
- **Apagar um cartão** tira o `card` dos gastos dele, que continuam como à vista.


- **Esta semana** (card na tela principal): total de segunda a domingo, comparado com a
  semana passada **até o mesmo dia** (a atual ainda não acabou), barras por dia (tocar
  mostra o valor) e a categoria que mais pesou. Escuta os gastos das duas semanas, que
  podem cruzar a virada do período.
- **Tema** (menu ☰): Automático (segue o celular, via `prefers-color-scheme`), Claro ou
  Escuro. A escolha fica no aparelho; `theme-boot.js`, no `<head>`, aplica antes de a
  página aparecer, para não piscar. No claro, verde, amarelo e azul ficam mais escuros
  para o texto ter contraste.
- **Trava com Face ID/digital** (`lock.js`, opcional, menu ☰): usa WebAuthn com o
  autenticador do aparelho. Pede ao abrir e ao voltar depois de 1 minuto fora do app.
  É uma trava de tela, deste aparelho: não substitui o login. "Entrar com e-mail e
  senha" sai da conta; sair desliga a trava.
- **Botão 💬** só aparece quando o chat está configurado: o app pergunta a
  `GET /api/chat`, que responde `{ enabled }` conforme exista `ANTHROPIC_API_KEY`.

## Abrir rápido

Com sinal fraco, abrir o app esperava quatro idas à internet, uma após a outra (a
página, a conferência do login no Firebase, o plano e os dados). Agora:

- **A página vem do service worker na hora** (`sw.js`, navegação em cache-first). Ela
  não fica velha: é parte do shell da versão, e uma versão nova recarrega o app.
- **A última tela vista aparece na hora** (`showSnapshot` em `app.js`): uma cópia fica em
  `localStorage` (`contai.snapshot`) e é mostrada antes de o login ser conferido; os
  dados de verdade a substituem assim que chegam. Gravações e telas do menu esperam
  `auth.authStateReady()`. Sair da conta (ou o login expirar) apaga a cópia.
- **O plano vem da cópia do aparelho** (`loadSettings`) e é atualizado pelo servidor
  em segundo plano, redesenhando a tela se mudou em outro aparelho.

## Sem internet

O Firestore grava primeiro no aparelho (IndexedDB) e envia ao servidor quando a rede
volta, mesmo que o app seja fechado e aberto de novo no meio tempo. O app só precisa
não ficar esperando a confirmação do servidor:

- **Gravações** passam por `settle()` (`core.js`): sem rede, a tela segue na hora; com
  rede, espera até 6s pela confirmação, para erros como "sem permissão" aparecerem já.
  Se uma gravação feita sem rede for recusada depois, aparece um aviso.
- **Leituras** passam por `readDocs()` / `readDoc()`: sem rede, direto do cache, sem os
  ~10s que o Firestore gastaria tentando o servidor.
- **Na tela:** aviso "📴 Sem internet" no topo, "⏳ aguardando internet" nos lançamentos
  que ainda não subiram (`hasPendingWrites` do snapshot) e, quando a rede volta,
  "Enviando…" seguido de "Tudo sincronizado ✓".
- **Sair da conta** fica bloqueado enquanto houver algo sem enviar, porque sair apaga a
  cópia do aparelho e levaria junto esses lançamentos.

O app em si abre sem internet porque o service worker guarda os arquivos. É preciso
ter aberto o app com internet pelo menos uma vez no aparelho.

## Ajustes rápidos

Tipo de renda, salário, limite, valor da hora e dia de início são editados **dentro
do app** (🎯), não no código. Em `core.js` ficam os valores iniciais de uma conta nova:

```js
const DEFAULT_SETTINGS = {
  incomeType: "fixo", income: 1800, limit: 1800,
  rateMode: "auto", weeklyHours: 44, hourlyRate: 0, showHours: true,
  cycleStartDay: 15
};
```

### Categorias

Não existem categorias prontas. No lançamento de um gasto a pessoa escreve o nome
(ou toca numa que já criou); um nome novo vira categoria ao salvar, com:

- **id** = nome sem acento e em minúsculas (`"Farmácia"` → `farmacia`), então
  "farmácia" e "Farmacia" são a mesma categoria;
- **ícone** escolhido pelas palavras do nome (`ICON_WORDS` em `core.js`: mercado 🛒,
  aluguel 🏠, uber 🚌…) ou, se nenhuma bater, a inicial;
- **cor** da paleta `PALETTE`, na ordem de criação.

Elas ficam em `users/{uid}.categories`. Gastos das primeiras versões usam ids fixos
(`comida`, `transporte`…); o mapa `LEGACY` só dá nome e ícone a eles na tela. Quem
escrever "Comida" de novo cria a categoria com o mesmo id, e os gastos antigos
passam a contar nela.

### Popup de instalação

`install.js` abre o passo a passo sozinho só na primeira visita pelo navegador de um
iPhone ou Android, e nunca para quem já abriu pelo atalho. A marca de "já visto" fica
no `localStorage` do aparelho (`contai.install_seen`). Dá para reabrir pelo link
"📲 Como instalar o app no celular", no fim de "Meu dinheiro". No Chrome do Android
aparece também o botão **Instalar agora**, que usa o evento `beforeinstallprompt`.

### Passo a passo para quem está começando

`tour.js` (com o visual em `tour.css`) destaca, uma de cada vez, as partes da tela
principal: 🎯 Meu dinheiro, o resumo do mês, o botão +, as setas de período, o
guardado, as categorias, os lançamentos, o 💬 (só se o chat estiver ligado) e o menu ☰.
Abre sozinho depois do primeiro login de cada conta neste aparelho, esperando a tela
ficar livre (trava, "como instalar" ou outra aba abertos por cima). A marca de "já
visto" fica no `localStorage` (`contai.tour_seen.<uid>`), sem mexer no Firestore. O
último passo abre "Meu dinheiro"; "Pular" fecha e também conta como visto. Dá para
rever pelo menu ☰ → **Ver o passo a passo**.

## Configuração no Firebase

1. No console do projeto `contaiapp-96e46`:
   - **Authentication → Sign-in method → E-mail/senha:** ativar.
   - **Firestore Database:** criar o banco (modo produção).
2. Publicar as regras de `firestore.rules` pelo Firebase CLI (`firebase.json` e
   `.firebaserc` já apontam para o projeto):
   ```bash
   npm install -g firebase-tools
   firebase login            # uma vez por computador
   firebase deploy --only firestore:rules
   ```
   Sem o CLI: **Firestore → Regras** no console, colar o arquivo e publicar.
3. **Authentication → Settings → Domínios autorizados:** adicionar o domínio onde o app vai rodar.

Nenhum índice composto é necessário: a consulta filtra e ordena pelo mesmo campo `date`.

### Segurança das contas

- **E-mail confirmado:** ao criar conta, o app manda um link de confirmação e só abre
  depois dele (tela "Confirme seu e-mail"). As regras do Firestore exigem
  `email_verified`, então não dá para pular pelo navegador. Isso impede criar conta
  com o e-mail de outra pessoa.
- **Cada conta só vê os próprios dados** (`request.auth.uid == userId` em todas as coleções).
- **Senha:** contas novas pedem pelo menos 8 caracteres; senhas antigas de 6 continuam valendo.
- **Sair apaga o aparelho:** "Sair da conta", no menu ☰, apaga a cópia offline dos dados guardada no navegador
  (`clearIndexedDbPersistence`) e recarrega a página. Os dados continuam na conta.
- Qualquer pessoa com o endereço pode criar uma conta; ela só enxerga os próprios dados.

### E-mails de confirmação e de nova senha

Os links dos e-mails abrem o próprio app (`/?mode=verifyEmail|resetPassword&oobCode=…`),
que mostra "E-mail confirmado!" ou o formulário de nova senha (`handleEmailAction` em
`app.js`). Para isso, no console do Firebase, em **Authentication → Templates**, o
**URL de ação personalizado** precisa ser `https://appcontai.netlify.app/`. Sem isso
os links abrem a página padrão do Firebase, e tudo continua funcionando.

A tela "Confirme seu e-mail" confere sozinha, a cada 4 segundos e quando a aba volta
a ficar visível, se o link já foi aberto (em qualquer aparelho), e então abre o app.

Nome do remetente, assunto e texto dos e-mails também se editam em **Templates**; o
nome que aparece como app vem de **Configurações do projeto → Nome público**.

### Modelo de dados

```
users/{uid}/expenses/{id}
  amount      number   valor em reais (ex.: 32.5)
  date        string   "AAAA-MM-DD" (data local, sem fuso)
  category    string   id da categoria
  description string   texto livre, até 60 caracteres
  createdAt   timestamp
  updatedAt   timestamp

users/{uid}/incomes/{id}
  amount      number   valor recebido em reais
  date        string   "AAAA-MM-DD"
  description string   de onde veio, até 60 caracteres
  createdAt   timestamp
  updatedAt   timestamp

users/{uid}/recurring/{id}
  description, amount, category, day (1 a 28), active, lastMonth ("AAAA-MM")

users/{uid}/goals/{id}
  name, target, deadline ("AAAA-MM" ou vazio), createdAt

users/{uid}/savings/{id}
  kind        string   "guardei" ou "tirei"
  goal        string   id da meta (opcional)
  amount      number   valor em reais
  date        string   "AAAA-MM-DD"
  description string   até 60 caracteres
  createdAt   timestamp
  updatedAt   timestamp

users/{uid}
  categories              array    [{ id, label, icon, color, limit }], até 60
  settings.incomeType     string   "fixo" ou "variavel"
  settings.income         number   salário por mês (usado só no modo fixo)
  settings.limit          number   quanto pode gastar por mês
  settings.rateMode       string   "auto" (pelo salário) ou "manual" (digitado)
  settings.weeklyHours    number   horas por semana, 1 a 100 (modo auto)
  settings.hourlyRate     number   R$ por hora digitado; 0 = não informado
  settings.showHours      bool     mostrar valores em horas de trabalho
  settings.taxRate        number   % de tudo o que entra separado para impostos (0 a 50)
  settings.cycleStartDay  number   dia do pagamento / início do mês, 1 a 28

users/{uid}/chat/{id}
  role        string   "user" ou "assistant"
  blocks      string   blocos de conteúdo da API serializados em JSON
  seq         number   Date.now(), usado para ordenar
```

O conteúdo da conversa vai como string porque o Firestore não aceita array dentro
de array, e os blocos de `tool_use` / `tool_result` são exatamente isso.

## Rodar localmente

Precisa ser por HTTP (módulos ES e service worker não funcionam abrindo o arquivo direto):

```bash
npx serve .
# ou
python -m http.server 8000
```

Depois abra `http://localhost:8000`.

Os testes das contas que não dependem do Firebase (faturas, extrato, lembretes, Web
Push e a função agendada com a rede simulada) rodam com `npm test` (Node 20 ou mais
novo, sem instalar nada).

## Publicar no Netlify

Não há build: o `netlify.toml` manda servir a raiz como está.

### Caminho mais curto (sem Git, sem terminal)

1. Entre em `app.netlify.com` → **Add new site** → **Deploy manually**.
2. Arraste a pasta do projeto inteira para a área indicada.
3. O site sai no ar em algo como `https://seu-nome.netlify.app`.

Para atualizar depois, arraste a pasta de novo em **Deploys**.

### Pelo Git (recomendado se for mexer com frequência)

```bash
git init && git add . && git commit -m "Cont.Ai"
git remote add origin <seu repositório> && git push -u origin main
```

No Netlify: **Add new site → Import an existing project**, escolha o repositório e
confirme. Build command fica **vazio**, publish directory **`.`** — o `netlify.toml`
já diz isso. Cada `git push` vira um deploy.

### Pelo CLI

```bash
npm i -g netlify-cli
netlify login
netlify deploy --prod
```

### Depois do primeiro deploy — dois passos obrigatórios

1. **Firebase → Authentication → Settings → Domínios autorizados:** adicione
   `seu-nome.netlify.app`. Sem isso o login falha com `auth/unauthorized-domain`.
2. **Firestore → Regras:** publique o `firestore.rules` deste repositório, senão o
   plano e o histórico do chat não salvam.

Se usar domínio próprio, repita o passo 1 com ele.

### Sobre os cabeçalhos

O `netlify.toml` aplica um **Content-Security-Policy** restritivo. Ele existe porque
a sessão do Firebase fica no navegador: um XSS sem CSP poderia usá-la. Ele libera
exatamente `gstatic.com` (SDK do Firebase) e `*.googleapis.com` (Auth e Firestore);
o chat usa `/api/chat`, na mesma origem.

Se depois de publicar algo parar de carregar, **abra o console do navegador**: erro
de CSP diz exatamente qual origem foi bloqueada — é só acrescentá-la na diretiva
certa. Para descartar o CSP como causa, comente a linha `Content-Security-Policy` e
publique de novo.

O `sw.js`, o HTML, o CSS e os `.js` vão com `must-revalidate`; só os ícones têm
cache longo. Ainda assim, **altere `VERSION` em `sw.js` a cada publicação** — é o que
faz o service worker descartar o cache antigo no iPhone.

### Outros hosts

Vercel, Cloudflare Pages ou Firebase Hosting servem igual (é só HTML estático); só o
`netlify.toml` não é lido por eles — os cabeçalhos teriam que ser reescritos no
formato de cada um.

## Instalar no iPhone

1. Abrir o site **no Safari** (não funciona pelo Chrome iOS).
2. Botão Compartilhar → **Adicionar à Tela de Início**.
3. Abrir pelo ícone: roda em tela cheia, sem barra do navegador.

Se o app parecer "travado" numa versão antiga depois de um deploy: você esqueceu de
alterar `VERSION` em `sw.js`. Para forçar no aparelho, remova o app da tela de início
e adicione de novo.
