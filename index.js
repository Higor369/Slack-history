/**
 * Slack Channel History - Período parametrizado
 * Usa conversations.history com paginação por tempo e cursor.
 * Datas por SLACK_DATE_START e SLACK_DATE_END no .env (padrão: último mês).
 * Ref: https://docs.slack.dev/reference/methods/conversations.history
 */

import { WebClient } from '@slack/web-api';
import 'dotenv/config';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const PASTA_HISTORICO = process.env.SLACK_HISTORY_DIR || 'historico';

const SLACK_TOKEN = process.env.SLACK_TOKEN || process.env.SLACK_BOT_TOKEN;
const CHANNEL_ID = process.env.SLACK_CHANNEL_ID;

// Datas opcionais: YYYY-MM-DD (início e fim do período). Se vazias, usa último mês.
const SLACK_DATE_START = process.env.SLACK_DATE_START || '';
const SLACK_DATE_END = process.env.SLACK_DATE_END || '';

if (!SLACK_TOKEN) {
  console.error('Defina SLACK_TOKEN ou SLACK_BOT_TOKEN no .env');
  process.exit(1);
}
if (!CHANNEL_ID) {
  console.error('Defina SLACK_CHANNEL_ID no .env (ex: C01234ABCDE)');
  process.exit(1);
}

const client = new WebClient(SLACK_TOKEN);

/** Retorna Unix timestamp em segundos (formato que o Slack usa). */
function toSlackTs(date) {
  return (date.getTime() / 1000).toFixed(6);
}

/**
 * Lê o intervalo de datas.
 * Se SLACK_DATE_START e SLACK_DATE_END estiverem definidos (YYYY-MM-DD), usa eles.
 * Senão, usa o último mês (30 dias atrás até agora).
 */
function getDateRange() {
  const now = new Date();

  if (SLACK_DATE_START && SLACK_DATE_END) {
    const start = new Date(SLACK_DATE_START + 'T00:00:00');
    const end = new Date(SLACK_DATE_END + 'T23:59:59.999');
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      console.error('Datas inválidas. Use YYYY-MM-DD em SLACK_DATE_START e SLACK_DATE_END.');
      process.exit(1);
    }
    return { start, end };
  }

  const monthAgo = new Date(now);
  monthAgo.setDate(monthAgo.getDate() - 30);
  monthAgo.setHours(0, 0, 0, 0);
  return { start: monthAgo, end: now };
}

/**
 * Quebra o período [start, end] em um array de dias.
 * Cada item é { dayStart, dayEnd } (Date) para uma requisição por dia.
 */
function getDaysInRange(start, end) {
  const days = [];
  const current = new Date(start);
  current.setHours(0, 0, 0, 0);
  const endTime = end.getTime();

  while (current.getTime() <= endTime) {
    const dayStart = new Date(current);
    const dayEnd = new Date(current);
    dayEnd.setHours(23, 59, 59, 999);
    if (dayEnd.getTime() > endTime) {
      dayEnd.setTime(endTime);
    }
    days.push({ dayStart, dayEnd });
    current.setDate(current.getDate() + 1);
  }
  return days;
}

/**
 * Busca todo o histórico no intervalo [oldest, latest] usando
 * conversations.history com paginação por cursor.
 */
async function fetchChannelHistory(channelId, oldest, latest) {
  const allMessages = [];
  let cursor = undefined;
  const limit = 200;

  do {
    const result = await client.conversations.history({
      channel: channelId,
      oldest,
      latest,
      limit,
      inclusive: true,
      ...(cursor && { cursor }),
    });

    if (!result.ok) {
      throw new Error(result.error || 'conversations.history falhou');
    }

    const messages = result.messages || [];
    allMessages.push(...messages);

    const nextCursor = result.response_metadata?.next_cursor;
    cursor = nextCursor && nextCursor.length > 0 ? nextCursor : undefined;

    if (cursor) {
      await new Promise((r) => setTimeout(r, 300));
    }
  } while (cursor);

  return allMessages;
}

/**
 * Mapeamento dos rótulos do text (formato "[MASSPAYOUT] - API\nCreated at: ...\n...")
 * para as chaves do message_detail. Campos não encontrados ficam null.
 */
const MESSAGE_DETAIL_KEYS = {
  'Created at': 'created_at',
  'Environment': 'environment',
  'Ordem Criada': 'ordem_criada',
  'Player': 'player',
  'Nature': 'nature',
  'Sender': 'sender',
  'Beneficiary': 'beneficiary',
  'Amount Received': 'amount_received',
  'Amount Send': 'amount_send',
};

/**
 * Parse do text no formato:
 *   [MASSPAYOUT] - API
 *   Created at: 2026-02-06 11:59:36 PM
 *   Environment: production
 *   Ordem Criada: PQR019272171
 *   ...
 * Retorna message_detail com cada campo; ausentes ficam null.
 */
function parseMessageDetail(text) {
  const empty = {
    message_type: null,
    created_at: null,
    environment: null,
    ordem_criada: null,
    player: null,
    nature: null,
    sender: null,
    beneficiary: null,
    amount_received: null,
    amount_send: null,
  };

  if (!text || typeof text !== 'string') return empty;

  const lines = text.split(/\n/).map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return empty;

  const detail = { ...empty };

  // Primeira linha: [MASSPAYOUT] - API (ou similar)
  detail.message_type = lines[0] || null;

  // Linhas "Label: value"
  const keyValueRe = /^([^:]+):\s*(.*)$/;
  for (let i = 1; i < lines.length; i++) {
    const m = lines[i].match(keyValueRe);
    if (!m) continue;
    const label = m[1].trim();
    const value = m[2].trim();
    const key = MESSAGE_DETAIL_KEYS[label];
    if (key) detail[key] = value || null;
  }

  return detail;
}

/**
 * Extrai os dados relevantes de cada mensagem do Slack para o JSON.
 */
function toRelevantMessage(msg) {
  const ts = msg.ts || null;
  const date = ts ? new Date(parseFloat(ts) * 1000).toISOString() : null;
  const text = msg.text || null;
  return {
    ts,
    date,
    user: msg.user || null,
    bot_id: msg.bot_id || null,
    username: msg.username || null,
    text,
    type: msg.type || null,
    subtype: msg.subtype || null,
    thread_ts: msg.thread_ts || null,
    reply_count: msg.reply_count ?? null,
    reactions: msg.reactions || null,
    edited: msg.edited || null,
    files: msg.files ? msg.files.map((f) => ({ id: f.id, name: f.name, url_private: f.url_private })) : null,
    message_detail: parseMessageDetail(text),
  };
}

/** Retorna data/hora no formato YYYY-MM-DD-HH-mm-ss para sufixo do arquivo. */
function getTimestampSuffix() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return [
    d.getFullYear(),
    pad(d.getMonth() + 1),
    pad(d.getDate()),
    pad(d.getHours()),
    pad(d.getMinutes()),
    pad(d.getSeconds()),
  ].join('-');
}

async function main() {
  const { start, end } = getDateRange();
  const days = getDaysInRange(start, end);

  mkdirSync(PASTA_HISTORICO, { recursive: true });
  const nomeArquivo = `historico-slack-${getTimestampSuffix()}.json`;
  const outputPath = join(PASTA_HISTORICO, nomeArquivo);

  console.log('Buscando histórico do canal (um dia por vez)...');
  console.log(`Canal: ${CHANNEL_ID}`);
  console.log(`Período: ${start.toLocaleString('pt-BR')} até ${end.toLocaleString('pt-BR')}`);
  console.log(`Total de dias: ${days.length}`);
  if (SLACK_DATE_START && SLACK_DATE_END) {
    console.log('(Datas do .env: SLACK_DATE_START / SLACK_DATE_END)');
  } else {
    console.log('(Padrão: último mês; defina SLACK_DATE_START e SLACK_DATE_END no .env para customizar)');
  }
  console.log('---');

  const allMessages = [];
  const exportStartedAt = new Date().toISOString();

  try {
    for (let i = 0; i < days.length; i++) {
      const { dayStart, dayEnd } = days[i];
      const oldest = toSlackTs(dayStart);
      const latest = toSlackTs(dayEnd);
      const dayLabel = dayStart.toISOString().slice(0, 10);

      const dayMessages = await fetchChannelHistory(CHANNEL_ID, oldest, latest);
      const relevant = dayMessages.map(toRelevantMessage);
      allMessages.push(...relevant);

      const jsonContent = {
        channel_id: CHANNEL_ID,
        period_start: start.toISOString(),
        period_end: end.toISOString(),
        exported_at: exportStartedAt,
        total_messages: allMessages.length,
        messages: allMessages,
      };
      writeFileSync(outputPath, JSON.stringify(jsonContent, null, 2), 'utf8');

      console.log(
        `Dia ${i + 1}/${days.length} (${dayLabel}): ${dayMessages.length} mensagens — total acumulado: ${allMessages.length}`
      );

      if (i < days.length - 1) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    console.log('---');
    console.log(`Resultado final: ${allMessages.length} mensagens em ${outputPath}`);
  } catch (err) {
    console.error('Erro:', err.message);
    if (err.data) console.error('Detalhes:', err.data);
    if (allMessages.length > 0) {
      console.log(`Progresso salvo: ${allMessages.length} mensagens já gravadas em ${outputPath}`);
    }
    process.exit(1);
  }
}

main();
