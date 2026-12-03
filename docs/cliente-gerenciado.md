# Um bot do administrador no OpenBot

O cliente abre **Bot do administrador** na tela de entrada ou pelo ícone de envelope na barra lateral. Ao abrir o arquivo `.openbot-agent`, ele confirma o endereço do administrador. A conversa já funciona mesmo que o cliente ainda não tenha conectado um provedor de IA. Para criar bots pessoais, ele entra no OpenBot, conecta seu próprio provedor e usa a criação habitual de agentes.

| | Bot do administrador | Bots pessoais |
| --- | --- | --- |
| Onde executa | No host do administrador | No ambiente selecionado pelo cliente. Para usar seu próprio login, escolha o computador local. |
| Quem paga o uso da IA | A conta de provedor configurada pelo administrador no agente | A conta de provedor que o cliente conectou |
| Quem edita modelo e instruções | Administrador | Cliente |
| Recursos | Conversa de texto com histórico por convite. O bot usa seu perfil e instruções atuais. | Ferramentas, arquivos, canais e demais recursos normais do OpenBot |
| Quantidade | Um bot por identificador de cliente no servidor | A criação segue as regras normais do OpenBot |

## Instalação

### Instalar no Windows x64

Baixe o executável da [release de teste para Windows](https://github.com/Gabriel-Komunick/openbot/releases/tag/cliente-windows-0.82.1-1). Abra o instalador e inicie **OpenBot Cliente**. Na tela de entrada, escolha **Bot do administrador → Abrir convite**, selecione o arquivo recebido e confira o endereço do servidor. O cliente pode conversar sem instalar Node.js ou Bun. Esta versão de teste é distribuída sem assinatura Authenticode.

O painel funciona com os componentes do instalador. Para automatizar a administração pela linha de comando, o script opcional fica em `resources\managed-agent\host.mjs` e requer Node.js 24 ou superior. No Windows, a ponte procura o perfil em `%APPDATA%\OpenBot Cliente`.

### Rodar em desenvolvimento

Instale Git, Node.js 24 ou superior e Bun 1.4.2. Extraia o código em um caminho curto, por exemplo `C:\src\openbot-cliente`. Na raiz, execute:

```powershell
bun install --frozen-lockfile
bun run dev
```

Consulte o [README do OpenBot](../README.md) para os pré-requisitos do provedor e o [guia de hospedagem própria](self-hosting.md) para os serviços de conta. O modo de desenvolvimento usa um perfil separado. Para conversar pelo convite na tela de entrada, o cliente precisa conectar-se apenas ao servidor do bot.

## Painel do administrador

Instale a versão 0.82.1 no computador que vai hospedar o agente. Entre no OpenBot com seu e-mail e conecte sua conta Codex ou Claude nas configurações de provedores. Abra **Painel do administrador** pelo ícone de maleta na barra lateral do espaço local. Na tela de entrada, o botão do painel explica como entrar.

1. Em **Escolher existente**, selecione o agente. Em **Criar agente**, preencha o nome e a função, escolha o modelo da sua conta e clique em **Criar agente**. O painel seleciona o novo agente.
2. Clique em **Autorizar scripts locais** se o agente exigir essa permissão. A autorização vale para esse agente no OpenBot.
3. Escolha a conexão e clique em **Iniciar conexão**. **Internet • endereço temporário** cria uma URL de teste usando Cloudflare no Windows x64. **Teste neste computador** usa o endereço local. Para um endereço permanente, escolha **Meu domínio HTTPS** e informe o domínio que você encaminhou para a ponte conforme o exemplo abaixo.
4. Informe o e-mail ou identificador do cliente e clique em **Salvar convite**. Escolha um nome novo com a extensão `.openbot-agent`. Envie o arquivo em particular junto com o instalador. O cliente abre **Bot do administrador → Abrir convite**.
5. Feche a janela do painel se quiser. Mantenha o aplicativo aberto e a conta do administrador conectada enquanto o cliente conversa. **Parar conexão** interrompe o atendimento. Para um endereço temporário novo, emita outro convite. Para um domínio fixo ou um teste local, iniciar a mesma conexão restaura o uso dos convites anteriores.

**Convites ativos** mostra os clientes e seus agentes. **Revogar** cancela um acesso. Salvar outro convite para o mesmo identificador pede confirmação antes de substituir o anterior. O primeiro administrador que inicia a ponte pelo painel vincula a hospedagem a sua conta neste perfil do Windows.

Se você já emitia convites na 0.82.0, a primeira ativação do painel solicita os arquivos originais de todos os convites ativos. Selecione-os juntos na janela do Windows para manter os acessos e históricos. Enquanto isso, a ponte anterior continua disponível pela linha de comando. Para trocar a conta administradora, pare a conexão, revogue os convites ativos e clique em **Desvincular minha conta**.

A ponte e o conector estão incluídos no instalador. O uso do painel dispensa a instalação de Node.js e comandos no terminal. O endereço temporário é destinado a testes e depende da disponibilidade do Cloudflare. [Documentação dos túneis temporários](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Preparar o bot no administrador pela linha de comando

1. Abra o fork no host, conecte o provedor e crie ou escolha o agente que deseja enviar. Esta versão implementa as respostas gerenciadas para Codex e Claude. Selecione a conta que pode custear o uso de terceiros nos termos do seu contrato.
2. Defina o nome, a descrição, o modelo e as instruções. A conversa compartilhada usa o modo de resposta sem ferramentas do provedor e o histórico daquele destinatário. Os chats particulares do administrador ficam fora do contexto enviado.
3. Nas permissões desse agente, habilite **Local scripts**. Mantenha o OpenBot aberto enquanto atender clientes.
4. Abra um terminal na raiz do fork e liste os IDs:

```powershell
node resources/managed-agent/host.mjs agents
```

Na instalação normal, a ponte procura a pasta `automation` no perfil do OpenBot. No modo de desenvolvimento ou em um perfil personalizado, defina `OPENBOT_AUTOMATION_DIR` com o caminho da pasta `automation` do perfil em execução. No Windows, para localizar os perfis em uso:

```powershell
Get-ChildItem "$env:APPDATA\OpenBot*\automation\url" | Select-Object DirectoryName
```

5. Inicie a ponte em um terminal e deixe-a em execução:

```powershell
node resources/managed-agent/host.mjs serve 8787
```

6. Para clientes em outros computadores, aponte seu domínio para o host e encaminhe HTTPS para a porta local da ponte. Exemplo de Caddyfile, substituindo o domínio pelo seu:

```caddyfile
assistente.example.org {
    reverse_proxy /v1/assigned-agent 127.0.0.1:8787
}
```

O serviço local de automação do OpenBot continua privado. Somente a ponte deve receber tráfego do proxy. Para um teste no mesmo computador, o endereço do convite pode ser `http://127.0.0.1:8787`.

## Enviar, trocar e revogar

Em outro terminal do administrador, use o mesmo perfil e o ID obtido com `agents`. O identificador do cliente pode ser seu e-mail. Ele identifica a atribuição no servidor. A posse do arquivo autentica o acesso, por isso envie-o por um canal privado.

```powershell
node resources/managed-agent/host.mjs grant cliente@example.org ID_DO_AGENTE https://assistente.example.org cliente.openbot-agent
```

Envie o arquivo ao cliente. Para trocar o bot ou renovar o acesso, repita `grant` com o mesmo identificador e um nome de arquivo novo. O convite anterior perde o acesso, e o novo começa com um histórico vazio. Para revogar:

```powershell
node resources/managed-agent/host.mjs revoke cliente@example.org
```

A atribuição é verificada no servidor a cada requisição. O computador do cliente guarda um único convite ativo e usa o cofre do sistema quando disponível. Em sistemas sem cofre seguro, reabra o arquivo depois de fechar a janela. O servidor guarda o hash do convite, a atribuição e o histórico em SQLite na pasta `managed-agent` do perfil padrão. `OPENBOT_MANAGED_DB` permite escolher outro arquivo. Use o mesmo caminho nos comandos administrativos e em `serve`. A revogação interrompe consultas futuras. O histórico anterior permanece no arquivo do administrador. Uma geração que já começou pode consumir a cota do provedor até terminar.

O limite por hora vem de **Server Settings → Agent defaults → Local scripts** no host. Se esse limite for atingido ou o host ficar offline, a janela do cliente informa o problema.

## Verificação local

```powershell
node scripts/assigned-agent-e2e.mjs
```

Este teste usa o servidor HTTP e o SQLite reais, com um provedor simulado. Ele cobre troca de bot, revogação durante uma resposta, isolamento entre clientes e reenvio da mesma mensagem.

## Licença e contratos de provedor

A licença pública do OpenBot é a [PolyForm Noncommercial 1.0.0](../LICENSE). O titular indica `licenses@openbot.run` para licenciamento comercial. O direito de modificar o OpenBot e o direito de custear pedidos de terceiros no provedor são questões separadas.

Para Claude Code oferecido em um produto, a Anthropic exige autenticação de cada usuário final, salvo acordo específico, e restringe o encaminhamento de pedidos de terceiros com planos pessoais. Os termos individuais da OpenAI também restringem disponibilizar a conta a outras pessoas. Para o bot patrocinado, use um contrato ou uma modalidade de API que cubra a aplicação e os usuários atendidos. [Termos do Claude Code](https://code.claude.com/docs/en/legal-and-compliance) · [Termos da OpenAI](https://openai.com/policies/terms-of-use/)
