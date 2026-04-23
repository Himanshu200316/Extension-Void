/**
 * The Message Void — Chrome Extension Popup
 *
 * Architecture:
 *   - Splash Screen: VOID pixel text with particle canvas, auto-transitions to app
 *   - State Machine: UI transitions (CONNECTED, DISCONNECTED, SENDING, RECEIVING, ERROR)
 *   - VoidAPI: Repository pattern for HTTP traffic
 *   - Retry Strategy: Exponential backoff for health checks
 *   - Heartbeat: Periodic health ping/pong
 *   - History Buffer: Last 5 messages in chrome.storage.local
 *   - Tab Controller: Send / Receive tab switching
 */

// ═══════════════════════════════════════════════════════════════════════════
// CONFIGURATION
// ═══════════════════════════════════════════════════════════════════════════

const CONFIG = {
  // ── Backend URL — update this after deploying to Render ──────────────
  API_URL: 'https://the-message-void.onrender.com',
  HEARTBEAT_INTERVAL_MS: 10_000,
  MAX_RETRIES: 5,
  BASE_DELAY_MS: 1_000,
  HISTORY_LIMIT: 5,
  TOAST_DURATION_MS: 3_000,
  SPLASH_DURATION_MS: 3_200,
};

// ═══════════════════════════════════════════════════════════════════════════
// SPLASH SCREEN — Particle canvas + VOID reveal
// ═══════════════════════════════════════════════════════════════════════════

class SplashController {
  #canvas;
  #ctx;
  #particles = [];
  #animFrameId = null;
  #onComplete;

  constructor(onComplete) {
    this.#onComplete = onComplete;
  }

  init() {
    this.#canvas = document.getElementById('splash-particles');
    if (!this.#canvas) return this.#finish();

    this.#canvas.width = 400;
    this.#canvas.height = 560;
    this.#ctx = this.#canvas.getContext('2d');

    // Spawn pixel embers spread across the entire screen
    for (let i = 0; i < 100; i++) {
      this.#particles.push(this.#createEmber(true));
    }

    this.#animate();

    // After splash duration, fade out and load app
    setTimeout(() => this.#finish(), CONFIG.SPLASH_DURATION_MS);
  }

  #createEmber(initialSpread = false) {
    // Spread across the full width
    const x = Math.random() * 400;

    // Initial: spread everywhere. Respawn: from bottom edge
    const y = initialSpread
      ? Math.random() * 560
      : 560 + Math.random() * 30;

    // Pixel size — snapped to whole numbers for crisp pixel look
    const size = Math.floor(Math.random() * 3) + 2; // 2px, 3px, or 4px squares

    // Purple palette — harsh, saturated purples
    const variant = Math.random();
    let r, g, b;
    if (variant < 0.4) {
      // Electric violet
      r = 130 + Math.floor(Math.random() * 30);
      g = 0;
      b = 220 + Math.floor(Math.random() * 35);
    } else if (variant < 0.7) {
      // Deep magenta-purple
      r = 170 + Math.floor(Math.random() * 40);
      g = 0;
      b = 190 + Math.floor(Math.random() * 50);
    } else if (variant < 0.9) {
      // Hot bright purple
      r = 200 + Math.floor(Math.random() * 30);
      g = 20 + Math.floor(Math.random() * 20);
      b = 255;
    } else {
      // Dim deep purple (background depth)
      r = 60 + Math.floor(Math.random() * 30);
      g = 0;
      b = 120 + Math.floor(Math.random() * 40);
    }

    return {
      x: Math.floor(x),   // Snap to pixel grid
      y: Math.floor(y),
      size,
      speedY: -(Math.random() * 0.8 + 0.2), // Rise upward
      // Life & flicker
      life: 1.0,
      decay: Math.random() * 0.003 + 0.001,
      flickerSpeed: Math.random() * 6 + 3,
      flickerPhase: Math.random() * Math.PI * 2,
      // Color
      r, g, b,
      maxOpacity: Math.random() * 0.7 + 0.2,
    };
  }

  #animate() {
    const ctx = this.#ctx;

    // Clear with slight trail for upward streaking effect
    ctx.fillStyle = 'rgba(5, 5, 8, 0.12)';
    ctx.fillRect(0, 0, 400, 560);

    const time = Date.now() * 0.001;

    for (let i = this.#particles.length - 1; i >= 0; i--) {
      const p = this.#particles[i];

      // Rise upward
      p.y += p.speedY;

      // Decay
      p.life -= p.decay;

      // Dead or off-screen → respawn from bottom at random X
      if (p.life <= 0 || p.y < -10) {
        this.#particles[i] = this.#createEmber(false);
        continue;
      }

      // Flicker
      const flicker = Math.sin(time * p.flickerSpeed + p.flickerPhase) * 0.35 + 0.65;
      const alpha = p.life * p.maxOpacity * flicker;

      // Snap position to pixel grid for crisp look
      const px = Math.floor(p.x);
      const py = Math.floor(p.y);

      // Faint glow square behind (larger, dimmer)
      const glowSize = p.size + 2;
      ctx.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${(alpha * 0.2).toFixed(3)})`;
      ctx.fillRect(px - 1, py - 1, glowSize, glowSize);

      // Bright pixel core (sharp square)
      ctx.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${alpha.toFixed(3)})`;
      ctx.fillRect(px, py, p.size, p.size);
    }

    this.#animFrameId = requestAnimationFrame(() => this.#animate());
  }

  #finish() {
    const splash = document.getElementById('splash-screen');
    const app = document.getElementById('app-container');

    if (splash) splash.classList.add('fade-out');
    if (app) app.classList.add('visible');

    // Cleanup canvas after fade
    setTimeout(() => {
      if (this.#animFrameId) cancelAnimationFrame(this.#animFrameId);
      if (splash) splash.style.display = 'none';
      this.#onComplete();
    }, 800);
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// TAB CONTROLLER
// ═══════════════════════════════════════════════════════════════════════════

class TabController {
  #tabs;
  #panels;

  constructor() {
    this.#tabs = document.querySelectorAll('.tab-btn');
    this.#panels = document.querySelectorAll('.tab-panel');
  }

  init() {
    this.#tabs.forEach(tab => {
      tab.addEventListener('click', () => this.#switchTo(tab.dataset.tab));
    });
  }

  #switchTo(tabName) {
    // Update tab buttons
    this.#tabs.forEach(t => t.classList.remove('active'));
    const activeTab = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
    if (activeTab) activeTab.classList.add('active');

    // Update panels
    this.#panels.forEach(p => p.classList.remove('active'));
    const activePanel = document.getElementById(`panel-${tabName}`);
    if (activePanel) activePanel.classList.add('active');
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// STATE MACHINE
// ═══════════════════════════════════════════════════════════════════════════

const STATES = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  CONNECTED:    'CONNECTED',
  SENDING:      'SENDING',
  RECEIVING:    'RECEIVING',
  ERROR:        'ERROR',
});

const TRANSITIONS = Object.freeze({
  [STATES.DISCONNECTED]: [STATES.CONNECTED],
  [STATES.CONNECTED]:    [STATES.SENDING, STATES.RECEIVING, STATES.DISCONNECTED],
  [STATES.SENDING]:      [STATES.CONNECTED, STATES.ERROR],
  [STATES.RECEIVING]:    [STATES.CONNECTED, STATES.ERROR],
  [STATES.ERROR]:        [STATES.CONNECTED, STATES.DISCONNECTED],
});

class StateMachine {
  #state = STATES.DISCONNECTED;
  #listeners = [];

  get state() { return this.#state; }

  canTransition(nextState) {
    return TRANSITIONS[this.#state]?.includes(nextState) ?? false;
  }

  transition(nextState) {
    if (!this.canTransition(nextState)) {
      console.warn(`[StateMachine] Invalid transition: ${this.#state} → ${nextState}`);
      return false;
    }
    const prev = this.#state;
    this.#state = nextState;
    this.#listeners.forEach(fn => fn(nextState, prev));
    return true;
  }

  onChange(listener) {
    this.#listeners.push(listener);
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// VOID API — Repository Pattern
// ═══════════════════════════════════════════════════════════════════════════

class VoidAPI {
  #baseUrl;

  constructor(baseUrl) {
    this.#baseUrl = baseUrl;
  }

  async dropMessage(content) {
    const response = await fetch(`${this.#baseUrl}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new APIError(response.status, err.detail || err.message || 'Failed to drop message');
    }
    return await response.json();
  }

  async popMessage() {
    const response = await fetch(`${this.#baseUrl}/void`, {
      method: 'DELETE',
    });

    // 204 = void is empty
    if (response.status === 204) {
      return { message: 'The void is empty' };
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new APIError(response.status, err.detail || err.message || 'Failed to pop message');
    }

    return await response.json();
  }

  async healthCheck() {
    const response = await fetch(`${this.#baseUrl}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      throw new APIError(response.status, 'Health check failed');
    }
    return await response.json();
  }
}

class APIError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'APIError';
    this.status = status;
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// EXPONENTIAL BACKOFF RETRY
// ═══════════════════════════════════════════════════════════════════════════

async function withRetry(fn, { maxRetries = CONFIG.MAX_RETRIES, baseDelay = CONFIG.BASE_DELAY_MS } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === maxRetries) throw err;
      const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 500;
      console.log(`[Retry] Attempt ${attempt + 1}/${maxRetries} failed. Retrying in ${Math.round(delay)}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// HISTORY BUFFER — chrome.storage.local
// ═══════════════════════════════════════════════════════════════════════════

class HistoryBuffer {
  static #KEY = 'void_history';

  static async load() {
    try {
      const result = await chrome.storage.local.get(this.#KEY);
      return result[this.#KEY] || [];
    } catch {
      // Fallback for non-extension context (dev/testing)
      const raw = localStorage.getItem(this.#KEY);
      return raw ? JSON.parse(raw) : [];
    }
  }

  static async save(history) {
    try {
      await chrome.storage.local.set({ [this.#KEY]: history });
    } catch {
      localStorage.setItem(this.#KEY, JSON.stringify(history));
    }
  }

  static async push(message) {
    const history = await this.load();
    history.unshift({
      id: message.id,
      content: message.content,
      poppedAt: Date.now(),
      createdAt: message.created_at,
    });
    const trimmed = history.slice(0, CONFIG.HISTORY_LIMIT);
    await this.save(trimmed);
    return trimmed;
  }

  static async clear() {
    await this.save([]);
    return [];
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// TOAST NOTIFICATION SYSTEM
// ═══════════════════════════════════════════════════════════════════════════

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const iconMap = { success: '✓', error: '✗', info: 'ℹ', warning: '⚠' };

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span style="margin-right:6px">${iconMap[type] || iconMap.info}</span>${escapeHtml(message)}`;

  container.appendChild(toast);

  // Animate in
  requestAnimationFrame(() => {
    toast.classList.add('show');
  });

  // Animate out & remove
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, CONFIG.TOAST_DURATION_MS);
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}


// ═══════════════════════════════════════════════════════════════════════════
// UI CONTROLLER
// ═══════════════════════════════════════════════════════════════════════════

class UIController {
  #sm;
  #api;
  #heartbeatTimer = null;

  // DOM refs
  #els = {};

  constructor(stateMachine, api) {
    this.#sm = stateMachine;
    this.#api = api;
  }

  async init() {
    this.#cacheElements();
    this.#bindEvents();
    this.#sm.onChange((next, prev) => this.#onStateChange(next, prev));

    // Load history
    await this.#renderHistory();

    // Start heartbeat (with retry)
    await this.#startHeartbeat();
  }

  #cacheElements() {
    const ids = [
      'status-pill', 'status-dot', 'status-label',
      'message-input', 'char-count',
      'drop-btn', 'drop-btn-text', 'drop-btn-loading',
      'pop-btn', 'pop-btn-text', 'pop-btn-loading',
      'popped-message', 'popped-content', 'popped-time', 'popped-id',
      'void-empty',
      'history-list', 'history-empty', 'history-count',
      'footer-dot', 'footer-label',
    ];
    ids.forEach(id => {
      this.#els[id] = document.getElementById(id);
    });
  }

  #bindEvents() {
    // Textarea → character count + button enable
    this.#els['message-input'].addEventListener('input', (e) => {
      const len = e.target.value.length;
      this.#els['char-count'].textContent = len;
      this.#updateDropButton();
    });

    // Drop button
    this.#els['drop-btn'].addEventListener('click', () => this.#handleDrop());

    // Pop button
    this.#els['pop-btn'].addEventListener('click', () => this.#handlePop());

    // Enter key (Ctrl+Enter to drop)
    this.#els['message-input'].addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.#handleDrop();
      }
    });
  }

  // ─── State Change Handler ────────────────────────────────────────────
  #onStateChange(state, _prev) {
    this.#updateStatusPill(state);
    this.#updateDropButton();
    this.#updatePopButton();
    this.#updateFooter(state);
  }

  #updateStatusPill(state) {
    const pill = this.#els['status-pill'];
    const label = this.#els['status-label'];
    if (!pill || !label) return;

    pill.classList.remove('online', 'error');

    if (state === STATES.CONNECTED || state === STATES.SENDING || state === STATES.RECEIVING) {
      pill.classList.add('online');
      label.textContent = 'ONLINE';
    } else if (state === STATES.ERROR) {
      pill.classList.add('error');
      label.textContent = 'ERROR';
    } else {
      label.textContent = 'OFFLINE';
    }
  }

  #updateDropButton() {
    const btn = this.#els['drop-btn'];
    const hasText = this.#els['message-input'].value.trim().length > 0;
    const isReady = this.#sm.state === STATES.CONNECTED;
    btn.disabled = !(hasText && isReady);
  }

  #updatePopButton() {
    const btn = this.#els['pop-btn'];
    btn.disabled = this.#sm.state !== STATES.CONNECTED;
  }

  #updateFooter(state) {
    const dot = this.#els['footer-dot'];
    const label = this.#els['footer-label'];
    if (!dot || !label) return;

    dot.classList.remove('active', 'error');

    if (state === STATES.CONNECTED || state === STATES.SENDING || state === STATES.RECEIVING) {
      dot.classList.add('active');
      label.textContent = 'LINKED';
    } else if (state === STATES.ERROR) {
      dot.classList.add('error');
      label.textContent = 'ERROR';
    } else {
      label.textContent = 'NO SIGNAL';
    }
  }

  // ─── Heartbeat ───────────────────────────────────────────────────────
  async #startHeartbeat() {
    // Initial health check with retry
    try {
      await withRetry(() => this.#api.healthCheck(), { maxRetries: 3, baseDelay: 500 });
      this.#sm.transition(STATES.CONNECTED);
    } catch {
      // Stay disconnected
      console.warn('[Heartbeat] Initial health check failed');
    }

    // Periodic heartbeat
    this.#heartbeatTimer = setInterval(async () => {
      try {
        await this.#api.healthCheck();
        if (this.#sm.state === STATES.DISCONNECTED || this.#sm.state === STATES.ERROR) {
          this.#sm.transition(STATES.CONNECTED);
        }
      } catch {
        if (this.#sm.state === STATES.CONNECTED) {
          this.#sm.transition(STATES.DISCONNECTED);
        }
      }
    }, CONFIG.HEARTBEAT_INTERVAL_MS);
  }

  // ─── Drop Handler ────────────────────────────────────────────────────
  async #handleDrop() {
    const input = this.#els['message-input'];
    const content = input.value.trim();
    if (!content || !this.#sm.canTransition(STATES.SENDING)) return;

    this.#sm.transition(STATES.SENDING);
    this.#setDropLoading(true);

    try {
      const result = await this.#api.dropMessage(content);
      input.value = '';
      this.#els['char-count'].textContent = '0';
      showToast('Message dropped into the void', 'success');
      this.#sm.transition(STATES.CONNECTED);
    } catch (err) {
      console.error('[Drop]', err);
      const msg = err.status === 429 ? 'Rate limit exceeded. Slow down.' : (err.message || 'Failed to drop');
      showToast(msg, 'error');
      this.#sm.transition(STATES.ERROR);
      // Auto-recover
      setTimeout(() => {
        if (this.#sm.state === STATES.ERROR) {
          this.#sm.transition(STATES.CONNECTED);
        }
      }, 2000);
    } finally {
      this.#setDropLoading(false);
    }
  }

  #setDropLoading(loading) {
    this.#els['drop-btn-text'].classList.toggle('hidden', loading);
    this.#els['drop-btn-loading'].classList.toggle('hidden', !loading);
    this.#els['drop-btn'].disabled = loading;
  }

  // ─── Pop Handler ─────────────────────────────────────────────────────
  async #handlePop() {
    if (!this.#sm.canTransition(STATES.RECEIVING)) return;

    this.#sm.transition(STATES.RECEIVING);
    this.#setPopLoading(true);

    // Hide previous results
    this.#els['popped-message'].classList.add('hidden');
    this.#els['void-empty'].classList.add('hidden');

    try {
      const result = await this.#api.popMessage();

      if (!result || result.message === 'The void is empty') {
        // Void is empty
        this.#els['void-empty'].classList.remove('hidden');
        showToast('The void is empty', 'info');
      } else {
        // Show popped message
        this.#els['popped-content'].textContent = result.content;
        this.#els['popped-time'].textContent = new Date(result.created_at).toLocaleTimeString();
        this.#els['popped-id'].textContent = result.id?.slice(0, 8) + '...';
        this.#els['popped-message'].classList.remove('hidden');

        // Save to history
        const history = await HistoryBuffer.push(result);
        this.#renderHistoryList(history);

        showToast('Transmission intercepted', 'success');
      }

      this.#sm.transition(STATES.CONNECTED);
    } catch (err) {
      console.error('[Pop]', err);
      const msg = err.status === 429 ? 'Rate limit exceeded. Slow down.' : (err.message || 'Failed to pop');
      showToast(msg, 'error');
      this.#sm.transition(STATES.ERROR);
      setTimeout(() => {
        if (this.#sm.state === STATES.ERROR) {
          this.#sm.transition(STATES.CONNECTED);
        }
      }, 2000);
    } finally {
      this.#setPopLoading(false);
    }
  }

  #setPopLoading(loading) {
    this.#els['pop-btn-text'].classList.toggle('hidden', loading);
    this.#els['pop-btn-loading'].classList.toggle('hidden', !loading);
    this.#els['pop-btn'].disabled = loading;
  }

  // ─── History Rendering ───────────────────────────────────────────────
  async #renderHistory() {
    const history = await HistoryBuffer.load();
    this.#renderHistoryList(history);
  }

  #renderHistoryList(history) {
    const list = this.#els['history-list'];
    const empty = this.#els['history-empty'];
    const count = this.#els['history-count'];

    count.textContent = `${history.length} / ${CONFIG.HISTORY_LIMIT}`;

    if (history.length === 0) {
      empty.classList.remove('hidden');
      Array.from(list.children).forEach(child => {
        if (child.id !== 'history-empty') child.remove();
      });
      return;
    }

    empty.classList.add('hidden');

    // Clear and re-render
    Array.from(list.children).forEach(child => {
      if (child.id !== 'history-empty') child.remove();
    });

    history.forEach((item, index) => {
      const el = document.createElement('div');
      el.className = 'history-item';
      el.style.animationDelay = `${index * 50}ms`;

      const truncated = item.content.length > 60
        ? item.content.slice(0, 60) + '…'
        : item.content;

      const timeAgo = this.#timeAgo(item.poppedAt);

      el.innerHTML = `
        <p>${escapeHtml(truncated)}</p>
        <div class="meta">
          <span>${timeAgo}</span>
          <span>${item.id?.slice(0, 8) || '—'}...</span>
        </div>
      `;

      list.insertBefore(el, empty);
    });
  }

  #timeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// INITIALIZATION
// ═══════════════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', () => {
  const splash = new SplashController(() => {
    // After splash finishes, boot the app
    const stateMachine = new StateMachine();
    const api = new VoidAPI(CONFIG.API_URL);
    const tabs = new TabController();
    const ui = new UIController(stateMachine, api);

    tabs.init();
    ui.init();

    console.log('[Void] Extension initialized');
  });

  splash.init();
});
