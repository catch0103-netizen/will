/* ==========================================================================
   Main Application Bootstrap, Shared UI Helpers, Confetti, QR & Podium Modals
   ========================================================================== */

(() => {
  const AVATARS = ['🐶', '🐱', '🐰', '🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🤖', '🐥', '🐧'];

  let selectedAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];

  /* ---------------- Shared UI Helpers ---------------- */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showView(name) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById('view-' + name);
    if (target) target.classList.add('active');
  }

  function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const div = document.createElement('div');
    div.className = `toast toast-${type}`;
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3000);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => toast(successMsg || '복사되었어요!', 'success'),
        () => fallbackCopy(text, successMsg)
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast(successMsg || '복사되었어요!', 'success');
    } catch {
      toast('복사에 실패했어요. 직접 선택해서 복사해주세요.', 'warning');
    }
    ta.remove();
  }

  function formatTimer(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function appendChatMessage(containerEl, msg) {
    const div = document.createElement('div');
    const role = msg.role || 'word';

    if (role === 'system') {
      div.className = 'chat-msg msg-system';
      div.textContent = msg.text;
    } else if (role === 'correct') {
      div.className = 'chat-msg msg-correct';
      div.textContent = msg.text;
    } else if (role === 'close') {
      div.className = 'chat-msg msg-close';
      div.textContent = msg.text;
    } else if (role === 'teacher') {
      div.className = 'chat-msg msg-teacher';
      div.innerHTML = `<span class="chat-sender">${escapeHtml(msg.senderName || '👩‍🏫 선생님')}</span>${escapeHtml(msg.text)}`;
    } else {
      // Show ONLY the word entered by the student (clean, distraction-free)
      div.className = 'chat-msg msg-word';
      div.textContent = msg.text;
    }

    containerEl.appendChild(div);
    containerEl.scrollTop = containerEl.scrollHeight;
  }

  /* ---------------- Confetti Engine ---------------- */
  const confettiCanvas = document.getElementById('confetti-canvas');
  const confettiCtx = confettiCanvas.getContext('2d');
  let confettiParticles = [];
  let confettiAnimId = null;

  function resizeConfetti() {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resizeConfetti);
  resizeConfetti();

  function fireConfetti(count = 75) {
    const palette = ['#4f46e5', '#f97316', '#10b981', '#f59e0b', '#ec4899', '#06b6d4'];
    for (let i = 0; i < count; i++) {
      confettiParticles.push({
        x: window.innerWidth * (0.2 + Math.random() * 0.6),
        y: window.innerHeight * 0.25 + (Math.random() - 0.5) * 80,
        vx: (Math.random() - 0.5) * 12,
        vy: -Math.random() * 10 - 3,
        size: 6 + Math.random() * 6,
        color: palette[Math.floor(Math.random() * palette.length)],
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.25,
        life: 90 + Math.random() * 45
      });
    }
    if (!confettiAnimId) {
      animateConfetti();
    }
  }

  function animateConfetti() {
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    confettiParticles = confettiParticles.filter((p) => p.life > 0);

    for (const p of confettiParticles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.26;
      p.vx *= 0.985;
      p.rotation += p.rotSpeed;
      p.life--;

      confettiCtx.save();
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rotation);
      confettiCtx.globalAlpha = Math.min(1, p.life / 25);
      confettiCtx.fillStyle = p.color;
      confettiCtx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      confettiCtx.restore();
    }

    if (confettiParticles.length > 0) {
      confettiAnimId = requestAnimationFrame(animateConfetti);
    } else {
      confettiAnimId = null;
    }
  }

  /* ---------------- Modals (QR & Podium) ---------------- */
  function showQrModal(roomCode) {
    const modal = document.getElementById('modal-qr');
    const codeText = document.getElementById('modal-qr-code-text');
    const qrBox = document.getElementById('qr-code-container');
    const urlInput = document.getElementById('input-invite-url');

    const baseUrl = window.location.origin + window.location.pathname;
    const inviteUrl = `${baseUrl}?room=${encodeURIComponent(roomCode)}`;

    codeText.textContent = roomCode;
    urlInput.value = inviteUrl;
    qrBox.innerHTML = '';

    if (typeof window.QRCode !== 'undefined') {
      try {
        new window.QRCode(qrBox, {
          text: inviteUrl,
          width: 196,
          height: 196,
          colorDark: '#1e293b',
          colorLight: '#ffffff'
        });
      } catch {
        qrBox.innerHTML = '<p style="font-size:0.85rem;color:#64748b;">QR 생성기를 불러오지 못했어요. 아래 초대 링크를 공유해주세요.</p>';
      }
    } else {
      qrBox.innerHTML = '<p style="font-size:0.85rem;color:#64748b;">오프라인 상태에서는 초대 링크나 4자리 방 코드를 공유해주세요.</p>';
    }

    modal.classList.remove('hidden');
  }

  function showPodiumModal(players) {
    const modal = document.getElementById('modal-podium');
    const stage = document.getElementById('podium-stage');
    const rest = document.getElementById('podium-rest');

    const top3 = players.slice(0, 3);
    const others = players.slice(3);

    // Visual podium order: 2nd, 1st, 3rd
    const orderMap = [];
    if (top3[1]) orderMap.push({ rank: 2, p: top3[1], medal: '🥈' });
    if (top3[0]) orderMap.push({ rank: 1, p: top3[0], medal: '👑' });
    if (top3[2]) orderMap.push({ rank: 3, p: top3[2], medal: '🥉' });

    stage.innerHTML = orderMap
      .map(
        ({ rank, p, medal }) => `
        <div class="podium-col podium-${rank}">
          <div class="podium-avatar">${p.avatar}</div>
          <div class="podium-name">${escapeHtml(p.name)}</div>
          <div class="podium-score">${p.score}점</div>
          <div class="podium-bar">${medal} ${rank}위</div>
        </div>
      `
      )
      .join('');

    rest.innerHTML = others
      .map(
        (p, idx) =>
          `<span class="podium-rest-chip">${idx + 4}위 ${p.avatar} ${escapeHtml(p.name)} (${p.score}점)</span>`
      )
      .join('');

    modal.classList.remove('hidden');
  }

  function bindModalClose() {
    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-close-modal');
        const modal = document.getElementById(id);
        if (modal) modal.classList.add('hidden');
      });
    });

    document.getElementById('btn-copy-invite-url').addEventListener('click', () => {
      const url = document.getElementById('input-invite-url').value;
      copyText(url, '학생 초대 링크가 복사되었어요!');
    });
  }

  /* ---------------- Landing Page Init ---------------- */
  const uiHelpers = {
    escapeHtml,
    formatTimer,
    showView,
    toast,
    copyText,
    appendChatMessage,
    fireConfetti,
    showQrModal,
    showPodiumModal
  };

  const teacherCtrl = new window.TeacherGame.Controller(uiHelpers);
  const studentCtrl = new window.StudentGame.Controller(uiHelpers);

  function buildAvatarPicker() {
    const picker = document.getElementById('avatar-picker');
    picker.innerHTML = '';
    AVATARS.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-option' + (emoji === selectedAvatar ? ' selected' : '');
      btn.textContent = emoji;
      btn.setAttribute('aria-label', emoji);
      btn.addEventListener('click', () => {
        selectedAvatar = emoji;
        picker.querySelectorAll('.avatar-option').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
      picker.appendChild(btn);
    });
  }

  function initLanding() {
    buildAvatarPicker();
    bindModalClose();

    const inputRoomCode = document.getElementById('input-room-code');
    const inputStudentName = document.getElementById('input-student-name');
    const btnStudentJoin = document.getElementById('btn-student-join');
    const inputTeacherCustomCode = document.getElementById('input-teacher-custom-code');

    // Auto-fill room code from URL query (?room=4829)
    const params = new URLSearchParams(window.location.search);
    const roomParam = window.RoomNetwork.normalizeRoomCode(params.get('room') || '');
    if (roomParam) {
      inputRoomCode.value = roomParam;
      inputStudentName.focus();
      toast(`방 코드 ${roomParam} 이(가) 자동으로 입력되었어요! 이름을 쓰고 입장하세요.`, 'info');
    }

    // Student Join Form
    document.getElementById('form-student-join').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = window.RoomNetwork.normalizeRoomCode(inputRoomCode.value);
      const name = inputStudentName.value.trim();

      if (code.length < 3) {
        toast('방 코드를 4자리로 정확히 입력해주세요!', 'warning');
        inputRoomCode.focus();
        return;
      }
      if (!name) {
        toast('내 이름(닉네임)을 입력해주세요!', 'warning');
        inputStudentName.focus();
        return;
      }

      btnStudentJoin.disabled = true;
      btnStudentJoin.textContent = '🔄 교실 방 찾는 중...';

      studentCtrl.join({
        roomCode: code,
        name,
        avatar: selectedAvatar,
        onError: (errMsg) => {
          btnStudentJoin.disabled = false;
          btnStudentJoin.textContent = '🚀 교실 입장하기';
          toast(errMsg, 'error');
        }
      });

      // Re-enable button after returning to landing later
      setTimeout(() => {
        btnStudentJoin.disabled = false;
        btnStudentJoin.textContent = '🚀 교실 입장하기';
      }, 2500);
    });

    // Teacher Start Button
    document.getElementById('btn-start-teacher').addEventListener('click', () => {
      const customCode = window.RoomNetwork.normalizeRoomCode(inputTeacherCustomCode.value);
      if (customCode && customCode.length < 3) {
        toast('직접 지정할 방 코드는 3~6자리 숫자/영문으로 입력해주세요.', 'warning');
        return;
      }
      teacherCtrl.start(customCode);
    });
  }

  initLanding();
})();
