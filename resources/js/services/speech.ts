import type { ScanEvaluation } from '../types/attendance';

let speakTimer: number | null = null;
let speechUnlocked = false;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let voicesListenerAttached = false;

export interface ScanNotification {
  title: string;
  detail: string;
  speech: string;
}

function getSynth(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  return window.speechSynthesis;
}

const FEMALE_VOICE_HINTS = [
  // Voice perempuan Bahasa Indonesia (Chrome, Edge, Windows, Android, iOS/macOS)
  'gadis',
  'damayanti',
  'siti',
  'dewi',
  'indah',
  'ratih',
  'google bahasa indonesia',
  // Penanda gender umum
  'female',
  'wanita',
  'perempuan',
  // Voice perempuan lintas bahasa sebagai cadangan
  'zira',
  'aria',
  'jenny',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'fiona',
  'serena',
  'allison',
  'ava',
  'emma',
  'michelle',
  'salli',
  'joanna',
  'kendra',
  'kimberly',
  'ivy',
  'hazel',
  'heera',
  'susan',
  'linda',
  'eva',
  'clara',
  'natasha',
  'sonia',
  'libby',
  'maisie',
  'google us english',
];

const MALE_VOICE_HINTS = [
  'andika',
  'ardi',
  'arif',
  'male',
  'pria',
  'laki',
  'david',
  'mark',
  'guy',
  'daniel',
  'alex',
  'fred',
  'tom',
  'ravi',
  'george',
  'james',
  'ryan',
  'christopher',
  'eric',
  'roger',
  'steffan',
  'brian',
  'matthew',
  'joey',
  'justin',
  'richard',
  'rishi',
  'prabhat',
  'madhur',
  'hemant',
  'kunal',
];

/** Cocokkan kata/frasa utuh agar "male" tidak ikut cocok pada "female". */
function labelHasHint(label: string, hint: string): boolean {
  let start = 0;
  while (start <= label.length) {
    const idx = label.indexOf(hint, start);
    if (idx === -1) return false;
    const before = idx === 0 ? '' : label[idx - 1];
    const after = label[idx + hint.length] ?? '';
    const wordChar = (ch: string) => /[a-z0-9]/.test(ch);
    if (!(before && wordChar(before)) && !(after && wordChar(after))) return true;
    start = idx + 1;
  }
  return false;
}

function voiceLabel(voice: SpeechSynthesisVoice): string {
  return `${voice.name} ${voice.voiceURI}`.toLowerCase();
}

function isIndonesianVoice(voice: SpeechSynthesisVoice): boolean {
  const lang = voice.lang?.toLowerCase() ?? '';
  const label = voiceLabel(voice);
  return (
    lang === 'id' ||
    lang.startsWith('id-') ||
    lang.startsWith('id_') ||
    labelHasHint(label, 'indonesia') ||
    labelHasHint(label, 'bahasa indonesia')
  );
}

export function isFemaleVoice(voice: SpeechSynthesisVoice): boolean {
  const label = voiceLabel(voice);
  return FEMALE_VOICE_HINTS.some((hint) => labelHasHint(label, hint));
}

function isMaleVoice(voice: SpeechSynthesisVoice): boolean {
  if (isFemaleVoice(voice)) return false;
  const label = voiceLabel(voice);
  return MALE_VOICE_HINTS.some((hint) => labelHasHint(label, hint));
}

function scoreScanVoice(voice: SpeechSynthesisVoice): number {
  const label = voiceLabel(voice);
  const indonesian = isIndonesianVoice(voice);
  const female = isFemaleVoice(voice);
  const male = isMaleVoice(voice);
  let score = 0;
  if (indonesian) {
    // Voice Bahasa Indonesia selalu diutamakan; di dalamnya utamakan perempuan.
    // Urutan: Indonesia perempuan > Indonesia (netral) > Indonesia laki-laki.
    score += 10000;
    if (female) score += 4000;
    else if (male) score -= 1000;
  } else {
    if (female) score += 2000;
    else if (male) score -= 1000;
  }
  if (label.includes('natural') || label.includes('neural')) score += 25;
  if (voice.localService) score += 5;
  if (voice.default) score += 1;
  return score;
}

/**
 * Pilih voice perempuan berbahasa Indonesia untuk pengumuman scan.
 * Urutan prioritas: perempuan Indonesia > voice Indonesia netral > laki-laki Indonesia
 * > perempuan bahasa lain (hanya bila perangkat tidak punya voice Indonesia sama sekali).
 */
export function pickScanVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const voice of voices) {
    const score = scoreScanVoice(voice);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

export function primeScanSpeech(): void {
  const synth = getSynth();
  if (!synth) return;
  try {
    synth.getVoices();
    if (!voicesListenerAttached && typeof synth.addEventListener === 'function') {
      voicesListenerAttached = true;
      synth.addEventListener('voiceschanged', () => {
        try {
          synth.getVoices();
        } catch {
          // ignore
        }
      });
    }
  } catch {
    // ignore
  }
}

/**
 * Unlock Web Speech synthesis synchronously inside a user gesture so later
 * async scan callbacks (after QR decode + fetch) can speak on iOS WebKit.
 */
export function unlockScanSpeech(): void {
  if (speechUnlocked) return;
  const synth = getSynth();
  if (!synth) return;
  try {
    primeScanSpeech();
    if (synth.speaking || synth.pending) {
      speechUnlocked = true;
      return;
    }
    const primer = new SpeechSynthesisUtterance(' ');
    primer.lang = 'id-ID';
    primer.volume = 0;
    primer.rate = 1;
    let primeVoices: SpeechSynthesisVoice[] = [];
    try {
      primeVoices = synth.getVoices();
    } catch {
      primeVoices = [];
    }
    const primeVoice = pickScanVoice(primeVoices);
    if (primeVoice) {
      primer.voice = primeVoice;
      primer.lang = primeVoice.lang;
    }
    activeUtterance = primer;
    primer.onend = () => {
      if (activeUtterance === primer) activeUtterance = null;
    };
    primer.onerror = () => {
      if (activeUtterance === primer) activeUtterance = null;
    };
    synth.speak(primer);
    speechUnlocked = true;
  } catch {
    // ignore
  }
}

function ensurePeriod(sentence: string): string {
  const trimmed = sentence.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function toSentenceCase(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  return words
    .map((word, index) => {
      if (/^[A-Z]{2,}$/.test(word)) return word;
      const lower = word.toLocaleLowerCase('id-ID');
      if (index !== 0) return lower;
      return lower.charAt(0).toLocaleUpperCase('id-ID') + lower.slice(1);
    })
    .join(' ');
}

function friendlyContent(result: ScanEvaluation): { title: string; detail: string } {
  const message = result.message?.trim() ?? '';
  switch (result.code) {
    case 'CHECK_IN_SUCCESS':
      return {
        title:
          result.status === 'terlambat' || result.tone === 'warn'
            ? 'Presensi masuk terlambat'
            : 'Presensi masuk berhasil',
        detail: '',
      };
    case 'CHECK_OUT_SUCCESS':
      return { title: 'Presensi pulang berhasil', detail: '' };
    case 'INVALID_TOKEN':
      return { title: 'Maaf, QR tidak dikenali.', detail: 'Kartu QR tidak terdaftar di data madrasah.' };
    case 'INACTIVE_ENTITY':
      return { title: 'Maaf, akun ini nonaktif.', detail: 'Hubungi admin madrasah untuk bantuan.' };
    case 'HOLIDAY': {
      const holidayName = message
        .match(/^(?:Madrasah|Sekolah) libur:\s*(.+?)\.?$/i)?.[1]
        ?.replace(/\.$/, '')
        .trim();
      return {
        title: holidayName
          ? `Maaf, hari ini madrasah libur karena ${holidayName}.`
          : 'Maaf, hari ini madrasah libur.',
        detail: 'Presensi tidak dibuka.',
      };
    }
    case 'NON_OPERATIONAL_DAY':
      return { title: 'Maaf, hari ini bukan hari madrasah.', detail: 'Presensi tidak dibuka.' };
    case 'RULE_NOT_FOUND':
      return { title: 'Maaf, jam presensi belum diatur.', detail: 'Hubungi admin madrasah untuk bantuan.' };
    case 'NO_TEACHING_SCHEDULE':
      return { title: 'Maaf, guru tidak ada jadwal mengajar hari ini.', detail: 'Presensi tidak dapat dicatat.' };
    case 'STATUS_CONFLICT': {
      const recorded = result.headline.match(/^Sudah Tercatat\s+(.+)$/i)?.[1]?.trim().toLowerCase();
      return {
        title: recorded
          ? `Maaf, kehadiran hari ini sudah tercatat ${recorded}.`
          : 'Maaf, kehadiran hari ini sudah tercatat.',
        detail: 'Hubungi admin untuk mengubahnya.',
      };
    }
    case 'BEFORE_CHECKIN_TIME':
      return { title: 'Maaf, belum waktunya absen masuk.', detail: message || 'Absen masuk belum dibuka.' };
    case 'CUTOFF_EXCEEDED':
      return { title: 'Maaf, batas waktu absen masuk sudah lewat.', detail: message || 'Absen masuk sudah ditutup.' };
    case 'COOLDOWN_ACTIVE':
      return { title: 'Maaf, tunggu sebentar.', detail: message || 'QR baru saja dipindai.' };
    case 'ALREADY_CHECKED_OUT':
      return { title: 'Maaf, sudah absen pulang.', detail: message || 'Absen pulang sudah tercatat.' };
    case 'BEFORE_CHECKOUT_TIME':
      return { title: 'Maaf, belum waktunya absen pulang.', detail: message || 'Absen pulang belum dibuka.' };
    case 'HTTP_419':
      return { title: 'Maaf, sesi keamanan sudah berakhir.', detail: 'Muat ulang halaman lalu coba pindai ulang.' };
    case 'HTTP_401':
      return { title: 'Maaf, sesi login sudah berakhir.', detail: 'Muat ulang halaman lalu login kembali.' };
    case 'NETWORK_ERROR':
      return { title: 'Maaf, gagal menghubungi server.', detail: 'Periksa koneksi jaringan lalu coba pindai ulang.' };
    default: {
      if (result.ok) return { title: toSentenceCase(result.headline), detail: '' };
      const headline = toSentenceCase(result.headline) || 'Terjadi kesalahan';
      return {
        title: /^maaf\b/i.test(headline)
          ? headline
          : `Maaf, ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`,
        detail: message,
      };
    }
  }
}

function withIdentityInserted(title: string, identity: string): string {
  if (!identity) return title;
  if (title.startsWith('Maaf, ')) {
    return ensurePeriod(`Maaf, ${identity}, ${title.slice('Maaf, '.length)}`);
  }
  return ensurePeriod(`${title.replace(/[.!?]$/, '')}, ${identity}`);
}

export function buildScanNotification(result: ScanEvaluation): ScanNotification {
  const content = friendlyContent(result);
  const title = ensurePeriod(content.title);
  const detail = content.detail ? ensurePeriod(content.detail) : '';
  // Notifikasi hanya menyebut nama; jabatan dan kelas tidak diikutkan.
  const name = result.entityName?.trim() ?? '';

  let speech = '';
  if (result.code === 'NO_TEACHING_SCHEDULE') {
    speech = name
      ? `Maaf, guru ${name} tidak ada jadwal mengajar hari ini. Presensi tidak dapat dicatat.`
      : 'Maaf, guru tidak ada jadwal mengajar hari ini. Presensi tidak dapat dicatat.';
  } else if (result.ok) {
    const titleWithoutPeriod = title.replace(/[.!?]$/, '');
    speech = ensurePeriod([titleWithoutPeriod, name].filter(Boolean).join(', '));
  } else {
    const spokenTitle = withIdentityInserted(title, name);
    speech = [spokenTitle, detail].filter(Boolean).join(' ');
  }

  return { title, detail, speech };
}

export function buildScanSpeechText(result: ScanEvaluation): string {
  return buildScanNotification(result).speech;
}

export function stopScanSpeech(): void {
  if (typeof window !== 'undefined' && speakTimer !== null) {
    window.clearTimeout(speakTimer);
    speakTimer = null;
  }
  activeUtterance = null;
  const synth = getSynth();
  if (!synth) return;
  try {
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
  } catch {
    // ignore
  }
}

export function speakScanFeedback(result: ScanEvaluation, muted: boolean): void {
  if (muted) {
    stopScanSpeech();
    return;
  }
  const synth = getSynth();
  if (!synth) return;
  const text = buildScanSpeechText(result);
  if (!text) return;
  stopScanSpeech();
  speakTimer = window.setTimeout(() => {
    speakTimer = null;
    try {
      if (synth.paused) synth.resume();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'id-ID';
      utterance.rate = 0.95;
      utterance.pitch = 1.04;
      utterance.volume = 1;
      let voices: SpeechSynthesisVoice[] = [];
      try {
        voices = synth.getVoices();
      } catch {
        voices = [];
      }
      const voice = pickScanVoice(voices);
      if (voice) {
        utterance.voice = voice;
        // Pertahankan bahasa Indonesia agar pengucapan teks tetap sesuai
        // walaupun voice cadangan berasal dari bahasa lain.
        utterance.lang = isIndonesianVoice(voice) ? voice.lang : 'id-ID';
      }
      // Bila voice perempuan tidak terdeteksi (mis. perangkat hanya punya voice
      // laki-laki atau daftar voice belum tersedia), naikkan pitch agar terdengar
      // lebih lembut dan mendekati suara perempuan.
      if (!voice || !isFemaleVoice(voice)) utterance.pitch = 1.25;
      // Keep module-level reference so iOS Safari does not GC the utterance mid-speech.
      activeUtterance = utterance;
      utterance.onend = () => {
        if (activeUtterance === utterance) activeUtterance = null;
      };
      utterance.onerror = () => {
        if (activeUtterance === utterance) activeUtterance = null;
      };
      synth.speak(utterance);
    } catch {
      // ignore
    }
  }, 320);
}
