---
layout: guia
title: Como usar o OpenBot Cliente
---

# Como usar o OpenBot Cliente

Hospede um bot com sua conta Codex ou Claude e compartilhe-o por convite. Quem recebe o arquivo pode conversar com o bot e, se quiser, criar agentes pessoais com a própria conta de IA.

<div class="actions">
  <a class="primary" href="https://github.com/Gabriel-Komunick/openbot/releases/download/cliente-windows-0.82.1-1/OpenBot-Cliente-0.82.1-x64-Setup.exe">Baixar para Windows x64</a>
  <a href="https://github.com/Gabriel-Komunick/openbot/releases/tag/cliente-windows-0.82.1-1">Notas da versão 0.82.1</a>
</div>

<h2 id="instalar">Instalar no Windows</h2>

O administrador e o cliente usam o mesmo instalador. Baixe o arquivo `OpenBot-Cliente-0.82.1-x64-Setup.exe`, abra-o e siga as etapas até iniciar o **OpenBot Cliente**. Se já usa a versão 0.82.0, execute o novo instalador sobre a instalação existente. Esta versão de teste é distribuída sem assinatura digital.

**Já recebeu um convite?** Vá direto para [Abrir o convite e conversar](#conversar). Para configurar o computador que atenderá os clientes, continue abaixo.

<h2 id="configurar">Configurar o administrador</h2>

1. No computador que ficará ligado durante o atendimento, abra o OpenBot e entre com seu e-mail.
2. Selecione seu **espaço local**. Em **Configurações do servidor**, abra **Provedores**, escolha **Codex** ou **Claude** e conclua o login com a conta que pagará pelo uso do bot.
3. Na barra lateral do espaço local, clique na **maleta** para abrir o **Painel do administrador**. A primeira conta que inicia a hospedagem com sucesso fica vinculada ao painel desse perfil do Windows.

<h2 id="criar">Criar ou escolher o bot</h2>

Para usar um bot que você já tem, clique em **Escolher existente** e selecione o nome na lista. Para começar do zero, clique em **Criar agente**, preencha **Nome do agente** e **Função e instruções**, escolha um **Modelo da sua conta** e confirme em **Criar agente**.

As capturas deste guia usam dados de demonstração. Na imagem, o agente *Atendimento* recebe uma instrução para responder sobre horários e agendamento. O modelo disponível no seu computador depende da conta conectada.

![Painel do administrador com o formulário Criar agente preenchido para o bot Atendimento.](imagens/criar-agente.png)

Depois de selecionar o bot, clique em **Autorizar scripts locais** se esse botão aparecer. Confirme a permissão para o agente escolhido.

<h2 id="convidar">Gerar o convite</h2>

1. Em **Conexão**, escolha **Internet • endereço temporário** para testar com um cliente em outro computador. Clique em **Iniciar conexão** e aguarde **Conexão ativa**.
2. No campo **Cliente**, digite o e-mail ou um identificador, como `cliente-exemplo`. Clique em **Salvar convite**, escolha uma pasta no Windows e salve um arquivo novo com a extensão `.openbot-agent`.
3. Envie ao cliente **o link do instalador e o arquivo de convite** em uma mensagem privada. O identificador serve para você localizar o acesso no painel. O app não envia um e-mail automaticamente. Quem tiver uma cópia do arquivo poderá usá-lo enquanto estiver ativo.

![Opção Internet com endereço temporário selecionada, acima do botão Iniciar conexão.](imagens/conectar.png)

![Campo Cliente, botão Salvar convite e lista de convites ativos com a opção Revogar.](imagens/salvar-convite.png)

**Durante o atendimento, mantenha o computador ligado, o OpenBot aberto e sua conta conectada.** Você pode fechar a janela do painel. Se parar e reiniciar a conexão temporária, o endereço muda e você precisa emitir e enviar outro convite.

**Outros tipos de conexão**

- **Teste neste computador** permite abrir o convite na mesma máquina em que o bot está rodando.
- **Meu domínio HTTPS** permite manter um endereço fixo. Configure seu domínio para encaminhar o caminho `/v1/assigned-agent` para `127.0.0.1:8787` no computador do administrador e informe no painel a origem HTTPS do domínio. [Exemplo de configuração](https://github.com/Gabriel-Komunick/openbot/blob/managed-client/docs/cliente-gerenciado.md#preparar-o-bot-no-administrador-pela-linha-de-comando)

<h2 id="conversar">Abrir o convite e conversar</h2>

1. No computador do cliente, salve o arquivo `.openbot-agent` recebido e abra o OpenBot Cliente.
2. Na tela de entrada, clique em **Bot do administrador**. Se já entrou no OpenBot, use o **envelope** na barra lateral. Na janela de conversa, clique em **Abrir convite**.
3. Selecione o arquivo, confira o endereço mostrado e confirme a conexão. Quando aparecer o nome do bot, escreva uma mensagem e clique em **Enviar**. A conversa usa a conta de IA do administrador.

![Janela Bot do administrador antes da importação, com o botão Abrir convite.](imagens/abrir-convite.png)

![Conversa de exemplo com o bot Atendimento. O cliente pergunta pelo horário e o bot responde.](imagens/conversa.png)

<h2 id="pessoais">Criar bots pessoais</h2>

Para ter seus próprios agentes, entre no OpenBot com seu e-mail no seu computador. No espaço local, abra **Configurações do servidor → Provedores** e conecte sua própria conta de IA. Use a criação normal de agentes no espaço de trabalho, informe o nome e a função, escolha um modelo da sua conta e clique em **Criar agente**. O bot recebido continua acessível pelo envelope.

<h2 id="gerenciar">Gerenciar acessos</h2>

- **Trocar o bot de um cliente.** Selecione outro agente, use o mesmo identificador e salve um novo convite. Confirme a substituição e envie o novo arquivo. O convite anterior perde o acesso e o novo começa com seu próprio histórico.
- **Revogar um convite.** Abra **Convites ativos**, localize o cliente e clique em **Revogar**. Confirme para encerrar o acesso daquele arquivo.
- **Trocar a conta administradora.** Pare a conexão, revogue os convites ativos e clique em **Desvincular minha conta**. A próxima conta poderá configurar a hospedagem nesse perfil.
- **Migrar convites da 0.82.0.** Se você já os emitia pela linha de comando, selecione juntos os arquivos originais de todos os convites ativos quando o painel pedir na primeira conexão. Isso preserva os acessos e seus históricos.

<h2 id="ajuda">Resolver problemas</h2>

| O que apareceu | O que conferir |
| --- | --- |
| A lista de modelos está vazia | No computador do administrador, confirme o login do Codex ou Claude em **Provedores**. Volte ao painel e clique em **Atualizar**. |
| **Salvar convite** está desativado | Selecione um agente, autorize scripts locais, inicie a conexão e preencha o identificador do cliente. |
| O cliente não consegue falar com o bot | Confira se o host está ligado, se a conta continua conectada e se o painel mostra **Conexão ativa**. Um convite criado em **Teste neste computador** só funciona no próprio host. |
| O convite perdeu a validade ou o endereço temporário mudou | Peça ao administrador um arquivo novo. No cliente, volte a **Abrir convite** e selecione o arquivo recebido. |
