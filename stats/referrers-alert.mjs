#!/usr/bin/env node
// One Telegram message saying that the weekly referrer report failed. Started by OnFailure= in
// stats/systemd/singledev-referrers.service, after the last retry. Kept apart from referrers.mjs
// so it still works when that script is what's broken.
import { sendTelegram } from './telegram.mjs';

try {
  await sendTelegram('⚠️ Referrer report failed. See journalctl --user -u singledev-referrers');
  console.log('[referrers-alert] sent');
} catch (e) {
  console.error(`[referrers-alert] ${e.message}`);
  process.exitCode = 1;
}
