/* ==========================================================================
   Student Client Controller
   Handles joining by room code, drawer vs guesser states, live canvas sync,
   answer submission, celebratory feedback, and mobile tabs.
   ========================================================================== */

window.StudentGame = (() => {
  class Controller {
    constructor(uiHelpers) {
      this.ui = uiHelpers;
      this.net = null;
      this.board = null;

      this.roomCode = '';
      this.myId = '';
      this.myName = '';
      this.myAvatar = '🐶';
      this.myScore = 0;

      this.isDrawer = false;
      this.roundActive = false;
      this.alreadySolved = false;
      this.autoNextTimer = null;
      this._bound = false;
    }

    initDOM() {
      if (this._bound) return;
      this._bound = true;

      this.el = {
        viewStudent: document.getElementById('view-student'),
        roomCode: document.getElementById('student-room-code'),
        connStatus: document.getElementById('student-conn-status'),
        myAvatar: document.getElementById('student-my-avatar'),
        myName: document.getElementById('student-my-name'),
        myScore: document.getElementById('student-my-score'),
        btnSound: document.getElementById('btn-student-sound'),
        btnExit: document.getElementById('btn-student-exit'),

        roleBanner: document.getElementById('student-role-banner'),
        promptLabel: document.getElementById('student-prompt-label'),
        promptText: document.getElementById('student-prompt-text'),
        timerPill: document.getElementById('student-timer-pill'),
        timer: document.getElementById('student-timer'),

        canvas: document.getElementById('student-canvas'),
        drawToolbar: document.getElementById('student-draw-toolbar'),
        stageOverlay: document.getElementById('student-stage-overlay'),
        overlayEmoji: document.getElementById('student-overlay-emoji'),
        overlayTitle: document.getElementById('student-overlay-title'),
        overlayDesc: document.getElementById('student-overlay-desc'),
        overlayExtra: document.getElementById('student-overlay-extra'),

        chatMessages: document.getElementById('student-chat-messages'),
        formChat: document.getElementById('form-student-chat'),
        inputChat: document.getElementById('input-student-chat'),
        btnSend: document.getElementById('btn-student-send'),

        playerCount: document.getElementById('student-player-count'),
        playerCountDesktop: document.getElementById('student-player-count-desktop'),
        playerList: document.getElementById('student-player-list'),

        tabButtons: document.querySelectorAll('.mobile-tabs .tab-btn'),
        tabChat: document.getElementById('student-tab-chat'),
        tabPlayers: document.getElementById('student-tab-players')
      };

      this.board = new window.DrawingBoard.Board(this.el.canvas, this.el.drawToolbar, {
        onEmit: (evt) => {
          if (this.roundActive && this.isDrawer && this.net) {
            this.net.send({ type: 'DRAW_EVENT', event: evt });
          }
        }
      });

      this._bindEvents();
    }

    _bindEvents() {
      this.el.btnSound.addEventListener('click', () => {
        const muted = window.SoundFX.toggleMute();
        this.el.btnSound.textContent = muted ? '🔇' : '🔊';
      });

      this.el.btnExit.addEventListener('click', () => {
        if (!confirm('교실 방에서 나갈까요?')) return;
        this.stop();
        this.ui.showView('landing');
      });

      this.el.formChat.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = this.el.inputChat.value.trim();
        if (!text || !this.net) return;
        this.el.inputChat.value = '';
        this.net.send({ type: 'CHAT', text });
      });

      // Mobile tabs switch
      this.el.tabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.tab;
          this.el.tabButtons.forEach((b) => b.classList.toggle('active', b === btn));
          this.el.tabChat.classList.toggle('active', target === 'chat');
          this.el.tabPlayers.classList.toggle('active', target === 'players');
        });
      });
    }

    join({ roomCode, name, avatar, onError }) {
      this.initDOM();
      this.stop();

      this.roomCode = window.RoomNetwork.normalizeRoomCode(roomCode);
      this.myName = name;
      this.myAvatar = avatar;
      this.myScore = 0;
      this.isDrawer = false;
      this.roundActive = false;
      this.alreadySolved = false;

      this.el.roomCode.textContent = this.roomCode;
      this.el.myAvatar.textContent = this.myAvatar;
      this.el.myName.textContent = this.myName;
      this.el.myScore.textContent = '0';
      this.el.chatMessages.innerHTML = '';
      this.el.playerList.innerHTML = '';
      this.board.reset(false);
      this.board.setInteractive(false);

      this._showWaitingOverlay();

      let connectedOnce = false;

      this.net = new window.RoomNetwork.ClientNetwork(this.roomCode, {
        onStatus: (state, text) => {
          this.el.connStatus.className = 'conn-badge conn-' + state;
          this.el.connStatus.textContent = text;
        },
        onConnected: (clientId) => {
          connectedOnce = true;
          this.myId = clientId;
          this.ui.showView('student');
          window.SoundFX.join();
          this.net.send({
            type: 'JOIN',
            name: this.myName,
            avatar: this.myAvatar
          });
        },
        onMessage: (msg) => this._handleTeacherMessage(msg),
        onDisconnect: (reason) => {
          this.roundActive = false;
          this.isDrawer = false;
          this.board.setInteractive(false);
          this.ui.toast(reason, 'error');
          this.el.overlayEmoji.textContent = '📡';
          this.el.overlayTitle.textContent = '연결이 끊어졌어요';
          this.el.overlayDesc.textContent = reason;
          this.el.overlayExtra.innerHTML = '';
          this.el.stageOverlay.classList.remove('hidden');
        },
        onError: (errMsg) => {
          if (!connectedOnce && onError) {
            onError(errMsg);
          } else {
            this.ui.toast(errMsg, 'error');
          }
        }
      });
    }

    stop() {
      this._clearAutoNext();
      this.roundActive = false;
      this.isDrawer = false;
      if (this.el && this.el.viewStudent) {
        this.el.viewStudent.classList.remove('is-drawing-mode');
      }
      if (this.net) {
        this.net.destroy();
        this.net = null;
      }
      if (this.board) {
        this.board.setInteractive(false);
      }
    }

    /* ---------------- Incoming Host Messages ---------------- */
    _handleTeacherMessage(msg) {
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'WELCOME': {
          this.myId = msg.playerId || this.myId;
          this._renderPlayers(msg.players || []);
          this.el.chatMessages.innerHTML = '';
          (msg.chatHistory || []).forEach((c) => {
            this.ui.appendChatMessage(this.el.chatMessages, c);
          });

          if (msg.roundState && msg.roundState.active) {
            this._enterRound(msg.roundState);
            if (Array.isArray(msg.canvasOps) && msg.canvasOps.length > 0) {
              this.board.loadOps(msg.canvasOps);
            }
          } else {
            this._showWaitingOverlay();
          }
          break;
        }

        case 'PLAYERS_UPDATE': {
          this._renderPlayers(msg.players || []);
          break;
        }

        case 'ROUND_START': {
          this._clearAutoNext();
          this.board.reset(false);
          this._enterRound(msg);
          window.SoundFX.roundStart();
          break;
        }

        case 'TIMER_TICK': {
          this._updateTimer(msg.remaining);
          if (msg.remaining <= 10 && msg.remaining > 0) {
            window.SoundFX.tick();
          }
          break;
        }

        case 'HINT_UPDATE': {
          if (!this.isDrawer && !this.alreadySolved) {
            this.el.promptLabel.textContent = msg.label || '힌트';
            this.el.promptText.textContent = msg.hintText;
          }
          window.SoundFX.hint();
          this.ui.toast(`💡 ${msg.label || '힌트'}가 공개되었어요!`, 'info');
          break;
        }

        case 'DRAW_EVENT': {
          if (!this.isDrawer) {
            this.board.applyRemoteEvent(msg.event);
          }
          break;
        }

        case 'CHAT_MSG': {
          this.ui.appendChatMessage(this.el.chatMessages, msg);
          break;
        }

        case 'CHAT_CLEAR': {
          this.el.chatMessages.innerHTML = '';
          break;
        }

        case 'SYSTEM_NOTICE': {
          this.ui.toast(msg.text, 'warning');
          break;
        }

        case 'CLOSE_GUESS': {
          this.ui.appendChatMessage(this.el.chatMessages, {
            role: 'close',
            text: `🔥 ${msg.text} (거의 정답!)`
          });
          break;
        }

        case 'YOU_SOLVED': {
          this.alreadySolved = true;
          this.el.promptLabel.textContent = '정답 완료!';
          this.el.promptText.textContent = `🎉 ${msg.word} (+${msg.points}점)`;
          this.el.inputChat.placeholder = '정답 완료! 다른 친구들을 응원해보세요 😊';
          window.SoundFX.correct();
          this.ui.fireConfetti(70);
          this.ui.toast(`🎉 ${msg.order}등 정답! +${msg.points}점 획득!`, 'success');
          break;
        }

        case 'CORRECT_GUESS': {
          if (msg.playerId !== this.myId) {
            window.SoundFX.correct();
          }
          break;
        }

        case 'ROUND_END': {
          this._clearAutoNext();
          this.roundActive = false;
          this.isDrawer = false;
          this.alreadySolved = false;
          this.el.viewStudent.classList.remove('is-drawing-mode');
          this.board.setInteractive(false);
          this.el.timerPill.classList.remove('urgent');
          this.el.inputChat.placeholder = '채팅 입력...';

          this._renderPlayers(msg.players || []);
          window.SoundFX.roundEnd();

          this.el.roleBanner.className = 'drawer-pill';
          this.el.roleBanner.textContent = '🏁 라운드 종료';
          this.el.promptLabel.textContent = '정답';
          this.el.promptText.textContent = msg.word;

          const winners = msg.winners || [];
          const iWon = winners.some((w) => w.id === this.myId);
          if (iWon) this.ui.fireConfetti(60);

          const autoSec = Number(msg.autoNextSeconds) || 0;
          const allDone = Boolean(msg.allWordsDone);

          this.el.overlayEmoji.textContent = allDone ? '🏆' : (winners.length > 0 ? '🎉' : '⏰');
          this.el.overlayTitle.textContent = msg.reason || '라운드 종료!';
          this.el.overlayDesc.textContent = allDone
            ? '모든 제시어를 다 마쳤어요! 잠시 후 시상식이 열립니다!'
            : autoSec > 0
              ? '잠시 후 다음 제시어가 자동으로 시작돼요!'
              : '선생님이 다음 라운드를 준비하고 있어요.';

          const winnersHtml = winners.length > 0
            ? `<div class="result-winners-list">${winners
                .map((w) => `<span class="winner-tag">${w.order}등 ${w.avatar} ${this.ui.escapeHtml(w.name)} (+${w.points})</span>`)
                .join('')}</div>`
            : '<p style="color:#64748b;font-size:0.88rem;margin:0;">이번 라운드에는 정답자가 없었어요 😅</p>';

          let autoBoxHtml = '';
          if (autoSec > 0) {
            autoBoxHtml = `
              <div id="student-auto-next-box" class="auto-next-box">
                <div class="auto-next-text" id="student-auto-next-text">⏳ ${autoSec}초 뒤 다음 제시어가 시작돼요! (남은 제시어 ${msg.remainingWords}개)</div>
              </div>
            `;
          } else if (allDone) {
            autoBoxHtml = `
              <div class="auto-next-box done-box">
                <div class="auto-next-text">🏁 준비된 제시어를 모두 완료했어요!</div>
              </div>
            `;
          }

          this.el.overlayExtra.innerHTML = `
            <div class="result-answer-reveal">
              <div class="label">이번 라운드 정답</div>
              <div class="word">${this.ui.escapeHtml(msg.word)}</div>
            </div>
            ${winnersHtml}
            ${autoBoxHtml}
          `;
          this.el.stageOverlay.classList.remove('hidden');

          if (autoSec > 0) {
            let left = autoSec;
            this.autoNextTimer = setInterval(() => {
              left--;
              const textEl = document.getElementById('student-auto-next-text');
              if (left > 0 && textEl) {
                textEl.textContent = `⏳ ${left}초 뒤 다음 제시어가 시작돼요! (남은 제시어 ${msg.remainingWords}개)`;
              } else {
                this._clearAutoNext();
              }
            }, 1000);
          }
          break;
        }

        case 'AUTO_NEXT_CANCELLED': {
          this._clearAutoNext();
          this.el.overlayDesc.textContent = '선생님이 잠시 멈췄어요. 다음 라운드를 기다려주세요.';
          const box = document.getElementById('student-auto-next-box');
          if (box) box.remove();
          break;
        }

        case 'PODIUM': {
          this._clearAutoNext();
          window.SoundFX.fanfare();
          this.ui.fireConfetti(100);
          this.ui.showPodiumModal(msg.players || []);
          break;
        }

        case 'KICKED': {
          this.stop();
          this.ui.toast(msg.reason || '방에서 퇴장되었습니다.', 'error');
          this.ui.showView('landing');
          break;
        }

        case 'HOST_CLOSED': {
          this.stop();
          this.ui.toast('선생님이 수업 방을 종료했습니다.', 'info');
          this.ui.showView('landing');
          break;
        }
      }
    }

    _clearAutoNext() {
      if (this.autoNextTimer) {
        clearInterval(this.autoNextTimer);
        this.autoNextTimer = null;
      }
    }

    _enterRound(rs) {
      this.roundActive = true;
      this.isDrawer = rs.drawerId === this.myId;
      this.alreadySolved = Boolean(rs.alreadySolved);

      this.el.stageOverlay.classList.add('hidden');
      this.el.viewStudent.classList.toggle('is-drawing-mode', this.isDrawer);
      this._updateTimer(rs.remaining ?? rs.duration ?? 60);

      if (this.isDrawer) {
        this.board.setInteractive(true);
        this.el.roleBanner.className = 'drawer-pill is-me';
        this.el.roleBanner.textContent = '🎨 내 차례! 그림을 그려주세요';
        this.el.promptLabel.textContent = '제시어';
        this.el.promptText.textContent = rs.word || '';
        this.el.inputChat.placeholder = '그림으로 설명해주세요!';
        this.ui.toast(`🎨 내 차례예요! 제시어: [ ${rs.word} ]`, 'success');
      } else {
        this.board.setInteractive(false);
        this.el.roleBanner.className = 'drawer-pill';
        this.el.roleBanner.textContent = `👀 ${rs.drawerAvatar || '🎨'} ${rs.drawerName}님이 그리는 중`;
        this.el.promptLabel.textContent = '글자 수 / 힌트';
        this.el.promptText.textContent = rs.hintText || `${rs.charCount || '?'}글자`;
        this.el.inputChat.placeholder = '여기에 정답을 입력하세요!';
        this.el.inputChat.focus();
      }
    }

    _showWaitingOverlay() {
      this.el.roleBanner.className = 'drawer-pill';
      this.el.roleBanner.textContent = '⏳ 라운드 대기 중';
      this.el.promptLabel.textContent = '안내';
      this.el.promptText.textContent = '곧 게임이 시작돼요!';
      this._updateTimer(0);

      this.el.overlayEmoji.textContent = '✨';
      this.el.overlayTitle.textContent = '교실에 입장했어요!';
      this.el.overlayDesc.textContent = '선생님이 제시어를 출제할 때까지 잠시만 기다려주세요.';
      this.el.overlayExtra.innerHTML = '';
      this.el.stageOverlay.classList.remove('hidden');
    }

    _updateTimer(sec) {
      const safe = Math.max(0, sec);
      this.el.timer.textContent = this.ui.formatTimer(safe);
      this.el.timerPill.classList.toggle('urgent', this.roundActive && safe <= 10 && safe > 0);
    }

    _renderPlayers(players) {
      this.el.playerCount.textContent = String(players.length);
      this.el.playerCountDesktop.textContent = String(players.length);

      const ul = this.el.playerList;
      ul.innerHTML = '';

      players.forEach((p, idx) => {
        const isMe = p.id === this.myId;
        if (isMe) {
          this.myScore = p.score;
          this.el.myScore.textContent = String(p.score);
        }

        const li = document.createElement('li');
        li.className = 'player-item' +
          (p.isDrawer ? ' is-drawer' : '') +
          (p.isSolved ? ' is-solved' : '') +
          (isMe ? ' is-me' : '');

        const statusText = p.isDrawer
          ? '🎨 그리는 중'
          : p.isSolved
            ? '✅ 정답!'
            : isMe ? '나' : '';

        li.innerHTML = `
          <div class="player-left">
            <span class="player-rank">${idx + 1}</span>
            <span class="player-avatar">${p.avatar}</span>
            <div class="player-meta">
              <div class="player-name">${this.ui.escapeHtml(p.name)}${isMe ? ' (나)' : ''}</div>
              ${statusText ? `<div class="player-status">${statusText}</div>` : ''}
            </div>
          </div>
          <div class="player-right">
            <span class="player-score">${p.score}점</span>
          </div>
        `;
        ul.appendChild(li);
      });
    }
  }

  return { Controller };
})();
