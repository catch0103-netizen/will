/* ==========================================================================
   Teacher Host Controller
   Manages room lifecycle, word queue, drawer selection, timers, hints,
   answer verification, scoring, projector privacy mode, and awards podium.
   ========================================================================== */

window.TeacherGame = (() => {
  const STORAGE_WORDS_KEY = 'will_draw_word_list_v1';

  class Controller {
    constructor(uiHelpers) {
      this.ui = uiHelpers;
      this.net = null;
      this.board = null;
      this.roomCode = '';
      this.isAutoCode = true;
      this.collisionRetries = 0;

      // Players: Map<clientId, { id, name, avatar, score, drawCount, connected }>
      this.players = new Map();

      // Word queue: [{ id, word, used }]
      this.words = [];
      this.selectedWordId = null;

      // Round state
      this.roundNumber = 0;
      this.round = {
        active: false,
        word: '',
        drawerId: null,
        drawerName: '',
        drawerAvatar: '',
        duration: 60,
        remaining: 0,
        scoreMode: 'multi',
        autoHint: true,
        hintLevel: 0, // 0: charCount/masked, 1: chosung, 2: first letter
        hintText: '',
        solvedIds: new Set(),
        winners: [],
        drawerBonus: 0,
        timerInterval: null
      };

      this.chatHistory = [];
      this.privacyMode = false;
      this.autoNextTimer = null;
      this.autoNextRemaining = 0;
      this.autoPodiumTimer = null;
      this._bound = false;
    }

    initDOM() {
      if (this._bound) return;
      this._bound = true;

      this.el = {
        roomCode: document.getElementById('teacher-room-code'),
        overlayRoomCode: document.getElementById('overlay-room-code'),
        connStatus: document.getElementById('teacher-conn-status'),
        btnCopyCode: document.getElementById('btn-copy-code'),
        btnShowQr: document.getElementById('btn-show-qr'),
        btnPrivacy: document.getElementById('btn-projector-privacy'),
        privacyStatusText: document.getElementById('privacy-status-text'),
        btnSound: document.getElementById('btn-teacher-sound'),
        btnPodium: document.getElementById('btn-teacher-podium'),
        btnExit: document.getElementById('btn-teacher-exit'),

        roundBadge: document.getElementById('teacher-round-badge'),
        inputInstantWord: document.getElementById('input-instant-word'),
        btnPickNextWord: document.getElementById('btn-pick-next-word'),
        selectDrawer: document.getElementById('select-drawer'),
        selectRoundTime: document.getElementById('select-round-time'),
        selectScoreMode: document.getElementById('select-score-mode'),
        chkAutoHint: document.getElementById('chk-auto-hint'),
        chkAutoNext: document.getElementById('chk-auto-next'),
        btnStartRound: document.getElementById('btn-start-round'),
        activeRoundControls: document.getElementById('active-round-controls'),
        btnSendChosung: document.getElementById('btn-send-chosung'),
        btnSendLetter: document.getElementById('btn-send-letter'),
        btnEndRound: document.getElementById('btn-end-round'),

        wordCount: document.getElementById('word-count'),
        wordRemainingCount: document.getElementById('word-remaining-count'),
        btnShuffleWords: document.getElementById('btn-shuffle-words'),
        btnResetUsedWords: document.getElementById('btn-reset-used-words'),
        btnClearWords: document.getElementById('btn-clear-words'),
        presetChips: document.getElementById('preset-chips'),
        textareaBulkWords: document.getElementById('textarea-bulk-words'),
        btnAddWords: document.getElementById('btn-add-words'),
        wordList: document.getElementById('teacher-word-list'),

        drawerBanner: document.getElementById('teacher-drawer-banner'),
        currentWordText: document.getElementById('teacher-current-word-text'),
        hintDisplay: document.getElementById('teacher-hint-display'),
        hintText: document.getElementById('teacher-hint-text'),
        solvedCounter: document.getElementById('teacher-solved-counter'),
        solvedCount: document.getElementById('teacher-solved-count'),
        timerPill: document.getElementById('teacher-timer-pill'),
        timer: document.getElementById('teacher-timer'),
        btnSaveCanvas: document.getElementById('btn-save-canvas'),

        canvas: document.getElementById('teacher-canvas'),
        drawToolbar: document.getElementById('teacher-draw-toolbar'),
        stageOverlay: document.getElementById('teacher-stage-overlay'),
        overlayEmoji: document.getElementById('teacher-overlay-emoji'),
        overlayTitle: document.getElementById('teacher-overlay-title'),
        overlayDesc: document.getElementById('teacher-overlay-desc'),
        overlayExtra: document.getElementById('teacher-overlay-extra'),

        playerCount: document.getElementById('teacher-player-count'),
        playerList: document.getElementById('teacher-player-list'),
        btnResetScores: document.getElementById('btn-reset-scores'),

        chatMessages: document.getElementById('teacher-chat-messages'),
        btnClearChat: document.getElementById('btn-clear-chat'),
        formChat: document.getElementById('form-teacher-chat'),
        inputChat: document.getElementById('input-teacher-chat')
      };

      this.board = new window.DrawingBoard.Board(this.el.canvas, this.el.drawToolbar, {
        onEmit: (evt) => {
          if (this.round.active && this.round.drawerId === '__teacher__' && this.net) {
            this.net.broadcast({ type: 'DRAW_EVENT', event: evt });
          }
        }
      });

      this._bindEvents();
      this._loadSavedWords();
    }

    _bindEvents() {
      this.el.btnCopyCode.addEventListener('click', () => {
        this.ui.copyText(this.roomCode, `방 코드 ${this.roomCode} 이(가) 복사되었어요!`);
      });

      this.el.btnShowQr.addEventListener('click', () => {
        this.ui.showQrModal(this.roomCode);
      });

      this.el.btnPrivacy.addEventListener('click', () => {
        this.privacyMode = !this.privacyMode;
        document.body.classList.toggle('privacy-mode', this.privacyMode);
        this.el.btnPrivacy.classList.toggle('active-toggle', this.privacyMode);
        this.el.privacyStatusText.textContent = this.privacyMode ? '켜짐' : '꺼짐';
        this.ui.toast(
          this.privacyMode ? '제시어 가리기 모드 켜짐 (TV·프로젝터 안전)' : '제시어 가리기 모드 꺼짐',
          'info'
        );
      });

      this.el.btnSound.addEventListener('click', () => {
        const muted = window.SoundFX.toggleMute();
        this.el.btnSound.textContent = muted ? '🔇 음소거' : '🔊 효과음';
      });

      this.el.btnPodium.addEventListener('click', () => {
        this._clearAutoNext();
        const ranked = this._getSortedPlayers();
        if (ranked.length === 0) {
          this.ui.toast('참여 중인 학생이 아직 없어요.', 'warning');
          return;
        }
        window.SoundFX.fanfare();
        this.ui.fireConfetti();
        this.ui.showPodiumModal(ranked);
        if (this.net) {
          this.net.broadcast({ type: 'PODIUM', players: ranked });
        }
      });

      this.el.btnExit.addEventListener('click', () => {
        if (this.players.size > 0 && !confirm('수업 방을 닫고 첫 화면으로 나갈까요? 연결된 학생들의 접속이 종료됩니다.')) {
          return;
        }
        this.stop();
        this.ui.showView('landing');
      });

      // Word queue actions
      this.el.presetChips.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-preset]');
        if (!btn) return;
        const key = btn.dataset.preset;
        const presetWords = window.KoreanUtils.WORD_PRESETS[key] || [];
        const added = this.addWords(presetWords);
        this.ui.toast(`제시어 ${added}개가 추가되었어요!`, 'success');
      });

      this.el.btnAddWords.addEventListener('click', () => {
        const parsed = window.KoreanUtils.parseWordInput(this.el.textareaBulkWords.value);
        if (parsed.length === 0) {
          this.ui.toast('추가할 제시어를 입력해주세요.', 'warning');
          return;
        }
        const added = this.addWords(parsed);
        this.el.textareaBulkWords.value = '';
        this.ui.toast(added > 0 ? `제시어 ${added}개를 목록에 추가했어요!` : '이미 모두 목록에 있는 단어예요.', 'success');
      });

      this.el.btnPickNextWord.addEventListener('click', () => {
        const next = this._getNextUnusedWord();
        if (!next) {
          this.ui.toast('남은 제시어가 없어요. 직접 입력하거나 제시어를 추가해주세요.', 'warning');
          return;
        }
        this.selectedWordId = next.id;
        this.el.inputInstantWord.value = next.word;
        this._renderWordList();
      });

      this.el.btnShuffleWords.addEventListener('click', () => {
        for (let i = this.words.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [this.words[i], this.words[j]] = [this.words[j], this.words[i]];
        }
        this._saveWords();
        this._renderWordList();
        this.ui.toast('제시어 순서를 섞었어요.', 'info');
      });

      this.el.btnResetUsedWords.addEventListener('click', () => {
        this.words.forEach((w) => { w.used = false; });
        this._saveWords();
        this._renderWordList();
        this.ui.toast('출제 기록을 초기화했어요.', 'info');
      });

      this.el.btnClearWords.addEventListener('click', () => {
        if (this.words.length === 0) return;
        if (!confirm('제시어 목록을 모두 비울까요?')) return;
        this.words = [];
        this.selectedWordId = null;
        this._saveWords();
        this._renderWordList();
      });

      // Round Controls
      this.el.btnStartRound.addEventListener('click', () => this.startRound());
      this.el.btnEndRound.addEventListener('click', () => this.endRound('선생님이 라운드를 종료했어요.'));
      this.el.btnSendChosung.addEventListener('click', () => this.revealHint(1, true));
      this.el.btnSendLetter.addEventListener('click', () => this.revealHint(2, true));

      this.el.inputInstantWord.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !this.round.active) {
          e.preventDefault();
          this.startRound();
        }
      });

      this.el.btnSaveCanvas.addEventListener('click', () => {
        const link = document.createElement('a');
        const label = this.round.word ? `_${this.round.word}` : '';
        link.download = `그림맞추기${label}_${Date.now()}.png`;
        link.href = this.board.toDataURL();
        link.click();
        this.ui.toast('그림을 PNG 이미지로 저장했어요!', 'success');
      });

      this.el.btnResetScores.addEventListener('click', () => {
        if (this.players.size === 0) return;
        if (!confirm('모든 학생의 점수를 0점으로 초기화할까요?')) return;
        this.players.forEach((p) => { p.score = 0; p.drawCount = 0; });
        this._renderPlayers();
        this._broadcastPlayers();
        this.ui.toast('모든 학생의 점수를 초기화했어요.', 'info');
      });

      this.el.btnClearChat.addEventListener('click', () => {
        this.chatHistory = [];
        this.el.chatMessages.innerHTML = '';
        if (this.net) this.net.broadcast({ type: 'CHAT_CLEAR' });
      });

      this.el.formChat.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = this.el.inputChat.value.trim();
        if (!text) return;
        this.el.inputChat.value = '';
        this._emitChat({
          senderId: '__teacher__',
          senderName: '👩‍🏫 선생님',
          senderAvatar: '',
          text,
          role: 'teacher'
        });
      });
    }

    start(customCode = '') {
      this.initDOM();
      this.stop();

      const cleaned = window.RoomNetwork.normalizeRoomCode(customCode);
      this.isAutoCode = !cleaned;
      this.roomCode = cleaned || window.RoomNetwork.generateRoomCode();
      this.collisionRetries = 0;

      this.players.clear();
      this.roundNumber = 0;
      this.chatHistory = [];
      this.el.chatMessages.innerHTML = '';
      this.board.reset(false);
      this.board.setInteractive(false);

      this._openHostNetwork();
      this._renderRoomHeader();
      this._renderWordList();
      this._renderPlayers();
      this._showIdleOverlay();
      this.ui.showView('teacher');
    }

    _openHostNetwork() {
      if (this.net) {
        this.net.destroy();
      }
      this.net = new window.RoomNetwork.HostNetwork(this.roomCode, {
        onStatus: (state, text) => {
          this.el.connStatus.className = 'conn-badge conn-' + state;
          this.el.connStatus.textContent = text;
        },
        onCodeCollision: () => {
          if (this.isAutoCode && this.collisionRetries < 5) {
            this.collisionRetries++;
            this.roomCode = window.RoomNetwork.generateRoomCode();
            this._renderRoomHeader();
            this._openHostNetwork();
          } else {
            this.ui.toast('이미 사용 중인 방 코드예요. 다른 코드로 다시 만들어주세요.', 'error');
          }
        },
        onClientConnect: () => {
          // Wait for JOIN payload containing student name & avatar
        },
        onClientDisconnect: (clientId) => {
          const p = this.players.get(clientId);
          if (!p) return;
          this.players.delete(clientId);
          this._emitSystemChat(`${p.avatar} ${p.name}님이 퇴장했습니다.`);
          this._renderPlayers();
          this._broadcastPlayers();

          // If active drawer disconnected, end the round cleanly
          if (this.round.active && this.round.drawerId === clientId) {
            this.endRound(`출제자(${p.name})의 연결이 끊겨 라운드가 종료되었어요.`, { allowAutoNext: false });
          } else if (this.round.active) {
            this._updateSolvedCounter();
            this._checkAllGuessersSolved();
          }
        },
        onMessage: (clientId, msg) => this._handleStudentMessage(clientId, msg)
      });
    }

    stop() {
      this._clearTimer();
      this._clearAutoNext();
      this.round.active = false;
      if (this.net) {
        this.net.destroy();
        this.net = null;
      }
      if (this.board) {
        this.board.setInteractive(false);
      }
      this.privacyMode = false;
      document.body.classList.remove('privacy-mode');
    }

    _renderRoomHeader() {
      this.el.roomCode.textContent = this.roomCode;
      this.el.overlayRoomCode.textContent = this.roomCode;
    }

    /* ---------------- Word Management ---------------- */
    _loadSavedWords() {
      try {
        const raw = localStorage.getItem(STORAGE_WORDS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            this.words = parsed.filter((item) => item && typeof item.word === 'string');
          }
        }
      } catch {}

      // Seed friendly starter examples if completely empty
      if (this.words.length === 0) {
        this.addWords(['사과', '코끼리', '아이스크림', '우산', '로봇', '피자'], false);
      }
      this._renderWordList();
    }

    _saveWords() {
      try {
        localStorage.setItem(STORAGE_WORDS_KEY, JSON.stringify(this.words));
      } catch {}
    }

    addWords(list, save = true) {
      const existing = new Set(this.words.map((w) => window.KoreanUtils.normalizeAnswer(w.word)));
      let count = 0;
      for (const word of list) {
        const clean = String(word).trim();
        const norm = window.KoreanUtils.normalizeAnswer(clean);
        if (!clean || existing.has(norm)) continue;
        existing.add(norm);
        this.words.push({
          id: 'w_' + Math.random().toString(36).slice(2, 9),
          word: clean,
          used: false
        });
        count++;
      }
      if (save) this._saveWords();
      this._renderWordList();
      return count;
    }

    _getNextUnusedWord() {
      return this.words.find((w) => !w.used) || null;
    }

    _getRemainingWordCount() {
      return this.words.filter((w) => !w.used).length;
    }

    _renderWordList() {
      this.el.wordCount.textContent = String(this.words.length);
      if (this.el.wordRemainingCount) {
        this.el.wordRemainingCount.textContent = String(this._getRemainingWordCount());
      }
      const ul = this.el.wordList;
      ul.innerHTML = '';

      if (this.words.length === 0) {
        ul.innerHTML = '<li class="empty-hint">등록된 제시어가 없어요. 위 버튼으로 예시를 넣거나 직접 입력해보세요!</li>';
        return;
      }

      this.words.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'word-item' +
          (item.used ? ' used' : '') +
          (item.id === this.selectedWordId ? ' selected' : '');

        const span = document.createElement('span');
        span.className = 'word-text';
        span.textContent = item.word;

        const right = document.createElement('div');
        right.className = 'word-item-right';

        if (item.used) {
          const tag = document.createElement('span');
          tag.className = 'word-used-tag';
          tag.textContent = '출제됨';
          right.appendChild(tag);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'word-del-btn';
        delBtn.textContent = '✕';
        delBtn.title = '삭제';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.words = this.words.filter((w) => w.id !== item.id);
          if (this.selectedWordId === item.id) this.selectedWordId = null;
          this._saveWords();
          this._renderWordList();
        });
        right.appendChild(delBtn);

        li.appendChild(span);
        li.appendChild(right);

        li.addEventListener('click', () => {
          this.selectedWordId = item.id;
          this.el.inputInstantWord.value = item.word;
          this._renderWordList();
        });

        ul.appendChild(li);
      });
    }

    /* ---------------- Student Messages ---------------- */
    _handleStudentMessage(clientId, msg) {
      if (!msg || !msg.type) return;

      if (msg.type === 'JOIN') {
        const name = String(msg.name || '학생').trim().slice(0, 12) || '학생';
        const avatar = String(msg.avatar || '🐶').slice(0, 4);

        this.players.set(clientId, {
          id: clientId,
          name,
          avatar,
          score: 0,
          drawCount: 0
        });

        window.SoundFX.join();
        this._renderPlayers();
        this._broadcastPlayers();
        this._emitSystemChat(`${avatar} ${name}님이 입장했어요! 환영합니다 🎉`);

        // Send WELCOME state snapshot (NEVER include secret word for non-drawer)
        const isDrawer = this.round.active && this.round.drawerId === clientId;
        this.net.sendTo(clientId, {
          type: 'WELCOME',
          roomCode: this.roomCode,
          playerId: clientId,
          players: this._getSortedPlayers(),
          chatHistory: this.chatHistory.slice(-40),
          canvasOps: this.round.active ? this.board.getOps() : [],
          roundState: this.round.active
            ? {
                active: true,
                roundNumber: this.roundNumber,
                drawerId: this.round.drawerId,
                drawerName: this.round.drawerName,
                drawerAvatar: this.round.drawerAvatar,
                duration: this.round.duration,
                remaining: this.round.remaining,
                charCount: window.KoreanUtils.getCharCount(this.round.word),
                hintText: this.round.hintText,
                hintLevel: this.round.hintLevel,
                word: isDrawer ? this.round.word : null,
                alreadySolved: this.round.solvedIds.has(clientId)
              }
            : { active: false }
        });

        if (this.round.active) {
          this._updateSolvedCounter();
        }
        return;
      }

      if (msg.type === 'DRAW_EVENT') {
        if (!this.round.active || this.round.drawerId !== clientId) return;
        this.board.applyRemoteEvent(msg.event);
        // Relay drawing event to all other students
        this.net.broadcast({ type: 'DRAW_EVENT', event: msg.event }, clientId);
        return;
      }

      if (msg.type === 'CHAT') {
        const player = this.players.get(clientId);
        if (!player) return;
        const text = String(msg.text || '').trim().slice(0, 60);
        if (!text) return;

        // During active round: evaluate guesses!
        if (this.round.active) {
          const isDrawer = clientId === this.round.drawerId;
          const alreadySolved = this.round.solvedIds.has(clientId);

          if (isDrawer) {
            // Prevent drawer from spoiling the answer in chat
            const normText = window.KoreanUtils.normalizeAnswer(text);
            const normWord = window.KoreanUtils.normalizeAnswer(this.round.word);
            if (normWord && normText.includes(normWord)) {
              this.net.sendTo(clientId, {
                type: 'SYSTEM_NOTICE',
                text: '출제자는 제시어를 채팅에 입력할 수 없어요! 그림으로 표현해주세요 🎨'
              });
              return;
            }
          } else if (alreadySolved) {
            const normText = window.KoreanUtils.normalizeAnswer(text);
            const normWord = window.KoreanUtils.normalizeAnswer(this.round.word);
            if (normWord && normText.includes(normWord)) {
              this.net.sendTo(clientId, {
                type: 'SYSTEM_NOTICE',
                text: '이미 정답을 맞혔어요! 다른 친구들을 위해 정답은 비밀로 지켜주세요 🤫'
              });
              return;
            }
          } else {
            // Active guesser! Check correctness
            if (window.KoreanUtils.isCorrectGuess(text, this.round.word)) {
              this._handleCorrectGuess(player);
              return;
            }
            if (window.KoreanUtils.isCloseGuess(text, this.round.word)) {
              // Send private "so close!" nudge without spoiling other classmates
              this.net.sendTo(clientId, {
                type: 'CLOSE_GUESS',
                text
              });
              return;
            }
          }
        }

        // Regular chat message
        this._emitChat({
          senderId: clientId,
          senderName: `${player.avatar} ${player.name}`,
          senderAvatar: player.avatar,
          text,
          role: 'student'
        });
      }
    }

    /* ---------------- Round Lifecycle ---------------- */
    startRound() {
      if (this.round.active) return;
      this._clearAutoNext();

      // Determine word: instant input first, else next unused from queue
      let word = this.el.inputInstantWord.value.trim();
      let matchedQueueItem = null;

      if (!word) {
        matchedQueueItem = this._getNextUnusedWord();
        if (matchedQueueItem) {
          word = matchedQueueItem.word;
          this.el.inputInstantWord.value = word;
          this.selectedWordId = matchedQueueItem.id;
        }
      } else {
        matchedQueueItem = this.words.find(
          (w) => window.KoreanUtils.normalizeAnswer(w.word) === window.KoreanUtils.normalizeAnswer(word)
        );
      }

      if (!word) {
        this.ui.toast('제시어를 입력하거나 목록에 추가해주세요!', 'warning');
        this.el.inputInstantWord.focus();
        return;
      }

      // Pick drawer
      const drawerChoice = this.el.selectDrawer.value;
      let drawerId = null;
      let drawerName = '';
      let drawerAvatar = '🎨';

      if (drawerChoice === '__teacher__') {
        drawerId = '__teacher__';
        drawerName = '선생님';
        drawerAvatar = '👩‍🏫';
      } else if (drawerChoice === 'random') {
        const list = Array.from(this.players.values());
        if (list.length === 0) {
          this.ui.toast('입장한 학생이 없어요! 학생이 입장하거나 "선생님이 직접 그리기"를 선택해주세요.', 'warning');
          return;
        }
        // Fair rotation: pick randomly among students with minimum drawCount
        const minDraws = Math.min(...list.map((p) => p.drawCount));
        const pool = list.filter((p) => p.drawCount === minDraws);
        const picked = pool[Math.floor(Math.random() * pool.length)];
        drawerId = picked.id;
        drawerName = picked.name;
        drawerAvatar = picked.avatar;
        picked.drawCount++;
      } else {
        const picked = this.players.get(drawerChoice);
        if (!picked) {
          this.ui.toast('선택한 학생이 현재 접속 중이 아니에요. 다시 선택해주세요.', 'warning');
          return;
        }
        drawerId = picked.id;
        drawerName = picked.name;
        drawerAvatar = picked.avatar;
        picked.drawCount++;
      }

      // Mark word as used if it's in the queue
      if (matchedQueueItem) {
        matchedQueueItem.used = true;
        this._saveWords();
        this._renderWordList();
      }

      // Setup round state
      this.roundNumber++;
      const duration = parseInt(this.el.selectRoundTime.value, 10) || 60;
      const scoreMode = this.el.selectScoreMode.value || 'multi';
      const autoHint = this.el.chkAutoHint.checked;
      const charCount = window.KoreanUtils.getCharCount(word);
      const initialHint = `${window.KoreanUtils.getMaskedWord(word)} (${charCount}글자)`;

      this.round = {
        active: true,
        word,
        drawerId,
        drawerName,
        drawerAvatar,
        duration,
        remaining: duration,
        scoreMode,
        autoHint,
        hintLevel: 0,
        hintText: initialHint,
        solvedIds: new Set(),
        winners: [],
        drawerBonus: 0,
        timerInterval: null
      };

      // Reset canvas
      this.board.reset(false);
      this.board.setInteractive(drawerId === '__teacher__');

      // Update Teacher UI
      this.el.stageOverlay.classList.add('hidden');
      this.el.roundBadge.textContent = `라운드 ${this.roundNumber} 진행 중`;
      this.el.roundBadge.className = 'badge badge-green';
      this.el.btnStartRound.classList.add('hidden');
      this.el.activeRoundControls.classList.remove('hidden');
      this.el.btnSendChosung.disabled = false;
      this.el.btnSendLetter.disabled = false;

      this.el.drawerBanner.textContent = `🎨 출제자: ${drawerAvatar} ${drawerName}`;
      this.el.currentWordText.textContent = word;
      this.el.currentWordText.classList.add('is-secret');
      this.el.hintDisplay.classList.remove('hidden');
      this.el.hintText.textContent = initialHint;
      this.el.solvedCounter.classList.remove('hidden');
      this._updateSolvedCounter();
      this._updateTimerDisplay(duration);
      this._renderPlayers();

      window.SoundFX.roundStart();
      this._emitSystemChat(`🎬 라운드 ${this.roundNumber} 시작! ${drawerAvatar} ${drawerName}님이 그림을 그립니다! (${charCount}글자)`);

      // Send ROUND_START individually so ONLY the drawer receives the secret word!
      const basePayload = {
        type: 'ROUND_START',
        roundNumber: this.roundNumber,
        drawerId,
        drawerName,
        drawerAvatar,
        duration,
        remaining: duration,
        charCount,
        hintText: initialHint,
        scoreMode
      };

      for (const clientId of this.players.keys()) {
        this.net.sendTo(clientId, {
          ...basePayload,
          word: clientId === drawerId ? word : null
        });
      }
      this._broadcastPlayers();

      // Clear instant input after starting so next round can auto-pick or accept a new instant word cleanly
      this.el.inputInstantWord.value = '';

      // Start 1-second timer
      this._clearTimer();
      this.round.timerInterval = setInterval(() => this._tick(), 1000);
    }

    _tick() {
      if (!this.round.active) return;
      this.round.remaining--;

      this._updateTimerDisplay(this.round.remaining);
      this.net.broadcast({ type: 'TIMER_TICK', remaining: this.round.remaining });

      if (this.round.remaining <= 10 && this.round.remaining > 0) {
        window.SoundFX.tick();
      }

      // Automatic progressive hints
      if (this.round.autoHint) {
        const halfPoint = Math.floor(this.round.duration * 0.55);
        const quarterPoint = Math.floor(this.round.duration * 0.25);
        if (this.round.remaining === halfPoint && this.round.hintLevel < 1) {
          this.revealHint(1, false);
        } else if (this.round.remaining === quarterPoint && this.round.hintLevel < 2 && window.KoreanUtils.getCharCount(this.round.word) >= 2) {
          this.revealHint(2, false);
        }
      }

      if (this.round.remaining <= 0) {
        this.endRound('⏰ 제한 시간이 끝났어요!');
      }
    }

    revealHint(level, isManual = false) {
      if (!this.round.active) return;
      if (level <= this.round.hintLevel) {
        if (isManual) this.ui.toast('이미 공개된 힌트 단계예요.', 'info');
        return;
      }

      this.round.hintLevel = level;
      const charCount = window.KoreanUtils.getCharCount(this.round.word);
      let label = '';

      if (level === 1) {
        this.round.hintText = `${window.KoreanUtils.getChosungHint(this.round.word)} (${charCount}글자)`;
        label = '초성 힌트';
        this.el.btnSendChosung.disabled = true;
      } else {
        this.round.hintText = `${window.KoreanUtils.getLetterHint(this.round.word, 1)} (${charCount}글자)`;
        label = '첫 글자 힌트';
        this.el.btnSendChosung.disabled = true;
        this.el.btnSendLetter.disabled = true;
      }

      this.el.hintText.textContent = this.round.hintText;
      window.SoundFX.hint();

      this.net.broadcast({
        type: 'HINT_UPDATE',
        hintLevel: level,
        hintText: this.round.hintText,
        label
      });
      this._emitSystemChat(`💡 ${label} 공개: ${this.round.hintText}`);
    }

    _handleCorrectGuess(player) {
      this.round.solvedIds.add(player.id);
      const order = this.round.solvedIds.size; // 1st, 2nd, 3rd...

      // Score formula: speed bonus + placement bonus
      const timeRatio = Math.max(0, this.round.remaining / Math.max(1, this.round.duration));
      const placementBonus = order === 1 ? 30 : order === 2 ? 15 : order === 3 ? 5 : 0;
      const points = 50 + Math.round(timeRatio * 50) + placementBonus;
      player.score += points;

      // Drawer gets bonus points too (if a student is drawing)
      const drawerPlayer = this.players.get(this.round.drawerId);
      if (drawerPlayer) {
        const gain = order === 1 ? 25 : 10;
        if (this.round.drawerBonus < 80) {
          drawerPlayer.score += gain;
          this.round.drawerBonus += gain;
        }
      }

      this.round.winners.push({
        id: player.id,
        name: player.name,
        avatar: player.avatar,
        points,
        order
      });

      const totalGuessers = this._getTotalGuessers();

      window.SoundFX.correct();
      this.ui.fireConfetti(35);
      this._renderPlayers();
      this._updateSolvedCounter();
      this._broadcastPlayers();

      // Private notification to the solver
      this.net.sendTo(player.id, {
        type: 'YOU_SOLVED',
        word: this.round.word,
        points,
        order
      });

      // Public celebration (without spoiling the typed word!)
      const medal = order === 1 ? '🥇' : order === 2 ? '🥈' : order === 3 ? '🥉' : '🎉';
      this._emitChat({
        senderId: 'system',
        senderName: '',
        text: `${medal} ${player.avatar} ${player.name}님이 정답을 맞혔습니다! (+${points}점)`,
        role: 'correct'
      });

      this.net.broadcast({
        type: 'CORRECT_GUESS',
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        points,
        order,
        solvedCount: this.round.solvedIds.size,
        totalGuessers
      });

      if (this.round.scoreMode === 'first') {
        setTimeout(() => {
          if (this.round.active) {
            this.endRound(`🎉 ${player.avatar} ${player.name}님이 가장 먼저 정답을 맞혔어요!`);
          }
        }, 700);
      } else {
        this._checkAllGuessersSolved();
      }
    }

    _getTotalGuessers() {
      let count = 0;
      for (const id of this.players.keys()) {
        if (id !== this.round.drawerId) count++;
      }
      return count;
    }

    _checkAllGuessersSolved() {
      const totalGuessers = this._getTotalGuessers();
      if (totalGuessers > 0 && this.round.solvedIds.size >= totalGuessers) {
        setTimeout(() => {
          if (this.round.active) {
            this.endRound('🎊 참여 학생 모두가 정답을 맞혔어요!');
          }
        }, 800);
      }
    }

    endRound(reason = '라운드가 종료되었습니다.', { allowAutoNext = true } = {}) {
      if (!this.round.active) return;
      this._clearTimer();
      this._clearAutoNext();

      const revealedWord = this.round.word;
      const drawerName = this.round.drawerName;
      const drawerAvatar = this.round.drawerAvatar;
      const drawerBonus = this.round.drawerBonus;
      const winners = this.round.winners.slice();

      this.round.active = false;
      this.board.setInteractive(false);

      // Update Teacher UI
      this.el.roundBadge.textContent = `라운드 ${this.roundNumber} 완료`;
      this.el.roundBadge.className = 'badge badge-indigo';
      this.el.btnStartRound.classList.remove('hidden');
      this.el.activeRoundControls.classList.add('hidden');
      this.el.timerPill.classList.remove('urgent');
      this.el.currentWordText.classList.remove('is-secret');
      this.el.currentWordText.textContent = revealedWord;

      window.SoundFX.roundEnd();
      if (winners.length > 0) {
        this.ui.fireConfetti(60);
      }

      const ranked = this._getSortedPlayers();
      this._renderPlayers();

      // Determine auto-next status
      const autoNextEnabled = allowAutoNext && this.el.chkAutoNext && this.el.chkAutoNext.checked;
      const remainingWords = this._getRemainingWordCount();
      const canAutoAdvance = autoNextEnabled && remainingWords > 0 && (this.players.size > 0 || this.el.selectDrawer.value === '__teacher__');
      const allWordsExhausted = autoNextEnabled && remainingWords === 0 && this.words.length > 0;
      const AUTO_NEXT_SECONDS = 4;

      // Show round summary overlay on canvas
      this.el.overlayEmoji.textContent = allWordsExhausted ? '🏆' : (winners.length > 0 ? '🎉' : '⏰');
      this.el.overlayTitle.textContent = reason;
      this.el.overlayDesc.textContent =
        drawerBonus > 0
          ? `출제자 ${drawerAvatar} ${drawerName}님도 멋진 그림으로 +${drawerBonus}점을 얻었어요!`
          : allWordsExhausted
            ? '준비된 제시어를 모두 마쳤어요! 수고했습니다!'
            : '다음 제시어로 게임을 이어가보세요.';

      const winnersHtml = winners.length > 0
        ? `<div class="result-winners-list">${winners
            .map((w) => `<span class="winner-tag">${w.order}등 ${w.avatar} ${this.ui.escapeHtml(w.name)} (+${w.points})</span>`)
            .join('')}</div>`
        : '<p style="color:#64748b;font-size:0.88rem;margin:0;">이번 라운드에는 정답자가 없었어요 😅</p>';

      let autoBoxHtml = '';
      if (canAutoAdvance) {
        autoBoxHtml = `
          <div id="teacher-auto-next-box" class="auto-next-box">
            <div class="auto-next-text" id="teacher-auto-next-text">⏳ ${AUTO_NEXT_SECONDS}초 뒤 다음 제시어가 자동으로 시작돼요! (남은 제시어 ${remainingWords}개)</div>
            <div class="auto-next-actions">
              <button type="button" id="btn-auto-next-now" class="btn btn-primary btn-xs">⏭️ 지금 바로 시작</button>
              <button type="button" id="btn-auto-next-cancel" class="btn btn-outline btn-xs">⏸️ 자동 진행 멈춤</button>
            </div>
          </div>
        `;
      } else if (allWordsExhausted) {
        autoBoxHtml = `
          <div class="auto-next-box done-box">
            <div class="auto-next-text">🏁 등록된 제시어를 모두 소진했어요! ${ranked.length > 0 ? '잠시 후 시상식이 열립니다!' : ''}</div>
          </div>
        `;
      }

      this.el.overlayExtra.innerHTML = `
        <div class="result-answer-reveal">
          <div class="label">이번 라운드 정답</div>
          <div class="word">${this.ui.escapeHtml(revealedWord)}</div>
        </div>
        ${winnersHtml}
        ${autoBoxHtml}
      `;
      this.el.stageOverlay.classList.remove('hidden');

      this._emitSystemChat(`📢 라운드 ${this.roundNumber} 종료! 정답은 [ ${revealedWord} ] 이었습니다!`);

      this.net.broadcast({
        type: 'ROUND_END',
        word: revealedWord,
        reason,
        drawerName,
        drawerAvatar,
        drawerBonus,
        winners,
        players: ranked,
        autoNextSeconds: canAutoAdvance ? AUTO_NEXT_SECONDS : 0,
        remainingWords,
        allWordsDone: allWordsExhausted
      });

      if (canAutoAdvance) {
        this._startAutoNextCountdown(AUTO_NEXT_SECONDS, remainingWords);
      } else if (allWordsExhausted) {
        this._emitSystemChat('🏁 준비된 제시어를 모두 완료했어요!');
        if (ranked.length > 0) {
          this.autoPodiumTimer = setTimeout(() => {
            this.autoPodiumTimer = null;
            if (this.round.active || !this.net) return;
            const latestRanked = this._getSortedPlayers();
            if (latestRanked.length === 0) return;
            window.SoundFX.fanfare();
            this.ui.fireConfetti(100);
            this.ui.showPodiumModal(latestRanked);
            this.net.broadcast({ type: 'PODIUM', players: latestRanked });
          }, 3200);
        }
      }
    }

    _startAutoNextCountdown(seconds, remainingWords) {
      this._clearAutoNext();
      this.autoNextRemaining = seconds;

      const btnNow = document.getElementById('btn-auto-next-now');
      const btnCancel = document.getElementById('btn-auto-next-cancel');

      if (btnNow) {
        btnNow.addEventListener('click', () => {
          this._clearAutoNext();
          this.startRound();
        });
      }

      if (btnCancel) {
        btnCancel.addEventListener('click', () => {
          this._clearAutoNext();
          const box = document.getElementById('teacher-auto-next-box');
          if (box) {
            box.innerHTML = '<div class="auto-next-text">⏸️ 자동 진행을 멈췄어요. 준비되면 왼쪽에서 [라운드 시작!]을 눌러주세요.</div>';
          }
          if (this.net) {
            this.net.broadcast({ type: 'AUTO_NEXT_CANCELLED' });
          }
        });
      }

      this.autoNextTimer = setInterval(() => {
        this.autoNextRemaining--;
        const textEl = document.getElementById('teacher-auto-next-text');
        if (this.autoNextRemaining > 0) {
          if (textEl) {
            textEl.textContent = `⏳ ${this.autoNextRemaining}초 뒤 다음 제시어가 자동으로 시작돼요! (남은 제시어 ${remainingWords}개)`;
          }
          return;
        }
        this._clearAutoNext();
        if (!this.round.active && this._getNextUnusedWord()) {
          this.startRound();
        }
      }, 1000);
    }

    _clearAutoNext() {
      if (this.autoNextTimer) {
        clearInterval(this.autoNextTimer);
        this.autoNextTimer = null;
      }
      if (this.autoPodiumTimer) {
        clearTimeout(this.autoPodiumTimer);
        this.autoPodiumTimer = null;
      }
      this.autoNextRemaining = 0;
    }

    /* ---------------- Helpers & UI Rendering ---------------- */
    _clearTimer() {
      if (this.round.timerInterval) {
        clearInterval(this.round.timerInterval);
        this.round.timerInterval = null;
      }
    }

    _updateTimerDisplay(sec) {
      const safe = Math.max(0, sec);
      this.el.timer.textContent = String(safe).padStart(2, '0');
      this.el.timerPill.classList.toggle('urgent', this.round.active && safe <= 10 && safe > 0);
    }

    _updateSolvedCounter() {
      const total = this._getTotalGuessers();
      this.el.solvedCount.textContent = `${this.round.solvedIds.size}/${total}`;
    }

    _showIdleOverlay() {
      this.el.overlayEmoji.textContent = '🎨';
      this.el.overlayTitle.textContent = '학생들을 기다리고 있어요!';
      this.el.overlayDesc.innerHTML = `학생들에게 방 코드 <strong class="inline-code">${this.roomCode}</strong> 를 알려주세요.`;
      this.el.overlayExtra.innerHTML = '';
      this.el.stageOverlay.classList.remove('hidden');
      this.el.drawerBanner.textContent = '🎨 라운드 대기 중';
      this.el.currentWordText.textContent = '-';
      this.el.hintDisplay.classList.add('hidden');
      this.el.solvedCounter.classList.add('hidden');
      this._updateTimerDisplay(0);
    }

    _getSortedPlayers() {
      return Array.from(this.players.values())
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          score: p.score,
          drawCount: p.drawCount,
          isDrawer: this.round.active && this.round.drawerId === p.id,
          isSolved: this.round.active && this.round.solvedIds.has(p.id)
        }))
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ko'));
    }

    _broadcastPlayers() {
      if (!this.net) return;
      this.net.broadcast({
        type: 'PLAYERS_UPDATE',
        players: this._getSortedPlayers()
      });
    }

    _renderPlayers() {
      const sorted = this._getSortedPlayers();
      this.el.playerCount.textContent = String(sorted.length);

      // Sync drawer dropdown while preserving current selection
      const prevVal = this.el.selectDrawer.value;
      this.el.selectDrawer.innerHTML = `
        <option value="random">🎲 자동 순환 (안 그려본 학생 우선)</option>
        <option value="__teacher__">👩‍🏫 선생님이 직접 그리기</option>
      `;
      sorted.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.avatar} ${p.name} (출제 ${p.drawCount}회)`;
        this.el.selectDrawer.appendChild(opt);
      });
      if ([...this.el.selectDrawer.options].some((o) => o.value === prevVal)) {
        this.el.selectDrawer.value = prevVal;
      }

      // Render player list
      const ul = this.el.playerList;
      ul.innerHTML = '';
      if (sorted.length === 0) {
        ul.innerHTML = '<li class="empty-hint">방 코드로 입장한 학생이 여기에 표시됩니다.</li>';
        return;
      }

      sorted.forEach((p, idx) => {
        const li = document.createElement('li');
        li.className = 'player-item' +
          (p.isDrawer ? ' is-drawer' : '') +
          (p.isSolved ? ' is-solved' : '');

        const statusText = p.isDrawer
          ? '🎨 지금 그리는 중'
          : p.isSolved
            ? '✅ 정답 완료!'
            : `출제 ${p.drawCount}회`;

        li.innerHTML = `
          <div class="player-left">
            <span class="player-rank">${idx + 1}</span>
            <span class="player-avatar">${p.avatar}</span>
            <div class="player-meta">
              <div class="player-name">${this.ui.escapeHtml(p.name)}</div>
              <div class="player-status">${statusText}</div>
            </div>
          </div>
          <div class="player-right">
            <span class="player-score">${p.score}점</span>
            <button type="button" class="player-action-btn btn-pick-drawer" title="다음 출제자로 지정">🎨</button>
            <button type="button" class="player-action-btn btn-kick" title="학생 내보내기">✕</button>
          </div>
        `;

        li.querySelector('.btn-pick-drawer').addEventListener('click', () => {
          this.el.selectDrawer.value = p.id;
          this.ui.toast(`다음 출제자로 ${p.avatar} ${p.name}님을 선택했어요!`, 'info');
        });

        li.querySelector('.btn-kick').addEventListener('click', () => {
          if (!confirm(`${p.name} 학생을 방에서 내보낼까요?`)) return;
          this.net.kick(p.id);
        });

        ul.appendChild(li);
      });
    }

    _emitSystemChat(text) {
      this._emitChat({
        senderId: 'system',
        senderName: '',
        text,
        role: 'system'
      });
    }

    _emitChat(msg) {
      this.chatHistory.push(msg);
      if (this.chatHistory.length > 80) this.chatHistory.shift();
      this.ui.appendChatMessage(this.el.chatMessages, msg);
      if (this.net) {
        this.net.broadcast({ type: 'CHAT_MSG', ...msg });
      }
    }
  }

  return { Controller };
})();
