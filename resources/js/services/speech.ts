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
  'gadis',
  'damayanti',
  'siti',
  'dewi',
  'indah',
  'ratih',
  'google bahasa indonesia',
  'female',
  'wanita',
  'perempuan',
];

const MALE_VOICE_HINTS = ['andika', 'ardi', 'arif', 'male', 'pria', 'laki'];

function scoreIndonesianVoice(voice: SpeechSynthesisVoice): number {
  const label = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  let score = 0;
  if (voice.lang?.toLowerCase() === 'id-id') score += 20;
  if (FEMALE_VOICE_HINTS.some((hint) => label.includes(hint))) score += 40;
  if (MALE_VOICE_HINTS.some((hint) => label.includes(hint))) score -= 120;
  if (label.includes('natural') || label.includes('neural')) score += 25;
  if (voice.localService) score += 5;
  return score;
}

function pickIndonesianVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  let voices: SpeechSynthesisVoice[] = [];
  try {
    voices = synth.getVoices();
  } catch {
    return null;
  }
  const indonesianVoices = voices.filter((voice) => voice.lang?.toLowerCase().startsWith('id'));
  if (indonesianVoices.length === 0) return null;
  return indonesianVoices.reduce((best, current) =>
    scoreIndonesianVoice(current) > scoreIndonesianVoice(best) ? current : best,
  );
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

function extractStudentClassSpeech(result: ScanEvaluation): string {
  if (result.entityType !== 'student') return '';
  const match = (result.entityRoleLabel ?? '').match(/^Siswa\s*·\s*(.+)$/i);
  const className = match?.[1]?.trim() ?? '';
  return className !== '' ? `kelas ${className}` : '';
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
  const name = result.entityName?.trim() ?? '';
  const classSpeech = extractStudentClassSpeech(result);
  const spokenIdentity = [name, classSpeech].filter(Boolean).join(', ');

  let speech = '';
  if (result.code === 'NO_TEACHING_SCHEDULE') {
    speech = name
      ? `Maaf, guru ${name} tidak ada jadwal mengajar hari ini. Presensi tidak dapat dicatat.`
      : 'Maaf, guru tidak ada jadwal mengajar hari ini. Presensi tidak dapat dicatat.';
  } else if (result.ok) {
    const titleWithoutPeriod = title.replace(/[.!?]$/, '');
    speech = ensurePeriod([titleWithoutPeriod, name, classSpeech].filter(Boolean).join(', '));
  } else {
    const spokenTitle = withIdentityInserted(title, spokenIdentity);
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
      const voice = pickIndonesianVoice(synth);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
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
