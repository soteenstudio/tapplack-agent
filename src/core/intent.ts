/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Local intent gate.
 *
 * Runs before any provider call so a greeting, a meta question, or a vague
 * one-word prompt never spins up the org chart (and never burns free-tier
 * quota). The gate is deliberately heuristic and dependency-free: it is the
 * cheap first layer, not a replacement for the CEO's own judgement.
 *
 * Categories:
 *   chat     — greetings, thanks, pings, "test"
 *   meta     — questions about Tapplack itself, commands, setup
 *   question — an informational question answerable in one call
 *   vague    — too underspecified to act on without guessing
 *   task     — a concrete request that should run the full workflow
 */

export type IntentKind = 'chat' | 'meta' | 'question' | 'vague' | 'task';
export type IntentLanguage = 'id' | 'en';

export interface IntentResult {
  kind: IntentKind;
  language: IntentLanguage;
  /** 0..1, used for display only; the kind is what drives routing. */
  confidence: number;
  /** Short human-readable explanation for the triage box. */
  reason: string;
  normalized: string;
}

const GREETING_WORDS = new Set([
  'hi',
  'hii',
  'hiii',
  'hello',
  'helo',
  'hey',
  'heyy',
  'yo',
  'sup',
  'halo',
  'haloo',
  'hai',
  'hao',
  'p',
  'ping',
  'test',
  'tes',
  'testing',
  'ok',
  'oke',
  'okay',
  'okey',
  'sip',
  'siap',
  'mantap',
  'nice',
  'good',
  'great',
  'cool',
  'thanks',
  'thank',
  'thx',
  'ty',
  'makasih',
  'makasi',
  'terima',
  'kasih',
  'lol',
  'wkwk',
  'wkwkwk',
  'haha',
  'hahaha',
  'hehe',
  'morning',
  'afternoon',
  'evening',
  'night',
  'pagi',
  'siang',
  'sore',
  'malam',
  'kak',
  'bang',
  'mas',
  'mbak',
  'bro',
  'sis',
  'guys',
  'all',
  'there',
  'semua',
  'assalamualaikum',
  'salam',
  'kabar',
  'selamat',
]);

const GREETING_PHRASES = [
  'good morning',
  'good afternoon',
  'good evening',
  'good night',
  'how are you',
  'how r u',
  'how is it going',
  "how's it going",
  'what is up',
  "what's up",
  'apa kabar',
  'gimana kabar',
  'bagaimana kabar',
  'selamat pagi',
  'selamat siang',
  'selamat sore',
  'selamat malam',
  'terima kasih',
  'thank you',
  'thanks a lot',
  'nice to meet you',
  'senang bertemu',
];

const META_PATTERNS = [
  /\bwhat can you do\b/,
  /\bwhat are you\b/,
  /\bwho are you\b/,
  /\bwhat is tapplack\b/,
  /\btapplack itu apa\b/,
  /\bhow (do|can) i use\b/,
  /\bhow to use\b/,
  /\bcara (pakai|menggunakan|memakai|install)\b/,
  /\bkamu siapa\b/,
  /\banda siapa\b/,
  /\bbisa apa\b/,
  /\bkamu bisa apa\b/,
  /\bapa yang bisa kamu lakukan\b/,
  /\bapa saja (kemampuan|fitur|perintah)\b/,
  /\b(fitur|kemampuan|perintah) apa\b/,
  /\bwhat are your (capabilities|features|commands)\b/,
  /\b(show|list) (commands|features)\b/,
];

const META_EXACT = new Set([
  'tapplack',
  'help',
  'bantuan',
  'status',
  'config',
  'doctor',
  'version',
  'commands',
  'perintah',
  'fitur',
  'kemampuan',
]);

const META_COMMAND_RE =
  /^(show|list|lihat|cek|check|print|display|tampilkan)\s+(config|status|commands?|help|version|doctor|perintah|fitur)\b/;

const META_SHORT_WORDS = new Set([
  'help',
  'bantuan',
  'status',
  'config',
  'doctor',
  'version',
  'commands',
  'perintah',
  'fitur',
  'kemampuan',
]);

const META_FILLER = new Set([
  'tapplack',
  'please',
  'tolong',
  'apa',
  'itu',
  'ini',
  'saja',
  'dong',
  'ya',
  'the',
  'my',
  'your',
]);

const QUESTION_START =
  /^(apa|apakah|bagaimana|gimana|kenapa|mengapa|siapa|siapakah|kapan|dimana|di mana|berapa|which|what|whats|what's|how|hows|how's|why|who|whom|whose|when|where|can you|could you|would you|will you|is it|are you|do you|does|did|should i|should we|explain|jelaskan|tolong jelaskan|bedanya|perbedaan)\b/;

const QUESTION_PHRASES = [
  /\bbagaimana cara\b/,
  /\bgimana cara\b/,
  /\bhow (do|does|can|should|would) (i|we|you)\b/,
  /\bhow to\b/,
  /\bwhat is\b/,
  /\bwhat's\b/,
  /\bapa itu\b/,
  /\bjelaskan\b/,
  /\bexplain\b/,
  /\bdifference between\b/,
  /\bbedanya\b/,
  /\bperbedaan\b/,
  /\bmenurut (kamu|anda)\b/,
  /\bdo you think\b/,
  /\bkenapa\b/,
  /\bmengapa\b/,
];

const TASK_VERBS =
  /^(tolong\s+)?(buat|buatkan|buatlah|bikin|bikinin|bikinlah|tulis|tuliskan|tulislah|tambah|tambahkan|tambahlah|perbaiki|fix|ubah|ubahlah|ganti|gantilah|hapus|hapuslah|install|pasang|jalankan|deploy|bangun|kembangkan|implementasikan|implement|create|build|make|write|add|fix|update|change|remove|delete|refactor|migrate|generate|design|develop|set up|setup|configure|run|test|debug|optimize|improve|upgrade|convert|rename|move|copy|extract|parse|scaffold|bootstrap|review|audit|kerjakan|selesaikan|lanjutkan|gabungkan|pisahkan|integrasikan|optimalkan|tingkatkan|bersihkan|rapikan)\b/;

const INTENT_VERBS =
  /\b(buat|buatkan|bikin|tulis|tuliskan|tambah|tambahkan|perbaiki|ubah|ganti|hapus|install|pasang|jalankan|deploy|bangun|kembangkan|implementasikan|implement|create|build|make|write|add|fix|update|change|remove|delete|refactor|migrate|generate|design|develop|setup|configure|run|debug|optimize|improve|upgrade|convert|rename|move|copy|extract|parse|scaffold|bootstrap|review|audit)\b/;

const DELIVERABLE_SIGNALS =
  /\b(file|folder|project|proyek|website|web|app|aplikasi|halaman|landing|script|skrip|function|fungsi|api|cli|component|komponen|database|readme|kode|code|program|bot|server|test|tests|game|dashboard|portfolio|portofolio|form|login|crud|todo|landing page|workspace|repo|repository|library|package|service|endpoint)\b/;

const REQUEST_SIGNALS =
  /\b(saya (mau|ingin|butuh|perlu)|aku (mau|ingin|butuh|perlu)|i (want|need|would like)|please|tolong|mohon)\b/;

const POLITE_REQUEST =
  /^(can|could|would|will)\s+you\b|^(please|tolong|mohon|bisa|bisakah)\b/;

const INDONESIAN_MARKERS = new Set([
  'apa',
  'apakah',
  'bagaimana',
  'gimana',
  'kenapa',
  'mengapa',
  'siapa',
  'kapan',
  'dimana',
  'berapa',
  'dan',
  'atau',
  'yang',
  'untuk',
  'dengan',
  'buat',
  'buatkan',
  'bikin',
  'tolong',
  'saya',
  'aku',
  'kamu',
  'anda',
  'kita',
  'dari',
  'ini',
  'itu',
  'adalah',
  'bisa',
  'tidak',
  'gak',
  'nggak',
  'dong',
  'sih',
  'aja',
  'juga',
  'sudah',
  'belum',
  'mau',
  'ingin',
  'butuh',
  'perlu',
  'proyek',
  'aplikasi',
  'halaman',
  'fitur',
  'tampilan',
  'hapus',
  'tambah',
  'centang',
  'selesai',
  'tersimpan',
  'ringan',
  'bersih',
  'responsif',
  'menggunakan',
  'tanpa',
  'berupa',
  'sertakan',
  'dalam',
  'folder',
  'kak',
  'bang',
  'mas',
  'mbak',
  'makasih',
  'terima',
  'kasih',
  'halo',
  'hai',
  'hao',
  'pagi',
  'siang',
  'sore',
  'malam',
  'kabar',
]);

function normalize(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}\s?!/.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(normalized: string): string[] {
  return normalized.split(/[^a-z0-9']+/).filter((token) => token.length > 0);
}

function detectLanguage(normalized: string, tokens: string[]): IntentLanguage {
  if (/\b(halo|hai|hao|kak|bang|mas|mbak|makasih|terima kasih|selamat|apa kabar)\b/.test(normalized)) {
    return 'id';
  }
  const hits = tokens.filter((token) => INDONESIAN_MARKERS.has(token)).length;
  return hits > 0 ? 'id' : 'en';
}

function isGreeting(normalized: string, tokens: string[]): boolean {
  if (GREETING_PHRASES.some((phrase) => normalized === phrase || normalized.startsWith(`${phrase} `))) {
    return true;
  }
  if (tokens.length === 0 || tokens.length > 4) return false;
  return tokens.every((token) => GREETING_WORDS.has(token));
}

function isMeta(normalized: string, tokens: string[]): boolean {
  if (tokens.length === 1 && META_EXACT.has(tokens[0] ?? '')) return true;
  if (META_EXACT.has(normalized)) return true;
  if (META_PATTERNS.some((pattern) => pattern.test(normalized))) return true;
  if (META_COMMAND_RE.test(normalized)) return true;
  if (
    tokens.length <= 3 &&
    tokens.some((token) => META_SHORT_WORDS.has(token)) &&
    tokens.every((token) => META_SHORT_WORDS.has(token) || META_FILLER.has(token))
  ) {
    return true;
  }
  return false;
}

function isQuestion(normalized: string, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  if (QUESTION_START.test(normalized)) return true;
  if (normalized.includes('?')) return true;
  return QUESTION_PHRASES.some((pattern) => pattern.test(normalized));
}

function startsWithTaskVerb(normalized: string): boolean {
  return TASK_VERBS.test(normalized);
}

function hasTaskSignals(normalized: string): boolean {
  return INTENT_VERBS.test(normalized) || DELIVERABLE_SIGNALS.test(normalized) || REQUEST_SIGNALS.test(normalized);
}

export function classifyIntent(input: string): IntentResult {
  const normalized = normalize(input);
  const tokens = tokenize(normalized);
  const language = detectLanguage(normalized, tokens);

  if (tokens.length === 0) {
    return {
      kind: 'vague',
      language,
      confidence: 0.5,
      reason: 'empty or punctuation-only input',
      normalized,
    };
  }

  if (isGreeting(normalized, tokens)) {
    return {
      kind: 'chat',
      language,
      confidence: 0.98,
      reason: 'greeting or small talk',
      normalized,
    };
  }

  if (isMeta(normalized, tokens)) {
    return {
      kind: 'meta',
      language,
      confidence: 0.92,
      reason: 'question about Tapplack, its commands, or setup',
      normalized,
    };
  }

  const question = isQuestion(normalized, tokens);
  const taskVerb = startsWithTaskVerb(normalized);

  // "Can you build X?" is a request for work, not a request for information.
  if (
    !taskVerb &&
    POLITE_REQUEST.test(normalized) &&
    INTENT_VERBS.test(normalized) &&
    (DELIVERABLE_SIGNALS.test(normalized) || tokens.length >= 4)
  ) {
    return {
      kind: 'task',
      language,
      confidence: 0.86,
      reason: 'polite request containing a concrete action',
      normalized,
    };
  }

  // "How do I build X?" is a question even though it contains a task verb.
  if (question && !taskVerb) {
    if (tokens.length === 1) {
      return {
        kind: 'vague',
        language,
        confidence: 0.7,
        reason: 'question without enough context to answer',
        normalized,
      };
    }
    return {
      kind: 'question',
      language,
      confidence: 0.85,
      reason: 'informational question',
      normalized,
    };
  }

  // "Buatkan ..." / "Build ..." is an actionable task.
  if (taskVerb) {
    const hasObject = tokens.length >= 3 || DELIVERABLE_SIGNALS.test(normalized);
    if (!hasObject) {
      return {
        kind: 'vague',
        language,
        confidence: 0.8,
        reason: 'action verb without a concrete target',
        normalized,
      };
    }
    return {
      kind: 'task',
      language,
      confidence: 0.94,
      reason: 'imperative request with a concrete deliverable',
      normalized,
    };
  }

  if (question) {
    return {
      kind: 'question',
      language,
      confidence: 0.82,
      reason: 'informational question',
      normalized,
    };
  }

  if (REQUEST_SIGNALS.test(normalized) && hasTaskSignals(normalized)) {
    return {
      kind: 'task',
      language,
      confidence: 0.8,
      reason: 'stated intent plus a deliverable',
      normalized,
    };
  }

  if (DELIVERABLE_SIGNALS.test(normalized) && tokens.length >= 3) {
    return {
      kind: 'task',
      language,
      confidence: 0.7,
      reason: 'deliverable named without an explicit verb',
      normalized,
    };
  }

  if (tokens.length <= 6) {
    return {
      kind: 'vague',
      language,
      confidence: 0.78,
      reason: 'too short or underspecified to act on safely',
      normalized,
    };
  }

  // Longer prose with no action signal is still too ambiguous to hand to the
  // org chart; asking one question is cheaper than guessing wrong.
  return {
    kind: 'vague',
    language,
    confidence: 0.6,
    reason: 'no clear action or deliverable found',
    normalized,
  };
}

/** Human label for the triage box. */
export function intentLabel(kind: IntentKind): string {
  switch (kind) {
    case 'chat':
      return 'CHAT';
    case 'meta':
      return 'META';
    case 'question':
      return 'QUESTION';
    case 'vague':
      return 'VAGUE';
    case 'task':
      return 'TASK';
  }
}
