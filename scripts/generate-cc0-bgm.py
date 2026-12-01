"""
Generate 6 CC0 original procedural BGM loop tracks (.wav, 22050Hz 16-bit mono, 8.0s).
Synthesizes gentle ambient pads + simple arpeggios with periodic phases so loop edges
have zero clicks. Strictly zero third-party samples; 100% CC0 procedural audio.
"""
from __future__ import annotations

import math
import os
import wave
import numpy as np

SAMPLE_RATE = 22050
DURATION_SEC = 8.0
NUM_SAMPLES = int(SAMPLE_RATE * DURATION_SEC)

TRACK_SPECS = {
    # Gentle daytime slice-of-life C major seventh pad
    "daily": {
        "chords": [(261.63, 329.63, 392.00, 493.88), (220.00, 261.63, 329.63, 392.00),
                   (174.61, 220.00, 261.63, 349.23), (196.00, 246.94, 293.66, 392.00)],
        "arp": [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 523.25, 392.00],
        "warmth": 0.65,
        "tempo_steps": 16,
    },
    # Cozy sunset F major 9
    "warm": {
        "chords": [(174.61, 220.00, 261.63, 392.00), (196.00, 246.94, 293.66, 440.00),
                   (164.81, 196.00, 246.94, 329.63), (220.00, 261.63, 329.63, 493.88)],
        "arp": [440.00, 523.25, 659.25, 523.25, 587.33, 440.00, 392.00, 440.00],
        "warmth": 0.72,
        "tempo_steps": 12,
    },
    # Romantic heartfelt music-box / soft strings
    "romantic": {
        "chords": [(261.63, 329.63, 392.00, 493.88), (246.94, 293.66, 369.99, 440.00),
                   (220.00, 261.63, 329.63, 493.88), (174.61, 220.00, 293.66, 349.23)],
        "arp": [659.25, 783.99, 987.77, 783.99, 880.00, 783.99, 659.25, 587.33],
        "warmth": 0.58,
        "tempo_steps": 16,
    },
    # Tense low minor pulse
    "tense": {
        "chords": [(146.83, 174.61, 220.00, 261.63), (138.59, 174.61, 207.65, 261.63),
                   (130.81, 164.81, 196.00, 246.94), (146.83, 174.61, 220.00, 277.18)],
        "arp": [293.66, 349.23, 329.63, 293.66, 277.18, 293.66, 261.63, 220.00],
        "warmth": 0.40,
        "tempo_steps": 24,
    },
    # Sad rainy slow D minor
    "sad": {
        "chords": [(220.00, 261.63, 329.63, 440.00), (174.61, 207.65, 261.63, 349.23),
                   (164.81, 196.00, 246.94, 329.63), (146.83, 174.61, 220.00, 293.66)],
        "arp": [440.00, 392.00, 349.23, 329.63, 293.66, 329.63, 261.63, 220.00],
        "warmth": 0.48,
        "tempo_steps": 8,
    },
    # Mysterious ethereal suspended shimmer
    "mysterious": {
        "chords": [(164.81, 220.00, 246.94, 329.63), (155.56, 207.65, 246.94, 311.13),
                   (146.83, 196.00, 220.00, 293.66), (164.81, 220.00, 261.63, 329.63)],
        "arp": [659.25, 622.25, 587.33, 622.25, 493.88, 587.33, 523.25, 493.88],
        "warmth": 0.52,
        "tempo_steps": 12,
    },
}


def snap_loop_freq(freq: float) -> float:
    """Quantize frequency to integer cycles within DURATION_SEC for click-free loops."""
    cycles = max(1, round(freq * DURATION_SEC))
    return cycles / DURATION_SEC


def synthesize_track(name: str, spec: dict, out_path: str) -> None:
    t = np.linspace(0.0, DURATION_SEC, NUM_SAMPLES, endpoint=False)
    signal = np.zeros(NUM_SAMPLES, dtype=np.float64)

    chords = spec["chords"]
    seg_len = NUM_SAMPLES // len(chords)
    fade_len = min(seg_len // 4, int(0.35 * SAMPLE_RATE))

    # Ambient polyphonic pad with smooth cross-faded chord segments
    for idx, chord in enumerate(chords):
        start = idx * seg_len
        end = NUM_SAMPLES if idx == len(chords) - 1 else (idx + 1) * seg_len
        env = np.zeros(NUM_SAMPLES, dtype=np.float64)
        env[start:end] = 1.0
        # Soft fade-in and fade-out wrapping cleanly across loop seam
        for k in range(fade_len):
            w = 0.5 * (1.0 - math.cos(math.pi * k / fade_len))
            env[(start + k) % NUM_SAMPLES] = min(env[(start + k) % NUM_SAMPLES], w)
            env[(end - 1 - k) % NUM_SAMPLES] = min(env[(end - 1 - k) % NUM_SAMPLES], w)

        chord_wave = np.zeros(NUM_SAMPLES, dtype=np.float64)
        for v_i, raw_f in enumerate(chord):
            f = snap_loop_freq(raw_f)
            chord_wave += (0.28 / len(chord)) * np.sin(2.0 * math.pi * f * t + v_i * 0.4)
            chord_wave += (0.08 * spec["warmth"] / len(chord)) * np.sin(2.0 * math.pi * (2.0 * f) * t)
        signal += chord_wave * env

    # Gentle arpeggio notes with raised-cosine window
    steps = spec["tempo_steps"]
    arp = spec["arp"]
    step_samples = NUM_SAMPLES // steps
    for s in range(steps):
        s0 = s * step_samples
        s1 = NUM_SAMPLES if s == steps - 1 else (s + 1) * step_samples
        n = s1 - s0
        local_t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
        attack = max(1, int(0.03 * SAMPLE_RATE))
        env = np.exp(-3.8 * local_t / (n / SAMPLE_RATE))
        env[:attack] *= np.linspace(0.0, 1.0, attack)
        env[-min(120, n):] *= np.linspace(1.0, 0.0, min(120, n))
        f = arp[s % len(arp)]
        note = 0.14 * np.sin(2.0 * math.pi * f * local_t) + 0.03 * np.sin(2.0 * math.pi * (2.0 * f) * local_t)
        signal[s0:s1] += note * env

    # Global loop-edge taper (50ms) guarantees zero click at loop wrap
    taper = int(0.05 * SAMPLE_RATE)
    signal[:taper] *= np.linspace(0.0, 1.0, taper)
    signal[-taper:] *= np.linspace(1.0, 0.0, taper)

    peak = float(np.max(np.abs(signal))) or 1.0
    pcm = np.clip((signal / peak) * 0.42 * 32767.0, -32768, 32767).astype("<i2")

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())


def main() -> None:
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = os.path.join(repo_root, "packages", "export", "assets", "audio")
    for name, spec in TRACK_SPECS.items():
        out_path = os.path.join(out_dir, f"bgm_{name}.wav")
        synthesize_track(name, spec, out_path)
        size = os.path.getsize(out_path)
        print(f"Generated {out_path} ({size} bytes)")


if __name__ == "__main__":
    main()
