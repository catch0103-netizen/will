/* ==========================================================================
   HTML5 Responsive Drawing Board (Mouse + Touch + Stylus + Real-time Sync)
   Fixed logical coordinate space 960 x 720 (4:3) for cross-device accuracy
   ========================================================================== */

window.DrawingBoard = (() => {
  const LOGICAL_WIDTH = 960;
  const LOGICAL_HEIGHT = 720;

  const COLORS = [
    '#1e293b', '#64748b', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308',
    '#22c55e', '#10b981', '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899',
    '#92400e', '#fca5a5'
  ];

  const BRUSH_SIZES = [
    { label: '얇게', size: 4, dot: 6 },
    { label: '보통', size: 9, dot: 11 },
    { label: '굵게', size: 18, dot: 16 },
    { label: '아주 굵게', size: 32, dot: 22 }
  ];

  class Board {
    constructor(canvasEl, toolbarEl, { onEmit = null } = {}) {
      this.canvas = canvasEl;
      this.toolbarEl = toolbarEl;
      this.onEmit = onEmit;

      this.canvas.width = LOGICAL_WIDTH;
      this.canvas.height = LOGICAL_HEIGHT;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

      this.interactive = false;
      this.tool = 'pen'; // 'pen' | 'eraser' | 'fill'
      this.color = COLORS[0];
      this.brushSize = BRUSH_SIZES[1].size;

      this.isDrawing = false;
      this.activePointerId = null;
      this.currentStroke = null;
      this.pendingPoints = [];
      this.flushTimer = null;

      // Operation history for Undo and late-joiner Sync
      this.ops = [];
      // Live remote stroke currently being drawn
      this.remoteStroke = null;

      this.clearSurface();
      this._bindPointerEvents();
      if (this.toolbarEl) {
        this._buildToolbar();
      }
      this._bindResizeFit();
    }

    _bindResizeFit() {
      const wrapper = this.canvas.parentElement;
      if (!wrapper) return;
      const runFit = () => this.fitToWrapper();
      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver = new ResizeObserver(runFit);
        this._resizeObserver.observe(wrapper);
      }
      window.addEventListener('resize', runFit);
      requestAnimationFrame(runFit);
    }

    fitToWrapper() {
      const wrapper = this.canvas.parentElement;
      if (!wrapper) return;
      const w = wrapper.clientWidth;
      const h = wrapper.clientHeight;
      if (w <= 0 || h <= 0) return;
      const ratio = LOGICAL_WIDTH / LOGICAL_HEIGHT;
      let fitW = w;
      let fitH = w / ratio;
      if (fitH > h) {
        fitH = h;
        fitW = h * ratio;
      }
      this.canvas.style.width = Math.floor(fitW) + 'px';
      this.canvas.style.height = Math.floor(fitH) + 'px';
    }

    setInteractive(enabled) {
      this.interactive = Boolean(enabled);
      const wrapper = this.canvas.parentElement;
      if (wrapper) {
        wrapper.classList.toggle('drawable', this.interactive);
      }
      if (this.toolbarEl) {
        this.toolbarEl.classList.toggle('hidden', !this.interactive);
      }
      if (!this.interactive && this.isDrawing) {
        this._finishLocalStroke();
      }
      requestAnimationFrame(() => this.fitToWrapper());
    }

    clearSurface() {
      this.ctx.save();
      this.ctx.fillStyle = '#ffffff';
      this.ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
      this.ctx.restore();
    }

    reset(emit = false) {
      this.ops = [];
      this.remoteStroke = null;
      this.currentStroke = null;
      this.isDrawing = false;
      this.clearSurface();
      if (emit && this.onEmit) {
        this.onEmit({ kind: 'clear' });
      }
    }

    undo(emit = true) {
      if (this.ops.length === 0) return;
      this.ops.pop();
      this.redrawAll();
      if (emit && this.onEmit) {
        this.onEmit({ kind: 'sync', ops: this.ops });
      }
    }

    getOps() {
      return this.ops;
    }

    loadOps(ops) {
      this.ops = Array.isArray(ops) ? ops.slice() : [];
      this.remoteStroke = null;
      this.redrawAll();
    }

    redrawAll() {
      this.clearSurface();
      for (const op of this.ops) {
        this._applyOp(op);
      }
    }

    toDataURL() {
      return this.canvas.toDataURL('image/png');
    }

    /* ---------------- Incoming Network Events ---------------- */
    applyRemoteEvent(evt) {
      if (!evt || !evt.kind) return;

      if (evt.kind === 'clear') {
        this.ops = [];
        this.remoteStroke = null;
        this.clearSurface();
        return;
      }

      if (evt.kind === 'sync') {
        this.loadOps(evt.ops || []);
        return;
      }

      if (evt.kind === 'fill') {
        const op = { kind: 'fill', color: evt.color, x: evt.x, y: evt.y };
        this.ops.push(op);
        this._floodFill(evt.x, evt.y, evt.color);
        return;
      }

      if (evt.kind === 'stroke_start') {
        this.remoteStroke = {
          kind: 'stroke',
          tool: evt.tool || 'pen',
          color: evt.color || '#1e293b',
          size: evt.size || 9,
          points: [[evt.x, evt.y]]
        };
        this._drawDot(evt.x, evt.y, this.remoteStroke);
        return;
      }

      if (evt.kind === 'stroke_points') {
        if (!this.remoteStroke || !Array.isArray(evt.points) || evt.points.length === 0) return;
        const pts = this.remoteStroke.points;
        const startIdx = pts.length - 1;
        for (const p of evt.points) {
          pts.push(p);
        }
        this._drawSegments(pts, Math.max(0, startIdx), this.remoteStroke);
        return;
      }

      if (evt.kind === 'stroke_end') {
        if (this.remoteStroke) {
          this.ops.push(this.remoteStroke);
          this.remoteStroke = null;
        }
        return;
      }

      if (evt.kind === 'stroke') {
        this.ops.push(evt);
        this._applyOp(evt);
      }
    }

    /* ---------------- Rendering Primitives ---------------- */
    _applyOp(op) {
      if (op.kind === 'clear') {
        this.clearSurface();
      } else if (op.kind === 'fill') {
        this._floodFill(op.x, op.y, op.color);
      } else if (op.kind === 'stroke' && Array.isArray(op.points) && op.points.length > 0) {
        if (op.points.length === 1) {
          this._drawDot(op.points[0][0], op.points[0][1], op);
        } else {
          this._drawSegments(op.points, 0, op);
        }
      }
    }

    _strokeStyle(stroke) {
      return stroke.tool === 'eraser' ? '#ffffff' : stroke.color;
    }

    _drawDot(x, y, stroke) {
      const ctx = this.ctx;
      ctx.save();
      ctx.fillStyle = this._strokeStyle(stroke);
      ctx.beginPath();
      ctx.arc(x, y, stroke.size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _drawSegments(points, fromIndex, stroke) {
      if (points.length < 2) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = this._strokeStyle(stroke);
      ctx.lineWidth = stroke.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.beginPath();
      const start = Math.max(0, fromIndex);
      ctx.moveTo(points[start][0], points[start][1]);

      for (let i = start + 1; i < points.length; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        const midX = (prev[0] + curr[0]) / 2;
        const midY = (prev[1] + curr[1]) / 2;
        ctx.quadraticCurveTo(prev[0], prev[1], midX, midY);
      }

      const last = points[points.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
      ctx.restore();
    }

    /* ---------------- Fast Tolerance Flood Fill ---------------- */
    _hexToRgba(hex) {
      const clean = hex.replace('#', '');
      const bigint = parseInt(clean, 16);
      return [
        (bigint >> 16) & 255,
        (bigint >> 8) & 255,
        bigint & 255,
        255
      ];
    }

    _floodFill(rawX, rawY, fillHex) {
      const x0 = Math.max(0, Math.min(LOGICAL_WIDTH - 1, Math.round(rawX)));
      const y0 = Math.max(0, Math.min(LOGICAL_HEIGHT - 1, Math.round(rawY)));

      const img = this.ctx.getImageData(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
      const data = img.data;
      const [fr, fg, fb, fa] = this._hexToRgba(fillHex);

      const startOffset = (y0 * LOGICAL_WIDTH + x0) * 4;
      const sr = data[startOffset];
      const sg = data[startOffset + 1];
      const sb = data[startOffset + 2];

      // Already same color
      if (Math.abs(sr - fr) <= 4 && Math.abs(sg - fg) <= 4 && Math.abs(sb - fb) <= 4) {
        return;
      }

      const tolerance = 34;
      const visited = new Uint8Array(LOGICAL_WIDTH * LOGICAL_HEIGHT);
      const stack = new Int32Array(LOGICAL_WIDTH * LOGICAL_HEIGHT);
      let top = 0;

      const matchStart = (idx) => {
        const off = idx * 4;
        return (
          Math.abs(data[off] - sr) <= tolerance &&
          Math.abs(data[off + 1] - sg) <= tolerance &&
          Math.abs(data[off + 2] - sb) <= tolerance
        );
      };

      const startIdx = y0 * LOGICAL_WIDTH + x0;
      stack[top++] = startIdx;
      visited[startIdx] = 1;

      while (top > 0) {
        const idx = stack[--top];
        const off = idx * 4;
        data[off] = fr;
        data[off + 1] = fg;
        data[off + 2] = fb;
        data[off + 3] = fa;

        const x = idx % LOGICAL_WIDTH;
        const y = (idx - x) / LOGICAL_WIDTH;

        if (x > 0) {
          const left = idx - 1;
          if (!visited[left] && matchStart(left)) {
            visited[left] = 1;
            stack[top++] = left;
          }
        }
        if (x < LOGICAL_WIDTH - 1) {
          const right = idx + 1;
          if (!visited[right] && matchStart(right)) {
            visited[right] = 1;
            stack[top++] = right;
          }
        }
        if (y > 0) {
          const up = idx - LOGICAL_WIDTH;
          if (!visited[up] && matchStart(up)) {
            visited[up] = 1;
            stack[top++] = up;
          }
        }
        if (y < LOGICAL_HEIGHT - 1) {
          const down = idx + LOGICAL_WIDTH;
          if (!visited[down] && matchStart(down)) {
            visited[down] = 1;
            stack[top++] = down;
          }
        }
      }

      this.ctx.putImageData(img, 0, 0);
    }

    /* ---------------- Pointer Events ---------------- */
    _getLogicalPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
      const y = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
      return [
        Math.round(Math.max(0, Math.min(LOGICAL_WIDTH, x)) * 10) / 10,
        Math.round(Math.max(0, Math.min(LOGICAL_HEIGHT, y)) * 10) / 10
      ];
    }

    _bindPointerEvents() {
      this.canvas.addEventListener('pointerdown', (e) => {
        if (!this.interactive) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();

        const [x, y] = this._getLogicalPos(e);

        if (this.tool === 'fill') {
          const op = { kind: 'fill', color: this.color, x, y };
          this.ops.push(op);
          this._floodFill(x, y, this.color);
          if (this.onEmit) this.onEmit(op);
          return;
        }

        this.canvas.setPointerCapture(e.pointerId);
        this.activePointerId = e.pointerId;
        this.isDrawing = true;
        this.pendingPoints = [];

        this.currentStroke = {
          kind: 'stroke',
          tool: this.tool,
          color: this.color,
          size: this.tool === 'eraser' ? Math.max(this.brushSize * 1.8, 16) : this.brushSize,
          points: [[x, y]]
        };

        this._drawDot(x, y, this.currentStroke);

        if (this.onEmit) {
          this.onEmit({
            kind: 'stroke_start',
            tool: this.currentStroke.tool,
            color: this.currentStroke.color,
            size: this.currentStroke.size,
            x,
            y
          });
        }
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (!this.interactive || !this.isDrawing || e.pointerId !== this.activePointerId) return;
        e.preventDefault();

        const [x, y] = this._getLogicalPos(e);
        const pts = this.currentStroke.points;
        const last = pts[pts.length - 1];
        const dx = x - last[0];
        const dy = y - last[1];
        // Skip tiny jitter (< 2px)
        if (dx * dx + dy * dy < 4) return;

        const prevIdx = pts.length - 1;
        pts.push([x, y]);
        this.pendingPoints.push([x, y]);
        this._drawSegments(pts, Math.max(0, prevIdx - 1), this.currentStroke);

        this._scheduleFlush();
      });

      const finish = (e) => {
        if (!this.isDrawing || e.pointerId !== this.activePointerId) return;
        this._finishLocalStroke();
      };

      this.canvas.addEventListener('pointerup', finish);
      this.canvas.addEventListener('pointercancel', finish);
    }

    _scheduleFlush() {
      if (this.flushTimer) return;
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this._flushPendingPoints();
      }, 32);
    }

    _flushPendingPoints() {
      if (this.pendingPoints.length === 0) return;
      const batch = this.pendingPoints;
      this.pendingPoints = [];
      if (this.onEmit) {
        this.onEmit({ kind: 'stroke_points', points: batch });
      }
    }

    _finishLocalStroke() {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      this._flushPendingPoints();
      if (this.currentStroke) {
        this.ops.push(this.currentStroke);
        this.currentStroke = null;
        if (this.onEmit) {
          this.onEmit({ kind: 'stroke_end' });
        }
      }
      this.isDrawing = false;
      this.activePointerId = null;
    }

    /* ---------------- Toolbar Builder ---------------- */
    _buildToolbar() {
      const tb = this.toolbarEl;
      tb.innerHTML = '';

      // 1. Color swatches
      const colorGroup = document.createElement('div');
      colorGroup.className = 'toolbar-group';
      COLORS.forEach((hex) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-swatch' + (hex === this.color ? ' active' : '');
        btn.style.backgroundColor = hex;
        btn.title = hex;
        btn.addEventListener('click', () => {
          this.color = hex;
          if (this.tool === 'eraser') {
            this._selectTool('pen');
          }
          colorGroup.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('active'));
          btn.classList.add('active');
        });
        colorGroup.appendChild(btn);
      });

      // 2. Tools
      const toolGroup = document.createElement('div');
      toolGroup.className = 'toolbar-group';

      const tools = [
        { id: 'pen', label: '✏️ 펜' },
        { id: 'fill', label: '🪣 채우기' },
        { id: 'eraser', label: '🧽 지우개' }
      ];
      this._toolBtns = {};
      tools.forEach((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tool-btn' + (t.id === this.tool ? ' active' : '');
        btn.textContent = t.label;
        btn.addEventListener('click', () => this._selectTool(t.id));
        this._toolBtns[t.id] = btn;
        toolGroup.appendChild(btn);
      });

      // 3. Brush sizes
      const sizeGroup = document.createElement('div');
      sizeGroup.className = 'toolbar-group';
      BRUSH_SIZES.forEach((b) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'size-btn' + (b.size === this.brushSize ? ' active' : '');
        btn.title = b.label;
        const dot = document.createElement('span');
        dot.className = 'size-dot';
        dot.style.width = b.dot + 'px';
        dot.style.height = b.dot + 'px';
        btn.appendChild(dot);
        btn.addEventListener('click', () => {
          this.brushSize = b.size;
          sizeGroup.querySelectorAll('.size-btn').forEach((el) => el.classList.remove('active'));
          btn.classList.add('active');
        });
        sizeGroup.appendChild(btn);
      });

      // 4. Undo & Clear
      const actionGroup = document.createElement('div');
      actionGroup.className = 'toolbar-group';

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'tool-btn';
      undoBtn.textContent = '↩️ 되돌리기';
      undoBtn.addEventListener('click', () => this.undo(true));

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'tool-btn';
      clearBtn.textContent = '🗑️ 전체 지우기';
      clearBtn.addEventListener('click', () => this.reset(true));

      actionGroup.appendChild(undoBtn);
      actionGroup.appendChild(clearBtn);

      tb.appendChild(colorGroup);
      tb.appendChild(toolGroup);
      tb.appendChild(sizeGroup);
      tb.appendChild(actionGroup);
    }

    _selectTool(id) {
      this.tool = id;
      Object.entries(this._toolBtns || {}).forEach(([k, btn]) => {
        btn.classList.toggle('active', k === id);
      });
    }
  }

  return {
    Board,
    LOGICAL_WIDTH,
    LOGICAL_HEIGHT
  };
})();
