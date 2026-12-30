"""Mixes the sound effects in assets/sound out of public domain recordings, and prepares the music.

python3 tools/sounds.py <folder with the recordings> <folder with the game's own sounds as raw floats, for loudness>
The recordings and where they come from are listed in assets/sound/README.md. Needs numpy and ffmpeg."""
import os, subprocess, sys
import numpy as np

SRC, OWN = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sound')
SR = 32000
cache = {}


def load(name):
    if name not in cache:
        f = next(os.path.join(SRC, f) for f in sorted(os.listdir(SRC)) if name in f)
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
        cache[name] = np.frombuffer(raw, np.float32).astype(float)
    return cache[name]


def filt(x, lo=0, hi=0):
    """Keeps what lies above `lo` and below `hi`, with gentle slopes."""
    if not lo and not hi:
        return x
    n = len(x) + SR // 4
    f = np.fft.rfftfreq(n, 1 / SR) + 1e-3
    g = np.ones_like(f)
    if lo:
        g /= np.sqrt(1 + (lo / f) ** 6)
    if hi:
        g /= np.sqrt(1 + (f / hi) ** 6)
    return np.fft.irfft(np.fft.rfft(x, n) * g, n)[:len(x)]


def rec(name, at=0.0, long=1.0, gain=1.0, pitch=1.0, lo=0, hi=0, late=0.0, out=0.3):
    """A piece of a recording: from its first loud moment after `at` seconds, for `long` seconds once pitched. `out`: the share of it that fades."""
    x = load(name)[int(at * SR):]
    near = np.abs(x[:int(1.2 * SR)])
    start = max(0, int(np.argmax(near > near.max() * 0.15)) - 60)
    need = int(long * SR)
    t = np.arange(need) * pitch + start
    y = np.interp(t, np.arange(len(x)), x, right=0)
    y /= np.abs(y).max() + 1e-9
    k = max(1, int(need * out))
    y[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    y = filt(y, lo, hi)
    return np.concatenate([np.zeros(int(late * SR)), y * gain])


def sub(a, b, long, gain=1.0, half=0.2, drive=1.6, late=0.0):
    """A thump of pure bass that falls from one pitch to another. Driven a little, so that small speakers have something to play."""
    t = np.arange(int(long * SR)) / SR
    p = 2 * np.pi * np.cumsum(b + (a - b) * np.exp(-t * 9)) / SR
    y = np.tanh(np.sin(p) * drive) * np.minimum(1, t / 0.004) * 0.5 ** (t / half) * np.minimum(1, (long - t) / (long * 0.25))
    return np.concatenate([np.zeros(int(late * SR)), y * gain])


def bell(notes, long, gain=1.0, half=0.3, late=0.0):
    t = np.arange(int(long * SR)) / SR
    y = sum(np.sin(2 * np.pi * f * (t - d) + 1.2 * np.sin(2 * np.pi * f * 2.76 * (t - d)) * 0.5 ** ((t - d) / 0.05)) * (t >= d) * np.minimum(1, np.maximum(0, t - d) / 0.003) * 0.5 ** (np.maximum(0, t - d) / half) for f, d in notes)
    return np.concatenate([np.zeros(int(late * SR)), y / len(notes) * gain * np.minimum(1, (long - t) / (long * 0.3))])


def horn(f, long, gain=1.0, late=0.0):
    """A far, dark horn: detuned saws that open and close."""
    t = np.arange(int(long * SR)) / SR
    y = sum(((f * d * t + k * 0.31) % 1) * 2 - 1 for k, d in enumerate((0.994, 1, 1.007, 0.5)))
    e = np.sin(np.pi * np.minimum(1, t / long)) ** 0.7
    a = filt(y, 0, 260) * (1 - e) + filt(y, 0, 900) * e
    return np.concatenate([np.zeros(int(late * SR)), a * e * gain / 3])


def own(name):
    """One of the game's own sounds, made in code."""
    x = np.fromfile(os.path.join(OWN, f'{name}.f32'), np.float32).astype(float)
    return x / np.abs(x).max()


def mix(*parts, room=0.0, size=1.0):
    n = max(len(p) for p in parts)
    x = sum(np.pad(p, (0, n - len(p))) for p in parts)
    if room:
        rng = np.random.default_rng(7)
        m = int(size * SR)
        ir = filt(rng.normal(size=m) * 0.5 ** (np.arange(m) / (m * 0.16)), 60, 2600)
        ir /= np.sqrt((ir ** 2).sum())
        wet = np.fft.irfft(np.fft.rfft(x, n + m) * np.fft.rfft(ir, n + m), n + m)
        x = np.pad(x, (0, m)) + wet * room
        k = m // 2
        x[-k:] *= np.linspace(1, 0, k) ** 2
    return x


def loud(x):
    """How loud it seems: the strongest tenth of a second, with less weight on what ears hardly notice."""
    n = max(len(x), 4096)
    f = np.fft.rfftfreq(n, 1 / SR) + 1e-3
    w = (f ** 2 / (f ** 2 + 70 ** 2)) * np.sqrt(1 + (f / 1500) ** 2) / np.sqrt(1 + (f / 3500) ** 2)
    y = np.fft.irfft(np.fft.rfft(x, n) * w, n)
    k = SR // 10
    return np.sqrt(np.convolve(y ** 2, np.ones(k) / k).max())


def soft(x, top=0.95):
    """Rounds off peaks above `top`."""
    knee = top * 0.7
    a = np.abs(x)
    return np.where(a < knee, x, np.sign(x) * (knee + (top - knee) * np.tanh((a - knee) / (top - knee))))


def save(name, takes, more=0.0):
    """`more`: decibels above the sound it replaces."""
    old = np.fromfile(os.path.join(OWN, f'{name}.f32'), np.float32).astype(float)
    goal = loud(old) * 10 ** (more / 20)
    for k, x in enumerate(takes):
        x = x - x.mean()
        for _ in range(3):
            x = soft(x * goal / loud(x))
        x[:16] *= np.linspace(0, 1, 16)
        # Some browsers cannot read a very short MP3, so those are kept as they are.
        brief = len(x) < SR
        f = os.path.join(OUT, f'{name}-{k + 1}.{"wav" if brief else "mp3"}')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', *(['-c:a', 'pcm_s16le'] if brief else ['-c:a', 'libmp3lame', '-b:a', '80k']), '-map_metadata', '-1', '-fflags', '+bitexact', f], input=x.astype(np.float32).tobytes(), check=True)
        S = np.abs(np.fft.rfft(x)) ** 2
        q = np.fft.rfftfreq(len(x), 1 / SR)
        print(f'{name}-{k + 1:<2} {len(x) / SR:4.1f}s peak {np.abs(x).max():.2f} loud {20 * np.log10(loud(x) / goal):+5.1f} dB  under 120 Hz {S[q < 120].sum() / S.sum():4.0%}  on a small speaker {20 * np.log10(loud(filt(x, 200)) / loud(filt(old, 200))):+5.1f} dB  {os.path.getsize(f) // 1024} kB')


# ---- Turrets ----

# The small gun: a crack made in code, with a real shot over it and a knock below. No two of the four are the same.
save('gun', [mix(own('gun') * 0.8, rec(f, at, 0.3, 1, p, lo=90, out=0.6), sub(190, 85, 0.16, 0.5, 0.035)) for f, at, p in
             [('PPSh_P_16P', 0, 1.1), ('PPSh_P_16P', 5.0, 1.16), ('AR-15_D_24P', 0, 1.25), ('PPSh_P_16P', 8.9, 1.05)]], 2)
# The heavy one: a big rifle, slowed down, with a kick in the chest and an echo.
save('heavy', [mix(own('heavy') * 0.8, rec(f, at, 0.5, 1, 0.72, lo=110, out=0.7), sub(150, 62, 0.35, 0.3, 0.06), rec('impactMetal_003', 0, 0.3, 0.25), room=0.25, size=0.7) for f, at in
               [('Mosin_Na_M_26P', 0.7), ('Savage_1_T_27P', 0.5), ('Mosin_Na_M_26P', 5.8)]], 1)
# A mortar leaves its tube with a hollow thump.
save('mortar', [mix(rec('lowFrequency_explosion_001', 0, 0.7, 1, p), rec('wood_hammer_01', 0, 0.2, 0.5, 0.5), sub(190 * p, 58, 0.5, 0.9, 0.09), room=0.2, size=0.6) for p in (1, 1.12)], 1)
# Its shell lands: a crack, a deep blow and falling earth.
save('shell', [mix(rec(c, 0, 1.3, 0.8, p), rec('explosion_dull', 0, 0.2, 0.7, 0.8), sub(120, 38, 1.0, 1.0, 0.18, 2.6), rec('cannon_hit_0', 0, 1.6, 0.5, 0.85, hi=1500), room=0.35, size=1.2) for c, p in
               [('explosionCrunch_000', 0.85), ('explosionCrunch_001', 0.95), ('explosionCrunch_003', 0.9)]], 4)
# The long-range cannon fires: the whole valley hears it.
save('cannon', [mix(rec('cannon_fire_0', 0, 2.2, 1, 0.85), rec('Nova_O_21P', 0.2, 0.7, 0.8, 0.5, out=0.6), sub(130, 32, 1.8, 1.1, 0.32, 2.8), rec('Chunky_Explosion', 0, 2.2, 0.6, 0.7, hi=900), room=0.5, size=2.0)], 4)
# And its warhead comes down.
save('boom', [mix(rec('Chunky_Explosion', 0, 3.2, 1, p), rec('Muffled_Distant', 0, 3.4, 1.2, 0.9), rec('explosionCrunch_004', 0, 2.4, 0.9, 0.8), sub(110, 30, 2.8, 1.3, 0.5, 3), sub(60, 24, 1.6, 0.8, 0.3, late=0.22),
                  rec('metal_falling_01', 0, 1.6, 0.1, 0.6, lo=300, late=0.5), room=0.6, size=2.6) for p in (0.75, 0.68)], 5)
save('flame', [mix(rec('thrusterFire_000', at, 0.5, 1, 1.25, out=0.6), rec('flame_0', 0, 0.45, 0.7, p), rec('fireball-01', 0.2, 0.5, 0.4, 1.1, lo=200)) for at, p in ((0.4, 1), (1.6, 1.15), (2.9, 0.9))])
save('venom', [mix(rec(a, 0, 0.35, 0.9, p), rec('impactsplat07', 0, 0.4, 0.7, 0.8, hi=2500), sub(140, 70, 0.2, 0.4, 0.04)) for a, p in (('spit_02', 0.8), ('spit_03', 0.75), ('burble_02', 1.3))])
save('frost', [mix(rec('space_shield_sounds_-_3', 0, 1.0, 0.35), bell([(1976, 0), (2637, 0.03), (3322, 0.07), (4186, 0.11)], 0.9, 0.9, 0.12), rec('forceField_002', 0, 0.8, 0.35, 1.5), room=0.4, size=1.0)], 1)
save('arc', [mix(rec(a, at, 0.35, 1, p, out=0.7), sub(150, 60, 0.25, 0.35, 0.05), rec('death_1.wav', 0, 0.3, 0.5, 0.8), room=0.25, size=0.6) for a, at, p in (('snaploop', 0.2, 0.8), ('snaploop', 2.4, 0.7), ('snaploop', 3.3, 0.9))])
save('rail', [mix(rec(a, 0, 0.7, 1, 0.8), rec('Marlin_3_I_22P', 0.4, 0.4, 0.7, 0.7), sub(170, 36, 0.8, 1.1, 0.16), room=0.4, size=1.1) for a in ('laserLarge_003', 'laserLarge_000')], 2)
save('laser', [mix(rec(a, 0, 0.42, 1, p, lo=120), rec('laserSmall_001', 0, 0.2, 0.3, 0.8)) for a, p in (('laserLarge_001', 1.15), ('laserLarge_004', 1.25), ('laserLarge_000', 1.2))])

# ---- Fighting ----

save('hit', [mix(rec(a, 0, 0.12, 1, p, out=0.7), sub(240, 110, 0.06, 0.4, 0.015)) for a, p in (('impactsplat07', 1.3), ('impactsplat08', 1.2), ('impactsplat04', 1.4), ('impactsplat02', 1.4))])
save('splat', [mix(rec(a, 0, 0.5, 1, p, out=0.6), rec(b, 0, 0.35, g * 0.4, q, out=0.6), sub(150, 60, 0.15, 0.4, 0.04)) for a, p, b, g, q in
               [('impactsplat01', 0.95, 'bug_01', 0.25, 0.8), ('impactsplat03', 1, 'pain100_1', 0.3, 0.85), ('impactsplat05', 1.05, 'bug_02', 0.25, 0.75), ('impactsplat06', 0.9, 'insectoralienshort', 0.25, 0.9), ('impactsplat02', 0.85, 'pain75_1', 0.3, 0.8)]])
save('bite', [mix(rec(a, 0, 0.3, 1, p), rec('metal_hit_03', 0, 0.25, g, 0.9), sub(150, 70, 0.12, 0.4, 0.03)) for a, p, g in (('crunchybite', 0.9, 0.5), ('eat_02', 0.85, 0.4), ('eat_04', 0.8, 0.35))])
save('spit', [mix(rec(a, 0, 0.45, 1, p)) for a, p in (('spit_01', 0.75), ('spit_02', 0.95))])
save('shield', [mix(rec(a, 0, 0.6, 1, p), rec('shieldhit', 0, 0.6, 0.6, 1.1), rec('spark.wav', 0, 0.2, 0.2), room=0.2, size=0.6) for a, p in (('forceField_000', 1.2), ('forceField_004', 1.05))])
save('portal', [mix(rec('teleport_1.wav', 0, 0.6, 0.8, p), rec('teleport_01', 0, 0.4, 0.6, 0.8), room=0.4, size=1.0) for p in (0.9, 1.05)])
save('snap', [mix(rec('metal_hit_05', 0, 0.3, 0.7, 0.8), rec('metal_slam_01', 0, 0.4, 1), sub(160, 60, 0.2, 0.6, 0.04))])
save('destroyed', [mix(rec(a, 0, 1.8, 1, p), rec('deathboom', 0.2, 1.8, 0.8), sub(100, 30, 1.4, 1.2, 0.25), rec('metal_falling_01', 0, 1.6, 0.35, 0.75, lo=200, late=0.18), rec('metal_slam_01', 0, 0.5, 0.5, 0.7, late=0.4), room=0.4, size=1.6) for a, p in
                   (('explosionCrunch_002', 0.8), ('explosionCrunch_001', 0.8))], 2)
save('broken', [mix(rec('powerdown', 0, 1.8, 1, 0.8), rec('death_1.wav', 0, 0.9, 0.3, 0.7), sub(90, 34, 0.9, 0.7, 0.2), room=0.3, size=1.0)])

# ---- News ----

# A wave: a dark horn over the hills, answered by something large.
save('wave', [mix(horn(73.4, 2.0, 1), horn(110, 2.2, 0.9, late=0.75), rec('monster_07', 0, 1.6, 0.5, 0.55, late=1.2), sub(60, 36, 1.6, 0.5, 0.5, late=0.7), room=0.9, size=2.4)], 1)
save('built', [mix(rec('impactMetal_000', 0, 0.4, 0.8), rec('doorClose_001', 0, 0.5, 0.35, 0.9), bell([(587, 0.1), (880, 0.2)], 0.9, 0.35, 0.16), room=0.2, size=0.6)])
save('powerOff', [mix(rec('powerdown', 0, 1.0, 1, 1.3), rec('metal_hit_03', 0, 0.2, 0.3))])
save('powerOn', [mix(rec('powerup', 0, 1.0, 1, 1.2), rec('metal_hit_03', 0, 0.2, 0.3))])

# ---- Music ----

# Each piece runs a few seconds past its length, which the game fades into its next start.
for name, f, start, long, level in [('menu', 'mu_iridescent', 0, 153, -20), ('calm-1', 'mu_endless', 0, 150, -21), ('calm-2', 'mu_drone', 0, 153, -23), ('fight', 'mu_monk', 0, 96, -20)]:
    src = next(os.path.join(SRC, x) for x in os.listdir(SRC) if f in x)
    info = subprocess.run(['ffmpeg', '-hide_banner', '-ss', str(start), '-t', str(long), '-i', src, '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    now = float(info.rsplit('I:', 1)[1].split('LUFS')[0])
    to = os.path.join(OUT, '..', 'music', f'{name}.mp3')
    os.makedirs(os.path.dirname(to), exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(start), '-t', str(long), '-i', src, '-map_metadata', '-1', '-vn', '-af', f'volume={level - now}dB,alimiter=limit=0.9', '-ar', '32000', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '48k', to], check=True)
    print(f'{name}: was {now} LUFS, now {level}; {os.path.getsize(to) // 1024} kB')
