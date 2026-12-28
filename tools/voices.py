"""Records the story's dialogue, and the short calls in src/audio/calls.json, with Kokoro, an open speech model (Apache 2.0). The voices are synthetic.

Only lines without a recording are made, and recordings of lines that no longer exist are removed. To run it:
  pip install kokoro-onnx soundfile        (and have ffmpeg installed)
  download kokoro-v1.0.onnx and voices-v1.0.bin from github.com/thewh1teagle/kokoro-onnx/releases
  python tools/voices.py <folder with those two files>
"""
import json, pathlib, re, subprocess, sys, tempfile
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'assets/voice'
# Voice, speed, accent, and how it reaches us: a ship's radio, a machine's speaker, an old worn recording.
CAST = {
    'tarr': ('am_michael', 1.0, 'en-us', 'highpass=f=180,lowpass=f=6500,acompressor=threshold=-20dB:ratio=3,equalizer=f=1800:t=q:w=1:g=3'),
    'quill': ('bf_emma', 0.96, 'en-gb', 'highpass=f=110,aecho=0.9:0.5:11|17:0.28|0.18,equalizer=f=3200:t=q:w=1.2:g=2'),
    'roe': ('bm_lewis', 0.9, 'en-gb', 'highpass=f=240,lowpass=f=4400,vibrato=f=0.9:d=0.015,acompressor=threshold=-22dB:ratio=4'),
    # The Core's announcer: every buzz of the voice held at one flat pitch, with a little of the plain voice for clarity.
    'core': ('af_kore', 0.95, 'en-us', "asplit[a][b];[a]afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75,volume=1.6[r];[b]volume=0.4[d];[r][d]amix=inputs=2:normalize=0,highpass=f=160,equalizer=f=2800:t=q:w=1:g=4,aecho=0.9:0.4:23:0.2"),
}
# Spelled the way they sound. The text on screen stays as written.
SAY = {'cyrium': 'sirrium', 'Cyrium': 'Sirrium', 'emberite': 'ember-ite', 'Emberite': 'Ember-ite', 'Imre': 'Imreh', 'SEE': 'see', 'THAT': 'that', 'DOWN': 'down', '’': "'"}

def key(who, text):
    """The same small hash as keyOf in src/audio/voice.ts."""
    h = 2166136261
    for c in f'{who}|{text}':
        h = ((h ^ ord(c)) * 16777619) & 0xFFFFFFFF
    return f'{who}-{h:08x}'

def lines():
    src = (ROOT / 'src/sim/missions.ts').read_text()
    calls = json.loads((ROOT / 'src/audio/calls.json').read_text())
    return list(dict.fromkeys(re.findall(r"\b(tarr|quill|roe)\('([^']*)'\)", src) + [('core', t) for v in calls.values() for t in v]))

if __name__ == '__main__':
    folder = pathlib.Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    want = {key(w, t): (w, t) for w, t in lines()}
    for f in OUT.glob('*.mp3'):
        if f.stem not in want: f.unlink()
    todo = [(k, *v) for k, v in want.items() if not (OUT / f'{k}.mp3').exists()]
    model = Kokoro(str(folder / 'kokoro-v1.0.onnx'), str(folder / 'voices-v1.0.bin')) if todo else None
    for k, who, text in todo:
        voice, speed, lang, effect = CAST[who]
        for a, b in SAY.items(): text = text.replace(a, b)
        sound, rate = model.create(text, voice=voice, speed=speed, lang=lang)
        with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
            sf.write(tmp.name, sound, rate)
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp.name, '-filter_complex', f'{effect},loudnorm=I=-17:TP=-2:LRA=7,aresample=24000', '-ac', '1', '-b:a', '40k', '-map_metadata', '-1', str(OUT / f'{k}.mp3')], check=True)
        print(k, text[:60], flush=True)
