/**
 * Dubai Guest Guide — Live Updates → Cloudflare Worker Sync
 *
 * Sheet: "Dubai Guest Guide — Live Updates"
 * Tab:   "Guest Updates"
 * Columns A–I (Row 1 = Headers, Rows 2..N = Data):
 *   A: Title
 *   B: Topic
 *   C: Importance
 *   D: What Guests Should Know
 *   E: Helpful Tip
 *   F: Updated At
 *   G: Next Check
 *   H: Active (checkbox TRUE / FALSE)
 *   I: Source URL
 *
 * Setup (One-Time):
 *   1. Open Extensions → Apps Script in "Dubai Guest Guide — Live Updates".
 *   2. Paste this entire file into Code.gs and save.
 *   3. Go to Project Settings (gear icon) → Script Properties → Add script property:
 *        Property: CONCIERGE_TOKEN
 *        Value:    <same bearer token set via `npx wrangler secret put CONCIERGE_TOKEN`>
 *   4. Add two installable triggers under Triggers (alarm-clock icon):
 *        • Function: onSheetEdit           | Event source: From spreadsheet | Event type: On edit
 *        • Function: syncActiveAdvisories  | Event source: Time-driven      | Minutes timer: Every 15 minutes
 *      (Or run `installTriggers()` once from the Apps Script editor.)
 *
 * Cost: $0/month — unchanged rows are skipped via SHA-256 hash comparison (`LAST_SYNC_HASH`)
 * to preserve Cloudflare Workers KV free write quota (1,000 writes/day).
 */

const WORKER_API_URL = 'https://dubai-guest-guide.stharanga89.workers.dev/api/advisories';
const SHEET_TAB_NAME = 'Guest Updates';
const PROP_TOKEN_KEY = 'CONCIERGE_TOKEN';
const PROP_HASH_KEY = 'LAST_SYNC_HASH';
const PROP_LAST_SYNC_AT = 'LAST_SYNC_AT';

/**
 * Reads active rows (Active === TRUE) from "Guest Updates", computes a SHA-256 hash
 * stored in Script Properties (LAST_SYNC_HASH) to skip unchanged writes, and POSTs
 * { advisories } to the Cloudflare Worker with Bearer auth.
 *
 * @param {boolean} [force=false] Bypass hash check and force a live POST.
 */
function syncActiveAdvisories(force) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log('Sync skipped: another sync execution holds the lock.');
    return { skipped: true, reason: 'lock_busy' };
  }

  try {
    const props = PropertiesService.getScriptProperties();
    const token = (props.getProperty(PROP_TOKEN_KEY) || '').trim();
    if (!token) {
      throw new Error(
        'Missing Script Property "CONCIERGE_TOKEN". Add it under Project Settings → Script Properties.'
      );
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_TAB_NAME);
    if (!sheet) {
      throw new Error('Sheet tab "' + SHEET_TAB_NAME + '" not found.');
    }

    const lastRow = sheet.getLastRow();
    const advisories = [];

    if (lastRow >= 2) {
      const numRows = lastRow - 1;
      const range = sheet.getRange(2, 1, numRows, 9);
      // Use raw values for boolean checkbox Column H, display values for formatted times/text
      const rawValues = range.getValues();
      const displayValues = range.getDisplayValues();

      for (let i = 0; i < numRows; i++) {
        const rawActive = rawValues[i][7];
        const isActive =
          rawActive === true ||
          String(rawActive || '').trim().toUpperCase() === 'TRUE';

        if (!isActive) continue;

        const title = String(displayValues[i][0] || '').trim();
        const topic = String(displayValues[i][1] || '').trim();
        const importance = String(displayValues[i][2] || '').trim();
        const whatGuestsShouldKnow = String(displayValues[i][3] || '').trim();
        const helpfulTip = String(displayValues[i][4] || '').trim();
        const updatedAt = String(displayValues[i][5] || '').trim();
        const nextCheck = String(displayValues[i][6] || '').trim();
        const sourceUrl = String(displayValues[i][8] || '').trim();

        if (!title || (!whatGuestsShouldKnow && !helpfulTip)) continue;

        const rowNumber = i + 2;
        advisories.push({
          id: buildSlugId_(title, rowNumber),
          title: title,
          topic: topic || 'Movement & Transfers',
          importance: importance || 'info',
          whatGuestsShouldKnow: whatGuestsShouldKnow,
          helpfulTip: helpfulTip,
          updatedAt: updatedAt,
          nextCheck: nextCheck,
          active: true,
          sourceUrl: sourceUrl,
        });
      }
    }

    const payload = { advisories: advisories };
    const payloadJson = JSON.stringify(payload);
    const currentHash = sha256Hex_(payloadJson);
    const previousHash = props.getProperty(PROP_HASH_KEY) || '';

    if (!force && previousHash === currentHash) {
      Logger.log(
        'No changes detected (SHA-256 unchanged, ' +
          advisories.length +
          ' active rows) — skipping Worker KV write.'
      );
      return { ok: true, skipped: true, count: advisories.length, hash: currentHash };
    }

    const response = UrlFetchApp.fetch(WORKER_API_URL, {
      method: 'post',
      contentType: 'application/json; charset=utf-8',
      headers: {
        Authorization: 'Bearer ' + token,
      },
      payload: payloadJson,
      muteHttpExceptions: true,
    });

    const statusCode = response.getResponseCode();
    const responseText = response.getContentText();

    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(
        'Worker sync failed (HTTP ' + statusCode + '): ' + responseText.slice(0, 300)
      );
    }

    props.setProperties(
      {
        [PROP_HASH_KEY]: currentHash,
        [PROP_LAST_SYNC_AT]: new Date().toISOString(),
      },
      false
    );

    Logger.log(
      'Synced ' + advisories.length + ' active advisories (HTTP ' + statusCode + '): ' + responseText
    );
    return { ok: true, skipped: false, count: advisories.length, status: statusCode };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Installable "On edit" trigger handler.
 * Syncs immediately whenever any cell in rows 2..N on "Guest Updates" is edited manually.
 * Note: Must be attached as an INSTALLABLE trigger (simple onEdit cannot call UrlFetchApp).
 *
 * @param {GoogleAppsScript.Events.SheetsOnEdit} e
 */
function onSheetEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (!sheet || sheet.getName() !== SHEET_TAB_NAME) return;
  // Ignore header-row-only edits
  if (e.range.getLastRow() < 2) return;

  syncActiveAdvisories(false);
}

/**
 * Manual test helper: forces a sync regardless of LAST_SYNC_HASH.
 */
function forceSyncNow() {
  return syncActiveAdvisories(true);
}

/**
 * Optional one-click installer: removes duplicate triggers for these handlers
 * and creates both the "On edit" and "Every 15 minutes" installable triggers.
 */
function installTriggers() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    const fn = existing[i].getHandlerFunction();
    if (fn === 'onSheetEdit' || fn === 'syncActiveAdvisories') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger('onSheetEdit')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  ScriptApp.newTrigger('syncActiveAdvisories')
    .timeBased()
    .everyMinutes(15)
    .create();

  Logger.log('Installed triggers: onSheetEdit (On edit) + syncActiveAdvisories (Every 15 minutes).');
}

/**
 * Computes lowercase SHA-256 hex digest of a UTF-8 string.
 * @param {string} text
 * @returns {string}
 */
function sha256Hex_(text) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    text,
    Utilities.Charset.UTF_8
  );
  return bytes
    .map(function (b) {
      const hex = (b < 0 ? b + 256 : b).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    })
    .join('');
}

/**
 * Creates a deterministic, URL-safe slug ID from a row title.
 * @param {string} title
 * @param {number} rowNumber
 * @returns {string}
 */
function buildSlugId_(title, rowNumber) {
  const slug = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  return slug || 'guest-update-' + rowNumber;
}
