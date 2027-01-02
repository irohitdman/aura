// Universal Picture-in-Picture manager: rounded Arc-style Video PiP + floating Audio Mini-Player.
const path = require('path');
const { BaseWindow, BrowserWindow, WebContentsView, screen } = require('electron');

// Known platforms where real consumed media (videos, movies, episodes, songs, podcasts) plays.
const VIDEO_PLATFORM_RE = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|netflix\.com|primevideo\.com|amazon\.(com|co\.uk|in|de|fr|jp)|disneyplus\.com|hotstar\.com|jiocinema\.com|max\.com|hbomax\.com|hulu\.com|tv\.apple\.com|paramountplus\.com|peacocktv\.com|twitch\.tv|kick\.com|dailymotion\.com|plex\.tv|crunchyroll\.com|funimation\.com|bilibili\.com|ted\.com|loom\.com|wistia\.(com|net)|vidyard\.com|rumble\.com|mubi\.com|criterionchannel\.com|nebula\.tv|curiositystream\.com|coursera\.org|udemy\.com|skillshare\.com|masterclass\.com|sonyliv\.com|zee5\.com|aha\.video|viki\.com|tubitv\.com|pluto\.tv|kanopy\.com|dropout\.tv|patreon\.com|x\.com|twitter\.com|reddit\.com|facebook\.com|fb\.watch|instagram\.com|tiktok\.com|music\.youtube\.com|arte\.tv|bbc\.co\.uk|itv\.com|channel4\.com)$/i;
const AUDIO_PLATFORM_RE = /(^|\.)(open\.spotify\.com|spotify\.com|music\.apple\.com|music\.youtube\.com|soundcloud\.com|tidal\.com|deezer\.com|bandcamp\.com|music\.amazon\.(com|co\.uk|in|de|fr|jp)|jiosaavn\.com|gaana\.com|wynk\.in|pandora\.com|qobuz\.com|pocketcasts\.com|overcast\.fm|podcasts\.apple\.com|mixcloud\.com|audible\.(com|co\.uk|in)|iheart\.com|tunein\.com|radio\.garden|nts\.live|soma\.fm|kcrw\.com|npr\.org|podbean\.com|transistor\.fm|buzzsprout\.com|castbox\.fm|audiomack\.com|anghami\.com|boomplay\.com)$/i;

const VIDEO_PLATFORM_SRC = VIDEO_PLATFORM_RE.toString();
const AUDIO_PLATFORM_SRC = AUDIO_PLATFORM_RE.toString();

const MEDIA_ENTER_JS = `(() => {
  const VIDEO_PLATFORM_RE = ${VIDEO_PLATFORM_SRC};
  const AUDIO_PLATFORM_RE = ${AUDIO_PLATFORM_SRC};
  const host = (location.hostname || '').toLowerCase();
  const isVideoPlatform = VIDEO_PLATFORM_RE.test(host);
  const isAudioPlatform = AUDIO_PLATFORM_RE.test(host);
  const isAmazonVideo = /(^|\\.)amazon\\./i.test(host) && /\\/(gp\\/video|dp\\/|video)/i.test(location.pathname || '');
  const isPlatformVideo = isVideoPlatform && (!/(^|\\.)amazon\\./i.test(host) || isAmazonVideo);

  const BG_NAME_RE = /(^|[\\s_-])(hero|bg|background|ambient|backdrop|banner|splash|cover-video|video-bg|bg-video|loop-video|reel-bg|masthead-bg|decorative)([\\s_-]|$)/i;
  const PLAYER_NAME_RE = /(video-js|vjs-|plyr|jwplayer|shaka|vidstack|bitmovin|flowplayer|html5-video-player|movie_player|watch-player|player-container|video-player|media-player|ak-player|clappr|hls-player)/i;

  function isDecorative(v) {
    if (v.getAttribute('aria-hidden') === 'true' || v.getAttribute('role') === 'presentation' || v.getAttribute('role') === 'none') return true;
    const vs = getComputedStyle(v);
    if (vs.visibility === 'hidden' || vs.display === 'none' || Number(vs.opacity) < 0.15) return true;
    if (v.hasAttribute('muted') && (v.muted || v.volume === 0)) return true;
    if (!v.controls && vs.pointerEvents === 'none') return true;
    let el = v;
    for (let i = 0; i < 6 && el && el !== document.body && el !== document.documentElement; i++) {
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return true;
      const ident = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).trim();
      if (ident && !PLAYER_NAME_RE.test(ident) && BG_NAME_RE.test(ident)) {
        if (!v.controls && !isPlatformVideo) return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function hasPlayerContext(v) {
    if (v.controls) return true;
    let el = v;
    for (let i = 0; i < 6 && el && el !== document.body && el !== document.documentElement; i++) {
      const ident = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).trim();
      if (ident && PLAYER_NAME_RE.test(ident)) return true;
      el = el.parentElement;
    }
    return false;
  }

  const ms = navigator.mediaSession && navigator.mediaSession.metadata;
  const msState = (navigator.mediaSession && navigator.mediaSession.playbackState) || 'none';

  // Clear previous marker before choosing the current candidate.
  document.querySelectorAll('video[data-aura-pip-video="1"]').forEach(el => el.removeAttribute('data-aura-pip-video'));

  const vids = [...document.querySelectorAll('video')].filter(v => {
    if (v.paused || v.ended || v.readyState < 2) return false;
    if (v.disablePictureInPicture) return false;
    // Reject silent / muted videos everywhere (blocks hero loops, hover previews, Spotify Canvas).
    if (v.muted || v.volume === 0) return false;
    const vw = v.videoWidth || 0, vh = v.videoHeight || 0;
    const rect = v.getBoundingClientRect();
    const rw = rect.width || v.clientWidth || 0;
    const rh = rect.height || v.clientHeight || 0;
    const dur = v.duration;
    const isLive = dur === Infinity;

    if (isPlatformVideo) {
      // On known video platforms: still skip tiny hover thumbnails and <15s preview clips.
      if (vw < 320 || vh < 180 || rw < 180 || rh < 100) return false;
      if (!isLive && (!Number.isFinite(dur) || dur < 15)) return false;
      if (v.loop && !isLive && dur < 60 && !v.controls) return false;
      return !isDecorative(v);
    }

    // On general websites: be strict so hero/background/promo/loop videos NEVER trigger PiP.
    if (v.loop) return false;
    if (vw < 400 || vh < 225 || rw < 280 || rh < 158) return false;
    if (!isLive && (!Number.isFinite(dur) || dur < 30)) return false;
    if (isDecorative(v)) return false;
    if (!hasPlayerContext(v) && msState !== 'playing') return false;
    return true;
  });

  if (vids.length) {
    const v = vids.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return (rb.width * rb.height) - (ra.width * ra.height);
    })[0];
    v.setAttribute('data-aura-pip-video', '1');
    const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
    return {
      kind: 'video',
      host,
      aspect: Math.max(9 / 16, Math.min(21 / 9, vw / vh)),
      playing: !v.paused && !v.ended,
      progress: v.duration > 0 && Number.isFinite(v.duration) ? v.currentTime / v.duration : 0
    };
  }

  // Audio mini-player: ONLY for real music / podcast / audio streaming platforms.
  // Never pop open PiP for arbitrary website audio effects, voice notes, or ambient loops.
  if (!isAudioPlatform) return null;
  if (msState === 'paused') return null;

  const allAudio = [...document.querySelectorAll('audio')];
  const playingAudio = allAudio.filter(a => !a.paused && !a.ended && !a.muted && a.volume > 0);
  const allMedia = [...document.querySelectorAll('audio, video')];
  const playingMedia = allMedia.filter(m => !m.paused && !m.ended && !m.muted && m.volume > 0 && (m.tagName === 'AUDIO' || m.readyState >= 2));
  if (allMedia.length > 0 && playingMedia.length === 0) return null;

  const hasActiveAudio = playingAudio.length > 0 || playingMedia.length > 0 || msState === 'playing';
  if (!hasActiveAudio) return null;

  const arts = ms && Array.isArray(ms.artwork) ? ms.artwork : [];
  const artwork = arts.length ? arts[arts.length - 1].src : '';
  return {
    kind: 'audio',
    hasMedia: hasActiveAudio,
    allowAudibleFallback: allMedia.length === 0 && msState !== 'paused',
    title: (ms && ms.title) || document.title || '',
    artist: (ms && ms.artist) || location.hostname.replace(/^www\\./, ''),
    artwork
  };
})()`;

const VIDEO_PIP_ENTER_CSS_JS = `(() => {
  const v = document.querySelector('video[data-aura-pip-video="1"]');
  if (!v || v.readyState < 2 || v.videoWidth <= 0) return false;
  let st = document.getElementById('__aura_pip_style__');
  if (!st) {
    st = document.createElement('style');
    st.id = '__aura_pip_style__';
    st.textContent = 'html,body{overflow:hidden!important;background:#000!important;}body *{visibility:hidden!important;}video[data-aura-pip-video="1"]{visibility:visible!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;margin:0!important;padding:0!important;object-fit:contain!important;z-index:2147483647!important;background:#000!important;transform:none!important;}';
    (document.head || document.documentElement).appendChild(st);
  }
  let el = v.parentElement;
  while (el && el !== document.documentElement) {
    if (!el.hasAttribute('data-aura-pip-prev')) {
      el.setAttribute('data-aura-pip-prev', el.getAttribute('style') || '');
    }
    el.style.setProperty('transform', 'none', 'important');
    el.style.setProperty('filter', 'none', 'important');
    el.style.setProperty('perspective', 'none', 'important');
    el.style.setProperty('contain', 'none', 'important');
    el.style.setProperty('clip-path', 'none', 'important');
    el.style.setProperty('overflow', 'visible', 'important');
    el = el.parentElement;
  }
  return true;
})()`;

const VIDEO_PIP_EXIT_CSS_JS = `(() => {
  const st = document.getElementById('__aura_pip_style__');
  if (st) st.remove();
  document.querySelectorAll('[data-aura-pip-video]').forEach(el => el.removeAttribute('data-aura-pip-video'));
  document.querySelectorAll('[data-aura-pip-prev]').forEach(el => {
    const prev = el.getAttribute('data-aura-pip-prev');
    el.removeAttribute('data-aura-pip-prev');
    if (prev) el.setAttribute('style', prev);
    else el.removeAttribute('style');
  });
})()`;

const VIDEO_PIP_PROGRESS_JS = `(() => {
  const v = document.querySelector('video[data-aura-pip-video="1"]') || [...document.querySelectorAll('video')].find(x => x.readyState >= 1);
  if (!v) return null;
  return {
    playing: !v.paused && !v.ended,
    progress: v.duration > 0 ? Math.max(0, Math.min(1, v.currentTime / v.duration)) : 0
  };
})()`;

const EXIT_VIDEO_PIP_JS = VIDEO_PIP_EXIT_CSS_JS;

function mediaControlJs(action) {
  return `(async () => {
    const act = ${JSON.stringify(action)};
    const clickFirst = (sels) => {
      for (const s of sels) {
        const el = document.querySelector(s);
        if (el) {
          const label = ((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '')).toLowerCase();
          const wasPause = label.includes('pause') || label.includes('stop');
          el.click();
          return { clicked: true, playing: !wasPause };
        }
      }
      return { clicked: false };
    };
    if (act.startsWith('seek:')) {
      const ratio = Math.max(0, Math.min(1, Number(act.slice(5)) || 0));
      const v = document.querySelector('video[data-aura-pip-video="1"]') || [...document.querySelectorAll('video')].find(x => x.duration > 0);
      if (v && v.duration > 0) {
        v.currentTime = v.duration * ratio;
        return { handled: true, progress: ratio, playing: !v.paused && !v.ended };
      }
      return { handled: false };
    }
    if (act === 'playpause') {
      const allMedia = [...document.querySelectorAll('audio, video')];
      const activeMedia = allMedia.filter(m => !m.paused && !m.ended);
      if (activeMedia.length) {
        activeMedia.forEach(m => {
          try {
            m.setAttribute('data-aura-pip-media', '1');
            m.pause();
          } catch (e) {}
        });
        return { handled: true, playing: false };
      }
      const marked = [...document.querySelectorAll('audio[data-aura-pip-media="1"], video[data-aura-pip-media="1"]')];
      const candidates = marked.length
        ? marked
        : allMedia.filter(m => m.readyState >= 1 || m.currentSrc || m.src).slice(0, 1);
      if (candidates.length) {
        for (const m of candidates) {
          try { await m.play(); } catch (e) {}
        }
        const nowPlaying = candidates.some(m => !m.paused && !m.ended);
        if (nowPlaying) return { handled: true, playing: true };
      }
      const btnRes = clickFirst([
        '[data-testid="control-button-playpause"]',
        '[data-testid*="play" i]',
        '[data-testid*="pause" i]',
        '.ytp-play-button',
        'button[aria-label*="Pause" i]',
        'button[aria-label*="Play" i]',
        'button[title*="Pause" i]',
        'button[title*="Play" i]',
        '[role="button"][aria-label*="Pause" i]',
        '[role="button"][aria-label*="Play" i]',
        '[class*="play-pause" i]',
        '[class*="playPause" i]'
      ]);
      if (btnRes.clicked) return { handled: true, playing: btnRes.playing };
      return { handled: false };
    }
    if (act === 'prev') {
      const r = clickFirst(['[data-testid="control-button-skip-back"]', '.ytp-prev-button', 'button[aria-label*="Previous" i]']);
      return { handled: r.clicked };
    }
    if (act === 'next') {
      const r = clickFirst(['[data-testid="control-button-skip-forward"]', '.ytp-next-button', 'button[aria-label*="Next" i]']);
      return { handled: r.clicked };
    }
    return { handled: false };
  })()`;
}

class PipManager {
  constructor({ onFocusTab, onDetachTab, onRestoreTab }) {
    this.onFocusTab = onFocusTab;
    this.onDetachTab = onDetachTab;
    this.onRestoreTab = onRestoreTab;
    this.pipWin = null;
    this.overlayView = null;
    this.tab = null;
    this.kind = null;
    this.progressTimer = null;
    this.entering = false;
  }

  async enterOnBlur(tabs, activeId, shouldContinue = () => true) {
    if (!tabs || !tabs.size || this.pipWin || this.entering) return;
    this.entering = true;
    try {
      // Only consider tabs that are actually outputting audio (ignores muted hero/autoplay videos).
      const candidates = [];
      const active = activeId ? tabs.get(activeId) : null;
      const isEligibleTab = (t) => {
        if (!t || !t.audible || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return false;
        const u = (t.view.webContents.getURL && t.view.webContents.getURL()) || '';
        return /^https?:/i.test(u);
      };
      if (isEligibleTab(active)) candidates.push(active);
      for (const t of tabs.values()) {
        if (t !== active && isEligibleTab(t)) candidates.push(t);
      }
      if (!candidates.length) return;

      let chosenVideo = null;
      let chosenAudio = null;
      for (const t of candidates) {
        let res = null;
        try {
          res = await t.view.webContents.executeJavaScript(MEDIA_ENTER_JS, true);
        } catch (e) { res = null; }
        if (!shouldContinue() || this.pipWin) return;
        if (!res) continue;
        if (res.kind === 'video') {
          chosenVideo = { target: t, res };
          break;
        }
        if (!chosenAudio && res.kind === 'audio' && (res.hasMedia || res.allowAudibleFallback)) {
          chosenAudio = { target: t, res };
        }
      }

      if (chosenVideo) {
        this.tab = chosenVideo.target;
        this.kind = 'video';
        this.closeAudioWindow();
        await this.openVideoWindow(chosenVideo.target, chosenVideo.res, shouldContinue);
        return;
      }

      if (chosenAudio) {
        const { target, res } = chosenAudio;
        this.tab = target;
        this.kind = 'audio';
        this.openAudioWindow({
          title: res.title || (target.item && target.item.title) || target.view.webContents.getTitle() || 'Playing',
          artist: res.artist || '',
          artwork: res.artwork || (target.item && target.item.fav) || '',
          playing: true
        });
      }
    } finally {
      this.entering = false;
    }
  }

  _floatWindow(win) {
    if (!win || win.isDestroyed()) return;
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }

  _activeWorkArea() {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    } catch (_) {
      return screen.getPrimaryDisplay().workArea;
    }
  }

  async openVideoWindow(target, meta, shouldContinue = () => true) {
    if (this.pipWin && !this.pipWin.isDestroyed()) return;
    await target.view.webContents.executeJavaScript(VIDEO_PIP_ENTER_CSS_JS, true).catch(() => {});
    if (!shouldContinue() || target.view.webContents.isDestroyed()) {
      await target.view.webContents.executeJavaScript(VIDEO_PIP_EXIT_CSS_JS, true).catch(() => {});
      this.tab = null;
      this.kind = null;
      return;
    }

    const wa = this._activeWorkArea();
    const aspect = (meta && meta.aspect && Number.isFinite(meta.aspect)) ? meta.aspect : (16 / 9);
    const w = aspect < 1 ? 220 : 320;
    const h = Math.round(w / aspect);
    this.pipWin = new BaseWindow({
      width: w,
      height: h,
      minWidth: aspect < 1 ? 180 : 260,
      minHeight: aspect < 1 ? 240 : 146,
      x: Math.round(wa.x + wa.width - w - 16),
      y: Math.round(wa.y + wa.height - h - 16),
      frame: false,
      transparent: true,
      roundedCorners: true,
      resizable: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      hasShadow: true,
      show: false
    });
    this.pipWin.setAspectRatio(aspect);
    this._floatWindow(this.pipWin);

    if (this.onDetachTab) this.onDetachTab(target);
    this.pipWin.contentView.addChildView(target.view);
    target.view.setVisible(true);
    target.view.setBounds({ x: 0, y: 0, width: w, height: h });
    target.view.setBorderRadius(16);

    this.overlayView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'pip.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    });
    this.overlayView.setBackgroundColor('#00000000');
    this.pipWin.contentView.addChildView(this.overlayView);
    this.overlayView.setBounds({ x: 0, y: 0, width: w, height: h });
    this.overlayView.setBorderRadius(16);
    this.overlayView.webContents.loadFile(path.join(__dirname, '..', 'pages', 'pip-video.html'));

    this.overlayView.webContents.once('did-finish-load', () => {
      if (!this.pipWin || this.pipWin.isDestroyed()) return;
      this.overlayView.webContents.send('pip-meta', meta);
      this.pipWin.showInactive();
      this._floatWindow(this.pipWin);
    });

    this.pipWin.on('resize', () => {
      if (!this.pipWin || this.pipWin.isDestroyed()) return;
      const [W, H] = this.pipWin.getContentSize();
      if (this.tab && this.tab.view) {
        this.tab.view.setBounds({ x: 0, y: 0, width: W, height: H });
        this.tab.view.setBorderRadius(16);
      }
      if (this.overlayView) {
        this.overlayView.setBounds({ x: 0, y: 0, width: W, height: H });
        this.overlayView.setBorderRadius(16);
      }
    });

    this.pipWin.on('closed', () => {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
      const t = this.tab;
      this.tab = null;
      this.kind = null;
      this.overlayView = null;
      this.pipWin = null;
      if (t && !t.view.webContents.isDestroyed()) {
        t.view.webContents.executeJavaScript(VIDEO_PIP_EXIT_CSS_JS, true).catch(() => {});
        try { t.view.setBorderRadius(0); } catch (_) {}
        if (this.onRestoreTab) this.onRestoreTab(t);
      }
    });

    clearInterval(this.progressTimer);
    this.progressTimer = setInterval(async () => {
      if (!this.tab || this.tab.view.webContents.isDestroyed() || !this.overlayView || this.overlayView.webContents.isDestroyed()) return;
      const st = await this.tab.view.webContents.executeJavaScript(VIDEO_PIP_PROGRESS_JS, true).catch(() => null);
      if (st && this.overlayView && !this.overlayView.webContents.isDestroyed()) {
        this.overlayView.webContents.send('pip-meta', st);
      }
    }, 500);
  }

  async closeVideoWindow() {
    clearInterval(this.progressTimer);
    this.progressTimer = null;
    const t = this.tab;
    const win = this.pipWin;
    const ov = this.overlayView;
    this.tab = null;
    this.kind = null;
    this.pipWin = null;
    this.overlayView = null;
    if (t && !t.view.webContents.isDestroyed()) {
      await t.view.webContents.executeJavaScript(VIDEO_PIP_EXIT_CSS_JS, true).catch(() => {});
      if (win && !win.isDestroyed()) {
        try { win.contentView.removeChildView(t.view); } catch (_) {}
      }
      try { t.view.setBorderRadius(0); } catch (_) {}
      if (this.onRestoreTab) this.onRestoreTab(t);
    }
    if (ov && win && !win.isDestroyed()) {
      try { win.contentView.removeChildView(ov); } catch (_) {}
      try { ov.webContents.close(); } catch (_) {}
    }
    if (win && !win.isDestroyed()) win.close();
  }

  async exitOnFocus() {
    if (this._mutedWc && !this._mutedWc.isDestroyed()) {
      try { this._mutedWc.setAudioMuted(false); } catch (_) {}
      this._mutedWc = null;
    }
    if (this.kind === 'video') {
      await this.closeVideoWindow();
    } else {
      this.closeAudioWindow();
    }
    this.tab = null;
    this.kind = null;
  }

  openAudioWindow(meta) {
    if (this.pipWin && !this.pipWin.isDestroyed()) {
      this.pipWin.webContents.send('pip-meta', meta);
      if (!this.pipWin.isVisible()) this.pipWin.showInactive();
      this._floatWindow(this.pipWin);
      return;
    }
    const wa = this._activeWorkArea();
    const w = 408, h = 116;
    this.pipWin = new BrowserWindow({
      width: w,
      height: h,
      x: Math.round(wa.x + wa.width - w - 8),
      y: Math.round(wa.y + wa.height - h - 8),
      frame: false,
      transparent: true,
      roundedCorners: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'pip.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    });
    this._floatWindow(this.pipWin);
    this.pipWin.loadFile(path.join(__dirname, '..', 'pages', 'pip.html'));
    this.pipWin.webContents.once('did-finish-load', () => {
      if (this.pipWin && !this.pipWin.isDestroyed()) {
        this.pipWin.webContents.send('pip-meta', meta);
        this.pipWin.showInactive();
        this._floatWindow(this.pipWin);
      }
    });
    this.pipWin.on('closed', () => { this.pipWin = null; });
  }

  closeAudioWindow() {
    if (this.kind === 'audio' && this.pipWin && !this.pipWin.isDestroyed()) this.pipWin.close();
    if (this.kind === 'audio') this.pipWin = null;
  }

  async control(action) {
    if (action === 'close') {
      if (this.kind === 'video') await this.closeVideoWindow();
      else this.closeAudioWindow();
      this.tab = null;
      this.kind = null;
      return true;
    }
    if (action === 'focus') {
      const id = this.tab && this.tab.id;
      await this.exitOnFocus();
      if (this.onFocusTab) this.onFocusTab(id);
      return true;
    }
    if (this.tab && !this.tab.view.webContents.isDestroyed()) {
      const wc = this.tab.view.webContents;
      const script = mediaControlJs(action);
      let res = null;
      const frames = wc.mainFrame && Array.isArray(wc.mainFrame.framesInSubtree)
        ? wc.mainFrame.framesInSubtree
        : null;
      if (frames && frames.length) {
        for (const frame of frames) {
          try {
            const out = await frame.executeJavaScript(script, true);
            if (out && out.handled) { res = out; break; }
          } catch (_) {}
        }
      } else {
        res = await wc.executeJavaScript(script, true).catch(() => null);
      }

      if (action === 'playpause' && (!res || !res.handled)) {
        const nextMuted = !wc.isAudioMuted();
        wc.setAudioMuted(nextMuted);
        this._mutedWc = nextMuted ? wc : null;
        res = { handled: true, playing: !nextMuted, mutedFallback: true };
      }

      if (action === 'next' || action === 'prev') {
        setTimeout(async () => {
          if (!this.tab || this.tab.view.webContents.isDestroyed() || !this.pipWin || this.pipWin.isDestroyed()) return;
          const m = await this.tab.view.webContents.executeJavaScript(MEDIA_ENTER_JS, true).catch(() => null);
          if (m && m.kind === 'audio') {
            this.pipWin.webContents.send('pip-meta', { title: m.title, artist: m.artist, artwork: m.artwork, playing: true });
          }
        }, 350);
      }
      return res || {};
    }
    return {};
  }
}

module.exports = { PipManager, MEDIA_ENTER_JS, EXIT_VIDEO_PIP_JS, mediaControlJs };
