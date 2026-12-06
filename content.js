// Pemetaan: "Nama Kolom di Excel" : "atribut name di HTML"
const FIELD_MAP = {
  'Alamat Siswa': 'alamat_siswa',
  'Status dalam Keluarga': 'status_dalam_kel',
  'Anak ke': 'anak_ke',
  'Asal Sekolah': 'sekolah_asal',
  'Diterima di Kelas': 'diterima_kelas',
  'Pekerjaan Ayah': 'newpekerjaan_ayah',
  'Pekerjaan Ibu': 'newpekerjaan_ibu',
  'Alamat Ortu': 'alamat_ortu',
  'Telepon Ortu': 'telepon_ortu',
  'Alamat Wali': 'alamat_wali',
  'Pekerjaan Wali': 'newpekerjaan_wali',
  'Telepon Wali': 'telepon_wali'
};

// Ubah menjadi true jika ingin langsung klik tombol Simpan otomatis
const AUTO_CLICK_SIMPAN = false;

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

function processModal(form) {
  if (form.dataset.autofilled === 'true') return;

  // Ambil NISN dari baris tabel di dalam #frm-siswa
  const nisnMatch = form.textContent.match(/NISN\s*:?\s*(\d{8,12})/i);
  if (!nisnMatch) return;

  const nisn = nisnMatch[1].trim();
  form.dataset.autofilled = 'true';

  chrome.storage.local.get(['siswaMap'], (res) => {
    const dataSiswa = res.siswaMap?.[nisn];
    if (!dataSiswa) {
      console.warn(`[AutoFill] NISN ${nisn} tidak ada di database Excel.`);
      return;
    }

    // Isi seluruh field sesuai mapping
    Object.entries(FIELD_MAP).forEach(([excelCol, htmlName]) => {
      if (dataSiswa[excelCol] !== undefined) {
        setFormValue(form, htmlName, dataSiswa[excelCol]);
      }
    });

    console.log(`[AutoFill] Sukses mengisi data NISN: ${nisn}`);

    // Opsional: klik tombol Simpan di dalam .modal-content
    if (AUTO_CLICK_SIMPAN) {
      const modalContent = form.closest('.modal-content');
      const saveBtn = modalContent?.querySelector('button[onclick*="simpan"]');
      if (saveBtn) {
        setTimeout(() => saveBtn.click(), 300);
      }
    }
  });
}

// Pantau kemunculan #frm-siswa di dalam DOM (karena modal dimuat via AJAX)
const observer = new MutationObserver(() => {
  const form = document.querySelector('#frm-siswa');
  if (form && form.dataset.autofilled !== 'true') {
    processModal(form);
  }
});

observer.observe(document.body, { childList: true, subtree: true });