// =======================================================================
// فایل audio.js (نسخه یکپارچه SPA — سازگار با Web و Capacitor)
// 🌟 مدیریت قطعی سوییچ بین آهنگ منو (home_music) و آهنگ بازی (game_music)
// 🌟 بدون وابستگی به pathname (رفع کامل باگ دیپلوی وب)
// =======================================================================

const SoundManager = {
    ctx: null,
    buffers: {},
    activeSources: {},
    enabled: localStorage.getItem('soundEnabled') !== 'false',

    coreSounds: {
        'lose_life': 'assets/sounds/lose_life.ogg',
        'shape_cut': 'assets/sounds/shape_cut.ogg',
        'level_start': 'assets/sounds/level_start.ogg',
        'extra_life': 'assets/sounds/extra_life.ogg',
        'choice': 'assets/sounds/choice.ogg'
    },

    init() {
        if (SoundManager.ctx) return;
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            SoundManager.ctx = new AudioContext();
            SoundManager.loadSmart();
        } catch (e) {
            console.warn('Web Audio API not supported', e);
        }
    },

    async loadSmart() {
        if (!SoundManager.ctx) return;
        const promises = Object.entries(SoundManager.coreSounds).map(async ([key, url]) => {
            if (SoundManager.buffers[key]) return;
            try {
                const res = await fetch(url);
                const arrayBuffer = await res.arrayBuffer();
                SoundManager.buffers[key] = await SoundManager.ctx.decodeAudioData(arrayBuffer);
            } catch (e) {
                console.warn('Failed to load sound:', key);
            }
        });
        await Promise.all(promises);
    },

    unlock() {
        if (SoundManager.ctx && SoundManager.ctx.state === 'suspended') {
            SoundManager.ctx.resume().catch(() => {});
        }
    },

    play(name, vol = 1.0, pitchVar = 0, forcePlay = false) {
        if (!SoundManager.buffers[name] || !SoundManager.ctx) return;
        if (!SoundManager.enabled && !forcePlay) return;

        if (SoundManager.ctx.state === 'suspended') {
            SoundManager.ctx.resume().catch(() => {});
        }

        try {
            const src = SoundManager.ctx.createBufferSource();
            const gain = SoundManager.ctx.createGain();
            src.buffer = SoundManager.buffers[name];
            gain.gain.value = vol;

            if (pitchVar > 0) {
                src.playbackRate.value = 1 + (Math.random() * pitchVar - (pitchVar / 2));
            }

            src.connect(gain).connect(SoundManager.ctx.destination);
            src.start(0);

            SoundManager.activeSources[name] = src;
            src.onended = () => {
                if (SoundManager.activeSources[name] === src) {
                    delete SoundManager.activeSources[name];
                }
            };
        } catch (e) { }
    }
};

const MusicManager = {
    tracks: {
        game_music: { id: 'bg_music_game', path: 'assets/sounds/bg_music.ogg' },
        home_music: { id: 'bg_music_home', path: 'assets/sounds/home.ogg' }
    },
    currentTrackKey: 'home_music',
    _playingTrackId: null,
    _pendingWebTrack: null,
    _initialized: false,
    isNative: false,
    webAudios: {},
    enabled: localStorage.getItem('musicEnabled') !== 'false',

    async init() {
        if (this._initialized) return;
        this._initialized = true;

        try {
            if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
                this.isNative = true;
            }
        } catch (e) {
            this.isNative = false;
        }

        if (this.isNative) {
            await this.initNative();
            try {
                const { App } = Capacitor.Plugins;
                App.addListener('appStateChange', ({ isActive }) => {
                    if (!isActive) this.stopNativeAll();
                    else if (this.enabled) this.playTrack(this.currentTrackKey || 'home_music');
                });
            } catch (e) { }

            if (this.enabled) {
                this.playTrack(this.currentTrackKey || 'home_music');
            }
        } else {
            this.initWeb();
        }
    },

    async initNative() {
        const { NativeAudio } = Capacitor.Plugins;
        const isAndroid = window.Capacitor.getPlatform() === 'android';

        for (const key in this.tracks) {
            let finalPath = this.tracks[key].path;
            if (isAndroid) finalPath = 'public/' + finalPath;
            try {
                await NativeAudio.preload({
                    assetId: this.tracks[key].id,
                    assetPath: finalPath,
                    audioChannelNum: 1,
                    isUrl: false
                });
            } catch (e) { }
        }
    },

    initWeb() {
        for (const key in this.tracks) {
            if (!this.webAudios[key]) {
                const audio = new Audio(this.tracks[key].path);
                audio.loop = true;
                audio.preload = 'auto';
                audio.volume = 0.4;
                this.webAudios[key] = audio;
            }
        }
    },

    async playNative(trackKey) {
        const { NativeAudio } = Capacitor.Plugins;
        const trackDef = this.tracks[trackKey];
        if (!trackDef) return;
        const trackId = trackDef.id;

        if (this._playingTrackId === trackId) {
            return;
        }
        this._playingTrackId = trackId;

        for (const key in this.tracks) {
            if (this.tracks[key].id !== trackId) {
                try { await NativeAudio.stop({ assetId: this.tracks[key].id }); } catch (e) { }
            }
        }

        try {
            const result = await NativeAudio.isPlaying({ assetId: trackId });
            if (result.isPlaying) {
                await NativeAudio.setVolume({ assetId: trackId, volume: 0.4 });
                return;
            }
        } catch (e) { }

        try {
            if (window.Capacitor.getPlatform() === 'android') {
                await NativeAudio.play({ assetId: trackId, time: 0 });
            }
            await NativeAudio.loop({ assetId: trackId });
            await NativeAudio.setVolume({ assetId: trackId, volume: 0.4 });
        } catch (e) {
            console.warn('NativeAudio Play Error:', e);
        }
    },

    playWeb(trackKey) {
        if (!this.webAudios[trackKey]) {
            this.initWeb();
        }

        // 🌟 توقف قطعی تمام ترک‌های دیگر قبل از پخش ترک جدید
        for (const key in this.webAudios) {
            if (key !== trackKey) {
                const other = this.webAudios[key];
                if (other) {
                    other.pause();
                    try { other.currentTime = 0; } catch (e) { }
                }
            }
        }

        const track = this.webAudios[trackKey];
        if (!track) return;

        // 🌟 جلوگیری از ری‌استارت اگر همین ترک در حال پخش است
        if (!track.paused && track.currentTime > 0) {
            this._pendingWebTrack = null;
            return;
        }

        track.volume = 0.4;
        const playPromise = track.play();
        if (playPromise !== undefined) {
            playPromise.then(() => {
                if (this.currentTrackKey !== trackKey) {
                    // اگر در حین لود شدن، ترک مقصد تغییر کرده بود، این ترک را فوری متوقف کن
                    track.pause();
                    try { track.currentTime = 0; } catch (e) { }
                } else {
                    this._pendingWebTrack = null;
                }
            }).catch(() => {
                // اگر مرورگر هنوز اجازه autoplay نداده، برای اولین تعامل بعدی ذخیره کن
                this._pendingWebTrack = trackKey;
            });
        }
    },

    async stopNativeAll() {
        const { NativeAudio } = Capacitor.Plugins;
        for (const key in this.tracks) {
            try { await NativeAudio.stop({ assetId: this.tracks[key].id }); } catch (e) { }
        }
        this._playingTrackId = null;
    },

    stopWebAll() {
        for (const key in this.webAudios) {
            if (this.webAudios[key]) {
                this.webAudios[key].pause();
                try { this.webAudios[key].currentTime = 0; } catch (e) { }
            }
        }
        this._pendingWebTrack = null;
    },

    playTrack(trackKey) {
        if (!this.tracks[trackKey]) return;
        this.currentTrackKey = trackKey;
        if (!this.enabled) {
            this.stop();
            return;
        }
        if (this.isNative) this.playNative(trackKey);
        else this.playWeb(trackKey);
    },

    play() {
        this.playTrack(this.currentTrackKey || 'home_music');
    },

    stop() {
        if (this.isNative) this.stopNativeAll();
        else this.stopWebAll();
    }
};

window.SFX = SoundManager;
window.MusicManager = MusicManager;

const bootAudio = () => {
    if (window.SFX && window.SFX.init) window.SFX.init();
    if (window.MusicManager && window.MusicManager.init) window.MusicManager.init();
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootAudio);
} else {
    bootAudio();
}

const unlockAllAudio = () => {
    if (window.SFX && window.SFX.unlock) {
        window.SFX.unlock();
    }
    if (window.MusicManager && window.MusicManager.enabled && !window.MusicManager.isNative) {
        if (window.MusicManager._pendingWebTrack) {
            window.MusicManager.playTrack(window.MusicManager._pendingWebTrack);
        }
    }
};

const isNativeApp = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();

if (!isNativeApp) {
    document.addEventListener('pointerdown', unlockAllAudio, { passive: true });
    document.addEventListener('touchstart', unlockAllAudio, { passive: true });
    document.addEventListener('click', unlockAllAudio, { passive: true });
    document.addEventListener('keydown', unlockAllAudio, { passive: true });
}