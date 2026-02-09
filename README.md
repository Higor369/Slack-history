# Slack Channel History (último mês)

Aplicação em Node.js que usa a API do Slack ([`conversations.history`](https://docs.slack.dev/reference/methods/conversations.history)) para baixar **todo o histórico do último mês** de um canal.

## Requisitos

- Node.js 18+
- App no Slack com permissão de leitura do histórico do canal

## Configuração no Slack

1. Crie um app em [api.slack.com/apps](https://api.slack.com/apps) (ou use um existente).
2. Em **OAuth & Permissions** adicione os scopes:
   - `channels:history` — canais públicos
   - `groups:history` — canais privados (se for o caso)
   - `im:history` — DMs (se for o caso)
3. Instale o app no workspace e copie o **Bot User OAuth Token** (começa com `xoxb-`).
4. Obtenha o **ID do canal**: abra o canal no Slack → clique no nome do canal → **Ver detalhes do canal** → o ID aparece na URL (ex: `C01234ABCDE`).

## Uso

```bash
# Instalar dependências
npm install

# Copiar exemplo de variáveis de ambiente
copy .env.example .env

# Editar .env e preencher SLACK_TOKEN e SLACK_CHANNEL_ID

# Rodar
npm start
```

O script:

- Calcula o intervalo dos últimos 30 dias (`oldest` e `latest` em Unix timestamp).
- Chama `conversations.history` com paginação por **cursor** (até 200 mensagens por request, conforme recomendação da documentação).
- Salva o resultado em `historico/historico-slack-YYYY-MM-DD-HH-mm-ss.json` (metadados + array de mensagens com dados relevantes).

## Referência

- [conversations.history – Slack](https://docs.slack.dev/reference/methods/conversations.history/#arguments)
- Paginação por tempo: `oldest` / `latest`.
- Paginação por cursor: `response_metadata.next_cursor` em cada resposta.
