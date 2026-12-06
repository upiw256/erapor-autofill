const TRIAL_LIMIT = 10;

function setStatus(message, color = '#334155') {
  const statusEl = document.getElementById('status');
  statusEl.style.color = color;
  statusEl.textContent = message;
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
  await setStored({ siswaMap: allowed, trialNisn });
  initial.siswaMap = allowed;
  initial.trialNisn = trialNisn;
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

    const nisn = String(row[nisnKey]).replace(/[^0-9]/g, '').trim();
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

  if (typeof XLSX === 'undefined') {
    setStatus('File pembaca Excel tidak ditemukan.', '#a12b24');
    return;
  }

  const initial = await getStored(['siswaMap', 'registration', 'trialNisn']);
  emailInput.value = initial.registration?.email || '';
  schoolInput.value = initial.registration?.school || '';
  const showRegisteredView = (registered) => {
    registrationForm.hidden = registered;
    logoutButton.hidden = !registered;
  };
  showRegisteredView(Boolean(initial.registration));
  const savedCount = Object.keys(initial.siswaMap || {}).length;
  const trialCount = (initial.trialNisn || []).length;
  if (initial.registration) {
    setStatus('Memeriksa status akun...');
    checkRegistration(initial.registration).then(async (result) => {
      if (!result.licensed) await enforceTrialLimit(initial);
      const currentCount = Object.keys(initial.siswaMap || {}).length;
      const currentTrialCount = (initial.trialNisn || []).length;
      setStatus(result.licensed
        ? `Lisensi aktif. Tersimpan ${currentCount || savedCount} data siswa.`
        : `Pendaftaran menunggu persetujuan. Trial terpakai ${currentTrialCount}/${TRIAL_LIMIT}.`,
      result.licensed ? '#245b49' : '#8a5b00');
    }).catch(() => {
      setStatus(`Akun terdaftar. Server tidak terjangkau; trial terpakai ${trialCount}/${TRIAL_LIMIT}.`, '#8a5b00');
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
    }
  });

  logoutButton.addEventListener('click', () => {
    if (!confirm('Keluar dan hapus data siswa tersimpan dari perangkat ini? Kuota trial tetap dihitung.')) return;
    chrome.storage.local.remove(['registration', 'siswaMap'], () => {
      initial.registration = undefined;
      initial.siswaMap = undefined;
      emailInput.value = '';
      schoolInput.value = '';
      showRegisteredView(false);
      const used = (initial.trialNisn || []).length;
      setStatus(`Anda telah keluar. Trial terpakai ${used}/${TRIAL_LIMIT}.`);
    });
  });

  fileInput.addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;

    setStatus('Membaca file Excel...');
    const reader = new FileReader();
    reader.onload = async (loadEvent) => {
      try {
        const parsedMap = parseWorkbook(loadEvent.target.result);
        const entries = Object.entries(parsedMap);
        if (!entries.length) throw new Error('Kolom NISN tidak ditemukan atau data kosong.');

        const registration = initial.registration;
        if (!registration?.email || !registration?.school) {
          throw new Error('Daftarkan email dan asal sekolah terlebih dahulu.');
        }
        if (emailInput.value.trim().toLowerCase() !== registration.email ||
            schoolInput.value.trim().replace(/\s+/g, ' ') !== registration.school) {
          throw new Error('Email atau sekolah berubah. Tekan “Daftar / cek akses” terlebih dahulu.');
        }

        let licensed = false;
        try {
          const result = await checkRegistration(registration);
          licensed = result.licensed === true;
        } catch (error) {
          if (entries.length > TRIAL_LIMIT) throw error;
          setStatus(`Server tidak terjangkau (${error.message}); impor memakai batas trial.`, '#8a5b00');
        }

        if (!licensed && entries.length > TRIAL_LIMIT && initial.trialNisn?.length >= TRIAL_LIMIT) {
          throw new Error(`Trial ${TRIAL_LIMIT} siswa sudah terpakai. Minta persetujuan lisensi kepada penjual.`);
        }

        let siswaMap = parsedMap;
        let trialNisn = initial.trialNisn || [];
        if (!licensed) {
          const seen = new Set(trialNisn);
          const allowed = [];
          for (const [nisn, row] of entries) {
            if (seen.has(nisn) || seen.size < TRIAL_LIMIT) {
              allowed.push([nisn, row]);
              seen.add(nisn);
            }
          }
          if (allowed.length < entries.length) {
            setStatus(`Trial dibatasi ${TRIAL_LIMIT} siswa unik. ${allowed.length} data dimuat; tunggu persetujuan email untuk lisensi penuh.`, '#8a5b00');
          } else {
            setStatus(`${allowed.length} data dimuat. Trial terpakai ${seen.size}/${TRIAL_LIMIT}.`);
          }
          siswaMap = Object.fromEntries(allowed);
          trialNisn = Array.from(seen);
        }

        await setStored({ siswaMap, trialNisn });
        if (licensed) setStatus(`${entries.length} data dimuat dengan lisensi aktif untuk ${registration.email}.`, '#245b49');
        else if (entries.length <= TRIAL_LIMIT && Object.keys(siswaMap).length === entries.length) {
          setStatus(`${entries.length} data dimuat. Trial terpakai ${trialNisn.length}/${TRIAL_LIMIT}.`);
        }
        initial.siswaMap = siswaMap;
        initial.trialNisn = trialNisn;
      } catch (error) {
        setStatus(error.message || 'Gagal membaca file Excel.', '#a12b24');
      } finally {
        fileInput.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  });

  clearButton.addEventListener('click', () => {
    chrome.storage.local.remove('siswaMap', () => {
      setStatus('Data siswa yang tersimpan telah dihapus.');
      initial.siswaMap = undefined;
    });
  });
});
