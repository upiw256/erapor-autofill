// Setiap atribut form menerima beberapa variasi nama kolom Excel.
const FIELD_MAP = {
  alamat_siswa: ['Alamat Siswa', 'Alamat Peserta Didik'],
  status_dalam_kel: ['Status dalam Keluarga'],
  anak_ke: ['Anak ke'],
  sekolah_asal: ['Asal Sekolah', 'Sekolah Asal'],
  diterima_kelas: ['Diterima di Kelas', 'Di Kelas'],
  newpekerjaan_ayah: ['Pekerjaan Ayah'],
  newpekerjaan_ibu: ['Pekerjaan Ibu'],
  alamat_ortu: ['Alamat Ortu', 'Alamat Orang Tua'],
  telepon_ortu: ['Telepon Ortu', 'No Telepon Rumah'],
  alamat_wali: ['Alamat Wali', 'Alamat Wali Peserta Didik'],
  newpekerjaan_wali: ['Pekerjaan Wali', 'Pekerjaan Wali Peserta Didik'],
  telepon_wali: ['Telepon Wali', 'No Wali']
};

function normalizeColumnName(value) {
  return String(value).trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}

function normalizeNisn(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length < 10 ? digits.padStart(10, '0') : digits;
}

function setFormValue(form, fieldName, rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') return;

  const el = form.querySelector(`[name="${fieldName}"]`);
  
  // Abaikan jika elemen tidak ada, di-disable, atau readonly
  if (!el || el.disabled || el.readOnly) return;

  const value = String(rawValue).trim();

  if (el.tagName === 'SELECT') {
    const matchedOption = Array.from(el.options).find(
      (opt) => opt.value.trim().toLowerCase() === value.toLowerCase() ||
               opt.text.trim().toLowerCase() === value.toLowerCase()
    );
    if (matchedOption) {
      el.value = matchedOption.value;
    }
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function findSaveButton(form) {
  const modalContent = form.closest('.modal-content');
  if (!modalContent) return null;

  return modalContent.querySelector('button[onclick*="simpan" i]') ||
    Array.from(modalContent.querySelectorAll('button, input[type="submit"], input[type="button"]'))
      .find((button) => /^simpan$/i.test((button.innerText || button.value || '').trim()));
}

function processModal(form) {
  if (form.dataset.autofilled === 'true') return;

  // Ambil NISN dari baris tabel di dalam #frm-siswa
  const nisnMatch = form.textContent.match(/NISN\s*:?\s*(\d{8,12})/i);
  if (!nisnMatch) return;

  const nisn = normalizeNisn(nisnMatch[1]);
  form.dataset.autofilled = 'true';

  chrome.storage.local.get(['siswaMap'], (res) => {
    const siswaMap = res.siswaMap || {};
    const dataSiswa = siswaMap[nisn] || Object.entries(siswaMap)
      .find(([storedNisn]) => normalizeNisn(storedNisn) === nisn)?.[1];
    if (!dataSiswa) {
      console.warn(`[AutoFill] NISN ${nisn} tidak ada di database Excel.`);
      return;
    }

    const normalizedData = new Map(
      Object.entries(dataSiswa).map(([column, value]) => [normalizeColumnName(column), value])
    );

    Object.entries(FIELD_MAP).forEach(([htmlName, aliases]) => {
      const value = aliases.map(normalizeColumnName).map((alias) => normalizedData.get(alias))
        .find((candidate) => candidate !== undefined);
      if (value !== undefined) setFormValue(form, htmlName, value);
    });
    form.dataset.autofillReady = 'true';
    form.dataset.autofillNisn = nisn;

    console.log(`[AutoFill] Sukses mengisi data NISN: ${nisn}`);
  });
}

let batchActive = false;
let batchCancelRequested = false;
const PAGE_READY_TIMEOUT = 120000;
const ELEMENT_TIMEOUT = 60000;
const BATCH_SESSION_KEY = 'erapor-autofill-batch-run';

function getRowNisn(row) {
  const table = row.closest('table');
  const headers = Array.from(table?.querySelectorAll('thead th') || []);
  const nisnIndex = headers.findIndex((header) => normalizeColumnName(header.textContent) === 'nisn');
  const value = nisnIndex >= 0 ? row.cells[nisnIndex]?.textContent : '';
  const match = String(value || '').match(/\b\d{8,12}\b/);
  return match ? normalizeNisn(match[0]) : '';
}

function isVisible(element) {
  if (!element || !element.isConnected || !element.getClientRects().length) return false;
  const style = getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(predicate, timeout = ELEMENT_TIMEOUT) {
  const endAt = Date.now() + timeout;
  while (Date.now() < endAt && !batchCancelRequested) {
    const result = predicate();
    if (result) return result;
    await wait(100);
  }
  return null;
}

function getStudentRows(table = document.querySelector('#tbl_data')) {
  return Array.from(table?.querySelectorAll('tbody tr') || []).filter((row) => {
    if (!getRowNisn(row)) return false;
    return Array.from(row.querySelectorAll('button, a')).some((button) => /\bopsi\b/i.test(button.textContent));
  });
}

async function waitForStudentTable(timeout = PAGE_READY_TIMEOUT) {
  return waitFor(() => {
    const table = document.querySelector('#tbl_data') || Array.from(document.querySelectorAll('table')).find((candidate) =>
      Array.from(candidate.querySelectorAll('thead th')).some((header) => normalizeColumnName(header.textContent) === 'nisn')
    );
    if (!table) return null;

    const hasRows = Array.from(table.querySelectorAll('tbody tr')).some((row) =>
      getRowNisn(row) && Array.from(row.querySelectorAll('button, a')).some((button) => /\bopsi\b/i.test(button.textContent))
    );
    const info = document.querySelector('#tbl_data_info, .dataTables_info');
    const processing = document.querySelector('#tbl_data_processing, .dataTables_processing');
    return hasRows && info && /entries/i.test(info.textContent) && !isVisible(processing) ? table : null;
  }, timeout);
}

function updateBatchProgress(progress) {
  chrome.storage.local.set({ batchProgress: progress });
}

async function persistBatchProgress(progress, batchQueue) {
  const values = { batchProgress: progress };
  if (batchQueue) values.batchQueue = Array.from(batchQueue);
  await new Promise((resolve) => chrome.storage.local.set(values, resolve));
}

async function appendBatchLog(level, message, nisn = '') {
  const stored = await new Promise((resolve) => chrome.storage.local.get(['batchLogs'], resolve));
  const logs = (stored.batchLogs || []).slice(-99);
  logs.push({ level, message, nisn: nisn ? normalizeNisn(nisn) : '', at: new Date().toISOString() });
  await new Promise((resolve) => chrome.storage.local.set({ batchLogs: logs }, resolve));
}

function getModalNisn(form) {
  return form?.textContent.match(/NISN\s*:?\s*(\d{8,12})/i)?.[1] || '';
}

function findSaveSuccessAck() {
  const dialogs = Array.from(document.querySelectorAll(
    '.sweet-alert, .swal2-popup, .swal-modal, [role="alertdialog"], [role="dialog"]'
  )).filter((dialog) => isVisible(dialog) && /berhasil menyimpan data/i.test(dialog.textContent));

  for (const dialog of dialogs) {
    const button = Array.from(dialog.querySelectorAll('button, input[type="button"], input[type="submit"]'))
      .find((item) => isVisible(item) && /^(ok|oke|lanjutkan)$/i.test((item.innerText || item.value || '').trim()));
    if (button) return button;
  }
  return null;
}

async function searchStudentByNisn(searchInput, nisn) {
  const table = document.querySelector('#tbl_data');
  const wantedNisn = normalizeNisn(nisn);
  const infoElement = document.querySelector('#tbl_data_info, .dataTables_info');
  const processingElement = document.querySelector('#tbl_data_processing, .dataTables_processing');
  let redrawObserved = false;
  let processingObserved = false;
  const observer = new MutationObserver(() => { redrawObserved = true; });
  if (table?.tBodies[0]) observer.observe(table.tBodies[0], { childList: true, subtree: true, characterData: true });
  if (infoElement) observer.observe(infoElement, { childList: true, subtree: true, characterData: true });
  if (processingElement) observer.observe(processingElement, { attributes: true, attributeFilter: ['class', 'style', 'aria-hidden'] });

  searchInput.value = wantedNisn;
  searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  searchInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
  searchInput.dispatchEvent(new Event('search', { bubbles: true }));
  searchInput.dispatchEvent(new Event('change', { bubbles: true }));

  try {
    return await waitFor(() => {
      const filteredRows = getStudentRows(table);
      const exactRow = filteredRows.find((row) => normalizeNisn(getRowNisn(row)) === wantedNisn);
      if (exactRow) return { row: exactRow };
      if (filteredRows.length === 1 && normalizeNisn(getRowNisn(filteredRows[0])) === wantedNisn) {
        return { row: filteredRows[0] };
      }

      const info = infoElement?.textContent || '';
      if (isVisible(processingElement)) processingObserved = true;
      if ((redrawObserved || processingObserved) && !isVisible(processingElement) &&
          /showing\s+0\s+to\s+0\s+of\s+0\s+entries/i.test(info)) {
        return { notFound: true };
      }
      return null;
    }, ELEMENT_TIMEOUT);
  } finally {
    observer.disconnect();
  }
}

async function processBatchStudent(row, nisn, progress, processed, done, queue, total, ordinal) {
  if (batchCancelRequested) throw new Error('Proses dihentikan atas permintaan.');
  const optionsButton = Array.from(row.querySelectorAll('button, a'))
    .find((button) => /\bopsi\b/i.test(button.textContent));
  if (!optionsButton) throw new Error(`Tombol Opsi untuk NISN ${nisn} tidak ditemukan.`);

  optionsButton.click();
  const editItem = await waitFor(() => {
    const rowItems = Array.from(row.querySelectorAll('.dropdown-menu.show a[onclick^="edit_siswa("], a, button, [role="menuitem"]'));
    const visibleMenuItems = Array.from(document.querySelectorAll('.dropdown-menu.show a[onclick^="edit_siswa("], .dropdown-menu.show button, [role="menu"] [role="menuitem"]'));
    return [...rowItems, ...visibleMenuItems].find((item) => isVisible(item) && /^edit$/i.test(item.textContent.trim()));
  }, ELEMENT_TIMEOUT);
  if (!editItem) throw new Error(`Pilihan Edit untuk NISN ${nisn} tidak ditemukan.`);
  if (batchCancelRequested) throw new Error('Proses dihentikan atas permintaan.');

  editItem.click();
  const form = await waitFor(() => {
    const current = document.querySelector('#frm-siswa');
    return isVisible(current) && normalizeNisn(getModalNisn(current)) === normalizeNisn(nisn) ? current : null;
  }, ELEMENT_TIMEOUT);
  if (!form) throw new Error(`Form NISN ${nisn} tidak terbuka.`);

  if (form.dataset.autofillReady !== 'true' || normalizeNisn(form.dataset.autofillNisn) !== normalizeNisn(nisn)) {
    form.dataset.autofilled = 'false';
    delete form.dataset.autofillReady;
    delete form.dataset.autofillNisn;
    processModal(form);
  }

  const ready = await waitFor(() =>
    form.dataset.autofillReady === 'true' && normalizeNisn(form.dataset.autofillNisn) === normalizeNisn(nisn),
  ELEMENT_TIMEOUT);
  if (!ready) throw new Error(`Data Excel untuk NISN ${nisn} tidak berhasil diisi.`);
  if (batchCancelRequested) throw new Error('Proses dihentikan atas permintaan.');

  const saveButton = findSaveButton(form);
  if (!saveButton || saveButton.disabled) throw new Error(`Tombol Simpan untuk NISN ${nisn} tidak tersedia.`);

  progress.currentNisn = nisn;
  progress.message = `Menyimpan ${ordinal}/${total}: NISN ${normalizeNisn(nisn)}`;
  updateBatchProgress({ ...progress, processed: processed.size, processedNisn: Array.from(processed), doneNisn: Array.from(done) });
  saveButton.click();

  const saveResult = await waitFor(() => {
    const acknowledgement = findSaveSuccessAck();
    if (acknowledgement) return { acknowledgement };
    if (!isVisible(form)) return { closed: true };
    return null;
  }, ELEMENT_TIMEOUT);
  if (!saveResult) throw new Error(`Konfirmasi penyimpanan NISN ${nisn} tidak muncul. Proses dihentikan untuk pemeriksaan.`);

  processed.add(nisn);
  done.add(nisn);
  progress.processed = processed.size;
  progress.checked = done.size;
  progress.processedNisn = Array.from(processed);
  progress.doneNisn = Array.from(done);
  queue.delete(nisn);
  progress.batchQueue = Array.from(queue);
  progress.lastSavedNisn = nisn;
  progress.currentNisn = '';
  progress.message = `Tersimpan ${processed.size}/${total}`;
  await persistBatchProgress(progress, queue);
  await appendBatchLog('success', 'Berhasil disimpan dan dikeluarkan dari antrean.', nisn);

  if (saveResult.acknowledgement) {
    saveResult.acknowledgement.click();
    const dismissed = await waitFor(() => !findSaveSuccessAck(), ELEMENT_TIMEOUT);
    if (!dismissed) throw new Error(`Dialog hasil simpan NISN ${nisn} tidak tertutup.`);
  }

  if (isVisible(form)) {
    const modalContent = form.closest('.modal-content');
    const closeButton = Array.from(modalContent?.querySelectorAll('button, input[type="button"]') || [])
      .find((button) => isVisible(button) && /^close$/i.test((button.innerText || button.value || '').trim()));
    if (!closeButton) throw new Error(`Data NISN ${nisn} tersimpan, tetapi tombol Close pada form tidak ditemukan.`);
    closeButton.click();
  }
  const closed = await waitFor(() => !isVisible(form), ELEMENT_TIMEOUT);
  if (!closed) throw new Error(`Form NISN ${nisn} belum tertutup setelah disimpan.`);
  await wait(250);
}

async function runBatch(runState = {}) {
  const stored = await new Promise((resolve) => chrome.storage.local.get(['siswaMap', 'batchQueue'], resolve));
  const siswaMap = stored.siswaMap || {};
  const targetNisn = Object.keys(siswaMap).filter((nisn) => /^\d{8,12}$/.test(nisn));
  const targetSet = new Set(targetNisn);
  const processed = new Set((runState.processedNisn || []).filter((nisn) => targetSet.has(nisn)));
  const done = new Set((runState.doneNisn || Array.from(processed)).filter((nisn) => targetSet.has(nisn)));
  const notFound = new Set((runState.notFoundNisn || []).filter((nisn) => targetSet.has(nisn)));
  const savedQueue = Array.isArray(stored.batchQueue) ? stored.batchQueue : targetNisn.filter((nisn) => !done.has(nisn));
  const queue = new Set(savedQueue.filter((nisn) => targetSet.has(nisn) && !done.has(nisn)));
  const progress = {
    ...runState,
    active: true,
    stopping: false,
    currentNisn: '',
    interruptedNisn: runState.currentNisn || '',
    runId: runState.runId || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    processed: processed.size,
    checked: done.size,
    processedNisn: Array.from(processed),
    doneNisn: Array.from(done),
    notFoundNisn: Array.from(notFound),
    batchQueue: Array.from(queue),
    total: targetNisn.length,
    message: runState.isResume
      ? `Halaman dimuat ulang. Melanjutkan pencarian dari ${done.size}/${targetNisn.length} siswa...`
      : 'Menyiapkan proses...'
  };
  if (!runState.isResume) await new Promise((resolve) => chrome.storage.local.set({ batchLogs: [] }, resolve));
  await persistBatchProgress(progress, queue);
  if (runState.isResume) {
    const retryMessage = progress.interruptedNisn && !processed.has(progress.interruptedNisn)
      ? ` NISN ${progress.interruptedNisn} belum mendapat konfirmasi dan akan dicoba ulang.`
      : '';
    await appendBatchLog('warning', `Halaman dimuat ulang. Batch melanjutkan pencarian; ${processed.size} siswa sudah tercatat berhasil.${retryMessage}`);
  } else if (done.size || processed.size) {
    await appendBatchLog('info', `Batch dilanjutkan: ${processed.size} sudah disimpan, ${queue.size} masih menunggu.`);
  } else {
    await appendBatchLog('info', `Batch dimulai untuk ${queue.size} NISN.`);
  }

  try {
    if (!targetNisn.length) throw new Error('Belum ada data siswa yang dimuat dari Excel.');
    if (isVisible(document.querySelector('#frm-siswa'))) {
      throw new Error('Tutup modal siswa sebelum memulai proses otomatis.');
    }

    progress.message = 'Menunggu tabel Data Siswa selesai dimuat...';
    updateBatchProgress(progress);
    await appendBatchLog('info', 'Menunggu tabel Data Siswa siap.');
    const readyTable = await waitForStudentTable();
    if (!readyTable) throw new Error('Tabel Data Siswa belum siap dimuat. Tunggu halaman selesai lalu mulai lagi.');
    await appendBatchLog('success', 'Tabel Data Siswa siap dibaca.');

    const searchInput = document.querySelector('#tbl_data_filter input[type="search"]');
    if (!searchInput) throw new Error('Kolom pencarian tabel tbl_data tidak ditemukan.');
    await appendBatchLog('success', 'Kolom pencarian NISN siap digunakan.');

    const queueAtStart = Array.from(queue);
    for (let index = 0; index < queueAtStart.length && !batchCancelRequested; index += 1) {
      const nisn = queueAtStart[index];
      if (!queue.has(nisn) || done.has(nisn)) continue;

      progress.currentNisn = nisn;
      progress.message = `Mencari ${done.size + 1}/${targetNisn.length}: NISN ${normalizeNisn(nisn)}`;
      updateBatchProgress({ ...progress, processed: processed.size, processedNisn: Array.from(processed), doneNisn: Array.from(done) });
      await appendBatchLog('info', 'Mencari NISN di tabel.', nisn);
      const result = await searchStudentByNisn(searchInput, nisn);
      if (batchCancelRequested) break;
      if (!result) throw new Error(`Pencarian NISN ${nisn} melewati batas waktu.`);

      if (result.notFound) {
        done.add(nisn);
        notFound.add(nisn);
        queue.delete(nisn);
        progress.currentNisn = '';
        progress.checked = done.size;
        progress.doneNisn = Array.from(done);
        progress.notFoundNisn = Array.from(notFound);
        progress.batchQueue = Array.from(queue);
        progress.message = `NISN ${normalizeNisn(nisn)} tidak ditemukan (${done.size}/${targetNisn.length}).`;
        await persistBatchProgress({ ...progress, processed: processed.size, processedNisn: Array.from(processed) }, queue);
        await appendBatchLog('warning', 'NISN tidak ditemukan di tabel.', nisn);
        continue;
      }

      const ordinal = done.size + 1;
      progress.message = `Membuka ${ordinal}/${targetNisn.length}: NISN ${normalizeNisn(nisn)}`;
      updateBatchProgress({ ...progress, processed: processed.size, processedNisn: Array.from(processed), doneNisn: Array.from(done) });
      try {
        await processBatchStudent(result.row, nisn, progress, processed, done, queue, targetNisn.length, ordinal);
        updateBatchProgress({ ...progress, processed: processed.size, processedNisn: Array.from(processed), doneNisn: Array.from(done), notFoundNisn: Array.from(notFound), message: `Tersimpan ${processed.size}/${targetNisn.length}` });
      } catch (error) {
        await appendBatchLog(batchCancelRequested ? 'warning' : 'error', batchCancelRequested ? 'Dihentikan sebelum langkah selesai.' : `Gagal: ${error.message}`, nisn);
        throw error;
      }
    }

    const missing = notFound.size;
    const cancelled = batchCancelRequested;
    if (!cancelled) {
      searchInput.value = '';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('search', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const message = cancelled
      ? `Proses dihentikan. ${processed.size}/${targetNisn.length} tersimpan; ${queue.size} masih menunggu.`
      : `Selesai. ${processed.size}/${targetNisn.length} tersimpan${missing ? `; ${missing} NISN tidak ditemukan` : ''}.`;
    if (cancelled) {
      await appendBatchLog('warning', `Proses dihentikan. ${processed.size}/${targetNisn.length} berhasil disimpan.`);
    } else {
      const missingNisn = Array.from(notFound);
      if (missingNisn.length) await appendBatchLog('warning', `NISN tidak ditemukan di tabel: ${missingNisn.join(', ')}.`);
      await appendBatchLog(missing ? 'warning' : 'success', message);
    }
    updateBatchProgress({ ...progress, active: false, cancelled, stopping: false, processed: processed.size, checked: done.size, processedNisn: Array.from(processed), doneNisn: Array.from(done), notFoundNisn: Array.from(notFound), batchQueue: Array.from(queue), total: targetNisn.length, message });
  } catch (error) {
    const cancelled = batchCancelRequested;
    await appendBatchLog(cancelled ? 'warning' : 'error', cancelled
      ? `Proses dihentikan. ${processed.size}/${targetNisn.length} berhasil disimpan.`
      : `Batch berhenti: ${error.message}`);
    updateBatchProgress({
      ...progress,
      active: false,
      cancelled,
      stopping: false,
      processed: processed.size,
      checked: done.size,
      processedNisn: Array.from(processed),
      doneNisn: Array.from(done),
      notFoundNisn: Array.from(notFound),
      batchQueue: Array.from(queue),
      total: targetNisn.length,
      currentNisn: '',
      message: cancelled
        ? `Proses dihentikan. ${processed.size} dari ${targetNisn.length} siswa sudah disimpan.`
        : `Proses berhenti: ${error.message}`
    });
  } finally {
    batchActive = false;
    batchCancelRequested = false;
    try { sessionStorage.removeItem(BATCH_SESSION_KEY); } catch { /* storage may be unavailable */ }
  }
}

function resumeBatchAfterReload() {
  let sessionRunId = '';
  try { sessionRunId = sessionStorage.getItem(BATCH_SESSION_KEY) || ''; } catch { return; }
  if (!sessionRunId) return;

  chrome.storage.local.get(['batchProgress'], (stored) => {
    const savedProgress = stored.batchProgress;
    if (batchActive || !savedProgress?.active || savedProgress.runId !== sessionRunId) return;

    batchActive = true;
    batchCancelRequested = false;
    runBatch({ ...savedProgress, isResume: true }).catch((error) => {
      batchActive = false;
      batchCancelRequested = false;
      updateBatchProgress({
        ...savedProgress,
        active: false,
        cancelled: false,
        stopping: false,
        message: `Batch gagal dilanjutkan: ${error.message}`
      });
      appendBatchLog('error', `Batch gagal dilanjutkan: ${error.message}`);
      try { sessionStorage.removeItem(BATCH_SESSION_KEY); } catch { /* storage may be unavailable */ }
    });
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'ERAPOR_START_BATCH') {
    if (batchActive) {
      sendResponse({ ok: false, message: 'Proses otomatis sedang berjalan.' });
      return;
    }
    batchActive = true;
    batchCancelRequested = false;
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { sessionStorage.setItem(BATCH_SESSION_KEY, runId); } catch { /* resume is unavailable if session storage is blocked */ }
    sendResponse({ ok: true, message: 'Proses otomatis dimulai.' });
    chrome.storage.local.get(['batchProgress'], (stored) => {
      const previous = stored.batchProgress || {};
      runBatch({
        runId,
        tabId: sender.tab?.id,
        processedNisn: previous.processedNisn || [],
        doneNisn: previous.doneNisn || previous.processedNisn || [],
        notFoundNisn: previous.notFoundNisn || [],
        isResume: false
      }).catch((error) => {
        batchActive = false;
        batchCancelRequested = false;
        updateBatchProgress({ active: false, cancelled: false, processed: 0, total: 0, message: `Proses berhenti: ${error.message}` });
        appendBatchLog('error', `Batch gagal dimulai: ${error.message}`);
        try { sessionStorage.removeItem(BATCH_SESSION_KEY); } catch { /* storage may be unavailable */ }
      });
    });
    return;
  }
  if (message?.type === 'ERAPOR_CANCEL_BATCH') {
    if (!batchActive) {
      sendResponse({ ok: false, message: 'Tidak ada proses otomatis yang aktif.' });
      return;
    }
    batchCancelRequested = true;
    chrome.storage.local.get(['batchProgress'], (stored) => {
      if (!batchCancelRequested) return;
      updateBatchProgress({
        ...(stored.batchProgress || {}),
        active: true,
        stopping: true,
        message: 'Menghentikan proses setelah langkah yang sedang berjalan...'
      });
    });
    sendResponse({ ok: true, message: 'Permintaan berhenti diterima.' });
    return;
  }
  if (message?.type !== 'ERAPOR_SAVE_CURRENT_FORM') return;

  const form = document.querySelector('#frm-siswa');
  if (!form) {
    sendResponse({ ok: false, message: 'Buka modal Edit Data Siswa di e-Rapor terlebih dahulu.' });
    return;
  }
  if (form.dataset.autofillReady !== 'true') {
    sendResponse({ ok: false, message: 'Data Excel untuk siswa ini belum ditemukan atau belum terisi.' });
    return;
  }

  const saveButton = findSaveButton(form);
  if (!saveButton || saveButton.disabled) {
    sendResponse({ ok: false, message: 'Tombol Simpan tidak ditemukan atau sedang nonaktif.' });
    return;
  }

  saveButton.click();
  sendResponse({ ok: true, message: 'Tombol Simpan di e-Rapor sudah diklik.' });
});

// Pantau kemunculan #frm-siswa di dalam DOM (karena modal dimuat via AJAX)
const observer = new MutationObserver(() => {
  const form = document.querySelector('#frm-siswa');
  if (form && form.dataset.autofilled !== 'true') {
    processModal(form);
  }
});

observer.observe(document.body, { childList: true, subtree: true });
resumeBatchAfterReload();
