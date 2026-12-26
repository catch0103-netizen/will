/* ==========================================================================
   Real-Time Classroom Networking Layer
   Dual Transport: PeerJS (Serverless WebRTC) + BroadcastChannel (Local Tabs)
   ========================================================================== */

window.RoomNetwork = (() => {
  const ROOM_PREFIX = 'will-draw-room-';
  const BC_PREFIX = 'will-draw-bc-';

  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ];

  function generateRoomCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  function normalizeRoomCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /* ========================================================================
     HOST NETWORK (Teacher)
     ======================================================================== */
  class HostNetwork {
    constructor(roomCode, callbacks = {}) {
      this.roomCode = normalizeRoomCode(roomCode);
      this.peerId = ROOM_PREFIX + this.roomCode;
      this.cb = callbacks; // onStatus, onCodeCollision, onClientConnect, onClientDisconnect, onMessage

      this.clients = new Map(); // clientId -> { transport: 'peer'|'bc', conn }
      this.peer = null;
      this.bc = null;
      this.destroyed = false;

      this._initBroadcastChannel();
      this._initPeerJS();

      this._beforeUnload = () => {
        this.broadcast({ type: 'HOST_CLOSED' });
      };
      window.addEventListener('beforeunload', this._beforeUnload);
    }

    _emitStatus(state, text) {
      if (this.cb.onStatus) this.cb.onStatus(state, text);
    }

    _initBroadcastChannel() {
      if (typeof BroadcastChannel === 'undefined') return;
      try {
        this.bc = new BroadcastChannel(BC_PREFIX + this.roomCode);
        this.bc.onmessage = (event) => {
          if (this.destroyed) return;
          const pkt = event.data;
          if (!pkt || pkt.target !== 'host') return;
          const clientId = pkt.clientId;
          if (!clientId) return;

          if (pkt.kind === 'BC_HELLO') {
            if (!this.clients.has(clientId)) {
              this.clients.set(clientId, { transport: 'bc', conn: null });
              if (this.cb.onClientConnect) this.cb.onClientConnect(clientId);
            }
            this.bc.postMessage({ target: clientId, kind: 'BC_WELCOME' });
          } else if (pkt.kind === 'BC_MSG') {
            if (this.clients.has(clientId) && this.cb.onMessage) {
              this.cb.onMessage(clientId, pkt.payload);
            }
          } else if (pkt.kind === 'BC_BYE') {
            this._removeClient(clientId);
          }
        };
      } catch (err) {
        console.warn('[HostNetwork] BroadcastChannel unavailable:', err);
      }
    }

    _initPeerJS() {
      if (typeof window.Peer === 'undefined') {
        this._emitStatus('online', '로컬 탭 모드 (오프라인)');
        return;
      }

      this._emitStatus('connecting', '방 생성 중...');
      try {
        this.peer = new window.Peer(this.peerId, {
          debug: 1,
          config: { iceServers: ICE_SERVERS }
        });

        this.peer.on('open', () => {
          if (this.destroyed) return;
          this._emitStatus('online', '실시간 온라인 대기 중');
        });

        this.peer.on('connection', (conn) => {
          if (this.destroyed) return;
          const clientId = conn.peer;

          conn.on('open', () => {
            if (this.destroyed) return;
            this.clients.set(clientId, { transport: 'peer', conn });
            if (this.cb.onClientConnect) this.cb.onClientConnect(clientId);
          });

          conn.on('data', (data) => {
            if (this.destroyed) return;
            if (this.cb.onMessage) this.cb.onMessage(clientId, data);
          });

          conn.on('close', () => {
            this._removeClient(clientId);
          });

          conn.on('error', () => {
            this._removeClient(clientId);
          });
        });

        this.peer.on('disconnected', () => {
          if (this.destroyed) return;
          this._emitStatus('connecting', '재연결 시도 중...');
          setTimeout(() => {
            if (!this.destroyed && this.peer && !this.peer.destroyed) {
              try { this.peer.reconnect(); } catch {}
            }
          }, 2000);
        });

        this.peer.on('error', (err) => {
          if (this.destroyed) return;
          console.warn('[HostNetwork] Peer error:', err.type, err);
          if (err.type === 'unavailable-id') {
            if (this.cb.onCodeCollision) {
              this.cb.onCodeCollision();
            } else {
              this._emitStatus('offline', '이미 사용 중인 방 코드');
            }
          } else {
            this._emitStatus('connecting', '로컬 탭 모드 (네트워크 대기)');
          }
        });
      } catch (err) {
        console.warn('[HostNetwork] Peer init failed:', err);
        this._emitStatus('connecting', '로컬 탭 모드');
      }
    }

    _removeClient(clientId) {
      if (!this.clients.has(clientId)) return;
      const entry = this.clients.get(clientId);
      this.clients.delete(clientId);
      if (entry.transport === 'peer' && entry.conn && entry.conn.open) {
        try { entry.conn.close(); } catch {}
      }
      if (this.cb.onClientDisconnect) this.cb.onClientDisconnect(clientId);
    }

    sendTo(clientId, payload) {
      if (this.destroyed) return;
      const entry = this.clients.get(clientId);
      if (!entry) return;

      if (entry.transport === 'bc' && this.bc) {
        try {
          this.bc.postMessage({ target: clientId, kind: 'BC_MSG', payload });
        } catch {}
      } else if (entry.transport === 'peer' && entry.conn && entry.conn.open) {
        try {
          entry.conn.send(payload);
        } catch {}
      }
    }

    broadcast(payload, excludeClientId = null) {
      if (this.destroyed) return;
      for (const clientId of this.clients.keys()) {
        if (clientId === excludeClientId) continue;
        this.sendTo(clientId, payload);
      }
    }

    kick(clientId, reason = '선생님이 퇴장 처리했습니다.') {
      this.sendTo(clientId, { type: 'KICKED', reason });
      setTimeout(() => this._removeClient(clientId), 120);
    }

    destroy() {
      if (this.destroyed) return;
      this.broadcast({ type: 'HOST_CLOSED' });
      this.destroyed = true;
      window.removeEventListener('beforeunload', this._beforeUnload);

      for (const entry of this.clients.values()) {
        if (entry.transport === 'peer' && entry.conn) {
          try { entry.conn.close(); } catch {}
        }
      }
      this.clients.clear();

      if (this.bc) {
        try { this.bc.close(); } catch {}
        this.bc = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch {}
        this.peer = null;
      }
    }
  }

  /* ========================================================================
     CLIENT NETWORK (Student)
     ======================================================================== */
  class ClientNetwork {
    constructor(roomCode, callbacks = {}) {
      this.roomCode = normalizeRoomCode(roomCode);
      this.hostPeerId = ROOM_PREFIX + this.roomCode;
      this.clientId = 'stu_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
      this.cb = callbacks; // onConnected, onMessage, onDisconnect, onError, onStatus

      this.activeTransport = null; // 'bc' | 'peer'
      this.bc = null;
      this.peer = null;
      this.conn = null;
      this.destroyed = false;
      this.connectTimeout = null;
      this.peerDelayTimer = null;

      this._beforeUnload = () => {
        if (this.activeTransport === 'bc' && this.bc) {
          try {
            this.bc.postMessage({ target: 'host', clientId: this.clientId, kind: 'BC_BYE' });
          } catch {}
        }
      };
      window.addEventListener('beforeunload', this._beforeUnload);

      this._startConnect();
    }

    _emitStatus(state, text) {
      if (this.cb.onStatus) this.cb.onStatus(state, text);
    }

    _startConnect() {
      this._emitStatus('connecting', '방에 접속 중...');

      // 1. Try instant local BroadcastChannel handshake first
      this._tryBroadcastChannel();

      // 2. Give BroadcastChannel 220ms head start before opening WebRTC PeerJS
      this.peerDelayTimer = setTimeout(() => {
        if (!this.destroyed && !this.activeTransport) {
          this._tryPeerJS();
        }
      }, 220);

      // 3. Overall connection timeout
      this.connectTimeout = setTimeout(() => {
        if (!this.destroyed && !this.activeTransport) {
          this._emitStatus('offline', '연결 실패');
          if (this.cb.onError) {
            this.cb.onError('방을 찾을 수 없어요. 4자리 방 코드를 다시 확인해주세요.');
          }
          this.destroy();
        }
      }, 12000);
    }

    _tryBroadcastChannel() {
      if (typeof BroadcastChannel === 'undefined') return;
      try {
        this.bc = new BroadcastChannel(BC_PREFIX + this.roomCode);
        this.bc.onmessage = (event) => {
          if (this.destroyed) return;
          const pkt = event.data;
          if (!pkt || pkt.target !== this.clientId) return;

          if (pkt.kind === 'BC_WELCOME' && !this.activeTransport) {
            this._lockTransport('bc');
            return;
          }
          if (pkt.kind === 'BC_MSG' && this.activeTransport === 'bc') {
            if (this.cb.onMessage) this.cb.onMessage(pkt.payload);
          }
        };
        this.bc.postMessage({ target: 'host', clientId: this.clientId, kind: 'BC_HELLO' });
      } catch {}
    }

    _tryPeerJS() {
      if (typeof window.Peer === 'undefined') return;
      try {
        this.peer = new window.Peer(this.clientId, {
          debug: 1,
          config: { iceServers: ICE_SERVERS }
        });

        this.peer.on('open', () => {
          if (this.destroyed || this.activeTransport) return;
          const conn = this.peer.connect(this.hostPeerId, { reliable: true });
          this.conn = conn;

          conn.on('open', () => {
            if (this.destroyed || this.activeTransport) return;
            this._lockTransport('peer');
          });

          conn.on('data', (data) => {
            if (this.destroyed || this.activeTransport !== 'peer') return;
            if (this.cb.onMessage) this.cb.onMessage(data);
          });

          conn.on('close', () => {
            if (this.destroyed || this.activeTransport !== 'peer') return;
            this._emitStatus('offline', '연결 끊김');
            if (this.cb.onDisconnect) this.cb.onDisconnect('교실 방과의 연결이 끊어졌습니다.');
          });

          conn.on('error', () => {
            if (this.destroyed || this.activeTransport !== 'peer') return;
            this._emitStatus('offline', '연결 오류');
            if (this.cb.onDisconnect) this.cb.onDisconnect('네트워크 연결에 문제가 생겼어요.');
          });
        });

        this.peer.on('error', (err) => {
          if (this.destroyed || this.activeTransport) return;
          console.warn('[ClientNetwork] Peer error:', err.type, err);
          if (err.type === 'peer-unavailable') {
            clearTimeout(this.connectTimeout);
            this._emitStatus('offline', '방을 찾을 수 없음');
            if (this.cb.onError) {
              this.cb.onError(`방 코드 "${this.roomCode}" 를 찾을 수 없어요. 선생님이 방을 먼저 열었는지 확인해주세요.`);
            }
            this.destroy();
          }
        });
      } catch (err) {
        console.warn('[ClientNetwork] Peer init failed:', err);
      }
    }

    _lockTransport(mode) {
      this.activeTransport = mode;
      clearTimeout(this.connectTimeout);
      clearTimeout(this.peerDelayTimer);

      if (mode === 'bc') {
        if (this.peer) {
          try { this.peer.destroy(); } catch {}
          this.peer = null;
          this.conn = null;
        }
        this._emitStatus('online', '실시간 연결됨 (로컬)');
      } else {
        if (this.bc) {
          try { this.bc.close(); } catch {}
          this.bc = null;
        }
        this._emitStatus('online', '실시간 연결됨');
      }

      if (this.cb.onConnected) {
        this.cb.onConnected(this.clientId);
      }
    }

    send(payload) {
      if (this.destroyed || !this.activeTransport) return;
      if (this.activeTransport === 'bc' && this.bc) {
        try {
          this.bc.postMessage({ target: 'host', clientId: this.clientId, kind: 'BC_MSG', payload });
        } catch {}
      } else if (this.activeTransport === 'peer' && this.conn && this.conn.open) {
        try {
          this.conn.send(payload);
        } catch {}
      }
    }

    destroy() {
      if (this.destroyed) return;
      if (this.activeTransport === 'bc' && this.bc) {
        try {
          this.bc.postMessage({ target: 'host', clientId: this.clientId, kind: 'BC_BYE' });
        } catch {}
      }
      this.destroyed = true;
      clearTimeout(this.connectTimeout);
      clearTimeout(this.peerDelayTimer);
      window.removeEventListener('beforeunload', this._beforeUnload);

      if (this.bc) {
        try { this.bc.close(); } catch {}
        this.bc = null;
      }
      if (this.conn) {
        try { this.conn.close(); } catch {}
        this.conn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch {}
        this.peer = null;
      }
    }
  }

  return {
    generateRoomCode,
    normalizeRoomCode,
    HostNetwork,
    ClientNetwork
  };
})();
