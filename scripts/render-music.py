#!/usr/bin/env python3
"""
Render Bloom.txt's built-in songs: original compositions, synthesised offline
with numpy (no samples, nothing copyrighted), encoded to small MP3 loops that
the site hosts itself.

Each song is written as one loop cycle. Three cycles are rendered (so note
tails and reverb from the previous pass spill into the next) and the middle
cycle is kept, which makes the loop seamless. One extra second of the start
is appended so a player can loop from 0.5 s to 0.5 s + cycle regardless of
the MP3 decoder's start offset.

    python3 scripts/render-music.py            # writes public/music/*.mp3
"""
import json, math, os, subprocess, sys, wave
import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'music')
rng = np.random.default_rng(7)


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def env_adsr(n, a, r, total):
    e = np.ones(n)
    na = max(1, int(a * SR))
    e[:na] = np.linspace(0, 1, na)
    nr = int(r * SR)
    ns = int(total * SR)
    if ns < n:
        k = min(nr, n - ns)
        e[ns:ns + k] *= np.linspace(1, 0, k)
        e[ns + k:] = 0
    return e


def lowpass_fft(x, cutoff, order=2):
    X = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(x.shape[0], 1 / SR)
    h = 1 / np.sqrt(1 + (f / cutoff) ** (2 * order))
    if x.ndim == 2:
        h = h[:, None]
    return np.fft.irfft(X * h, n=x.shape[0], axis=0)


def highpass_fft(x, cutoff, order=2):
    X = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(x.shape[0], 1 / SR)
    h = 1 / np.sqrt(1 + (cutoff / np.maximum(f, 1e-3)) ** (2 * order))
    if x.ndim == 2:
        h = h[:, None]
    return np.fft.irfft(X * h, n=x.shape[0], axis=0)


_cache = {}


def cached(key, fn):
    v = _cache.get(key)
    if v is None:
        v = fn()
        _cache[key] = v
    return v


# ---------------------------------------------------------------- voices

def tine(m, dur, vel):
    def make():
        f = midi(m)
        L = 2.8
        t = np.arange(int(L * SR)) / SR
        s = np.sin(2 * np.pi * f * t) * np.exp(-t / 1.25)
        s += 0.22 * np.sin(2 * np.pi * f * 2.0 * t + 0.3) * np.exp(-t / 0.45)
        s += 0.10 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t / 0.09)
        s += 0.05 * np.sin(2 * np.pi * f * 8.9 * t) * np.exp(-t / 0.04)
        click = rng.standard_normal(int(0.004 * SR)) * np.linspace(1, 0, int(0.004 * SR)) * 0.06
        s[: click.size] += click
        a = int(0.002 * SR)
        s[:a] *= np.linspace(0, 1, a)
        return s
    return cached(('tine', m), make) * vel


def piano(m, dur, vel):
    def make():
        f = midi(m)
        L = dur + 0.9
        n = int(L * SR)
        t = np.arange(n) / SR
        B = 0.00035
        s = np.zeros(n)
        bright = 1.0 if m > 60 else 0.8
        for k in range(1, 10):
            fk = k * f * math.sqrt(1 + B * k * k)
            if fk > 9000:
                break
            amp = (1 / k ** 1.25) * (bright if k > 2 else 1)
            dec = 0.55 + 0.42 * k + (m - 60) * 0.02
            for det in (-0.7, 0.7):
                fd = fk * 2 ** (det / 1200)
                s += amp * 0.5 * np.sin(2 * np.pi * fd * t + k) * np.exp(-t * dec)
        nh = int(0.012 * SR)
        s[:nh] += lowpass_fft(rng.standard_normal(nh), 2500) * np.linspace(1, 0, nh) * 0.08
        s *= env_adsr(n, 0.003, 0.35, dur)
        return s * 0.5
    return cached(('piano', m, round(dur, 3)), make) * vel


def rhodes(m, dur, vel):
    def make():
        f = midi(m)
        L = dur + 0.8
        n = int(L * SR)
        t = np.arange(n) / SR
        idx = 1.1 * np.exp(-t / 0.35) + 0.15
        s = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t)) * np.exp(-t / 2.2)
        s += 0.06 * np.sin(2 * np.pi * f * 7.0 * t) * np.exp(-t / 0.08)
        s *= env_adsr(n, 0.004, 0.3, dur)
        return s * 0.35
    return cached(('rhodes', m, round(dur, 3)), make) * vel


def pad(m, dur, vel):
    def make():
        f = midi(m)
        L = dur + 2.5
        n = int(L * SR)
        t = np.arange(n) / SR
        s = np.zeros(n)
        for det in (-7, 0, 6):
            fd = f * 2 ** (det / 1200)
            for k in range(1, 7):
                s += (1 / k ** 1.6) * np.sin(2 * np.pi * fd * k * t + det + k)
        lfo = 1 + 0.15 * np.sin(2 * np.pi * 0.17 * t + m)
        s *= lfo * env_adsr(n, 1.8, 2.4, dur)
        return s * 0.06
    return cached(('pad', m, round(dur, 3)), make) * vel


def bell(m, dur, vel):
    def make():
        f = midi(m)
        L = 3.5
        t = np.arange(int(L * SR)) / SR
        s = np.zeros_like(t)
        for r, a, d in ((1, 1, 1.8), (2.76, 0.45, 0.8), (5.4, 0.25, 0.35), (8.93, 0.12, 0.15)):
            s += a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d)
        s[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
        return s * 0.25
    return cached(('bell', m), make) * vel


def lead(m, dur, vel):
    """Soft, slightly chip-like triangle lead with late vibrato."""
    def make():
        f = midi(m)
        L = dur + 0.3
        n = int(L * SR)
        t = np.arange(n) / SR
        vib = 1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * np.clip((t - 0.25) / 0.3, 0, 1)
        ph = 2 * np.pi * np.cumsum(f * vib) / SR
        tri = (2 / np.pi) * np.arcsin(np.sin(ph))
        sq = np.sign(np.sin(ph)) * 0.18
        s = (tri + sq) * env_adsr(n, 0.01, 0.12, dur) * np.exp(-t / 3.0)
        return lowpass_fft(s, 2600) * 0.16
    return cached(('lead', m, round(dur, 3)), make) * vel


def bass(m, dur, vel):
    def make():
        f = midi(m)
        L = dur + 0.2
        n = int(L * SR)
        t = np.arange(n) / SR
        s = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t) * np.exp(-t / 0.2)
        s *= env_adsr(n, 0.006, 0.12, dur) * np.exp(-t / 1.6)
        return s * 0.32
    return cached(('bass', m, round(dur, 3)), make) * vel


def pluck(m, dur, vel):
    """Karplus-Strong guitar string, computed a period at a time."""
    def make():
        f = midi(m)
        L = max(dur, 0.2) + 0.25
        n = int(L * SR)
        N = max(2, int(round(SR / f - 0.5)))
        buf = lowpass_fft(rng.uniform(-1, 1, N), 4200 if m > 55 else 2600)
        out = np.zeros(n + N + 1)
        out[:N] = buf
        decay = 0.996 if m < 52 else 0.9945
        i = N
        while i < n:
            j = min(n, i + N)
            seg = out[i - N:j - N]
            nxt = out[i - N + 1:j - N + 1]
            out[i:j] = 0.5 * (seg + nxt) * decay
            i = j
        s = out[:n]
        s *= env_adsr(n, 0.001, 0.2, max(dur, 0.2))
        s = highpass_fft(s, 70)
        return s * 0.35
    return cached(('pluck', m, round(dur, 3)), make) * vel


def kick(vel):
    def make():
        n = int(0.45 * SR)
        t = np.arange(n) / SR
        f = 45 + 75 * np.exp(-t / 0.04)
        ph = 2 * np.pi * np.cumsum(f) / SR
        return np.sin(ph) * np.exp(-t / 0.16) * 0.7
    return cached(('kick',), make) * vel


def snare(vel):
    def make():
        n = int(0.3 * SR)
        t = np.arange(n) / SR
        noise = lowpass_fft(highpass_fft(rng.standard_normal(n), 900), 6000)
        s = noise * np.exp(-t / 0.07) * 0.35 + np.sin(2 * np.pi * 185 * t) * np.exp(-t / 0.05) * 0.25
        return s * 0.6
    return cached(('snare',), make) * vel


def hat(vel):
    def make():
        n = int(0.09 * SR)
        t = np.arange(n) / SR
        return highpass_fft(rng.standard_normal(n), 7000) * np.exp(-t / 0.018) * 0.16
    return cached(('hat',), make) * vel


# ---------------------------------------------------------------- mixing

class Track:
    def __init__(self, bpm, beats):
        self.beat = 60.0 / bpm
        self.cycle = beats * self.beat
        self.n = int(round(self.cycle * SR))
        self.events = []  # (time sec, mono samples, pan, bus)

    def add(self, beat, samples, pan=0.0, bus='main'):
        self.events.append((beat * self.beat, samples, pan, bus))

    def render(self, buses):
        total = self.n * 3
        mix = {b: np.zeros((total + SR * 6, 2)) for b in buses}
        for cyc in range(3):
            for (t, s, pan, bus) in self.events:
                i = max(0, int(round((t + cyc * self.cycle) * SR)))
                l = math.cos((pan + 1) * math.pi / 4)
                r = math.sin((pan + 1) * math.pi / 4)
                mix[bus][i:i + s.size, 0] += s * l
                mix[bus][i:i + s.size, 1] += s * r
        return {b: v[:total] for b, v in mix.items()}


def impulse(rt, bright, seconds=None, pre=0.018):
    L = seconds or rt * 1.3
    n = int(L * SR)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2))
    for ch in range(2):
        noise = lowpass_fft(rng.standard_normal(n), bright)
        ir[:, ch] = noise * np.exp(-6.9 * t / rt)
    p = int(pre * SR)
    ir = np.vstack([np.zeros((p, 2)), ir])
    ir /= np.sqrt((ir ** 2).sum() / 2)
    return ir


def convolve(x, ir):
    n = x.shape[0] + ir.shape[0]
    size = 1 << (n - 1).bit_length()
    out = np.zeros((x.shape[0], 2))
    for ch in range(2):
        X = np.fft.rfft(x[:, ch], size)
        H = np.fft.rfft(ir[:, ch], size)
        out[:, ch] = np.fft.irfft(X * H, size)[: x.shape[0]]
    return out


def finish(name, tr, wet, rt=2.2, bright=5000, extra=None, cutoff=None, gain_db=-15.5):
    buses = tr.render(['main'])
    dry = buses['main']
    rev = convolve(dry, impulse(rt, bright)) * wet
    x = dry * (1 - wet * 0.35) + rev
    if extra is not None:
        x = x + extra
    if cutoff:
        x = lowpass_fft(x, cutoff, 1)
    x = highpass_fft(x, 35)
    mid = x[tr.n: 2 * tr.n]
    rms = np.sqrt((mid ** 2).mean())
    mid = mid * (10 ** (gain_db / 20) / max(rms, 1e-9))
    mid = np.tanh(mid * 1.1) / 1.1
    peak = np.abs(mid).max()
    if peak > 0.93:
        mid *= 0.93 / peak
    tail = mid[: SR]
    full = np.vstack([mid, tail])
    os.makedirs(OUT, exist_ok=True)
    wav = os.path.join('/tmp', f'{name}.wav')
    with wave.open(wav, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(full, -1, 1) * 32767).astype('<i2').tobytes())
    mp3 = os.path.join(OUT, f'{name}.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '80k', '-ar', '44100', mp3], check=True)
    os.remove(wav)
    print(f'{name}: cycle {tr.cycle:.4f}s, {os.path.getsize(mp3) // 1024} KB')
    return tr.cycle


# ---------------------------------------------------------------- songs

def song_musicbox():
    tr = Track(84, 48)
    mel = [
        [(0, 83, 1), (1, 86, 1), (2, 91, 1)],
        [(0, 90, 1.5), (1.5, 88, .5), (2, 86, 1)],
        [(0, 83, 1), (1, 88, 1), (2, 86, .5), (2.5, 83, .5)],
        [(0, 84, 2), (2, 81, 1)],
        [(0, 79, 1), (1, 83, 1), (2, 86, 1)],
        [(0, 88, 1.5), (1.5, 86, .5), (2, 83, 1)],
        [(0, 84, 1), (1, 81, .5), (1.5, 84, .5), (2, 88, 1)],
        [(0, 86, 2), (2, 81, 1)],
        [(0, 91, 1), (1, 90, .5), (1.5, 88, .5), (2, 86, 1)],
        [(0, 87, 1), (1, 90, 1), (2, 93, 1)],
        [(0, 91, 1.5), (1.5, 88, .5), (2, 83, 1)],
        [(0, 84, 1), (1, 88, 1), (2, 91, 1)],
        [(0, 91, 1), (1, 86, 1), (2, 83, 1)],
        [(0, 81, 1), (1, 84, .5), (1.5, 83, .5), (2, 81, 1)],
        [(0, 79, 3)],
        [(0, 83, 1), (1, 86, 1), (2, 74, 1)],
    ]
    chords = [(55, [67, 71, 74]), (54, [66, 69, 74]), (52, [64, 67, 71]), (48, [64, 67, 72]),
              (55, [67, 71, 74]), (52, [64, 67, 71]), (57, [64, 69, 72]), (50, [66, 69, 74]),
              (55, [67, 71, 74]), (59, [63, 66, 71]), (52, [64, 67, 71]), (48, [64, 67, 72]),
              (50, [67, 71, 74]), (50, [66, 69, 72]), (55, [67, 71, 74]), (55, [62, 67, 71])]
    for b in range(16):
        base = b * 3
        for (o, m, d) in mel[b]:
            tr.add(base + o, tine(m, d, 0.5), pan=0.15 * math.sin(m))
        bn, tones = chords[b]
        tr.add(base, tine(bn + 12, 2, 0.26), pan=-0.3)
        tr.add(base + 1, tine(tones[1], 1, 0.15), pan=-0.1)
        tr.add(base + 1, tine(tones[2], 1, 0.12), pan=0.1)
        tr.add(base + 2, tine(tones[0], 1, 0.13), pan=-0.1)
        tr.add(base + 2, tine(tones[2], 1, 0.11), pan=0.1)
    return finish('musicbox', tr, wet=0.42, rt=2.6, bright=6500)


def song_piano():
    tr = Track(72, 64)
    chords = [(48, (4, 7, 11)), (45, (3, 7, 10)), (41, (4, 7, 11)), (43, (4, 7, 9)),
              (40, (3, 7, 10)), (45, (3, 7, 10)), (38, (3, 7, 10)), (43, (5, 7, 10))]
    melA = [
        [(0, 76, 1.5), (1.5, 79, .5), (2, 83, 2)],
        [(0, 81, 1), (1, 79, 1), (2, 76, 2)],
        [(0, 77, 1.5), (1.5, 76, .5), (2, 72, 1), (3, 74, 1)],
        [(0, 76, 3), (3, 74, 1)],
        [(0, 79, 1.5), (1.5, 76, .5), (2, 74, 1), (3, 71, 1)],
        [(0, 72, 2), (2, 76, 1), (3, 79, 1)],
        [(0, 81, 1.5), (1.5, 77, .5), (2, 74, 2)],
        [(0, 74, 2), (2, 72, 1), (3, 71, 1)],
    ]
    melB = [
        [(0, 84, 1), (1, 83, 1), (2, 79, 1), (3, 76, 1)],
        [(0, 81, 2), (2, 84, 2)],
        [(0, 88, 1.5), (1.5, 86, .5), (2, 84, 1), (3, 81, 1)],
        [(0, 83, 2), (2, 79, 2)],
        [(0, 79, 1), (1, 83, 1), (2, 86, 2)],
        [(0, 84, 1.5), (1.5, 83, .5), (2, 81, 2)],
        [(0, 77, 1), (1, 81, 1), (2, 84, 1), (3, 86, 1)],
        [(0, 83, 2), (2, 79, 1), (3, 74, 1)],
    ]
    for b in range(16):
        r, (i3, i5, i7) = chords[b % 8]
        if b == 15:
            i3, i5, i7 = 4, 7, 10
        pat = [r, r + 7, r + 12 + i3, r + 19, r + 12 + i7, r + 19, r + 12 + i3, r + 7]
        for k, m in enumerate(pat):
            v = 0.34 if k == 0 else 0.2 + 0.03 * (k % 2 == 0)
            tr.add(b * 4 + k * 0.5, piano(m, 1.6 if k == 0 else 1.1, v), pan=-0.35 + k * 0.05)
        for (o, m, d) in (melA if b < 8 else melB)[b % 8]:
            tr.add(b * 4 + o, piano(m, d * tr.beat + 0.2, 0.42), pan=0.2)
    return finish('piano', tr, wet=0.36, rt=2.4, bright=4800, gain_db=-16)


def song_lofi():
    tr = Track(76, 64)
    sw = 0.08  # swing on the off 8th
    chords = [(38, [53, 57, 60, 64]), (43, [53, 59, 64, 69]), (36, [52, 55, 59, 62]), (45, [55, 60, 64, 67])]
    for b in range(16):
        r, tones = chords[b % 4]
        base = b * 4
        for i, m in enumerate(tones):
            tr.add(base + 0 + i * 0.012, rhodes(m, 1.4 * tr.beat, 0.36), pan=-0.2 + i * 0.13)
            tr.add(base + 2.5 + sw + i * 0.012, rhodes(m, 1.3 * tr.beat, 0.26), pan=-0.2 + i * 0.13)
        tr.add(base, bass(r, 1.4 * tr.beat, 0.9))
        tr.add(base + 1.5 + sw, bass(r + 7, 0.4 * tr.beat, 0.55))
        tr.add(base + 2.5 + sw, bass(r + 12 if b % 2 else r, 1.2 * tr.beat, 0.7))
        # drums
        tr.add(base, kick(0.8))
        tr.add(base + 1.75 + sw / 2, kick(0.35))
        tr.add(base + 2.5 + sw, kick(0.6))
        tr.add(base + 1, snare(0.55), pan=0.05)
        tr.add(base + 3, snare(0.6), pan=0.05)
        for e in range(8):
            off = e * 0.5 + (sw if e % 2 else 0)
            tr.add(base + off, hat(0.55 if e % 2 == 0 else 0.32), pan=0.3)
    leadA = [
        [(0.5, 74, .5), (1, 77, .5), (1.5, 81, 1), (3, 79, 1)],
        [(0, 76, 1.5), (2, 74, .5), (2.5, 76, 1.5)],
        [(0.5, 79, .5), (1, 83, 1), (2, 81, .5), (2.5, 79, 1.5)],
        [(0, 76, 2), (2.5, 72, .5), (3, 74, 1)],
        [(0.5, 74, .5), (1, 77, .5), (1.5, 81, 1), (2.5, 84, .5), (3, 81, 1)],
        [(0, 79, 1.5), (2, 76, .5), (2.5, 74, 1.5)],
        [(0.5, 72, .5), (1, 76, 1), (2, 79, .5), (2.5, 76, 1.5)],
        [(0, 74, 3)],
    ]
    for b in range(16):
        if 8 <= b < 12:
            continue
        phrase = leadA[b % 8]
        up = 12 if b >= 12 else 0
        for (o, m, d) in phrase:
            off = o + (sw if (o * 2) % 2 == 1 else 0)
            tr.add(b * 4 + off, lead(m + up - (12 if b >= 12 else 0), d * tr.beat, 0.55), pan=0.12)
    for b in range(8, 12):
        for k, m in enumerate([86, 81, 79, 76]):
            tr.add(b * 4 + k + 0.5, bell(m, 1, 0.12), pan=0.4 - k * 0.2)
    # vinyl crackle + hiss, made periodic by construction
    n = tr.n * 3
    crack = np.zeros((n, 2))
    pops = rng.integers(0, tr.n, size=int(tr.cycle * 9))
    amps = rng.uniform(0.02, 0.09, size=pops.size) * rng.choice([-1, 1], size=pops.size)
    for c in range(3):
        for p, a in zip(pops, amps):
            crack[c * tr.n + p, 0] += a
            crack[c * tr.n + p, 1] += a * 0.8
    hiss = rng.standard_normal(tr.n) * 0.004
    crack[:, 0] += np.tile(hiss, 3)
    crack[:, 1] += np.tile(np.roll(hiss, 999), 3)
    crack = highpass_fft(lowpass_fft(crack, 5000), 600)
    return finish('lofi', tr, wet=0.22, rt=1.6, bright=3600, extra=crack, cutoff=5200, gain_db=-16)


def song_stars():
    tr = Track(66, 64)
    chords = [(40, [56, 59, 63, 66]), (37, [52, 56, 59, 63]), (45, [56, 59, 61, 64]), (47, [54, 56, 59, 63])]
    pent = [76, 78, 80, 83, 85, 88, 90, 92]
    br = np.random.default_rng(11)
    for slot in range(8):
        r, tones = chords[slot % 4]
        base = slot * 8
        dur = 8 * tr.beat
        tr.add(base, pad(r + 12, dur, 0.9), pan=0)
        for i, m in enumerate(tones):
            tr.add(base, pad(m, dur, 0.55), pan=-0.5 + i * 0.33)
        tr.add(base, bass(r, dur * 0.9, 0.35))
        n_bells = 5 if slot < 4 else 7
        beats = sorted(br.choice(np.arange(0, 8, 0.5), size=n_bells, replace=False))
        for bt in beats:
            m = int(br.choice(pent))
            tr.add(base + bt, bell(m, 1, 0.22 + 0.1 * br.random()), pan=float(br.uniform(-0.7, 0.7)))
    return finish('stars', tr, wet=0.55, rt=4.2, bright=5500, gain_db=-17)


def song_guitar():
    tr = Track(92, 64)
    G = [43, 47, 50, 55, 59, 67]
    C9 = [48, 48, 52, 55, 62, 67]
    Em7 = [40, 47, 52, 55, 62, 67]
    Ds4 = [50, 50, 50, 57, 62, 67]
    D = [50, 50, 50, 57, 62, 66]
    Am7 = [45, 45, 52, 55, 60, 64]
    prog = [G, C9, Em7, Ds4, G, C9, Am7, Ds4, Em7, C9, G, D, Em7, C9, Ds4, D]
    for b, sh in enumerate(prog):
        base = b * 4
        bass1, bass2 = sh[0], sh[2] if sh[0] != sh[2] else sh[1] + 7
        if sh is G:
            bass2 = 50
        seq = [(0, bass1, 0.62), (0, sh[5], 0.4), (0.5, sh[4], 0.3), (1, bass2, 0.5), (1.5, sh[3], 0.32),
               (2, bass1, 0.55), (2.5, sh[5], 0.33), (3, bass2, 0.48), (3.5, sh[4], 0.3)]
        if b == 3 or b == 15:
            seq.append((3.5, 66 if b == 15 else 66, 0.28))
        for (o, m, v) in seq:
            hum = abs(rng.random() - 0.5) * 0.02
            tr.add(base + o + hum, pluck(m, 1.6 * tr.beat, v), pan=-0.25 if m < 52 else 0.2)
    return finish('guitar', tr, wet=0.3, rt=1.9, bright=4500, gain_db=-16)


if __name__ == '__main__':
    which = sys.argv[1:] or ['musicbox', 'piano', 'lofi', 'stars', 'guitar']
    cycles = {}
    for w in which:
        cycles[w] = round(globals()[f'song_{w}'](), 5)
    print(json.dumps(cycles))
