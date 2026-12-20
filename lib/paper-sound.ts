// A dry, irregular rip: filtered rustling noise plus short fibre snaps.
// Generate it only when the audio context is first enabled and reuse the samples.
export function createPaperTearSamples(
  sampleRate: number,
  duration = 0.18,
  random = Math.random,
) {
  const samples = new Float32Array(
    Math.max(2, Math.round(sampleRate * duration)),
  );
  const slowFilter = 1 - Math.exp((-2 * Math.PI * 450) / sampleRate);
  const fastFilter = 1 - Math.exp((-2 * Math.PI * 3200) / sampleRate);
  const snapDecay = Math.exp(-1 / (sampleRate * 0.0027));
  let slow = 0;
  let fast = 0;
  let snap = 0;
  let nextSnap = 0;
  let peak = 0;

  for (let index = 0; index < samples.length; index++) {
    const time = index / sampleRate;
    const noise = random() * 2 - 1;
    slow += slowFilter * (noise - slow);
    fast += fastFilter * (noise - fast);
    if (index >= nextSnap) {
      snap = 0.35 + random() * 0.9;
      nextSnap =
        index +
        Math.max(1, Math.round(sampleRate * (0.004 + random() * 0.012)));
    }
    const attack = Math.min(1, time / 0.003);
    const tail = Math.pow(1 - index / (samples.length - 1), 1.35);
    const rip = (fast - slow) * 1.15 + (noise - fast) * (0.12 + snap * 0.76);
    samples[index] = rip * attack * tail;
    peak = Math.max(peak, Math.abs(samples[index]));
    snap *= snapDecay;
  }

  // Keep the loudest snap bounded while preserving the uneven tear texture.
  if (peak > 0) {
    for (let index = 0; index < samples.length; index++)
      samples[index] *= 0.84 / peak;
  }
  return samples;
}
