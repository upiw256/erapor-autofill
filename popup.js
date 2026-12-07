const TRIAL_LIMIT = 10;

function normalizeNisn(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length < 10 ? digits.padStart(10, '0') : digits;
}

function setStatus(message, color = '#334155') {
  const statusEl = document.getElementById('status');
  statusEl.style.color = color;
  statusEl.textContent = message;
}

function showProgress(percent = null) {
  const panel = document.getElementById('progressPanel');
  const track = document.getElementById('progressTrack');
  const fill = document.getElementById('progressFill');
  panel.hidden = false;

  if (Number.isFinite(percent)) {
    panel.classList.add('determinate');
    track.classList.remove('indeterminate');
    fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  } else {
    panel.classList.remove('determinate');
    track.classList.add('indeterminate');
    fill.style.width = '';
  }
}

function hideProgress() {
  document.getElementById('progressPanel').hidden = true;
}

function getStored(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function setStored(values) {
  return new Promise((resolve) => chrome.storage.local.set(values, resolve));
}

async function enforceTrialLimit(initial) {
  const entries = Object.entries(initial.siswaMap || {});
  const seen = new Set(initial.trialNisn || []);
  for (const [nisn] of entries) {
    if (seen.size >= TRIAL_LIMIT) break;
    seen.add(nisn);
  }

  const trialNisn = Array.from(seen).slice(0, TRIAL_LIMIT);
  const allowed = Object.fromEntries(entries.filter(([nisn]) => trialNisn.includes(nisn)));
  const completed = new Set(initial.batchProgress?.doneNisn || initial.batchProgress?.processedNisn || []);
  const queue = (initial.batchQueue || entries.map(([nisn]) => nisn).filter((nisn) => !completed.has(nisn)))
    .filter((nisn) => Object.prototype.hasOwnProperty.call(allowed, nisn));
  await setStored({ siswaMap: allowed, trialNisn, batchQueue: queue });
  initial.siswaMap = allowed;
  initial.trialNisn = trialNisn;
  initial.batchQueue = queue;
}

async function checkRegistration(registration) {
  const endpoint = globalThis.LICENSE_API_URL;
  if (!endpoint || !/^https:\/\//i.test(endpoint)) {
    throw new Error('Alamat server lisensi belum diatur.');
  }

  let response;
  try {
    response = await fetch(`${endpoint.replace(/\/$/, '')}/v1/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(registration)
    });
  } catch {
    throw new Error('Server lisensi tidak dapat dihubungi. Periksa koneksi internet.');
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.registered !== true) {
    throw new Error(result.error || 'Pendaftaran tidak dapat diperiksa.');
  }
  return result;
}

function parseWorkbook(buffer) {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { raw: false });
  const siswaMap = {};

  rows.forEach((row) => {
    const nisnKey = Object.keys(row).find((key) => key.trim().toUpperCase() === 'NISN');
    if (!nisnKey || !row[nisnKey]) return;

    const nisn = normalizeNisn(row[nisnKey]);
    if (nisn) siswaMap[nisn] = row;
  });
  return siswaMap;
}

document.addEventListener('DOMContentLoaded', async () => {
  const fileInput = document.getElementById('excelFile');
  const clearButton = document.getElementById('clearBtn');
  const emailInput = document.getElementById('email');
  const schoolInput = document.getElementById('school');
  const registerButton = document.getElementById('registerBtn');
  const registrationForm = document.getElementById('registrationForm');
  const logoutButton = document.getElementById('logoutBtn');
  const saveToEraporButton = document.getElementById('saveToEraporBtn');
  const batchButton = document.getElementById('batchBtn');
  const batchLogSection = document.getElementById('batchLogSection');
  const batchLogSummary = document.getElementById('batchLogSummary');
  const batchLogList = document.getElementById('batchLog');

  if (typeof XLSX === 'undefined') {
    setStatus('File pembaca Excel tidak ditemukan.', '#a12b24');
    return;
  }

  const initial = await getStored(['siswaMap', 'registration', 'trialNisn', 'batchProgress', 'batchLogs', 'batchQueue']);
  emailInput.value = initial.registration?.email || '';
  schoolInput.value = initial.registration?.school || '';
  const showRegisteredView = (registered) => {
    registrationForm.hidden = registered;
    logoutButton.hidden = !registered;
  };
  showRegisteredView(Boolean(initial.registration));
  const savedCount = Object.keys(initial.siswaMap || {}).length;
  saveToEraporButton.disabled = savedCount === 0;
  batchButton.disabled = savedCount === 0;
  const renderBatchLogs = (logs = []) => {
    batchLogSection.hidden = logs.length === 0;
    batchLogSummary.textContent = `Log proses (${logs.length})`;
    batchLogList.replaceChildren();
    logs.forEach((entry) => {
      const item = document.createElement('li');
      item.className = `log-${entry.level || 'info'}`;
      const time = entry.at ? new Date(entry.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
      item.textContent = `${time ? `${time} · ` : ''}${entry.nisn ? `${entry.nisn}: ` : ''}${entry.message || ''}`;
      batchLogList.appendChild(item);
    });
  };
  renderBatchLogs(initial.batchLogs || []);
  const renderBatchProgress = (progress = {}) => {
    initial.batchProgress = progress;
    if (progress.active) {
      initial.batchRunning = true;
      batchButton.textContent = progress.stopping ? 'Menghentikan…' : 'Hentikan proses';
      batchButton.classList.add('secondary');
      batchButton.disabled = Boolean(progress.stopping);
      batchLogSection.open = true;
      saveToEraporButton.disabled = true;
      fileInput.disabled = true;
      registerButton.disabled = true;
      clearButton.disabled = true;
      logoutButton.disabled = true;
      const percent = progress.total ? Math.round(((progress.checked ?? progress.processed) / progress.total) * 100) : null;
      showProgress(percent);
      setStatus(progress.message || `Proses otomatis berjalan: ${progress.processed || 0}/${progress.total || 0}`);
      return;
    }

    initial.batchRunning = false;
    batchButton.textContent = 'Isi dan simpan dari Excel';
    batchButton.classList.remove('secondary');
    batchButton.disabled = Object.keys(initial.siswaMap || {}).length === 0;
    saveToEraporButton.disabled = Object.keys(initial.siswaMap || {}).length === 0;
    fileInput.disabled = false;
    registerButton.disabled = false;
    clearButton.disabled = false;
    logoutButton.disabled = false;
    hideProgress();
    if (progress.total) batchLogSection.open = true;
    if (progress.message) setStatus(progress.message, progress.cancelled ? '#8a5b00' : '#245b49');
  };
  if (initial.batchProgress?.active) renderBatchProgress(initial.batchProgress);
  const trialCount = (initial.trialNisn || []).length;
  if (initial.registration) {
    if (!initial.batchRunning) setStatus('Memeriksa status akun...');
    checkRegistration(initial.registration).then(async (result) => {
      if (!result.licensed) await enforceTrialLimit(initial);
      const currentCount = Object.keys(initial.siswaMap || {}).length;
      const currentTrialCount = (initial.trialNisn || []).length;
      if (initial.batchRunning) return;
      setStatus(result.licensed
        ? `Lisensi aktif. Tersimpan ${currentCount || savedCount} data siswa.`
        : `Pendaftaran menunggu persetujuan. Trial terpakai ${currentTrialCount}/${TRIAL_LIMIT}.`,
      result.licensed ? '#245b49' : '#8a5b00');
    }).catch(() => {
      if (!initial.batchRunning) setStatus(`Akun terdaftar. Server tidak terjangkau; trial terpakai ${trialCount}/${TRIAL_LIMIT}.`, '#8a5b00');
    });
  } else {
    setStatus(savedCount
      ? `Tersimpan ${savedCount} data siswa. Trial terpakai ${trialCount}/${TRIAL_LIMIT}.`
      : `Belum ada data. Trial berlaku untuk ${TRIAL_LIMIT} siswa.`);
  }

  registerButton.addEventListener('click', async () => {
    const registration = {
      email: emailInput.value.trim().toLowerCase(),
      school: schoolInput.value.trim().replace(/\s+/g, ' ')
    };
    if (!registration.email || !registration.school) {
      setStatus('Email dan asal sekolah wajib diisi.', '#a12b24');
      return;
    }

    registerButton.disabled = true;
    fileInput.disabled = true;
    clearButton.disabled = true;
    showProgress();
    setStatus('Memeriksa pendaftaran...');
    try {
      const result = await checkRegistration(registration);
      await setStored({ registration });
      initial.registration = registration;
      showRegisteredView(true);
      setStatus(result.licensed
        ? `Lisensi aktif untuk ${registration.email}.`
        : `Pendaftaran tersimpan. Trial aktif hingga ${TRIAL_LIMIT} siswa; lisensi penuh menunggu persetujuan.`,
      result.licensed ? '#245b49' : '#8a5b00');
    } catch (error) {
      setStatus(error.message, '#a12b24');
    } finally {
      registerButton.disabled = false;
      fileInput.disabled = false;
      clearButton.disabled = false;
      hideProgress();
    }
  });

  logoutButton.addEventListener('click', () => {
    if (!confirm('Keluar dan hapus data siswa tersimpan dari perangkat ini? Kuota trial tetap dihitung.')) return;
    chrome.storage.local.remove(['registration', 'siswaMap', 'batchProgress', 'batchLogs', 'batchQueue'], () => {
      initial.registration = undefined;
      initial.siswaMap = undefined;
      initial.batchProgress = undefined;
      initial.batchQueue = [];
      saveToEraporButton.disabled = true;
      emailInput.value = '';
      schoolInput.value = '';
      showRegisteredView(false);
      const used = (initial.trialNisn || []).length;
      setStatus(`Anda telah keluar. Trial terpakai ${used}/${TRIAL_LIMIT}.`);
    });
  });

  saveToEraporButton.addEventListener('click', () => {
    if (saveToEraporButton.disabled) return;

    saveToEraporButton.disabled = true;
    fileInput.disabled = true;
    clearButton.disabled = true;
    showProgress();
    setStatus('Mengirim perintah Simpan ke e-Rapor...');

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTabId = tabs[0]?.id;
      const tabId = type === 'ERAPOR_CANCEL_BATCH'
        ? initial.batchProgress?.tabId ?? activeTabId
        : activeTabId;
      if (tabId === undefined) {
        setStatus('Tab e-Rapor aktif tidak ditemukan.', '#a12b24');
        finishSaveRequest();
        return;
      }

      chrome.tabs.sendMessage(tabId, { type: 'ERAPOR_SAVE_CURRENT_FORM' }, (response) => {
        if (chrome.runtime.lastError) {
          setStatus('Buka tab e-Rapor dan modal Edit Data Siswa terlebih dahulu.', '#a12b24');
        } else if (!response?.ok) {
          setStatus(response?.message || 'Data belum siap disimpan.', '#a12b24');
        } else {
          setStatus(`${response.message} Periksa hasilnya di e-Rapor.`, '#245b49');
        }
        finishSaveRequest();
      });
    });

    function finishSaveRequest() {
      saveToEraporButton.disabled = Object.keys(initial.siswaMap || {}).length === 0;
      fileInput.disabled = false;
      clearButton.disabled = false;
      hideProgress();
    }
  });

  batchButton.addEventListener('click', () => {
    const type = initial.batchRunning ? 'ERAPOR_CANCEL_BATCH' : 'ERAPOR_START_BATCH';
    if (!initial.batchRunning && !confirm('Extension akan mencari setiap NISN di kolom Search, membuka Edit, mengisi data, lalu menekan Simpan. Pencarian tabel berubah selama proses. Pastikan file Excel dan kelas yang benar sudah dipilih. Lanjutkan?')) return;

    batchButton.disabled = true;
    if (type === 'ERAPOR_START_BATCH') {
      initial.batchRunning = true;
      batchButton.textContent = 'Memulai...';
      fileInput.disabled = true;
      registerButton.disabled = true;
      clearButton.disabled = true;
      saveToEraporButton.disabled = true;
      showProgress();
      setStatus('Menghubungi tab e-Rapor...');
    } else {
      setStatus('Meminta proses berhenti setelah langkah yang sedang berjalan...');
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs[0]?.id;
      if (tabId === undefined) {
        initial.batchRunning = false;
        renderBatchProgress({ active: false });
        setStatus('Tab e-Rapor aktif tidak ditemukan.', '#a12b24');
        return;
      }
      chrome.tabs.sendMessage(tabId, { type }, async (response) => {
        if (chrome.runtime.lastError || !response?.ok) {
          initial.batchRunning = false;
          if (type === 'ERAPOR_CANCEL_BATCH' && initial.batchProgress?.active) {
            const stored = await getStored(['batchProgress', 'batchLogs']);
            const message = 'Batch sebelumnya sudah terputus. Periksa log, lalu mulai ulang.';
            const nextProgress = {
              ...(stored.batchProgress || initial.batchProgress),
              active: false,
              cancelled: true,
              stopping: false,
              currentNisn: '',
              message
            };
            const logs = (stored.batchLogs || []).slice(-99);
            logs.push({ level: 'warning', message: 'Batch sebelumnya terputus sebelum selesai.', at: new Date().toISOString() });
            await setStored({ batchProgress: nextProgress, batchLogs: logs });
            renderBatchLogs(logs);
            renderBatchProgress(nextProgress);
            setStatus(message, '#8a5b00');
            return;
          }
          renderBatchProgress({ active: false });
          setStatus(response?.message || 'Buka halaman Data Siswa e-Rapor, lalu coba lagi.', '#a12b24');
          return;
        }
        if (type === 'ERAPOR_CANCEL_BATCH') {
          batchButton.disabled = false;
          setStatus(response.message || 'Permintaan berhenti dikirim.');
        } else {
          batchButton.disabled = false;
          setStatus('Proses otomatis dimulai. Anda dapat menutup popup; proses akan berjalan di tab e-Rapor.');
        }
      });
    });
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.batchLogs) renderBatchLogs(changes.batchLogs.newValue || []);
    if (changes.batchProgress) renderBatchProgress(changes.batchProgress.newValue || {});
  });

  fileInput.addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;

    fileInput.disabled = true;
    registerButton.disabled = true;
    clearButton.disabled = true;
    setStatus('Membaca file Excel... 0%');
    showProgress(0);
    const reader = new FileReader();
    reader.onprogress = (progressEvent) => {
      if (!progressEvent.lengthComputable || !progressEvent.total) {
        setStatus('Membaca file Excel...');
        showProgress();
        return;
      }
      const percent = Math.round((progressEvent.loaded / progressEvent.total) * 100);
      setStatus(`Membaca file Excel... ${percent}%`);
      showProgress(percent);
    };
    reader.onload = async (loadEvent) => {
      try {
        setStatus('Memproses lembar Excel...');
        showProgress();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const parsedMap = parseWorkbook(loadEvent.target.result);
        const entries = Object.entries(parsedMap);
        if (!entries.length) throw new Error('Kolom NISN tidak ditemukan atau data kosong.');

        const registration = initial.registration;
        if (!registration?.email || !registration?.school) {
          throw new Error('Daftarkan email dan asal sekolah terlebih dahulu.');
        }
        if (emailInput.value.trim().toLowerCase() !== registration.email ||
            schoolInput.value.trim().replace(/\s+/g, ' ') !== registration.school) {
          throw new Error('Email atau sekolah berubah. Tekan tombol Daftar / cek akses terlebih dahulu.');
        }

        let licensed = false;
        try {
          setStatus('Memeriksa lisensi...');
          showProgress();
          const result = await checkRegistration(registration);
          licensed = result.licensed === true;
        } catch (error) {
          setStatus(`Server tidak terjangkau (${error.message}); impor memakai batas trial.`, '#8a5b00');
          showProgress();
        }

        const previousMap = Object.fromEntries(Object.entries(initial.siswaMap || {})
          .map(([nisn, row]) => [normalizeNisn(nisn), row]));
        const previousProgress = initial.batchProgress || {};
        const processedNisn = new Set((previousProgress.processedNisn || []).map(normalizeNisn));
        const doneNisn = new Set((previousProgress.doneNisn || Array.from(processedNisn)).map(normalizeNisn));
        const notFoundNisn = new Set((previousProgress.notFoundNisn || []).map(normalizeNisn));
        const batchQueue = new Set(Array.isArray(initial.batchQueue)
          ? initial.batchQueue.map(normalizeNisn)
          : Object.keys(previousMap).filter((nisn) => !doneNisn.has(nisn)));
        let siswaMap;
        let trialNisn = (initial.trialNisn || []).slice(0, TRIAL_LIMIT);
        if (!licensed) {
          const seen = new Set(trialNisn);
          const keptNisn = new Set();
          const combinedEntries = [...Object.entries(previousMap), ...entries];

          for (const [nisn] of combinedEntries) {
            if (seen.has(nisn) || seen.size < TRIAL_LIMIT) {
              seen.add(nisn);
              keptNisn.add(nisn);
            }
          }

          siswaMap = {};
          Object.entries(previousMap).forEach(([nisn, row]) => {
            if (keptNisn.has(nisn)) siswaMap[nisn] = row;
          });
          for (const [nisn, row] of entries) {
            if (keptNisn.has(nisn)) siswaMap[nisn] = row;
          }
          trialNisn = Array.from(seen);
        } else {
          siswaMap = { ...previousMap, ...parsedMap };
        }

        for (const [nisn, row] of entries) {
          if (!Object.prototype.hasOwnProperty.call(siswaMap, nisn)) continue;
          const changed = !Object.prototype.hasOwnProperty.call(previousMap, nisn) ||
            JSON.stringify(previousMap[nisn]) !== JSON.stringify(row);
          if (changed) {
            batchQueue.add(nisn);
            processedNisn.delete(nisn);
            doneNisn.delete(nisn);
            notFoundNisn.delete(nisn);
          }
        }
        Array.from(batchQueue).forEach((nisn) => {
          if (!Object.prototype.hasOwnProperty.call(siswaMap, nisn)) batchQueue.delete(nisn);
        });

        setStatus('Menyimpan data siswa...');
        showProgress();
        const batchProgress = {
          active: false,
          processed: processedNisn.size,
          checked: doneNisn.size,
          processedNisn: Array.from(processedNisn),
          doneNisn: Array.from(doneNisn),
          notFoundNisn: Array.from(notFoundNisn),
          batchQueue: Array.from(batchQueue),
          total: Object.keys(siswaMap).length,
          message: batchQueue.size
            ? `Data Excel diperbarui. ${batchQueue.size} siswa menunggu disimpan.`
            : 'Tidak ada siswa baru yang perlu disimpan.'
        };
        const batchLogs = (initial.batchLogs || []).slice(-98);
        batchLogs.push({
          level: 'info',
          message: `${batchQueue.size} siswa berada dalam antrean setelah impor Excel.`,
          at: new Date().toISOString()
        });
        await setStored({ siswaMap, trialNisn, batchProgress, batchQueue: Array.from(batchQueue), batchLogs });
        initial.batchProgress = batchProgress;
        initial.batchQueue = Array.from(batchQueue);
        initial.batchRunning = false;
        renderBatchLogs(batchLogs);
        batchButton.textContent = 'Isi dan simpan dari Excel';
        batchButton.classList.remove('secondary');
        const totalSaved = Object.keys(siswaMap).length;
        saveToEraporButton.disabled = totalSaved === 0;
        batchButton.disabled = totalSaved === 0;
        const importedAllowed = entries.filter(([nisn]) => Object.prototype.hasOwnProperty.call(siswaMap, nisn)).length;
        if (licensed) setStatus(`${entries.length} data diimpor; ${batchQueue.size} menunggu disimpan. Total data ${totalSaved}; lisensi aktif untuk ${registration.email}.`, '#245b49');
        else if (importedAllowed < entries.length) {
          setStatus(`Trial dibatasi ${TRIAL_LIMIT} siswa unik. ${importedAllowed} data dari file ini dapat dimuat; ${batchQueue.size} menunggu disimpan. Trial ${trialNisn.length}/${TRIAL_LIMIT}.`, '#8a5b00');
        } else {
          setStatus(`${entries.length} data diimpor; ${batchQueue.size} menunggu disimpan. Total data ${totalSaved}. Trial ${trialNisn.length}/${TRIAL_LIMIT}.`);
        }
        initial.siswaMap = siswaMap;
        initial.trialNisn = trialNisn;
      } catch (error) {
        setStatus(error.message || 'Gagal membaca file Excel.', '#a12b24');
      } finally {
        fileInput.value = '';
        fileInput.disabled = false;
        registerButton.disabled = false;
        clearButton.disabled = false;
        hideProgress();
      }
    };
    reader.onerror = () => {
      setStatus('File Excel tidak dapat dibaca.', '#a12b24');
      fileInput.value = '';
      fileInput.disabled = false;
      registerButton.disabled = false;
      clearButton.disabled = false;
      hideProgress();
    };
    reader.readAsArrayBuffer(file);
  });

  clearButton.addEventListener('click', () => {
    chrome.storage.local.remove(['siswaMap', 'batchProgress', 'batchLogs', 'batchQueue'], () => {
      setStatus('Data siswa yang tersimpan telah dihapus.');
      initial.siswaMap = undefined;
      initial.batchProgress = undefined;
      initial.batchQueue = [];
      saveToEraporButton.disabled = true;
      batchButton.disabled = true;
    });
  });
});
