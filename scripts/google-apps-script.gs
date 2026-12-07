/**
 * SIPAS — Sistem Patroli STO (Google Apps Script Standalone Web App Bridge)
 *
 * Cara pasang:
 * 1. Buka Google Spreadsheet SIPAS Anda -> menu Extensions -> Apps Script
 * 2. Hapus seluruh isi Code.gs bawaan, lalu tempel kode ini dan simpan (Ctrl+S / Cmd+S)
 * 3. Klik Deploy -> New deployment -> pilih jenis "Web app"
 *    - Description : SIPAS Bridge
 *    - Execute as  : Me
 *    - Who has access: Anyone
 * 4. Klik Deploy -> Authorize access -> salin Web app URL (.../exec)
 * 5. Tempel URL tersebut ke Pengaturan Google Sheets di website SIPAS.
 */

const SPREADSHEET_ID = '1XZ6-ZmWA70TGZa0vfUxoJVRGDE7zq1dhDkDz_C016z4';

function getTargetSpreadsheet(requestedId) {
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (err) {
    // ignore and fallback to openById
  }
  return SpreadsheetApp.openById(requestedId || SPREADSHEET_ID);
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = params.action || 'ping';
  const ss = getTargetSpreadsheet(params.spreadsheetId);

  if (action === 'ping') {
    const sheets = ss.getSheets().map(function (s) {
      return { name: s.getName(), rows: s.getLastRow() };
    });
    return jsonResponse({
      ok: true,
      service: 'SIPAS Google Apps Script Bridge',
      spreadsheetName: ss.getName(),
      spreadsheetId: ss.getId(),
      sheets: sheets,
      timestamp: new Date().toISOString(),
    });
  }

  if (action === 'pullMaster') {
    const masterSheet = ss.getSheetByName('Master_STO');
    const pointSheet = ss.getSheetByName('Titik_Referensi');
    const masterRows = masterSheet ? masterSheet.getDataRange().getValues() : [];
    const pointRows = pointSheet ? pointSheet.getDataRange().getValues() : [];
    return jsonResponse({
      ok: true,
      masterRows: masterRows,
      pointRows: pointRows,
      timestamp: new Date().toISOString(),
    });
  }

  return jsonResponse({ ok: false, error: 'Action GET tidak dikenal: ' + action });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const payload = JSON.parse(raw);
    const ss = getTargetSpreadsheet(payload.spreadsheetId);

    if (payload.action === 'syncAll' && payload.tables) {
      const synced = [];
      Object.keys(payload.tables).forEach(function (sheetName) {
        const rows = payload.tables[sheetName];
        if (!rows || !rows.length) return;

        let sheet = ss.getSheetByName(sheetName);
        let isNew = false;
        if (!sheet) {
          sheet = ss.insertSheet(sheetName);
          isNew = true;
        }

        // Preserve header styling on row 1 while clearing old data rows safely
        const maxRows = Math.max(sheet.getLastRow(), 1);
        const maxCols = Math.max(sheet.getLastColumn(), rows[0].length);
        if (maxRows > 1) {
          sheet.getRange(2, 1, maxRows - 1, maxCols).clearContent();
        }

        sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);

        if (isNew || sheet.getFrozenRows() === 0) {
          const headerRange = sheet.getRange(1, 1, 1, rows[0].length);
          headerRange
            .setBackground('#0B2241')
            .setFontColor('#FFFFFF')
            .setFontWeight('bold')
            .setHorizontalAlignment('center');
          sheet.setFrozenRows(1);
        }

        synced.push({ sheet: sheetName, rows: Math.max(0, rows.length - 1) });
      });

      return jsonResponse({
        ok: true,
        spreadsheetId: ss.getId(),
        synced: synced,
        updatedAt: new Date().toISOString(),
      });
    }

    return jsonResponse({ ok: false, error: 'Action POST tidak valid' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
