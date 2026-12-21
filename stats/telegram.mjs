// Telegram sender, shared by stats/referrers.mjs and stats/referrers-alert.mjs.
// Needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. Node 18+ (global fetch), no dependencies.

/** Sends one message (Telegram HTML, no link preview); throws unless Telegram accepts it. */
export async function sendTelegram(html) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat || token.startsWith('123456:')) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set');
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      body: new URLSearchParams({ chat_id: chat, text: html, parse_mode: 'HTML', disable_web_page_preview: 'true' }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
    if (JSON.parse(body).ok !== true) throw new Error('the message was not accepted');
  } catch (e) {   // the token is in the URL: never let it into the log
    throw new Error(`Telegram sendMessage failed: ${`${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ''}`.replaceAll(token, '<token>')}`);
  }
}
