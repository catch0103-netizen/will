/* ==========================================================================
   Korean Word Utilities, Chosung Extraction, Answer Matching & Presets
   ========================================================================== */

window.KoreanUtils = (() => {
  const CHOSUNG_LIST = [
    'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ',
    'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'
  ];

  const WORD_PRESETS = {
    animals: [
      '코끼리', '기린', '펭귄', '고양이', '강아지', '돌고래', '토끼', '호랑이',
      '판다', '공룡', '나비', '문어', '거북이', '사자', '부엉이', '다람쥐'
    ],
    food: [
      '피자', '햄버거', '김밥', '떡볶이', '아이스크림', '수박', '딸기', '라면',
      '치킨', '도넛', '붕어빵', '삼겹살', '계란프라이', '초밥', '케이크', '바나나'
    ],
    school: [
      '칠판', '책가방', '연필', '지우개', '급식실', '운동장', '도서관', '현미경',
      '지구본', '피아노', '리코더', '가위', '스케치북', '시계', '교실', '졸업장'
    ],
    jobs: [
      '소방관', '경찰관', '의사', '요리사', '우주비행사', '선생님', '화가', '가수',
      '축구선수', '마술사', '탐정', '조종사', '수의사', '제빵사', '사진작가'
    ],
    nature: [
      '무지개', '화산', '우산', '눈사람', '해바라기', '선인장', '번개', '등대',
      '열기구', '잠수함', '로봇', '자전거', '카메라', '왕관', '보물상자', '캠핑'
    ]
  };

  /**
   * Extract Hangul initial consonants (초성) while keeping spaces & non-Hangul chars.
   * Example: "아이스크림" -> "ㅇㅇㅅㅋㄹ"
   */
  function getChosung(word) {
    return Array.from(word).map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 0xAC00 && code <= 0xD7A3) {
        const index = Math.floor((code - 0xAC00) / 588);
        return CHOSUNG_LIST[index];
      }
      return ch;
    }).join('');
  }

  /**
   * Build masked display string, e.g. "아이스크림" -> "○ ○ ○ ○ ○"
   */
  function getMaskedWord(word) {
    return Array.from(word).map((ch) => (ch === ' ' ? '  ' : '○')).join(' ');
  }

  /**
   * Count non-space characters
   */
  function getCharCount(word) {
    return word.replace(/\s+/g, '').length;
  }

  /**
   * Build spaced chosung hint, e.g. "사과" -> "ㅅ ㄱ"
   */
  function getChosungHint(word) {
    return Array.from(getChosung(word)).map((ch) => (ch === ' ' ? '  ' : ch)).join(' ');
  }

  /**
   * Build letter-reveal hint: reveals first char (and middle char for long words >= 4)
   * alongside chosung for remaining chars.
   */
  function getLetterHint(word, revealCount = 1) {
    const chars = Array.from(word);
    const chosung = Array.from(getChosung(word));
    const nonSpaceIndices = [];
    chars.forEach((c, idx) => {
      if (c !== ' ') nonSpaceIndices.push(idx);
    });

    const revealSet = new Set();
    if (nonSpaceIndices.length > 0) {
      revealSet.add(nonSpaceIndices[0]);
    }
    if (revealCount >= 2 && nonSpaceIndices.length >= 4) {
      revealSet.add(nonSpaceIndices[Math.floor(nonSpaceIndices.length / 2)]);
    }

    return chars.map((ch, idx) => {
      if (ch === ' ') return '  ';
      return revealSet.has(idx) ? ch : chosung[idx];
    }).join(' ');
  }

  /**
   * Normalize for comparison: lowercase, strip spaces & punctuation
   */
  function normalizeAnswer(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .replace(/[\s\-_.,!?~'"`]+/g, '');
  }

  /**
   * Check whether a guess matches the target word
   */
  function isCorrectGuess(guess, targetWord) {
    const normGuess = normalizeAnswer(guess);
    const normTarget = normalizeAnswer(targetWord);
    if (!normGuess || !normTarget) return false;
    return normGuess === normTarget;
  }

  /**
   * Simple Levenshtein distance to detect "아깝다! 거의 근접했어요!" (1 char off on 3+ char words)
   */
  function isCloseGuess(guess, targetWord) {
    const a = normalizeAnswer(guess);
    const b = normalizeAnswer(targetWord);
    if (!a || !b || a === b) return false;
    if (b.length < 3) return false;
    if (Math.abs(a.length - b.length) > 1) return false;

    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) dp[i][0] = i;
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;

    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
      }
    }
    return dp[a.length][b.length] === 1;
  }

  /**
   * Parse bulk text (comma or newline separated) into clean unique words
   */
  function parseWordInput(text) {
    return String(text || '')
      .split(/[\n,]+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0 && w.length <= 24);
  }

  return {
    WORD_PRESETS,
    getChosung,
    getMaskedWord,
    getCharCount,
    getChosungHint,
    getLetterHint,
    normalizeAnswer,
    isCorrectGuess,
    isCloseGuess,
    parseWordInput
  };
})();
